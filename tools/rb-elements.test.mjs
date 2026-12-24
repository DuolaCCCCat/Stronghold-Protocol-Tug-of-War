import { damage } from '../server/sim_rb/traits.js';
import { elementSources } from './rb-element-sources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { damageSource, inheritCredit } from '../server/sim_rb/combatStats.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { applyElement, effectiveAtk, healElement } from '../server/sim_rb/element.js';
import { levitate } from '../server/sim_rb/levitate.js';
import { ready } from '../server/sim_rb/skills.js';
import { combatPose, normalMotion, skillPose } from '../public/rb/skillPose.js';

const require = createRequire(import.meta.url);
const config = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json').filter((u) => u.eligible);
const capacity = config.sim.elementGaugeMax;
const partial = 0.8 * capacity;
const byName = new Map(units.map((d) => [d.name, d]));
const sources = Object.fromEntries(Object.entries(elementSources).map(([type, ids]) =>
  [type, ids.map((id) => units.find((u) => u.id === id).name).join(' ')]));

function spawn(w, name, side, x, y = 0) {
  w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4,
    buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
    spawns: [{ unitId: byName.get(name).id, x, y }] });
  const u = w.all.at(-1);
  u.hp = u.maxHp = 1000000;
  return u;
}
function arena(name, distance = 0.89) {
  const w = new RbWorld(config, units, 1);
  w.all = [];
  const u = spawn(w, name, 'BLUE', 0);
  const v = spawn(w, '维什戴尔', 'RED', distance);
  // Stationary operator with no skill. Keep class, targetability and real attacks.
  Object.assign(v, { atk: u.stabStep ? 180000 : 1, def: 0, res: 0, speed: 0, radius: 0.3, casting: null });
  return { w, u, v };
}
function triggerWall(w, u, v) {
  if (u.casting?.type !== 'yu') return;
  w.stepTick();
  v.x = u.x + 2;
  damage(u, v, w.c);
}
function step(w, n) {
  for (let i = 0; i < n; i++) w.stepTick();
}
function repeat(run) {
  const result = run();
  assert.deepEqual(run(), result);
  console.log(result);
}

test('水遁忍者：体积相交、空中与圈外过滤、停止普攻、每秒一次、牵引中断', () => repeat(() => {
  const { w, u, v } = arena('水遁忍者', 1.08);
  const nearby = [v, ...[[0, 0.91], [0, -0.8], [-1.6, 0]].map(([x, y]) => {
    const a = spawn(w, units[0].name, 'RED', x, y);
    Object.assign(a, { atk: 1, speed: 0, radius: 0.3, def: 0 });
    return a;
  })];
  nearby[2].air = true;
  let normal = 0, fx = 0;
  w.onLaunch = (a) => { if (a === u && w.tick >= 60) normal++; };
  w.onNativeFx = (kind, p) => { if (kind === 'pulse' && p.kind === 'spin') fx++; };
  step(w, 60);
  assert.equal(u.spinning, true);
  const before = nearby.map((a) => a.hp);
  step(w, 30);
  const losses = nearby.map((a, i) => before[i] - a.hp);
  const threePulses = 3 * Math.round(byName.get(u.name).atk * 1.2);
  assert.deepEqual(losses, [threePulses, threePulses, 0, 0]);
  assert.equal(normal, 0);
  assert.equal(fx, 3);
  const hash = w.computeHash();
  u.stun = 10;
  step(w, 10);
  assert.equal(fx, 3);
  u.tow = { x: -1, y: 0, until: w.tick + 5 };
  step(w, 1);
  assert.equal(u.spinning, false);
  return { name: u.name, losses, normal, fx, hash };
}));

test('RB 各类损伤跨越阈值时只结算缺口，爆发锁定期间不重复积累', () => {
  assert.equal(capacity, 500);
  for (const type of Object.keys(elementSources)) {
    const { w, u, v } = arena('控潮术师');
    for (const target of [u, v]) {
      assert.equal(applyElement(w, target, type, capacity - 1), capacity - 1);
      assert.equal(target.elem.value, capacity - 1);
      assert.equal(applyElement(w, target, type, 100), 1);
      assert.deepEqual(target.gauges, {});
      assert.ok(target.elem.until > w.tick);
      assert.equal(applyElement(w, target, type, capacity * 2), 0);
    }
  }
});

test('神经爆条立即取消干员与敌人的普攻前摇，净化后不补发，已离手的弹体仍命中', () => {
  for (const name of ['弩手', '维什戴尔']) {
    const { w, u, v } = arena(name, 2.5);
    u.casting = null;
    v.cd = 999;
    step(w, 1);
    assert.ok(normalMotion(u, w.tick, false));
    const shot = w.attacks.find((a) => a.source === u.id);
    assert.ok(shot && !shot.payload);
    applyElement(w, u, 'neural', capacity - 1, v);
    assert.ok(normalMotion(u, w.tick, false));
    applyElement(w, u, 'nervous', 1, v);
    assert.equal(u.stun, name === '弩手' ? 1 : 100);
    assert.equal(u.cd, 0);
    assert.ok(!u.shot && !u.targetId && !normalMotion(u, w.tick, false));
    assert.equal(w.attacks.length, 0);
    u.stun = 0;
    u.cd = 999;
    step(w, 12);
    assert.equal(v.hp, v.maxHp);
  }
  const { w, u, v } = arena('弩手', 3);
  v.cd = 999;
  step(w, 1 + u.windupTicks);
  const arrow = w.attacks.find((a) => a.payload);
  assert.ok(arrow);
  applyElement(w, u, 'neural', capacity, v);
  assert.ok(w.attacks.includes(arrow));
  step(w, arrow.flight);
  assert.ok(v.hp < v.maxHp);
});

test('同一步先命中的神经弹体打断待发普攻，不能在动作阶段继续攻击', () => {
  const w = new RbWorld(config, units, 1);
  w.all = [];
  const u = spawn(w, '首言者', 'BLUE', 0);
  const v = spawn(w, '弩手', 'RED', 3);
  v.cd = 999;
  applyElement(w, v, 'neural', capacity - 1, u);
  let fired = 0;
  w.onLaunch = (source) => { if (source === v) fired++; };
  step(w, u.windupTicks + 1);
  const shot = w.attacks.find((a) => a.source === u.id && a.payload);
  assert.ok(shot && shot.flight > 1);
  v.cd = 0;
  v.windupTicks = shot.flight - 1;
  step(w, 1);
  const reply = w.attacks.find((a) => a.source === v.id);
  assert.equal(reply.release, w.tick + shot.flight);
  step(w, shot.flight);
  assert.equal(v.elem.type, 'neural');
  assert.ok(v.elem.until > w.tick && !v.shot && !v.cd);
  assert.equal(fired, 0);
});

test('神经爆条在释放前一步打断烛骑士、散华学徒与持续引导，旧技能不再结算', () => {
  for (const name of ['烛骑士薇薇安娜', '散华骑士团学徒', '首言者']) {
    const { w, u, v } = arena(name, 2);
    u.cd = v.cd = 999;
    const s = u.adapted.skills.ChargeAttack ?? u.adapted.skills.Spear;
    w.stepTick();
    w.tick = s.first - 1;
    step(w, 1);
    const end = u.channel.end;
    step(w, name === '首言者' ? 3 : end - w.tick - 1);
    assert.ok(combatPose(u, w.tick) && u.channel);
    const hp = v.hp;
    applyElement(w, u, 'neural', capacity, v);
    assert.ok(u.stun && !u.channel && !combatPose(u, w.tick));
    assert.equal(u.palsy, 3);
    if (u.family === '1184') assert.equal(u.revealUntil, w.tick);
    u.cd = 999;
    step(w, end - w.tick + 3);
    assert.equal(v.hp, hp);
    if (u.family === '1184') assert.equal(u.visible, false);
  }
});

test('神经爆条取消束缚术引导与目标束缚，不延长其他技能冷却', () => {
  const { w, u, v } = arena('萨卡兹术师', 2);
  v.cd = 999;
  step(w, 1);
  const readyAt = u.castReady;
  assert.ok(v.bound > w.tick && u.focus && combatPose(u, w.tick));
  applyElement(w, u, 'neural', capacity, v);
  assert.ok(!v.bound && !u.focus && !combatPose(u, w.tick));
  assert.equal(u.castReady, readyAt);
  assert.equal(u.castUntil, w.tick);
  u.cd = 999;
  step(w, 50);
  assert.equal(v.hp, v.maxHp);
});

test('神经爆条取消原生蓄力与引导的延迟结算和动作，眩晕结束后仍不触发', () => {
  for (const name of ['腐败骑士', '萨卡兹王庭军精锐术师', '节日爵士乐手', '乌顶巨角卢鲁']) {
    const { w, u, v } = arena(name);
    v.cd = 999;
    for (let i = 0; i < 120 && !u.enginePose; i++) w.stepTick();
    assert.ok(u.enginePose && u.engineRoot, name);
    const hp = v.hp;
    applyElement(w, u, 'neural', capacity, v);
    assert.ok(!combatPose(u, w.tick) && !u.enginePose);
    u.cd = 999;
    step(w, name === '乌顶巨角卢鲁' ? 85 : 25);
    assert.equal(v.hp, hp, name);
    assert.ok(!u.engineRoot && !u.enginePose, name);
  }
});

test('410 条入池记录，逐个验证元素损伤来源', () => {
  assert.equal(units.length, 410);
  assert.equal(units.filter((d) => d.charId).length, 29);
  const enemies = require('../.cache/gamedata/levels/enemydata/enemy_database.json').enemies;
  const handbook = require('../.cache/gamedata/excel/enemy_handbook_table.json').enemyData;
  const characters = require('../.cache/gamedata/excel/character_table.json');
  const skills = require('../.cache/gamedata/excel/skill_table.json');
  const originals = require('../data/enemies.json');
  const raw = new Map(enemies.map((e) => [e.Key, e.Value]));
  const names = new Set(Object.values(sources).flatMap((s) => s.split(' ')));
  const exceptions = new Set(['寻险水手', '深池逐火战士', '深池逐火精锐战士', '深池逐火护卫', '深池逐火精锐护卫',
    '深池伙友卫队', '深池伙友卫队精英', '萨卡兹子裔改装补给车', '曼弗雷德', '真言', '纯烬艾雅法拉', '烛煌']);
  for (const d of units) {
    const data = d.charId ? [characters[d.charId], skills[d.casting.skillId]] :
      [raw.get(d.id), handbook[d.id]?.abilityList, originals[d.id]];
    assert.ok(data[0], d.name);
    if (/ep_damage|epdamage(?!Resistance)|water_element|损伤|元素伤害|灼燃|凋亡|神经损伤|侵蚀损伤/i.test(JSON.stringify(data)))
      assert.ok(names.has(d.name) || exceptions.has(d.name), d.name);
  }
  assert.equal(names.size, 47);
  assert.ok(!names.has('烛煌'));
  for (const [type, list] of Object.entries(sources)) {
    for (const name of list.split(' ')) {
      const { w, u, v } = arena(name);
      triggerWall(w, u, v);
      if (u.family === '2080') u.hp = 0;
      for (let i = 0; i < 150 && !v.elem; i++) w.stepTick();
      assert.equal(v.elem?.type, type, name);
      assert.ok(v.elem.value > 0 || v.elem.until > w.tick, name);
      if (name === '塔露拉') assert.equal(v.elem.value, byName.get(name).atk * 0.13);
      if (name === '元核孽生者') assert.equal(v.elem.value, byName.get(name).atk * 0.1);
    }
  }
});

for (const [type, name, expected] of [
  ['burn', '节日爵士乐手', 1080],
  ['neural', '绯红歌伶', 1000],
  ['apoptosis', '萨卡兹王庭军战士', 1500],
  ['erosion', '控潮术师', 1150],
]) test(name + '：从零自然累积、爆发、紫条、全系锁定、解锁和哈希', () => repeat(() => {
  const { w, u, v } = arena(name, 1.19);
  v.res = type === 'burn' ? 30 : 0;
  v.def = type === 'erosion' ? 150 : 0;
  let count = 0, prev = 0, priorHp;
  for (let i = 0; i < 900 && !v.elem?.until; i++) {
    priorHp = v.hp;
    w.stepTick();
    if (!v.elem || v.elem.value === prev) continue;
    count++;
    if (type === 'burn' && count === 1) assert.equal(v.elem.value, u.atk * 0.1);
    prev = v.elem.value;
  }
  assert.equal(v.elem?.type, type);
  assert.equal(v.elem.value, 0);
  assert.equal(v.elem.duration, type === 'apoptosis' ? 150 : 100);
  const burstAt = w.tick, lost = priorHp - v.hp;
  if (type === 'burn') {
    assert.equal(v.burnRes, 20);
    assert.equal(count, Math.ceil(capacity / (u.atk / 10)));
    assert.equal(lost, 1080 + Math.round(u.atk * 0.2 * 0.7));
  }
  if (type === 'erosion') assert.equal(v.eroded, 100);
  if (type === 'neural') assert.ok(v.stun >= 99);
  if (type === 'apoptosis') assert.ok(v.noSp);
  const hash = w.computeHash();
  w.all = [v];
  const start = v.hp;
  step(w, v.elem.duration - 1);
  assert.equal(applyElement(w, v, 'burn', 1000, u), 0);
  step(w, 1);
  if (type === 'apoptosis') assert.equal(start - v.hp, 1500);
  assert.equal(v.elem, null);
  assert.ok(!v.noSp && !v.burnRes);
  const purple = w.stats.summary(w.tick).rows.find((r) => r.unitId === u.unitId).types.ELEMENT;
  assert.equal(purple, expected);
  assert.equal(applyElement(w, v, 'burn', 25, u), 25);
  return { name, count, burstAt, lost, purple, hash, reset: w.computeHash() };
}));

test('47 个实际来源以低阈值引爆，损伤只按扣血计入来源、玩家和阵营', () => {
  for (const [type, ids] of Object.entries(elementSources)) for (const id of ids) {
    const { w, u, v } = arena(units.find((d) => d.id === id).name);
    assert.equal(u.unitId, id);
    w.c = { ...config, sim: { ...config.sim, elementGaugeMax: 1 } };
    w.stats.finalDamage = { BLUE: 0, RED: 0 };
    triggerWall(w, u, v);
    if (u.family === '2080') u.hp = 0;
    for (let i = 0; i < 150 && !v.elem; i++) w.stepTick();
    assert.equal(v.elem?.type, type, id);
    assert.ok(v.elem.until > w.tick, id);
    if (type === 'apoptosis') {
      w.all = [v];
      step(w, v.elem.duration);
    }
    for (const current of [false, true]) {
      const result = w.stats.summary(w.tick, current);
      const row = result.rows.find((r) => r.unitId === id);
      const lost = v.maxHp - v.hp;
      assert.equal(row.types.ELEMENT > 0, type !== 'rampage', id);
      assert.equal(row.damageDealt, lost, id);
      assert.equal(row.damage, Object.values(row.types).reduce((a, b) => a + b), id);
      assert.equal(result.damageDealt, lost, id);
      assert.equal(result.damageBySide.BLUE, lost, id);
      assert.equal(w.stats.finalDamage.BLUE, lost, id);
    }
  }
});

test('爆条优先归给触发者，弹体和召唤继承归属，凋亡在施加者离场后按实际扣血跨波统计', () => {
  const { w, u, v } = arena('弩手');
  const caster = spawn(w, '首言者', 'BLUE', 0);
  const shot = inheritCredit({}, inheritCredit({}, caster));
  assert.equal(damageSource(caster, { unit: u }), caster);
  assert.equal(damageSource({}, { unit: u }, caster), u);
  assert.equal(damageSource(null, null, caster), caster);
  applyElement(w, v, 'necrosis', capacity - 1, u);
  assert.equal(w.stats.summary(0).damageDealt, 0);
  applyElement(w, v, 'apoptosis', 1, { unit: shot });
  w.all = [v];
  step(w, 10);
  const first = w.stats.summary(w.tick);
  assert.equal(first.damageDealt, 100);
  assert.equal(first.rows.find((r) => r.unitId === u.unitId).damageDealt, 0);
  w.stats.beginWave(11);
  v.hp = 47;
  step(w, 10);
  for (const current of [true, false]) {
    const result = w.stats.summary(w.tick, current);
    const row = result.rows.find((r) => r.unitId === caster.unitId);
    assert.equal(row.damageDealt, current ? 47 : 147);
    assert.equal(row.types.ELEMENT, row.damageDealt);
    assert.equal(result.damageBySide.BLUE, row.damageDealt);
  }
});

test('匿名补满仅沿用同一未清空损伤条的最后有效归属，双方阵营独立统计', () => {
  const { w, u, v } = arena('弩手');
  applyElement(w, v, 'burn', 100, u);
  applyElement(w, v, 'burn', capacity);
  applyElement(w, u, 'neural', capacity, v);
  const result = w.stats.summary(0);
  assert.equal(result.damageDealt, v.maxHp - v.hp);
  assert.deepEqual(result.damageBySide, { BLUE: v.maxHp - v.hp, RED: u.maxHp - u.hp });
  for (const clear of [false, true]) {
    const { w, u, v } = arena('弩手');
    applyElement(w, v, 'burn', 100, u);
    if (clear) healElement(v, 100);
    applyElement(w, v, clear ? 'burn' : 'neural', capacity);
    assert.ok(v.hp < v.maxHp);
    assert.equal(w.stats.summary(0).damageDealt, 0);
  }
});

test('单条损伤清空后匿名分段重建不继承旧来源，另一条保留归属', () => {
  for (const type of ['burn', 'neural']) {
    const { w, u, v } = arena('弩手');
    applyElement(w, v, 'burn', 100, u);
    applyElement(w, v, 'neural', 200, u);
    healElement(v, 100);
    applyElement(w, v, 'burn', 50);
    applyElement(w, v, type, capacity);
    assert.ok(v.hp < v.maxHp);
    assert.equal(w.stats.summary(0).damageDealt, type === 'burn' ? 0 : v.maxHp - v.hp);
  }
});

test('敌人模板、首领阈值、凋亡虚弱恢复、叠加减防、铳免疫', () => {
  for (const [type, expected] of [['burn', 1200], ['neural', 1000], ['erosion', 1200], ['apoptosis', 1500]]) {
    const w = new RbWorld(config, units, 1);
    const u = spawn(w, '克莱门莎', 'BLUE', 0);
    const v = spawn(w, units[0].name, 'RED', 1);
    const gun = w.all.find((a) => a.kind === 'statue');
    assert.equal(applyElement(w, gun, type, 1000, u), 0);
    assert.ok(!gun.elem);
    w.all = [v];
    v.leader = 'test';
    applyElement(w, v, type, 1000, u);
    delete v.leader;
    if (type === 'apoptosis') assert.equal(effectiveAtk(v), v.atk / 2);
    if (type === 'neural') assert.equal(v.palsy, 3);
    if (type === 'erosion') assert.equal(v.elem.duration, 80);
    step(w, v.elem.duration);
    assert.equal(effectiveAtk(v), v.atk);
    assert.equal(v.maxHp - v.hp, expected);
    assert.equal(w.stats.summary(w.tick).damage, expected);
    if (type === 'erosion') {
      applyElement(w, v, type, 1000, u);
      assert.equal(v.eroded, 240);
    }
  }
});

test('多槽并行、同值优先级、治疗、凋亡阻回与扣技力', () => {
  const { w, u, v } = arena('萨卡兹王庭军战士');
  w.all = [v];
  applyElement(w, v, 'burn', 480, u);
  applyElement(w, v, 'nervous', 480, u);
  assert.equal(v.elem.type, 'neural');
  healElement(v, 80);
  assert.equal(v.elem.value, 400);
  v.casting = byName.get('维什戴尔').casting;
  v.castReady = 100;
  applyElement(w, v, 'necrosis', 1000, u);
  assert.deepEqual(v.gauges, {});
  assert.equal(ready(v, 100), false);
  step(w, 150);
  assert.equal(v.castReady, 400);
  assert.equal(v.hp, v.maxHp - 1500);
});

test('漩涡在防线前能命中铳，免疫规则保留', () => {
  const w = new RbWorld(config, units, 1);
  const gun = w.all.find((a) => a.kind === 'statue' && a.side === 'RED');
  w.all = [gun];
  const u = spawn(w, '水遁忍者', 'BLUE', gun.x - gun.radius - 0.75);
  step(w, 100);
  const hp = gun.hp;
  step(w, 10);
  assert.equal(hp - gun.hp, Math.round(u.atk * 1.2 - gun.def));
  assert.equal(applyElement(w, gun, 'erosion', 1000, u), 0);
});

test('纯烬艾雅法拉：满血治疗、持续回复及元素减免', () => {
  const { w, u, v } = arena('纯烬艾雅法拉');
  v.side = u.side;
  applyElement(w, v, 'burn', 450);
  step(w, 1);
  assert.equal(v.elem.value, 450 - u.atk * 0.5);
  applyElement(w, v, 'neural', 100);
  assert.equal(v.gauges.neural, 88);
  assert.equal(v.elem.type, 'burn');
  v.hp -= 1000;
  const hp = v.hp;
  step(w, 10);
  assert.equal(v.elem.value, 450 - u.atk * 0.5 - u.atk * 0.05);
  assert.equal(v.hp, hp + Math.round(Math.round(u.atk * 0.1) * config.sim.healingCurve.soloMultiplier));
});

test('纯烬 S2 接敌后充能、瞬时群疗和元素回复，六格边界与共享屏障', () => {
  const { w, u, v } = arena('纯烬艾雅法拉', 4);
  v.side = u.side;
  const other = spawn(w, '维什戴尔', 'BLUE', -6);
  const far = spawn(w, '维什戴尔', 'BLUE', 6.01);
  const foe = spawn(w, '维什戴尔', 'RED', -3);
  for (const a of [v, other, far, foe]) Object.assign(a, { casting: null, speed: 0, cd: 9999 });
  u.speed = 0;
  step(w, 1);
  assert.equal(u.contactTick, 1);
  assert.equal(u.castReady, 201);
  foe.hp = 0;
  step(w, 199);
  assert.equal(u.castStart, undefined);
  for (const a of [v, other, far]) {
    applyElement(w, a, 'burn', partial);
    a.hp -= 3000;
  }
  const shots = [], effects = [];
  w.onLaunch = (src, to, event) => shots.push([src.id, to.id, event]);
  w.onNativeFx = (_, p) => effects.push(p);
  step(w, 1);
  assert.equal(u.slot, 2);
  assert.equal(u.casting.skillId, 'skchr_agoat2_2');
  assert.equal(skillPose(u, w.tick).clip, 'Skill_2');
  assert.equal(u.castReady, 401);
  assert.deepEqual(shots, [[u.id, u.id, 'skill']]);
  assert.equal(effects.filter(e => e.key === 'agoat2_skill_02_hit_01').length, 3);
  for (const a of [v, other]) {
    assert.equal(a.hp, a.maxHp - 3000 + Math.round(u.atk * config.sim.healingCurve.soloMultiplier));
    assert.equal(a.elem.value, partial - u.atk * 0.5);
  }
  assert.deepEqual([far.hp, far.elem.value], [far.maxHp - 3000, partial]);
  assert.deepEqual(u.veil, { pool: 9 * u.atk, until: 401 });
  assert.equal(applyElement(w, far, 'neural', 50), 50);
  assert.equal(applyElement(w, v, 'neural', 400), 0);
  assert.equal(applyElement(w, other, 'neural', 9 * u.atk - 350), 50);
  assert.equal(u.veil.pool, 0);
  assert.equal(applyElement(w, v, 'neural', 40), 40);
});

test('纯烬 S2 屏障移动、减免后吸收、同源刷新、脱战完整持续和重放', () => {
  const { w, u, v } = arena('纯烬艾雅法拉', 1);
  v.side = u.side;
  Object.assign(u, { contactTick: 0, castReady: 1, speed: 0 });
  v.hp -= 5000;
  step(w, 1);
  applyElement(w, v, 'neural', 100);
  assert.equal(u.veil.pool, 9 * u.atk - 88);
  u.x = -6;
  assert.equal(applyElement(w, v, 'burn', 100), 88);
  u.x = 0;
  const replay = Object.assign(new RbWorld(config, units), JSON.parse(JSON.stringify(w)));
  step(w, 1);
  step(replay, 1);
  assert.equal(replay.computeHash(), w.computeHash());
  w.tick = 200;
  assert.equal(applyElement(w, v, 'neural', 100), 0);
  w.tick = 201;
  assert.equal(applyElement(w, v, 'neural', 100), 88);
  u.poseUntil = 0;
  u.cd = 0;
  step(w, 1);
  assert.equal(u.veil.pool, 9 * u.atk);
});

test('真言对神经爆发的麻痹触发元素伤害，但其 S3 不直接积累损伤', () => {
  const w = new RbWorld(config, units, 1);
  w.all = [];
  const u = spawn(w, '真言', 'BLUE', 0);
  const v = spawn(w, units[0].name, 'RED', 0.8);
  u.castReady = 100;
  applyElement(w, v, 'neural', 1000);
  step(w, 1);
  assert.equal(w.stats.summary(w.tick).rows[0].types.ELEMENT, Math.round(u.atk * u.palsyTalent.atk_scale));
  assert.equal(v.hp, v.maxHp - 1000 - Math.round(u.atk * u.palsyTalent.atk_scale));
  step(w, 140);
  assert.ok(u.castStart && !v.elem);
});

test('塔露拉：其他来源灼燃爆发后的足迹可给邻近地面目标累积灼燃', () => {
  const { w, u, v } = arena('塔露拉');
  u.x = -4;
  const other = spawn(w, '弩手', 'RED', 1.2, 0.3);
  v.y = -0.36;
  other.speed = 0;
  other.res = 0;
  applyElement(w, v, 'burn', 1000);
  step(w, 4);
  assert.equal(other.elem?.value, Math.round(u.atk * 0.75) * 0.13);
  assert.equal(other.maxHp - other.hp, Math.round(u.atk * 0.75));
});

test('五格外的元素爆发不触发塔露拉足迹或真言天赋', () => {
  for (const [name, type] of [['塔露拉', 'burn'], ['真言', 'neural']]) {
    const w = new RbWorld(config, units, 1);
    w.all = [];
    const u = spawn(w, name, 'BLUE', 0);
    const v = spawn(w, units[0].name, 'RED', 5.1);
    u.speed = 0;
    u.castReady = 500;
    v.range = 6;
    v.speed = 0;
    applyElement(w, v, type, 1000);
    assert.ok(!u.trails?.length);
    step(w, 1);
    if (type === 'neural') assert.deepEqual([v.palsy, v.hp], [2, v.maxHp - 1000]);
    assert.ok(!w.stats.summary(w.tick).rows.some((row) => row.types.ELEMENT));
  }
});
﻿
test('浮空挂起敌方蓄力和持续引导，落地后原读条继续并且结算命中', () => {
  for (const name of ['烛骑士薇薇安娜', '散华骑士团学徒', '首言者']) {
    const { w, u, v } = arena(name, 2);
    u.cd = v.cd = 999;
    const s = u.adapted.skills.ChargeAttack ?? u.adapted.skills.Spear;
    w.stepTick();
    w.tick = s.first - 1;
    step(w, 3);
    const channel = u.channel, { start, end } = channel, hp = v.hp;
    assert.ok(levitate(w, v, u, 25), name);
    const pause = u.lift.until - w.tick;
    step(w, pause - 1);
    assert.equal(v.hp, hp);
    assert.ok(combatPose(u, w.tick));
    assert.equal(u.channel, channel);
    step(w, 1);
    assert.deepEqual([channel.start, channel.end], [start + pause, end + pause]);
    step(w, channel.end - w.tick);
    assert.ok(v.hp < hp && !u.channel, name);
  }
});

test('原生引导在浮空期间不触发定时伤害，落地恢复，束缚目标同步顺延', () => {
  for (const name of ['节日爵士乐手', '萨卡兹王庭军精锐术师', '萨卡兹术师']) {
    const { w, u, v } = arena(name);
    v.cd = 999;
    for (let i = 0; i < 120 && !combatPose(u, w.tick); i++) w.stepTick();
    assert.ok(combatPose(u, w.tick), name);
    const hp = v.hp, bound = v.bound;
    assert.ok(levitate(w, v, u, 25), name);
    const pause = u.lift.until - w.tick;
    step(w, pause - 1);
    assert.equal(v.hp, hp, name);
    assert.ok(combatPose(u, w.tick), name);
    if (bound) assert.equal(v.bound, bound + pause - 1);
    step(w, 25);
    assert.ok(v.hp < hp, name);
  }
});

test('两类受击模板的四种爆发基础总伤均介于 1000 与 2000 之间', () => {
  for (const modelId of ['enemy_1002_nsabr', 'char_017_huang']) {
    for (const [type, total] of Object.entries({ neural: 1000, burn: 1200, erosion: 1200, apoptosis: 1500 })) {
      const { w, u, v } = arena('弩手');
      Object.assign(v, { modelId, def: 0, res: 0, epDamageResistance: 0 });
      w.all = [v];
      const start = v.hp;
      applyElement(w, v, type, 500, u);
      step(w, v.elem.duration);
      const loss = start - v.hp;
      assert.equal(loss, total, modelId + '/' + type);
      assert.ok(loss >= 1000 && loss <= 2000);
    }
  }
});
