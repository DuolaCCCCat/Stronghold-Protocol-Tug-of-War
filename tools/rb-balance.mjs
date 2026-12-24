// Fixed-wave comparison: same AI economy, timings and rolls, replace one melee AoE slot
// per low tier with a ranged splash specialist. No combat events feed back into funds.
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { readFileSync } from 'node:fs';
const c = JSON.parse(readFileSync('data/rb_config.json', 'utf8'));
const roster = JSON.parse(readFileSync(process.argv[2] || '.cache/rb_unscaled.json', 'utf8'));
const current = new Map(JSON.parse(readFileSync('data/rb_units_all.json', 'utf8')).map((u) => [u.id, u]));
const until = Number(process.env.RB_TICKS || 15000);
const seeds = process.argv.slice(3).map(Number);
for (const seed of seeds.length ? seeds : [21, 42, 123]) {
  const r = new WaveSyncHost(c, roster, seed);
  for (const p of r.players) r.bots.add(p.slot);
  r.start(0);
  while (r.tick < until) r.step();
  for (const mode of (process.env.RB_VARIANTS || 'base,ranged,armor,hp,power,mixed,current').split(',')) {
    const pool = structuredClone(r.pool);
    for (const d of Object.values(pool).flat()) {
      if (mode === 'current') Object.assign(d, current.get(d.id));
      if (['armor', 'mixed'].includes(mode)) d.def = Math.min(d.def, c.tierValuation.balance.defCaps[d.tier]);
      if (mode === 'hp') d.hp = Math.round(d.hp * 0.75);
      if (mode === 'power') d.atk = Math.round(d.atk * 1.25);
      if (mode === 'mixed') d.hp = Math.max(1, Math.round(d.hp * c.tierValuation.balance.hpMultiplier));
    }
    if (mode === 'ranged') {
      for (const [tier, id] of [
        [1, 'enemy_1028_mocock'],
        [2, 'enemy_1024_mortar'],
      ]) {
        const index = pool[tier].findIndex((d) => d.roleGroup === 'AOE' && d.range < 2);
        if (index < 0) continue;
        const d = roster.find((x) => x.id === id);
        pool[tier][index] = {
          ...d,
          id: pool[tier][index].id,
          roleGroup: 'AOE',
          traits: ['splash'],
          range: Math.max(d.range, 4),
          targetMask: 'GROUND',
        };
      }
    }
    const w = new RbWorld(r.c, pool);
    const structures = w.serial;
    w.metrics = { splashHits: 0 };
    for (const packet of r.history) w.enqueue(packet);
    let peak = 0,
      shots = 0,
      fire = 0,
      total = 0,
      idle = 0;
    while (w.tick < until) {
      w.stepTick();
      peak = Math.max(peak, w.all.length);
      for (const u of w.all) {
        if (u.kind) continue;
        if (u.shot === w.tick && u.targetId) {
          shots++;
          if (u.traits.includes('splash')) fire++;
        }
        if (w.tick % 100 === 0 && !u.healOnly && !u.supportOnly) {
          total++;
          if (!u.shot || w.tick - u.shot > 60) idle++;
        }
      }
    }
    const alive = w.all.filter((u) => !u.kind).length;
    console.log(
      JSON.stringify({
        seed,
        mode,
        spawn: w.serial - structures,
        kills: w.serial - structures - alive,
        alive,
        peak,
        shots,
        fire,
        splashHits: w.metrics.splashHits,
        idlePct: Math.round((100 * idle) / total),
        dense: Object.entries(
          Object.groupBy(
            w.all.filter((v) => !v.kind),
            (v) => v.name,
          ),
        )
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 4)
          .map(([name, list]) => [name, list.length, list[0].def]),
      }),
    );
  }
}
