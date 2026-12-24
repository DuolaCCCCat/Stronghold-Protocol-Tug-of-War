import { casualConfig } from '../../shared/rb_casual.js';
import { BotVision } from './botVision.js';
import { laneChoices, frontline, antiAir } from '../sim_rb/merge.js';
import { beginBriefing, briefingFor, skipPreview, pickCommander, nextStage, issueCommand, commandBot, calibrate } from './commanders.js';
import { mainOrders } from './laneStrategy.js';
import { LaneLedger } from './laneLedger.js';
import { THREE_LANE, FRONTLINE, STANDARD, threeLaneConfig, frontlineConfig, standardConfig } from '../../shared/rb_threeLane.js';
import { createRng } from '../sim/rng.js';
import { updateSkills, tactics } from '../../shared/rb_tactical.js';
import { createLobby } from './Lobby.js';
import { communication } from '../../shared/rb_communication.js';
import { botProfile, randomBotProfile } from './botProfile.js';
import { library } from './library.js';
import { randomInt, randomUUID } from 'node:crypto';
import { activeSlots, waveSlots } from '../../shared/rb_rules.js';
import { seatProfile } from '../../shared/rb_profile.js';
import { N_ } from '../../shared/i18n.js';
import { RbRoom } from './RbRoom.js';
import { buildWaveSpawnSnapshot } from '../sim_rb/spawnWave.js';
import { structures } from '../sim_rb/structures.js';
import { RbWorld } from '../sim_rb/RbWorld.js';
import { finalDeployment } from '../sim_rb/finale.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION, RB_TEAM_SIZES } from '../../shared/rb_protocol.js';

const send = (ws, msg) => {
  if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
};
const online = (seat) => seat?.ws?.readyState === 1;
function view(p) {
  const { pendingMergeByTier, recruitPairMisses, ...state } = p;
  return state;
}
// The same allowlist for replay, roster and deltas. Never include funds,
// merge offers, the private inventory or the income clock of each pylon.
function plotView(p) {
  return {
    ...(p.postCount && { lane: p.lane, postCount: p.postCount, lockedLane: p.lockedLane,
      scanner: p.scanner, recalls: p.recalls, lockedRecalls: p.lockedRecalls }),
    plotUnits: p.plotUnits, benches: p.benches, pylons: p.pylons.map(({ col, row }) => ({ col, row })),
    ...(p.wildcard !== undefined && { wildcard: p.wildcard }),
    engineeringBay: p.engineeringBay, ghostAcademy: p.ghostAcademy,
    ...(p.casual && { casual:true, converter:p.converter, randomSpawnTargetPlotUnitId:p.randomSpawnTargetPlotUnitId }),
    levels: p.levels, queue: p.queue, cooldowns: p.cooldowns, nukes: p.nukes,
    tacticalTiles: p.tacticalTiles, autoBuyReserve: p.autoBuyReserve,
    autoBuy: p.autoBuy, autoMerge: p.autoMerge, autoMergeTier: p.autoMergeTier,
  };
}
export class WaveSyncHost extends RbRoom {
  constructor(c, units, seed, saveMatch) {
    super(c, units, seed);
    this.variant = null;
    this.ledger = null;
    this.draft = null;
    this.briefing = null;
    this.personalPools = null;
    this.locked = this.lastOrders = null;
    this.saveMatch = saveMatch;
    this.hashMismatch = false;
    this.units = units;
    this.running = false;
    this.winner = null;
    this.participants = [];
    this.finalStats = undefined;
    this.quorum = 0;
    this.speedVote = null;
    this.seats = Array(this.players.length).fill(null);
    this.bots = new Set();
    this.botArt = new Map();
    // The six island IDs survive mode changes and rematches.
    // The summoned dragon must be available even when it missed the IV pool.
    this.roomConfig = { ...c, tacticalSummon: units.find((u) => u.id === 'enemy_9012_acloon') };
    this.teamLimit = c.rules.teamSize;
    this.deadline = Date.now() + 15 * 60000;
    this.chat = [];
    this.unclaimedNukes = [];
    this.owner = null;
    this.history = [];
    this.commandLog = [];
    this.matchId = randomUUID();
    this.shields = {};
    this.warningTick = c.finale.warningSec * c.sim.tickRateHz;
    this.finalTick = c.finale.startSec * c.sim.tickRateHz;
    this.finalWorld = null;
    this.vision = null;
    this.results = {};
    this.votes = new Map();
    this.treasureIds = new Set(structures(c).filter((u) => u.kind === 'treasure').map((u) => u.id));
    this.audit = new Map();
    this.next = c.spawning.firstWaveDelaySec * 10;
    this.wave = 0;
    this.lastPlots = [];
    this.speed = 1;
    this.pendingMs = 0;
    this.clockAt = null;
  }
  // Consume elapsed wall time at the old rate before changing speed or pausing an empty room.
  advanceClock(now) {
    if (!this.running || this.winner) return;
    if (this.briefing) {
      if (now >= this.briefing.ends) nextStage(this, now);
      return;
    }
    if (this.draft) {
      if (now >= this.draft.ends) this.finishDraft(now);
      return;
    }
    // Real elapsed time, independent of speed votes and the paused simulation.
    for (const [slot, seat] of this.seats.entries()) {
      if (!seat || seat.ws || !(now >= seat.inheritAt)) continue;
      delete seat.inheritAt;
      this.transferNukes(slot);
      this.sendPlot(this.players[slot]);
    }
    if (this.clockAt === null) return;
    this.pendingMs += (now - this.clockAt) * this.speed;
    this.clockAt = now;
    while (this.pendingMs >= 100 && !this.winner) {
      this.pendingMs -= 100;
      this.step();
    }
  }
  refreshSpeed(now = performance.now(), joiningSlot) {
    this.advanceClock(now);
    const agreed = [];
    let voters = 0;
    this.seats.forEach((seat, slot) => {
      if (!online(seat) || this.bots.has(slot)) return;
      voters++;
      if (seat.speedAgree) agreed.push(slot);
    });
    const need = Math.ceil(0.75 * voters);
    const on = voters > 0 && agreed.length >= need;
    this.speed = on ? 1.5 : 1;
    this.speedVote = { agreed, voters, need, on, speed: this.speed };
    this.clockAt = voters ? now : null;
    this.refreshQuorum(voters);
    if (!this.running) return;
    const state = { type: M.S2C_SPEED_STATE, tick: this.tick, speed: this.speed, speedVote: this.speedVote };
    // The joining client first needs the world in its full snapshot.
    this.seats.forEach((seat, slot) => {
      if (slot !== joiningSlot) send(seat?.ws, state);
    });
  }
  refreshQuorum(voters) {
    // [ASSUMED] Only connected humans can confirm milestones. A reconnect replays their votes.
    this.quorum = Math.min(this.c.network.milestoneConsensusMinClients, voters);
    if (!this.running || this.winner) return;
    if (this.ledger) return this.ledger.drain(this);
    for (const [key, vote] of this.votes) {
      for (const slot of vote.seats) if (!online(this.seats[slot])) vote.seats.delete(slot);
      if (!vote.seats.size) this.votes.delete(key);
      else if (vote.seats.size >= this.quorum) this.report(vote.seats.values().next().value, vote.message);
    }
  }
  setSpeedVote(slot, agree, now = performance.now()) {
    const seat = this.seats[slot];
    if (!this.running || this.winner || !online(seat) || this.bots.has(slot) || typeof agree !== 'boolean') return;
    if (!!seat.speedAgree === agree || now - (seat.speedVoteAt ?? -Infinity) < 300) return;
    seat.speedAgree = agree;
    seat.speedVoteAt = now;
    this.refreshSpeed(now);
  }
  broadcast(m) {
    // Only public packets share a payload. Private snapshots stay per-seat.
    const encoded = JSON.stringify(m);
    for (const s of this.seats) if (online(s)) s.ws.send(encoded);
  }
  record(m) {
    // Two inherited charges may be spent on the same frame, even at one point.
    if (this.ledger && m.triggerTick != null) m = { ...m, orderId: this.history.length };
    if (m.type === M.S2C_TACTICAL_SKILL_SCHEDULED) this.finalWorld?.enqueue(m);
    if (this.vision && (m.triggerTick != null || m.spawnTick != null)) this.vision.world.enqueue(structuredClone(m));
    this.history.push(m);
    this.broadcast(m);
    return m;
  }
  botIdentity(slot) {
    return this.botArt.get(slot) || botProfile('char_003_kalts_1');
  }
  roster(viewerSide) {
    const players = this.seats.map((seat, slot) => {
      const isBot = this.bots.has(slot);
      if (!seat && !isBot) return null;
      const { id, side } = this.players[slot];
      return {
        id, slot, side, isBot, ...(isBot ? this.botIdentity(slot) : seatProfile(seat)),
        ...(!this.briefing && this.players[slot].commander && { commander: this.players[slot].commander }),
        online: isBot || online(seat),
        ready: isBot || !!seat.ready,
        ...(this.running && side === viewerSide ? plotView(this.players[slot]) : {}),
      };
    });
    return { players, ...activeSlots(players, this.roomConfig.rules.teamSize) };
  }
  sendRoster(except = -1) {
    this.seats.forEach((s, slot) => {
      if (slot !== except && online(s)) send(s.ws, { type: M.S2C_ROSTER, ...this.roster(this.players[slot].side) });
    });
  }
  sendPlot(p) {
    const data = JSON.stringify({ type: M.S2C_TEAMMATE_PLOT_SYNC, slot: p.slot, ...plotView(p) });
    if (this.lastPlots[p.slot] === data) return;
    this.lastPlots[p.slot] = data;
    this.seats.forEach((seat, slot) => {
      if (online(seat) && this.players[slot]?.side === p.side) seat.ws.send(data);
    });
  }
  allowed(slot, limit = this.teamLimit, variant = this.variant) {
    return Number.isInteger(slot) && slot >= 0 && slot < this.seats.length && slot % this.roomConfig.rules.teamSize < limit;
  }
  setBot(slot, enabled) {
    if (!enabled) {
      this.bots.delete(slot);
      this.botArt.delete(slot);
      return;
    }
    this.botArt.set(slot, randomBotProfile(this.botArt.values()));
    this.bots.add(slot);
  }
  returnStatus() {
    const humans = this.seats.filter(Boolean);
    return { returned: humans.filter((s) => online(s) && s.returned).length, total: humans.length };
  }
  lobby() {
    const hostSlot = this.seats.indexOf(this.owner);
    const roster = this.roster();
    const returns = this.winner && this.returnStatus();
    if (returns) for (const p of roster.players) {
      if (p && !p.isBot) p.reviewing = !this.seats[p.slot].returned;
    }
    this.seats.forEach((s, slot) => {
      if (returns && !s?.returned) return send(s?.ws, { type: M.S2C_RETURN_STATUS, returns });
      send(s?.ws, { type: M.S2C_ROOM_STATE, ...(returns && { returns }), rbProtocol: RB_PROTOCOL_VERSION, slot, hostSlot, ...roster,
        isPublic: !!this.isPublic, variant: this.variant, teamLimit: this.teamLimit, remaining: this.deadline - Date.now(), chat: this.chat, token: s?.token });
    });
  }
  returnRoom(seat) {
    if (!this.running || !this.winner) return;
    if (seat) seat.returned = true;
    if (this.seats.some((s) => s && !s.returned)) return this.lobby();
    // Every socket closes over this host. Keep its identity and the live seats,
    // while rebuilding the entire pool, economy, clocks and consensus state.
    const { bots, botArt, teamLimit, variant } = this;
    const seats = this.seats.map((s) => online(s) ? s : null);
    const owner = online(this.owner) && seats.includes(this.owner) ? this.owner : seats.find(Boolean);
    for (const s of seats) {
      if (!s) continue;
      delete s.returned;
      delete s.speedAgree;
      delete s.speedVoteAt;
      delete s.lastEcon;
    }
    Object.assign(this, new WaveSyncHost(this.roomConfig, this.units, randomInt(1, 2 ** 32), this.saveMatch), { seats, bots, botArt, teamLimit, owner, variant });
    this.lobby();
  }
  start(now = performance.now(), withDraft = false) {
    if (this.running) return;
    const { players, activeBlue, activeRed } = this.roster();
    if (!activeBlue.length || !activeRed.length) throw Error(N_('蓝红双方各需至少一名玩家或 AI'));
    const teamSize = this.teamLimit;
    if (this.variant === STANDARD && (activeBlue.length !== 2 || activeRed.length !== 2))
      throw Error(N_('标准模式需补齐四席'));
    if ([THREE_LANE, FRONTLINE, STANDARD].includes(this.variant)) {
      const configure = this.variant === STANDARD ? standardConfig : this.variant === FRONTLINE ? frontlineConfig : threeLaneConfig;
      const config = configure(this.roomConfig, teamSize, this.seed, this.units);
      Object.assign(this, new RbRoom(config, this.units, this.seed));
      this.ledger = new LaneLedger();
      this.next = config.spawning.firstWaveDelaySec * 10;
      this.warningTick = this.finalTick = Infinity;
      if (config.lanes.standard) {
        this.warningTick = config.finale.warningSec * config.sim.tickRateHz;
        this.finalTick = config.lanes.stop;
      }
    } else if (!this.roomConfig.legacyCasual) {
      const config = casualConfig(this.roomConfig, teamSize);
      Object.assign(this, new RbRoom(config, this.units, this.seed));
      this.warningTick = config.finale.warningSec * 10;
      this.finalTick = config.finale.startSec * 10;
    } else {
      // Archived 90-minute matches and offline fixtures keep their original clock and workshop.
      this.c = { ...this.roomConfig, rules: { ...this.roomConfig.rules, teamSize, mode: teamSize + 'v' + teamSize } };
    }
    this.participants = players;
    this.players = this.players.map((p, i) => players[i] ? p : null);
    this.updateSlots();
    // The first two guaranteed roles are already on the board. Draw them
    // through the regular purchase path so pity, RNG and costs stay identical.
    if (this.bots.size && (this.c.casual || this.c.lanes?.standard)) this.vision = new BotVision(this.c, this.pool);
    if (this.c.casual || this.c.lanes?.front) {
      for (const p of this.players) if (p) {
        if (this.c.casual) {
          this.act(p, { type: M.C2S_DRAW_UNIT, col: 8, row: 3 });
          this.act(p, { type: M.C2S_DRAW_UNIT, col: 5, row: 4 });
          continue;
        }
        const row = p.standard ? 3 + p.slot % this.c.rules.slotSpan : 1;
        this.act(p, { type: M.C2S_DRAW_UNIT, col: 5, row });
        this.act(p, { type: M.C2S_DRAW_UNIT, col: 2, row });
      }
    }
    // [ASSUMED] Count occupied starting seats, including bots, exactly once.
    for (const [ours, theirs] of [[activeBlue, activeRed], [activeRed, activeBlue]]) {
      if (this.c.lanes?.front || ours.length !== 1) continue;
      const p = this.players[ours[0]];
      p.nukes.sources = Array(theirs.length).fill(p.id);
    }
    this.refreshSpeed(now);
    this.running = true;
    if (withDraft && this.c.lanes?.standard) beginBriefing(this, now);
    if (withDraft && this.ledger && !this.c.lanes.front) {
      const rows = laneChoices(this.pool, this.units, this.c.matchPool.tierCaps, createRng(this.seed ^ 0x47bd));
      const defaults = Object.values(this.pool).map((row) => row.map((_, i) => i));
      const humans = this.seats.flatMap((seat, i) => seat && !this.bots.has(i) ? [i] : []);
      if (humans.length) this.draft = { rows, defaults, humans, ends: now + 45000,
        locked: new Set(), picks: this.players.map((p) => p && defaults) };
    }
    this.seats.forEach((s, i) => {
      if (s) this.sync(i, null, now);
    });
  }
  draftStatus(slot) {
    const d = this.draft;
    return { type: M.S2C_DRAFT_STATUS, picks: d.picks[slot], locked: d.locked.has(slot),
      ready: d.locked.size, total: d.humans.length, draftId: this.matchId };
  }
  selectDeck(slot, msg, now = performance.now()) {
    const d = this.draft;
    if (!d || msg.draftId !== this.matchId || !d.humans.includes(slot) || d.locked.has(slot)) return;
    if (now >= d.ends) return this.finishDraft(now);
    const { picks } = msg;
    if (!Array.isArray(picks) || picks.length !== d.rows.length || picks.some((row, t) =>
      !Array.isArray(row) || row.length !== d.defaults[t].length || new Set(row).size !== row.length ||
      row.some((i) => !Number.isInteger(i) || !d.rows[t][i])) ||
      ![frontline, antiAir].every((test) => picks[0].some((i) => test(d.rows[0][i])))) {
      return send(this.seats[slot].ws, { ...this.draftStatus(slot), rejected: true });
    }
    d.picks[slot] = picks.map((row) => [...row].sort((a, b) => a - b));
    if (msg.lock !== true) return;
    d.locked.add(slot);
    if (d.locked.size === d.humans.length) return this.finishDraft(now);
    for (const i of d.humans) {
      const status = this.draftStatus(i);
      // Concurrent edits on other clients must never be overwritten by a ready count.
      if (i !== slot) delete status.picks;
      send(this.seats[i]?.ws, status);
    }
  }
  finishDraft(now) {
    const d = this.draft;
    // All clients need the same public definitions. Only the owner receives their deck.
    this.pool = Object.fromEntries(d.rows.map((row, t) => [t + 1, row]));
    this.defs = Object.fromEntries(d.rows.flat().map((u) => [u.id, u]));
    this.byId = new Map(Object.entries(this.defs));
    this.personalPools = d.picks.map((rows) => rows && Object.fromEntries(
      rows.map((row, t) => [t + 1, row.map((i) => d.rows[t][i])])));
    this.draft = null;
    this.clockAt = this.seats.some(online) ? now : null;
    this.pendingMs = 0;
    this.seats.forEach((seat, slot) => { if (online(seat)) this.sync(slot); });
  }
  // Each charge keeps its original owner ID across transfers. Move the actual
  // entries, never mint charges on reconnect or when a reserved seat expires.
  transferNukes(slot) {
    const p = this.players[slot];
    if (!this.running || this.finalWorld || this.winner || !p?.nukes.sources.length || this.bots.has(slot)) return;
    this.unclaimedNukes.push({ fromId: p.id, side: p.side, sources: p.nukes.sources.splice(0) });
    this.distributeNukes();
  }
  distributeNukes(joiningSlot) {
    // [ASSUMED] Prefer the connected human with fewest remaining charges,
    // breaking ties by seat. Hold the batch if the whole team is offline.
    const pending = [];
    this.unclaimedNukes = this.unclaimedNukes.filter(({ fromId, side, sources }) => {
      const receivers = this.players.filter((p) => p?.side === side && online(this.seats[p.slot]));
      if (!receivers.length) return true;
      const changed = new Set();
      for (const source of sources) {
        const p = receivers.reduce((a, b) => a.nukes.sources.length <= b.nukes.sources.length ? a : b);
        p.nukes.sources.push(source);
        changed.add(p);
      }
      for (const p of changed) {
        const message = { type: M.S2C_NUKE_INHERITED, fromId, nukes: p.nukes };
        if (p.slot !== joiningSlot) {
          send(this.seats[p.slot].ws, message);
          this.sendPlot(p);
        }
        else if (p.id !== fromId) pending.push(message);
      }
      return false;
    });
    return pending;
  }
  laneState() {
    if (this.c.lanes.front) return { confirmed: this.ledger.through, supply: this.ledger.supply, checking: this.ledger.checking };
    return { confirmed: this.ledger.through, confirmedMines: [...this.ledger.mines], checking: this.ledger.checking };
  }
  sendLaneIncome() {
    const state = this.laneState();
    for (const p of this.players) {
      if (!p) continue;
      send(this.seats[p.slot]?.ws, { type: M.S2C_SELF_ECON_STATE, tick: this.tick, ...state,
        patch: { funds: p.funds, remainder: p.remainder } });
    }
  }
  sync(slot, resume, now = performance.now()) {
    if (this.briefing) return send(this.seats[slot].ws, briefingFor(this, slot, now));
    if (this.draft) {
      const { ends, rows, defaults } = this.draft;
      return send(this.seats[slot].ws, {
        ...this.draftStatus(slot), type: M.S2C_LANE_DRAFT, rbProtocol: RB_PROTOCOL_VERSION, slot,
        token: this.seats[slot].token, remaining: Math.max(0, ends - now), defaults,
        rows: rows.map((row) => row.map((u) => ({ ...u, front: frontline(u), aa: antiAir(u) }))),
      });
    }
    // An authenticated seat may reuse only the same match and slot.
    // Resend pending spawns / nukes even if they were announced before the cut.
    const hit = resume?.id === this.matchId && resume.slot === slot &&
      Number.isSafeInteger(resume.tick) && resume.tick >= 0 && resume.tick <= this.tick;
    const after = hit ? resume.tick : 0;
    send(this.seats[slot].ws, {
      type: M.S2C_RECONNECT_REPLAY_LOG,
      rbProtocol: RB_PROTOCOL_VERSION,
      slot, teamSize: this.teamLimit,
      ...(this.personalPools && { deck: Object.values(this.personalPools[slot]).flat().map((u) => u.id) }),
      ...(this.ledger && { ...this.laneState(), lastOrders: this.lastOrders,
        variant: this.variant, lockTick: this.locked?.lockTick }),
      ...this.roster(this.players[slot].side),
      matchId: this.matchId,
      ...(hit ? { after } : { c: this.c, pool: this.pool }),
      history: after ? this.history.filter((p) => (p.spawnTick ?? p.triggerTick) > after) : this.history,
      shields: Object.values(this.shields).filter((m) => m.until > this.tick),
      tick: this.tick,
      speed: this.speed,
      speedVote: this.speedVote,
      self: view(this.players[slot]),
      winner: this.winner, ...(this.winner && this.endState(slot)),
    });
  }
  report(slot, m) {
    if (this.finalWorld || this.winner) return;
    if (!Number.isInteger(m.tick) || m.tick < 1 || m.tick > this.tick) return;
    if (m.type === M.C2S_STATE_HASH) {
      if (
        (m.tick - this.c.spawning.firstWaveDelaySec * 10) % (this.c.spawning.turnIntervalSec * 10) ||
        typeof m.hash !== 'string' ||
        m.hash.length > 16
      )
        return;
      if (this.audit.has(m.tick) && this.audit.get(m.tick) !== m.hash) {
        this.hashMismatch = true;
        this.broadcast({ type: M.S2C_HASH_MISMATCH_WARN, tick: m.tick });
        if (this.ledger && !this.ledger.replayedWaves.has(m.tick)) {
          // No client hash is privileged. Drop local checkpoints on every peer.
          this.ledger.replayedWaves.add(m.tick);
          this.seats.forEach((peer, i) => {
            if (online(peer) && !this.bots.has(i)) this.sync(i);
          });
        }
      } else this.audit.set(m.tick, m.hash);
      return;
    }
    if (this.ledger) {
      if (m.event === 'LANE_INTERVAL') this.ledger.report(this, slot, m);
      return;
    }
    if (!this.quorum || !['BLUE', 'RED'].includes(m.side)) return;
    const treasure = m.event === 'TREASURE_DESTROYED';
    const shield = m.event === 'CORE_SHIELD';
    if (treasure) {
      if (!this.treasureIds.has(m.treasureId)) return;
    } else if (shield) {
      if (!['2/3', '1/3'].includes(m.threshold)) return;
    } else if (!['STATUE_DESTROYED', 'OUTPOST_DESTROYED', 'BOSS_DESTROYED'].includes(m.event)) return;
    if (!this.history.some((h) => h.spawnTick <= m.tick)) return;
    // Votes must agree on the winner and tick. Each chest can pay out only once.
    const id = treasure ? `treasure/${m.treasureId}` : m.event + m.side + (shield ? m.threshold : ''),
      key = id + '/' + m.side + '/' + m.tick;
    if (this.results[id] || this.winner) return;
    const vote = this.votes.get(key) || { message: m, seats: new Set() };
    this.votes.set(key, vote);
    vote.seats.add(slot);
    if (vote.seats.size < this.quorum) return;
    this.results[id] = m.tick;
    this.votes.delete(key);
    if (shield) {
      const { durationSec, reduction } = this.c.coreShield;
      const until = m.tick + durationSec * this.c.sim.tickRateHz;
      const alert = { type: M.S2C_CORE_SHIELD, side: m.side, threshold: m.threshold,
        tick: m.tick, durationSec, reduction, until };
      this.shields[id] = alert;
      if (until > this.tick) this.broadcast(alert);
      return;
    }
    if (treasure) {
      const { bounty } = this.c.treasure;
      for (const p of this.players) {
        if (p?.side !== m.side) continue;
        p.funds += bounty;
        const ws = this.seats[p.slot]?.ws;
        send(ws, { type: M.S2C_SELF_ECON_STATE, tick: this.tick, patch: { funds: p.funds } });
        send(ws, {
          type: M.S2C_MILESTONE_CONFIRMED, event: m.event, treasureId: m.treasureId, side: m.side, tick: m.tick, bounty,
        });
      }
      return;
    }
    const side = m.side === 'BLUE' ? 'RED' : 'BLUE';
    if (m.event === 'BOSS_DESTROYED') {
      this.finish(side, m.tick);
    } else {
      const bounty = this.c.rules.structureDestroyBounty[m.event === 'OUTPOST_DESTROYED' ? 'outpost' : 'statue'];
      for (const p of this.players) {
        if (p?.side !== side) continue;
        p.funds += bounty;
        send(this.seats[p.slot]?.ws, { type: M.S2C_SELF_ECON_STATE, tick: this.tick, patch: { funds: p.funds } });
      }
      this.broadcast({ type: M.S2C_MILESTONE_CONFIRMED, event: m.event, side, tick: m.tick, bounty });
    }
  }
  settlement(slot) {
    const p = this.players[slot];
    // Only retained cards count here, including reserves. The battle report keeps its own history.
    const ids = new Set(p.plotUnits.map((u) => u.unitId));
    const high = { 5: [], 6: [] };
    for (const id of ids) high[this.defs[id]?.tier]?.push(id);
    const bots = [...this.bots].map((slot) => ({ slot, ...this.botIdentity(slot) }));
    return { matchId: this.matchId, side: p.side, winner: this.winner,
      finalHand: true, high, bots, at: this.endedAt, tick: this.endTick };
  }
  endState(slot) {
    return { settlement: this.winner === 'INVALID' ? null : this.settlement(slot), participants: this.participants,
      returns: this.returnStatus(), finalStats: this.finalStats };
  }
  collectUnits(slot) {
    const p = this.players[slot], seat = this.participants[slot];
    if (p && seat) seat.units = [...new Set([...p.registered, ...p.plotUnits.map((u) => u.unitId)])];
  }
  finish(winner, tick) {
    if (this.winner) return;
    if (this.ledger) this.sendLaneIncome();
    this.ledger?.close();
    this.winner = winner;
    this.endedAt = Date.now();
    this.endTick = tick;
    this.deadline = this.endedAt + 15 * 60000;
    this.finalStats = this.finalWorld?.stats.snapshot();
    this.players.forEach((_, slot) => this.collectUnits(slot));
    this.seats.forEach((s, slot) => {
      if (!s || !this.players[slot]) return;
      if (winner === this.players[slot].side) s.cups = (s.cups || 0) + 1;
      send(s.ws, { type: M.S2C_MATCH_END, winner, tick, ...this.endState(slot) });
    });
    try {
      this.saveMatch?.(this);
    } catch (error) {
      console.warn('[balance] ' + error.message);
    }
  }
  onBuilt(p) {
    send(this.seats[p.slot]?.ws, { type: M.S2C_SYNC_STATE, self: view(p), tick: this.tick });
    this.sendPlot(p);
  }
  startFinale() {
    this.vision = null;
    this.ledger?.close();
    this.shields = {};
    this.votes.clear();
    for (const p of this.players) if (p) p.offer = null;
    const packet = { type: M.S2C_FINALE, tick: this.tick, spawnTick: this.tick,
      ...finalDeployment(this.players, this.c, this.rng) };
    // A cutover checkpoint carries no actors. Keep already initiated
    // warnings as public data and enqueue future broadcasts separately.
    const pending = this.history.filter((m) => m.type === M.S2C_TACTICAL_SKILL_SCHEDULED && m.skill !== 'nearl2' && !tactics[m.skill]?.building);
    packet.warnings = pending.filter((m) => m.triggerTick < this.tick)
      .map((m) => ({ ...m, end: m.triggerTick + tactics[m.skill].warning }))
      .filter((m) => m.end >= this.tick);
    this.record(packet);
    // Resolve the finale in a fresh authoritative world, independent of bot vision.
    // Its deployment replaces all actors from the regular waves.
    this.finalWorld = new RbWorld(this.c, this.pool);
    this.finalWorld.tick = this.tick - 1;
    this.finalWorld.enqueue(packet);
    for (const m of pending) if (m.triggerTick >= this.tick) this.finalWorld.enqueue(m);
    for (const p of this.players) if (p) updateSkills(p, this.tick, true);
  }
  vacate(index, now = performance.now()) {
    this.advanceClock(now);
    if (this.running && !this.winner) this.collectUnits(index);
    this.seats[index] = null;
    if (!this.seats.includes(this.owner)) this.owner = this.seats.find(Boolean);
    if (this.winner) return this.returnRoom();
    if (this.running) {
      this.transferNukes(index);
      this.players[index] = null;
      this.updateSlots();
      this.refreshSpeed(now);
      this.sendRoster();
    }
  }
  laneWave(t) {
    if (t >= this.c.lanes.stop) return;
    if (t === this.next - 15) {
      const wave = this.wave++;
      const seats = this.players.filter(Boolean).map((p) => {
        updateSkills(p, t, true);
        p.lockedLane = p.lane;
        p.lockedRecalls = [...p.recalls];
        const seed = (this.seed ^ Math.imul(wave + 1, 0x9e3779b9) ^
          Math.imul(p.slot + 1, 0x85ebca6b) ^ this.c.lanes.version ^ 0x5350574e) >>> 0;
        return { ...calibrate(p, buildWaveSpawnSnapshot(p, this.c, createRng(seed))), seed };
      });
      this.locked = { type: M.S2C_WAVE_SPAWN_PACKET, wave, lockTick: t,
        spawnTick: this.next, version: this.c.lanes.version, seats };
      for (const p of this.players) if (p) this.sendPlot(p);
    }
    if (t === this.next) {
      this.lastOrders = mainOrders(this.locked.seats);
      this.record(this.locked);
      for (const p of this.players) if (p) p.lockedRecalls = [];
      this.locked = null;
      this.next += this.c.spawning.turnIntervalSec * 10;
    }
  }
  step() {
    if (!this.running || this.winner || this.draft || this.briefing) return;
    if (this.ledger && !this.finalWorld && this.tick >= this.c.lanes.limit) return;
    // A core can fall between the last whole second and the cutover. Give
    // clients the last frame, with the usual bounded replay fallback.
    if (this.c.lanes?.standard && this.tick === this.finalTick - 1 &&
        this.quorum && this.ledger.through < this.tick) {
      if (!this.ledger.limitTimer) this.ledger.atLimit(this);
      return;
    }
    if (this.finalWorld) this.tick++;
    else this.advance();
    const t = this.tick;
    const heartbeat = Math.max(1, Math.round(10 * this.c.network.heartbeatIntervalSec));
    if (t === this.warningTick)
      this.broadcast({ type: M.S2C_FINALE_WARNING, tick: t, startTick: this.finalTick });
    if (t === this.finalTick) this.startFinale();
    if (this.finalWorld) {
      this.finalWorld.stepTick();
      const { winner } = this.finalWorld.finale;
      if (winner) this.finish(winner, t);
      else if (t % heartbeat === 0) this.broadcast({ type: M.S2C_TICK_HEARTBEAT, tick: t });
      return;
    }
    const stop = this.c.casual ? this.c.finale.stopSec * 10 : this.c.lanes?.stop;
    const closing = t >= stop;
    if (this.c.casual && t === stop) for (const p of this.players) {
      if (!p || !p.offer && !p.order) continue;
      p.offer = p.order = null;
      send(this.seats[p.slot]?.ws, { type: M.S2C_SYNC_STATE, self: view(p), tick: t });
    }
    for (const p of this.players) {
      if (!p || closing) continue;
      const updated = p.standard && this.resolveStandard(p);
      if ((!p.autoBuy && !p.autoMerge || !this.automate(p)) && !updated) continue;
      send(this.seats[p.slot]?.ws, { type: M.S2C_SYNC_STATE, self: view(p), tick: t });
      this.sendPlot(p);
    }
    if (t % 10 === 0) for (const slot of this.bots) {
      if (!this.players[slot]) continue;
      if (!closing) this.bot(this.players[slot]);
      if (!closing || this.c.casual) commandBot(this, this.players[slot]);
    }
    if (this.ledger) {
      this.laneWave(t);
      if (t === this.c.lanes.limit) this.ledger.atLimit(this);
    }
    // Classic rooms still alternate seats.
    else if (this.next < (stop ?? this.finalTick) && t === this.next - this.c.spawning.syncLeadSec * 10) {
      const [blue, red] = waveSlots(this, this.wave),
        snap = (j) => {
          if (j === null) return null;
          const p = this.players[j];
          updateSkills(p, t, true);
          return buildWaveSpawnSnapshot(p, this.c, this.rng, this.next);
        };
      this.record({
        type: M.S2C_WAVE_SPAWN_PACKET,
        spawnTick: this.next,
        wave: this.wave++,
        blueWave: snap(blue),
        redWave: snap(red),
      });
      this.next += this.c.spawning.turnIntervalSec * 10;
    }
    this.vision?.step();
    if (t % heartbeat === 0 ||
        (this.c.lanes?.standard && t === this.finalTick - 1))
      this.broadcast({ type: M.S2C_TICK_HEARTBEAT, tick: t });
    if (t % 5 === 0)
      for (const p of this.players) {
        if (!p) continue;
        const s = this.seats[p.slot];
        if (s?.ws && t % 10 === 0) {
          const patch = { ...(this.ledger && { remainder: p.remainder }),
            ...(p.standard && { calibration: p.calibration }), ...(p.casual && {randomSpawnCapLevel:p.randomSpawnCapLevel}), funds: p.funds, levels: p.levels, queue: p.queue, skills: p.skills };
          const key = JSON.stringify(patch);
          if (s.lastEcon !== key) send(s.ws, { type: M.S2C_SELF_ECON_STATE, tick: t, patch,
            ...(this.ledger && this.laneState()) });
          s.lastEcon = key;
        }
        // Covers AI actions and automatic research completion.
        this.sendPlot(p);
      }
  }
}

function validRoomMode({ teamLimit, variant }) {
  return RB_TEAM_SIZES.includes(teamLimit) && (variant == null ||
    (variant === STANDARD && teamLimit === 2));
}

export function createRbGateway(server, recorder) {
  const rooms = new Map(),
    clients = new Set();
  function create(room, teamLimit) {
    if (rooms.size >= 200) throw Error(N_('房间已满'));
    // Pin the files to this match only. A rebuilt library applies to the next room.
    const lib = library.get();
    const { c, units, report } = lib;
    const r = new WaveSyncHost({ ...c, structureSkins: report.structureSkins }, units, randomInt(1, 2 ** 32), recorder?.bind(lib));
    if (RB_TEAM_SIZES.includes(teamLimit)) r.teamLimit = teamLimit;
    rooms.set(room, r);
    return r;
  }
  const lobby = createLobby(rooms, create, send);
  const poll = setInterval(lobby.poll, 300);
  poll.unref();
  const timer = setInterval(() => {
    for (const [name, r] of rooms) {
      if ((!r.running || r.winner) && Date.now() >= r.deadline) {
        rooms.delete(name);
        for (const s of r.seats) if (s?.ws) s.ws.close(4001);
        continue;
      }
      if (r.seats.some((s) => s?.ws)) {
        r.expire = Date.now() + 600000;
        for (let i = 0; i < r.seats.length; i++) if (r.seats[i]?.until < Date.now() && !r.seats[i].ws) r.vacate(i);
        r.advanceClock(performance.now());
      } else if (Date.now() > r.expire) {
        r.ledger?.close();
        rooms.delete(name);
      }
    }
  }, 1000 / 30);
  timer.unref();
  server.once('close', () => {
    for (const room of rooms.values()) room.ledger?.close();
    clearInterval(timer);
    clearInterval(poll);
    for (const ws of clients) ws.terminate();
  });
  return (ws) => {
    if (clients.size >= 128) return ws.close();
    clients.add(ws);
    let r,
      s,
      burst = 0,
      start = Date.now();
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clients.delete(ws);
      lobby.remove(ws);
      if (!s || s.ws !== ws) return;
      s.ws = null;
      s.until = Date.now() + 600000;
      r.expire = Date.now() + 600000;
      if (r.winner) {
        if (s.returned) r.vacate(r.seats.indexOf(s));
        else r.lobby();
      } else if (r.running) {
        r.refreshSpeed();
        s.inheritAt = performance.now() + 120000;
        r.sendRoster();
      } else {
        r.seats[r.seats.indexOf(s)] = null;
        if (r.owner === s) r.owner = r.seats.find(Boolean) || null;
        if (!r.owner) r.bots.clear();
        r.lobby();
      }
    });
    ws.on('message', (buf) => {
      try {
        if (Date.now() - start > 1000) {
          start = Date.now();
          burst = 0;
        }
        if (++burst > 256 || buf.length > 1024) return ws.close();
        const m = JSON.parse(buf);
        if (!s) {
          if ([M.C2S_PRESENCE, M.C2S_RESPOND, M.C2S_QUICK_MATCH].includes(m.type)) return lobby.home(ws, m);
          if (m.type !== M.C2S_JOIN_ROOM || typeof m.room !== 'string' || !/^[A-Z0-9]{4,12}$/.test(m.room))
            throw Error(N_('房间号为 4–12 位数字或字母'));
          r = rooms.get(m.room);
          if (!r && m.intent === 'join') throw Error(N_('未找到同盟，请确认密钥'));
          if (r && m.intent === 'create' && !m.token) throw Error(N_('同盟密钥重复，请重新创建'));
          if (!r) {
            const explicit = m.intent === 'create' && m.variant != null;
            if (explicit && !validRoomMode(m)) throw Error(N_('指令不可用'));
            r = create(m.room, m.teamLimit);
            if (explicit) r.variant = m.variant;
          }
          const prior = r.seats.find((a) => a && a.token === m.token);
          const available = r.seats.findIndex((a, j) => !a && r.allowed(j) && !r.bots.has(j));
          if (!prior && (r.running || available < 0)) throw Error(N_('房间已开战或满员，请更换房间号'));
          const now = performance.now();
          // Flush pending packets before attaching a socket that hasn't seen its snapshot yet.
          r.advanceClock(now);
          s = prior || { ...seatProfile(m), token: randomUUID() };
          if (s.ws) {
            s.ws.close();
          }
          lobby.remove(ws);
          delete s.pendingUntil;
          delete s.inheritAt;
          s.ws = ws;
          if (!prior) {
            r.seats[available] = s;
            r.owner ??= s;
          }
          if (r.running) {
            const slot = r.seats.indexOf(s);
            if (r.winner) {
              if (!s.returned) r.sync(slot, m.resume);
              return r.lobby();
            }
            r.refreshSpeed(now, slot);
            const inherited = r.distributeNukes(slot);
            r.sync(slot, m.resume);
            for (const message of inherited) send(ws, message);
            return r.sendRoster(slot);
          }
          return r.lobby();
        }
        if (s.ws !== ws) return;
        const i = r.seats.indexOf(s);
        if (m.type === M.C2S_RETURN_ROOM) return r.returnRoom(s);
        if (m.type === M.C2S_LEAVE_ROOM) {
          if (r.running) {
            r.vacate(i);
            s.ws = null;
          }
          return ws.close();
        }
        if (r.briefing) {
          const now = performance.now();
          r.advanceClock(now);
          if (m.type === M.C2S_SKIP_PREVIEW) return skipPreview(r, i, m, now);
          if (m.type === M.C2S_PICK_COMMANDER) return pickCommander(r, i, m, now);
          if (m.type === M.C2S_PING) return send(ws, { type: M.S2C_PONG, stamp: m.stamp });
          return;
        }
        if (m.type === M.C2S_SKIP_PREVIEW || m.type === M.C2S_PICK_COMMANDER) return;
        if (r.draft) {
          if (m.type === M.C2S_LANE_DRAFT) return r.selectDeck(i, m);
          if (m.type === M.C2S_PING) return send(ws, { type: M.S2C_PONG, stamp: m.stamp });
          return;
        }
        if (m.type === M.C2S_LANE_DRAFT) return;
        if (r.winner && s.returned && m.type !== M.C2S_ROOM_CHAT && m.type !== M.C2S_PING)
          throw Error(N_('等待其他玩家返回房间'));
        if (!r.running || r.winner && s.returned) {
          if (m.type === M.C2S_LIST_PLAYERS) return lobby.list(ws);
          if (m.type === M.C2S_INVITE) return lobby.invite(r, s, m);
          if (m.type === M.C2S_PUBLIC_ROOM && s === r.owner) r.isPublic = m.enabled === true;
          if (m.type === M.C2S_PING) return send(ws, { type: M.S2C_PONG, stamp: m.stamp });
          if (m.type === M.C2S_ROOM_CHAT) {
            if (typeof m.text !== 'string' || !m.text.trim() || Date.now() - (s.chatAt ?? 0) < 400) return;
            s.chatAt = Date.now();
            const row = { name: s.name, side: r.players[i].side, text: [...m.text.trim()].slice(0, 120).join('') };
            r.chat = [...r.chat.slice(-29), row];
            return r.broadcast({ type: M.S2C_ROOM_CHAT, row });
          }
          if (m.type === M.C2S_SET_ROOM_MODE && s === r.owner && RB_TEAM_SIZES.includes(m.teamLimit)) {
            if (!validRoomMode(m)) throw Error(N_('指令不可用'));
            const overflow = [...r.seats.keys()].filter((j) => !r.allowed(j, m.teamLimit, m.variant ?? null));
            if (overflow.some((j) => r.seats[j])) {
              throw Error(m.teamLimit === 1 ? N_('请先让第二、第三席的玩家换位或离开房间')
                : N_('请先让第三席的玩家换位或离开房间'));
            }
            for (const j of overflow) r.setBot(j, false);
            r.variant = m.variant ?? null;
            r.teamLimit = m.teamLimit;
          }
          if (m.type === M.C2S_UPDATE_PROFILE) {
            if (m.slot == null || m.slot === i) Object.assign(s, seatProfile({ ...s, ...m }));
            else if (s === r.owner && r.bots.has(m.slot) && typeof m.illustration === 'string') {
              const profile = botProfile(m.illustration, m.live);
              if (profile) r.botArt.set(m.slot, profile);
            }
          }
          const vacant = r.allowed(m.slot) && r.seats[m.slot] === null;
          if (m.type === M.C2S_SET_BOT && s === r.owner && vacant && typeof m.enabled === 'boolean')
            r.setBot(m.slot, m.enabled);
          if (m.type === M.C2S_SELECT_SIDE && vacant && !r.bots.has(m.slot)) {
            r.seats[i] = null;
            r.seats[m.slot] = s;
            s.ready = false;
          }
          if (m.type === M.C2S_TOGGLE_READY) s.ready = !s.ready;
          r.lobby();
          if (m.type === M.C2S_START_MATCH && s === r.owner) {
            if (r.seats.some((a) => a && a !== s && !a.ready)) throw Error(N_('等待其他玩家准备'));
            r.start(performance.now(), true);
          }
          return;
        }
        if (r.winner) return;
        if (m.type === M.C2S_COMMUNICATE) {
          const message = communication(m);
          if (!message || Date.now() < s.nextChat) return;
          s.nextChat = Date.now() + 1000;
          const team = m.team !== false;
          r.seats.forEach((seat, slot) => {
            if (online(seat) && (!team || r.players[i].side === r.players[slot].side))
              send(seat.ws, { type: M.S2C_COMMUNICATE, slot: i, name: s.name, team, ...message });
          });
          return;
        }
        if (m.type === M.C2S_SPEED_VOTE) return r.setSpeedVote(i, m.agree);
        if (m.type === M.C2S_COMMAND) {
          const p = r.players[i];
          if (!issueCommand(r, p, m)) throw Error(N_('指令不可用'));
          return send(ws, { type: M.S2C_SYNC_STATE, self: view(p), tick: r.tick });
        }
        if (r.finalWorld && m.type !== M.C2S_CAST_TACTICAL_SKILL) return;
        if ([M.C2S_BATTLE_MILESTONE, M.C2S_STATE_HASH].includes(m.type)) return r.report(i, m);
        const p = r.players[i],
          packet = r.act(p, m);
        if (packet) r.record(packet);
        send(ws, { type: M.S2C_SYNC_STATE, self: view(p), tick: r.tick });
        r.sendPlot(p);
      } catch (err) {
        send(ws, { type: M.S2C_ERROR, message: err.code ? N_('请先构建单位库') : err.message,
          msgid: err.msgid, params: err.params });
      }
    });
  };
}
