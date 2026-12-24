// [ASSUMED] Both players repeat the same 32-card formation. Only BLUE's core changes.
import { parentPort, workerData } from 'node:worker_threads';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { buildWaveSpawnSnapshot } from '../server/sim_rb/spawnWave.js';
import { waveSlots, TIER_LIMITS } from '../shared/rb_rules.js';
import { shuffled } from './rb-fifty.mjs';
import { compatibleCore, coreSlots } from './rb-hundred.mjs';
import { batch } from './rb-batch.mjs';
import { quantile } from './rb-dispersion.mjs';

const sides = ['BLUE', 'RED'];
const seats = { activeBlue: [0, 1], activeRed: [3, 4] };
const roles = ['坦克', '突击', '输出', '辅助', '治疗'];
const layouts = { balanced: [4, 3, 7, 1, 1], heavy: [8, 3, 3, 1, 1], ranged: [2, 2, 10, 1, 1] };
const cores = { 1: 4, 2: 4, 3: 4, 4: 4, 5: 2, 6: 1 };
const round = (x) => +x.toFixed(4);
const mean = (rows, fn) => round(rows.reduce((n, r, i) => n + fn(r, i), 0) / rows.length);
const alive = (u) => !u.dead && !u.waiting && u.hp > 0;

function plot(c, defs, layout, seed, candidate) {
  const cards = [];
  for (const [tier, counts] of [[3, layouts[layout]], [4, [4, 4, 4]], [5, [1, 1, 1, 0, 1]]]) {
    for (const [i, count] of counts.entries()) {
      const pool = shuffled(defs.filter((d) => d.tier === tier && d.role === roles[i]), seed * 137 + tier * 17 + i);
      for (let j = 0; j < count; j++) cards.push(pool[j % pool.length]);
    }
  }
  const line = (d) => d.role === '坦克' ? 0 : d.melee || d.role === '突击' ? 1 : 2;
  const slots = shuffled(cards, seed).sort((a, b) => line(a) - line(b)).map(({ id }, i) => ({
    unitId: id, col: c.map.plot.cols - 1 - Math.floor(i / 8), row: i % 8,
  }));
  const byId = new Map(defs.map((d) => [d.id, d]));
  let core = [];
  if (candidate) {
    const { tier, role, id } = candidate;
    if (!cores[tier] || !compatibleCore(byId.get(id), candidate))
      throw Error('Incompatible tier or role for ' + id);
    core = coreSlots(slots, byId, tier, role).slice(0, cores[tier]);
    if (core.length !== cores[tier]) throw Error('Invalid core for ' + id);
    for (const i of core) slots[i].unitId = id;
  }
  for (const tier of [5, 6]) {
    const limit = Math.min(TIER_LIMITS[tier], c.rules.maxUnitsByTier?.[tier] ?? Infinity);
    const count = slots.filter((s, i) => (core.includes(i) ? candidate.tier : byId.get(s.unitId).tier) === tier).length;
    if (count > limit) throw Error('Exceeded tier ' + tier + ' cap');
  }
  return { slots, core };
}

export function packets(c, defs, { layout, seed, candidate }) {
  const plots = [plot(c, defs, layout, seed, candidate), plot(c, defs, layout, seed + 13)];
  const { firstWaveDelaySec, turnIntervalSec } = c.spawning;
  return Array.from({ length: 4 }, (_, wave) => {
    const [blueWave, redWave] = waveSlots(seats, wave).map((slot, i) =>
      buildWaveSpawnSnapshot({ id: slot + 1, side: sides[i], plotUnits: plots[i].slots }, c));
    const spawnTick = Math.round(firstWaveDelaySec * c.sim.tickRateHz) + wave * Math.round(turnIntervalSec * c.sim.tickRateHz);
    return { wave, spawnTick, blueWave, redWave, core: plots[0].core };
  });
}

export function carryover({ units, initialHp }) {
  const survivors = units.filter(alive);
  return { count: survivors.length, hpRatio: round(survivors.reduce((s, u) => s + u.hp, 0) / initialHp) };
}

// The median of the three leading troops resists a single runner. An intact
// defense anchors its side when all troops are behind it or have fallen.
export function frontline(all) {
  const [blue, red] = sides.map((side, i) => {
    const sign = i ? -1 : 1;
    const team = all.filter((u) => u.side === side && alive(u));
    const x = team.filter((u) => !u.kind).map((u) => u.x * sign).sort((a, b) => b - a);
    const guard = team.filter((u) => u.kind).map((u) => u.x * sign);
    return Math.max(x[1] ?? x[0] ?? -Infinity, ...guard);
  });
  // A destroyed base ends the match even when no defender remains.
  return Number.isFinite(blue - red) ? round((blue - red) / 2) : null;
}

export function slope(first, fourth) {
  return first === 0 ? null : round(fourth / first);
}

export function advance(c, defs, job) {
  const w = new RbWorld(c, [defs]);
  const waves = packets(c, defs, job);
  for (const packet of waves) w.enqueue(packet);
  const cohorts = { BLUE: [], RED: [] };
  const membership = new Map();
  const spawn = w.spawn.bind(w);
  w.spawn = (wave) => {
    const start = w.all.length;
    // For paired replays only the selected BLUE positions get the new panel.
    // Keep all unit IDs unchanged for skill dispatch and credit.
    if (wave.side === 'BLUE' && job.candidate && job.candidate !== w.defs[job.candidate.id]) {
      const { id } = job.candidate;
      const original = w.defs[id];
      for (const [i, slot] of wave.spawns.entries()) {
        w.defs[id] = waves[0].core.includes(i) ? job.candidate : original;
        spawn({ ...wave, spawns: [slot] });
      }
      w.defs[id] = original;
    } else spawn(wave);
    const units = w.all.slice(start);
    const team = cohorts[wave.side];
    const group = { units, initialHp: units.reduce((s, u) => s + u.maxHp, 0), wave: team.length };
    team.push(group);
    for (const u of units) membership.set(u, group);
  };
  // Observe actual hostile HP loss, excluding neutral treasure and friendly effects.
  // Object identity separates repeated appearances of the same seat and card.
  const damage = w.stats.damage.bind(w.stats);
  w.stats.damage = (src, amount, type, kind, victim) => {
    damage(src, amount, type, kind, victim);
    if (kind === 'treasure' || src.side === victim.side) return;
    for (const u of [src, victim]) {
      const group = membership.get(u);
      if (!group || group.contact) continue;
      const previous = cohorts[u.side][group.wave - 1];
      group.contact = { tick: w.tick, carry: previous ? carryover(previous) : null };
    }
  };
  const defenses = w.all.filter((u) => u.kind === 'statue' || u.kind === 'boss');
  const loss = (side, kind) => {
    const u = defenses.find((d) => d.side !== side && d.kind === kind);
    return u.maxHp - Math.max(0, u.hp);
  };
  // [ASSUMED] Allow two intervals per wave for travel and combat. Exclude
  // later arrivals from that wave's headcount without removing them in battle.
  const samples = [];
  for (const { wave, spawnTick } of waves) {
    const end = spawnTick + 2 * Math.round(c.spawning.turnIntervalSec * c.sim.tickRateHz) - 1;
    while (w.tick < end) w.stepTick();
    const [blue, red] = sides.map((side) => {
      const team = cohorts[side];
      const count = team.slice(0, wave + 1).reduce((n, g) => n + g.units.filter(alive).length, 0);
      const summons = w.all.filter((u) => u.side === side && !u.kind && !u.patrol && !membership.has(u) && alive(u)).length;
      return { count, summons, contact: team[wave].contact ?? null, tower: loss(side, 'statue'), base: loss(side, 'boss') };
    });
    samples.push({ spawnTick, end, blue, red, margin: blue.count - red.count, push: frontline(w.all) });
  }
  const first = samples[0], last = samples.at(-1);
  return { seed: job.seed, layout: job.layout, samples, first: first.margin, fourth: last.margin,
    slope: slope(first.margin, last.margin), push: last.push, tower: last.blue.tower, base: last.blue.base,
    netDamage: last.blue.tower + last.blue.base - last.red.tower - last.red.base };
}

if (workerData?.snowball) {
  const { c, defs } = workerData;
  parentPort.on('message', (job) => parentPort.postMessage(advance(c, defs, job)));
}

export function summarizeSnowball(controls, trials) {
  if (controls.length !== trials.length || !trials.length ||
      trials.some((r, i) => r.layout !== controls[i].layout || r.seed !== controls[i].seed))
    throw Error('Mismatched snowball fixtures');
  const delta = Object.fromEntries(['first', 'fourth', 'push', 'tower', 'base', 'netDamage'].map((key) =>
    [key, mean(trials, (r, j) => r[key] - controls[j][key])]));
  const contacts = trials.flatMap((r) => r.samples.slice(1).map((s) => s.blue.contact?.carry)).filter(Boolean);
  const slopes = trials.filter((r) => r.slope !== null);
  const summary = {
    contacts: contacts.length,
    carry: contacts.length ? mean(contacts, (r) => r.count) : null,
    hpRatio: contacts.length ? mean(contacts, (r) => r.hpRatio) : null,
    push: mean(trials, (r) => r.push), tower: mean(trials, (r) => r.tower), base: mean(trials, (r) => r.base),
    medianSlope: slopes.length ? quantile(slopes.map((r) => r.slope), 0.5) : null,
    definedSlopes: slopes.length,
  };
  return { delta, summary, trials };
}

// [ASSUMED] Center each axis within its tier. An upgrade from V to VI has
// positive value even when it falls short of the typical VI substitution.
export function quadrants(hundred, lane) {
  const byId = new Map(hundred.cards.map((r) => [r.id, r]));
  if (hundred.playersPerSide !== 2 || byId.size !== lane.cards.length ||
      new Set(lane.cards.map((d) => d.id)).size !== lane.cards.length)
    throw Error('Expected matching 2v2 cohorts');
  const rows = lane.cards.map(({ id, name, tier, role, delta, summary }) => {
    const single = byId.get(id);
    if (single?.tier !== tier || single.role !== role) throw Error('Different tier or role for ' + id);
    return { id, name, tier, role, single: single.delta.margin, first: delta.first, fourth: delta.fourth,
      pushDelta: delta.push, netDamageDelta: delta.netDamage, ...summary };
  });
  const medians = {};
  for (const [tier, group] of Object.entries(Object.groupBy(rows, (u) => u.tier))) {
    const single = quantile(group.map((u) => u.single), 0.5);
    const fourth = quantile(group.map((u) => u.fourth), 0.5);
    medians[tier] = { single, fourth };
    for (const u of group) u.quadrant = (u.single >= single ? '强' : '弱') + (u.fourth >= fourth ? '强' : '弱');
  }
  return { medians, rows };
}

export async function snowball(c, units, candidates = units.filter((d) => d.eligible && d.tier >= 4), seeds = [31, 97]) {
  const defs = units.filter((d) => d.eligible);
  const fixtures = Object.keys(layouts).flatMap((layout) => seeds.map((seed) => ({ layout, seed })));
  const jobs = [null, ...candidates].flatMap((candidate) => fixtures.map((f) => ({ ...f, candidate })));
  const rows = await batch(import.meta.url, { snowball: true, c, defs, progress: jobs.length > 20 }, jobs);
  const n = fixtures.length;
  const controls = rows.slice(0, n);
  const cards = candidates.map(({ id, name, tier, role }, i) => {
    const trials = rows.slice((i + 1) * n, (i + 2) * n);
    return { id, name, tier, role, ...summarizeSnowball(controls, trials) };
  });
  return { battles: rows.length, controls, cards };
}
