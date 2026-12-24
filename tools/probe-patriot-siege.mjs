// Offline feasibility study only. No changes to room configuration or files on disk.
// node tools/probe-patriot-siege.mjs curve 77,78,79,81,87,88 live live 2
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import './audit-three-lane-loss.mjs';

const [mode] = process.argv.splice(2, 1);
assert.ok(['base', 'focus', 'curve', 'combo'].includes(mode), 'Choose base, focus, curve or combo');
const patriot = library.get().units.find((x) => x.id === 'enemy_1506_patrt');
assert.ok(patriot?.moveClip && patriot.attackClip && patriot.idleClip);

// [ASSUMED] Sample on spawn, linear interpolation between knots, plateau after 22:00.
// tick, health, attack, defence, resistance, structure damage percent (before overtime)
const knots = [
  [1200, 18000, 650, 80, 15, 180],
  [3600, 32000, 950, 120, 20, 200],
  [9000, 50000, 1350, 160, 25, 220],
  [13200, 70000, 1600, 160, 25, 320],
];
function stats(t) {
  const time = Math.max(knots[0][0], Math.min(t, knots.at(-1)[0]));
  const i = knots.findIndex(([tick], j) => j > 0 && time <= tick);
  const a = knots[i - 1], b = knots[i];
  const values = a.map((n, j) => n + Math.round((time - a[0]) * (b[j] - n) / (b[0] - a[0])));
  const [, hp, atk, def, res, mult] = values;
  return { hp, maxHp: hp, atk, def, res, siegeFactor: mult / 100 };
}
for (const [t, hp, atk, def, res, mult] of knots)
  assert.deepEqual(stats(t), { hp, maxHp: hp, atk, def, res, siegeFactor: mult / 100 });
assert.deepEqual(stats(16800), stats(13200));
assert.deepEqual(stats(0), stats(1200));

// Keep the pool and the normal V card identical across branches. This separate actor inherits
// the siege role, footprint, immunity to nukes and ledger identity, not the recruit's leader kit.
globalThis.siegeProbeActor = (u, tick) => {
  const scale = 1.35;
  for (const k of ['modelId', 'skel', 'idleClip', 'moveClip', 'attackClip', 'attackSeconds',
    'windupTicks', 'modelScaleY', 'fxKind']) u[k] = patriot[k];
  for (const k of ['visualWidth', 'visualHeight', 'visualBase', 'modelScale']) u[k] = patriot[k] * scale;
  Object.assign(u, { unitId: 'probe_siege_1506', name: '爱国者 · 行军姿态' });
  if (mode !== 'focus') Object.assign(u, stats(tick));
};
function replaceOnce(text, marker, value) {
  assert.equal(text.split(marker).length, 2, 'Update the probe for the current engine: ' + marker);
  return text.replace(marker, value);
}
if (mode !== 'base') registerHooks({
  load(url, context, nextLoad) {
    const mod = nextLoad(url, context);
    if (url.endsWith('/server/sim_rb/laneObjectives.js')) {
      const marker = 'w.all.push(u);';
      return { ...mod, source: replaceOnce(mod.source.toString(), marker,
        'globalThis.siegeProbeActor(u, w.tick);\n  ' + marker) };
    }
    if (!url.endsWith('/server/sim_rb/combatSystem.js')) return mod;
    let source = mod.source.toString();
    // Preserve the normal reach, legal-target checks and hard collision. Clear melee
    // defenders in the path, never chase a rear target or turn aside for a ranged bait.
    const target = 'if (v.id === u.alertTarget && u.alertUntil > tick && d <= RAID_RADIUS ** 2) {';
    source = replaceOnce(source, target, `
      if (u.golem && !v.kind && (v.x - x) * (u.side === 'BLUE' ? 1 : -1) < 0) continue;
      if (!u.golem && v.id === u.alertTarget && u.alertUntil > tick && d <= RAID_RADIUS ** 2) {`);
    const rank = 'const rank =\n        (u.finisher';
    source = replaceOnce(source, rank, `const rank =
        (u.golem && v.kind ? -10000000 : 0) +
        (u.finisher`);
    const pursue = 'if (blocker) first = blocker;';
    source = replaceOnce(source, pursue, `
    if (u.golem && !first) {
      u.targetId = null;
      if (!u.rooted) {
        const objective = ['outpost', 'statue', 'boss'].map(kind =>
          all.find(v => v.side !== u.side && v.kind === kind && v.hp > 0 && canEngage(u, v))).find(Boolean);
        approach(u, objective, nearby);
      }
      continue;
    }
    ` + pursue);
    if (mode === 'combo') {
      const basic = "} else attack(world, u, first, scale, has(u, 'splash'));";
      source = replaceOnce(source, basic, `} else if (u.golem && first.kind) {
      for (let j = 0; j < 4; j++) attack(world, u, first, scale / 4, false, { delay: 2 * j });
    ` + basic);
    }
    return { ...mod, source };
  },
});
// With "solo", force one capture and then remove the placeholder occupying the circle.
// Compare an untouched lane, a lone core, and the first strike with a nearer enemy.
if (process.argv[2] === 'solo') {
  const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
  const { settleLanes } = await import('../server/sim_rb/laneObjectives.js');
  const { threeLaneConfig } = await import('../shared/rb_threeLane.js');
  const data = library.get();
  const c = threeLaneConfig(data.c, 2, 77, data.units);
  function spawn(tick, side) {
    const w = new RbWorld(c, {});
    w.tick = tick;
    w.lanes.storm.points = side === 'BLUE' ? -996 : 996;
    const flag = { x: 0, y: 0, side, hp: 100, visible: true, lane: 'mid',
      task: 'main', cardId: 2, eligibleTicks: 15 };
    w.all.push(flag);
    settleLanes(w);
    w.all = w.all.filter(v => v !== flag);
    const u = w.all.find(v => v.golem);
    assert.ok(u && !u.leader && u.radius === 0.75);
    if (mode !== 'base') assert.equal(u.modelId, patriot.id);
    return { w, u };
  }
  for (const side of ['BLUE', 'RED']) {
    const { w, u } = spawn(1200, side);
    const tower = w.all.find(v => v.side !== side && v.kind === 'outpost');
    const sign = side === 'BLUE' ? 1 : -1;
    u.x = tower.x - sign * (tower.radius + 1);
    const other = { ...u, id: ++w.serial, side: tower.side, golem: false, taunt: 1,
      x: u.x + sign * 1.53, y: 0, rooted: true };
    w.all.push(other);
    w.stepTick();
    assert.equal(u.targetId, mode === 'base' ? other.id : tower.id);
  }
  function duel(tick, side, coreOnly, escorts = 0) {
    const { w, u } = spawn(tick, side);
    if (escorts) {
      const id = 'enemy_1002_nsabr';
      w.defs[id] = data.units.find(v => v.id === id);
      w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4,
        buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
        spawns: Array.from({ length: escorts }, (_, i) => ({
          x: side === 'BLUE' ? 1.5 : -1.5, y: i - (escorts - 1) / 2,
          lane: 'mid', task: 'main', cardId: i + 1, unitId: id, deployed: tick,
        })),
      });
    }
    if (coreOnly) w.all = w.all.filter(v => v.side === side || v.kind === 'boss');
    const targets = w.all.filter(v => v.kind && v.side !== side);
    while (w.all.some(v => !v.kind && !v.dead) && w.tick < tick + 1000 && !w.lanes.winner) w.stepTick();
    return Object.fromEntries(targets.map(v => [v.kind, v.maxHp - Math.max(0, v.hp)]));
  }
  for (const tick of [1200, 3600, 9000, 13200, 15000]) {
    const intact = duel(tick, 'BLUE', false);
    const core = duel(tick, 'BLUE', true);
    assert.deepEqual(intact, duel(tick, 'RED', false));
    assert.deepEqual(core, duel(tick, 'RED', true));
    const front = tick === 1200 ? [2, 4, 6].map(n => duel(tick, 'BLUE', false, n).outpost) : undefined;
    console.log(JSON.stringify({ mode, tick, intact, coreOnly: core.boss, front }));
  }
} else if (process.argv[2] !== '--import-only') {
  await import('./audit-three-lane.mjs');
}
