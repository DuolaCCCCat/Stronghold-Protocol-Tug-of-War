import { isDeepStrictEqual } from 'node:util';
import { hundred } from './rb-hundred.mjs';
import { snowball } from './rb-snowball.mjs';
import { healingProbe } from './rb-high.mjs';
import { distribution } from './rb-dispersion.mjs';

export function selectUnits(units, ids) {
  const byId = new Map(units.filter((u) => u.eligible).map((u) => [u.id, u]));
  return [...new Set((ids ?? '').split(',').map((s) => s.trim()))].map((id) => {
    const d = byId.get(id);
    if (!d || !Number.isInteger(d.tier) || d.tier < 1 || d.tier > 6)
      throw Error('Expected eligible RB unit ID: ' + id);
    return d;
  });
}

export function baseline(rows) {
  return Object.fromEntries(Object.entries(Object.groupBy(rows, (r) => r.tier)).map(([tier, group]) =>
    [tier, { count: group.length, single: distribution(group.map((r) => r.single)),
      fourth: distribution(group.map((r) => r.fourth)) }]));
}

function position(value, band) {
  return { value, p10: band.p10, median: band.median, p90: band.p90, width: band.spread,
    position: value < band.p10 ? '低于 P10' : value > band.p90 ? '高于 P90' : '带内' };
}

// [ASSUMED] Diagnose against frozen peer medians, never against the requested
// subset. Crossing both tails warrants a tier trial, not an automatic edit.
export function diagnose(row, bands) {
  const { id, name, tier, role } = row;
  const band = bands[tier];
  if (!band) throw Error('Missing reference for tier ' + tier);
  const single = position(row.single, band.single);
  const fourth = position(row.fourth, band.fourth);
  const axes = [single, fourth];
  const quadrant = axes.map((x) => x.value >= x.median ? '强' : '弱').join('');
  const low = axes.filter((x) => x.value < x.p10).length;
  const high = axes.filter((x) => x.value > x.p90).length;
  let diagnosis = '达标';
  if (low === 2 && tier > 1) diagnosis = '建议降阶';
  else if (high === 2 && tier < 6) diagnosis = '建议升阶';
  else if (low && high) diagnosis = single.value < single.p10 ? '建议补强单波、削弱四波' : '建议削弱单波、补强四波';
  else if (low) diagnosis = '建议补强';
  else if (high) diagnosis = '建议削弱';
  return { id, name, tier, role, referenceCount: band.count, single, fourth, quadrant, diagnosis };
}

export function healingCheck(rows) {
  const group = (tier, key) => rows.filter((r) => r.tier === tier).map((r) => r[key]);
  const gradients = Object.fromEntries(['single', 'pair', 'triple'].map((key) => {
    const [a, b, c] = [3, 5, 6].map((tier) => group(tier, key));
    return [key, !!(a.length && b.length && c.length && Math.min(...a) > 0 &&
      Math.max(...a) < Math.min(...b) && Math.max(...b) < Math.min(...c))];
  }));
  const pass = Object.values(gradients).every(Boolean) && rows.every((r) =>
    (r.tier !== 5 || (r.id === 'rb_op_kalts2' ? r.single >= 225 && r.single <= 235 :
      r.single >= 370 && r.single <= 420)) &&
    (r.id !== 'rb_op_haruka' || (r.single >= 620 && r.single <= 700)));
  return { pass, gradients, rows };
}

export function backgrounds(ref) {
  return { single: { c: ref.c, units: ref.units },
    fourth: { c: { ...ref.c, ...ref.config }, units: ref.units.map((d) => ref.lane[d.id] ?? d) } };
}

// I/II have no regular slots in this late-game audit. Only when requested,
// measure an evenly spaced peer panel on the same III slots as the candidate.
function peers(units, tier) {
  const pool = units.filter((d) => d.eligible && d.tier === tier)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const n = Math.min(12, pool.length);
  if (n < 3) throw Error('Insufficient tier ' + tier + ' peers');
  return Array.from({ length: n }, (_, i) => pool[Math.floor(i * pool.length / n)]);
}

export async function evaluate(c, units, ids, ref, bands) {
  const selected = selectUnits(units, ids);
  const requested = new Set(selected.map((d) => d.id));
  const panel = [...new Set(selected.map((d) => d.tier))].filter((t) => t <= 2)
    .flatMap((t) => peers(units, t));
  const peerIds = new Set(panel.map((d) => d.id));
  const extra = panel.filter((d) => !requested.has(d.id));
  const candidates = [...selected, ...extra];
  const { single, fourth } = backgrounds(ref);
  const h = await hundred(single.c, single.units, candidates);
  const l = await snowball(fourth.c, fourth.units, candidates);
  // The saved JSON has no optional undefined fields such as medics.
  const matches = (actual, expected) => isDeepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);
  if (!matches(h.controls, ref.hundredControls) || !matches(l.controls, ref.snowballControls))
    throw Error('RB controls changed. Recalibrate the reference before comparing bands.');
  const rows = h.cards.map((d, i) => {
    const b = l.cards[i];
    if (d.id !== b.id || d.role !== b.role || d.tier !== b.tier) throw Error('Mismatched core ' + d.id);
    return { id: d.id, name: d.name, tier: d.tier, role: d.role, single: d.delta.margin, fourth: b.delta.fourth,
      wins: d.wins, push: b.delta.push, tower: b.summary.tower, contacts: b.summary.contacts,
      timeouts: d.samples.filter((t) => t.unresolved).length };
  });
  const calibration = rows.filter((r) => peerIds.has(r.id));
  const targets = { ...bands, ...baseline(calibration) };
  const healing = selected.some((d) => d.role === '治疗') ? healingCheck(healingProbe(c, units)) : null;
  const results = rows.slice(0, selected.length).map((row) => {
    const report = { ...row, ...diagnose(row, targets) };
    if (row.role === '治疗' && !healing.pass) report.warning = '治疗梯度或单靶目标未通过';
    return report;
  });
  return { version: ref.version, battles: { single: h.battles, fourth: l.battles }, results, healing, calibration };
}
