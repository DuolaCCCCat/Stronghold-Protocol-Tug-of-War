import { roles, canonicalRole, normalizeBranches } from './rb_roles.js';
import { bands, legacyHealingBonus } from './rb_branches.js';
import { MAX_UNIT_RANGE } from './rb_rules.js';

// [ASSUMED] Sandbox limits. The same validator guards the builder, API and preview.
export const limits = {
  hp: [1, 1000000, 1], atk: [0, 100000, 1], def: [0, 100000, 1], res: [0, 100, 1],
  range: [0, MAX_UNIT_RANGE], bat: [0.1, 60], speed: [0, 10], tier: [1, 6, 1],
};
export const fields = [...Object.keys(limits), 'role'];
export const panel = (u) => Object.fromEntries(fields.map((k) => [k, u[k]]));
export function check(ok, message) {
  if (!ok) throw new TypeError(message);
}
export function shape(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every((k) => keys.includes(k)), 'Invalid object or unknown field');
}
export function validatePatch(patch) {
  shape(patch, fields);
  if (Object.hasOwn(patch, 'role')) patch.role = canonicalRole(patch.role);
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'role') check(roles.includes(v), 'Invalid role');
    else {
      const [min, max, integer] = limits[k];
      check(Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v)), 'Invalid ' + k);
    }
  }
}
export function applyPatch(u, patch) {
  validatePatch(patch);
  Object.assign(u, patch);
  if (patch.range != null) {
    for (const kit of [u.native, u.engine]) if (kit?.reach != null) kit.reach = patch.range;
    for (const skill of u.engine?.skills ?? []) if (skill.prefabKey === 'C4') skill.bb.range_radius = patch.range;
  }
  return u;
}
export function validateGlobals({ branches, falloff, healerAtkByTier, healingCurve }) {
  if (healingCurve !== undefined) {
    shape(healingCurve, ['rate', 'kneeHp', 'limitHp', 'teamScale', 'soloMultiplier', 'bonusDecay', 'floor']);
    const { soloMultiplier, bonusDecay } = { ...legacyHealingBonus, ...healingCurve };
    check(Number.isFinite(bonusDecay) && bonusDecay > 0, 'Expected positive bonusDecay');
    check(Number.isFinite(soloMultiplier) && soloMultiplier >= 1 && soloMultiplier <= 2,
      'Expected soloMultiplier in [1, 2]');
    // Legacy cap fields are accepted on input only and discarded by healingDraft.
    const { teamScale, floor = 0 } = healingCurve;
    check(Number.isFinite(floor) && floor >= 0 && floor <= 0.65, 'Expected floor in [0, 0.65]');
    check(Number.isFinite(teamScale) && teamScale >= 1 && teamScale <= 100, 'Expected teamScale in [1, 100]');
  }
  if (healerAtkByTier !== undefined) {
    check(Array.isArray(healerAtkByTier) && healerAtkByTier.length === 6 &&
      healerAtkByTier.every((n, i) => Number.isFinite(n) && n > 0 && n <= 4 && (!i || n >= healerAtkByTier[i - 1])),
      'Expected 6 non-decreasing healer attack multipliers in (0, 4]');
  }
  if (branches !== undefined) {
    shape(normalizeBranches(branches), roles);
    for (const role of roles) {
      const row = branches[role];
      shape(row, ['hp', 'armor', 'output', 'taunt']);
      for (const key of ['hp', 'armor', 'output'])
        check(Number.isFinite(row[key]) && row[key] > 0 && row[key] <= 4, 'Invalid ' + role + ' ' + key);
      check(Number.isInteger(row.taunt) && Math.abs(row.taunt) <= 5 &&
        (role !== '治疗' || row.taunt === 0), 'Invalid ' + role + ' taunt');
    }
  }
  if (falloff !== undefined) {
    shape(falloff, ['start', 'full', ...bands]);
    const { start, full } = falloff;
    check(Number.isFinite(start) && Number.isFinite(full) && start >= 0 && start < full && full <= 50,
      'Expected 0 <= start < full <= 50');
    for (const key of bands) {
      const row = falloff[key];
      check(Array.isArray(row) && row.length === 6 &&
        row.every((n, i) => Number.isFinite(n) && n >= 0 && n <= 0.9 && (!i || n >= row[i - 1])),
      'Expected 6 non-decreasing values between 0 and 90% for ' + key);
    }
    check(falloff.tank.every((n, i) => n >= falloff.assault[i] && falloff.assault[i] >= falloff.melee[i]),
      'Expected tank >= assault >= melee');
  }
}
export function validateOverrides(data, known) {
  shape(data, ['version', 'units', 'branches', 'falloff', 'healerAtkByTier', 'healingCurve']);
  validateGlobals(data);
  check(data.version === 1 && data.units && typeof data.units === 'object' && !Array.isArray(data.units),
    'Expected version 1 and units map');
  for (const [id, patch] of Object.entries(data.units)) {
    check(!known || known.has(id), 'Unknown unit ' + id);
    validatePatch(patch);
    check(Object.keys(patch).length, 'Empty override ' + id);
  }
  return data;
}
export function validateSelection(data, known) {
  shape(data, ['version', 'enemies', 'explicit']);
  check(data.version === 1 && Array.isArray(data.enemies) &&
    (data.explicit === undefined || data.explicit === true), 'Invalid selection');
  const seen = new Set();
  for (const item of data.enemies) {
    shape(item, ['id', 'name', 'role', 'tier']);
    item.role = canonicalRole(item.role);
    const { id, name, role, tier } = item;
    check(typeof id === 'string' && /^enemy_[a-z0-9_]+$/.test(id) && !seen.has(id) &&
      (!known || known.has(id)), 'Duplicate or unknown enemy ' + id);
    check(typeof name === 'string' && name.trim() && name.length <= 120 && !/[\x00-\x1f<>|]/.test(name),
      'Invalid name ' + id);
    validatePatch(tier === null ? { role } : { tier, role });
    seen.add(id);
  }
  return data;
}
