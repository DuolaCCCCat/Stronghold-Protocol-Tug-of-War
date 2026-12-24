import { heldSkills, projectedSkill, skillWait, tacticAvailable, tactics } from '../../shared/rb_tactical.js';
import { COMMANDERS, canCalibrate, commandPower, commandWait, spAt, withinOrder, relayLanding } from '../../shared/rb_commanders.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION } from '../../shared/rb_protocol.js';
import { N_ } from '../../shared/i18n.js';

// [ASSUMED] Choices are private to allies until loadout reveal. Real time
// governs the briefing, then simulation time alone controls SP and effects.
export function beginBriefing(room, now) {
  if (!room.seats.some(Boolean)) return;
  room.briefing = { stage: 'preview', ends: now + 8000, skips: new Set() };
  room.clockAt = null;
}
export function briefingFor(room, slot, now) {
  const { stage, ends, skips } = room.briefing;
  const humans = room.players.filter(p => p && !room.bots.has(p.slot));
  const side = room.players[slot].side;
  return {
    type: M.S2C_BRIEFING, rbProtocol: RB_PROTOCOL_VERSION,
    matchId: room.matchId, token: room.seats[slot].token, slot,
    stage, remaining: Math.max(0, ends - now), players: room.roster().players,
    skipped: !!skips?.has(slot),
    ready: skips ? skips.size : humans.filter(p => p.commander).length, total: humans.length,
    picks: room.players.map(p => p && (stage === 'load' || side === p.side) ? p.commander || null : null),
    rows: Object.values(room.pool).map(row => row.map(
      ({ id, name, role, tier, modelId, charId, hp, atk, def, res, range, abilityText, text, casting,
        shellRadius, family, auraRange, physicalAura, traits, siegeTag, burst, native }) =>
        ({ id, name, role, tier, modelId, charId, hp, atk, def, res, range, abilityText, text, casting, traits, siegeTag, burst,
          family, auraRange, physicalAura, shellRadius: native?.shellRadius ?? shellRadius }))),
  };
}
export function skipPreview(room, slot, msg, now) {
  const b = room.briefing;
  if (b?.stage !== 'preview' || msg.matchId !== room.matchId || now >= b.ends ||
      !room.players[slot] || room.bots.has(slot) || b.skips.has(slot)) return;
  b.skips.add(slot);
  if (room.players.every(p => !p || room.bots.has(p.slot) || b.skips.has(p.slot))) return nextStage(room, now);
  present(room, now);
}
const taken = (room, player, id) => room.players.some(p => p?.side === player.side && p.commander === id);
export function pickCommander(room, slot, msg, now) {
  const p = room.players[slot];
  if (!p || room.bots.has(slot) || room.briefing?.stage !== 'pick' || now >= room.briefing.ends || msg.matchId !== room.matchId || p.commander ||
      typeof msg.id !== 'string' || !Object.hasOwn(COMMANDERS, msg.id)) return;
  if (taken(room, p, msg.id)) throw Error(N_('队友已选择该指挥官'));
  p.commander = msg.id;
  if (room.players.every(q => !q || q.commander || room.bots.has(q.slot))) return nextStage(room, now);
  present(room, now);
}
function present(room, now) {
  room.seats.forEach((s, i) => { if (s?.ws?.readyState === 1) room.sync(i, null, now); });
}
export function nextStage(room, now) {
  if (room.briefing.stage === 'preview') {
    room.briefing = { stage: 'pick', ends: now + 25000 };
  } else if (room.briefing.stage === 'pick') {
    for (const p of room.players) if (p && !p.commander) {
      const ids = Object.keys(COMMANDERS).filter(id => !taken(room, p, id));
      p.commander = ids[(room.seed + p.slot) % ids.length];
    }
    // [ASSUMED] The spare socket above the six reserves is for the one-off
    // material only. Keep it outside the roster, recruitment and wave counts.
    for (const p of room.players) if (p?.standard && p.commander === 'closure')
      p.wildcard = { id: ++room.serial, col: -1, row: 0 };
    room.briefing = { stage: 'load', ends: now + 2500 };
  } else {
    room.briefing = null;
    room.pendingMs = 0;
    room.clockAt = room.seats.some(s => s?.ws?.readyState === 1) ? now : null;
  }
  present(room, now);
}

export function issueCommand(room, p, msg) {
  const tick = room.tick;
  const spec = COMMANDERS[p?.commander]?.skills.find(s => s.action === msg.action);
  if (!room.c.lanes?.standard || !spec || spec.passive || room.briefing || room.winner || room.finalWorld ||
      msg.matchId !== room.matchId || tick + spec.delay >= room.c.lanes.stop ||
      commandWait(p, tick, spec) > 0) return false;
  const { action, r, delay } = spec;
  const power = commandPower(action, tick);
  let orderId;
  if (action === 'pay') {
    p.funds += power;
  } else if (action === 'aim') {
    const unit = p.plotUnits.find(u => u.id === msg.cardId && u.col >= 0);
    if (!unit || !canCalibrate(room.defs[unit.unitId]) || room.next + (room.locked ? 300 : 0) >= room.c.lanes.stop)
      return false;
    p.calibration = { id: unit.id, unitId: unit.unitId, waves: 2 };
  } else {
    const { x, y } = msg;
    if (!withinOrder(room.c, action, msg, p.side)) return false;
    let relay;
    if (action === 'relay') {
      const to = relayLanding(room.c, p.side, msg, msg.to);
      if (!to) return false;
      relay = { to };
    }
    // Only the host sets caster identity, clock, geometry and damage.
    orderId = room.record({ type: M.S2C_COMMAND, action, slot: p.slot, ownerId: p.id, side: p.side,
      x, y, r, ...relay, power, tick, triggerTick: tick + room.c.network.tacticalLeadTicks, impact: tick + delay })?.orderId;
  }
  // Private actions never enter public history. Keep only accepted casts for
  // the server's post-match report, including the non-combat orders.
  (room.commandLog ??= []).push({ ownerId:p.id, action, tick, cost:spec.cost,
    ...(action === 'pay' ? { funds:power } : action === 'aim' ? { unitId:p.calibration.unitId } :
      { orderId }) });
  p.energy = { tick, sp: spAt(p, tick) - spec.cost };
  return true;
}

export function calibrate(p, wave) {
  const mark = p.calibration;
  if (!mark) return wave;
  const spawn = wave.spawns.find(s => !s.extra && s.cardId === mark.id && s.unitId === mark.unitId);
  if (spawn) {
    spawn.calibrated = true;
    mark.waves--;
  }
  if (mark.waves <= 0 || !p.plotUnits.some(u => u.id === mark.id && u.unitId === mark.unitId)) p.calibration = null;
  return wave;
}

function casualBot(room,p) {
  const t = room.tick, nuke = room.c.tech.ghostAcademy.nuke;
  if (p.lastBotCast > t-40) return;
  const keys = heldSkills(p);
  if (p.ghostAcademy && p.nukes.sources.length && t >= 14400 && p.funds >= nuke.launchCrystalCost) keys.push('nuke');
  for (const key of keys) {
    const nuclear = key === 'nuke';
    const delay = nuclear ? room.c.network.nukeScheduleBufferTicks + nuke.warningDelaySec*10
      : room.c.network.tacticalLeadTicks + tactics[key].warning;
    if (t + delay >= room.finalTick || (!nuclear && (!tacticAvailable(key,room.c,t,false) ||
        skillWait(p,projectedSkill(p,key,t),t)))) continue;
    const point = room.vision.aim(p.side,key,nuclear ? nuke.innerRadiusTiles : tactics[key].radius,delay);
    if (!point) continue;
    room.record(room.act(p, nuclear ? {type:M.C2S_LAUNCH_NUKE,...point} :
      {type:M.C2S_CAST_TACTICAL_SKILL,skill:key,...point}));
    p.lastBotCast = t;
    room.vision.reserve(p.side,key,point,delay+(tactics[key]?.duration || 30));
    return;
  }
}

export function commandBot(room, p) {
  if (!room.vision || !p) return;
  if (p.casual) return casualBot(room,p);
  if (!p.commander) return;
  const t = room.tick, sp = spAt(p,t);
  const cast = (action, data) => issueCommand(room, p, { matchId:room.matchId, action, ...data });
  if (p.commander === 'closure') return cast('pay');
  const [first,second] = COMMANDERS[p.commander].skills;
  if (p.commander === 'faust' && !p.calibration && sp >= 30 && t % 1200 < 300) {
    const core = p.plotUnits.filter(u => u.col >= 0 && canCalibrate(room.defs[u.unitId]))
      .sort((a,b) => room.defs[b.unitId].tier - room.defs[a.unitId].tier)[0];
    if (core && cast('aim', {cardId:core.id})) return;
  }
  // Budget for the larger skill. Re-evaluate once a second rather than
  // committing to the historical wave's densest row on a fixed timer.
  const saving = {w:400,doctor:450,frost:400,glady:600,kalts2:600};
  const cycle = ['doctor','w'].includes(p.commander) ? 1500 : p.commander === 'kalts2' ? 1200 : 1800;
  for (const s of [second,first]) {
    const key = s.action;
    if (key === 'aim' || commandWait(p,t,s) || (s === first && sp < second.cost && t % cycle >= saving[p.commander])) continue;
    const delay = key === 'bomb' ? room.c.network.tacticalLeadTicks : s.delay;
    const point = room.vision.aim(p.side,key,s.r,delay);
    if (!point) continue;
    if (key === 'relay') point.to = {x:point.x + (p.side === 'BLUE' ? -3 : 3),y:point.y};
    if (cast(key,point)) {
      room.vision.reserve(p.side,key,point,s.delay+30);
      return true;
    }
  }
}
