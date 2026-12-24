import { beginFinale } from '../server/sim_rb/finale.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { healingFactor } from '../server/sim_rb/traits.js';

const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
const mean = (rows, key) => rows.reduce((a, r) => a + r[key], 0) / rows.length;
const avg = (rows, keys) => Object.fromEntries(keys.map((key) => [key, +mean(rows, key).toFixed(2)]));
const counts = [0, 1, 2, 3, 6, 12];
const seeds = [31, 47, 73, 97, 131, 163, 211, 239];

// One wave per side. Seed only changes formation, never a unit's panel.
// Keep an identical slot order between snapshots, even when attack range changes.
export function shuffled(items, seed) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
export function formation(defs, seed, medics, rotation) {
  const high = defs.filter((u) => u.tier >= 5);
  const group = (role) => shuffled(high.filter((u) => u.role === role), seed);
  const front = [...group('坦克'), ...group('突击'), defs.find((u) => u.id === 'rb_op_huang')];
  const rear = [...group('输出'), ...group('辅助')];
  const fill = (list, n) => shuffled(Array.from({ length: n }, (_, i) => list[i % list.length]), seed);
  const row = [...fill(front, 20), ...fill(rear, 30)];
  // Rotate five actual medics through a fixed set of replacements in rows 3–5.
  const healers = rotation == null ? group('治疗') : high.filter((u) => u.role === '治疗');
  const slots = shuffled([23, 26, 31, 34, 35, 38, 40, 42, 44, 45, 47, 49], seed + 1);
  for (let i = 0; i < medics; i++) row[slots[i]] = healers[(i + (rotation ?? 0)) % healers.length];
  return row.map(({ id }, i) => ({
    unitId: id, x: 1.5 + Math.floor(i / 10) * 1.4, y: ((i % 10) - 4.5) * 1.4,
  }));
}

export function duel(c, defs, home, away, reverse, observe, overrides) {
  const w = new RbWorld(c, [defs]);
  beginFinale(w, { waves: [], tieSide: 'BLUE' });
  const records = new Map();
  for (const side of ['BLUE', 'RED']) {
    const blue = side === 'BLUE', own = blue !== reverse;
    for (const slot of own ? home : away) {
      const ownerId = records.size + 1;
      // Override only the selected slot, even if a teammate or opponent has the same ID.
      const override = overrides?.get(slot);
      const original = w.defs[slot.unitId];
      if (override) w.defs[slot.unitId] = override;
      w.spawn({ side, ownerId, buffs, spawns: [{ ...slot, x: blue ? -slot.x : slot.x }] });
      if (override) w.defs[slot.unitId] = original;
      records.set(ownerId, { own, actor: w.all.at(-1), damage: 0, taken: 0, heal: 0, life: 0, early: 0 });
    }
  }
  const rows = [...records.values()];
  const damage = w.stats.damage.bind(w.stats);
  w.stats.damage = (src, amount, type, kind, victim) => {
    damage(src, amount, type, kind, victim);
    const a = records.get(src.ownerId);
    a.damage += amount;
    if (w.tick <= 100) a.early += amount;
    records.get(victim.ownerId).taken += amount;
  };
  w.stats.heal = (src, amount) => { records.get(src.ownerId).heal += amount; };
  const alive = (r) => !r.actor.dead && r.actor.hp > 0 && !r.actor.waiting;
  const allies = rows.filter((r) => r.own), foes = rows.filter((r) => !r.own);
  let left, right, at10, at20;
  while (!w.finale.winner) {
    w.stepTick();
    for (const r of rows) {
      if (!Number.isFinite(r.actor.hp + r.damage + r.taken + r.heal)) throw Error(r.actor.unitId);
      if (alive(r)) r.life += 0.1;
    }
    observe?.(w, allies, foes);
    left = allies.filter(alive).length;
    right = foes.filter(alive).length;
    if (w.tick === 100) at10 = left;
    if (w.tick === 200) at20 = left;
  }
  const sum = (key, team = allies) => team.reduce((s, r) => s + r[key], 0);
  const homeSide = reverse ? 'RED' : 'BLUE', awaySide = reverse ? 'BLUE' : 'RED';
  return { rows, result: { at10: at10 ?? left, at20: at20 ?? left, left, right,
    liveHome: w.finale.live[homeSide], liveAway: w.finale.live[awaySide],
    win: +(w.finale.winner === homeSide), unresolved: +(w.finale.live.BLUE > 0 && w.finale.live.RED > 0),
    seconds: w.tick / c.sim.tickRateHz, damage: sum('damage'), enemyDamage: sum('damage', foes),
    survival: sum('life') / allies.length,
    enemyHealing: sum('heal', foes),
    healing: sum('heal'), medicHealing: allies.reduce((s, r) => s + (r.actor.role === '治疗' ? r.heal : 0), 0) } };
}

export function fifty(c, units) {
  const defs = units.filter((d) => d.eligible);
  const samples = new Map();
  const results = [];
  // Mix all high tiers and Blaze, swap sides for each pair of formations.
  for (const seed of seeds) for (const reverse of [false, true]) {
    const home = formation(defs, seed, 5), away = formation(defs, seed + 13, 5);
    const { rows, result } = duel(c, defs, home, away, reverse);
    results.push(result);
    for (const r of rows) {
      const id = r.actor.unitId;
      if (!samples.has(id)) samples.set(id, []);
      samples.get(id).push(r);
    }
  }
  const cards = defs.filter((d) => d.tier >= 5 || d.id === 'rb_op_huang').map(({ id, name, tier, role, hp, atk, bat, range }) => {
    const rows = samples.get(id);
    if (!rows?.length) throw Error('Missing ' + id);
    return { id, name, tier, role, hp, atk, bat, range, n: rows.length,
      ...avg(rows, ['damage', 'early', 'taken', 'heal', 'life']) };
  });
  // [ASSUMED] Effective per-card work in one wave. Compare like roles separately.
  // Expose damage, tanking and healing independently. Control has no invented damage value.
  for (const u of cards) u.work = Math.round(u.role === '治疗' ? u.heal : u.role === '坦克' ? u.taken :
    u.role === '突击' ? u.damage + u.taken * 0.4 : u.damage);
  const groups = {};
  for (const [key, group] of Object.entries(Object.groupBy(cards.filter((u) => u.tier >= 5), (u) => u.tier + u.role))) {
    const values = group.map((u) => u.work);
    const min = Math.min(...values), max = Math.max(...values);
    groups[key] = { min, max, gap: max - min, mean: Math.round(mean(group, 'work')) };
  }
  const tiers = {};
  for (const tier of [5, 6]) {
    const group = cards.filter((u) => u.tier === tier);
    const gaps = Object.values(Object.groupBy(group, (u) => u.role))
      .filter((g) => g.length > 1)
      .map((g) => groups[tier + g[0].role]);
    tiers[tier] = { count: group.length, meanRoleGap: +mean(gaps, 'gap').toFixed(2),
      meanRelativeGap: +mean(gaps.map((g) => ({ value: g.gap / g.mean })), 'value').toFixed(4) };
  }
  return { battles: results.length, seeds, unresolved: results.filter((r) => r.unresolved).length,
    ...avg(results, ['seconds']), groups, tiers, cards };
}

export function fiftyHealing(c, units) {
  const defs = units.filter((d) => d.eligible);
  // Two complete rotations of the five medics. Mirror all non-replaced slots,
  // including the opposing two medics in the 2 vs 2 reference.
  const curveSeeds = [...seeds, 263, 293];
  return counts.map((count) => {
    const rows = [];
    for (const [rotation, seed] of curveSeeds.entries()) {
      const home = formation(defs, seed, count, rotation), away = formation(defs, seed, 2, rotation);
      for (const reverse of [false, true])
        rows.push({ seed, reverse, ...duel(c, defs, home, away, reverse).result });
    }
    const total = (key) => rows.reduce((s, r) => s + r[key], 0);
    return { count, factor: healingFactor(count, c.sim.healingCurve), battles: rows.length,
      wins: total('win'), winPercent: +(100 * total('win') / rows.length).toFixed(2), unresolved: total('unresolved'),
      maxSeconds: Math.max(...rows.map((r) => r.seconds)),
      ...avg(rows, ['at10', 'at20', 'survival', 'left', 'right', 'healing', 'medicHealing', 'seconds']), rows };
  });
}
