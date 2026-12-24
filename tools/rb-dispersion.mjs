// Compare distributions, not percentiles of ranks (whose spread is fixed).
// Inputs are two --waves or two --high JSON arrays with matching cohorts.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function quantile(values, p) {
  if (!values.length || !values.every(Number.isFinite)) throw Error('Invalid audit observations');
  const a = values.toSorted((x, y) => x - y);
  const i = p * (a.length - 1), left = Math.floor(i);
  return a[left] + (i - left) * (a[Math.ceil(i)] - a[left]);
}

export function distribution(values) {
  const [min, p10, median, p90, max] = [0, 0.1, 0.5, 0.9, 1].map((p) => quantile(values, p));
  return { min, p10, median, p90, max, span: max - min, spread: p90 - p10 };
}

export function averageMetrics(r) {
  const a = Object.values(r.sizes);
  return Object.fromEntries(Object.keys(a[0]).map((key) => [key, a.reduce((s, v) => s + v[key], 0) / a.length]));
}

export function core(role, s) {
  if (role === '辅助') return 100 * (s.lift + s.mitigation + s.survival) / 3;
  return role === '治疗' ? s.hps : role === '坦克' ? s.taken : s.dps;
}

// [ASSUMED] Keep the role weights used by rankGroup. Scale amounts by the
// same pre-tuning median for both samples. Rates stay in percentage points.
export function roleIndex(role, g) {
  const rows = g.map(averageMetrics);
  const reference = (key) => quantile(rows.map((r) => r[key]), 0.5) || 1;
  const dps = reference('dps'), taken = reference('taken'), life = reference('life');
  const hps = reference('hps'), share = reference('share');
  switch (role) {
    case '坦克': return (s) => 50 * s.taken / taken + 30 * s.life / life + 20 * s.alive;
    case '突击': return (s) => 50 * s.dps / dps + 25 * s.taken / taken + 15 * s.life / life + 10 * s.alive;
    case '输出': return (s) => 50 * s.dps / dps + 50 * s.share / share;
    case '辅助': return (s) => core(role, s);
    case '治疗': return (s) => 70 * s.hps / hps + 30 * s.survival;
    default: throw Error('Unexpected role ' + role);
  }
}

export function compare(before, after) {
  const next = new Map(after.map((u) => [u.id, u]));
  if (before.length !== next.size || after.length !== next.size ||
      new Set(before.map((u) => u.id)).size !== next.size) throw Error('Inconsistent candidate set');
  const groups = Object.groupBy(before, (r) => r.tier + r.role);
  return Object.entries(groups).map(([key, group]) => {
    const { role } = group[0], index = roleIndex(role, group);
    const summarize = (g) => {
      const rows = g.map(averageMetrics);
      return { core: distribution(rows.map((s) => core(role, s))), index: distribution(rows.map(index)) };
    };
    const current = group.map((r) => {
      const u = next.get(r.id);
      if (u?.tier !== r.tier || u.role !== role || Object.keys(u.sizes).join() !== Object.keys(r.sizes).join())
        throw Error('Different tier, role or scenarios for ' + r.id);
      return u;
    });
    return { key, n: group.length, before: summarize(group), after: summarize(current) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  console.log(JSON.stringify(compare(read(process.argv[2]), read(process.argv[3])), null, 2));
}
