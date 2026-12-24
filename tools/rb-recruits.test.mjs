import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { createFirewall } from '../server/sim_rb/firewall.js';
import { applyElement } from '../server/sim_rb/element.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { actionInterval } from '../server/sim_rb/nativeEnemy.js';
import { recruitSpeed, recruitShot, stepRecruit } from '../server/sim_rb/recruits.js';
import { skillHit } from '../server/sim_rb/skills.js';
import { levitate } from '../server/sim_rb/levitate.js';
import { damage, untargetable } from '../server/sim_rb/traits.js';
import { assaultSpeed, distanceReduction, threat } from '../shared/rb_branches.js';
import { advanceAreas, advanceDots } from '../server/sim_rb/expansionEffects.js';
import { landExpansion } from '../server/sim_rb/expansionCombat.js';
import { phaseTick } from '../server/sim_rb/expansionPhases.js';
import { skillGauge } from '../public/rb/skillGauge.js';
import { combatPose, elevation } from '../public/rb/skillPose.js';
import { attackInfo, RbWiring } from '../public/rb/officialAttackFx.js';
import { hasAttackFx, attackKind } from '../public/rb/attackFx.js';
import { readSkeleton } from './rb-geometry.mjs';
import { healingProbe } from './rb-high.mjs';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json'), units = require('../data/rb_units_all.json');
const index = require('../public/assets/local/fx/index.json');
const recruits = units.filter((u) => u.recruit);
const soldier = 'enemy_1002_nsabr';
function arena() {
  const w = new RbWorld(c, [units], 11), events = [];
  w.all = [];
  w.onNativeFx = (kind, p) => {
    if (kind !== 'operator') return;
    assert.ok(index.prefabs[p.key] && existsSync('public/assets/local/fx/' + index.prefabs[p.key].file), p.key);
    events.push(p);
  };
  w.onLaunch = (u, v, event, a) => assert.ok(hasAttackFx(attackKind(u, event, a, v)), u.unitId);
  function add(id, x = 0, y = 0, side = 'BLUE') {
    const unitId = id.startsWith('enemy_') ? id : 'rb_op_' + id;
    w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4,
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 }, spawns: [{ unitId, x, y }] });
    const u = w.all.at(-1);
    if (u.recruit) {
      u.castReady = 0;
      u.shieldSp = u.casting.attackCost ?? 0;
    }
    if (id === soldier) Object.assign(u, { speed: 0, hp: 100000, maxHp: 100000, cd: 999, def: 0, res: 0 });
    return u;
  }
  const foe = (x, y = 0) => add(soldier, x, y, 'RED');
  function step(n = 1) {
    for (let i = 0; i < n; i++) w.stepTick();
  }
  return { w, add, foe, events, step };
}

test('F1 · 耀骑士仅在 3 格内无敌时闪至 5 格内，空降 5 帧，30 帧内不能再闪', () => {
  const { w, add, foe, step } = arena();
  const u = add('nearl2');
  u.speed = 0;
  step(250);
  assert.ok(!u.hitShield && !u.castStart);
  const v = foe(5.01);
  step();
  assert.equal(u.x, 0);
  v.x = 5;
  step();
  const at = w.tick;
  assert.ok(u.x > 3 && untargetable(u));
  assert.equal(u.nextBlink, at + 30);
  const inside = foe(u.x, u.y + 2.39), outside = foe(u.x, u.y - 2.41);
  step(4);
  assert.ok(untargetable(u) && !u.hitShield && !inside.stun);
  step();
  assert.equal(u.castUntil, at + 5 + 270);
  assert.ok(!untargetable(u) && u.hitShield === 4);
  assert.ok(inside.hp < inside.maxHp && inside.stun >= 29);
  assert.ok(outside.hp === outside.maxHp && !outside.stun);
  w.all = [u, v];
  const x = u.x;
  v.x = x + 4;
  v.y = u.y;
  step(24);
  assert.equal(u.x, x);
  u.hitShield = 1;
  step();
  assert.ok(u.x > x && untargetable(u));
  step(5);
  assert.equal(u.castUntil, at + 35 + 270);
  assert.equal(u.hitShield, 4);
  const b = arena(), second = b.add('nearl2');
  b.foe(3);
  b.foe(4);
  b.step();
  assert.equal(second.x, 0);
  assert.ok(untargetable(second));
});

test('F1 · 余双向纵墙随行，阵亡冻结，跨墙队友灼燃按目标节流并归属余', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add, step } = arena(), dir = side === 'BLUE' ? 1 : -1;
    const opposite = dir === 1 ? 'RED' : 'BLUE';
    w.stats.selfId = side === 'BLUE' ? 1 : 4;
    const u = add('yu', 0, 0, side);
    u.speed = 0;
    step(250);
    assert.ok(!w.firewalls?.length && !u.yuBonus);
    const v = add(soldier, dir, 0, opposite);
    step();
    const wall = w.firewalls[0];
    assert.deepEqual([wall.dir, wall.x, wall.y, wall.half, wall.end - wall.start], [dir, dir * 1.5, 0, 4.0625, 150]);
    u.x = -dir;
    u.y = 0.5;
    step();
    assert.deepEqual([wall.x, wall.y], [0.5 * dir, 0.5]);
    u.hp = 0;
    step();
    assert.equal(wall.follow, null);
    const a = add(soldier, -3 * dir, 0, side), other = add(soldier, 3 * dir, 0, opposite);
    a.ownerId++;
    a.range = 6;
    assert.equal(u.hp, 0);
    assert.equal(wall.burn, 100);
    v.epResistance = other.epResistance = 50;
    v.x = 3 * dir;
    v.y = 1;
    step();
    const hit = (target) => damage(a, target, c, 1, 'ARTS');
    a.x = dir;
    hit(v);
    assert.ok(!v.gauges?.burn);
    a.x = -dir * 3;
    a.y = v.y = wall.y + dir * (wall.half + 0.001);
    hit(v);
    assert.ok(!v.gauges?.burn);
    a.y = v.y = wall.y + dir * wall.half;
    hit(v);
    a.y = v.y = 0;
    const burn = v.gauges.burn;
    assert.ok(burn > 0);
    hit(v);
    assert.equal(v.gauges.burn, burn * 2);
    hit(other);
    assert.equal(other.gauges.burn, burn);
    for (let i = 0; i < 8; i++) hit(v);
    assert.ok(v.elem.until > w.tick);
    assert.equal(w.stats.match.get('rb_op_yu').types.ELEMENT, 1200);
    step(wall.end - w.tick - 1);
    assert.equal(w.firewalls[0], wall);
    assert.equal(wall.x, dir * 0.5);
    step();
    assert.equal(w.firewalls.length, 0);
  }
});

test('F1 · 余 15 秒结束后恢复面板，55 秒后可再次开墙，固定墙独立计时', () => {
  const { w, add, foe, step } = arena();
  const u = add('yu'), base = [u.maxHp, u.def];
  u.speed = 0;
  const v = foe(1);
  v.hp = v.maxHp = 1e7;
  step();
  const first = w.firewalls[0];
  assert.equal(u.castReady, first.end + 550);
  assert.ok(u.maxHp > base[0] && u.def > base[1]);
  const hash = w.computeHash();
  const fixed = createFirewall(w, u, { x: 4, y: 1 });
  assert.notEqual(w.computeHash(), hash);
  assert.deepEqual([fixed.follow, fixed.end - fixed.start], [null, 75]);
  step(150);
  assert.equal(w.firewalls.length, 0);
  assert.deepEqual([u.maxHp, u.def], base);
  step(549);
  assert.equal(w.firewalls.length, 0);
  u.cd = 0;
  step();
  assert.equal(w.firewalls[0].start, first.end + 550);
});

test('炎佑在普攻和喷火射程内悬停，目标离开后追击到射程边缘', () => {
  const { w, add, foe, step } = arena();
  const u = add('enemy_9012_acloon'), v = foe(4.5);
  assert.deepEqual([u.range, u.atk, u.maxHp], [4.5, 1050, 3700]);
  const far = foe(6);
  far.taunt = 9;
  step(20);
  assert.equal(u.x, 0);
  assert.ok(!u.moving && v.hp < v.maxHp);
  u.castReady = w.tick;
  u.cd = 0;
  step(5);
  assert.equal(u.flameLock, v.id);
  assert.equal(u.x, 0);
  v.x = 6.5;
  step(15);
  assert.ok(!u.moving && v.x - u.x <= 4.5 && v.x - u.x > 4.2);
  assert.equal(u.flameLock, v.id);
});

test('F1 · 炎佑首次接敌暖机，普攻三目标，追踪引导随丢失目标结束', () => {
  const { w, add, foe, step } = arena();
  const u = add('enemy_9012_acloon');
  u.speed = 0;
  step(250);
  const list = [foe(1), foe(1, 1), foe(1, -1)];
  step();
  assert.equal(u.castReady, w.tick + 150);
  applyElement(w, u, 'burn', 1000, list[0]);
  assert.ok(!u.elem);
  step(20);
  assert.ok(list.every((v) => v.hp < v.maxHp && v.gauges?.burn > 0));
  step(129);
  assert.ok(!u.flameLock);
  u.cd = 0;
  step();
  assert.ok(u.flameLock && u.air);
  assert.deepEqual(combatPose(u, w.tick), { clip: 'Skill_Loop', start: w.tick, loop: true });
  const v = list.find((p) => p.id === u.flameLock);
  v.x = 5;
  const hp = v.hp;
  step(10);
  assert.ok(v.hp < hp);
  v.hp = 0;
  step();
  assert.ok(!u.flameLock);
  assert.equal(u.castReady, w.tick + 150);
});

test('F1 · 烛煌对灼燃爆发目标追加元素伤害，爆发补弹不超过 25 发', () => {
  const { w, add, foe, step } = arena();
  const u = add('blaze2');
  u.speed = 0;
  step(250);
  assert.ok(!u.rounds && !u.castStart && u.hp === u.maxHp);
  const v = foe(3), b = foe(3, 1);
  step();
  assert.ok(u.rounds > 0 && u.rounds <= 25);
  u.rounds = 24;
  applyElement(w, v, 'burn', 1000, u);
  assert.equal(u.rounds, 25);
  const hp = v.hp, other = b.hp;
  recruitShot(w, u, v, [v, b], [v, b]);
  assert.ok(hp - v.hp > 3 * (other - b.hp) && other > b.hp && !b.gauges?.burn && !u.burnRatio);
  const start = u.castStart;
  step(12);
  const remaining = u.rounds;
  w.all = [u];
  step(15);
  assert.equal(u.rounds, remaining);
  assert.equal(u.castStart, start);
  w.all.push(v);
  v.hp = v.maxHp = 1e7;
  for (let i = 0; i < 200 && u.rounds; i++) step();
  assert.equal(u.rounds, 0);
  assert.equal(u.castReady - u.poseUntil, 300);
  step(u.castReady - w.tick - 1);
  assert.equal(u.rounds, 0);
  u.cd = 0;
  step();
  assert.ok(u.rounds > 0 && u.castStart > start);
});

test('夜刀从起手至回旋结束不可选中，范围伤害不减免，斩杀不回复', () => {
  const { w, add, foe, step } = arena();
  const u = add('yato2'), target = foe(2);
  target.hp = 1;
  Object.assign(u, { hp: 1500, def: 0, res: 0 });
  step();
  const hit = (type) => damage({ atk: 100, side: 'RED', traits: [] }, u, c, 1, type);
  assert.ok(untargetable(u));
  assert.equal(hit('ARTS'), 100);
  step(u.effectAt - w.tick);
  assert.ok(untargetable(u));
  assert.equal(hit('PHYSICAL'), 100);
  assert.equal(hit('TRUE'), 100);
  step(u.castUntil - w.tick);
  assert.ok(target.dead);
  assert.ok(!untargetable(u));
  assert.equal(u.hp, 1200);
  assert.equal(hit('ARTS'), 100);
  assert.equal(u.range, 1.1);
  assert.equal(u.castReady, u.castUntil + 100);
});

test('莫斯提马光环每秒额外回复 0.4 技力，不叠加、不穿过四格或禁回界限', () => {
  const { w, add } = arena();
  const a = add('mostma'), b = add('mostma', 0, 0.1);
  const ally = add('haruka', 3), far = add('haruka', 4.1), enemy = add('haruka', 2, 0, 'RED');
  const locked = add('haruka', -1), active = add('haruka', -2);
  locked.noSp = true;
  active.poseUntil = 20;
  const list = [ally, far, enemy, locked, active];
  for (const u of list) u.castReady = 100;
  w.tick = 10;
  for (const u of [a, b]) stepRecruit(w, u, list);
  assert.deepEqual(list.map((u) => u.castReady), [96, 100, 100, 100, 100]);
  w.tick++;
  stepRecruit(w, a, list);
  assert.equal(ally.castReady, 96);
});

test('歌蕾蒂娅自疗和物法减伤不影响真伤，涡旋仍需近距离接敌', () => {
  const { add, step } = arena();
  const u = add('glady');
  u.def = 0;
  u.hp = 1000;
  step(10);
  assert.equal(u.hp, 1000 + Math.round(u.maxHp * 0.035));
  const src = { atk: 100, side: 'RED', traits: [] };
  assert.equal(damage(src, u, c, 1, 'PHYSICAL'), 82);
  assert.equal(damage(src, u, c, 1, 'TRUE'), 100);
  assert.deepEqual([u.range, u.casting.cooldown], [2, 320]);
});

test('爆裂黎明只对塔和基地折减，主目标与溅射共用同一系数', () => {
  const { w, add, foe } = arena();
  const u = add('wisdel'), ordinary = foe(1), tower = foe(1.1);
  tower.kind = 'statue';
  u.rounds = 6;
  u.extraTargets = [];
  for (const first of [ordinary, tower]) {
    const hp = ordinary.hp, structureHp = tower.hp;
    skillHit(u, first, [first], w.all, 1, c, w);
    assert.equal(hp - ordinary.hp, Math.round(u.atk * 6.16));
    assert.equal(structureHp - tower.hp, Math.round(u.atk * 6.16 * 0.82));
  }
});

test('浮空挂起前摇，禁移动与攻击，对地丢失索敌，对空可攻击，平滑起降并恢复', () => {
  const { w, add, foe, step } = arena();
  const a = add(soldier, -0.9), b = add(soldier, -2), v = foe(0);
  Object.assign(b, { range: 4, targetMask: 'ALL', windupTicks: 1 });
  for (const u of [a, v]) Object.assign(u, { cd: 0, range: 1.5, windupTicks: 4, speed: 1 });
  step();
  assert.ok(w.attacks.some((x) => x.source === v.id));
  assert.ok(levitate(w, b, v, 15));
  assert.ok(w.attacks.some((x) => x.source === v.id));
  assert.equal(elevation(v, w.tick, 1.8), 0);
  const { x, y } = v;
  b.cd = 0;
  step(4);
  assert.ok(v.air && v.shot && !v.moving && !a.targetId);
  assert.deepEqual([v.x, v.y], [x, y]);
  assert.equal(b.targetId, v.id);
  assert.ok(elevation(v, w.tick, 1.8) > 1.5);
  step(10);
  assert.ok(v.hp < v.maxHp && elevation(v, w.tick, 1.8) < 0.5);
  assert.equal(combatPose(v, w.tick), null);
  step();
  assert.ok(!v.air && !v.lift);
  assert.equal(a.targetId, v.id);
  assert.ok(v.shot);
});

test('浮空严格局域，拒绝建筑、首领、霸体、免控、原生空中和友方目标', () => {
  const { w, add, foe } = arena();
  const u = add('haruka');
  for (const extra of [{ kind: 'statue' }, { kind: 'boss' }, { leader: '2039' }, { superArmor: true },
    { immuneDebuffs: true }, { air: true }, { immunities: { stun: true } }, { engineFixed: true }])
    assert.equal(levitate(w, u, Object.assign(foe(1), extra), 20), false);
  assert.equal(levitate(w, u, add('enemy_2038_sydonq', 2, 0, 'RED'), 30), false);
  const armor = add('enemy_1256_lyacpa', 2, 0, 'RED');
  assert.ok(armor.levitateImmune);
  assert.equal(levitate(w, u, armor, 30), false);
  assert.equal(levitate(w, u, Object.assign(foe(1), { family: '1274', raging: true }), 30), false);
  assert.equal(levitate(w, u, foe(7.01), 30, 20), false);
  assert.equal(levitate(w, u, add(soldier, 2), 30), false);
});

test('Mon3tr 无重构体跃向最近敌人，变身远减与突击叠加，致命伤返回', () => {
  const { w, add, foe, step, events } = arena();
  const u = add('monstr'), near = foe(-3), far = foe(5);
  far.taunt = 4;
  const hp = u.hp;
  step(1 + u.casting.windup);
  assert.ok(u.x < -1 && u.melt && events.length);
  assert.equal(hp, 3381);
  assert.equal(u.maxHp, hp + 1500);
  assert.equal(u.casting.rangedGuard, 0.15);
  assert.equal(u.targetId, near.id);
  u.def = 0;
  const reduced = damage(far, u, c, 1, 'PHYSICAL');
  const state = u.melt;
  u.melt = null;
  const branch = damage(far, u, c, 1, 'PHYSICAL');
  u.melt = state;
  assert.ok(reduced < branch && branch < far.atk);
  assert.ok(Math.abs(reduced - branch * 0.85) <= 1);
  step(12);
  assert.ok(near.hp < near.maxHp);
  damage(far, u, c, 10000, 'TRUE');
  step();
  assert.ok(!u.melt && u.hp > 0 && u.maxHp === hp && Math.abs(u.x) < 0.1 && u.range === 3);
});

test('Mon3tr 每次群攻链疗一次，按实际恢复记入自身战报，跳距、总半径和人数独立受限', () => {
  const { w, add, foe, events } = arena();
  w.stats.selfId = 1;
  const u = add('monstr'), enemies = [foe(1), foe(1, 1), foe(1, -1)];
  u.operation = { shots: 0 };
  u.hp -= 50;
  const allies = [1.2, 2.4, 3.5, 3.51, -2].map((x) => add(soldier, x));
  for (const v of allies) {
    v.hp = 1;
    v.ownerId = 2;
  }
  const links = [];
  w.onLaunch = (source, target, event, action) => {
    if (event === 'heal') links.push([source.id, action.from, target.id]);
  };
  assert.equal(u.casting.scale, 3);
  assert.equal(u.casting.bb['attack@heal_scale'], 0.25);
  const amount = u.atk * 3 * 0.25;
  const heals = [1, 0.75, 0.75 ** 2].map((m) => Math.round(amount * m));
  const [a, b, d] = allies;
  for (let i = 1; i <= 2; i++) {
    recruitShot(w, u, enemies[0], enemies, w.all);
    assert.deepEqual(allies.map((v) => v.hp - 1), [...heals.map((n) => n * i), 0, 0]);
    assert.deepEqual(links.splice(0), [[u.id, u.id, a.id], [u.id, a.id, b.id], [u.id, b.id, d.id]]);
    assert.equal(w.stats.wave.get(u.unitId).healing, 50 + i * heals.reduce((x, y) => x + y));
  }
  assert.equal(events.filter((p) => p.key === 'monstr_skill_03_heal').length, 7);
  a.hp = a.maxHp;
  recruitShot(w, u, enemies[0], enemies, w.all);
  assert.deepEqual(u.healTargets, []);
});

test('煌 S2 暖机后持续加防、延伸射程与地面三目标群攻', () => {
  const { w, add, foe, step } = arena();
  const u = add('huang'), def = u.def;
  u.castReady = 15;
  const targets = [foe(1), foe(1.6, 0.8), foe(1.6, -0.8)];
  const sky = foe(-1);
  sky.air = true;
  step(14);
  assert.ok(!u.castStart && threat(u) === 0);
  step(32);
  assert.equal(u.def, Math.round(def * 1.35));
  assert.equal(u.range, 2.1);
  assert.ok(u.castUntil > w.tick + 10000 && targets.every((v) => v.hp < v.maxHp));
  assert.equal(sky.hp, sky.maxHp);
});

test('可露希尔开技索敌 6 → 8 格，叠加减速，每九击追加目标', () => {
  const { w, add, foe, events, step } = arena();
  const u = add('closur'), v = foe(7.3), second = foe(7.8, 1), far = foe(8.01, -1);
  const shots = [];
  w.onLaunch = (source, target) => {
    if (source === u && target === v) shots.push(w.tick);
  };
  assert.deepEqual([u.bat, u.interval, u.casting.interval, u.range], [0.8, 8, 4, 6]);
  step();
  assert.equal(u.range, 8);
  step(56);
  assert.deepEqual(shots.slice(1, 6).map((t, i) => t - shots[i]), [4, 4, 4, 4, 4]);
  assert.equal(v.qedSlow, 0.6);
  assert.equal(recruitSpeed(v), 0.4);
  assert.equal(actionInterval(v, 20), 50);
  assert.ok(second.hp < second.maxHp);
  u.stun = 100;
  step(v.qedUntil - w.tick - 1);
  assert.equal(actionInterval(v, 20), 50);
  step();
  assert.equal(recruitSpeed(v), 1);
  assert.equal(actionInterval(v, 20), 20);
  assert.equal(far.hp, far.maxHp);
  assert.ok(events.some((e) => e.key === 'closur_skill_03_hit_01'));
  step(260);
  assert.equal(u.range, 6);
});

test('夜刀无敌军时保留 S3，先闪至同嘲讽的最近目标，再从落点向原本看不见的密集侧冲刺', () => {
  const { w, add, foe, step } = arena();
  const u = add('yato2', -40);
  step(250);
  assert.ok(!u.castStart && !u.operation);
  assert.equal(u.contactTick, null);
  const x = u.x, y = u.y;
  const decoy = Object.assign(foe(x - 4.8, y), { role: '坦克' });
  const nearest = foe(x + 3.3, y);
  const group = [2, 3, 4].map((dy) => foe(x + 3, y + dy));
  const sequence = [];
  w.onNativeFx = (kind, p) => {
    if (kind === 'blink') sequence.push({ kind, ...p, tick: w.tick, cast: u.castStart });
  };
  w.onLaunch = (src, target, event) => {
    if (src === u) sequence.push({ kind: event, tick: w.tick, from: [u.x, u.y], target });
  };
  step();
  const { start } = u.operation;
  assert.equal(u.contactTick, u.castStart);
  assert.equal(u.targetId, nearest.id);
  assert.equal(sequence.length, 1);
  const flash = sequence[0];
  assert.equal(flash.kind, 'blink');
  assert.ok(!flash.cast && !flash.travel);
  assert.deepEqual([flash.fx, flash.fy, flash.x, flash.y], [x, y, start.x, start.y]);
  assert.deepEqual([u.prevX, u.prevY, u.x, u.y], [start.x, start.y, start.x, start.y]);
  assert.ok(Math.abs(Math.hypot(u.x - nearest.x, u.y - nearest.y) - u.radius - nearest.radius - 0.08) < 1e-8);
  step(u.casting.windup - 1);
  assert.deepEqual([sequence.length, nearest.hp, decoy.hp], [1, nearest.maxHp, decoy.maxHp]);
  step();
  assert.equal(sequence[1].tick, flash.tick + 10);
  assert.equal(sequence[1].kind, 'skill');
  assert.deepEqual(sequence[1].from, [start.x, start.y]);
  assert.ok(sequence[1].target.y > y + 3);
  step(9);
  assert.equal(decoy.hp, decoy.maxHp);
  assert.ok(group.every((v) => v.hp < v.maxHp));
});

test('夜刀 5 格外不触发闪现，回旋从实际落点可命中 7 格，边界外不命中', () => {
  for (const dir of [-1, 1]) {
    const { add, foe, step } = arena();
    const u = add('yato2');
    u.speed = 0;
    const anchor = foe(5.01 * dir);
    step();
    assert.equal(u.contactTick, null);
    assert.ok(!u.operation);
    anchor.x = 5 * dir;
    step();
    assert.equal(u.targetId, anchor.id);
    const { start } = u.operation;
    assert.ok(start.x * dir > 3 && start.x * dir < 5);
    const edge = foe(start.x + 7 * dir, start.y);
    const far = foe(start.x + 7.01 * dir, start.y);
    edge.air = true;
    step(19);
    assert.equal(u.operation.distance, 7);
    assert.equal(edge.maxHp - edge.hp, u.atk * 4);
    assert.equal(far.hp, far.maxHp);
    assert.equal(u.range, 1.1);
  }
});

test('麒麟R夜刀向密集侧回旋，命中空中单位，单次路径不超过七格且不越界', () => {
  for (const dir of [-1, 1]) {
    const { w, add, foe, step, events } = arena();
    const u = add('yato2', 0, 6);
    assert.deepEqual([u.hp, u.atk], [2795, 595]);
    assert.equal(u.casting.slashScale, 4);
    const launches = [];
    w.onLaunch = (src, target, event, a) => launches.push({ target, event, a, kind: attackKind(src, event, a) });
    const lone = foe(-dir, 6);
    const group = [foe(2 * dir, 6), foe(3 * dir, 6), foe(4 * dir, 6)];
    group[1].air = true;
    const remote = foe(8 * dir, 6);
    step();
    assert.equal(u.facing, dir);
    for (let i = 0; i < 19; i++) {
      step();
      assert.ok(Math.hypot(u.x - u.operation.start.x, u.y - u.operation.start.y) <= 7.00001 && u.y <= 7 - u.radius);
    }
    assert.ok(group.every((v) => v.hp < v.maxHp));
    assert.ok(lone.hp === lone.maxHp && remote.hp === remote.maxHp);
    assert.ok(events.some((e) => e.key === 'yato2_skill_03_hit_01'));
    assert.equal(launches[0].kind, 'spinBlade');
    assert.equal(launches[0].a.fullFlight, 10);
    const { start, distance } = u.operation;
    const expected = Math.min(7, Math.hypot(start.x - group[2].x, start.y - group[2].y) + 3 * 0.3);
    assert.ok(Math.abs(distance - expected) < 1e-8);
    assert.ok(Math.abs(launches[0].target.x - start.x - u.operation.dir.x * distance) < 1e-8);
  }
});

test('招募技能分离治疗和命中特效，独立弹体走原生飞行，煌和莫斯提马保留近战与波浪', () => {
  const wiring = Object.assign(Object.create(RbWiring.prototype), {
    idx: index, ofx: { active: true, time: 0 }, flights: new Set(), playOn() { return {}; },
    _fly(proj) { this.flights.add(proj); },
  });
  for (const d of recruits) {
    const k = d.casting.type;
    const event = k === 'haruka' ? 'heal' : 'skill';
    const kind = attackKind(d, event);
    assert.ok(hasAttackFx(kind));
    if (k === 'nearl2' || k === 'yu') {
      assert.equal(kind, k === 'yu' ? 'fireSlash' : 'slash');
      const impacts = [];
      wiring.playOn = (id) => {
        assert.ok(existsSync('public/assets/local/fx/' + index.prefabs[id].file));
        impacts.push(id);
      };
      wiring.launch({ unit: d }, {}, { kind, event });
      assert.equal(impacts.length, 2);
      continue;
    }
    if (k === 'huang' || k === 'mostma') {
      assert.equal(kind, k === 'huang' ? 'fireSlash' : 'soundWave');
      continue;
    }
    const proj = index.projectiles[k === 'leizi2' ? 'projectile_char_leizi2_s3' : 'projectile_chr_' + k + '_s' + d.slot];
    const flies = !['monstr', 'closur', 'phenxi'].includes(k);
    wiring.playOn = key => index.prefabs[key];
    assert.equal(wiring.launch({ unit: d }, {}, { kind, event }), true, d.name);
    assert.equal(wiring.flights.has(proj), flies, d.name);
    for (const key of proj.effects) assert.ok(existsSync('public/assets/local/fx/' + index.prefabs[key].file), key);
  }
});

test('菲亚梅塔先引爆终点再依次引爆灼痕，脱手后继续结算', () => {
  const { w, add, foe, step, events } = arena();
  const u = add('phenxi'), mid = foe(2), end = foe(6), off = foe(3, 3);
  u.contactTick = w.tick - 30;
  step(1 + u.casting.windup);
  assert.ok(w.recruitEffects.length > 5);
  u.hp = 0;
  step(5);
  assert.ok(end.hp < end.maxHp && mid.hp === mid.maxHp);
  step(12);
  assert.ok(mid.hp < mid.maxHp && off.hp === off.maxHp && !w.recruitEffects.length);
  assert.equal(events[0].key, 'phenxi_skill_02_hit');
  assert.ok(events.filter((e) => e.key === 'phenxi_skill_02_hit_02').length >= 8);
});

test('遥常态只授泡，S3 双疗，破泡反制浮空 3 秒并造成三跳法伤', () => {
  const { w, add, foe, step } = arena();
  const u = add('haruka'), a = add(soldier, 1), b = add(soldier, -1), v = foe(3);
  a.hp = b.hp = 10000;
  u.castReady = 100;
  step();
  assert.ok(!u.healTargets?.length);
  assert.deepEqual([a.hp, b.hp], [10000, 10000]);
  assert.ok(a.bubble);
  damage(v, a, c, 1, 'PHYSICAL');
  const damaged = a.hp;
  step(16);
  assert.equal(a.hp, damaged);
  assert.ok(a.bubble && !v.lift);
  u.castReady = u.cd = 0;
  step(5);
  assert.deepEqual(u.healTargets, [a.id, b.id]);
  assert.ok(a.hp > damaged && b.hp > 10000);
  assert.ok(u.skillShot && a.bubble.guard === 0.6);
  damage(v, a, c, 1, 'PHYSICAL');
  step();
  assert.equal(u.casting.bb.levitate_duration, 3);
  assert.match(u.casting.hint, /浮空 3 秒/);
  assert.equal(v.lift.until, w.tick + 30);
  step(29);
  assert.ok(v.air && v.lift);
  step();
  assert.equal(v.lift, null);
  const factor = 1 - distanceReduction(v, 3, c.sim.falloff);
  assert.equal(v.maxHp - v.hp, 3 * Math.round(u.atk * 0.8 * factor));
  assert.ok(!v.air);
  step(u.castUntil - w.tick);
  const hp = a.hp;
  assert.equal(skillGauge(u, w.tick).spMax, 190);
  step(20);
  assert.equal(a.hp, hp);
  assert.equal(skillGauge(u, w.tick).sp, 20);
});

test('遥高人数单跳实收，三名伤员时双疗强度和目标数不变', () => {
  for (const [count, expected] of [[4, 239], [6, 178], [10, 151], [16, 140], [24, 136], [30, 134]]) {
    const { add, foe, step } = arena();
    const u = add('haruka');
    const a = add(soldier, 1), b = add(soldier, -1), c = add(soldier, -2);
    foe(3);
    for (let i = 1; i < count; i++) {
      const reserve = add(soldier, -39 + i % 10, Math.floor(i / 10));
      reserve.role = '治疗';
    }
    a.hp = b.hp = 5000;
    step(1 + u.casting.windup);
    assert.deepEqual([a.hp, b.hp], [5000 + expected, 5000 + expected]);
    c.hp = 5000;
    const before = a.hp + b.hp + c.hp;
    step(6);
    assert.equal(u.healTargets.length, 2);
    assert.equal(a.hp + b.hp + c.hp - before, 2 * expected);
  }
});

test('V 阶四治疗单体实收 HPS 全部上浮，单、双、三患者均严格 III < V < VI', () => {
  const rows = healingProbe(c, units);
  const high = rows.find((r) => r.id === 'rb_op_haruka');
  assert.ok(high.single >= 620 && high.single <= 700 && high.pair === high.single * 2);
  const old = { enemy_1507_mephi: 126, enemy_1514_smephi: 154.25, rb_op_kalts2: 115.63, rb_op_agoat2: 150.62 };
  for (const [id, before] of Object.entries(old)) {
    const after = rows.find((r) => r.id === id).single;
    // Kal'tsit trades some healing for true damage. Her healing multiplier is 170% instead of 300%.
    if (id === 'rb_op_kalts2') assert.ok(after >= 225 && after <= 235, id);
    else assert.ok(after > before * 2 && after >= 370 && after <= 420, id);
  }
  for (const metric of ['single', 'pair', 'triple']) {
    const low = rows.find((r) => r.tier === 3)[metric], high = rows.find((r) => r.id === 'rb_op_haruka')[metric];
    for (const mid of rows.filter((r) => r.tier === 5)) assert.ok(low > 0 && low < mid[metric] && mid[metric] < high);
  }
});

test('予愿安洁莉娜起飞扩距、浮空地面、缚地飞行、五目标法伤，背面与远端不受控制', () => {
  const { add, foe, step } = arena();
  const u = add('aglna2'), a = foe(7.4), b = foe(4);
  assert.equal(u.range, 5.5);
  b.air = true;
  const behind = foe(-5), far = foe(7.51, -1);
  for (const y of [1, -1, 2]) foe(4, y);
  step(1 + u.casting.windup);
  assert.equal(u.range, 7.5);
  assert.ok(a.lift && a.air && !b.air && b.groundedUntil);
  assert.ok(!behind.lift && !far.lift);
  assert.equal(u.extraTargets.length, 4);
  step(121);
  assert.ok(!a.air && a.hp < a.maxHp);
  step(102);
  assert.ok(b.air && u.range === 5.5);
});

test('艾拉投掷雷鸣地雷，延迟范围伤害、停顿、脆弱和 40 发弹药', () => {
  const { w, add, foe, step, events } = arena();
  const u = add('ela'), a = foe(3), b = foe(4.1), far = foe(6);
  step(3);
  assert.equal(u.ammoMax, 40);
  assert.ok(!b.mineUntil);
  step(5);
  assert.ok(a.mineUntil > w.tick && b.mineUntil > w.tick && b.hp < b.maxHp && !far.mineUntil);
  assert.ok(events.some((e) => e.key === 'token_ela_grzmot_skill_03_hit_01'));
  const factor = 1 - distanceReduction(b, 4.1, c.sim.falloff);
  assert.equal(damage(u, b, c, 1, 'PHYSICAL'), Math.round(u.atk * 1.35 * factor));
  step(240);
  assert.equal(u.rounds, 0);
});

test('莫斯提马大范围群体冲击波、减速与击退只作用于技能半径内', () => {
  const { add, foe, step, events } = arena();
  const u = add('mostma'), a = foe(2), b = foe(-5.5), far = foe(5.51);
  assert.deepEqual([u.atk, u.casting.spAura, u.casting.interrupt], [489, 4, 5]);
  step(1 + u.casting.windup);
  assert.ok(a.x > 2 && b.x < -5 && a.timeSlow === 0.66 && a.stun > 0);
  assert.ok(a.hp < a.maxHp && b.hp < b.maxHp && !far.timeSlow && far.hp === far.maxHp);
  assert.ok(events.some((p) => p.key === 'mostma_skill_03_start' && p.r === 5.5));
});

test('五名长持续干员空路不施放，接敌攻击后脱战推进至技能结束，保留浮空姿态', () => {
  for (const [id, duration, idle] of [
    ['aglna2', 220, 'Skill_2_Idle'], ['closur', 300, 'Skill_3_Idle'],
    ['leizi2', 240, 'Skill_3_Idle'], ['mostma', 270, null], ['monstr', 250, 'Skill_3_Idle'],
  ]) {
    const { w, add, foe, step } = arena();
    const u = add(id, -35);
    step(250);
    assert.ok(u.x > -35 && u.castStart == null, id);
    const v = foe(u.x + 3);
    step();
    const origin = u.x;
    const { effectAt, castUntil } = u;
    assert.equal(castUntil - effectAt, duration, id);
    step(u.casting.windup - 1);
    if (id === 'aglna2') assert.equal(u.x, origin);
    step();
    assert.equal(u.skillShot, w.tick, id);
    assert.equal(combatPose(u, w.tick).clip, u.casting.clip, id);
    v.hp = 0;
    const start = u.x;
    step(u.casting.cycle + 1);
    assert.ok(u.moving && !u.rooted && u.x > start, id);
    assert.equal(combatPose(u, w.tick)?.clip ?? null, idle, id);
    if (id === 'aglna2') assert.equal(elevation(u, w.tick, 1), 1);
    const mid = u.x;
    step(castUntil - w.tick - 1);
    assert.ok(u.moving && u.x > mid, id);
    assert.equal(u.castUntil, castUntil);
    assert.equal(combatPose(u, w.tick)?.clip ?? null, idle, id);
    step();
    assert.equal(combatPose(u, w.tick)?.clip, u.casting.end, id);
  }
});

test('十三名干员本地技能、头像、骨骼、专属特效映射与短战局', () => {
  assert.equal(recruits.length, 13);
  for (const d of recruits) {
    const { w, add, foe, step } = arena();
    const u = add(d.casting.type), s = u.casting;
    const clips = readSkeleton(d.skel).animations.map((a) => a.name);
    assert.ok(readSkeleton(d.move).animations.some((a) => a.name === d.moveClip && a.duration > 0));
    for (const name of [d.attackClip, d.idleClip, s.clip, s.end, s.idle, ...s.intro.map((p) => p.clip)].filter(Boolean))
      assert.ok(clips.includes(name), d.name + '/' + name);
    assert.ok(existsSync('public/assets/char/avatar/' + d.charId + '.png'));
    assert.ok(existsSync('public/assets/char/portrait/' + d.charId + '_1.png'));
    assert.ok(existsSync('public/assets/skill/' + s.skillId + '.png'));
    assert.equal(attackInfo(u).record.skill.skillId, s.skillId);
    assert.ok(index.units[d.charId] && index.skills[s.skillId].effects.length);
    for (const key of index.skills[s.skillId].effects)
      assert.ok(existsSync('public/assets/local/fx/' + index.prefabs[key].file));
    add(soldier, -1).hp /= 2;
    foe(1);
    step(s.type === 'phenxi' ? 31 : 1);
    assert.equal(combatPose(u, w.tick)?.clip, s.begin, d.name);
    step(75);
    assert.ok(w.all.every((a) => [a.x, a.y, a.hp].every(Number.isFinite)));
  }
});

test('IV–VI 阶突击慢速补正更多，速度顺序、其他分支和手动覆盖保留', () => {
  const report = require('../data/rb_units_report.json');
  for (const tier of [4, 5, 6]) {
    const speeds = [0.7, 0.8125, 1, 1.35, 1.8];
    const adjusted = speeds.map((s) => assaultSpeed(s, tier, '突击'));
    assert.equal(assaultSpeed(0, tier, '突击'), 0);
    for (let i = 1; i < speeds.length; i++) {
      assert.ok(adjusted[i] > adjusted[i - 1] && adjusted[i] > speeds[i]);
      assert.ok(adjusted[i] - speeds[i] < adjusted[i - 1] - speeds[i - 1]);
    }
    assert.ok(adjusted[1] > 1 && adjusted[3] < 1.4);
  }
  for (const d of units.filter((u) => u.eligible)) {
    const speed = report.calibration.byId[d.id].basis.speed;
    const target = d.tier >= 4 && d.role === '突击' ? assaultSpeed(speed, d.tier, d.role) : speed;
    assert.equal(d.speed, report.savedOverrides[d.id]?.speed ?? target, d.name);
  }
});

test('持续伤害黑板覆盖两条污染路径、原生灼烧、流血、沙狱和污染光环', () => {
  const def = (id) => units.find((d) => d.id === 'enemy_' + id);
  assert.equal(def('1050_lslime').engine.talent['dot.damage'], 40);
  assert.equal(def('10054_cjhot').native.talent['aoe.atk_scale'], 1.5);
  assert.equal(def('1425_lrcmra_2').engine.talent['OrigAura.damage'], 125);
  assert.equal(def('10122_uacann_2').engine.talent['ProjectileBoomRange.attack@value'], 225);
  assert.equal(def('1509_mousek').engine.skills.find((s) => s.prefabKey === 'SandStorm').bb.damage, 154);
  const tank = def('1272_nhtank_2').engine.skills[0].bb;
  assert.deepEqual([tank.polluted_damage_low, tank.polluted_damage_high], [150, 75]);
  for (const suffix of ['', '_2']) {
    const p = def('1267_nhpbr' + suffix).pollution;
    assert.deepEqual([p.ground, p.air], [150, 75]);
    assert.equal(def('1270_nhstlk' + suffix).native.talent['Bleeding.attack@bleeding_damage'], suffix ? 195 : 130);
  }
});

test('标准房歌者两阶段满层毒雾仅作补伤，命中范围不变，八秒后停止', () => {
  for(const phase of [1,2]) {
    const {w,add,foe}=arena();
    const u=add('enemy_1514_smephi'), v=foe(5), outside=foe(5.01);
    u.standard=true;
    u.phase=phase;
    if (phase===2) u.atk=Math.round(u.atk*1.2);
    u.hp=0;
    phaseTick(w,u,[v,outside],[u],v,()=>false,()=>{});
    const dot=v.afflictions[0];
    assert.equal(dot.stacks,5);
    assert.equal(dot.end,w.tick+80);
    assert.ok(!outside.afflictions);
    for (let i=1;i<=9;i++) {
      w.tick=i*10;
      const before=v.hp;
      advanceDots(w,v);
      assert.equal(before-v.hp,i===9?0:phase===1?91:110);
    }
  }
});

test('歌者叠毒、杜卡雷流血和血雾、轻炮和症结之核火区按秒结算，远端不扣血', () => {
  for (const [id, kind, first] of [
    ['1514_smephi', 'dust', 91], ['1547_blord', 'blood', Math.round(694 * 0.25)],
    ['1547_blord', 'fog', Math.round(694 * 55 / 700 * 2.5 * 1.3)],
    ['10122_uacann', 'fire', 182], ['2150_shchmr', 'fire', 161],
  ]) {
    const { w, add, foe } = arena();
    const u = add('enemy_' + id), v = foe(1), far = foe(8);
    u.hp *= 0.79;
    if (kind === 'blood' || id === '10122_uacann') {
      const payload = { ...u, badBlood: kind === 'blood' };
      landExpansion(w, { payload }, v, u, 0);
    } else {
      if (id === '2150_shchmr') u.phase = 2;
      phaseTick(w, u, [v], [u], v, (world, source, k) => k === kind, () => {});
    }
    const pulse = (t) => {
      w.tick = t;
      advanceDots(w, v);
      advanceAreas(w);
    };
    const afterImpact = v.hp;
    pulse(9);
    assert.equal(v.hp, afterImpact);
    pulse(10);
    assert.equal(afterImpact - v.hp, first, id + '/' + kind);
    assert.equal(far.hp, far.maxHp);
    if (kind === 'dust') {
      u.hp = 1;
      phaseTick(w, u, [v], [u], v, () => false, () => {});
      assert.equal(v.afflictions[0].stacks, 4);
      assert.ok(!far.afflictions);
    }
  }
});
﻿
test('夜刀技能期间敌人不能选中或浮空，结束后可重新索敌', () => {
  const { w, add, foe, step } = arena();
  const u = add('yato2'), v = foe(2);
  step();
  v.range = 7;
  v.cd = 0;
  assert.equal(levitate(w, v, u, 25), false);
  step(u.castUntil - w.tick - 1);
  assert.ok(!v.shot && !v.targetId);
  step();
  assert.equal(v.targetId, u.id);
});

test('煌首次低血或致命伤触发一次急救，锁半血恰好 40 步', () => {
  for (const loss of [0.76, 2]) {
    const { add, step, foe } = arena();
    const u = add('huang'), v = foe(1);
    assert.deepEqual([u.tier, u.role], [4, '突击']);
    step();
    v.atk = Math.ceil(u.maxHp * loss);
    damage(v, u, c, 1, 'TRUE');
    assert.ok(u.hp > u.maxHp / 2);
    assert.equal(u.blazeUntil, 41);
    for (let i = 1; i < 39; i++) {
      step();
      damage(v, u, c, 1, 'TRUE');
      assert.equal(u.hp, Math.ceil(u.maxHp / 2));
    }
    step();
    damage(v, u, c, 1, 'TRUE');
    assert.equal(u.hp, Math.ceil(u.maxHp / 2));
    step();
    damage(v, u, c, 1, 'TRUE');
    assert.ok(u.hp <= 0);
  }
});

test('多名遥高频破泡共用目标抗性，予愿安洁莉娜不能提前重浮，第 80 步再次生效', () => {
  const { w, add, foe, step } = arena();
  const medics = [add('haruka'), add('haruka', -1)], ally = add(soldier, 1), v = foe(2);
  for (const u of medics) Object.assign(u, { castUntil: 500, effectAt: 0, poseUntil: 500 });
  const starts = [];
  for (let i = 0; i <= 80; i++) {
    ally.bubble = { owner: medics[i % 2].id, guard: 0.6 };
    damage(v, ally, c, 1, 'PHYSICAL');
    step();
    if (v.lift?.start === w.tick) starts.push(w.tick);
    if (i === 79) assert.equal(levitate(w, add('aglna2'), v, 120), false);
  }
  assert.deepEqual(starts, [1, 81]);
});

test('天地通明落雷、四向电流、战栗、地面限制与局域边界可重放', () => {
  function run() {
    const { w, add, foe, step, events } = arena();
    const u = add('leizi2'), v = foe(2), splash = foe(2, 1.25), current = foe(4);
    const edge = foe(6.5), far = foe(6.6, 1), air = foe(2, -1);
    air.air = true;
    assert.equal(u.charId, 'char_1043_leizi2');
    assert.equal(u.casting.skillId, 'skchr_leizi2_3');
    assert.deepEqual([u.tier, u.casting.interval, u.casting.active], [5, 29, 240]);
    step(1 + u.casting.windup);
    assert.equal(u.skillShot, w.tick);
    assert.equal(edge.trembleUntil, w.tick + 30);
    assert.ok(v.hp < current.hp && splash.hp < current.hp && edge.hp < edge.maxHp);
    assert.ok(events.some((e) => e.key === 'leizi2_skill_03_hit'));
    assert.equal(w.recruitEffects.filter((e) => e.current).length, 12);
    const hp = current.hp;
    step(12);
    assert.ok(current.hp < hp);
    assert.equal(far.maxHp, far.hp);
    assert.equal(air.maxHp, air.hp);
    step(17);
    assert.equal(u.skillShot, w.tick);
    return w.computeHash();
  }
  assert.equal(run(), run());
});

test('批 E · Q.E.D. 同源刷新、异源取强，过期后降至剩余来源并恢复普攻间隔', () => {
  const { w, add, foe, step } = arena();
  const a = add('closur'), b = add('closur', 0, 1), v = foe(1);
  v.controlResist = 0.5;
  for (const u of [a, b]) u.operation = { shots: 0 };
  const shoot = (u) => recruitShot(w, u, v, [v], w.all);
  shoot(a);
  w.tick = 4;
  shoot(a);
  assert.equal(v.qedSources[a.id].until, 34);
  v.operatorTick = w.tick = 8;
  shoot(b);
  assert.equal(v.qedSlow, 0.12);
  assert.equal(actionInterval(v, 100), 114);
  for (const u of [a, b]) u.stun = 100;
  step(26);
  assert.equal(v.qedSlow, 0.06);
  assert.equal(actionInterval(v, 100), 106);
  step(4);
  assert.equal(actionInterval(v, 100), 100);
  assert.ok(!v.qedSources);
});

test('批 E · 实际普攻在满层迟缓下由 8 步拉长至 20 步，消退后恢复', () => {
  const { w, add, foe, step } = arena();
  const u = add('closur'), v = foe(1);
  u.operation = { shots: 0 };
  v.hitShield = 1;
  for (let i = 0; i < 10; i++) recruitShot(w, u, v, [v], w.all);
  assert.equal(v.qedSlow, 0.6);
  u.stun = 100;
  u.operation = null;
  v.cd = 0;
  v.interval = 8;
  step();
  assert.deepEqual([v.shot, v.cd], [1, 20]);
  step(19);
  assert.equal(v.shot, 1);
  step();
  assert.equal(v.shot, 21);
  step(20);
  assert.deepEqual([v.shot, v.cd], [41, 8]);
  step(8);
  assert.equal(v.shot, 49);
});
