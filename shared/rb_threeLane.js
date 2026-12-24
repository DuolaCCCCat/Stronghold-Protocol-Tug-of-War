// [ASSUMED] PvP v0.3. All distances used by the simulation are planar.
export const THREE_LANE = 'rb_3lane_tactical_exp';
export const FRONTLINE = 'rb_frontline';
export const STANDARD = 'rb_standard_2v2';
// [ASSUMED] One point per simulation tick, double reversal. Freeze while escorting.
export const STANDARD_RULES = Object.freeze({
  version: 4, standard: true, strip: true, sweep: true, doubleMark: false, radius: 3,
  tower: 12, core: 20, end: 28,
  first: 750, points: 300, stop: 15000, limit: 16200, sixth: 9600, capacity: 14,
});
export const salary = (tick) => tick <= 3000 ? 80 : tick <= 6000 ? 100 : 120;
export const LANE_VERSION = 1;
// [ASSUMED] All objective timings are in simulation ticks, including the HUD.
export const FRONT = {
  end: 24, core: 18, tower: 9.5, first: 450, capture: 4, reverse: 8,
  rest: 450, supply: 100, limit: 9600, overtime: 5400,
};
// Wave version also salts spawn RNG. Version the economy separately.
export const LANE_ECONOMY_VERSION = 2;
export const ROADS = ['north', 'mid', 'south'];
export const MINES = ['north', 'south'];
// [ASSUMED] Compact deck. All dimensions are in simulation tiles.
export const HALF_LENGTH = 32, HALF_WIDTH = 4, BRIDGE_HALF = 1.8;
export const CORE_X = 25, FORK_X = 29, POST_X = 8.5, MINE_Y = 13;
export const STATUE_X = (CORE_X + POST_X) / 2, HUB_RADIUS = 6.25;
export const MINE_RADIUS = 3.8, MINE_DECK = 4.4, STORM_RADIUS = 4;
// Tenths of a percent at 10 Hz. First contest at 90s. [ASSUMED] 50s
// uncontested from neutral, 25s to erase a full hostile meter.
export const STORM_LIMIT = 1000, STORM_RATE = 2, STORM_REVERSE = 4, STORM_REST = 800;
export function stormTicksLeft(points, side, front = false) {
  const aligned = side === 'BLUE' ? -points : points;
  return Math.ceil(Math.max(0, -aligned) / (front ? FRONT.reverse : STORM_REVERSE)) +
    Math.ceil((STORM_LIMIT - Math.max(0, aligned)) / (front ? FRONT.capture : STORM_RATE));
}
export const mineY = (lane) => lane === 'north' ? -MINE_Y : MINE_Y;
export const groundCard = (u) => u.roleGroup !== 'AIR' && !u.air && u.casting?.type !== 'leizi2' &&
  !['1171', '2125', '2025', '10045'].includes(u.family);
const richRound = (tick) => tick < 900 ? -1 : Math.floor((tick - 900) / 1200);
export const nextRichTick = (tick) => 900 + (richRound(tick) + 1) * 1200;
export const richAt = (seed, tick) => tick < 900 ? null : MINES[((seed & 1) + richRound(tick)) % 2];

// Integer twentieths per tick at 10 Hz. Unmarked saved configs predate light income.
export const perSecond = (amount20) => amount20 / 2;
const legacy = (lanes) => lanes != null && (lanes.economyVersion ?? 1) < 2;
export const rate20 = (tick, lanes) => lanes?.front ? 14 : (tick <= 3600 ? 9 : tick <= 9000 ? 11 : 14) - Number(legacy(lanes));
export const mineRate20 = (lanes, tick, lane) =>
  (richAt(lanes.seed, tick) === lane ? 2 : 1) + Number(legacy(lanes));

// Only the last committed frame supplies rates. Codes 3/4 retain ownership but pay nothing.
export function confirmedIncome({ c, self, confirmed, confirmedMines, checking, catching }) {
  const mines = {};
  let bonus = 0, enemyDouble = 0;
  if (confirmed > 0 && confirmedMines?.length === 2 && checking == null && !catching) {
    for (const [i, lane] of MINES.entries()) {
      const code = confirmedMines[i];
      if (!Number.isInteger(code) || code < 1 || code > 4) continue;
      const side = code === 1 || code === 3 ? 'BLUE' : 'RED';
      const rate = code <= 2 ? perSecond(mineRate20(c.lanes, confirmed, lane)) : 0;
      mines[lane] = { side, rate };
      if (side === self.side) bonus += rate;
    }
    if (MINES.every((lane) => mines[lane]?.rate && mines[lane].side !== self.side))
      enemyDouble = mines.north.rate + mines.south.rate;
  }
  return { mines, bonus, enemyDouble };
}
// The world may trail the confirmed tick across a rotation. Use the same
// snapshot for the HUD, radar and physical sockets while income is displayed.
export function mineDisplay(g, mines = confirmedIncome(g).mines) {
  const mineTick = mines.north || mines.south ? g.confirmed : Math.max(g.world.tick, g.confirmed ?? 0);
  return { mines, mineTick, rich: richAt(g.c.lanes.seed, mineTick) };
}

export function postAt(p, col, row) {
  if (!p.postCount || !Number.isInteger(col) || !Number.isInteger(row)) return null;
  if (col < 6 || col > 7 || row < 0 || row >= 4) return null;
  const index = row % 2 * 2 + col - 6;
  return index < p.postCount ? { lane: MINES[Math.floor(row / 2)], index } : null;
}

export function road(side, lane, task = 'main') {
  const dir = side === 'BLUE' ? 1 : -1;
  const y = mineY(lane);
  const outbound = [[-FORK_X, 0], [-26, y * 10 / MINE_Y], [-21, y], [-6, y], [0, y]];
  // Each team owns only the approach from its own base. Main columns
  // and released guards share the mine-to-hub bridge, then push down mid.
  const crossing = [[0, y], [0, 0], [POST_X, 0], [CORE_X, 0]];
  const points = lane === 'mid' ? [[-FORK_X, 0], [0, 0], [CORE_X, 0]]
    : task === 'guard' ? outbound : task === 'raid' ? crossing :
      outbound.concat(crossing.slice(1));
  return points.map(([x, y]) => ({ x: dir * x, y }));
}
// The playable deck is flat. Only the outside maintenance steps descend.
// Construct the two exact tangent fillets on the blue south approach once.
// Geometry, movement clearance and targeting all mirror these same primitives.
export const TURN_RADIUS = 4;
function approach() {
  const [start, first, second, , end] = road('BLUE', 'south', 'guard');
  const direction = (a, b) => {
    const x = b.x - a.x, y = b.y - a.y;
    const length = Math.sqrt(x*x + y*y);
    return { x: x/length, y: y/length };
  };
  const parts = [];
  let cursor = start;
  for (const [a, b, c] of [[start, first, second], [first, second, end]]) {
    const u = direction(a, b), v = direction(b, c);
    const trim = TURN_RADIUS * (u.y*v.x - u.x*v.y) / (1 + u.x*v.x + u.y*v.y);
    const entry = { x: b.x - u.x*trim, y: b.y - u.y*trim };
    const exit = { x: b.x + v.x*trim, y: b.y + v.y*trim };
    const center = { x: entry.x + u.y*TURN_RADIUS, y: entry.y - u.x*TURN_RADIUS };
    parts.push({ a: cursor, b: entry, u }, { a: entry, b: exit, u, v, center });
    cursor = exit;
  }
  parts.push({ a: cursor, b: end, u: direction(cursor, end) });
  return parts;
}
export const OUTER_APPROACH = approach();

export function segmentDistance2(x, y, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
  return (x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2;
}
export function surface(x, y, radius = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const a = -Math.abs(x), b = Math.abs(y);
  if ((b <= HALF_WIDTH - radius && -a <= HALF_LENGTH - radius) ||
      x * x + b * b <= (HUB_RADIUS - radius) ** 2) return 'mid';
  const lane = y < 0 ? 'north' : 'south';
  if (a * a + (b - MINE_Y) ** 2 <= (MINE_DECK - radius) ** 2) return lane;
  if (b <= MINE_Y && -a <= BRIDGE_HALF - radius) return lane;
  const width = BRIDGE_HALF - radius;
  if (width < 0 || b > MINE_Y + width) return null;
  for (const part of OUTER_APPROACH) {
    if (!part.center) {
      if (segmentDistance2(a, b, part.a, part.b) <= width * width) return 'outer';
      continue;
    }
    const dx = a - part.center.x, dy = b - part.center.y;
    if (dx*part.u.x + dy*part.u.y < 0 || dx*part.v.x + dy*part.v.y > 0) continue;
    const d2 = dx*dx + dy*dy;
    if (d2 >= (TURN_RADIUS - width) ** 2 && d2 <= (TURN_RADIUS + width) ** 2) return 'outer';
  }
  return null;
}
// Adjacent mouths connect to the deck, never through a workshop or across a gap.
export function linked(a, b) {
  if (a.standard || b.standard) return true;
  const x = a.x, y = Math.abs(a.y), X = b.x, Y = Math.abs(b.y);
  if (y <= HALF_WIDTH && Y <= HALF_WIDTH) return true;
  const low = Math.min(y, Y), high = Math.max(y, Y);
  if (low > HALF_WIDTH && a.y * b.y < 0) return false;
  if (low <= HALF_WIDTH) {
    if (high > HALF_WIDTH + 3.5) return false;
    const deck = Math.abs(y <= HALF_WIDTH ? x : X), elevated = Math.abs(y <= HALF_WIDTH ? X : x);
    return elevated <= HUB_RADIUS ? deck <= HUB_RADIUS : deck >= CORE_X - 2 && x * X > 0;
  }
  if (low >= MINE_Y - BRIDGE_HALF) return true;
  if (Math.max(Math.abs(x), Math.abs(X)) <= HUB_RADIUS) return true;
  return Math.min(Math.abs(x), Math.abs(X)) >= 20 && x * X > 0;
}

export function threeLaneConfig(base, size, seed, units) {
  if (![1, 2].includes(size)) throw Error('Invalid team size');
  const c = structuredClone(base);
  c.lanes = { version: LANE_VERSION, economyVersion: LANE_ECONOMY_VERSION, seed, limit: 16800 };
  Object.assign(c.rules, { variant: THREE_LANE, teamSize: size, slotSpan: base.rules.teamSize,
    mode: size + 'v' + size, maxTier: 5, structureDestroyBounty: { statue: 0, outpost: 0 } });
  Object.assign(c.spawning, { mode: 'simultaneous', firstWaveDelaySec: 30, syncLeadSec: 1.5,
    turnIntervalSec: size === 1 ? 25 : 40 });
  Object.assign(c.network, { milestoneConsensusMinClients: size + 1, heartbeatIntervalSec: 0.2 });
  Object.assign(c.economy, { startingCrystals: 400, drawUnitCost: 200, incomeIntervalSec: 1,
    baseIncome: perSecond(rate20(1, c.lanes)) });
  c.economy.pylon.baseMaxCount = 0;
  c.tech.scanner = { buildCost: 150, buildTicks: 150, cooldown: 800, duration: 80, radius: 5 };
  c.tech.engineeringBay.randomSpawnUnlock.cost = 0;
  c.tech.ghostAcademy.buildCost = 200;
  c.tech.ghostAcademy.nuke.validYBounds = [-18, 18];
  Object.assign(c.map.plot, { cols: 6, rows: 4, localFrontCol: 5, islandSpacing: 10.5, borderPaddingTiles: 0.3, postCount: size === 1 ? 3 : 2 });
  Object.assign(c.map.spawnBoard, { cols: 6, rows: 4, blueOrigin: { x: -32, y: -2 }, redOrigin: { x: 26, y: -2 } });
  c.map.corridor.walkableXBounds = [-HALF_LENGTH, HALF_LENGTH];
  c.map.corridor.walkableYBounds = [-18, 18];
  c.map.barrierZones = [];
  Object.assign(c.map, { xBounds: [-34, 34], yBounds: [-19, 19], widthTiles: 68, heightTiles: 38 });
  for (const [i, list] of [c.map.plot.bluePlots, c.map.plot.redPlots].entries()) {
    for (const [j, plot] of list.entries()) {
      plot.originX = (i ? 12.5 : -12.5) - 3;
      plot.originY = (j ? 7.35 : -7.35) - 2;
      plot.inactive = j >= size;
    }
  }
  const patriot = units.find((u) => u.id === 'enemy_1506_patrt');
  const scale = 1.65;
  c.golem = { ...patriot, visualWidth: patriot.visualWidth * scale, visualHeight: patriot.visualHeight * scale,
    visualBase: patriot.visualBase * scale, modelScale: patriot.modelScale * scale };
  // Only the presentation is shared with the recruitable boss. Never
  // expose his revival, command aura or spear skills on the siege actor.
  for (const key of ['leader','bossData','commandAura','skills','abilityText','burst']) delete c.golem[key];
  c.matchPool.tierCaps = Object.fromEntries([6, 6, 5, 4, 3].map((total, i) =>
    [i + 1, { total, quotas: {}, mode: 'lanes', excludedIds: [c.golem.id, 'enemy_1092_mdgint'] }]));
  c.patrol = c.treasure = c.coreShield = null;
  c.finale = { warningSec: 99998, startSec: 99999 };
  // [ASSUMED] A full core survives even an unescorted 26-minute siege.
  Object.assign(c.structuresBlue.boss, { position: [-CORE_X, 0], hp: 280000, atk: 1050,
    bonusAtkVsEliteOrBoss: 1050, atkIntervalSec: 1, rangeTiles: 7, trueSightRadiusTiles: 7, pulse: null });
  Object.assign(c.structuresBlue.statue, { position: [-STATUE_X, 0], hp: 55000, atk: 900, atkIntervalSec: 1.2,
    rangeTiles: 5.5, trueSightRadiusTiles: 5.5 });
  Object.assign(c.outpost, { position: [-POST_X, 0], hpRatio: 0.4, atk: 650, atkIntervalSec: 1.8,
    rangeTiles: 4, trueSightRadiusTiles: 4 });
  return c;
}

// [ASSUMED] One street, one public objective. Reuse the lane simulation,
// personal formations, and shared pool without any flow from the two mines.
export function frontlineConfig(base, size, seed, units) {
  const c = threeLaneConfig(base, size, seed, units);
  Object.assign(c.lanes, { front: true, version: 2, limit: FRONT.limit });
  c.rules.variant = FRONTLINE;
  Object.assign(c.spawning, { firstWaveDelaySec: 25, turnIntervalSec: 30 });
  Object.assign(c.economy, { startingCrystals: 600, baseIncome: perSecond(rate20(1, c.lanes)) });
  Object.assign(c.tech.engineeringBay.randomSpawnUnlock, { minSpawnCount: 2, initialMaxSpawnCount: 2 });
  Object.assign(c.map.plot, { front: true, postCount: 0, facilityCols: 0, islandSpacing: 6.5 });
  Object.assign(c.map.spawnBoard, { blueOrigin: { x: -FRONT.end, y: -2 },
    redOrigin: { x: FRONT.end - c.map.plot.cols, y: -2 } });
  for (const list of [c.map.plot.bluePlots, c.map.plot.redPlots])
    for (const plot of list) {
      plot.front = true;
      plot.originX = Math.sign(plot.originX) * 11 - 3;
    }
  Object.assign(c.map.corridor, { walkableXBounds: [-FRONT.end, FRONT.end], walkableYBounds: [-HALF_WIDTH, HALF_WIDTH] });
  Object.assign(c.map, { xBounds: [-26, 26], yBounds: [-12, 12], widthTiles: 52, heightTiles: 24 });
  c.outpost = null;
  Object.assign(c.structuresBlue.boss, { position: [-FRONT.core, 0], hp: 160000, atk: 800,
    bonusAtkVsEliteOrBoss: 800, atkIntervalSec: 1, rangeTiles: 6, trueSightRadiusTiles: 6 });
  Object.assign(c.structuresBlue.statue, { position: [-FRONT.tower, 0], hp: 36000, atk: 740,
    atkIntervalSec: 1.3, rangeTiles: 4, trueSightRadiusTiles: 4 });
  return c;
}

export function standardConfig(base, size, seed, units, setback = 2) {
  if (size !== 2) throw Error('Standard requires two players per side');
  const c = frontlineConfig(base, size, seed, units);
  Object.assign(c.lanes, STANDARD_RULES);
  // [ASSUMED] Fresh armies on the same street, within the standard 27 minute cap.
  c.finale = { ...base.finale, warningSec: 1440, startSec: 1500, maxDurationSec: 120 };
  // [ASSUMED] Move each defence line and its six ranks together. Only the
  // neutral street changes length. The offline probe can replay the old gap.
  const { tower, core, end } = c.lanes;
  const delta = setback - 2;
  Object.assign(c.lanes, { tower: tower + delta, core: core + delta, end: end + delta });
  Object.assign(c.rules, { variant: STANDARD, maxTier: 6, maxUnitsByTier: { 5: 4, 6: 1 } });
  // [ASSUMED] Keep two-card merges. Widen the three flexible tiers only.
  for (const [tier, total] of [[3, 6], [4, 5], [5, 4]])
    c.matchPool.tierCaps[tier] = { ...c.matchPool.tierCaps[tier], total };
  c.matchPool.tierCaps[6] = { ...base.matchPool.tierCaps[6], total: 4 };
  // Standard uses Patriot exclusively for siege. The original golem is
  // a normal selectable unit again, without any of the siege privileges.
  for (const cap of Object.values(c.matchPool.tierCaps))
    if (cap.excludedIds) cap.excludedIds = cap.excludedIds.filter(id => id !== 'enemy_1092_mdgint');
  Object.assign(c.economy, { baseIncome: salary(1), incomeIntervalSec: 10 });
  // One south concourse for both viewers. Blue A/B, then red A/B. Only
  // the direction of deployment (including reserves) mirrors on red.
  const board = c.map.plot;
  Object.assign(board, { standard: true, rows: 8, facilityCols: 1, islandSpacing: 8.2, commandGap: 7 });
  for (const [side, plots] of [board.bluePlots,board.redPlots].entries()) {
    for (const [i, plot] of plots.entries()) {
      const rank = i < size ? i : -1;
      const inner = (board.cols + board.facilityCols + board.commandGap) / 2;
      const centre = side ? inner + i * board.islandSpacing : -inner - (size-1-rank)*board.islandSpacing;
      Object.assign(plot, { standard: true, originX: centre - (board.cols + (side ? 1 : -1)*board.facilityCols)/2,
        originY: 8 });
    }
  }
  const edge = c.lanes.end;
  Object.assign(c.map.spawnBoard, { rows: 8, blueOrigin: { x: -edge, y: -4 },
    redOrigin: { x: edge - c.map.plot.cols, y: -4 } });
  Object.assign(c.map.corridor, { walkableXBounds: [-edge,edge], walkableYBounds: [-6,6] });
  Object.assign(c.map, { xBounds: [-edge-2,edge+2], yBounds: [-9,17], widthTiles: 2*edge+4, heightTiles: 26 });
  c.structuresBlue.boss.position = [-c.lanes.core, 0];
  Object.assign(c.structuresBlue.statue, { position: [-c.lanes.tower, 0], rangeTiles: 6, trueSightRadiusTiles: 6 });
  return c;
}
