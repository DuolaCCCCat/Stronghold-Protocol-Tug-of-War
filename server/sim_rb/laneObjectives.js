import { FRONT, MINES, mineY, linked, STORM_RADIUS, STORM_LIMIT, STORM_RATE, STORM_REVERSE, STORM_REST, richAt } from '../../shared/rb_threeLane.js';
import { untargetable, restore } from './traits.js';
import { advanceJunction, atMine, marchHome } from './laneMarch.js';
import { placeFormation } from './collision.js';

const sides = ['BLUE', 'RED'];
const opposite = (side) => side === 'BLUE' ? 'RED' : 'BLUE';
const circle = (u, p, r) => (u.x - p.x) ** 2 + (u.y - p.y) ** 2 <= r * r;
export function objectives(front = false) {
  if (front) return { scans: [], frames: '', winner: '', counts: { mid: [0, 0] }, siege: [],
    storm: { points: 0, ready: FRONT.first, active: null, round: 0, frozen: 0 } };
  const mine = () => ({ owner: null, paused: false, progress: { BLUE: 0, RED: 0 } });
  return { north: mine(), south: mine(), rich: null, scans: [], frames: '', winner: '',
    storm: { points: 0, ready: 900, active: null, round: 0, frozen: 0 }, counts: {}, siege: [] };
}
export function beforeCombat(w) {
  marchHome(w);
  const state = w.lanes;
  state.scans = state.scans.filter((s) => s.until > w.tick);
  const statues = w.all.filter((u) => u.kind === 'statue');
  for (const u of w.all) {
    u.onRoad = true;
    if (u.kind === 'boss') u.protectedByStatue = statues.some((v) => v.side === u.side);
    if (u.kind) continue;
    if (w.c.lanes.front) {
      u.spotted = u.x ** 2 + u.y ** 2 <= (w.c.lanes.radius ?? STORM_RADIUS) ** 2;
      continue;
    }
    u.spotted = state.scans.some((s) => s.side !== u.side && linked(s, u) && circle(u, s, 5)) ||
      MINES.some((lane) => state[lane].owner === opposite(u.side) && circle(u, { x: 0, y: mineY(lane) }, 3.8)) ||
      (u.task === 'guard' && atMine(u));
  }
}
function eligible(u) {
  return u.cardId && !u.extra && !u.minion && !u.token && !u.hidden && u.visible &&
    !u.invulnerable && !u.engineImmune && !u.waiting && !u.dead && u.hp > 0 &&
    !(u.recoverEnd > u.operatorTick) && !untargetable(u);
}
function mineTick(w, lane, group) {
  const mine = w.lanes[lane];
  const previous = mine.owner, paused = mine.paused;
  const ready = group.filter((u) => u.eligibleTicks >= 15);
  const guards = group.filter((u) => u.task === 'guard' && u.tier <= 4);
  if (!guards.some((u) => u.side === mine.owner && u.eligibleTicks >= 15)) mine.owner = null;
  for (const side of sides) {
    if (!guards.some((u) => u.side === side)) mine.progress[side] = 0;
    else if (!mine.owner && !ready.some((u) => u.side !== side)) {
      mine.progress[side]++;
      if (mine.progress[side] >= 50 && guards.some((u) => u.side === side && u.eligibleTicks >= 15))
        mine.owner = side;
    }
  }
  mine.paused = !!mine.owner && ready.some((u) => u.side !== mine.owner);
  if (mine.owner !== previous || mine.paused !== paused)
    w.events.push({ event: 'MINE', tick: w.tick, lane, owner: mine.owner, paused: mine.paused });
  return !mine.owner ? 0 : (mine.owner === 'BLUE' ? 1 : 2) + (mine.paused ? 2 : 0);
}
// [ASSUMED] Siege actor follows the marching profile, independent of the
// recruitable leader phases. Sample growth once, at the instant of capture.
export function siegeStats(tick) {
  const knots = [[1200, 18000, 650, 80, 15, 180], [3600, 32000, 950, 120, 20, 200],
    [9000, 50000, 1350, 160, 25, 220], [13200, 70000, 1600, 160, 25, 320]];
  const t = Math.max(1200, Math.min(tick, 13200));
  const i = knots.findIndex(([end], j) => j > 0 && t <= end);
  const a = knots[i - 1], b = knots[i];
  const [, hp, atk, def, res, factor] = a.map((v, j) => v + Math.round((b[j] - v) * (t - a[0]) / (b[0] - a[0])));
  return { hp, maxHp: hp, atk, def, res, siegeFactor: factor / 100 };
}
function golem(w, side, escorts) {
  const m = w.c.golem;
  const u = { id: ++w.serial, side, unitId: m.id, modelId: m.modelId, skel: m.skel, name: m.name,
    attackClip: m.attackClip, attackSeconds: m.attackSeconds, windupTicks: m.windupTicks,
    idleClip: m.idleClip, moveClip: m.moveClip, visualWidth: m.visualWidth, visualHeight: m.visualHeight,
    modelScale: m.modelScale, visualBase: m.visualBase, modelScaleY: m.modelScaleY,
    x: 0, y: 0, lane: 'mid', fresh: true, golem: true, stage: 1, fxKind: m.fxKind, tier: 5, traits: [],
    role: '坦克', roleGroup: 'TANK', damageType: 'PHYSICAL', targetMask: 'GROUND', melee: true,
    range: 1.2, radius: 0.75, speed: 1, interval: 22, bat: 2.2, cd: 0, taunt: 0,
    ...siegeStats(w.tick), siegeStats: { buildings: 0, taken: {} } };
  if (w.c.lanes.standard) u.standard = true;
  w.all.push(u);
  if (u.standard) placeFormation(w, w.all.length - 1);
  w.stats.observe(u);
  w.lanes.siege.push({ id: u.id, side, tick: w.tick, escorts, stats: u.siegeStats });
  w.events.push({ event: 'GOLEM', tick: w.tick, side, round: ++w.lanes.storm.round });
}
function stormTick(w, group) {
  const s = w.lanes.storm, front = w.c.lanes.front;
  const standard = w.c.lanes.standard;
  // Combat removes slain units before this step. The recovery clock starts
  // on the death tick, regardless of how long the siege lasted.
  const alive = w.all.find((u) => u.golem && u.hp > 0 && !u.dead);
  if (alive) {
    s.active = alive.side;
    s.ready = null;
    s.points = 0;
    return 0;
  }
  if (s.active) {
    const attacker = s.active;
    s.active = null;
    s.ready = w.tick + (front ? FRONT.rest : STORM_REST);
    // 3/4 close the corresponding 1/2 summon. Supply awaits confirmation.
    if (front) return attacker === 'BLUE' ? 3 : 4;
  }
  if (w.tick < s.ready || w.tick >= w.c.lanes.stop) return 0;
  const teams = sides.filter((side) => {
    const members = group.filter((u) => u.side === side && (front || u.eligibleTicks >= 15));
    // Leave the rearmost eligible body behind, allowing a relief column to take over.
    const sign = side === 'BLUE' ? 1 : -1;
    members.sort((a, b) => sign * (a.x - b.x) || a.id - b.id);
    // A charging blade and a bomber on a contested bombing run must be
    // allowed to cross the circle. Both still count while inside it.
    const guard = members.find((u) => !u.flyPulse && !(w.tick < u.spinEnd)) ??
      (!group.some((u) => u.side !== side) && members.find((u) => u.flyPulse));
    if (guard) guard.hold = true;
    return members.length;
  });
  if (teams.length !== 1 || (standard && s.iceUntil > w.tick)) {
    s.frozen++;
    return 0;
  }
  const side = teams[0], sign = side === 'BLUE' ? -1 : 1;
  // Tenths of one point. Spend exactly the remaining hostile progress at zero.
  const rate = standard ? 1 : front ? FRONT.capture : STORM_RATE, reverse = standard ? 2 : front ? FRONT.reverse : STORM_REVERSE;
  s.points += sign * (s.points * sign < 0 ? Math.min(reverse, Math.abs(s.points)) : rate);
  if (standard ? Math.abs(s.points) < w.c.lanes.points : Math.abs(s.points) < STORM_LIMIT) return 0;
  for (const u of group) u.hold = false;
  golem(w, side, group.filter((u) => u.side === side).length);
  s.points = 0;
  s.active = side;
  s.ready = null;
  return side === 'BLUE' ? 1 : 2;
}
export function settleLanes(w) {
  const state = w.lanes;
  const cores = sides.map((side) => w.all.find((u) => u.side === side && u.kind === 'boss')?.hp || 0);
  if (w.tick >= w.c.lanes.stop) {
    // Wait for deaths, revives and queued damage. The hard deadline still applies.
    const empty = !w.all.some(u => !u.kind && !u.dead) && !w.attacks.length && !w.warnings.length;
    state.quiet = empty ? (state.quiet || 0) + 1 : 0;
  }
  if (cores.some(hp => hp <= 0) || w.tick >= w.c.lanes.limit || state.quiet >= 30) {
    if (w.c.lanes.front && cores[0] === cores[1] && cores[0] > 0) {
      for (const u of w.all) if (u.kind === 'statue') cores[sides.indexOf(u.side)] += Math.max(0, u.hp);
    }
    state.winner = cores[0] === cores[1] ? 'DRAW' : cores[0] > cores[1] ? 'BLUE' : 'RED';
    w.events.push({ event: 'TERMINAL', tick: w.tick, winner: state.winner });
  }
  if (w.c.lanes.front) {
    const mid = [];
    for (const u of w.all) {
      u.hold = false;
      if (u.task !== 'main' || !eligible(u)) continue;
      if (w.c.lanes.standard) {
        if (u.x ** 2 + u.y ** 2 <= w.c.lanes.radius ** 2) mid.push(u);
      } else if (u.x ** 2 + u.y ** 2 <= STORM_RADIUS ** 2) mid.push(u);
    }
    state.counts.mid = sides.map((side) => mid.filter((u) => u.side === side).length);
    state.frames += state.winner ? '0' : String(stormTick(w, mid));
  } else settleMines(w);
  // The last nine frames must reach consensus before replacing the cores.
  if (w.tick % 10 === 0 || state.winner || (w.c.lanes.standard && w.tick === w.c.lanes.stop - 1)) {
    w.events.push({ event: 'LANE_INTERVAL', frames: state.frames, tick: w.tick, winner: state.winner });
    state.frames = '';
  }
}
function settleMines(w) {
  const state = w.lanes;
  const groups = { north: [], mid: [], south: [] };
  state.rich = richAt(w.c.lanes.seed, w.tick);
  for (const u of w.all) {
    if (!u.lane) continue;
    u.hold = false;
    advanceJunction(u);
    if (u.task === 'guard' && !u.waiting && atMine(u)) {
      u.stationed = true;
      if (!u.engineHidden) u.visible = true;
      if (u.hp < u.previousHp || u.targetId || u.shot === w.tick) u.lastFight = w.tick;
      u.lastFight ??= w.tick;
      if (w.tick < 13200 && w.tick - u.lastFight >= 80 && (w.tick - u.lastFight) % 10 === 0)
        restore(u, Math.round(u.maxHp * (u.medic ? 0.06 : 0.03)), w.tick);
    }
    if (u.task === 'guard') u.previousHp = u.hp;
    const inZone = u.lane === 'mid' ? u.task === 'main' && u.x ** 2 + u.y ** 2 <= STORM_RADIUS ** 2 : atMine(u);
    if (!inZone || !eligible(u)) {
      u.eligibleTicks = 0;
      continue;
    }
    u.eligibleTicks = (u.eligibleTicks || 0) + 1;
    groups[u.lane].push(u);
  }
  for (const [lane, group] of Object.entries(groups))
    state.counts[lane] = sides.map((s) => group.filter((u) => u.side === s && u.eligibleTicks >= 15).length);
  const mines = MINES.map((lane) => mineTick(w, lane, groups[lane]));
  const summon = state.winner ? 0 : stormTick(w, groups.mid);
  state.frames += mines.join('') + summon;
}
