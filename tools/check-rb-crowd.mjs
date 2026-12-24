// Lightweight deterministic RB corridor regression. Run with node tools/check-rb-crowd.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { separate } from '../server/sim_rb/collision.js';

const config = JSON.parse(readFileSync(new URL('../data/rb_config.json', import.meta.url)));
const { walkableXBounds: xs, walkableYBounds: ys } = config.map.corridor;
assert.equal(ys[1] - ys[0], 14);

// [ASSUMED] A 0.1-tile stride at contact. Mirror both the push and
// the distant target, including a blocked forward push against an enemy.
for (const dir of [1, -1]) {
  for (const range of [1, 4]) {
    const side = dir === 1 ? 'BLUE' : 'RED';
    const front = { id: 1, side, radius: 0.4, range: 4, x: 0, y: 0, prevX: 0, prevY: 0 };
    const rear = { ...front, id: 2, range, x: -0.8 * dir, prevX: -0.8 * dir, moving: true, dx: 0.1 * dir, dy: 0 };
    const aim = { target: { x: 4 * dir, y: 0 }, reach: 4 };
    separate({ c: config, all: [front, rear], tick: 1 }, new Map([[front, aim]]));
    assert.ok(front.pushed && (range === 1 ? front.y !== 0 : front.x * dir > 0));
    assert.ok(Math.hypot(front.x - aim.target.x, front.y) <= aim.reach);
    assert.ok(rear.x * dir > -0.8);
    if (range === 4) {
      const enemy = { ...front, id: 3, side: dir === 1 ? 'RED' : 'BLUE', prevX: 0.8 * dir };
      separate({ c: config, all: [front, rear, enemy], tick: 2 });
      assert.ok(!front.pushed && front.x === 0);
    }
  }
}

// [ASSUMED] Ten rows of 15 against a durable line. Ranged reinforcements
// must be able to reach firing distance through a mixed friendly formation.
function run(dir, stationary, rangedOnly) {
  const w = new RbWorld(config, {});
  w.all = [];
  const add = (i, x, y, side, fixed) => {
    const u = {
      id: ++w.serial, side, x: x * dir, y, engineFixed: fixed,
      roleGroup: ['TANK', 'MELEE', 'RANGED'][i], range: [1, 1.25, 4.5][i],
      radius: [0.45, 0.39, 0.36][i], speed: fixed && stationary ? 0 : 1.25, atk: 100, def: 0, res: 0,
      hp: 1e7, maxHp: 1e7, traits: [], damageType: 'PHYSICAL', interval: 12, cd: 0,
    };
    w.all.push(u);
    return u;
  };
  const side = dir === 1 ? 'BLUE' : 'RED';
  const wall = Array.from({ length: 15 }, (_, i) => add(0, 4, (i - 7) * 0.92, dir === 1 ? 'RED' : 'BLUE', true));
  const army = Array.from({ length: 150 }, (_, i) => {
    const row = Math.floor(i / 15);
    return add(rangedOnly ? 2 : (i + row) % 3, -4 - row, (i % 15 - 7) * 0.92, side, false);
  });
  const melee = army.filter((u) => u.range < 2);
  const rear = army.slice(-30);
  const samples = [];
  for (let tick = 1; tick <= 200; tick++) {
    w.stepTick();
    for (const [i, a] of melee.entries()) for (let j = 0; j < i; j++) {
      const b = melee[j];
      assert.ok((a.x - b.x) ** 2 + (a.y - b.y) ** 2 >= (a.radius + b.radius) ** 2 - 1e-9);
    }
    for (const a of army) {
      assert.ok(a.x >= xs[0] + a.radius && a.x <= xs[1] - a.radius);
      assert.ok(a.y >= ys[0] + a.radius && a.y <= ys[1] - a.radius);
      for (const b of wall)
        assert.ok((a.x - b.x) ** 2 + (a.y - b.y) ** 2 >= (a.radius + b.radius) ** 2 - 1e-9);
    }
    if (tick % 40 === 0) samples.push({
      tick, engaged: army.filter((u) => u.shot != null).length,
      rearEngaged: rear.filter((u) => u.shot != null).length,
      rearAdvance: +(12.5 + dir * rear.reduce((s, u) => s + u.x, 0) / rear.length).toFixed(2),
      hash: w.computeHash(),
    });
  }
  // Firing units must spread even when every nearby ally has already stopped.
  if (rangedOnly) for (const a of army) for (const b of army) {
    if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= (a.radius + b.radius) * 0.65);
  }
  for (const role of new Set(army.map((u) => u.roleGroup)))
    assert.ok(army.some((u) => u.roleGroup === role && u.shot != null), role);
  assert.ok(rear.filter((u) => u.range >= 2).every((u) => u.shot != null));
  return samples;
}

for (const [dir, stationary] of [[1, false], [-1, false], [1, true]]) for (const rangedOnly of [false, true]) {
  const samples = run(dir, stationary, rangedOnly);
  console.log(dir === 1 ? 'BLUE' : 'RED', stationary ? 'stationary' : 'advancing', rangedOnly ? 'ranged' : 'mixed');
  console.table(samples);
  assert.deepEqual(run(dir, stationary, rangedOnly), samples);
  const last = samples.at(-1);
  if (rangedOnly) {
    assert.equal(last.engaged, 150);
    assert.equal(last.rearEngaged, 30);
  } else {
    // All ten ranged units in the last two ranks must participate.
    assert.ok(last.rearEngaged >= 10);
    assert.ok(last.engaged >= 60);
    assert.ok(last.rearAdvance >= 40 * 1.25 / config.sim.tickRateHz);
  }
}
