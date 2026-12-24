import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { damage, deaths, dist2 } from '../server/sim_rb/traits.js';
import { attack, resolveAttacks } from '../server/sim_rb/attacks.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { combatPose, normalMotion } from '../public/rb/skillPose.js';

const { c: base, units } = library.get();
const c = standardConfig(base, 2, 77, units);
function arena(id, origin = 0) {
  const w = new RbWorld(c, { units }, 1);
  function add(unitId, side, x) {
    const slot = side === 'BLUE' ? 0 : c.rules.slotSpan;
    w.spawn({ side, slot, ownerId: slot + 1,
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId, x, y: 0, cardId: w.all.length, task: 'main', lane: 'mid' }] });
    return w.all.at(-1);
  }
  const u = add(id, 'BLUE', origin);
  const dummy = x => Object.assign(add('enemy_1002_nsabr', 'RED', x), {
    hp: 1e6, maxHp: 1e6, cd: 5000, speed: 0, def: 0, res: 0,
  });
  function step(n = 1) {
    for (let i = 0; i < n; i++) w.stepTick();
  }
  return { w, u, dummy, step };
}

test('聆风猎手只反击第一次有来源的实伤，背后来源优先于正面的高嘲讽敌军', () => {
  const { w, u, dummy, step } = arena('enemy_2135_shkrbt', -22);
  step(250);
  assert.ok(!u.huntSpent);
  const v = dummy(u.x - 5), decoy = dummy(u.x + 2);
  decoy.taunt = 1;
  const launched = [];
  w.onLaunch = (a, b, kind, shot) => {
    if (a === u && shot.scale > 1) launched.push([b.id, kind, shot.scale]);
  };
  damage(v, u, c, 0.1, 'TRUE', false, null);
  // The combat engine rounds landed hits to at least one HP. Exercise a real
  // absorbed attack instead of passing a zero scale through that floor.
  u.hitShield = 1;
  const before = u.hp;
  damage(decoy, u, c, 1, 'PHYSICAL');
  assert.equal(u.hp, before);
  assert.equal(u.hitShield, 0);
  assert.ok(!u.huntSpent);
  damage(v, u, c, 0.1, 'TRUE');
  damage(decoy, u, c, 0.1, 'TRUE');
  assert.equal(u.huntTarget, v.id);
  step();
  assert.equal(combatPose(u, w.tick).clip, 'Skill_Begin');
  step(3);
  assert.equal(combatPose(u, w.tick).clip, 'Skill_End');
  assert.ok(dist2(u, v) >= (u.radius + v.radius) ** 2 && dist2(u, v) <= 1.2 ** 2);
  assert.equal(u.facing, -1);
  step(5 + u.windupTicks + 1);
  assert.deepEqual(launched, [[v.id, 'arrow', 1.8]]);
  assert.equal(v.maxHp - v.hp, Math.round(u.atk * 1.8));
  assert.equal(decoy.hp, decoy.maxHp);
  step(301);
  damage(v, u, c, 0.1, 'TRUE');
  assert.equal(u.huntTarget, null);
  step(20);
  assert.equal(launched.length, 1);
});

test('聆风猎手不追踪远处炮火，蓄力期间来源消失也能继续行军', () => {
  const { u, dummy, step } = arena('enemy_2135_shkrbt');
  const v = dummy(8.01);
  damage(v, u, c, 0.1, 'TRUE');
  assert.ok(!u.huntSpent);
  v.x = 5;
  damage(v, u, c, 0.1, 'TRUE');
  step();
  v.hp = 0;
  step(10);
  assert.equal(u.huntTarget, null);
  assert.equal(u.enginePose, null);
  assert.ok(u.x > 0 && u.x < 1);
});

test('萨卡兹魔剑士空走 25 秒不罚站，受伤才加速，恢复后仍保持', () => {
  const { u, dummy, step } = arena('enemy_1075_dmgswd', -22);
  const speed = u.speed;
  step(250);
  assert.ok(u.x > -4 && !u.awake);
  assert.equal(u.speed, speed);
  const v = dummy(u.x + 3);
  damage(v, u, c, 1, 'TRUE');
  step();
  assert.equal(u.speed, speed * 2);
  u.hp = u.maxHp;
  step(35);
  assert.equal(u.speed, speed * 2);
  assert.ok(v.hp < v.maxHp);
});

test('荷谟伊勇士受伤后每秒一轮五格箭雨，持续期间不续，结束满 6 秒方可再触发', () => {
  const { w, u, dummy, step } = arena('enemy_1157_hymwr');
  u.cd = 5000;
  u.speed = 0;
  const inner = dummy(5), outer = dummy(-5.01);
  const trigger = () => damage(inner, u, c, 0.1, 'TRUE');
  step(31);
  trigger();
  const start = w.tick;
  assert.equal(u.rainEnd, start + 70);
  for (let t = 1; t < 130; t++) {
    step();
    trigger();
    assert.equal(u.rainEnd, start + 70);
    assert.equal(inner.maxHp - inner.hp, Math.min(7, Math.floor(t / 10)) * Math.round(u.atk / 4));
    assert.equal(outer.hp, outer.maxHp);
    assert.equal(inner.armorPenalty, 0.2);
    assert.ok(!outer.armorPenalty);
  }
  step();
  trigger();
  assert.equal(u.rainEnd, start + 200);
  step(10);
  assert.equal(inner.maxHp - inner.hp, 8 * Math.round(u.atk / 4));
});

test('巨像按慢抬手骨骼的落锤帧结算，迷路的巨像只按较短攻击间隔等比压缩', () => {
  for (const id of ['enemy_1092_mdgint', 'enemy_1092_mdgint_2', 'enemy_10078_mprein_2', 'enemy_2003_rockman']) {
    const { w, u, dummy, step } = arena(id);
    const v = dummy(1.15);
    const hit = u.family === '2003' ? 24 : 28;
    const launches = [];
    w.onLaunch = a => { if (a === u) launches.push(w.tick); };
    step(hit);
    assert.equal(u.shot, 1, id);
    assert.equal(v.hp, v.maxHp, id);
    assert.equal(normalMotion(u, w.tick, u.moving)?.seconds, Math.min(5.167, u.bat), id);
    step();
    assert.deepEqual(launches, [1 + hit], id);
    assert.equal(v.maxHp - v.hp, u.atk, id);
    assert.equal(u.cd, u.interval - hit, id);
  }
});

test('巨像抬手时目标阵亡可重新起手，不丢整轮攻击', () => {
  const { u, dummy, step } = arena('enemy_1092_mdgint_2');
  const v = dummy(1.15);
  step(6);
  v.hp = 0;
  step(2);
  const next = dummy(u.x + 1.15);
  step(1 + u.windupTicks);
  assert.equal(next.maxHp - next.hp, u.atk);
});

test('圣聆初雪首次致命伤回满，自冻 2 秒，正面射界冻 4 秒，尊重抗性、隐匿与免疫', () => {
  const { w, u, dummy, step } = arena('rb_op_sbell2', -22);
  step(250);
  assert.ok(!u.blessing);
  const x = u.x;
  const v = dummy(x + 2), far = dummy(x + u.range + .1), rear = dummy(x - 3);
  const flank = Object.assign(dummy(x + 1), { y: u.y + 2.26 });
  const resistant = Object.assign(dummy(x + 3), { controlResist: .5 });
  const immune = Object.assign(dummy(x + 4), { immunities: { frozen: true } });
  const hidden = Object.assign(dummy(x + 5), { visible: false });
  const patriot = Object.assign(dummy(x + 6), { golem: true });
  damage(v, u, c, 1000, 'TRUE');
  assert.equal(v.cold, 20);
  assert.equal(u.hp, u.maxHp);
  assert.equal(u.blessing, 'pending');
  deaths(w.all, w);
  assert.equal(u.blessing, 'spent');
  assert.deepEqual([u.frozen, u.stun, v.frozen, v.stun, resistant.frozen], [20, 20, 40, 40, 20]);
  for (const target of [far, rear, flank, immune, hidden, patriot]) assert.ok(!target.frozen);
  w.all = w.all.filter(a => a.kind || a === u || a === v);
  u.cd = 5000;
  u.speed = 0;
  step(19);
  assert.equal(u.frozen, 1);
  step();
  assert.equal(u.frozen, 0);
  assert.equal(v.frozen, 20);
  step(20);
  assert.equal(v.frozen, 0);
  damage(v, u, c, 1000, 'TRUE');
  deaths(w.all, w);
  assert.equal(u.dead, true);
  assert.ok(!v.frozen);
});

test('圣聆初雪直扣血触发祝福，同帧第二次致命伤不重复回血，建筑和过期弹道不沾寒冷', () => {
  const { w, u, dummy } = arena('rb_op_sbell2');
  const v = dummy(2);
  u.hp = 0;
  deaths(w.all, w);
  assert.equal(u.hp, u.maxHp);
  assert.equal(v.frozen, 40);
  const b = arena('rb_op_sbell2');
  const tower = Object.assign(b.dummy(3), { kind: 'statue' });
  const stale = Object.assign(b.dummy(5), { hp: 0, dead: true });
  damage(tower, b.u, c, 1000, 'TRUE');
  assert.equal(b.u.hp, b.u.maxHp);
  damage(stale, b.u, c, 1000, 'TRUE');
  deaths(b.w.all, b.w);
  assert.equal(b.u.dead, true);
  assert.ok(!tower.cold && !tower.frozen && !stale.cold && !stale.frozen);
});

test('维什戴尔普攻对 0.9 格地面真群攻，原地余震独立选敌，目标与射手消失不吞弹', () => {
  const { w, u, dummy } = arena('rb_op_wisdel');
  // Keep all targets within 1.5 of the shooter to isolate the splash from range falloff.
  const centre = dummy(.5);
  const fringe = dummy(1.4);
  const out = dummy(1.41);
  const air = Object.assign(dummy(.5), { air: true });
  const ally = Object.assign(dummy(.5), { side: 'BLUE' });
  const group = Array.from({ length: 8 }, (_, i) => Object.assign(dummy(.5), { y: i / 10 }));
  function advance(n) {
    for (let i = 0; i < n; i++) {
      w.tick++;
      resolveAttacks(w);
    }
  }
  attack(w, u, centre, 1, false);
  const flight = w.attacks[0].flight;
  assert.ok(flight > 0);
  w.all = w.all.filter(v => v !== centre && v !== u);
  advance(flight);
  for (const v of [fringe, ...group]) assert.equal(v.maxHp - v.hp, u.atk);
  for (const v of [out, air, ally]) assert.equal(v.hp, v.maxHp);
  fringe.x = 2;
  out.x = 1;
  advance(2);
  assert.equal(out.hp, out.maxHp);
  advance(1);
  for (const v of group) assert.equal(v.maxHp - v.hp, u.atk + Math.round(u.atk / 2));
  assert.equal(fringe.maxHp - fringe.hp, u.atk);
  assert.equal(out.maxHp - out.hp, Math.round(u.atk / 2));
  for (const v of [air, ally]) assert.equal(v.hp, v.maxHp);
  assert.equal(w.attacks.length, 0);
});

test('切换观战视角后，猎手待闪现、巨像抬手、初雪冰箱及维什戴尔余震均能从快照继续', () => {
  for (const id of ['enemy_2135_shkrbt', 'enemy_1092_mdgint', 'rb_op_sbell2', 'rb_op_wisdel']) {
    const { w, u, dummy, step } = arena(id);
    const v = dummy(u.heavySwing ? 1.15 : 3);
    if (u.hunt) damage(v, u, c, .1, 'TRUE');
    if (u.casting?.type === 'snow') damage(v, u, c, 1000, 'TRUE');
    step();
    if (u.casting?.type === 'dawn') {
      for (let i = 0; i < 12 && !w.attacks.some(a => a.aftershock); i++) step();
      assert.ok(w.attacks.some(a => a.aftershock));
    }
    if (u.hunt) assert.equal(u.enginePose.clip, 'Skill_Begin');
    if (u.heavySwing) assert.ok(w.attacks.some(a => a.source === u.id && a.release > w.tick));
    if (u.casting?.type === 'snow') assert.equal(u.blessing, 'spent');
    const saved = structuredClone(captureWorld(w));
    assert.ok(saved?.state);
    const copy = recoverWorld(c, { units }, 4, saved);
    for (let i = 0; i < 85; i++) {
      step();
      copy.stepTick();
      assert.equal(w.computeHash(), copy.computeHash(), id + ' at tick ' + w.tick);
    }
  }
});
