import { canonicalRole, roles } from './rb_roles.js';

// [ASSUMED] RB branch budgets. Armour scales both DEF and the weighted RES budget.
export const defaultBranches = {
  坦克: { hp: 1.75, armor: 1, output: 0.74, taunt: 1 },
  突击: { hp: 1.29, armor: 0.55, output: 1.175, taunt: 0 },
  输出: { hp: 0.69, armor: 0.15, output: 1.35, taunt: 0 },
  辅助: { hp: 0.77, armor: 0.18, output: 0.8, taunt: -1 },
  治疗: { hp: 0.68, armor: 0.12, output: 0.85, taunt: 0 },
};
// [ASSUMED] Calibrated against sustained effective HPS, I to VI.
export const defaultHealerAtkByTier = [0.16, 0.21, 0.26, 0.4, 1.34, 1.52];
export const defaultHealingCurve = { teamScale: 1.8, floor: 0.45, soloMultiplier: 1.95, bonusDecay: 0.25 };
// Older snapshots and explicit overrides used a fixed small-team decay.
export const legacyHealingBonus = { soloMultiplier: 1, bonusDecay: 1.25 };
export function healingDraft(curve = defaultHealingCurve) {
  const { teamScale, soloMultiplier, bonusDecay, floor = defaultHealingCurve.floor } = { ...legacyHealingBonus, ...curve };
  return { teamScale, soloMultiplier, bonusDecay, floor };
}
export const defaultFalloff = {
  start: 1.5, full: 5.5,
  tank: [0.12, 0.18, 0.24, 0.30, 0.36, 0.42],
  assault: [0.07, 0.11, 0.15, 0.19, 0.23, 0.27],
  melee: [0.04, 0.06, 0.09, 0.12, 0.15, 0.18],
};
export const bands = ['tank', 'assault', 'melee'];

export function branchFactors(role, melee, branches = defaultBranches) {
  const { hp, armor, output } = branches[canonicalRole(role)];
  // Preserve the established close-combat budgets under branch edits.
  if (melee && role === '输出') return [hp * 1.03 / 0.69, armor * 0.36 / 0.15, output];
  if (melee && role === '辅助') return [hp * 1.08 / 0.77, armor * 0.38 / 0.18, output];
  return [hp, armor, output];
}

export function roleTable(branches) {
  return Object.fromEntries(roles.flatMap((role) => [
    [role, branchFactors(role, false, branches)],
    ...(['输出', '辅助'].includes(role) ? [['近战' + role, branchFactors(role, true, branches)]] : []),
  ]));
}

export function configureBranches(config, overrides) {
  config.tierValuation.balance.healerAtkByTier = overrides.healerAtkByTier ?? defaultHealerAtkByTier;
  config.sim.healingCurve = healingDraft(overrides.healingCurve);
  delete config.sim.healingCapPerSecond;
  config.sim.branches = overrides.branches ?? defaultBranches;
  config.sim.falloff = overrides.falloff ?? defaultFalloff;
  config.tierValuation.balance.roleMultipliers = roleTable(config.sim.branches);
}

// [ASSUMED] Smooth inverse bonus, preserving order and stationary units.
export function assaultSpeed(speed, tier, role) {
  if (role !== '突击' || tier < 4 || tier > 6 || !(speed > 0)) return speed;
  const x = speed / 0.98;
  const cube = x * x * x;
  return speed + 0.34 / (1 + cube * cube);
}

// Use the same unrounded inputs in calibration, the editor and temporary fights.
export function branchPanel(basis, role, branches = defaultBranches,
  healerAtkByTier = defaultHealerAtkByTier, tier = basis?.tier) {
  if (!basis) return {};
  const move = basis.speed == null ? {} : { speed: assaultSpeed(basis.speed, tier, role) };
  if (basis.fixed) return { ...move, ...basis.fixed };
  const [life, armor, output] = branchFactors(basis.statRole || role, basis.melee, branches);
  const atk = basis.atk * output;
  return {
    ...move,
    hp: Math.round(basis.hp * life),
    def: Math.round(basis.defCap * Math.min(1, armor * basis.def)),
    res: Math.round(basis.resCap * Math.min(1, (0.3 + 0.7 * armor) * basis.res)),
    atk: Math.round(atk * (role === '治疗' ? healerAtkByTier[tier - 1] : basis.atkScale)),
  };
}

export const threat = (u) => (u.taunt ?? 0) + (u.branchTaunt ?? 0);
function reductionCap(u, curve) {
  if (!u.tier || u.kind) return 0;
  const role = canonicalRole(u.role);
  const band = role === '坦克' ? 'tank' : role === '突击' ? 'assault'
    : role === '输出' && u.melee ? 'melee' : null;
  return band ? curve[band][u.tier - 1] : 0;
}
export function reductionPercent(u, curve = defaultFalloff) {
  return +(100 * reductionCap(u, curve)).toFixed(2);
}
export function distanceReduction(u, distance, curve = defaultFalloff) {
  if (distance <= curve.start) return 0;
  return reductionCap(u, curve) * Math.min(1, (distance - curve.start) / (curve.full - curve.start));
}
