import { MINES, mineY, postAt, richAt } from '../../shared/rb_threeLane.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { frontline } from '../sim_rb/merge.js';
import { canBuildFacility } from '../../shared/rb_rules.js';

const inMain = (u) => u.col >= 0 && u.col < 6;
const weight = (d) => 2 ** (d.tier - 1);
const guards = (p, lane) => p.plotUnits.filter((u) => postAt(p, u.col, u.row)?.lane === lane);

// Only the board and the last *released* packet enter this estimate. No target
// selection, fog or enemy inventory is read from a simulated client.
export function mainOrders(seats) {
  return seats.flatMap(({ slot, side, lane, spawns }) => {
    const main = spawns.filter((s) => s.task === 'main').map((s) => s.unitId);
    return main.length ? [{ slot, side, lane, main }] : [];
  });
}

export function reserveFront(p, defs) {
  return p.plotUnits.filter((u) => inMain(u) && frontline(defs[u.unitId]))
    .sort((a, b) => defs[b.unitId].tier - defs[a.unitId].tier || a.id - b.id)[0];
}

// [ASSUMED] One seat defends the centre. Pair up against a recent giant or
// comparable mass, relieve a contested mine, otherwise secure the richest gap.
export function teamPlan(room, side) {
  const { defs, tick, next, lastOrders, ledger } = room;
  const team = room.players.filter((p) => p?.side === side);
  const own = team.map((p) => {
    const body = p.plotUnits.filter(inMain);
    return { slot: p.slot, power: body.reduce((v, u) => v + weight(defs[u.unitId]), 0),
      front: !!reserveFront(p, defs), human: !room.bots.has(p.slot) && room.bots.size > 0, lane: p.lane };
  });
  const enemy = (lastOrders || []).filter((o) => o.side !== side && o.main?.length);
  const middle = enemy.filter((o) => o.lane === 'mid');
  const threat = middle.flatMap((o) => o.main).reduce((n, id) => n + weight(defs[id]), 0);
  const power = own.reduce((n, u) => n + u.power, 0);
  const recent = ledger.giant && tick - ledger.giant.tick <= room.c.spawning.turnIntervalSec * 10
    ? ledger.giant.side : null;
  const rich = richAt(room.seed, Math.max(900, next + 350));
  const mine = MINES.map((lane, i) => {
    const code = ledger.mines[i];
    const held = code && (code % 2 ? 'BLUE' : 'RED') === side;
    const paused = code > 2;
    const covered = team.some((a) => guards(a, lane).length);
    const value = (paused ? 8 : held ? -5 : code ? 4 : 1) + (rich === lane ? 2 : 0) + (covered ? 1 : 0);
    return { lane, paused, covered, value };
  }).sort((a, b) => b.value - a.value)[0];
  const alert = recent && recent !== side || threat > 0 && threat >= power * 1.5;
  const double = middle.length >= (own.length === 1 ? 1 : 2) && threat >= power * 0.75;
  const reason = alert ? 'defend' : recent === side ? 'escort' : mine.paused ? 'relieve' :
    double ? 'contest' : mine.value > 0 ? 'secure' : 'push';
  const orders = {};
  for (const a of own) orders[a.slot] = 'mid';
  if (reason === 'relieve' || reason === 'secure') {
    // Respect a human partner's preview. An empty seat cannot cover the middle.
    const partner = own.find((a) => a.human && a.power);
    const bots = own.filter((a) => !a.human && a.power)
      .sort((a, b) => Number(a.front) - Number(b.front) || a.power - b.power || b.slot - a.slot);
    const solo = bots.length === 1 && !partner;
    if (bots.length && (!partner || partner.lane === 'mid') &&
        (!solo || mine.paused || !mine.covered || !threat))
      orders[bots[0].slot] = mine.lane;
  }
  return { tick, wave: room.wave, side, reason, threat, power, recent, mines: [...ledger.mines], orders };
}

export function directLane(room, p) {
  if (room.locked || room.next - room.tick !== 20) return;
  const { defs, c, tick } = room;
  if (c.lanes.front) {
    if (!p.offer) room.act(p, { type: M.C2S_QUICK_SORT });
    return;
  }
  const plans = room.lanePlans ??= {};
  if (plans[p.side]?.tick !== tick) {
    plans[p.side] = teamPlan(room, p.side);
    (room.planLog ??= []).push(plans[p.side]);
  }
  const plan = plans[p.side], lane = plan.orders[p.slot];
  const act = (type, args = {}) => {
    const packet = room.act(p, { type, ...args });
    if (packet) room.record(packet);
  };
  act(M.C2S_LANE_ORDER, { action: 'select', lane });
  const body = p.plotUnits.filter(inMain);
  const front = reserveFront(p, defs);
  if (plan.reason === 'defend' && (!front || body.length < 3)) {
    const post = p.plotUnits.find((u) => u.col >= 6 && frontline(defs[u.unitId]));
    const cell = Array.from({ length: 24 }, (_, i) => ({ col: i % 6, row: Math.floor(i / 6) }))
      .find((v) => !body.some((u) => u.col === v.col && u.row === v.row));
    if (post && cell) act(M.C2S_MOVE_PLOT_UNIT, { plotUnitId: post.id, ...cell });
  }
  if (lane !== 'mid' && body.length >= 2 && !room.players.some((a) =>
    a?.side === p.side && guards(a, lane).length)) {
    const spare = body.filter((u) => u !== front && defs[u.unitId].tier < 5)
      .sort((a, b) => defs[a.unitId].tier - defs[b.unitId].tier)[0];
    if (spare) act(M.C2S_MOVE_PLOT_UNIT, { plotUnitId: spare.id, col: 6, row: lane === 'north' ? 0 : 2 });
  }
  if (!p.offer) act(M.C2S_QUICK_SORT);
  // The free Z order uses an eligible main-board card after reassignment.
  const target = p.plotUnits.filter((u) => inMain(u) && defs[u.unitId].tier <= 2)
    .sort((a, b) => defs[b.unitId].tier - defs[a.unitId].tier ||
      Number(frontline(defs[b.unitId])) - Number(frontline(defs[a.unitId])) || a.id - b.id)[0];
  if (target && p.randomSpawnUnlocked && target.id !== p.randomSpawnTargetPlotUnitId)
    act(M.C2S_ASSIGN_RANDOM_SPAWN, { plotUnitId: target.id });
  // [ASSUMED] Buy support only after the formation is established.
  if (body.length >= 5) {
    // Research and construction use the same payments as player commands.
    const key = !p.scanner ? 'scanner' : !p.engineeringBay ? 'engineeringBay' : null;
    const row = key === 'scanner' ? 0 : 2;
    if (key && p.funds >= c.tech[key].buildCost && canBuildFacility(c, p, key, -2, row))
      act(M.C2S_BUILD_TECH, { key, col: -2, row });
    if (p.engineeringBay && p.funds >= 200 && p.plotUnits.some((u) => u.col >= 6)) {
      const upgrade = ['F', 'H'].find((k) => !p.levels[k] && !p.queue[k]);
      if (upgrade) act(M.C2S_START_UPGRADE, { key: upgrade });
    }
  }
  if (p.scanner?.ready <= tick && !(p.cooldowns.scan > tick) && plan.reason !== 'secure') {
    const y = lane === 'mid' ? 0 : mineY(lane);
    if (!room.history.some((m) => m.action === 'scan' && m.side === p.side && m.y === y && m.triggerTick + 80 > tick))
      act(M.C2S_SCAN, { x: 0, y });
  }
}
