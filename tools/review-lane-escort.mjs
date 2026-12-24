// Node 24, offline 2v2 only. No room or client overrides.
// node tools/review-lane-escort.mjs combo death80 77,81,84,85,89,90,91,92
// [ASSUMED] Observe a 6.5-tile escort at the start of each building attack.
// No escort bonus or penalty is applied. Compare each clock with the same actor.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const [actor, clock, seeds] = process.argv.slice(2);
assert.ok(['base', 'combo'].includes(actor) && ['spawn80', 'death80', 'floor40'].includes(clock));
assert.ok(/^\d+(,\d+)*$/.test(seeds));
process.argv.splice(2, 3, actor, '--import-only', seeds, 'live', 'live', '2');
await import('./probe-patriot-siege.mjs');
process.argv.splice(2, 1);

const replace = (src, from, to) => {
  assert.equal(src.split(from).length, 2, from);
  return src.replace(from, to);
};
let installed = false;
const hook = registerHooks({
  load(url, context, next) {
    const m = next(url, context);
    if (url.endsWith('/server/sim_rb/laneObjectives.js')) {
      return { ...m, source: m.source.toString() + '\nexport { eligible };\n' };
    }
    if (url.endsWith('/server/sim_rb/attacks.js')) {
      const shot = 'if (shot.release === world.tick) launch(world, shot, u, v);';
      const payload = 'inheritCredit(a.payload, u);';
      const src = replace(m.source.toString(), shot,
        'if (u.golem && v.kind) globalThis.escortCopy(u, shot);\n    ' + shot);
      return { ...m, source: replace(src, payload,
        'if (u.golem && v.kind) globalThis.escortCopy(a, a.payload);\n  ' + payload) };
    }
    if (url.endsWith('/server/sim_rb/traits.js')) {
      const loss = 'u.siegeStats.buildings += Math.max(0, before - Math.max(0, v.hp));';
      return { ...m, source: replace(m.source.toString(), loss,
        '{ globalThis.escortLoss(u, v, Math.max(0, before - Math.max(0, v.hp))); ' + loss + ' }') };
    }
    if (!url.endsWith('/server/sim_rb/combatSystem.js')) return m;
    const src = m.source.toString().replaceAll('\r\n', '\n');
    const mark = 'u.targetId = first.id;\n    u.healTargets';
    installed = true;
    return { ...m, source: replace(src, mark,
      'if (u.golem && first.kind) globalThis.observeSiege(world, u, first);\n    ' + mark) };
  },
});
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { linked } = await import('../shared/rb_threeLane.js');
const { eligible } = await import('../server/sim_rb/laneObjectives.js');
assert.ok(installed);
const log = console.log;
const step = RbWorld.prototype.stepTick;
let actors, launches, overlaps, active, ready, cooling;

// Carry one observation across all four delayed hits without adding any game state.
const origins = new WeakMap();
globalThis.escortCopy = (from, to) => {
  assert.ok(origins.has(from));
  origins.set(to, origins.get(from));
};
globalThis.escortLoss = (payload, target, lost) => {
  const start = origins.get(payload);
  assert.equal(start.target, target.kind);
  start.damage += lost;
};
globalThis.observeSiege = (world, u, target) => {
  const birth = actors.get(u.id);
  assert.ok(birth && !birth.death);
  const near = world.all.filter(v => v.side === u.side && v.task === 'main' && eligible(v) &&
    linked(u, v) && (u.x - v.x) ** 2 + (u.y - v.y) ** 2 <= 6.5 ** 2);
  // A new player decision must also clear the 15-tick lock, not just spawn later.
  for (const v of near) assert.ok(Number.isInteger(v.deployed));
  const support = !near.length ? 'alone' :
    near.some(v => v.deployed - 15 > birth.tick) ? 'newOrder' : 'oldOnly';
  const start = { t: world.tick, id: u.id, target: target.kind, support, damage: 0,
    escorts: near.map(v => [v.id, v.deployed, v.ownerId]) };
  launches.push(start);
  origins.set(u, start);
};
RbWorld.prototype.stepTick = function (...args) {
  if (this.tick === 0) {
    assert.equal(this.c.lanes.economyVersion, 2);
    assert.equal(this.c.structuresBlue.boss.atkIntervalSec, 0.8);
    actors = new Map();
    active = new Set();
    ready = 0;
    cooling = null;
    overlaps = 0;
    launches = [];
  }
  const result = step.apply(this, args);
  const s = this.lanes.storm;
  for (const id of active) {
    if (this.all.some(u => u.id === id)) continue;
    actors.get(id).death = this.tick;
    active.delete(id);
    if (clock !== 'spawn80') {
      cooling = actors.get(id);
      ready = s.ready = clock === 'floor40' ? Math.max(cooling.tick + 800, this.tick + 400) : this.tick + 800;
      assert.ok(ready >= cooling.tick + 800 && ready >= this.tick + 400);
      cooling.ready = ready;
      cooling.wait = { first: null, total: 0, atOpen: false };
    }
  }
  // Measure a missed counterpush only while the previous defender is alone
  // and already qualified. Do not count terminal or truncated windows as full.
  if (cooling && !this.lanes.winner) {
    const i = Number(cooling.side === 'RED');
    const counts = this.lanes.counts.mid;
    const free = !!counts[1 - i] && !counts[i];
    if (this.tick === ready) {
      cooling.wait.atOpen = free;
      cooling.wait.complete = true;
      cooling = null;
    } else if (free) {
      cooling.wait.first ??= this.tick;
      cooling.wait.total++;
    }
  }
  const last = this.lanes.siege.at(-1);
  if (last?.tick === this.tick) {
    if (active.size) overlaps++;
    if (clock !== 'spawn80') {
      assert.equal(active.size, 0);
      assert.ok(this.tick >= ready + 249);
      s.ready = this.c.lanes.limit + 1;
    }
    actors.set(last.id, { tick: last.tick, side: last.side });
    active.add(last.id);
  }
  if (clock !== 'spawn80' && (active.size || this.tick < ready)) assert.equal(s.points, 0);
  return result;
};
console.log = str => {
  const r = JSON.parse(str);
  const charges = [...actors.values()];
  assert.equal(launches.reduce((n, a) => n + a.damage, 0), r.sides.reduce((n, a) => n + a.siege, 0));
  assert.equal(actors.size, r.sides.reduce((n, a) => n + a.golems, 0));
  for (const a of r.sides) assert.equal(a.damage, Object.values(a.coreLoss || {}).reduce((n, d) => n + d, 0));
  log(JSON.stringify({ actor, clock, seed: r.seed, tick: r.tick, winner: r.winner, hash: r.hash,
    overlaps, charges, launches, sides: r.sides.map(a => ({
      damage: a.damage, statue: a.statueDown, firstHit: a.firstHit, coreLoss: a.coreLoss,
      siege: a.siege, golems: a.golems, maxIdle: a.maxIdle,
    })) }));
};
try {
  await import('./audit-three-lane.mjs');
} finally {
  RbWorld.prototype.stepTick = step;
  console.log = log;
  delete globalThis.observeSiege;
  delete globalThis.escortCopy;
  delete globalThis.escortLoss;
  hook.deregister();
}
