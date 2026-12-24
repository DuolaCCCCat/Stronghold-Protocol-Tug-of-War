import { operatorTierChanges, waveTierChanges } from '../shared/rb_roster.js';
import { cappedRange } from '../shared/rb_rules.js';
import { branchFactors, branchPanel } from '../shared/rb_branches.js';

// Balance against the stable eligible roster, never a random match sample.
const round = (n) => Math.round(n * 100) / 100;
// [ASSUMED] Authored operator budgets already include the original role tuning.
// A role change keeps the original denominator via budgetRole, so the new
// branch output multiplier is applied exactly once.
const operatorBaseOutput = { 突击: 0.94, 输出: 1.08 };
// Only an exact ID can keep a previous stat budget. Draws and merges always use u.tier.
export function statTier(u, balance) {
  return balance.mechanism[u.id]?.statTier ?? u.tier;
}

function sourceStats(u, raw, chars) {
  const op = chars[u.charId]?.phases.at(-1)?.attributesKeyFrames.at(-1)?.data;
  const passive = u.supportOnly && !op;
  const dps = op ? op.atk / op.baseAttackTime : raw.rawAtk / raw.bat;
  return {
    hp: op?.maxHp ?? raw.rawHp,
    def: op?.def ?? raw.rawDef,
    res: op?.magicResistance ?? raw.rawRes,
    dps: passive || !dps ? null : dps,
    range: u.range >= 3 && !u.healOnly && !u.supportOnly && !u.pulseOnly ? u.range : null,
  };
}
export function calibrateRoster(units, rawById, chars, config) {
  const { balance: b, tierStatTargets } = config;
  const result = { tiers: {}, byId: {} };
  // Freeze only the source sample. Re-tiered units consume the destination
  // budget without shifting the panels of every other member of either tier.
  const cohort = units.filter((u) => u.eligible).map((u) => ({
    u, src: sourceStats(u, rawById.get(u.id), chars), tier: statTier(u, b),
  }));
  for (const [tier, target] of Object.entries(tierStatTargets)) {
    const rows = cohort.filter((r) => r.tier === Number(tier));
    // New arrivals spend the current tier budget without changing the historical reference panel.
    const reference = cohort.filter((r) => r.u.family !== '9012' && !r.u.recruit && !r.u.sixth && !r.u.seventh &&
      (waveTierChanges[r.u.id]?.from ?? operatorTierChanges[r.u.id]?.from ?? r.tier) === Number(tier));
    const mean = {};
    for (const key of Object.keys(b.curve)) {
      const samples = reference.map((r) => r.src[key]).filter((x) => x != null);
      if (!samples.every(Number.isFinite)) throw Error('Invalid baseline ' + tier + ' ' + key);
      mean[key] = samples.length ? samples.reduce((a, x) => a + x, 0) / samples.length : 0;
    }
    result.tiers[tier] = { size: reference.length, budgetSize: rows.length, mean };
    // Bounded and monotone. A single raid boss cannot dictate a tier's HP.
    const factor = (key, x) =>
      x == null || !mean[key] ? 1 : 1 + (b.curve[key] * (x - mean[key])) / (x + mean[key]);
    // [ASSUMED] Preserve absolute reach across tiers, including tiers with a single range sample.
    const reach = (x) => round(cappedRange(
      x * b.curve.range + target.rangedReach * (1 - b.curve.range) + Math.max(0, x - 5) * b.longRangeStretch,
    ));
    for (const { u, src } of rows) {
      const melee = u.recruit ? ['MELEE_DPS', 'TANK'].includes(u.roleGroup) : u.charId
        ? chars[u.charId].position === 'MELEE'
        : !u.air && u.roleGroup !== 'AIR' && (u.frontGuard || (u.range < 3 && !u.supportOnly && !u.healOnly));
      u.melee = !!melee;
      const bonus = melee ? b.meleeBonus : { hp: 1, def: 1, res: 1 };
      const mechanism = b.mechanism[u.id] ?? b.mechanism[u.family] ?? {};
      const lifeBudget = b.phaseHp[u.id] ?? b.phaseHp[u.family] ?? 1;
      const statRole = mechanism.statRole ?? u.role;
      const [, , output] = branchFactors(statRole, melee);
      const mult = target.multiplier;
      const dps = statRole === '治疗' ? target.healerDps ?? target.dps : target.dps;
      const bias = Object.fromEntries(Object.keys(mean).map((k) => [k, factor(k, src[k])]));
      const budget = u.charId
        ? (u.atk / u.bat) * (output / (operatorBaseOutput[u.budgetRole ?? u.role] ?? output))
        : (dps * output) / (mechanism.skillCost ?? b.skillCost[u.family] ?? 1);
      const basis = {
        fixed: mechanism.fixedPanel, statRole: mechanism.statRole, melee: u.melee,
        hp: target.hp * b.hpMultiplier * mult * bias.hp * bonus.hp * (mechanism.hp ?? 1) * lifeBudget *
          (u.charId ? b.operatorHpMultiplier : 1),
        def: bias.def * bonus.def * (mechanism.def ?? 1), res: bias.res * bonus.res * (mechanism.res ?? 1),
        defCap: b.defCaps[tier], resCap: b.resCaps[tier],
        atk: u.supportOnly && !u.charId ? 0 :
          (budget / output * u.bat * mult * bias.dps * (mechanism.atk ?? 1)) / (u.volley || 1),
        atkScale: u.charId ? b.operatorAtkMultiplier : 1,
        tier: u.tier,
        speed: mechanism.speed != null ? round(u.speed * mechanism.speed) : u.speed,
      };
      Object.assign(u, branchPanel(basis, u.role));
      // Apply cadence after per-hit damage so faster attacks increase sustained DPS.
      if (mechanism.bat != null) u.bat = round(u.bat * mechanism.bat);
      if (src.range != null) {
        u.range = Math.min(mechanism.range ?? (u.recruit ? src.range : reach(src.range)), mechanism.maxRange ?? Infinity);
        bias.range = u.range / target.rangedReach;
      }
      if (u.sixth || u.seventh) u.range = Math.min(6.5, u.range);
      if (['1528', '2082'].includes(u.leader)) u.phaseRange = reach(4);
      if (![u.atk, u.hp, u.def, u.res, u.range].every(Number.isFinite))
        throw Error('Bad calibration ' + u.id);
      result.byId[u.id] = { src, bias, budget, mechanism, lifeBudget, basis };
    }
  }
  // Include reserves without letting them affect the admitted tiers' means.
  for (const u of units) {
    u.range = cappedRange(u.range);
    if (u.eligible) continue;
    u.hp = Math.round(u.hp * (u.charId ? b.operatorHpMultiplier : 1));
    u.atk = u.role === '治疗'
      ? Math.round(u.atk * b.healerAtkByTier[u.tier - 1])
      : Math.round(u.atk * (u.charId ? b.operatorAtkMultiplier : 1));
  }
  return result;
}
