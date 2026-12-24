// [ASSUMED] Fixed BLUE trials against the same RED reference. One deployment, no swaps.
import { parentPort, workerData } from 'node:worker_threads';
import { duel, shuffled } from './rb-fifty.mjs';
import { batch } from './rb-batch.mjs';
import { distribution } from './rb-dispersion.mjs';
import { hardControlled } from '../server/sim_rb/expansionEffects.js';
import { healingFactor } from '../server/sim_rb/traits.js';
import { TIER_LIMITS } from '../shared/rb_rules.js';
import { operatorTierChanges, waveTierChanges } from '../shared/rb_roster.js';

// For paired replays a migrated card uses its new slot count and panel.
// Other copies drawn on the old board stay in the reference tier.
export function compatibleCore(prior, candidate) {
  // Explicit migrations keep all other copies in the frozen lineup untouched.
  if (prior && prior.tier === candidate.tier && candidate.role === '突击' &&
      (['rb_op_huang', 'enemy_1207_sfji_2'].includes(candidate.id) && prior.role === '坦克' ||
       ['enemy_1157_hymwr', 'enemy_1427_lrnazg_2'].includes(candidate.id) && prior.role === '输出')) return true;
  if (prior?.tier === candidate.tier && prior.role === '突击' && candidate.role === '坦克' &&
      ['enemy_10156_mncrer', 'enemy_2125_dylnpp'].includes(candidate.id)) return true;
  if (candidate.id === 'enemy_1402_tgshd_2' && prior?.tier === candidate.tier &&
      prior.role === '辅助' && candidate.role === '坦克') return true;
  const move = waveTierChanges[candidate.id] ?? operatorTierChanges[candidate.id];
  return !prior || (prior.role === candidate.role && (prior.tier === candidate.tier ||
    (move?.to === candidate.tier && (move.from === prior.tier || move.via === prior.tier))));
}

const roles = ['坦克', '突击', '输出', '辅助', '治疗'];
const layouts = {
  balanced: [12, 10, 21, 5, 2],
  heavy: [24, 10, 10, 4, 2],
  ranged: [6, 6, 32, 4, 2],
};
const seeds = [31, 97];
const playerCount = 2;
const perSeat = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 2, 6: 1 };
const copies = Object.fromEntries(Object.entries(perSeat).map(([t, n]) => [t, n * playerCount]));
const counts = [0, 2, 4, 6, 10, 16, 24];
const sum = (rows, key) => rows.reduce((a, r) => a + r[key], 0);
const mean = (rows, key) => +(sum(rows, key) / rows.length).toFixed(3);
const means = (rows, keys) => Object.fromEntries(keys.map((key) => [key, mean(rows, key)]));

// Rows follow finalDeployment's 1.4 tile pitch, centre outwards. Reserve a nested
// series of rear slots for healers so all other positions stay fixed.
export function army(defs, layout, seed, medics = 4) {
  const cards = [];
  for (const [tier, quotas] of [[3, layouts[layout]], [4, [13, 13, 16, 0, 0]], [5, [1, 1, 3, 1, 2]]]) {
    for (const [i, n] of quotas.entries()) {
      if (!n) continue;
      const pool = shuffled(defs.filter((d) => d.tier === tier && d.role === roles[i]), seed * 137 + tier * 17 + i);
      if (!pool.length) throw Error('Empty tier/role ' + tier + roles[i]);
      for (let j = 0; j < n; j++) cards.push(pool[j % pool.length]);
    }
  }
  const line = (d) => d.role === '坦克' ? 0 : d.role === '突击' || d.melee ? 1 : 2;
  const roster = shuffled(cards, seed).sort((a, b) => line(a) - line(b));
  const slots = roster.map(({ id }, i) => ({
    unitId: id, x: 2 + Math.floor(i / 10) * 1.4, y: (i % 2 ? -1 : 1) * (0.5 + Math.floor(i % 10 / 2)) * 1.4,
  }));
  if (medics === 4) return slots;
  const positions = (tier) => roster.flatMap((d, i) => d.tier === tier ? [i] : []);
  const order = (tier) => positions(tier).filter((i) => roster[i].role === '治疗')
    .concat(positions(tier).filter((i) => roster[i].role === '输出' || roster[i].role === '辅助'))
    // The heavy fixture has just 16 rear III slots. Fill the last two from its rear-most raiders.
    .concat(positions(tier).filter((i) => roster[i].role === '突击').reverse());
  const v = order(5), iii = order(3);
  for (const [tier, idx] of [[5, v], [3, iii]]) {
    // The V quota has six rear slots including the original two medics.
    const n = Math.min(6, medics / 2);
    const target = tier === 5 ? n : medics - n;
    if (target > idx.length) throw Error('Not enough healing slots');
    const replacements = shuffled(defs.filter((d) => d.tier === tier && d.role === (target < 2 ? '输出' : '治疗')), seed);
    for (let j = Math.min(2, target); j < Math.max(2, target); j++)
      slots[idx[j]].unitId = replacements[j % replacements.length].id;
  }
  return slots;
}

// IV has no medics/support. VI upgrades V slots. Prioritize matching roles,
// then prefer the same line and preserve the two V healers for non-medics.
export function coreSlots(blue, byId, tier, role) {
  const priority = (d) => d.role === role ? 0 : d.role === '治疗' ? 4 :
    (['坦克', '突击'].includes(role) === ['坦克', '突击'].includes(d.role)) ? 1 : 2;
  return blue.map((s, i) => ({ i, d: byId.get(s.unitId) }))
    .filter(({ d }) => d.tier === Math.max(3, Math.min(5, tier)))
    .sort((a, b) => priority(a.d) - priority(b.d))
    .slice(0, copies[tier]).map(({ i }) => i);
}

// Treat each side as two players. Deal core slots first, then fill the
// remaining slots by tier. Slot-level combat credit stays independent.
export function seats(slots, byId, core, caps, coreTier) {
  const players = Array.from({ length: playerCount }, () => ({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, core: 0 }));
  const selected = new Set(core);
  const next = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const i of [...core, ...Array.from(slots.keys()).filter((i) => !selected.has(i))]) {
    const tier = selected.has(i) && coreTier ? coreTier : byId.get(slots[i].unitId).tier;
    const seat = players[next[tier]++ % players.length];
    seat[tier]++;
    // Historical snapshots may omit a limit or allow more than the current rules.
    const limit = Math.min(TIER_LIMITS[tier] ?? Infinity, caps?.[tier] ?? Infinity);
    if (seat[tier] > limit) throw Error('Exceeded tier ' + tier + ' cap');
    if (selected.has(i)) seat.core++;
  }
  return players;
}

function trial(c, defs, { layout, seed, candidate, medics }) {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const blue = army(defs, layout, seed, medics), red = army(defs, layout, seed + 13);
  const id = candidate?.id;
  const core = candidate ? coreSlots(blue, byId, candidate.tier, candidate.role) : [];
  for (const i of core) blue[i].unitId = id;
  const players = seats(blue, byId, core, c.rules.maxUnitsByTier, candidate?.tier);
  if (candidate && players.some((p) => p.core !== perSeat[candidate.tier]))
    throw Error('Invalid core allocation for ' + id);
  seats(red, byId, [], c.rules.maxUnitsByTier);
  let control = 0, hard = 0;
  const hz = c.sim.tickRateHz;
  const { rows, result: r } = duel(c, defs, blue, red, false, ({ tick }, _allies, foes) => {
    for (const { actor: u } of foes) {
      if (u.dead || u.waiting || u.hp <= 0) continue;
      if (hardControlled(u)) {
        hard++;
        control++;
      } else if (u.engineRoot || u.engineDisarmed || u.bound > tick || u.slow || u.tow?.until > tick ||
        u.vortexSlow > tick || u.timeUntil > tick || u.qedUntil > tick || u.mineUntil > tick || u.groundedUntil > tick)
        control++;
    }
  }, new Map(core.map((i) => [blue[i], candidate])));
  const selected = core.map((i) => rows[i]);
  return { layout, seed, id, medics, ...r, margin: r.left - r.right, control: control / hz, hard: hard / hz,
    core: selected.length ? means(selected, ['damage', 'taken', 'heal', 'life', 'early']) : null };
}

if (workerData?.hundred) {
  const { c, defs } = workerData;
  parentPort.on('message', (job) => parentPort.postMessage(trial(c, defs, job)));
}

const fixtures = (keys) => Object.keys(layouts).flatMap((layout) => keys.map((seed) => ({ layout, seed })));
const run = (c, units, jobs) => batch(import.meta.url, {
  hundred: true, c, defs: units.filter((d) => d.eligible), progress: jobs.length > 20,
}, jobs);

const deltaKeys = ['win', 'margin', 'control', 'hard', 'damage', 'healing', 'enemyDamage', 'survival'];

// Compare the same team outcome across roles. Keep role diagnostics in their
// original units, including control in enemy-seconds instead of estimated damage.
export function summarizeHundred(cards) {
  const group = (key) => Object.fromEntries(Object.entries(Object.groupBy(cards, key)).map(([name, rows]) => {
    const margin = distribution(rows.map((r) => r.delta.margin));
    return [name, { count: rows.length, margin, win: distribution(rows.map((r) => r.delta.win)),
      lowest: rows.filter((r) => r.delta.margin === margin.min).map((r) => r.id),
      highest: rows.filter((r) => r.delta.margin === margin.max).map((r) => r.id) }];
  }));
  return { tiers: group((u) => u.tier), groups: group((u) => u.tier + u.role) };
}

export async function hundred(c, units, candidates = units.filter((u) => u.eligible && u.tier >= 4)) {
  const reference = new Map(units.filter((u) => u.eligible).map((u) => [u.id, u]));
  for (const d of candidates) {
    const prior = reference.get(d.id);
    if (!copies[d.tier] || !compatibleCore(prior, d))
      throw Error('Incompatible tier or role for ' + d.id);
  }
  const base = fixtures(seeds);
  const jobs = [...base, ...candidates.flatMap((candidate) => base.map((x) => ({ ...x, candidate })))];
  const rows = await run(c, units, jobs);
  const controls = rows.slice(0, base.length);
  const cards = candidates.map(({ id, name, tier, role, atk, bat, hp }, i) => {
    const samples = rows.slice((i + 1) * base.length, (i + 2) * base.length);
    const changes = samples.map((s, j) => Object.fromEntries(deltaKeys.map((k) => [k, s[k] - controls[j][k]])));
    const perLayout = Object.fromEntries(Object.keys(layouts).map((key) => [
      key, means(changes.filter((_, j) => samples[j].layout === key), deltaKeys),
    ]));
    return { id, name, tier, role, hp, atk, bat, copies: copies[tier], wins: sum(samples, 'win'),
      delta: means(changes, deltaKeys), perLayout,
      core: means(samples.map((s) => s.core), ['damage', 'heal', 'taken', 'life', 'early']), samples };
  });
  return { playersPerSide: playerCount, perSeat, battles: rows.length, timeouts: sum(rows, 'unresolved'), controls, ...summarizeHundred(cards), cards };
}

export async function hundredHealing(c, units) {
  const base = fixtures([...seeds, 163, 239, 307, 401]);
  const rows = await run(c, units, counts.flatMap((medics) => base.map((x) => ({ ...x, medics }))));
  return counts.map((count) => {
    const samples = rows.filter((s) => s.medics === count);
    return { count, factor: healingFactor(count, c.sim.healingCurve), battles: samples.length,
      wins: sum(samples, 'win'), winPercent: +(100 * sum(samples, 'win') / samples.length).toFixed(2),
      timeouts: sum(samples, 'unresolved'), maxSeconds: Math.max(...samples.map((r) => r.seconds)),
      ...means(samples, ['at20', 'survival', 'left', 'right', 'healing', 'medicHealing', 'seconds']), samples };
  });
}
