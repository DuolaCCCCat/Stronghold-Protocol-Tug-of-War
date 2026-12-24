export const roles = ['坦克', '突击', '输出', '辅助', '治疗'];
export const canonicalRole = (role) => role === '先锋' ? '突击' : role;
export function normalizeBranches(branches) {
  if (branches && Object.hasOwn(branches, '先锋')) {
    branches.突击 ??= branches.先锋;
    delete branches.先锋;
  }
  return branches;
}
// Quotas consume seeded draws in order. Renaming the second key must not
// move it to the end or change the rest of the match pool.
export function roleQuotas(quotas) {
  const normalized = normalizeBranches({ ...quotas });
  return Object.fromEntries(roles.filter((role) => Object.hasOwn(normalized, role))
    .map((role) => [role, normalized[role]]));
}
export function roleFor(u) {
  if (u.healOnly || u.charId === 'char_1016_agoat2' || u.charId === 'char_1052_kalts2') return '治疗';
  if (u.supportOnly || u.trueSight || ['1020', '1080', '1291'].includes(u.family)) return '辅助';
  if (
    [
      '1006',
      '1015',
      '10124',
      '1035',
      '1045',
      '1054',
      '1061',
      '1081',
      '1092',
      '1102',
      '1142',
      '1169',
      '1170',
      '1254',
      '1255',
      '1358',
      '1387',
    ].includes(u.family)
  )
    return '坦克';
  if (u.charId || u.range >= 2 || u.roleGroup === 'AIR' || u.traits?.includes('splash')) return '输出';
  return u.roleGroup === 'TANK' ? '坦克' : '突击';
}
export function drawRole(pool, rng) {
  const available = roles.filter((role) => pool.some((u) => u.role === role));
  if (!available.length) return pool[Math.floor(rng() * pool.length)];
  const role = available[Math.floor(rng() * available.length)];
  const candidates = pool.filter((u) => u.role === role);
  return candidates[Math.floor(rng() * candidates.length)];
}
