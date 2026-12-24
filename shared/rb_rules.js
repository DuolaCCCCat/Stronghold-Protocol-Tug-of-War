import { casualPay, squadSize } from './rb_casual.js';
import { postAt, rate20, perSecond, salary } from './rb_threeLane.js';
import { N_ } from './i18n.js';

// Fixed objectives share combat stats. Only the identity and Spine set differ.
export const CORE_MODELS = Object.freeze({
  BLUE: Object.freeze({ modelId: 'enemy_9013_acstmk', name: N_('假想敌：胄'), prefix: '' }),
  RED: Object.freeze({ modelId: 'enemy_9029_acfnc', name: N_('假想敌：械'), prefix: 'A_' }),
});

export const TIER_LABELS = Object.freeze(['I', 'II', 'III', 'IV', 'V', 'VI']);
// Per-player plot slots. The shared match pool has separate draft sizes.
export const TIER_LIMITS = Object.freeze({ 5: 4, 6: 1 });
// [ASSUMED] Shared by both sides. A burst locks all five gauges until it ends.
export const RB_ELEMENT_GAUGE_MAX = 500;
// [ASSUMED] Chance that the flexible merge slot offers a second upgrade.
export const DOUBLE_UPGRADE_RATE = Object.freeze({ 1: 0.75, 2: 0.70, 3: 0.65, 4: 0.60, 5: 1 });
// [ASSUMED] RB mobile units, including skill extensions. Fixed defenses use their own reach.
export const BOMB_RELOAD_TICKS = 100;
export const MAX_UNIT_RANGE = 7;
export const BUY_RESERVES = Object.freeze([0, 200, 400, 600, 800]);
// Only a built bench can hold a plot unit in the negative workshop columns.
export const onBench = (u) => u.col < 0;
export const benchAt = (p, col, row) => !!p.benches?.some((b) => b.col === col && b.row === row);
export const tacticalAt = (p, col, row) =>
  col < 0 ? undefined : p.tacticalTiles?.find((tile) => tile.col === col && tile.row === row)?.type;
const benchTier = (tier) => tier === 5 || tier === 6;
export const canDeploy = (p, tier, col, row) =>
  p.standard ? (col >= 0 || benchAt(p, col, row)) :
  p.postCount && col >= 6 ? tier <= 4 && !!postAt(p, col, row) : col < 0 ? benchTier(tier) && benchAt(p, col, row) : tier !== 6 || !tacticalAt(p, col, row);
export const benchWait = (p, tick) => Math.max(0, (p.cooldowns?.bench ?? 0) - tick);
export const benchBlocked = N_('观战席替换冷却中，还需 {seconds} 秒');
export function moveError(p, defs, unit, col, row, other, tick = 0) {
  if (!unit || unit === other) return N_('指令不可用');
  if (col < 0 && !benchAt(p, col, row)) return N_('请拖至己方观战席或备战区');
  if (p.standard) {
    if (onBench(unit) && col >= 0 && !other && p.plotUnits.filter((u) => !onBench(u)).length >= p.capacity)
      return N_('出战已满，请交换或合成');
    return;
  }
  if ((col < 0 && !benchTier(defs[unit.unitId].tier)) || (onBench(unit) && other && !benchTier(defs[other.unitId].tier)))
    return N_('观战席仅可放置 V、VI 阶干员');
  if (onBench(unit) !== (col < 0) && benchWait(p, tick)) return benchBlocked;
  if (p.postCount && ((col >= 6 && !canDeploy(p, defs[unit.unitId].tier, col, row)) ||
      (other && unit.col >= 6 && !canDeploy(p, defs[other.unitId].tier, unit.col, unit.row))))
    return N_('驻防格仅限 I–IV 阶');
  if (!canDeploy(p, defs[unit.unitId].tier, col, row) ||
      (other && !canDeploy(p, defs[other.unitId].tier, unit.col, unit.row)))
    return N_('VI 阶单位无法部署在战术地块上');
  if (onBench(unit) !== (col < 0)) {
    const entering = onBench(unit) ? unit : other;
    const leaving = onBench(unit) ? other : unit;
    if (entering) {
      const tier = defs[entering.unitId].tier;
      const active = p.plotUnits.filter((v) => !onBench(v) && v !== leaving && defs[v.unitId].tier === tier);
      if (active.length >= TIER_LIMITS[tier]) return tier === 5
        ? N_('场上 V 阶已达上限，请直接拖到场上 V 阶位置进行互换')
        : N_('场上 VI 阶已达上限，请直接拖到场上 VI 阶位置进行互换');
    }
  }
  return null;
}
export const canSwap = (...args) => !moveError(...args);
// Calibration belongs to one card and its deployed originals. Never add it
// to skill geometry or to attacks against structures.
export const markedCard = (p, card) => !!card && !!p.calibration &&
  p.calibration.id === card.id && p.calibration.unitId === card.unitId;
export const calibrationBonus = (u, target) =>
  u?.calibrated && !target?.kind ? .5 : 0;
export const basicHealRange = u => (u.casting?.type === 'veil' ? u.range : 5) + calibrationBonus(u);
export const aimBonus = (u) => u.tactical === 'aim' && u.tier !== 6 ? 0.5 : 0;
export const shieldDamage = (u, amount) =>
  u.tactical === 'shield' && u.tier !== 6 ? amount * 0.85 : amount;
// [ASSUMED] RB has no map-wide unit skills. Use centre-to-centre distance.
export const LOCAL_SKILL_RADIUS = 5;
export const KNIGHT_ENRAGE_RADIUS = 10;
export const RAID_RADIUS = 6;
export const cappedRange = (range) => Math.min(MAX_UNIT_RANGE, range);
// [ASSUMED] The mortar's calibrated range is a hard cap, including target radius and wind-up.
// Only these two local operator skills may acquire targets beyond seven tiles.
export const skillReachLimit = (u) =>
  u.casting?.type === 'closur' ? 8 : u.casting?.type === 'aglna2' ? 7.5 : MAX_UNIT_RANGE;
export const attackRangeLimit = (u) =>
  u.seventh || u.casting?.type === 'leizi2' ? 6.5 :
  u.patrol || u.kind === 'outpost' || u.unitId === 'enemy_1024_mortar' ? u.range : skillReachLimit(u) + aimBonus(u);

// The HUD counts down to the next wave. A pre-sent snapshot does not count as a spawn.
export function wavesSpawned(c, tick) {
  if (c.casual) tick = Math.min(tick, c.finale.stopSec * 10 - 1);
  const { firstWaveDelaySec, turnIntervalSec } = c.spawning;
  return Math.max(0, 1 + Math.floor((tick - firstWaveDelaySec * 10) / (turnIntervalSec * 10)));
}
export function activeSlots(players, teamSize) {
  const slots = players.flatMap((p, i) => p ? [i] : []);
  return { activeBlue: slots.filter((i) => i < teamSize), activeRed: slots.filter((i) => i >= teamSize) };
}
export function waveSlots({ activeBlue, activeRed }, wave) {
  return [activeBlue, activeRed].map((slots) => slots.length ? slots[wave % slots.length] : null);
}

export function baseIncomeAt(c, tick) {
  if (c.casual) return tick < c.finale.stopSec * 10 ? casualPay(tick) : 0;
  if (c.lanes?.standard) return tick >= c.lanes.stop ? 0 : salary(tick + 1);
  if (c.lanes) return perSecond(rate20(tick + 1, c.lanes));
  const e = c.economy;
  return Math.min(e.maxBaseIncome ?? 200,
    e.baseIncome + Math.floor(wavesSpawned(c, tick) / e.incomeWaveStep) * e.incomeWaveBonus);
}
// Total per marked plot, including the original unit. D raises only the upper bound.
export function randomSpawnBounds(c, level = 0) {
  if (c.casual) return { min: squadSize(level * 3600), max: squadSize(level * 3600) };
  const { randomSpawnUnlock: unlock, randomSpawnUpgrade: upgrade } = c.tech.engineeringBay;
  return {
    min: unlock.minSpawnCount,
    max: unlock.initialMaxSpawnCount + level * upgrade.capBonusPerLevel,
  };
}
export function pylonCost(c, p) {
  const tower = c.economy.pylon;
  return p.pylons.length || p.cooldowns?.tower != null ? tower.cost : tower.firstCost;
}
// Negative columns always mean screen-left, even when red's soldier columns flip.
// Facility positions are top-left anchors. Never accept a client-provided size.
export const TECH_BUILDINGS = ['engineeringBay', 'ghostAcademy', 'scanner'];
export const facilitySize = (key) => key === 'pylon' || key === 'bench' ? 1 : TECH_BUILDINGS.includes(key) || key === 'converter' ? 2 : 0;
export const buildKey = (action) => action === 'S' ? 'pylon' : action === 'bench' ? 'bench' : TECH_BUILDINGS.includes(action) ? action : null;
export function facilityAt(p, col, row) {
  for (const key of p.casual ? [...TECH_BUILDINGS, 'converter'] : TECH_BUILDINGS) {
    const a = p[key];
    if (a && col >= a.col && col < a.col + 2 && row >= a.row && row < a.row + 2) return key;
  }
  if (benchAt(p, col, row)) return 'bench';
  return p.pylons.some((a) => a.col === col && a.row === row) ? 'pylon' : null;
}
export function canBuildFacility(c, p, key, col, row) {
  if ((key === 'scanner' && !c.lanes) || (key === 'converter' && !c.casual)) return false;
  const size = facilitySize(key);
  if (!size || !Number.isInteger(col) || !Number.isInteger(row) || col < -c.map.plot.facilityCols ||
      col + size > 0 || row < 0 || row + size > c.map.plot.rows) return false;
  if (key === 'pylon' && p.pylons.length >= c.economy.pylon.baseMaxCount) return false;
  if (key === 'bench' && (p.benches?.length || 0) >= c.economy.bench.maxCount) return false;
  if (TECH_BUILDINGS.includes(key) && p[key]) return false;
  for (let i = col; i < col + size; i++)
    for (let j = row; j < row + size; j++) if (facilityAt(p, i, j)) return false;
  return true;
}
export function saleRefund(tier) {
  if (!Number.isInteger(tier) || tier < 1 || tier > TIER_LABELS.length) throw Error('Invalid tier');
  return 100 * 2 ** (tier - 1);
}
export function upgrades(c) {
  const b = c.tech.engineeringBay;
  return {
    C: b.randomSpawnUnlock,
    D: b.randomSpawnUpgrade,
    U: c.tech.ghostAcademy.nuke.powerUpgrade,
    R: b.releaseProtocol,
    B: b.autoBuy,
    M: b.autoMerge,
    ...(c.lanes && { F: { cost: 200, researchTimeSec: 30 }, H: { cost: 200, researchTimeSec: 30 } }),
  };
}
export function research(c, p, key) {
  const u = upgrades(c)[key],
    lv = p.levels[key];
  return {
    cost: u.cost ?? u.costBase + lv * u.costStep,
    max: u.maxLevel ?? u.maxUpgradeCount ?? 1,
    seconds: u.researchTimeSec,
    cd: u.cooldownSec ?? (u.cooldownBaseSec || 0) + lv * (u.cooldownStepSec || 0),
  };
}
export const FIFTH_REQUIRED = 4;
export const FIFTH_MATERIALS = 2;
export function fifthMergeMode(counts, limits = TIER_LIMITS) {
  if (counts[6] >= limits[6]) return 'blocked';
  return counts[5] >= FIFTH_REQUIRED ? 'any' : 'blocked';
}
// Only merge operations may look up the extra material by ID.
export function mergeMaterial(p, id) {
  return p.wildcard && p.wildcard.id === id ? p.wildcard : p.plotUnits.find(u => u.id === id);
}
// Each group contains interchangeable plot IDs, in placement order.
export function mergeGroups(p, defs, { manual = false, maxTier = 6 } = {}) {
  const counts = { 5: 0, 6: 0 };
  for (const u of p.plotUnits) {
    if ((!p.standard && onBench(u))) continue;
    const tier = defs[u.unitId].tier;
    if (tier === 5 || tier === 6) counts[tier]++;
  }
  const mode = p.standard && counts[5] >= 2 && !counts[6] ? 'any' : fifthMergeMode(counts);
  const groups = new Map();
  const wildcards = [];
  for (const u of p.plotUnits) {
    // Locked copies occupy slots (including V/VI caps), but are never materials.
    if (u.locked || (!p.standard && onBench(u)) || p.reservation?.materialIds.includes(u.id)) continue;
    const def = defs[u.unitId];
    if (!def.mergeable || def.tier >= maxTier || (def.tier === 5 && (mode === 'blocked' || p.reservation))) continue;
    // Separate pairs keep two different I cards from matching each other.
    if (p.standard && p.wildcard && def.tier === 1) wildcards.push([u.id, p.wildcard.id]);
    // A deliberate drag can still reroll two IVs, but never suggest it when V is full.
    if (!manual && def.tier === 4 && counts[5] >= TIER_LIMITS[5]) continue;
    const key = def.tier === 5 && mode === 'any' || p.standard && def.tier >= 3 ? def.tier : u.unitId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u.id);
  }
  return [...groups].filter(([key, ids]) => ids.length >= (key === 5 ? FIFTH_MATERIALS : 2))
    .map(([, ids]) => ids).concat(wildcards);
}
export function canMerge(p, defs, a, b) {
  return a !== b && mergeGroups(p, defs, { manual: true }).some((ids) => ids.includes(a) && ids.includes(b));
}
export function pair(p, defs, id, maxTier = 6) {
  const mark = p.randomSpawnTargetPlotUnitId;
  let fallback, markedWildcard;
  for (const ids of mergeGroups(p, defs, { maxTier })) {
    if (id != null && !ids.includes(id)) continue;
    // Prefer a normal pair, even if it contains the reinforcement target.
    if (p.wildcard && ids[1] === p.wildcard.id) {
      if (ids[0] !== mark) return fallback ?? ids;
      markedWildcard = ids;
      continue;
    }
    if (defs[p.plotUnits.find((u) => u.id === ids[0]).unitId].tier === 5)
      return (id == null ? ids : [id, ...ids.filter((v) => v !== id)]).slice(0, FIFTH_MATERIALS);
    const free = ids.filter((v) => v !== mark && v !== id);
    if (id != null && id !== mark) free.unshift(id);
    if (free.length >= 2) return free.slice(0, 2);
    fallback ??= [free[0], mark];
  }
  return fallback ?? markedWildcard;
}
export function inLane(n, x, y) {
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= n.validXBounds[0] &&
    x <= n.validXBounds[1] &&
    y >= n.validYBounds[0] &&
    y <= n.validYBounds[1]
  );
}
