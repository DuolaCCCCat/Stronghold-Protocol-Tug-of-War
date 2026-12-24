import assert from 'node:assert/strict';
import test from 'node:test';
import { attackKind } from '../public/rb/attackFx.js';
import { library } from '../server/match_rb/library.js';
import { standardCard } from '../server/match_rb/standardBalance.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';

const { c: base, units } = library.get();
const config = standardConfig(base, 2, 77, units);
const armor = 'enemy_10027_vtsk', mage = 'enemy_1241_ltmage_2', soldier = 'enemy_1002_nsabr';
const defs = units.filter((d) => [armor, mage, soldier].includes(d.id)).map(standardCard);
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };

function arena(unitId, side = 'BLUE', start = 0) {
  const w = new RbWorld(config, { defs });
  const sign = side === 'BLUE' ? 1 : -1;
  function spawn(id, team, x, y) {
    const slot = team === 'BLUE' ? 0 : config.rules.slotSpan;
    w.spawn({ side: team, slot, ownerId: slot + 1, buffs, spawns: [{
      unitId: id, x, y, task: 'main', lane: 'mid', slot, cardId: w.all.length + 1,
    }] });
    return w.all.at(-1);
  }
  const u = spawn(unitId, side, start * sign, 0);
  function target(distance, y = 0, hp = 100000) {
    const v = spawn(soldier, side === 'BLUE' ? 'RED' : 'BLUE', u.x + distance * sign, y);
    return Object.assign(v, { hp, maxHp: hp, speed: 0, atk: 0 });
  }
  const missiles = [], aims = [], shots = [];
  w.onLaunch = (source, v, event, action) => {
    if (source !== u || event !== 'barrage') return;
    assert.equal(attackKind(u, event, action, v), 'missile');
    assert.equal(action.type, 'PHYSICAL');
    missiles.push([w.tick, v.id]);
  };
  w.onNativeFx = (event, p) => {
    if (event === 'telegraph' && p.kind === 'barrage' && p.id === u.id) aims.push([w.tick, p.x, p.y]);
  };
  function advance(to, observe) {
    for (let i = w.tick; i < to; i++) {
      w.stepTick();
      if (u.shot === w.tick) shots.push(w.tick);
      observe?.(w.tick);
    }
  }
  return { u, target, missiles, aims, shots, advance };
}

test('标准 2v2 · 甲胄随炮击动作逐发发射且扣血，两轮相隔 16 秒，红蓝双方一致', () => {
  const first = [16, 27, 38, 43, 54];
  for (const side of ['BLUE', 'RED']) {
    const { u, target, missiles, aims, advance } = arena(armor, side);
    const v = target(4);
    advance(66, (tick) => {
      assert.equal(u.moving, false);
      assert.equal(u.enginePose?.clip, tick < 6 ? undefined : 'Skill_1');
      assert.equal(v.maxHp - v.hp, 648 * first.filter((t) => t <= tick).length);
    });
    assert.equal(v.maxHp - v.hp, 3240);
    assert.deepEqual(missiles, first.map((t) => [t, v.id]));
    advance(67);
    assert.ok(u.moving);
    advance(226);
    assert.deepEqual(aims, [[6, v.x, v.y], [166, v.x, v.y]]);
    assert.deepEqual(missiles, [...first, ...first.map((t) => t + 160)].map((t) => [t, v.id]));
  }
});

test('标准 2v2 · 甲胄行军不预射，先打锁定区再转火，清场提前收炮，脱战不重置冷却', () => {
  const { u, target, missiles, aims, advance } = arena(armor, 'BLUE', -26);
  advance(250);
  assert.ok(u.x > -26 && u.moving);
  assert.equal(u.contactTick, null);
  assert.deepEqual(missiles, []);
  const first = target(4, 0, 600), nearby = target(4, 1, 400), other = target(2, 0, 500);
  advance(293);
  assert.equal(u.contactTick, 251);
  assert.deepEqual(aims, [[256, first.x, first.y], [288, other.x, other.y]]);
  assert.deepEqual(missiles, [[266, first.id], [277, nearby.id], [288, other.id]]);
  assert.ok([first, nearby, other].every((v) => v.hp <= 0));
  assert.ok(u.moving && !u.enginePose);
  advance(355, () => assert.ok(!u.enginePose));
  const next = target(2);
  advance(357);
  assert.equal(u.shot, 356);
  assert.equal(u.enginePose.clip, 'Skill_2');
  assert.ok(u.enginePose.until - u.enginePose.start < 10);
  advance(370);
  const triple = next.maxHp - next.hp;
  advance(415);
  const single = next.maxHp - next.hp - triple;
  assert.ok(single > 0 && triple > 2 * single);
  assert.equal(missiles.length, 3);
  advance(426);
  assert.equal(u.contactTick, 251);
  assert.deepEqual(aims.at(-1), [416, next.x, next.y]);
  assert.deepEqual(missiles[3], [426, next.id]);
});

test('标准 2v2 · 甲胄不向无敌目标空放或积攒炮击，自身阵亡取消余弹', () => {
  const { u, target, missiles, aims, advance } = arena(armor);
  u.speed = 0;
  const v = target(4);
  v.invulnerable = true;
  advance(375, () => assert.ok(!u.enginePose));
  assert.deepEqual(aims, []);
  assert.deepEqual(missiles, []);
  v.invulnerable = false;
  advance(386);
  assert.deepEqual(aims, [[376, v.x, v.y]]);
  assert.deepEqual(missiles, [[386, v.id]]);
  const hp = v.hp;
  assert.ok(hp < v.maxHp);
  u.hp = 0;
  advance(550);
  assert.equal(missiles.length, 1);
  assert.equal(v.hp, hp);
});

test('标准 2v2 · 历战高塔术师每隔 5.8 秒实际出手，公共卡库保持 7 秒', () => {
  const { u, target, shots, advance } = arena(mage);
  assert.equal(units.find((d) => d.id === mage).bat, 7);
  assert.equal(u.bat, 5.8);
  assert.equal(u.interval, 58);
  const v = target(2);
  const hits = [];
  let hp = v.hp;
  advance(250, (tick) => {
    if (v.hp < hp) hits.push(tick);
    hp = v.hp;
  });
  assert.deepEqual(shots, [1, 59, 117, 175, 233]);
  const delay = hits[0] - shots[0];
  assert.deepEqual(hits, shots.map((tick) => tick + delay));
});
