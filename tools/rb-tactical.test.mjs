import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { RbRoom } from '../server/match_rb/RbRoom.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { canBuildFacility } from '../shared/rb_rules.js';
import { heldSkills, updateSkills, tactics } from '../shared/rb_tactical.js';
import { damage } from '../server/sim_rb/traits.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json'), pool = require('../data/rb_units_all.json');
const cmd = (skill) => ({ type: M.C2S_CAST_TACTICAL_SKILL, skill, x: 0, y: 0 });
const own = (key, col = 1) => ({ unitId: 'rb_op_' + key, col, row: 0 });
const packet = (skill, triggerTick = 1) => ({ ...cmd(skill), type: M.S2C_TACTICAL_SKILL_SCHEDULED,
  triggerTick, ownerId: 1, side: 'BLUE' });
function advance(w, n) {
  for (let i = 0; i < n; i++) w.stepTick();
}
function actor(w, unitId, x, side = 'BLUE') {
  w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId, x, y: 0 }],
    buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 } });
  const u = w.all.at(-1);
  u.speed = 0;
  u.cd = 9999;
  return u;
}
test('双方技能与核弹禁放敌方出生区，拦截时不消耗充能', () => {
  const r = new RbRoom(c, pool, 5);
  r.tick = 1600;
  for (const side of ['BLUE', 'RED']) {
    const p = r.players.find((v) => v.side === side);
    const dir = side === 'BLUE' ? 1 : -1;
    p.ghostAcademy = { col: -2, row: 0 };
    p.nukes = { sources: [p.id], spent: [] };
    p.funds = 3000;
    p.plotUnits = Object.keys(tactics).map((k, i) => own(k, i));
    updateSkills(p, 0, true);
    const before = structuredClone(p.skills);
    for (const skill of Object.keys(tactics))
      assert.throws(() => r.act(p, { ...cmd(skill), x: dir * 35 }));
    assert.deepEqual(p.skills, before);
    const launch = (x) => r.act(p, { type: M.C2S_LAUNCH_NUKE, x, y: 0 });
    assert.throws(() => launch(33 * dir));
    assert.deepEqual(p.nukes.sources, [p.id]);
    assert.equal(launch(-33 * dir).type, M.S2C_NUKE_SCHEDULED);
  }
});

test('F2 · 第三座观战席在客户端与服务端均被拦截，拆除回收名额', () => {
  const r = new RbRoom(c, pool, 5), p = r.players[0];
  const build = (row) => r.act(p, { type: M.C2S_BUILD_BENCH, col: -1, row });
  p.funds = 4000;
  build(0);
  build(1);
  assert.equal(canBuildFacility(c, p, 'bench', -1, 2), false);
  assert.throws(() => build(2), /上限/);
  assert.equal(p.funds, 3200);
  r.act(p, { type: M.C2S_DEMOLISH_BENCH, col: -1, row: 0 });
  build(2);
});
test('F2 · 层数、上波快照、独立充能与半冷却', () => {
  for (const [key, base] of [['yu', 1200], ['nearl2', 1200], ['shu', 750]]) for (const col of [-1, 0]) {
    const r = new RbRoom(c, pool, 3), p = r.players[0], cycle = col < 0 ? base * 2 : base;
    assert.deepEqual(heldSkills(p), []);
    assert.throws(() => r.act(p, cmd(key)));
    p.plotUnits.push(own(key, col));
    updateSkills(p, 0, true);
    assert.equal(p.skills[key].next, cycle);
    for (const x of [NaN, Infinity, -1000, '1']) assert.throws(() => r.act(p, { ...cmd(key), x }));
    r.tick = cycle;
    p.plotUnits[0].col = col === 0 ? -1 : 0;
    const a = r.act(p, cmd(key));
    assert.equal(a.triggerTick, cycle + c.network.tacticalLeadTicks);
    assert.equal(p.skills[key].charges, 1);
    assert.equal(p.skills[key].next, cycle * 2);
    assert.equal(p.skills[key].until, cycle * 1.5);
    updateSkills(p, ++r.tick, true);
    r.tick = cycle * 1.5 - 1;
    assert.throws(() => r.act(p, cmd(key)));
    r.tick++;
    r.act(p, cmd(key));
    assert.equal(p.skills[key].charges, 0);
    assert.equal(p.skills[key].next, cycle * 2);
    assert.throws(() => r.act(p, cmd(key)));
    updateSkills(p, cycle * 2);
    assert.equal(p.skills[key].next, cycle * 2 + (col === 0 ? base * 2 : base));
  }
});
test('F2 · 公共冷却封锁所有棋子，核弹不受影响', () => {
  const r = new RbRoom(c, pool, 5), p = r.players[0];
  p.plotUnits.push(own('shu'), own('yu', -1));
  updateSkills(p, 0, true);
  r.tick = 3000;
  r.act(p, cmd('shu'));
  assert.equal(p.sharedUntil, 3600);
  p.funds = 99999;
  p.ghostAcademy = {};
  assert.equal(r.act(p, { type: M.C2S_LAUNCH_NUKE, x: 0, y: 0 }).type, M.S2C_NUKE_SCHEDULED);
  r.tick = 3599;
  for (const k of ['shu', 'yu']) assert.throws(() => r.act(p, cmd(k)));
  r.tick++;
  r.act(p, cmd('yu'));
  assert.equal(p.skills.yu.until, 4800);
  assert.equal(p.sharedUntil, 4200);
});
test('F2 · 20 步预警、耀阳、5 步后落地，刷新护盾并仅在扩大后的圈内伤晕', () => {
  for (const redeploy of [true, false]) {
    const w = new RbWorld(c, pool, 1);
    w.all = [];
    const live = redeploy && actor(w, 'rb_op_nearl2', -8);
    assert.equal(tactics.nearl2.radius, 3.4 * 2 / 3 * 1.25);
    const v = actor(w, 'enemy_1002_nsabr', 2.83, 'RED');
    const outside = actor(w, 'enemy_1002_nsabr', -2.84, 'RED');
    v.hp = v.maxHp = 50000;
    w.enqueue(packet('nearl2'));
    advance(w, 20);
    assert.ok(!w.all.some((u) => u.sword));
    w.stepTick();
    assert.equal(w.all.find((u) => u.sword).taunt, 1);
    advance(w, 4);
    assert.equal(v.hp, v.maxHp);
    w.stepTick();
    const hero = w.all.filter((u) => u.unitId === 'rb_op_nearl2');
    assert.equal(hero.length, 1);
    assert.equal(hero[0].maxHp, 10000);
    assert.equal(w.all.find((u) => u.sword).maxHp, 6000);
    assert.equal(outside.hp, outside.maxHp);
    assert.ok(!outside.stun);
    assert.equal(hero[0].hitShield, 4);
    assert.ok(v.hp < 45000 && v.stun > 0, JSON.stringify([v.hp,v.stun,v.x,hero[0].x,hero[0].operation]));
    if (live) assert.equal(hero[0], live);
    else {
      w.all = hero;
      advance(w, 270);
      assert.equal(w.all.length, 0);
    }
  }
});
test('F2 · 余定点 75 步，跨墙五段灼燃并归属；黍 40 步召唤加强炎佑', () => {
  const w = new RbWorld(c, pool, 1);
  w.all = [];
  assert.equal(w.defs.rb_op_yu.hp, 13000);
  const a = actor(w, 'enemy_1002_nsabr', -2);
  const v = actor(w, 'enemy_1002_nsabr', 2, 'RED');
  v.hp = v.maxHp = 100000;
  w.enqueue(packet('yu'));
  advance(w, 20);
  assert.equal(w.firewalls?.length ?? 0, 0);
  w.stepTick();
  assert.equal(w.firewalls[0].follow, null);
  assert.equal(w.firewalls[0].half, tactics.yu.radius);
  assert.equal(tactics.yu.radius * 2, 8.125);
  for (let i = 1; i <= 5; i++) {
    damage(a, v, c, 1, 'ARTS');
    if (i < 5) assert.equal(v.gauges.burn, i * 100);
  }
  assert.equal(w.stats.match.get('rb_op_yu').types.ELEMENT, 1200);
  advance(w, 74);
  assert.equal(w.firewalls[0].x, 0);
  w.stepTick();
  assert.equal(w.firewalls.length, 0);
  w.enqueue(packet('shu', w.tick + 1));
  advance(w, 40);
  assert.equal(w.all.length, 2);
  w.stepTick();
  const u = w.all.at(-1);
  assert.equal(u.casting.type, 'acloon');
  assert.equal(u.tier, 6);
  assert.equal(u.ownerId, 1);
  advance(w, 30);
  assert.ok(w.stats.match.has(u.unitId));
});
test('F2 · 48000 步断点恢复在途预警和待触发广播，哈希逐步相同', () => {
  const r = new WaveSyncHost({ ...c, legacyCasual: true }, pool, 7);
  r.pool = { 1: pool };
  let log;
  r.seats[0] = { ws: { readyState: 1, send(data) { log = JSON.parse(data); } } };
  const w = new RbWorld(c, r.pool, 1);
  w.all = [];
  for (const [slot, key] of Object.keys(tactics).filter(key => !tactics[key].building).entries()) {
    const p = r.players[slot];
    p.plotUnits.push(own(key, -1));
    r.tick = 47976 + slot * 16 - c.network.tacticalLeadTicks;
    advance(w, r.tick - w.tick);
    r.record(r.act(p, cmd(key)));
    assert.equal(log.type, M.S2C_TACTICAL_SKILL_SCHEDULED);
    w.enqueue(log);
  }
  r.tick = 48000;
  advance(w, r.tick - w.tick);
  const copy = recoverWorld(c, r.pool, 1, structuredClone(captureWorld(w)));
  r.sync(0, { id: r.matchId, slot: 0, tick: w.tick });
  assert.deepEqual(log.history.map((m) => m.skill), ['shu']);
  for (const m of log.history) copy.enqueue(m);
  r.sync(0);
  const full = new RbWorld(log.c, log.pool, 1);
  full.all = [];
  for (const m of log.history) full.enqueue(m);
  advance(full, log.tick);
  assert.equal(full.computeHash(), w.computeHash());
  for (let i = 0; i < 125; i++) {
    w.stepTick();
    copy.stepTick();
    full.stepTick();
    assert.equal(copy.computeHash(), w.computeHash());
    assert.equal(full.computeHash(), w.computeHash());
  }
});

test('F2 · 加强炎佑行军 25 秒不暖机，普攻和喷火均为 4.5 格，4 秒初动与冷却', () => {
  const w = new RbWorld(c, pool, 1);
  w.all = [];
  w.enqueue(packet('shu'));
  advance(w, 41);
  const u = w.all[0];
  u.speed = 0;
  assert.deepEqual([u.range, u.atk, u.maxHp, u.casting.lockRange], [4.5, 1575, 11100, 4.5]);
  advance(w, 250);
  assert.equal(u.contactTick, null);
  const v = actor(w, 'enemy_1002_nsabr', u.x + 4.45, 'RED');
  v.hp = v.maxHp = 50000;
  advance(w, 40);
  assert.ok(v.hp < v.maxHp && !u.flameLock);
  w.stepTick();
  assert.equal(u.flameLock, v.id);
  assert.ok(v.hp < v.maxHp);
  w.all = [u];
  w.stepTick();
  assert.equal(u.castReady - w.tick, 40);
  const fresh = actor(w, 'enemy_1002_nsabr', u.x + 4.45, 'RED');
  fresh.hp = fresh.maxHp = 50000;
  advance(w, 40);
  assert.equal(u.flameLock, fresh.id);
  u.speed = 2.2;
  const x = u.x;
  advance(w, 10);
  assert.equal(u.x, x);
  assert.equal(u.moving, false);
});

test('临光主动技必须能在决战前落地，否则不扣充能，其他技能仍可施放', () => {
  const r = new RbRoom(c, pool, 5), p = r.players[0];
  p.plotUnits.push(own('nearl2'), own('yu'));
  const final = c.finale.startSec * c.sim.tickRateHz;
  const cutoff = final - c.network.tacticalLeadTicks - tactics.nearl2.warning - pool.find((d) => d.id === 'rb_op_nearl2').casting.windup;
  updateSkills(p, cutoff - 1);
  const before = structuredClone(p.skills);
  for (const tick of [cutoff, final, final + 1]) {
    r.tick = tick;
    assert.throws(() => r.act(p, cmd('nearl2')), /战术技能不可用/);
    assert.deepEqual(p.skills, before);
  }
  assert.equal(r.act(p, cmd('yu')).skill, 'yu');
});

test('F2 · 决战切换保留预警与预发，完整重连也执行决战中追加指令', () => {
  const r = new WaveSyncHost({ ...c, legacyCasual: true }, pool, 17);
  r.pool = { 1: pool };
  r.players = r.players.map((p, i) => i === 0 || i === 3 ? p : null);
  for (const p of r.players.filter(Boolean))
    p.plotUnits.push({ id: 1, unitId: 'rb_op_yu', col: 1, row: 1 });
  r.tick = r.finalTick;
  r.record(packet('nearl2', r.tick - 10));
  r.record(packet('nearl2', r.tick + 1));
  r.record(packet('shu', r.tick - 10));
  r.record(packet('yu', r.tick + 3));
  r.startFinale();
  const host = r.finalWorld;
  host.stepTick();
  r.record(packet('nearl2', r.tick + 19));
  const full = new RbWorld(r.c, r.pool);
  full.tick = r.tick - 1;
  for (const m of r.history) full.enqueue(structuredClone(m));
  full.stepTick();
  for (let i = 0; i < 45; i++) {
    host.stepTick();
    full.stepTick();
    assert.equal(full.computeHash(), host.computeHash());
  }
  assert.ok(!host.all.some((u) => u.sword || u.unitId === 'rb_op_nearl2'));
  assert.ok(host.all.some((u) => u.casting?.lockRange === 4.5));
  assert.ok(host.firewalls.some((w) => w.follow === null));
});
