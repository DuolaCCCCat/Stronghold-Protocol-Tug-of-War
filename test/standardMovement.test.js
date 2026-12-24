import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { standardCard } from '../server/match_rb/standardBalance.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { skillHint } from '../shared/rb_recruits.js';

const { c: base, units } = library.get();
const config = standardConfig(base, 2, 77, units);
const warrior = 'enemy_2046_smwar', yato = 'rb_op_yato2', cadejo = 'enemy_2145_cadejo';
const armor = 'enemy_10027_vtsk', soldier = 'enemy_1002_nsabr';
const defs = units.filter(d => [warrior, yato, cadejo, armor, soldier, 'rb_op_huang'].includes(d.id)).map(standardCard);
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
const dummy = { speed: 0, atk: 0, hp: 100000, maxHp: 100000, def: 0 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) - (a.radius + b.radius);

function arena(sign) {
  const w = new RbWorld(structuredClone(config), { defs });
  function add(unitId, x, props = {}, opponent = false) {
    const side = (opponent ? -sign : sign) > 0 ? 'BLUE' : 'RED';
    const slot = side === 'BLUE' ? 0 : config.rules.slotSpan;
    w.spawn({ side, slot, ownerId: slot + 1, buffs, spawns: [{
      unitId, x: sign * x, y: 0, slot, cardId: w.all.length, task: 'main', lane: 'mid', deployed: w.tick,
    }] });
    return Object.assign(w.all.at(-1), props);
  }
  const foe = (id, x, props) => add(id, x, props, true);
  const step = (n = 1) => { for (let i = 0; i < n; i++) w.stepTick(); };
  return { w, add, foe, step };
}

test('标准 2v2 · 木裂迎面遇到木裂或冷却中的夜刀，最后一步不交叠，双方正常普攻', () => {
  for (const sign of [1, -1]) for (const [id, distance] of [[warrior, 1.42], [yato, 1.3]]) {
    const { add, foe, step } = arena(sign);
    const a = add(warrior, -distance / 2);
    const b = foe(id, distance / 2, id === yato ? { castReady: 100 } : {});
    // Each full stride fits the original gap, but both together do not.
    assert.ok(gap(a, b) > Math.max(a.speed, b.speed) / 10 && gap(a, b) < (a.speed + b.speed) / 10);
    step();
    assert.ok(Math.abs(gap(a, b)) < 1e-9);
    for (const u of [a, b]) {
      const stride = Math.hypot(u.x - u.prevX, u.y - u.prevY);
      assert.ok(stride > 0 && stride <= u.speed / 10);
      assert.equal(u.shot, undefined);
    }
    if (id === warrior) assert.equal(a.x, -b.x);
    step();
    assert.deepEqual([a.targetId, b.targetId, a.shot, b.shot], [b.id, a.id, 2, 2]);
    step(5);
    assert.ok(a.hp < a.maxHp && b.hp < b.maxHp);
    assert.ok(gap(a, b) >= -1e-9);
  }
});

test('标准 2v2 · 射程 1.1 格的干员面对大体型只在相切后普攻，追击静止敌人不留空隙', () => {
  for (const sign of [1, -1]) for (const id of [yato, 'rb_op_huang']) {
    const { add, foe, step } = arena(sign);
    const u = add(id, 0, { castReady: 200 });
    const v = foe(armor, 1.18, dummy);
    assert.equal(u.range, 1.1);
    assert.ok(u.radius + v.radius > u.range && gap(u, v) > 0);
    step();
    assert.equal(u.shot, undefined);
    assert.ok(Math.abs(gap(u, v)) < 1e-9);
    step(6);
    assert.equal(u.shot, 2);
    assert.ok(v.hp < v.maxHp);
    assert.equal(u.range, 1.1);
  }
});

test('标准 2v2 · 夜刀索敌 4.5 格，回旋从实际落点命中 5.5 格内空地目标，旧房数值不变', () => {
  const raw = units.find(d => d.id === yato).casting;
  assert.equal(raw.lockRange, undefined);
  assert.equal(raw.bb.max_dist, 7);
  for (const sign of [1, -1]) {
    const { w, add, foe, step } = arena(sign);
    const u = add(yato, -24.5, { speed: 0.8 });
    assert.match(skillHint(u.casting), /4\.5.*5\.5/);
    step(250);
    u.speed = 0;
    const anchor = foe(soldier, sign * u.x + 4.51, dummy);
    step();
    assert.equal(u.contactTick, null);
    assert.equal(u.castStart, undefined);
    anchor.x = u.x + sign * 4.5;
    step();
    assert.deepEqual([u.contactTick, u.castStart, u.targetId], [w.tick, w.tick, anchor.id]);
    const { start } = u.operation;
    assert.deepEqual([start.x, start.y], [u.x, u.y]);
    assert.ok(Math.abs(gap(u, anchor) - 0.08) < 1e-9);
    const edge = foe(soldier, sign * start.x + 5.5, { ...dummy, air: true });
    const far = foe(soldier, sign * start.x + 5.51, dummy);
    step(u.casting.windup - 1);
    assert.equal(anchor.hp, anchor.maxHp);
    for (let i = 0; i < u.casting.active; i++) {
      step();
      assert.ok(Math.hypot(u.x - start.x, u.y - start.y) <= 5.5 + 1e-9);
    }
    assert.equal(u.operation.distance, 5.5);
    assert.ok(anchor.hp < anchor.maxHp && edge.hp < edge.maxHp);
    assert.equal(far.hp, far.maxHp);
    anchor.hp = edge.hp = far.hp = 0;
    step(15);
    assert.equal(u.contactTick, u.castStart);
    assert.ok(!u.operation);
  }
});

test('标准 2v2 · 卡德霍每 50 步瞬移 9 格，友军穿过期间不滑步', () => {
  for (const sign of [1, -1]) {
    const { w, add, step } = arena(sign);
    w.tick = 37;
    const ally = add(warrior, -20.2);
    const u = add(cadejo, -19);
    const jumps = [];
    w.onNativeFx = (kind, p) => { if (kind === 'blink') jumps.push([w.tick, p.travel]); };
    for (let age = 1; age <= 105; age++) {
      step();
      const x = sign * (-19 + 9 * Math.floor(age / 50));
      assert.deepEqual([u.prevX, u.prevY, u.x, u.y], [x, 0, x, 0]);
      assert.ok(!u.moving && !u.raidReady);
      if (age === 15) assert.ok(sign * (ally.x - u.x) > 0);
    }
    assert.deepEqual(jumps, [[87, true], [137, true]]);
  }
});

test('标准 2v2 · 卡德霍行军起手时遇敌只突袭一次，脱战后继续瞬移', () => {
  for (const sign of [1, -1]) {
    const { w, add, foe, step } = arena(sign);
    const u = add(cadejo, -9);
    const jumps = [];
    w.onNativeFx = (kind, p) => { if (kind === 'blink') jumps.push([w.tick, p.travel]); };
    step(48);
    assert.ok(u.raid.travel);
    const v = foe(soldier, -4, dummy);
    step();
    assert.equal(u.raid.target, v.id);
    assert.equal(u.x, sign * -9);
    step();
    assert.ok(v.hp < v.maxHp && gap(u, v) >= 0);
    const x = u.x;
    v.hp = 0;
    step(49);
    assert.equal(u.x, x);
    step();
    assert.equal(u.x, x + sign * 9);
    assert.equal(u.raidReady, 50 + u.adapted.skills.Blink.cd);
    assert.deepEqual(jumps, [[50, false], [100, true]]);
  }
});
