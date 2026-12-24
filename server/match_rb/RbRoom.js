import { padFor, padPrice, nukeLevel } from '../../shared/rb_casual.js';
import { directLane, reserveFront } from './laneStrategy.js';
import { standardSeat, openCell, updateMarks, safePair } from './standardBoard.js';
import { standardCard } from './standardBalance.js';
import { salary } from '../../shared/rb_threeLane.js';
import { ROADS, MINES, postAt, surface, rate20 } from '../../shared/rb_threeLane.js';
import { frontline, antiAir } from '../sim_rb/merge.js';
import { spendSkill, updateSkills, canAimAt, tacticAvailable } from '../../shared/rb_tactical.js';
import { N_ } from '../../shared/i18n.js';
import { mergeCell, quickSort, rollTiles } from './plot.js';
import { drawRole } from '../../shared/rb_roles.js';
import { createRng } from '../sim/rng.js';
import { rollDoubleMergeOptions, buildMatchPool, mergeOption, tierFull } from '../sim_rb/merge.js';
import { assignRandomSpawnTarget, clearRandomSpawnIfConsumed } from '../sim_rb/spawnWave.js';
import { activeSlots, baseIncomeAt, research, canMerge, mergeMaterial, pair, pylonCost, saleRefund,
  TECH_BUILDINGS, canBuildFacility, BUY_RESERVES, moveError, benchBlocked, benchWait, onBench, benchAt, canDeploy } from '../../shared/rb_rules.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';

function inventory(p, defs, ...consumed) {
  const byTier = {}, byId = new Map(), unlocked = new Map();
  for (const u of p.plotUnits) {
    if ((!p.standard && onBench(u)) || consumed.includes(u)) continue;
    const tier = defs[u.unitId].tier;
    byTier[tier] = (byTier[tier] || 0) + 1;
    byId.set(u.unitId, (byId.get(u.unitId) || 0) + 1);
    if (!u.locked) unlocked.set(u.unitId, (unlocked.get(u.unitId) || 0) + 1);
  }
  return { byTier, byId, unlocked };
}

function requireRule(ok, msg = N_('指令不可用')) {
  if (!ok) throw Error(msg);
}
export class RbRoom {
  constructor(c, units, seed, fixedPool = null) {
    this.c = c;
    this.seed = seed;
    this.rng = createRng(seed);
    this.pool = fixedPool ?? buildMatchPool(units, c.matchPool.tierCaps, this.rng);
    if (!fixedPool && c.lanes?.standard) {
      for (const tier of Object.keys(this.pool)) this.pool[tier] = this.pool[tier].map(standardCard);
    }
    this.defs = Object.fromEntries(
      Object.values(this.pool)
        .flat()
        .map((u) => [u.id, u]),
    );
    this.byId = new Map(Object.entries(this.defs));
    this.tick = this.serial = 0;
    this.planLog = [];
    this.lanePlans = {};
    // Independent stream keeps recruitment and merge draws reproducible.
    const terrain = createRng(seed ^ 0x524254);
    const count = terrain.int(3);
    const tacticalTiles = rollTiles(c.map.plot, count, terrain);
    this.players = Array.from({ length: 2 * (c.rules.slotSpan ?? c.rules.teamSize) }, (_, slot) => ({
      slot,
      id: slot + 1,
      side: slot < (c.rules.slotSpan ?? c.rules.teamSize) ? 'BLUE' : 'RED',
      funds: c.economy.startingCrystals,
      ...(c.lanes && { lane: 'mid', postCount: c.map.plot.postCount, remainder: 0,
        recalls: [], draws: 0, scanner: null, randomSpawnUnlocked: true, randomSpawnCapLevel: 0 }),
      registered: [],
      recruitPairMisses: 0,
      plotUnits: [],
      tacticalTiles: c.lanes ? [] : tacticalTiles.map((t) => ({ ...t })),
      autoBuyReserve: 0,
      pylons: [],
      benches: [],
      engineeringBay: null,
      ghostAcademy: null,
      levels: { C: c.lanes ? 1 : 0, D: 0, U: 0, R: c.lanes?.front ? 1 : 0, B: c.lanes ? 1 : 0, M: 0, ...(c.lanes && { F: 0, H: 0 }) },
      autoBuy: false,
      autoMerge: 0,
      autoMergeTier: 2,
      skills: {}, sharedUntil: 0,
      nukes: { sources: c.lanes?.front ? [] : [slot + 1], spent: [] },
      cooldowns: {},
      queue: {},
      pendingMergeByTier: {},
    }));
    if (c.lanes?.standard) for (const p of this.players) standardSeat(p, c);
    if (c.casual) for (const p of this.players) {
      Object.assign(p.levels, { C: 1, R: 1, B: 1, M: 1 });
      Object.assign(p, { casual:true, draws:0, order:null, converter:null, randomSpawnUnlocked:true,
        randomSpawnCapLevel:0, autoMergeTier:3 });
    }
    this.updateSlots();
  }
  updateSlots() {
    Object.assign(this, activeSlots(this.players, this.c.rules.slotSpan ?? this.c.rules.teamSize));
  }
  credit(p, twentieths) {
    p.remainder += twentieths;
    p.funds += Math.floor(p.remainder / 20);
    p.remainder %= 20;
  }
  advance() {
    this.tick++;
    const e = this.c.economy;
    const income = this.tick % (e.incomeIntervalSec * 10) === 0 ? baseIncomeAt(this.c, this.tick) : 0;
    for (const p of this.players) {
      if (!p) continue;
      if (Object.keys(p.skills).length) updateSkills(p, this.tick);
      for (const [key, end] of Object.entries(p.queue)) {
        if (this.tick < end) continue;
        delete p.queue[key];
        p.levels[key]++;
      }
      if (p.casual) {
        p.funds += income;
        p.levels.D = Math.min(5, Math.floor(this.tick / 3600));
        p.levels.U = nukeLevel(this.tick);
        p.randomSpawnCapLevel = p.levels.D;
        if (p.order && this.tick < this.c.finale.stopSec * 10 && p.funds >= padPrice(this.c, p.order)) {
          this.buildPad(p, p.order);
          this.onBuilt?.(p);
        }
        continue;
      }
      p.randomSpawnUnlocked = !!p.levels.C;
      p.randomSpawnCapLevel = p.levels.D;
      if (this.c.lanes) {
        if (p.standard) {
          if (this.tick < this.c.lanes.stop && this.tick % 100 === 0) p.funds += salary(this.tick);
        } else this.credit(p, rate20(this.tick, this.c.lanes));
        continue;
      }
      p.funds += income;
      for (const tower of p.pylons) {
        if (this.tick - tower.last >= 10 * e.pylon.tickIntervalSec) {
          p.funds += e.pylon.crystalPerTick;
          tower.last = this.tick;
        }
      }
    }
  }
  buildPad(p, key) {
    const pad = padFor(p, key);
    requireRule(p.casual && pad);
    if (p.funds < padPrice(this.c, key)) {
      p.order = key;
      return;
    }
    p.order = null;
    p.funds -= padPrice(this.c, key);
    if (key === 'bench') p.benches.push(pad);
    else p[key] = pad;
    updateSkills(p, this.tick);
  }
  // Fill in row order, resolve all eligible pairs, then refill released cells.
  // Each purchase spends funds and each merge removes one card. Send one snapshot.
  // [ASSUMED] Keep the last space free for manual decisions. Use the
  // ordinary request/confirm path so caps and cached rolls stay authoritative.
  automate(p) {
    const { cols, rows } = this.c.map.plot;
    const canBuy = () => !p.order && p.autoBuy && p.levels.B && p.funds - this.c.economy.drawUnitCost >= p.autoBuyReserve;
    let changed = false, merged;
    do {
      if (p.standard) {
        while (canBuy()) {
          const cell = openCell(p, this.c.map.plot);
          if (!cell) break;
          this.act(p, { type: M.C2S_DRAW_UNIT, ...cell });
          changed = true;
        }
      } else if (canBuy()) {
        const occupied = new Set(p.plotUnits.filter((u) => !onBench(u) && u.col < cols).map((u) => u.row * cols + u.col));
        for (let i = 0; i < rows * cols && canBuy(); i++) {
          if (occupied.has(i)) continue;
          this.act(p, { type: M.C2S_DRAW_UNIT, col: i % cols, row: Math.floor(i / cols) });
          changed = true;
        }
      }
      merged = false;
      while (p.autoMerge && p.levels.M && !p.offer) {
        const ids = (p.standard || p.casual) ? safePair(p, this.defs, p.autoMerge) : pair(p, this.defs, undefined, p.autoMerge);
        if (!ids) break;
        this.act(p, { type: M.C2S_REQUEST_MERGE, a: ids[0], b: ids[1] });
        const { tier, options } = p.offer;
        const choices = options.filter((o) => o.tier === tier + 1 && o.tier <= p.autoMerge);
        if (!choices.length) {
          this.act(p, { type: M.C2S_CANCEL_MERGE });
          break;
        }
        const used = ids.map((id) => p.plotUnits.find((u) => u.id === id));
        if (!mergeCell(this.c.map.plot, p, used, tier + 1)) {
          this.act(p, { type: M.C2S_CANCEL_MERGE });
          break;
        }
        const match = p.casual && tier < 3 && choices.find(o => o.triggersChainMerge &&
          p.plotUnits.some(u => !u.locked && u.unitId === o.unitId && u.id !== p.randomSpawnTargetPlotUnitId));
        const choice = match || choices.find(o => o.assist) || this.rng.pick(choices);
        this.act(p, { type: M.C2S_CONFIRM_MERGE, index: options.indexOf(choice) });
        merged = changed = true;
      }
    } while (merged && canBuy());
    return changed;
  }
  resolveStandard(p) {
    let changed = false;
    if (!p.extraSlot && this.tick >= 6000 && this.c.lanes.doubleMark) {
      p.extraSlot = true;
      updateMarks(p, this.defs);
      changed = true;
    }
    if (p.reservation && this.tick >= this.c.lanes.sixth) {
      const open = p.offer;
      p.offer = p.reservation;
      p.reservation = null;
      this.act(p, { type: M.C2S_CONFIRM_MERGE, index: p.offer.index });
      if (open && canMerge(p, this.defs, open.a, open.b)) {
        this.act(p, { type: M.C2S_REQUEST_MERGE, a: open.a, b: open.b });
      }
      changed = true;
    }
    return changed;
  }
  act(p, m) {
    requireRule(!this.draft && p && this.players[p.slot] === p);
    const matchPool = this.personalPools?.[p.slot] ?? this.pool;
    const { c, tick, rng, defs } = this,
      e = c.economy,
      n = c.tech.ghostAcademy.nuke;
    if (p.casual) {
      requireRule(![M.C2S_BUILD_PYLON, M.C2S_START_UPGRADE, M.C2S_BUILD_TECH, M.C2S_BUILD_BENCH].includes(m.type));
      if (tick >= c.finale.stopSec * 10)
        requireRule([M.C2S_CAST_TACTICAL_SKILL, M.C2S_LAUNCH_NUKE, M.C2S_MOVE_PLOT_UNIT, M.C2S_QUICK_SORT].includes(m.type));
    }
    if (c.lanes?.front) {
      requireRule(!p.standard || tick < c.lanes.stop);
      requireRule([M.C2S_DRAW_UNIT, M.C2S_SELL_PLOT_UNIT, M.C2S_MOVE_PLOT_UNIT, M.C2S_TOGGLE_LOCK_PLOT_UNIT,
        M.C2S_QUICK_SORT, M.C2S_REQUEST_MERGE, M.C2S_CANCEL_MERGE, M.C2S_CONFIRM_MERGE,
        M.C2S_ASSIGN_RANDOM_SPAWN, M.C2S_SET_AUTOMATION].includes(m.type));
    }
    const reinforce = () => {
      if (p.standard || p.casual) return updateMarks(p, defs);
      if (!c.lanes?.front || p.randomSpawnTargetPlotUnitId) return;
      const anchor = p.plotUnits.find((u) => defs[u.unitId].tier <= 2);
      if (anchor) p.randomSpawnTargetPlotUnitId = anchor.id;
    };
    const inside = (col, row) =>
      Number.isInteger(col) &&
      col >= 0 &&
      col < c.map.plot.cols &&
      Number.isInteger(row) &&
      row >= 0 &&
      row < c.map.plot.rows;
    const tile = (col, row) => inside(col, row) &&
      !p.plotUnits.some((u) => u.col === col && u.row === row);
    const pay = (amount, key, cd = 0) => {
      requireRule(!key || !(p.cooldowns[key] > tick), N_('冷却中'));
      requireRule(p.funds >= amount, N_('资金不足'));
      p.funds -= amount;
      if (key) p.cooldowns[key] = tick + cd * 10;
    };
    const find = (id) => p.plotUnits.find((u) => u.id === id);
    const materials = ({ a, b, materialIds }) => {
      const first = mergeMaterial(p, a), second = mergeMaterial(p, b);
      requireRule(first && second);
      requireRule(!first.locked && !second.locked, N_('已锁定单位无法合成'));
      const valid = canMerge(p, defs, a, b);
      if (!p.standard && defs[first.unitId].tier === 5)
        requireRule(valid, N_('需持有 4 张 V 阶，其中至少 2 张未锁定，且场上没有 VI 阶单位'));
      else requireRule(valid);
      if (materialIds) requireRule(materialIds.length === 2 && materialIds[0] === a && materialIds[1] === b);
      // Both drag directions use the real card for the roll and placement.
      return first === p.wildcard ? [second, first] : [first, second];
    };
    const refreshOptions = (offer, { byTier, byId, unlocked }) => {
      offer.options = offer.options.map((o) => mergeOption(o, byId, byTier, matchPool, c.rules.maxUnitsByTier, unlocked));
    };
    const place = (unitId, col, row) => {
      requireRule(canDeploy(p, defs[unitId].tier, col, row), N_('VI 阶单位无法部署在战术地块上'));
      if (!p.registered.includes(unitId)) p.registered.push(unitId);
      p.plotUnits.push({ unitId, id: ++this.serial, ownerId: p.id, col, row, locked: false });
    };
    switch (m.type) {
      case M.C2S_ORDER_FACILITY:
        requireRule(p.casual && typeof m.key === 'string');
        if (p.order === m.key) p.order = null;
        else this.buildPad(p, m.key);
        break;
      case M.C2S_LANE_ORDER: {
        requireRule(c.lanes && ROADS.includes(m.lane));
        if (m.action === 'select') {
          p.lane = m.lane;
          p.orderTick = tick;
          break;
        }
        requireRule(MINES.includes(m.lane));
        const posts = p.plotUnits.filter((u) => postAt(p, u.col, u.row)?.lane === m.lane);
        requireRule(posts.length);
        if (m.action === 'recall') {
          for (const u of posts) {
            if (p.recalls.includes(u.id) || p.lockedRecalls?.includes(u.id)) continue;
            u.assignment = (u.assignment || 0) + 1;
            p.recalls.push(u.id);
          }
          break;
        }
        requireRule(m.action === 'raid');
        return { type: M.S2C_LANE_ORDER, action: 'raid', ownerId: p.id, lane: m.lane,
          sources: posts.map((u) => [u.id, u.assignment || 0]), triggerTick: tick + c.network.tacticalLeadTicks };
      }
      case M.C2S_SCAN: {
        const s = c.tech.scanner;
        requireRule(c.lanes && p.scanner?.ready <= tick && surface(m.x, m.y));
        pay(0, 'scan', s.cooldown / 10);
        return { type: M.S2C_LANE_ORDER, action: 'scan', ownerId: p.id, side: p.side,
          x: m.x, y: m.y, triggerTick: tick + c.network.tacticalLeadTicks };
      }
      case M.C2S_DEMOLISH_TECH:
        requireRule(c.lanes && TECH_BUILDINGS.includes(m.key) && p[m.key]);
        p.funds += Math.floor(c.tech[m.key].buildCost / 2);
        p[m.key] = null;
        if (m.key === 'engineeringBay') p.autoMerge = 0;
        break;
      case M.C2S_QUICK_SORT:
        requireRule(!p.offer && Object.keys(m).length === 1);
        quickSort(c.map.plot, p, defs);
        break;
      case M.C2S_BUILD_BENCH:
        requireRule(p.benches.length < e.bench.maxCount, N_('观战席已达上限'));
        requireRule(Object.keys(m).length === 3 && canBuildFacility(c, p, 'bench', m.col, m.row),
          N_('请选择设施区内的空格'));
        pay(e.bench.cost);
        p.benches.push({ col: m.col, row: m.row });
        break;
      case M.C2S_DEMOLISH_BENCH:
        requireRule(Object.keys(m).length === 3 && benchAt(p, m.col, m.row));
        requireRule(!p.plotUnits.some((u) => u.col === m.col && u.row === m.row), N_('请先移走观战席上的干员'));
        if (c.lanes) p.funds += Math.floor(e.bench.cost / 2);
        p.benches = p.benches.filter((b) => b.col !== m.col || b.row !== m.row);
        break;
      case M.C2S_DEMOLISH_PYLON: {
        requireRule(Object.keys(m).length === 3 && Number.isInteger(m.col) && Number.isInteger(m.row));
        const index = p.pylons.findIndex(({ col, row }) => col === m.col && row === m.row);
        requireRule(index >= 0);
        p.pylons.splice(index, 1);
        break;
      }
      case M.C2S_BUILD_PYLON:
        requireRule(p.pylons.length < e.pylon.baseMaxCount, N_('已达资源开采站上限'));
        requireRule(canBuildFacility(c, p, 'pylon', m.col, m.row), N_('请选择设施区内的空格'));
        pay(pylonCost(c, p), 'tower', e.pylon.cooldownSec);
        p.pylons.push({ col: m.col, row: m.row, last: tick });
        break;
      case M.C2S_DRAW_UNIT: {
        requireRule(tile(m.col, m.row) || (p.standard && benchAt(p, m.col, m.row) &&
          !p.plotUnits.some(u => u.col === m.col && u.row === m.row)), N_('需要空格'));
        requireRule(!p.standard || m.col < 0 || p.plotUnits.filter(u => !onBench(u)).length < p.capacity,
          N_('出战已满，请交换或合成'));
        const pool = matchPool[1].filter((d) => d.tier === 1);
        requireRule(pool.length);
        pay(e.drawUnitCost);
        // Locked copies count towards ownership, but cannot complete a pair.
        const { byId, unlocked } = inventory(p, defs);
        let recruit;
        if ((c.lanes || p.casual) && p.draws < 2)
          recruit = rng.pick(pool.filter(u => (p.draws ? antiAir : frontline)(u) && (!p.casual || !byId.has(u.id))));
        if (c.lanes || p.casual) p.draws++;
        if (!recruit && p.recruitPairMisses >= c.rules.recruitPairPity - 1) {
          const candidates = pool.filter((u) => unlocked.has(u.id));
          const singles = candidates.filter((u) => byId.get(u.id) === 1);
          if (candidates.length) recruit = rng.pick(singles.length ? singles : candidates);
        }
        recruit ??= drawRole(pool, rng);
        place(recruit.id, m.col, m.row);
        reinforce();
        if (p.offer) refreshOptions(p.offer, inventory(p, defs, ...p.offer.materialIds.map(find)));
        p.recruitPairMisses = unlocked.has(recruit.id) ? 0 : p.recruitPairMisses + 1;
        break;
      }
      case M.C2S_SELL_PLOT_UNIT: {
        requireRule(p.levels.R === 1, N_('需先研究解除协议'));
        const u = find(m.plotUnitId);
        requireRule(u && u.ownerId === p.id && !p.offer);
        const refund = saleRefund(defs[u.unitId].tier);
        if (p.reservation?.materialIds.includes(u.id)) p.reservation = null;
        clearRandomSpawnIfConsumed(p, [u.id]);
        p.plotUnits.splice(p.plotUnits.indexOf(u), 1);
        p.funds += refund;
        reinforce();
        break;
      }
      case M.C2S_MOVE_PLOT_UNIT: {
        const u = find(m.plotUnitId);
        const other = p.plotUnits.find((v) => v.col === m.col && v.row === m.row);
        requireRule(u && (inside(m.col, m.row) || postAt(p, m.col, m.row) || benchAt(p, m.col, m.row)));
        const error = moveError(p, defs, u, m.col, m.row, other, tick);
        if (error === benchBlocked) {
          const seconds = Math.ceil(benchWait(p, tick) / c.sim.tickRateHz);
          throw Object.assign(Error(error.replace('{seconds}', seconds)), { msgid: error, params: { seconds } });
        }
        requireRule(!error, error);
        // One shared deadline survives sales, demolition and bench-to-bench moves.
        // Only the first placement on an empty bench is free.
        if (!p.standard && onBench(u) !== (m.col < 0)) {
          const firstParking = !onBench(u) && !p.plotUnits.some(onBench) && p.cooldowns.bench == null;
          p.cooldowns.bench = firstParking ? 0 : tick + e.bench.cooldownTicks;
        }
        if (c.lanes && (u.col >= 6 || m.col >= 6)) {
          for (const card of [u, other].filter(Boolean)) {
            card.assignment = (card.assignment || 0) + 1;
            p.recalls = p.recalls.filter((id) => id !== card.id);
            p.lockedRecalls = p.lockedRecalls?.filter((id) => id !== card.id);
            clearRandomSpawnIfConsumed(p, [card.id]);
          }
        }
        if (other) Object.assign(other, { col: u.col, row: u.row });
        Object.assign(u, { col: m.col, row: m.row });
        if (p.standard) reinforce();
        if (p.offer) refreshOptions(p.offer, inventory(p, defs, ...p.offer.materialIds.map(find)));
        break;
      }
      case M.C2S_TOGGLE_LOCK_PLOT_UNIT: {
        const u = find(m.plotUnitId);
        requireRule(u);
        if (p.reservation?.materialIds.includes(u.id)) p.reservation = null;
        u.locked = !u.locked;
        if (p.offer) refreshOptions(p.offer, inventory(p, defs, ...p.offer.materialIds.map(find)));
        break;
      }
      case M.C2S_REQUEST_MERGE: {
        const used = materials(m);
        const [a, b] = used;
        const tier = defs[a.unitId].tier;
        requireRule(matchPool[tier + 1]?.length);
        const remaining = inventory(p, defs, ...used);
        const { byTier, byId } = remaining;
        const { maxUnitsByTier } = c.rules;
        // Merging a different tier can free a slot. Keep both rolls until this tier is confirmed.
        const state = tierFull(tier + 1, byTier, maxUnitsByTier) ? 'blocked' : 'open';
        const cache = (p.pendingMergeByTier[tier] ??= {});
        const roll = (cache[state] ??= rollDoubleMergeOptions({
          sourceTier: tier,
          sourceUnitId: a.unitId,
          postConsumeOwnedMap: byId,
          ownedByTier: byTier,
          maxUnitsByTier,
          matchPool,
          upgradeRates: c.rules.mergeComposition.flexSlotUpgradeRates,
          rng,
        }));
        if (p.standard && tier === 1 && !p.everThird && !p.assisted && p.draws >= 8) {
          const match = p.plotUnits.find(u => !u.locked && defs[u.unitId].tier === 2 &&
            u.id !== p.randomSpawnTargetPlotUnitId && !(p.secondManual && u.id === p.secondTarget));
          if (match) {
            const up = roll.options.find(o => o.tier === 2);
            if (up) {
              const preferred = roll.options.find(o => o.unitId === match.unitId) ?? up;
              Object.assign(preferred, { unitId: match.unitId, assist: true });
              p.assisted = true;
            }
          }
        }
        p.offer = {
          a: a.id,
          b: b.id,
          materialIds: used.map((u) => u.id),
          tier,
          upgradeBlocked: roll.upgradeBlocked,
          options: roll.options,
        };
        refreshOptions(p.offer, remaining);
        break;
      }
      case M.C2S_CANCEL_MERGE:
        if (p.standard && m.reservation === true) { p.reservation = null; break; }
        p.offer = null;
        break;
      case M.C2S_CONFIRM_MERGE: {
        const o = p.offer;
        requireRule(o && Number.isInteger(m.index) && o.options[m.index]);
        const used = materials(o);
        const [a, b] = used;
        const choice = o.options[m.index];
        requireRule(defs[a.unitId].tier === o.tier);
        const tier = defs[choice.unitId]?.tier;
        requireRule(tier === choice.tier && (tier === o.tier || tier === o.tier + 1));
        if (p.standard && tier === 6 && tick < c.lanes.sixth) {
          requireRule(!p.reservation);
          p.reservation = { ...o, index: m.index };
          p.offer = null;
          break;
        }
        const { byTier } = inventory(p, defs, ...used);
        requireRule(!tierFull(tier, byTier, c.rules.maxUnitsByTier), N_('该阶单位已达人数上限'));
        const cell = mergeCell(c.map.plot, p, used, tier);
        requireRule(cell, N_('请先腾出普通空格'));
        const inherit = p.casual && tier <= 2 && o.materialIds.includes(p.randomSpawnTargetPlotUnitId);
        clearRandomSpawnIfConsumed(p, o.materialIds);
        p.plotUnits = p.plotUnits.filter((u) => !used.includes(u));
        place(choice.unitId, cell.col, cell.row);
        if (inherit) p.randomSpawnTargetPlotUnitId = this.serial;
        if (b === p.wildcard) p.wildcard = null;
        if (p.standard && tier === 3) p.everThird = true;
        reinforce();
        delete p.pendingMergeByTier[o.tier];
        p.offer = null;
        break;
      }
      case M.C2S_BUILD_TECH:
        requireRule(TECH_BUILDINGS.includes(m.key) && !p[m.key]);
        requireRule(canBuildFacility(c, p, m.key, m.col, m.row), N_('设施区需要连续的 2×2 空格'));
        pay(c.tech[m.key].buildCost);
        p[m.key] = { col: m.col, row: m.row,
          ...(m.key === 'scanner' && { ready: tick + c.tech.scanner.buildTicks }) };
        break;
      case M.C2S_SET_AUTOMATION:
        requireRule(!c.lanes || (m.value !== 6 && m.tier !== 6));
        requireRule(!p.standard || m.key !== 'M' || (m.value ?? m.tier ?? 0) <= 3);
        requireRule((p.casual || p.engineeringBay || p.standard || (c.lanes && m.key === 'B')) &&
          (m.key === 'B' || m.key === 'M') && p.levels[m.key] === 1);
        if (m.key === 'B') {
          requireRule(m.tier === undefined && m.enabled === undefined);
          if (m.reserve !== undefined) {
            requireRule(m.value === undefined && BUY_RESERVES.includes(m.reserve));
            p.autoBuyReserve = m.reserve;
          } else {
            requireRule(typeof m.value === 'boolean');
            p.autoBuy = m.value;
          }
          if (p.autoBuy) this.automate(p);
        } else {
          requireRule(m.reserve === undefined);
          // Selecting a tier never changes the switch, including while disabled.
          if (m.enabled !== undefined) {
            // A click following a slide may arrive before the client sees the new target.
            requireRule(typeof m.enabled === 'boolean' && m.tier === undefined && m.value === undefined);
            p.autoMerge = m.enabled ? p.autoMergeTier : 0;
          } else if (m.tier !== undefined) {
            requireRule(m.value === undefined && [2, 3, 4, 5, 6].includes(m.tier));
            p.autoMergeTier = m.tier;
            if (p.autoMerge) p.autoMerge = m.tier;
          } else {
            requireRule([0, 2, 3, 4, 5, 6].includes(m.value));
            p.autoMerge = m.value;
            if (m.value) p.autoMergeTier = m.value;
          }
          if (p.autoMerge) this.automate(p);
        }
        break;
      case M.C2S_START_UPGRADE: {
        const k = m.key;
        requireRule(typeof k === 'string' && Object.hasOwn(p.levels, k));
        requireRule(p.engineeringBay && (k !== 'U' || (p.ghostAcademy && !p.nukes.spent.length && p.nukes.sources.length)));
        requireRule(k !== 'D' || p.levels.C, N_('先解锁额外刷兵'));
        const r = research(c, p, k);
        requireRule(!p.queue[k] && p.levels[k] < r.max, N_('已满级或研究中'));
        pay(r.cost, k, r.cd);
        p.queue[k] = tick + r.seconds * 10;
        break;
      }
      case M.C2S_ASSIGN_RANDOM_SPAWN:
        if (p.standard && m.second) {
          const target = find(m.plotUnitId);
          requireRule(p.extraSlot && target && target.col >= 0 && defs[target.unitId].tier <= 2 &&
            target.id !== p.randomSpawnTargetPlotUnitId);
          p.secondTarget = target.id;
          p.secondManual = true;
          break;
        }
        requireRule(!c.lanes || find(m.plotUnitId)?.col < 6);
        requireRule(p.randomSpawnUnlocked, N_('先解锁额外刷兵'));
        requireRule(assignRandomSpawnTarget(p, find(m.plotUnitId), this.byId).ok, N_('只能指定 I 或 II 阶单位'));
        if (p.standard && p.secondTarget === p.randomSpawnTargetPlotUnitId) {
          p.secondTarget = null;
          reinforce();
        }
        break;
      case M.C2S_CAST_TACTICAL_SKILL:
        requireRule(Object.keys(m).length === 4 && canAimAt(c, p.side, m.skill, m.x, m.y));
        requireRule(tacticAvailable(m.skill, c, tick, this.finalWorld) && spendSkill(p, m.skill, tick), N_('战术技能不可用'));
        return {
          type: M.S2C_TACTICAL_SKILL_SCHEDULED, skill: m.skill, side: p.side,
          ownerId: p.id, x: m.x, y: m.y, triggerTick: tick + c.network.tacticalLeadTicks,
        };
      case M.C2S_LAUNCH_NUKE:
        requireRule(!p.casual || tick + c.network.nukeScheduleBufferTicks + n.warningDelaySec * 10 < c.finale.startSec * 10);
        requireRule(p.ghostAcademy && p.nukes.sources.length && tick >= n.initialLockSec * 10 && canAimAt(c, p.side, 'nuke', m.x, m.y));
        pay(n.launchCrystalCost);
        p.nukes.spent.push(p.nukes.sources.shift());
        delete p.queue.U;
        return {
          type: M.S2C_NUKE_SCHEDULED,
          side: p.side,
          ownerId: p.id,
          x: m.x,
          y: m.y,
          level: p.levels.U,
          triggerTick: tick + c.network.nukeScheduleBufferTicks,
        };
      default:
        throw Error(N_('未知指令'));
    }
    if (m.type === M.C2S_CONFIRM_MERGE) updateSkills(p, tick);
  }
  botLane(p) {
    directLane(this, p);
  }
  bot(p) {
    if (this.c.lanes) this.botLane(p);
    const { byTier } = inventory(p, this.defs);
    // Never consume a garrison or the last melee body in an automatic bot merge.
    const keep = this.c.lanes && reserveFront(p, this.defs);
    const candidates = this.c.lanes
      ? p.plotUnits.filter((u) => u !== keep && u.col >= 0 && u.col < 6) : p.plotUnits;
    const upgradeable = candidates.filter((u) =>
      !tierFull(this.defs[u.unitId].tier + 1, byTier, this.c.rules.maxUnitsByTier),
    );
    const [a, b] = (p.standard || p.casual) ? safePair(p, this.defs, 6, true) || [] : this.c.lanes
      ? pair({ ...p, plotUnits: upgradeable }, this.defs, undefined, 5) || []
      : pair({ ...p, plotUnits: upgradeable }, this.defs) || pair(p, this.defs) || [];
    if (a) {
      this.act(p, { type: M.C2S_REQUEST_MERGE, a, b });
      const used = p.offer.materialIds.map((id) => mergeMaterial(p, id));
      const scores = p.offer.options.map((o) => (p.offer.tier !== 5 || o.isUpgrade) && mergeCell(this.c.map.plot, p, used, o.tier)
        ? o.tier * 10 + (o.ownedCount ? 1 : 0) : -1);
      if (Math.max(...scores) < 0) this.act(p, { type: M.C2S_CANCEL_MERGE });
      else this.act(p, { type: M.C2S_CONFIRM_MERGE, index: scores.indexOf(Math.max(...scores)) });
    }
    const target = p.plotUnits.find((u) => u.col < this.c.map.plot.cols && this.defs[u.unitId].tier <= 2);
    if (p.levels.C && !p.randomSpawnTargetPlotUnitId && target)
      this.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: target.id });
    const { cols, rows } = this.c.map.plot;
    const free = Array.from({ length: cols * rows }, (_, i) => ({
      col: cols - 1 - (i % cols),
      row: Math.floor(i / cols),
    })).filter((t) => !p.plotUnits.some((u) => t.col === u.col && t.row === u.row));
    const t = this.rng.pick(free),
      e = this.c.economy;
    if (this.c.lanes) {
      if (p.standard) {
        const cell = openCell(p, this.c.map.plot);
        if (cell && p.funds >= e.drawUnitCost) this.act(p, { type: M.C2S_DRAW_UNIT, ...cell });
        return;
      }
      if (t && p.funds >= e.drawUnitCost) return this.act(p, { type: M.C2S_DRAW_UNIT, ...t });
      return;
    }
    if (p.casual) {
      if (this.tick >= this.c.finale.stopSec * 10) return;
      for (const [at,key] of [[4200, 'converter'], [6600, 'engineeringBay'], [9600, 'ghostAcademy']]) {
        if (this.tick >= at && !p[key]) {
          if (p.funds >= padPrice(this.c, key)) this.buildPad(p, key);
          return;
        }
      }
      if (t && p.funds >= e.drawUnitCost) this.act(p, { type: M.C2S_DRAW_UNIT, ...t });
      if (!p.offer && this.tick % 300 === 100) quickSort(this.c.map.plot, p, this.defs);
      return;
    }
    // [ASSUMED] Recruit first, then pack tech from the top and mines from the bottom.
    if (t && !p.plotUnits.some((u) => !onBench(u)) && p.funds >= e.drawUnitCost)
      return this.act(p, { type: M.C2S_DRAW_UNIT, ...t });
    if (
      this.tick >= 300 &&
      p.pylons.length < e.pylon.baseMaxCount &&
      !(p.cooldowns.tower > this.tick) &&
      p.funds >= pylonCost(this.c, p)
    ) {
      for (let row = this.c.map.plot.rows - 1; row >= 0; row--)
        for (let col = -this.c.map.plot.facilityCols; col < 0; col++)
          if (canBuildFacility(this.c, p, 'pylon', col, row))
            return this.act(p, { type: M.C2S_BUILD_PYLON, col, row });
    }
    for (const key of TECH_BUILDINGS) {
      if (!this.c.tech[key] || p[key] || p.funds < this.c.tech[key].buildCost) continue;
      const col = -this.c.map.plot.facilityCols;
      for (let row = 0; row < this.c.map.plot.rows; row++)
        if (canBuildFacility(this.c, p, key, col, row))
          return this.act(p, { type: M.C2S_BUILD_TECH, key, col, row });
    }
    if (p.engineeringBay && this.tick % 40 === 0) {
      for (const key of ['C', 'D']) {
        const r = research(this.c, p, key);
        if (
          (key === 'D' && !p.levels.C) ||
          p.queue[key] ||
          p.levels[key] >= r.max ||
          p.cooldowns[key] > this.tick
        )
          continue;
        if (p.funds >= r.cost) return this.act(p, { type: M.C2S_START_UPGRADE, key });
        if (key === 'C') return;
      }
    }
    if (t && p.funds >= e.drawUnitCost && (p.levels.C || p.queue.C))
      this.act(p, { type: M.C2S_DRAW_UNIT, ...t });
  }
}
