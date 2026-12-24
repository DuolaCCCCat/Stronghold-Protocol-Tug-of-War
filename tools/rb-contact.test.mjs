import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { damage } from '../server/sim_rb/traits.js';
import { attack } from '../server/sim_rb/attacks.js';
import { skillFacts } from '../public/rb/skillFacts.js';
import { skillGauge } from '../public/rb/skillGauge.js';
import { kitDigest } from '../server/sim_rb/stronghold.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json'), units = require('../data/rb_units_all.json');
test('技能详情分别列出初动、持续与回转，不把已包含持续时间的周期当成回转', () => {
  const facts = type => skillFacts(units.find(d => d.eligible && d.casting?.type === type).casting);
  assert.equal(facts('palsy'), '初动 0 秒 · 持续 40 秒 · 回转 40 秒');
  assert.equal(facts('calcification'), '初动 10 秒 · 持续 30 秒 · 回转 80 秒');
  assert.equal(facts('leizi2'), '初动 15 秒 · 持续 24 秒 · 回转 36 秒');
  assert.equal(facts('monstr'), '初动 4 次攻击 · 持续 25 秒 · 回转 15 次攻击');
  assert.equal(facts('phenxi'), '初动 3 秒 · 持续 1.5 秒 · 回转 7 次攻击');
  assert.equal(facts('dawn'), '初动 5 秒 · 回转 50 秒');
  assert.ok(!facts('bind').includes('回转') && !facts('huang').includes('回转'));
  assert.match(facts('ignite'), /3 次充能.*回转 6.5 秒/);
});

const buffs = { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 };
const soldier = units.find((d) => d.id === 'enemy_1002_nsabr');
function march(d, n = 250) {
  const w = new RbWorld(c, [d, soldier]);
  w.all = [];
  w.tick = 70; // later wave, never rely on the wall clock or battle start
  function add(side, unitId, x) {
    w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId, x, y: 0 }], buffs });
    return w.all.at(-1);
  }
  const u = add('BLUE', d.id, -40);
  function step(count = 1) {
    for (let i = 0; i < count; i++) w.stepTick();
  }
  step(n);
  function enemy(dx = 1) {
    const v = add('RED', soldier.id, u.x + dx);
    return Object.assign(v, { y: u.y, speed: 0, hp: 1e7, maxHp: 1e7, cd: 10000 });
  }
  return { w, u, step, enemy };
}
const byFamily = (f) => units.find((d) => d.family === f);

test('霜星冬痕和左手的二阶段减伤只影响物理与法术伤害', () => {
  for (const [id, key, loss] of [['enemy_1510_frstar2', 'stage', 78], ['enemy_1104_lfkght_3', 'phase', 75]]) {
    const { u } = march(units.find(d => d.id === id), 0);
    const hit = { side: 'RED', atk: 100, traits: [] };
    Object.assign(u, { def: 0, res: 0, [key]: 1 });
    assert.equal(damage(hit, u, c, 1, 'PHYSICAL'), 100);
    u[key] = 2;
    for (const type of ['PHYSICAL', 'ARTS']) assert.equal(damage(hit, u, c, 1, type), loss);
    assert.equal(damage(hit, u, c, 1, 'TRUE'), 100);
  }
});

test('全池逐卡空走 25 秒，开场技能不空放、不消耗弹药，接敌只记一次', () => {
  assert.equal(units.length, 415);
  let latched = 0;
  for (const d of units) {
    const { w, u, step, enemy } = march(d);
    assert.ok(!u.castStart && !u.engineCast && !u.channel && !u.spinning && !u.musicEnd &&
      !u.safeEntry && !u.furious && (!u.broodAt || d.id === 'enemy_1321_wdarft') && !u.salvoReady && !u.trampleTicks &&
      !u.hitShield && !u.artsBarrier && !u.engineShield && !u.barrier, d.id);
    if (d.family === '10087') continue;
    assert.deepEqual(u.clocks ?? {}, {}, d.id);
    assert.ok(!w.fields?.length && !w.attacks.length, d.id);
    if (d.nativeAmmo) assert.equal(u.rounds, d.nativeAmmo.initial, d.id);
    if (u.contactTick === undefined) continue;
    latched++;
    assert.equal(u.contactTick, null, d.id);
    const v = enemy();
    step();
    assert.equal(u.contactTick, 321, d.id);
    v.x += 14;
    step();
    v.x = u.x + 1;
    step();
    assert.equal(u.contactTick, 321, d.id);
    assert.ok(!kitDigest(w)?.[0][3].some(([, list]) => list?.some(([left]) => left === Infinity)), d.id);
  }
  assert.equal(latched, 191);
});

test('枯朽萃聚使徒首步出种，空走 25 秒持续召唤，接敌与脱战不重置', () => {
  const { w, u, step, enemy } = march(byFamily('1321'), 0);
  const count = () => w.all.filter((v) => v.seed).length;
  for (let i = 0; i < 250; i++) {
    step();
    assert.equal(count(), 3 * (1 + Math.floor(i / 75)), 'tick ' + w.tick);
  }
  const due = u.broodAt;
  const v = enemy();
  step();
  w.all = w.all.filter((unit) => unit !== v);
  step();
  assert.equal(u.broodAt, due);
  step(due - w.tick);
  assert.equal(u.leaderPose.until, 371);
  step(8);
  const before = count();
  step();
  assert.equal(count(), before + 3);
});

test('三种接敌保护有完整 30 步，远处首次受击立即受保护，友方和地块损血不启动', () => {
  for (const family of ['1157', '1508', '2006']) {
    const { u, w, step, enemy } = march(byFamily(family));
    const v = enemy(12);
    u.hp--;
    step();
    damage({ ...v, side: u.side, atk: 1 }, u, c, 1, 'TRUE');
    assert.equal(u.contactTick, null);
    const hp = u.hp;
    damage(v, u, c, 1, 'TRUE');
    assert.equal(u.contactTick, w.tick);
    assert.equal(u.hp, hp);
    assert.equal(u.safeEntry, w.tick + 30);
    step(29);
    assert.ok(u.invulnerable);
    assert.equal(!!u.immuneDebuffs, family === '1157');
    step();
    assert.ok(!u.invulnerable && !u.immuneDebuffs);
    damage(v, u, c, 1, 'TRUE');
    assert.ok(u.hp < hp);
  }
});

test('首击前结算原生屏障、次数盾和反伤，沉郁变奏完整 8 秒', () => {
  for (const family of ['1249', '10127', '1509', '1511', '2008', '1377', '10210']) {
    const { u, enemy, step, w } = march(byFamily(family));
    const v = enemy(12);
    v.atk = 1;
    damage(v, u, c, 1, 'ARTS');
    assert.equal(u.contactTick, w.tick, family);
    assert.equal(u.hp, u.maxHp, family);
    if (family === '1377') {
      assert.equal(u.hitShield, 4);
      step(79);
      assert.equal(u.hitShield, 4);
      assert.equal(u.atk, Math.round(u.origin.atk * 1.5));
      step();
      assert.equal(u.hitShield, 0);
      assert.equal(u.atk, u.origin.atk);
    }
  }
});

test('首次攻击兜底、扩展射程、不可见目标和原生延时技能', () => {
  const { u, enemy, w } = march(byFamily('10123'));
  attack(w, u, enemy(3), 1, false);
  assert.equal(u.salvoReady, w.tick + 49);
  for (const [family, ticks, fired] of [
    ['10116', 60, (a) => a.spinning],
    ['10077', 20, (a) => a.clocks.spawn],
    ['1217', 50, (a) => a.rounds < a.ammoMax],
    ['8010', 10, (a) => a.hitShield],
    ['2126', 200, (a) => a.body],
  ]) {
    const r = march(byFamily(family));
    const v = r.enemy();
    v.hidden = true;
    r.step();
    assert.equal(r.u.contactTick, null, family);
    Object.assign(v, { x: r.u.x + 1, y: r.u.y, hidden: false });
    r.step(ticks - 1);
    assert.ok(!fired(r.u), family);
    r.step();
    assert.ok(fired(r.u), family);
  }
});

test('节日爵士乐手行军后仍需接敌，1 秒初动后完成出手，半秒后首次灼燃', () => {
  const { u, step, enemy } = march(byFamily('10034'));
  const song = u.engine.skills.find(s => s.prefabKey === 'fire');
  assert.deepEqual([song.initCooldown, song.cooldown], [1, 5]);
  const target = enemy(0.9);
  step(9);
  assert.ok(!u.engineCast);
  for (let i = 0; i < 5 && !u.engineCast; i++) step();
  assert.equal(u.engineCast, 'fire');
  step(4);
  assert.ok(!target.elem?.value);
  step();
  assert.equal(target.elem?.value, u.atk * 0.1);
});

test('煌从接敌步暖机 15 秒，治疗在满血接敌时继续保留技能', () => {
  const r = march(units.find((d) => d.casting?.type === 'huang'));
  const target = r.enemy(2);
  r.step();
  target.x = 46; // The warm-up continues through disengagement without a basic attack in flight.
  r.step(148);
  assert.equal(r.u.contactTick, 321);
  assert.ok(!r.u.castStart);
  r.step();
  assert.equal(r.u.castStart, r.w.tick);
  for (const type of ['haruka', 'veil']) {
    const { u, enemy, step } = march(units.find((d) => d.casting?.type === type), 500);
    u.hp -= 300;
    step(5);
    assert.ok(!u.castStart, type);
    u.hp = u.maxHp;
    enemy();
    if (type === 'veil') assert.equal(skillGauge(u, 575).sp, 0);
    step(type === 'veil' ? 201 : 5);
    assert.ok(!u.castStart, type);
    u.hp -= 300;
    step(u.cd || 1);
    assert.ok(u.castStart, type);
  }
});

test('钙质化行军保留 70 技力，初动接敌起算，移动施法并在脱战后完整持续', () => {
  const { w, u, enemy, step } = march(units.find(d => d.id === 'rb_op_demkni'));
  assert.equal(u.casting.skillId, 'skchr_demkni_3');
  assert.equal(skillGauge(u, w.tick).sp, 700);
  const foe = enemy(2);
  step(100);
  assert.equal(u.castStart, undefined);
  foe.x = u.x + 2.8;
  const x = u.x;
  step();
  assert.equal(u.castStart, u.contactTick + 100);
  assert.ok(u.x > x && !u.rooted);
  foe.hp = 0;
  u.maxHp = 20000;
  u.hp = 1000;
  step(7);
  assert.equal(w.tick, u.effectAt);
  assert.ok(u.moving && u.x > x);
  step(299);
  assert.equal(u.hp, 1000 + Math.round(u.atk * 0.35) * 30);
  assert.equal(u.castUntil, w.tick + 1);
  step();
  assert.equal(u.castReady, w.tick + 800);
  assert.equal(skillGauge(u, w.tick).sp, 0);
});

test('塑料及呼啸骑士团空走不耗护甲，接敌首帧生效、脱战到期且不重置', () => {
  for (const d of units.filter((v) => v.family === '1101')) {
    const { w, u, step, enemy } = march(d);
    const ticks = d.id.endsWith('_3') ? 600 : 300;
    const panel = () => [u.def, u.res];
    assert.deepEqual(panel(), [d.def, d.res]);
    assert.equal(u.armorEnd, undefined);
    const v = enemy(2);
    step();
    assert.equal(u.armorEnd, w.tick + ticks);
    v.hp = 0;
    step(ticks - 1);
    assert.deepEqual(panel(), [d.def + 300, d.res + 35]);
    step();
    assert.deepEqual(panel(), [d.def, d.res]);
    enemy();
    step();
    assert.equal(u.armorEnd, 0);
  }
});

test('司霆惊蛰行军回技但不蓄力，满技力继续飞行，接敌即落地', () => {
  const { w, u, enemy, step } = march(units.find((v) => v.id === 'rb_op_leizi2'), 0);
  const x = u.x;
  step(75);
  assert.equal(skillGauge(u, w.tick).sp, 285);
  step(75);
  assert.equal(skillGauge(u, w.tick).sp, 360);
  step(100);
  assert.ok(u.x > x && u.air && !u.shot && !u.stormCharge && !u.operation);
  assert.equal(u.contactTick, null);
  enemy(6.5);
  step();
  assert.equal(u.castStart, w.tick);
  assert.equal(u.air, false);
  assert.equal(u.range, 6.5);
  step(244);
  assert.ok(u.operation);
  step();
  assert.ok(!u.operation && u.air && !u.stormCharge);
});

test('机械之心空走不召唤，首次接敌才建立生命链接', () => {
  const { w, u, step, enemy } = march(byFamily('8010'));
  assert.equal(w.all.length, 1);
  assert.ok(!u.paired && !u.hitShield);
  enemy(4);
  step();
  assert.ok(w.all.some((v) => v.id === u.paired && v.name === '结构性原理'));
});

test('两种圣堂剑士在无敌军行进 25 秒时已永久强化四次', () => {
  for (const d of units.filter((u) => u.family === '10087')) {
    const { u } = march(d);
    assert.equal(u.contactTick, undefined);
    assert.equal(u.rounds, d.nativeAmmo.initial - 4);
    assert.ok(u.atk > d.atk && u.speed > d.speed);
  }
});

test('菲亚梅塔空走不计初动，接敌三秒后开技，脱战不重置并恢复七击回转', () => {
  const { u, w, enemy, step } = march(units.find((d) => d.id === 'rb_op_phenxi'));
  assert.ok(!u.castStart && !u.shieldSp);
  const v = enemy(4);
  step();
  v.x = u.x + 18;
  step(29);
  assert.ok(!u.castStart);
  v.x = u.x + 4;
  step();
  assert.equal(u.castStart, u.contactTick + 30);
  const start = u.castStart;
  for (let i = 0; i < 250 && u.shieldSp < 7; i++) step();
  assert.equal(u.shieldSp, 7);
  assert.equal(u.castStart, start);
  step(u.cd);
  assert.equal(u.castStart, w.tick);
  assert.equal(u.shieldSp, 0);
});

test('司霆惊蛰提前接敌，脱战持续回技，第二轮按 36 秒回复', () => {
  const { w, u, enemy, step } = march(units.find((d) => d.id === 'rb_op_leizi2'), 0);
  u.speed = 0;
  const sp = () => skillGauge(u, w.tick).sp;
  assert.equal(sp(), 210);
  const v = enemy(3);
  step();
  assert.equal(sp(), 211);
  assert.equal(u.stormCharge, 1);
  v.x += 4;
  step(149);
  assert.equal(u.stormCharge, 150);
  assert.equal(sp(), 360);
  assert.ok(!u.castStart);
  v.x -= 4;
  step();
  assert.equal(u.castStart, w.tick);
  step(u.castUntil - w.tick);
  assert.equal(sp(), 0);
  v.x += 4;
  step(180);
  assert.equal(sp(), 180);
  step(180);
  assert.equal(sp(), 360);
});

test('司霆惊蛰仅在技能期间输出，结束后完整回转并再次开技', () => {
  const { w, u, enemy, step } = march(units.find((d) => d.id === 'rb_op_leizi2'), 0);
  const v = enemy(3);
  assert.deepEqual([u.role, u.tier], ['突击', 5]);
  assert.ok(u.maxHp > 2363 && u.atk > 320);
  step(149);
  assert.ok(!u.shot && v.hp === v.maxHp);
  step();
  const start = u.castStart;
  step(u.castUntil - w.tick);
  const hp = v.hp;
  assert.ok(hp < v.maxHp && u.air);
  step(u.castReady - w.tick - 1);
  assert.equal(v.hp, hp);
  assert.equal(u.castStart, start);
  step();
  assert.equal(u.castStart, w.tick);
  assert.ok(!u.air);
});
