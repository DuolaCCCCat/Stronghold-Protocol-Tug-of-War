// Batch 1B, offline only. Run with Node 24. --save refreshes the small paired results file.
import assert from 'node:assert/strict';
import { writeStandardReport } from './standard-reports.mjs';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { settleLanes, siegeStats } from '../server/sim_rb/laneObjectives.js';
import { STANDARD, standardConfig } from '../shared/rb_threeLane.js';

const { c: base, units } = library.get();
const template = standardConfig(base, 2, 77, units);
const { slotSpan: span } = template.rules;
const { version, radius, points, sixth } = template.lanes;
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
const ids = ['enemy_1002_nsabr', 'enemy_1006_shield', 'enemy_1003_ncbow', 'enemy_1011_wizard', 'enemy_10088_hlsnip_2'];
const mixed = [1, 1, 0, 0, 2, 2, 3, 3], guards = [1, 1, 2, 2, 3, 3], mass = Array(12).fill(0);
const other = side => side === 'BLUE' ? 'RED' : 'BLUE';
const direction = side => side === 'BLUE' ? 1 : -1;
const firstSlot = side => side === 'BLUE' ? 0 : span;
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const alive = u => !u.kind && !u.dead && u.hp > 0;
const structure = (w, side, kind) => w.all.find(u => u.side === side && u.kind === kind);
const loss = u => u.maxHp - Math.max(0, u.hp);
const wire = value => JSON.parse(JSON.stringify(value));
assert.deepEqual([template.lanes.standard, template.lanes.strip, template.lanes.sweep, template.sim.tickRateHz],
  [true, true, true, 10]);

function arena(sweep, tick, capture = false, config = template, pool = { units }) {
  const c = structuredClone(config);
  c.lanes.sweep = sweep;
  const w = new RbWorld(c, pool, 1);
  w.tick = tick;
  if (!capture) w.lanes.storm.ready = c.lanes.limit + 1;
  return w;
}

// [ASSUMED] A single forced capture at the sample time. Remove the marker before
// combat and prevent a second capture. Growth and the actor itself come from the game.
function summon(w, side) {
  const marker = { side, x: 0, y: 0, hp: 1, visible: true, task: 'main', cardId: -1 };
  w.lanes.storm.ready = w.tick;
  w.lanes.storm.points = -direction(side) * (points - 1);
  w.all.push(marker);
  settleLanes(w);
  w.all.splice(w.all.indexOf(marker), 1);
  const actor = w.all.find(u => u.golem);
  assert.equal(actor.side, side);
  assert.equal(actor.hp, siegeStats(w.tick).hp);
  return actor;
}

// [ASSUMED] Compact approach from the earlier probe, including the same local
// coordinates and spacing. No travel from the core in these isolated cases.
function deploy(w, side, roster, x, spacing) {
  const slot = firstSlot(side);
  w.spawn({ side, slot, ownerId: slot + 1, buffs, spawns: roster.map((k, i) => {
    const rank = Math.floor(i / 4), width = Math.min(4, roster.length - 4 * rank);
    return { unitId: ids[k], slot, lane: 'mid', task: 'main', cardId: i + 1, deployed: w.tick,
      x: direction(side) * (x - rank * 1.25), y: (i % 4 - (width - 1) / 2) * spacing };
  }) });
}

function observe(w, side, actor, repeat) {
  const tower = structure(w, other(side), 'statue'), core = structure(w, other(side), 'boss');
  assert.deepEqual([Math.abs(tower.x), tower.maxHp, tower.atk, tower.interval, tower.range, core.maxHp],
    [12, 36000, 740, 13, 6, 160000]);
  const start = w.tick;
  const result = { tower: 0, core: 0, main: 0, secondary: 0, waves: [] };
  if (actor) result.patriot = { tower: 0, core: 0, death: null, taken: [] };
  // Count actual releases. Wind-ups can be cancelled before release.
  w.onLaunch = (u, v, kind, shot) => {
    if (u !== tower) return;
    if (shot.scale === 1) result.main++;
    else {
      assert.ok(w.c.lanes.sweep && !v.golem && !v.kind);
      assert.equal(shot.scale, 0.5);
      result.secondary++;
    }
  };
  let cleared = null;
  for (let i = 1; i <= 900 && !w.lanes.winner; i++) {
    if (repeat && (i === 301 || i === 601)) {
      deploy(w, side, repeat, 1.65, 0.85);
      cleared = null;
    }
    const towerIntact = tower.hp > 0;
    w.stepTick();
    w.events.length = 0;
    if (tower.shot === w.tick) {
      const extra = tower.extraTargets;
      assert.ok(extra.length <= 2 && new Set(extra).size === extra.length && !extra.includes(tower.targetId));
      if (extra.length) assert.equal(tower.sweepCount % 3, 0);
    }
    if (actor) {
      const p = result.patriot;
      if (towerIntact) p.tower = actor.siegeStats.buildings;
      else p.core = actor.siegeStats.buildings - p.tower;
      if (!alive(actor)) p.death ??= i / 10;
      if (w.lanes.storm.ready != null) w.lanes.storm.ready = w.c.lanes.limit + 1;
    }
    const left = w.all.filter(u => u.side === side && alive(u)).length;
    if (!left) cleared ??= i / 10;
    if (i % 300 === 0) result.waves.push([left, loss(tower)]);
    if (loss(tower)) result.first ??= i / 10;
    if (tower.hp <= 0) result.down ??= i / 10;
  }
  assert.equal(w.lanes.siege.length, Number(!!actor));
  result.tower = loss(tower);
  result.core = loss(core);
  result.cleared = cleared;
  if (actor) {
    const { taken } = actor.siegeStats;
    const p = result.patriot;
    p.taken = [taken.statue || 0, taken.boss || 0,
      Object.values(taken).reduce((a, b) => a + b, 0) - (taken.statue || 0) - (taken.boss || 0)];
    assert.ok(p.tower <= result.tower && p.core <= result.core);
    assert.equal(p.tower + p.core, actor.siegeStats.buildings);
    assert.ok(w.tick > start);
  }
  return result;
}

function local(side, sweep, army, minute = 2, defended = false, repeat = false) {
  const w = arena(sweep, minute * 600);
  const actor = minute > 2 ? summon(w, side) : null;
  deploy(w, side, army, 1.65, actor || army.length === 1 ? 1.1 : 0.85);
  if (defended) deploy(w, other(side), guards, -8, 1.1);
  return observe(w, side, actor, repeat && army);
}

// Use real four-seat bot draws, merges, reinforcements, positions and wave landing.
// Move the 16:25 packet to 14:55 only for the explicitly labelled early-VI stress case.
function withBotWaves(seed, run) {
  const room = new WaveSyncHost(base, units, seed);
  room.variant = STANDARD;
  room.teamLimit = 2;
  for (const slot of [0, 1, span, span + 1]) room.setBot(slot, true);
  room.start();
  try {
    for (let i = 0; i <= 9850; i++) room.step();
    for (const source of [8950, 9850]) {
      const packet = wire(room.history.find(p => p.spawnTick === source));
      const pool = wire(room.pool), c = wire(room.c);
      run(source, (side, sweep, escort) => {
        const w = arena(sweep, 8949, false, c, pool);
        const seats = packet.seats.filter(s => escort || s.side === 'RED').map(s => {
          const team = s.side === 'BLUE' ? side : other(side);
          const slot = firstSlot(team) + s.slot % span;
          return { ...s, side: team, slot, ownerId: slot + 1,
            spawns: s.spawns.map(u => ({ ...u, slot, x: -direction(team) * Math.abs(u.x) })) };
        });
        w.enqueue({ ...packet, seats, spawnTick: 8950 });
        w.stepTick();
        const tiers = w.all.filter(u => alive(u) && u.side !== side).map(u => u.tier);
        assert.ok(tiers.includes(source < sixth ? 5 : 6));
        assert.equal(tiers.includes(6), source >= sixth);
        while (w.tick < 9000) w.stepTick();
        const result = observe(w, side, summon(w, side), false);
        return { defenders: [tiers.length, tiers.filter(t => t === 5).length, tiers.filter(t => t === 6).length],
          ...result };
      });
    }
  } finally {
    room.ledger.close();
  }
}

// [ASSUMED] Each seat supplies one shield, soldier, archer and caster. Add four
// soldiers to the third rank without shifting any of the original eight cells.
function team(side, plus) {
  return [0, 1].map(index => {
    const slot = firstSlot(side) + index;
    const roster = plus ? [1, 0, 2, 3, 0, 0] : [1, 0, 2, 3];
    return { slot, side, ownerId: slot + 1, buffs, lane: 'mid',
      spawns: roster.map((k, i) => ({ unitId: ids[k], slot, cardId: index * 10 + i + 1,
        row: (index ? 5 - i % 2 : 2 + i % 2), col: 5 - Math.floor(i / 2), lane: 'mid', task: 'main' })) };
  });
}

function exchange(side, sweep, plan, capture) {
  const start = 1150; // 01:55, first regular deployment after opening the hub.
  const w = arena(sweep, start - 1, capture);
  const sides = [side, other(side)];
  const towers = sides.map(s => structure(w, other(s), 'statue'));
  const cores = sides.map(s => structure(w, other(s), 'boss'));
  const losses = () => towers.map((t, i) => loss(t) + loss(cores[i]));
  const waves = [], idle = [], stalled = [];
  for (let n = 0; n < 8 && !w.lanes.winner; n++) {
    const advantage = plan === 'sustained' || (plan === 'opening' && !n);
    const seats = sides.flatMap(s => team(s, s === side && advantage));
    w.enqueue({ version, spawnTick: start + 300 * n, seats });
    const before = losses(), summons = w.lanes.siege.length;
    const visit = [false, false], mid = [0, 0];
    for (let t = 0; t < 300 && !w.lanes.winner; t++) {
      w.stepTick();
      w.events.length = 0;
      for (const u of w.all) {
        if (!alive(u) || u.golem) continue;
        const i = Number(u.side !== side), target = towers[i];
        if (target.hp > 0 && dist2(u, target) <= target.range ** 2) visit[i] = true;
      }
      for (const [i, s] of sides.entries()) if (w.lanes.counts.mid[Number(s === 'RED')]) mid[i]++;
    }
    const damage = losses().map((v, i) => v - before[i]);
    const left = sides.map(s => w.all.filter(u => alive(u) && u.side === s && !u.golem).length);
    waves.push({ damage, visit, mid, left, summons: w.lanes.siege.length - summons });
    if (n < 3) continue;
    const group = waves.slice(-4);
    if (group.some(g => g.summons) ||
      group.reduce((sum, g) => sum + g.damage[0] + g.damage[1], 0) >= towers[0].maxHp * 0.05) continue;
    stalled.push(n - 2);
    if ([0, 1].every(i => group.some(g => g.visit[i]))) idle.push(n - 2);
  }
  const siege = w.lanes.siege.map(s => [sides.indexOf(s.side), (s.tick - start) / 10, s.stats.buildings]);
  if (!capture) assert.equal(siege.length, 0);
  return { tower: towers.map(loss), core: cores.map(loss), siege, idle, stalled, waves };
}

const rows = [];
function pair(name, measure) {
  for (const sweep of [false, true]) {
    const blue = measure('BLUE', sweep), red = measure('RED', sweep);
    const mirror = JSON.stringify(blue) === JSON.stringify(red);
    rows.push({ name, sweep, mirror, blue, ...(!mirror && { red }) });
  }
}
for (const [name, roster] of Object.entries({ mass, mixed, sniper: [4] })) {
  pair(name, (s, b) => local(s, b, roster));
  if (name !== 'sniper') pair(name + '-3', (s, b) => local(s, b, roster, 2, false, true));
}
for (const minute of [6, 15]) {
  pair('solo-' + minute, (s, b) => local(s, b, [], minute));
  pair('defended-' + minute, (s, b) => local(s, b, [], minute, true));
  pair('escorted-' + minute, (s, b) => local(s, b, guards, minute, true));
}
for (const capture of [false, true]) for (const plan of ['equal', 'opening', 'sustained'])
  pair(plan + (capture ? '-hub' : '-noHub'), (s, b) => exchange(s, b, plan, capture));
for (const seed of [77, 83, 97, 105, 119, 131]) withBotWaves(seed, (source, measure) => {
  for (const escort of [false, true]) {
    const name = [seed, source < sixth ? 'V' : 'VI-early', escort ? 'escorted' : 'solo'].join('-');
    pair(name, (s, b) => measure(s, b, escort));
  }
});
assert.ok(rows.some(r => r.blue.secondary > 0));
assert.ok(rows.every(r => r.sweep || !r.blue.secondary && !r.red?.secondary));
const output = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
if (process.argv.includes('--save'))
  writeStandardReport('standard-siege.jsonl', output);
else process.stdout.write(output);
console.error(JSON.stringify({ samples: rows.length * 2, differences: rows.filter(r => !r.mirror)
  .map(r => [r.name, r.sweep]) }));
assert.deepEqual(rows.filter(r => !r.mirror).map(r => [r.name, r.sweep]), []);
