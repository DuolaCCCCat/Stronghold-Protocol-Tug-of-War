// server/sim_rb/merge.js
// 确定性合成（2 合 1）三选一与开局限量活跃池抽样
// 严格零 非确定性随机数，仅依赖 Stronghold-Protocol 的 createRng

import { DOUBLE_UPGRADE_RATE, FIFTH_MATERIALS, fifthMergeMode, TIER_LABELS, TIER_LIMITS } from '../../shared/rb_rules.js';
import { approvedEnemy } from '../../shared/rb_roster.js';
import { groundCard } from '../../shared/rb_threeLane.js';
import { drawRole } from '../../shared/rb_roles.js';

function combatant(u) {
  return u.charId ? u.tier < 4 || (u.reviewed && u.casting) : approvedEnemy(u);
}

export { DOUBLE_UPGRADE_RATE };
export const frontline = (u) => groundCard(u) && u.melee && !u.healOnly && !u.supportOnly;
export const antiAir = (u) => u.targetMask !== 'GROUND' && !u.healOnly && !u.supportOnly && u.atk > 0;
const splash = (u) => u.traits.includes('splash') || u.roleGroup === 'AOE';
const arts = (u) => u.damageType === 'ARTS' && !u.healOnly;
const piercing = (u) => u.family === '1118' || u.damageType === 'TRUE' || u.ignoreDefPct > 0 || u.traits.includes('trueDamage');

function lanePool(candidates, tier, count, families, rng) {
  const picked = [];
  const shuffled = shuffleDet(candidates, rng);
  const take = (filter) => {
    const u = shuffled.find((v) => filter(v) && !families.has(v.family || v.id));
    if (!u) throw Error('Missing reviewed lane role ' + tier + '/' + filter.name);
    families.add(u.family || u.id);
    picked.push(u);
  };
  if (tier === 1) {
    take((u) => u.trueSight);
    take(piercing);
    take(frontline);
    take(antiAir);
  }
  if (tier === 2) {
    take(splash);
    take(arts);
  }
  while (picked.length < count) take(() => true);
  return picked;
}

// A separate random stream keeps the recommended deck and subsequent draws unchanged.
export function laneChoices(pool, units, caps, rng) {
  const used = new Set(Object.values(pool).flat().map((u) => u.family || u.id));
  return Object.values(pool).map((base) => {
    const tier = base[0].tier;
    const row = [...base];
    const options = units.filter((u) => u.tier === tier && u.eligible && combatant(u) &&
      !caps[tier].excludedIds?.includes(u.id) && !used.has(u.family || u.id));
    for (const u of shuffleDet(options, rng)) {
      if (used.has(u.family || u.id)) continue;
      used.add(u.family || u.id);
      row.push({ ...u, mergeable: base[0].mergeable });
      if (row.length === base.length + 2) break;
    }
    return row;
  });
}

function shuffleDet(arr, rng) {
  const res = [...arr];
  for (let i = res.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [res[i], res[j]] = [res[j], res[i]];
  }
  return res;
}

// [ASSUMED] Skip a support guarantee that would force every available support into the match.
function guaranteedGroups(candidates, quotas) {
  return Object.entries(quotas).flatMap(([role, count]) => {
    const group = candidates.filter((u) => u.role === role);
    return role === '辅助' && group.length <= count ? [] : [[group, count]];
  });
}

// IV and V share the same quotas, VI has no guarantees.
// Missing roles leave open slots. Never consume score or variation draws here.
function randomTier(candidates, { total, quotas }, rng) {
  const picked = [];
  for (const [group, count] of guaranteedGroups(candidates, quotas)) {
    picked.push(...shuffleDet(group, rng).slice(0, count));
  }
  const rest = candidates.filter((u) => !picked.includes(u));
  return picked.concat(shuffleDet(rest, rng)).slice(0, total);
}

/**
 * 开局从全量敌人库中，按每阶上限 + 二级职能配额构建本局活跃卡池
 * @param {Array<object>} allUnits rb_units_all.json 单位数组
 * @param {object} tierCaps rb_config.json -> matchPool.tierCaps
 * @param {object} rng createRng(seed) 实例
 */
export function buildMatchPool(allUnits, tierCaps, rng) {
  const tiers = Object.keys(tierCaps).map(Number);
  const matchPool = Object.fromEntries(tiers.map((t) => [t, []]));
  const variation = new Map();
  const families = new Set();
  const styles = new Set();
  const style = (u) =>
    [u.roleGroup, u.damageType, u.targetMask, u.trueSight, !!u.burst, ...u.traits].join('/');
  const score = (u) =>
    variation.get(u.id) +
    (u.nominated ? 2 : 0) +
    (families.has(u.family || u.id) ? 0 : 25) +
    (styles.has(style(u)) ? 0 : 4) +
    (u.traits.length ? 1 : 0) +
    // [ASSUMED] Tier I seventh-batch kits use the reviewed native
    // weight. Without it, plain I-tier melee nominations almost never enter a room.
    (u.nativeMode === '原项目技能' || (u.seventh && u.tier === 1) ? 13 : u.original || u.seventh ? 6 : 0) +
    (u.charId ? 5 : 0) +
    (u.trueSight ? 6 : 0) +
    (u.healOnly ? 6 : 0) +
    (u.casting ? 1 : 0);

  for (const tier of tiers) {
    const cfg = tierCaps[String(tier)];
    if (!cfg.total) continue;
    const candidates = allUnits.filter((u) => u.tier === tier && u.eligible && !cfg.excludedIds?.includes(u.id) && combatant(u));
    if (candidates.length < cfg.total) throw Error('Insufficient reviewed units for ' + TIER_LABELS[tier - 1]);
    const withMergeFlag = (u) => ({ ...u, mergeable: !!tierCaps[tier + 1]?.total });
    if (cfg.mode === 'lanes') {
      matchPool[tier] = lanePool(candidates, tier, cfg.total, families, rng).map(withMergeFlag);
      continue;
    }
    if (cfg.mode === 'random') {
      matchPool[tier] = randomTier(candidates, cfg, rng).map(withMergeFlag);
      continue;
    }
    for (const u of candidates) variation.set(u.id, rng() * 24);
    const pickedIds = new Set();
    const picked = [];

    // 1. 按二级职能配额保底抽样
    for (const [group, count] of guaranteedGroups(candidates, cfg.quotas)) {
      const roleList = shuffleDet(group, rng);
      for (let i = 0; i < count && roleList.length; i++) {
        roleList.sort((a, b) => score(b) - score(a));
        const u = roleList.shift();
        picked.push(u);
        pickedIds.add(u.id);
        families.add(u.family || u.id);
        styles.add(style(u));
      }
    }

    // 2. 若某职能库存不足导致未满上限，从同阶剩余单位补齐
    if (picked.length < cfg.total) {
      const rest = shuffleDet(
        candidates.filter((u) => !pickedIds.has(u.id)),
        rng,
      );
      while (rest.length && picked.length < cfg.total) {
        // III keeps the seeded shuffle for its open slots. Scoring can exclude
        // the only medic from every draw even after removing its quota.
        if (!cfg.randomRemainder) rest.sort((a, b) => score(b) - score(a));
        const u = rest.shift();
        picked.push(u);
        families.add(u.family || u.id);
        styles.add(style(u));
      }
    }

    matchPool[tier] = picked.map(withMergeFlag);
  }

  return matchPool;
}

export function tierFull(tier, counts, limits = TIER_LIMITS) {
  return (counts[tier] || 0) >= (limits[tier] ?? Infinity);
}

// A cached roll can be reopened with different materials or a new VI on the plot.
export function mergeOption(option, byId, byTier, matchPool, limits = TIER_LIMITS, unlocked = byId) {
  const { unitId, tier } = option;
  const ownedCount = byId.get(unitId) || 0;
  const unlockedFifths = tier === 5 ? matchPool[5].reduce((n, d) => n + (unlocked.get(d.id) || 0), 0) : 0;
  const mode = tier === 5
    ? fifthMergeMode({ 5: (byTier[5] || 0) + 1, 6: byTier[6] }, limits)
    : 'same';
  const triggersChainMerge = !!matchPool[tier + 1]?.length && !tierFull(tier + 1, byTier, limits) &&
    (mode === 'any' ? unlockedFifths + 1 >= FIFTH_MATERIALS : mode === 'same' && unlocked.has(unitId));
  return { ...option, ownedCount, triggersChainMerge };
}

/**
 * 可升阶时至少 1 个同级 + 1 个下一级，V 合 VI 按 100% 灵活槽固定 2 VI + 1 V。V 满时 IV 仅重随同阶，VI 满时禁止 V 合成。
 * 【防作弊要求】调用方必须将返回结果缓存在 player.pendingMergeByTier[sourceTier] 中：
 * - 点击“取消”不得清空该缓存，再次请求同阶合成时直接返回缓存结果
 * - 仅在 CONFIRM_MERGE 成功执行后清空该阶位缓存
 */
export function rollDoubleMergeOptions({
  sourceTier,
  sourceUnitId,
  postConsumeOwnedMap,
  ownedByTier,
  maxUnitsByTier = TIER_LIMITS,
  matchPool,
  upgradeRates = DOUBLE_UPGRADE_RATE,
  rng,
}) {
  if (!matchPool[sourceTier + 1]?.length) {
    return { options: [], upgradeBlocked: true };
  }

  const target = sourceTier + 1;
  const counts = ownedByTier ?? Object.fromEntries(Object.entries(matchPool).map(([tier, pool]) =>
    [tier, pool.reduce((n, u) => n + (postConsumeOwnedMap.get(u.id) || 0), 0)],
  ));
  const canRollNextTier = !tierFull(target, counts, maxUnitsByTier);
  if (sourceTier === 5 && !canRollNextTier) return { options: [], upgradeBlocked: true };

  let slotTiers;
  if (!canRollNextTier) {
    slotTiers = [sourceTier, sourceTier, sourceTier];
  } else {
    const rate = upgradeRates[sourceTier] ?? upgradeRates[String(sourceTier)] ?? 0.2;
    const doubleUp = rng() < rate;
    slotTiers = doubleUp
      ? [sourceTier, sourceTier + 1, sourceTier + 1] // 1 同级 + 2 下一级
      : [sourceTier, sourceTier, sourceTier + 1]; // 2 同级 + 1 下一级
  }

  // 打乱 3 格顺序，让高阶不固定出现在最右侧
  slotTiers = shuffleDet(slotTiers, rng);

  const chosenIds = new Set();
  const chosenRoles = new Set();
  const options = [];

  for (const targetTier of slotTiers) {
    const isUpgrade = targetTier > sourceTier;
    const poolForTier = matchPool[targetTier] || [];
    const basePool = poolForTier.filter((u) => !chosenIds.has(u.id) && (isUpgrade || u.id !== sourceUnitId));
    const diversePool = basePool.filter((u) => !chosenRoles.has(u.role));
    const finalPool = diversePool.length > 0 ? diversePool : basePool.length > 0 ? basePool : poolForTier;
    const pick = drawRole(finalPool, rng);

    chosenIds.add(pick.id);
    chosenRoles.add(pick.role);

    options.push(mergeOption({
      unitId: pick.id,
      tier: targetTier,
      role: pick.role,
      roleGroup: pick.roleGroup,
      isUpgrade,
    }, postConsumeOwnedMap, counts, matchPool, maxUnitsByTier));
  }

  return {
    options,
    upgradeBlocked: !canRollNextTier,
  };
}
