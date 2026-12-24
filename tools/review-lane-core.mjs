// Node 24. Run from the project root, e.g.
// node tools/review-lane-core.mjs slow11 77,85,81,84 live live 2
// Process-local diagnostic. Same bots, original golems, prices, true sight and HP.
// silent isolates the effect of core fire. Never select it in a match.
import assert from 'node:assert/strict';

await import('./audit-three-lane-loss.mjs');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const [mode] = process.argv.splice(2, 1);
assert.ok(['base', 'slow11', 'slow12', 'short', 'silent'].includes(mode));
const step = RbWorld.prototype.stepTick;
const log = console.log;
let shots;

RbWorld.prototype.stepTick = function (...args) {
  if (this.tick === 0) {
    shots = [0, 0];
    const bases = this.all.filter(u => u.kind === 'boss');
    assert.equal(bases.length, 2);
    for (const u of bases) {
      assert.deepEqual([u.hp, u.atk, u.atkIntervalSec, u.interval, u.range, u.trueSightRadiusTiles],
        [1400000, 1500, 0.8, 8, 10, 10]);
      if (mode === 'slow11' || mode === 'slow12') {
        u.atkIntervalSec = mode === 'slow11' ? 1.1 : 1.2;
        u.interval = Math.round(u.atkIntervalSec * 10);
      }
      if (mode === 'short') u.range = 8.5;
      if (mode === 'silent') u.cd = 20000;
    }
  }
  const ret = step.apply(this, args);
  for (const u of this.all) {
    if (u.kind !== 'boss' || u.shot !== this.tick) continue;
    shots[Number(u.side === 'RED')]++;
    if (mode.startsWith('slow')) assert.equal(u.atkIntervalSec * 10, u.interval);
  }
  return ret;
};

// The imported offline audit emits one line per match. Keep both directions.
console.log = str => {
  const r = JSON.parse(str);
  if (mode === 'silent') assert.deepEqual(shots, [0, 0]);
  log(JSON.stringify({
    mode, seed: r.seed, winner: r.winner, end: r.tick, hash: r.hash, shots,
    sides: r.sides.map(a => ({
      damage: a.damage, statue: a.statueDown, hit: a.afterStatue, lethal: a.lethal,
      idle: a.maxIdle, coreLoss: a.coreLoss, push: a.pushes?.length,
      dry: a.pushes?.filter(v => !v.hits).length,
    })),
  }));
};
try {
  await import('./audit-three-lane.mjs');
} finally {
  console.log = log;
  RbWorld.prototype.stepTick = step;
}
