import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { applyElement } from '../server/sim_rb/element.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { loadQueue, reconnectState, recoveryStore } from '../public/rb/reconnect.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json'), units = require('../data/rb_units_all.json');

test('重连进度按阶段和实数计数，15 秒显示重试和退出，完成清除超时', async () => {
  const states = ['connect', 'sync', 'replay', 'assets', 'ready'].map((s) => reconnectState(s, 15000, 3, 5));
  assert.deepEqual(states.map((s) => s.percent), [5, 18, 64, 95, 100]);
  assert.deepEqual(states.map((s) => s.timedOut), [true, true, true, true, false]);
  assert.equal(reconnectState('assets', 14999).timedOut, false);
  for (const phase of ['connect','sync','replay','assets','blocked','partial'])
    assert.equal(reconnectState(phase, 0, 0, 0).percent, null);
  assert.equal(reconnectState('ready', 0).percent, 100);
  assert.equal(await recoveryStore(null).read(), undefined);
});

test('可见骨骼加载并发上限，单项失败不阻塞后续资源', async () => {
  let active = 0, peak = 0;
  const queue = loadQueue();
  const jobs = Array.from({ length: 32 }, (_, i) => queue(async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    if (!i) throw Error('missing');
    return i;
  }));
  const results = await Promise.allSettled(jobs);
  assert.equal(peak, 12);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 31);
});

function match() {
  const host = new WaveSyncHost(c, units, 506);
  let wire;
  for (const i of [0, 3]) host.seats[i] = { ws: { readyState: 1, send(s) { if (!i) wire = s; } } };
  host.start(0);
  return { host, sync(resume) { host.sync(0, resume); return JSON.parse(wire); } };
}
test('后期重连首包只补送断点后生效的指令，错局、错席或超前回退全量', () => {
  const { host, sync } = match();
  for (const i of [0, 3]) {
    host.players[i].plotUnits = Array.from({ length: 30 }, (_, col) => ({
      id: col + 1, unitId: host.pool[1][0].id, col: col % 10, row: Math.floor(col / 10),
    }));
  }
  const late = host.finalTick - 1200;
  while (host.tick < late && !host.winner) host.step();
  assert.equal(host.tick, late);
  host.record({ type: M.S2C_NUKE_SCHEDULED, triggerTick: late + 4, side: 'RED', x: 10, y: 1 });
  const full = sync(), request = { id: full.matchId, slot: 0, tick: late - 50 };
  const delta = sync(request);
  assert.equal(delta.after, late - 50);
  assert.ok(!delta.c && !delta.pool && !delta.players[3].plotUnits);
  assert.deepEqual(delta.self, full.self);
  assert.deepEqual(delta.history, full.history.filter((p) => (p.spawnTick ?? p.triggerTick) > request.tick));
  assert.equal(delta.history.at(-1).triggerTick, late + 4);
  const bytes = (p) => Buffer.byteLength(JSON.stringify(p));
  console.log('RB late', late, bytes(full), bytes(delta), full.history.length, delta.history.length);
  assert.ok(bytes(delta) < bytes(full) / 10);
  for (const bad of [{ id: 'old' }, { slot: 3 }, { tick: late + 1 }, { tick: -1 }, { tick: 2.5 }])
    assert.deepEqual(sync({ ...request, ...bad }), full);
});

test('结构化断点恢复前摇、元素、在途伤害归属与统计，逐步哈希一致', () => {
  const w = new RbWorld(c, [units], 1);
  w.all = [];
  for (const [side, ownerId, x] of [['BLUE', 1, 0], ['RED', 4, 2]]) {
    w.spawn({ side, ownerId, buffs: { hpMult: 30, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId: 'rb_op_wisdel', x, y: 0 }] });
  }
  for (let i = 0; i < 50 && !w.attacks.some((a) => a.payload); i++) w.stepTick();
  assert.ok(w.attacks.some((a) => a.payload));
  applyElement(w, w.all[1], 'burn', 200, w.all[0]);
  w.onLaunch = () => {};
  const snapshot = structuredClone(captureWorld(w));
  const restored = recoverWorld(c, [units], 1, snapshot);
  assert.equal(restored.tick, w.tick);
  for (let i = 0; i < 75; i++) {
    assert.equal(restored.computeHash(), w.computeHash());
    assert.deepEqual(restored.stats, w.stats);
    restored.stepTick();
    w.stepTick();
  }
  assert.ok(w.stats.damageBySide.BLUE > 0);
});

test('原生回调不可序列化，决战切换点只继承全局统计，独立快照重建哈希', () => {
  const w = new RbWorld(c, [units], 1);
  const unitId = units.find((d) => d.engine && d.eligible).id;
  const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
  const wave = { ownerId: 1, side: 'BLUE', buffs, spawns: [{ unitId, x: -2, y: 0 }] };
  w.spawn(wave);
  w.stepTick();
  assert.equal(captureWorld(w), null);
  w.tick = 53999;
  w.stats.damageBySide.BLUE = 123;
  const saved = structuredClone(captureWorld(w, true));
  const restored = recoverWorld(c, [units], 1, saved);
  const packet = { type: M.S2C_FINALE, spawnTick: 54000, tieSide: 'BLUE',
    waves: [wave, { ...wave, side: 'RED', ownerId: 4, spawns: [{ unitId, x: 2, y: 0 }] }] };
  for (const world of [w, restored]) {
    world.enqueue(packet);
    world.stepTick();
  }
  assert.equal(w.computeHash(), restored.computeHash());
  assert.deepEqual(w.stats, restored.stats);
});
