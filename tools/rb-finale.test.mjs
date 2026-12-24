import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { damage, restore } from '../server/sim_rb/traits.js';
import { finalDeployment } from '../server/sim_rb/finale.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');
function room(slots, config = c) {
  const host = new WaveSyncHost({ ...config, legacyCasual: true }, units, 42);
  const logs = {};
  for (const slot of slots) {
    logs[slot] = [];
    host.seats[slot] = { ws: { readyState: 1, send: (s) => logs[slot].push(JSON.parse(s)) } };
  }
  host.start(0);
  return { host, logs };
}
const hit = (w, u, atk, side = u.side === 'BLUE' ? 'RED' : 'BLUE') =>
  damage({ atk, traits: [], side, ownerId: side === 'BLUE' ? 1 : 4 }, u, w.c, 1, 'TRUE');

test('双方主基地 2/3 和 1/3 各减伤 60% 持续 200 步，重复过线不续时', () => {
  const w = new RbWorld(c, {});
  const cores = w.all.filter((u) => u.kind === 'boss');
  w.stepTick();
  for (const threshold of ['2/3', '1/3']) {
    const start = w.tick;
    for (const core of cores) {
      const target = core.maxHp * (threshold === '2/3' ? 2 : 1) / 3;
      hit(w, core, core.hp - target);
      assert.equal(core.hp, target);
      assert.equal(hit(w, core, 100), 40);
      assert.equal(core.shieldUntil, start + 200);
    }
    while (w.tick < start + 199) w.stepTick();
    for (const core of cores) {
      assert.equal(hit(w, core, 100), 40);
      assert.equal(core.shieldUntil, start + 200);
    }
    w.stepTick();
    for (const core of cores) assert.equal(hit(w, core, 100), 100);
  }
  for (const u of cores) {
    u.hp = u.maxHp;
    hit(w, u, u.maxHp * 0.8);
    assert.equal(hit(w, u, 100), 100);
    assert.deepEqual(w.events.filter((e) => e.side === u.side).map((e) => e.threshold), ['2/3', '1/3']);
  }
});

test('单次跨两档不叠减伤，报警按阵营与阈值去重，重连只同步未到期的窗口', () => {
  const { host, logs } = room([0, 3]);
  const w = new RbWorld(c, host.pool);
  while (host.tick < 150) host.step();
  w.tick = 149;
  w.all[0].hp = w.all[0].maxHp / 4;
  w.stepTick();
  assert.equal(hit(w, w.all[0], 100), 40);
  const alerts = (i) => logs[i].filter((m) => m.type === M.S2C_CORE_SHIELD);
  for (const e of w.events) {
    for (const slot of [0, 0, 3, 3, 0]) host.report(slot, e);
  }
  for (const i of [0, 3]) {
    assert.deepEqual(alerts(i).map((m) => [m.side, m.threshold, m.durationSec, m.until]),
      [['BLUE', '2/3', 20, 350], ['BLUE', '1/3', 20, 350]]);
  }
  while (host.tick < 230) host.step();
  host.sync(0);
  assert.equal(logs[0].at(-1).shields[0].until - host.tick, 120);
  while (host.tick < 350) host.step();
  host.sync(0);
  assert.deepEqual(logs[0].at(-1).shields, []);
});

test('护盾期重连按历史出兵重算触发步和剩余时间，保留自定义减伤比例', () => {
  const cfg = structuredClone(c);
  cfg.structuresBlue.boss.hp = 300;
  cfg.coreShield.reduction = 0.75;
  const { host, logs } = room([0, 3], cfg);
  const d = { ...units.find((u) => u.name === '士兵'), atk: 110, hp: 90000, bat: 100, windupTicks: 1 };
  host.pool = { 1: [d] };
  host.record({ type: M.S2C_WAVE_SPAWN_PACKET, spawnTick: 1, blueWave: {
    side: 'BLUE', ownerId: 1, spawns: [{ x: 31.4, y: 0, unitId: d.id }],
    buffs: { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 },
  } });
  const original = new RbWorld(cfg, host.pool, 1);
  original.enqueue(host.history[0]);
  for (let i = 0; i < 50; i++) {
    host.step();
    original.stepTick();
  }
  const [shield] = original.events;
  assert.equal(shield.event, 'CORE_SHIELD');
  for (const slot of [0, 3]) host.report(slot, shield);
  host.sync(3);
  const sync = logs[3].at(-1);
  const replay = new RbWorld(sync.c, sync.pool, sync.self.id);
  for (const packet of sync.history) replay.enqueue(packet);
  while (replay.tick < sync.tick) replay.stepTick();
  assert.equal(replay.computeHash(), original.computeHash());
  const boss = replay.all.find((u) => u.kind === 'boss' && u.side === 'RED');
  assert.equal(sync.shields[0].until, boss.shieldUntil);
  assert.equal(boss.shieldUntil - replay.tick, shield.tick + 200 - 50);
  assert.equal(hit(replay, boss, 100), 25);
});

test('局内 85/90 分钟阈值，1.5× 时钟只警告一次，切换时锁定全席并停止普通结算', () => {
  assert.deepEqual([c.finale.warningSec, c.finale.startSec], [5100, 5400]);
  const cfg = { ...c, finale: { ...c.finale, warningSec: 16, startSec: 20 } };
  const { host, logs } = room([0, 2, 3], cfg);
  for (const slot of [0, 2, 3]) {
    host.setSpeedVote(slot, true, 0);
    host.act(host.players[slot], { type: M.C2S_DRAW_UNIT, col: 0, row: 1 });
  }
  assert.equal(host.speed, 1.5);
  host.advanceClock(10600);
  assert.equal(host.tick, 159);
  assert.ok(!logs[0].some((m) => m.type === M.S2C_FINALE_WARNING));
  host.advanceClock(10700);
  assert.equal(logs[0].find((m) => m.type === M.S2C_FINALE_WARNING).startTick, 200);
  host.advanceClock(13334);
  assert.equal(host.tick, 200);
  const packet = host.history.at(-1);
  assert.equal(packet.type, M.S2C_FINALE);
  assert.deepEqual(packet.waves.map((v) => v.ownerId), [1, 3, 4, 4]);
  for (const list of Object.values(logs)) {
    assert.equal(list.filter((m) => m.type === M.S2C_FINALE_WARNING).length, 1);
    assert.equal(list.filter((m) => m.type === M.S2C_FINALE).length, 1);
  }
  const w = new RbWorld(cfg, host.pool, 1);
  for (const p of host.history) w.enqueue(structuredClone(p));
  while (w.tick < 199) w.stepTick();
  assert.ok(w.all.some((u) => u.kind === 'boss'));
  const old = new Set(w.all);
  w.all.push({ guard: true, patrol: {}, hp: 1 }, { minion: true, hp: 1 });
  for (const key of ['warnings', 'attacks', 'pollution', 'fields', 'pendingChildren', 'kitFx'])
    (w[key] ??= []).push({ end: 900 });
  w.enqueue({ triggerTick: 202 });
  w.stepTick();
  assert.equal(w.all.length, 4);
  assert.ok(w.all.every((u) => !old.has(u) && !u.kind && !u.guard && !u.waiting));
  for (const key of ['queue', 'warnings', 'attacks', 'pollution', 'fields', 'pendingChildren', 'kitFx'])
    assert.ok(!w[key].some((v) => v.end === 900 || v.triggerTick === 202));
  assert.equal(w.computeHash(), host.finalWorld.computeHash());
  for (const slot of [0, 3]) host.report(slot, { event: 'BOSS_DESTROYED', side: 'RED', tick: 199 });
  assert.equal(host.winner, null);
  while (!host.winner && host.tick < 3300) {
    host.step();
    w.stepTick();
  }
  assert.ok(host.winner);
  assert.equal(host.winner, w.finale.winner);
  assert.equal(host.finalWorld.computeHash(), w.computeHash());
  assert.equal(host.history.length, 2);
  assert.equal(logs[0].at(-1).type, M.S2C_MATCH_END);
  const finalStats = JSON.parse(JSON.stringify(host.finalWorld.stats.snapshot()));
  assert.deepEqual(logs[0].at(-1).finalStats, finalStats);
  assert.deepEqual(logs[3].at(-1).finalStats, finalStats);
  host.sync(0);
  assert.deepEqual(logs[0].at(-1).finalStats, finalStats);
  assert.equal(logs[0].at(-1).winner, host.winner);
});

test('决战 1v2、1v3、2v3 及红方少人时按席位轮转补齐，坐标独立不越界', () => {
  for (const [slots, blue, red] of [
    [[1, 3, 5], [2, 2], [4, 6]],
    [[0, 3, 4, 5], [1, 1, 1], [4, 5, 6]],
    [[0, 2, 3, 4, 5], [1, 3, 1], [4, 5, 6]],
    [[0, 1, 2, 4, 5], [1, 2, 3], [5, 6, 5]],
  ]) {
    const { host } = room(slots);
    for (const i of slots)
      host.players[i].plotUnits = [0, 1, 2].map((col) => ({ id: col + 1, col, row: 1, unitId: host.pool[1][0].id }));
    const { waves } = finalDeployment(host.players, c, () => 0.5);
    for (const [side, owners] of [['BLUE', blue], ['RED', red]]) {
      const team = waves.filter((v) => v.side === side);
      assert.deepEqual(team.map((v) => v.ownerId), owners);
      const points = team.flatMap((v) => v.spawns);
      assert.equal(points.length, owners.length * 3);
      for (const [i, p] of points.entries()) {
        assert.ok(Math.sign(p.x) === (side === 'BLUE' ? -1 : 1) && Math.abs(p.x) <= 47.32 && Math.abs(p.y) <= 6.32);
        for (const q of points.slice(0, i)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 1.36);
      }
    }
  }
});

test('满编 6 席含额外出兵共 534 名，落位无重叠、无等待、无越界', () => {
  const { host } = room([0, 1, 2, 3, 4, 5]);
  const unitId = host.pool[1][0].id;
  for (const p of host.players) {
    p.plotUnits = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, unitId, col: i % 10, row: Math.floor(i / 10) }));
    Object.assign(p, { randomSpawnUnlocked: true, randomSpawnTargetPlotUnitId: 1, randomSpawnCapLevel: 6 });
  }
  const packet = finalDeployment(host.players, c, () => 0.9999);
  const points = packet.waves.flatMap((v) => v.spawns);
  assert.equal(points.length, 534);
  const diameter = Math.max(...units.filter((v) => v.eligible).map((v) => v.bodyRadius)) * 2;
  for (const [i, p] of points.entries()) {
    assert.ok(Math.abs(p.x) + diameter / 2 <= 48 && Math.abs(p.y) + diameter / 2 <= 7);
    for (let j = 0; j < i; j++)
      assert.ok((p.x - points[j].x) ** 2 + (p.y - points[j].y) ** 2 >= diameter ** 2);
  }
  const w = new RbWorld(c, host.pool);
  w.enqueue({ type: M.S2C_FINALE, spawnTick: 1, ...packet });
  w.stepTick();
  assert.equal(w.all.length, 534);
  assert.ok(!w.all.some((v) => v.waiting));
});

test('决战全灭、同帧互灭累计伤害、空阵容和无输出僵局均可结算', () => {
  for (const reason of ['wipe', 'mutual', 'empty', 'timeout']) {
    const cfg = { ...c, finale: { warningSec: 1, startSec: 2, maxDurationSec: 1 } };
    const { host, logs } = room([0, 5], cfg);
    if (reason !== 'empty') for (const slot of [0, 5]) {
      host.players[slot].plotUnits = [{ id: slot + 1, unitId: host.pool[1][0].id, col: 1, row: 1 }];
    }
    while (host.tick < 20) host.step();
    const w = host.finalWorld;
    if (reason === 'wipe') w.all[0].hp = 0;
    if (reason === 'mutual') {
      w.all[0].hp = 10;
      hit(w, w.all[0], 100000);
      hit(w, w.all[1], 100000);
    }
    for (let i = 0; i < 15; i++) host.step();
    assert.equal(host.winner, reason === 'wipe' ? 'RED' : reason === 'mutual' ? 'BLUE' : w.finale.tieSide);
    assert.equal(host.tick, reason === 'empty' ? 20 : reason === 'timeout' ? 30 : 21);
    if (reason === 'wipe' || reason === 'mutual') {
      assert.equal(w.lastFallen.side, reason === 'wipe' ? 'BLUE' : 'RED');
      assert.equal(w.lastFallen.skel, host.pool[1][0].skel);
      assert.equal(w.all.some((u) => u.id === w.lastFallen.id), false);
      const hash = w.computeHash();
      delete w.lastFallen;
      assert.equal(w.computeHash(), hash);
    } else assert.equal(w.lastFallen, undefined);
    assert.equal(logs[5].filter((m) => m.type === M.S2C_MATCH_END).length, 1);
  }
});

test('常规波次仅客户端演算，断点和决战保留玩家、单位有效治疗与输出占比', () => {
  const cfg = { ...c, finale: { ...c.finale, startSec: 2 } };
  const { host, logs } = room([0, 2, 3], cfg);
  const slots = [0, 2];
  const unitId = host.pool[1].find((d) => !d.engine).id;
  for (const slot of [0, 2, 3])
    host.players[slot].plotUnits = [{ id: slot + 1, unitId, col: 1, row: 1 }];
  const client = new RbWorld(cfg, host.pool, 3);
  host.record({ type: M.S2C_WAVE_SPAWN_PACKET, spawnTick: 1, blueWave: {
    side: 'BLUE', ownerId: 1, spawns: [{ x: -30, y: 0, unitId }],
    buffs: { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 },
  } });
  client.enqueue(structuredClone(host.history[0]));
  const credit = { ownerId: 3, side: 'BLUE', unitId };
  function act(w, missing) {
    const patient = w.all.find((u) => u.ownerId === 1 && u.unitId === unitId);
    patient.hp -= missing;
    assert.equal(restore(patient, 100, w.tick, true, credit), missing);
    assert.equal(restore(patient, 100, w.tick, true, credit), 0);
    w.stats.damage(credit, 30, 'ARTS');
    w.stats.element(credit, 'burn', 10);
    w.stats.damage({ ...credit, ownerId: 1 }, 60, 'TRUE');
  }
  function check(w, total, wave) {
    const stats = w.stats;
    const summary = stats.healingSummary(w.tick, slots);
    assert.equal(summary.total, total);
    assert.deepEqual(summary.players.map((r) => [r.slot, r.healing]), [[2, total], [0, 0]]);
    assert.deepEqual(summary.units.map((r) => [r.slot, r.unitId, r.healing]), [[2, unitId, total]]);
    assert.equal(stats.healingSummary(w.tick, slots, true).total, wave);
    assert.equal(stats.healingSummary(w.tick, [3]).total, 0);
    assert.deepEqual(slots.map((slot) => stats.outputPercent(slot + 1, slots)), [60, 40]);
  }
  host.step();
  client.stepTick();
  act(client, 51);
  const resumed = recoverWorld(cfg, host.pool, 3, structuredClone(captureWorld(client)));
  check(resumed, 51, 51);
  for (const w of [client, resumed]) act(w, 17);
  while (host.tick < host.finalTick - 1) {
    host.step();
    client.stepTick();
    resumed.stepTick();
    assert.equal(client.computeHash(), resumed.computeHash());
    assert.deepEqual(client.stats, resumed.stats);
  }
  check(resumed, 68, 68);
  assert.equal(host.finalWorld, null);
  assert.ok(!Object.values(host).some((v) => v instanceof RbWorld));
  host.sync(0);
  assert.ok(!logs[0].some((m) => 'healing' in m));
  const cutover = recoverWorld(cfg, host.pool, 3, structuredClone(captureWorld(resumed, true)));
  host.step();
  for (const w of [client, cutover]) {
    w.enqueue(structuredClone(host.history.at(-1)));
    w.stepTick();
    assert.equal(w.computeHash(), host.finalWorld.computeHash());
    check(w, 68, 0);
    act(w, 23);
    check(w, 91, 23);
  }
  act(host.finalWorld, 23);
  check(host.finalWorld, 23, 23);
  assert.deepEqual(host.finalWorld.stats.waveOwners, client.stats.waveOwners);
  assert.deepEqual(cutover.stats, client.stats);
});
