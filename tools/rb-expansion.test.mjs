import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CombatStats, recordLoss } from '../server/sim_rb/combatStats.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { combatPose } from '../public/rb/skillPose.js';
import { attack, resolveAttacks } from '../server/sim_rb/attacks.js';
import { occupiesSpace } from '../server/sim_rb/collision.js';
import { observeCombat } from './rb-samples.mjs';
import { summon } from '../server/sim_rb/expansionEffects.js';
import { damage } from '../server/sim_rb/traits.js';
import { applyElement, effectiveAtk } from '../server/sim_rb/element.js';
import { mitigation, releaseExpansion } from '../server/sim_rb/expansionCombat.js';
import { actionInterval } from '../server/sim_rb/nativeEnemy.js';
import { hasAttackFx, attackKind } from '../public/rb/attackFx.js';
import { readSkeleton } from './rb-geometry.mjs';
import { existsSync } from 'node:fs';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const defs = require('../data/rb_units_all.json').filter((u) => u.eligible);
const selected = require('../data/rb_enemy_selection.json').enemies;
const additions = defs.filter((u) => u.adapted);
const soldier = require('../data/rb_units_all.json').find((d) => d.name === '士兵');
const def = (family) => additions.find((d) => d.family === family);
const clips = new Map();
function verifyClips(u) {
  if (!u.adapted && !u.parentId && !u.summonFx) return;
  if (!clips.has(u.skel)) {
    const data = readSkeleton(u.skel);
    clips.set(u.skel, new Set(data.animations.filter((a) => a.duration > 0).map((a) => a.name)));
  }
  for (const name of [u.idleClip, u.moveClip, u.attackClip, u.leaderPose?.clip].filter(Boolean))
    assert.ok(clips.get(u.skel).has(name), u.modelId + '/' + name);
}
function arena(config = c) {
  const w = new RbWorld(config, [...defs, soldier], 1);
  if (config.lanes) {
    for (const u of w.all) u.atk = 0;
  } else w.all = [];
  w.onLaunch = (u, v, event, action) => assert.ok(hasAttackFx(attackKind(u, event, action, v)), u.unitId + '/' + event);
  function add(d, side = 'BLUE', x = 0, y = 0) {
    w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4,
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId: d.id, x, y }] });
    return w.all.at(-1);
  }
  return { w, add };
}
test('桓君下放 III 阶突击后，昭烈君仍在五格内强化交战双方承伤', () => {
  const { w, add } = arena();
  const u = add(def('2111'));
  assert.deepEqual([u.tier, u.role, u.hp, u.atk], [3, '突击', 2724, 801]);
  const enemy = stationary(add(soldier, 'RED', 1));
  const partner = stationary(add(def('2115'), 'BLUE', -5));
  u.speed = 0;
  w.stepTick();
  assert.deepEqual([u.exposure, enemy.exposure], [2, 2]);
  partner.x = -5.01;
  w.stepTick();
  assert.deepEqual([u.exposure, enemy.exposure], [1.5, 1.5]);
});

test('狂暴宿主组长按 II 阶近战突击输出，强化每击伤害并保留自损和攻速', () => {
  const { w, add } = arena();
  const u = add(byName('狂暴宿主组长'));
  assert.deepEqual([u.tier, u.role, u.roleGroup, u.melee], [2, '突击', 'MELEE_DPS', true]);
  assert.deepEqual([u.atk, u.interval, u.range, u.native.selfDamageRatio], [348, 12, 0.8, 1 / 60]);
  const enemy = stationary(add(soldier, 'RED', 1));
  const shots = [];
  for (let i = 0; i < 24; i++) {
    w.stepTick();
    if (u.shot === w.tick) shots.push(w.tick);
  }
  assert.deepEqual(shots, [1, 13]);
  assert.equal(enemy.maxHp - enemy.hp, 2 * u.atk);
  assert.equal(u.maxHp - u.hp, 2 * Math.round(u.maxHp / 60));
});

test('狂躁异质裂兽对友方零伤害，对敌标记仍翻倍', () => {
  const { add } = arena();
  const beast = add(def('1571'));
  beast.atk = 100;
  const loss = (side, marked) => {
    const v = add(soldier, side);
    v.def = 0;
    if (marked) Object.assign(v, { markedBy: beast.id, markEnd: 200 });
    damage(beast, v, c);
    return v.maxHp - v.hp;
  };
  assert.deepEqual(['BLUE', 'RED'].flatMap((side) => [loss(side, false), loss(side, true)]), [0, 0, 100, 200]);
});

test('裂兽两阶段不索敌友军，敌人出现后连击、投石和多目标只命中敌军', () => {
  for (const phase of [1, 2]) {
    const { w, add } = arena();
    const beast = add(def('1571')), friend = add(soldier, 'BLUE', -0.9);
    friend.speed = beast.speed = beast.origin.speed = 0;
    friend.radius = beast.radius = 0.3;
    if (phase === 2) beast.hp = 0;
    const launches = [];
    w.onLaunch = (u, v, kind) => {
      if (u === beast) {
        assert.equal(v.side, 'RED');
        launches.push(kind);
      }
    };
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        w.stepTick();
        assert.notEqual(beast.targetId, friend.id);
        assert.ok(!beast.extraTargets?.includes(friend.id));
        assert.ok(!w.attacks.some((a) => a.source === beast.id && a.target === friend.id));
      }
    };
    step(35);
    assert.equal(!!beast.furious, phase === 2);
    assert.equal(beast.phase, phase);
    assert.equal(launches.length, 0);
    const foe = add(soldier, 'RED', beast.x + 0.85, beast.y);
    Object.assign(foe, { hp: 100000, maxHp: 100000, cd: 999, speed: 0 });
    const second = phase === 2 ? add(soldier, 'RED', beast.x, beast.y + 0.9) : null;
    if (second) Object.assign(second, { hp: 100000, maxHp: 100000, cd: 999, speed: 0 });
    step(45);
    assert.ok(beast.furious);
    if (second) assert.ok(second.hp < second.maxHp);
    assert.ok(launches.length >= 2, phase + '/' + launches);
    if (phase === 2) assert.ok(launches.includes('lob'));
    assert.ok(foe.hp < foe.maxHp);
    assert.equal(friend.hp, friend.maxHp);
    assert.ok(!friend.markedBy && !friend.stun);
  }
});

test('裂兽受远端持续攻击时先打近身敌人，双向两阶段均能连打，清空前排后追击', () => {
  for (const dir of [1, -1]) for (const phase of [1, 2]) {
    const { w, add } = arena();
    const beast = add(def('1571'), dir === 1 ? 'BLUE' : 'RED');
    const enemy = dir === 1 ? 'RED' : 'BLUE';
    if (phase === 2) {
      beast.hp = 0;
      for (let i = 0; i < 22; i++) w.stepTick();
    }
    const front = stationary(add(soldier, enemy, beast.x + dir * 1.15, beast.y));
    const ranged = stationary(add(soldier, enemy, beast.x + dir * 4, beast.y));
    const hits = [];
    w.onLaunch = (a, v, kind) => {
      if (a === beast && kind === 'none' && v === front) hits.push(w.tick);
    };
    for (let i = 0; i < 35; i++) {
      damage(ranged, beast, c, 0.01, 'TRUE');
      w.stepTick();
    }
    assert.equal(beast.alertTarget, ranged.id);
    assert.equal(beast.phase, phase);
    assert.ok(front.hp < front.maxHp);
    assert.equal(hits[phase === 1 ? 2 : 1] - hits[0], phase === 1 ? 8 : 24, hits.join(','));
    const x = beast.x;
    front.hp = 0;
    for (let i = 0; i < 8; i++) w.stepTick();
    assert.ok((beast.x - x) * dir > 0);
  }
});

test('裂兽投石在十格内按每个敌人的实际输出选人，忽略越界和免晕目标', () => {
  const { w, add } = arena();
  const beast = add(def('1571'));
  beast.origin.speed = beast.speed = 0;
  beast.hp = 0;
  for (let i = 0; i < 25; i++) w.stepTick();
  assert.equal(beast.phase, 2);
  assert.ok(!beast.clocks.rock);
  const ally = stationary(add(soldier, 'BLUE', -3));
  const rival = (x, y, atk) => Object.assign(stationary(add(soldier, 'RED', x, y)), { atk, visible: true });
  const near = rival(3, 0, 100), high = rival(10, 0, 400);
  const outside = rival(10.01, 2, 1000), immune = rival(7, 0, 800);
  immune.immunities = { stun: true };
  for (const v of [high, outside, immune]) damage(v, ally, c, 1, 'TRUE');
  damage(near, beast, c, 1, 'TRUE');
  assert.ok(high.outputLedger.damage > near.outputLedger.damage);
  const rocks = [];
  w.onLaunch = (u, v, kind) => { if (kind === 'lob') rocks.push(v.id); };
  w.stepTick();
  assert.deepEqual(rocks, [high.id]);
  assert.ok(high.stun > 0 && !near.stun && !outside.stun && !immune.stun);
  assert.equal(beast.clocks.rock, w.tick + 200);
});

test('城防自行炮只强化炮击技能，艾雅法拉只下调输出版本', () => {
  const cannon = byName('高准度伦蒂尼姆城防自行炮');
  assert.equal(cannon.engine.skills.find((s) => s.prefabKey === 'Cannon').bb.atk_scale, 0.7);
  assert.equal(cannon.atk, 1777);
  assert.equal(byName('艾雅法拉').atk, 282);
  assert.equal(byName('纯烬艾雅法拉').atk, 189);
});

test('裂兽不能向友军发起或结算已排队的攻击', () => {
  const { w, add } = arena();
  const u = add(def('1571')), v = add(soldier, 'BLUE', 0.9);
  u.cd = 10;
  attack(w, u, v, 1);
  assert.equal(w.attacks.length, 0);
  v.side = 'RED';
  attack(w, u, v, 1);
  assert.equal(w.attacks.length, 2);
  v.side = 'BLUE';
  v.visible = true;
  w.tick += 10;
  resolveAttacks(w);
  assert.equal(w.attacks.length, 0);
  assert.equal(v.hp, v.maxHp);
  assert.ok(!v.markedBy);
});

test('杜卡雷空路不预热，接敌三秒施放十秒血雾，脱战不重置', () => {
  const { w, add } = arena();
  const u = add(def('1547'));
  assert.deepEqual([u.maxHp, u.def], [3100, 52]);
  for (let i = 0; i < 250; i++) w.stepTick();
  assert.equal(u.contactTick, null);
  u.speed = 0;
  const v = add(soldier, 'RED', u.x + 3, u.y);
  v.speed = 0;
  v.hp = v.maxHp = 100000;
  const fog = () => w.fields?.find((a) => a.kind === 'fog');
  for (let i = 0; i < 29; i++) w.stepTick();
  assert.ok(!fog());
  w.stepTick();
  assert.equal(fog().end - fog().start, 100);
  const next = u.clocks.fog;
  v.x = u.x + 9;
  for (let i = 0; i < 101; i++) w.stepTick();
  assert.ok(!fog());
  v.x = u.x + 3;
  while (w.tick < next) w.stepTick();
  assert.equal(fog().start, next);
});

test('杜卡雷按 VI 阶预算复起一次，血雾回复只覆盖三格内友方', () => {
  const { w, add } = arena();
  const u = add(def('1547'));
  const allies = [2, 4].map((x) => Object.assign(add(soldier, 'BLUE', x), {
    speed: 0, hp: 500, maxHp: 1000,
  }));
  assert.equal(u.tier, 6);
  u.speed = u.hp = 0;
  w.stepTick();
  assert.equal(u.phase, 2);
  assert.equal(u.hp, Math.round(0.55 * u.maxHp));
  while (w.tick < 29) w.stepTick();
  const hp = allies.map((v) => v.hp);
  w.stepTick();
  assert.deepEqual(allies.map((v, i) => v.hp - hp[i]), [35, 0]);
  u.hp = 0;
  w.stepTick();
  assert.ok(u.dead);
});

test('最后的骑士仅上马后有 75% 复起生命与 25% 物法减伤，保留真伤与单次复起', () => {
  const { w, add } = arena();
  const knight = add(def('2038'));
  assert.equal(knight.unitId, 'enemy_2038_sydonq');
  Object.assign(knight, { def: 0, res: 0 });
  const hit = (type) => damage({ atk: 400, side: 'RED', traits: [] }, knight, c, 1, type);
  assert.equal(hit('PHYSICAL'), 400);
  assert.equal(hit('ARTS'), 400);
  knight.hp = 0;
  w.stepTick();
  assert.equal(knight.hp, Math.round(knight.maxHp * 0.75));
  assert.ok(knight.mounted && knight.invulnerable);
  for (let i = 0; i < 20; i++) w.stepTick();
  assert.ok(!knight.invulnerable && !knight.recoverEnd);
  assert.equal(hit('PHYSICAL'), 300);
  assert.equal(hit('ARTS'), 300);
  assert.equal(hit('TRUE'), 400);
  knight.hp = 0;
  w.stepTick();
  assert.ok(knight.dead && !w.all.includes(knight));
});

test('最后的骑士复起播放上马动作，局域冲锋只命中近处地面目标一次', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const knight = add(def('2038'), side);
    const dir = side === 'BLUE' ? 1 : -1, enemy = dir === 1 ? 'RED' : 'BLUE';
    const targets = [4, 9, 2].map((x) => Object.assign(add(soldier, enemy, dir * x), {
      speed: 0, cd: 100, def: 0, role: null, hp: 10000, maxHp: 10000,
    }));
    targets[2].air = true;
    knight.hp = 0;
    const clips = new Set();
    const hits = [];
    w.onLaunch = (u, v, event, action) => {
      if (event === 'charge') hits.push([u.id, v.id, attackKind(u, event, action, v)]);
    };
    let stunned = false;
    for (let i = 0; i < 38; i++) {
      w.stepTick();
      verifyClips(knight);
      const pose = combatPose(knight, w.tick);
      if (pose) clips.add(pose.clip);
      if (targets[0].stun) stunned = true;
    }
    assert.deepEqual([...clips], ['Skill_1_Begin', 'Skill_1_Loop', 'Skill_1_End', 'Move_2']);
    assert.equal(knight.phase, 2);
    assert.deepEqual(hits, [[knight.id, targets[0].id, 'charge']]);
    assert.ok(stunned && knight.x * dir > 2 && knight.x * dir < 4);
    assert.deepEqual(targets.map((v) => v.hp), [10000 - Math.round(knight.atk * 1.5), 10000, 10000]);
  }
});

test('最后的骑士等到目标进入局部范围再冲锋，冻结时停止推进', () => {
  const { w, add } = arena();
  const knight = add(def('2038'));
  const foe = Object.assign(add(soldier, 'RED', 12), { speed: 0, cd: 100 });
  knight.hp = 0;
  for (let i = 0; i < 25; i++) w.stepTick();
  assert.equal(knight.chargeLeft, undefined);
  assert.equal(foe.hp, foe.maxHp);
  foe.x = knight.x + 4;
  w.stepTick();
  assert.ok(knight.chargeLeft < 5);
  const position = knight.x;
  knight.frozen = knight.stun = 4;
  for (let i = 0; i < 4; i++) w.stepTick();
  assert.equal(knight.x, position);
  assert.equal(foe.hp, foe.maxHp);
  w.stepTick();
  assert.ok(knight.x > position);
});

function finite(w) {
  JSON.stringify([w.all, w.attacks, w.fields, w.debt, w.pendingChildren], function (key, value) {
    if (typeof value === 'number' && !Number.isFinite(value))
      throw Error([this.unitId, w.tick, key, value].join(' / '));
    return value;
  });
}

test('反击单位随队前进，先受击才追击', () => {
  for (const family of ['7005', '7015']) {
    const { w, add } = arena();
    const u = add(def(family)), v = stationary(add(soldier, 'RED', 1.1));
    for (let i = 0; i < 5; i++) w.stepTick();
    assert.ok(u.x > 0);
    assert.equal(v.hp, v.maxHp);
    assert.equal(w.attacks.length, 0);
    v.cd = 0;
    for (let i = 0; i < 50 && v.hp === v.maxHp; i++) w.stepTick();
    assert.ok(u.alertUntil > w.tick);
    assert.ok(v.hp < v.maxHp);
  }
});

function stationary(u) {
  return Object.assign(u, { speed: 0, cd: 1000, hp: 100000, maxHp: 100000, def: 0, res: 0 });
}
const byName = (name) => defs.find((d) => d.name === name);

test('钙质化三格内群疗、减速、法伤放大，光环重叠不翻倍，离开即解除', () => {
  const { w, add } = arena();
  const units = [0, 1].map(y => stationary(add(byName('塞雷娅'), 'BLUE', 0, y)));
  const patient = stationary(add(soldier, 'BLUE', -3));
  const enemy = stationary(add(soldier, 'RED', 2));
  const before = patient.hp -= 1000;
  while (w.tick < 108) w.stepTick();
  const [u] = units;
  assert.equal(u.effectAt, w.tick);
  assert.equal(patient.hp - before, Math.round(u.atk * 0.35));
  assert.equal(enemy.calcifySlow, 0.6);
  const hit = type => {
    const hp = enemy.hp;
    damage({ atk: 100, traits: [], side: 'BLUE' }, enemy, c, 1, type);
    return hp - enemy.hp;
  };
  assert.deepEqual(['ARTS', 'TRUE', 'PHYSICAL'].map(hit), [155, 100, 100]);
  enemy.speed = 1;
  w.stepTick();
  assert.ok(Math.abs(Math.hypot(enemy.dx, enemy.dy) - 0.04) < 1e-6);
  enemy.x = 3.01;
  w.stepTick();
  assert.equal(hit('ARTS'), 100);
  assert.ok(Math.abs(Math.hypot(enemy.dx, enemy.dy) - 0.1) < 1e-6);
});

test('黍行军时保留技能，远处敌人首次造成伤害时可自疗', () => {
  for (const far of [false, true]) {
    const { w, add } = arena();
    const u = add(byName('黍'));
    if (far) stationary(add(soldier, 'RED', 12));
    u.castReady = 0;
    w.stepTick();
    assert.ok(!u.castStart);
    damage({ side: 'RED', atk: 1500, traits: [] }, u, c, 1, 'TRUE');
    const before = u.hp;
    for (let i = 0; i < 6; i++) w.stepTick();
    assert.equal(u.patient, u.id);
    assert.ok(u.hp > before && !u.field);
  }
});

test('偏执泡影五发集中射击，侵蚀爆发遵守统一伤害预算', () => {
  const { w, add } = arena();
  const u = add(def('2037'));
  const v = stationary(add(soldier, 'RED', 2));
  v.hp = v.maxHp = 4000;
  applyElement(w, v, 'erosion', 500, u);
  assert.equal(v.hp, 2800);
  v.hp = v.maxHp;
  v.elem = null;
  u.hp = 0;
  w.stepTick();
  assert.equal(u.maxTargets, 5);
  for (let i = 0; i < 90 && !v.elem?.until; i++) w.stepTick();
  assert.ok(v.elem?.until && v.elem.type === 'erosion');
  u.cd = 999;
  for (let i = 0; i < 10; i++) w.stepTick();
  assert.ok(v.hp > 0 && v.hp < 1800, String(v.hp));
});

test('真言每次双目标普攻均附加两层麻痹，第四次友方开技仍触发且不重复', () => {
  const { w, add } = arena();
  const u = add(byName('真言'));
  const ally = stationary(add(byName('塞雷娅'), 'BLUE', -1));
  const targets = [4, 5].map((x) => stationary(add(soldier, 'RED', x)));
  u.castReady = 0;
  w.stepTick();
  while (w.tick <= u.effectAt) w.stepTick();
  for (let i = 0; i < 4; i++) {
    for (const v of targets) v.palsy = 0;
    u.cd = 1;
    w.stepTick();
    assert.equal(u.shot, w.tick);
    assert.deepEqual(targets.map((v) => v.palsy), [2, 2]);
    for (const v of targets) v.palsy = 0;
    ally.castStart = w.tick;
    w.stepTick();
    assert.deepEqual(targets.map((v) => v.palsy), [2, 2]);
    w.stepTick();
    assert.equal(u.activations.length, i + 2);
  }
  assert.ok(!('max_trigger_cnt' in u.casting.bb));
});

test('墓碑六格、荷谟伊勇士五格，离开后解除削弱及箭雨', () => {
  for (const family of ['2008', '1157']) {
    const { w, add } = arena();
    const u = stationary(add(def(family)));
    const radius = family === '2008' ? 6 : 5;
    const near = stationary(add(soldier, 'RED', radius));
    const far = stationary(add(soldier, 'RED', -radius - 0.01));
    const ally = stationary(add(soldier, 'BLUE', -3));
    for (let i = 0; i <= 30; i++) w.stepTick();
    assert.equal(near.armorPenalty, family === '2008' ? 0.5 : 0.2);
    assert.equal(effectiveAtk(near), near.atk * (family === '2008' ? 0.5 : 1));
    damage(near, u, c, 1, 'TRUE');
    while (w.tick < 41) w.stepTick();
    assert.equal(near.maxHp - near.hp, family === '1157' ? Math.round(u.atk / 4) : 0);
    for (const v of [far, ally]) {
      assert.ok(!v.tomb && !v.armorPenalty);
      assert.equal(v.hp, v.maxHp);
    }
    near.x += 1;
    const hp = near.hp;
    while (w.tick < 51) w.stepTick();
    assert.ok(!near.tomb && !near.armorPenalty);
    assert.equal(near.hp, hp);
  }
});

test('墓碑六格边界首次接敌获得整管屏障，脱战每十二秒刷新不叠加', () => {
  const { w, add } = arena();
  const u = add(def('2008'));
  u.speed = 0;
  const v = stationary(add(soldier, 'RED', 6.01));
  for (let i = 0; i < 250; i++) w.stepTick();
  assert.ok(!u.barrier && !v.tomb);
  v.x = 6;
  w.stepTick();
  assert.equal(u.contactTick, w.tick);
  assert.equal(u.barrier, u.maxHp);
  assert.ok(v.tomb);
  damage(v, u, c, 1, 'ARTS');
  const left = u.barrier;
  assert.ok(left > 0 && left < u.maxHp);
  v.x = 7;
  for (let i = 0; i < 119; i++) w.stepTick();
  assert.equal(u.barrier, left);
  w.stepTick();
  assert.equal(u.barrier, u.maxHp);
});

test('杰斯顿的解放仍只在五格内生效', () => {
  const { w, add } = arena();
  const u = add(byName('杰斯顿·威廉姆斯'));
  const near = add(byName('拳手囚犯'), 'BLUE', 4);
  const far = add(byName('拳手囚犯'), 'BLUE', -6);
  w.stepTick();
  u.hp = 0;
  w.stepTick();
  assert.equal(near.form, 'liberty');
  assert.notEqual(far.form, 'liberty');
});

test('心虚设计师、圆仔在面板防御后结算正面减伤，不影响背击和真实伤害', () => {
  for (const [name, mul, hp] of [['心虚设计师', 0.65, 1542], ['圆仔', 0.55, 3394]]) {
    const { add } = arena();
    const u = add(byName(name));
    assert.equal(u.hp, hp);
    const hit = (x, type) => damage({ side: 'RED', atk: 200, traits: [], x, y: 0 }, u, c, 1, type);
    assert.equal(hit(1, 'PHYSICAL'), Math.round((200 - u.def) * mul));
    assert.equal(hit(-1, 'PHYSICAL'), 200 - u.def);
    assert.equal(hit(1, 'ARTS'), Math.round(200 * (1 - u.res / 100) * mul));
    assert.equal(hit(1, 'TRUE'), 200);
  }
});

test('圆仔从两侧出兵正向行军，正面减伤和接敌转身使用相同朝向', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const dir = side === 'BLUE' ? 1 : -1, other = dir === 1 ? 'RED' : 'BLUE';
    const u = add(byName('圆仔'), side, -40 * dir);
    const start = u.x;
    assert.equal(u.facing, dir);
    for (let i = 0; i < 250; i++) {
      w.stepTick();
      assert.equal(u.facing, dir);
    }
    assert.ok((u.x - start) * dir > 1);
    u.def = 0;
    const hit = sign => damage({ side: other, atk: 100, traits: [], x: u.x + sign, y: u.y }, u, c, 1, 'PHYSICAL');
    assert.deepEqual([hit(dir), hit(-dir)], [55, 100]);
    stationary(add(soldier, other, u.x - dir * 2, u.y));
    w.stepTick();
    assert.equal(u.facing, -dir);
    assert.deepEqual([hit(dir), hit(-dir)], [100, 55]);
  }
});

test('双骑士狂暴双向检测同阵营十格，边界外和敌方死亡不触发', () => {
  for (const [fallen, survivor] of [['腐败骑士', '凋零骑士'], ['凋零骑士', '腐败骑士']]) {
    for (const [side, x, rage] of [['BLUE', 10, true], ['BLUE', 10.01, false], ['RED', 5, false]]) {
      const { w, add } = arena();
      const u = stationary(add(byName(fallen)));
      const v = stationary(add(byName(survivor), side, x));
      w.stepTick();
      const atk = v.atk;
      u.hp = 0;
      w.stepTick();
      assert.equal(v.atk > atk, rage, survivor + '/' + x);
    }
  }
});

test('遗忘创伤的战士蓄力期间目标提前死亡保留重击，击杀立刻再重击，未击杀正常消耗', () => {
  const { w, add } = arena();
  const u = add(def('2075'));
  const foe = () => stationary(add(soldier, 'RED', 1));
  let v = foe();
  const hits = [];
  w.onLaunch = (src, target, kind, a) => {
    if (src === u) hits.push([w.tick, target.id, a.scale]);
  };
  const until = (check, max) => {
    for (let i = 0; i < max && !check(); i++) w.stepTick();
    assert.ok(check(), JSON.stringify(hits));
  };
  assert.equal(u.bat, 3);
  until(() => u.turns === 3 && w.attacks.some((a) => a.source === u.id), 170);
  assert.deepEqual(hits.map((h) => h[2]), [1, 1, 1]);
  v.hp = 0;
  w.stepTick();
  assert.equal(u.turns, 3);
  v = foe();
  v.hp = 1;
  until(() => hits.length === 4, 6);
  assert.deepEqual(hits[3].slice(1), [v.id, 2.5]);
  assert.equal(u.attackClip, 'Skill_End');
  verifyClips(u);
  assert.equal(u.turns, 3);
  const next = foe();
  until(() => hits.length === 5, 6);
  assert.deepEqual(hits[4].slice(1), [next.id, 2.5]);
  assert.equal(u.turns, 0);
  assert.ok(u.cd > 0);
  until(() => hits.length === 6, 42);
  assert.equal(hits[5][2], 1);
  assert.equal(u.attackClip, 'Attack_End');
  verifyClips(u);
});

test('普通召唤物的有效扣血与输出只计回原棋子，过量伤害不计入', () => {
  const { w, add } = arena();
  const tracker = observeCombat(w);
  const u = add(defs.find(d => d.id === 'enemy_10077_mpbarr_2'));
  const attacker = add(soldier, 'RED', 8);
  const id = summon(w, u);
  tracker.step();
  const child = w.all.find(v => v.id === id);
  damage(child, attacker, c, 1, 'TRUE');
  const hp = child.hp;
  attacker.atk = hp * 2;
  damage(attacker, child, c, 1, 'TRUE');
  const blue = tracker.snapshot().find(p => p.ownerId === 1);
  assert.deepEqual(blue.units.map(v => v.unitId), [u.unitId]);
  const [row] = blue.units;
  assert.equal(row.damage, attacker.maxHp - attacker.hp);
  assert.ok(row.damage > 0);
  assert.equal(row.taken, 0);
  assert.equal(row.summonTaken, hp);
  assert.equal(row.summonPressure, hp);
  assert.equal(row.summonHits, 1);
});

test('承伤按本人兵种和伤害类型累计，排除过量、友伤及自然损耗，按波次独立排序与计时', () => {
  const stats = new CombatStats(1);
  const tank = { unitId: 'tank', ownerId: 1, side: 'BLUE', hp: 100 };
  const mage = { ...tank, unitId: 'mage' };
  const ally = { ...tank, ownerId: 2 };
  const enemy = { ...tank, ownerId: 4, side: 'RED' };
  for (const u of [tank, mage, ally, enemy]) stats.observe(u);
  function hit(target, amount, source, type = 'PHYSICAL') {
    const before = target.hp;
    target.hp -= amount;
    recordLoss(target, before, source, type);
  }
  hit(tank, 10, ally);
  hit(tank, 10, null);
  hit(ally, 30, enemy);
  hit(enemy, 20, mage, 'ARTS');
  hit(tank, 10, enemy);
  hit(tank, 20, enemy, 'ARTS');
  hit(tank, 30, { side: 'RED', kind: 'boss' }, 'TRUE');
  hit(tank, 100, enemy, 'ELEMENT');
  hit(mage, 20, enemy);
  const first = stats.summary(20, true, 'taken');
  assert.equal(first.taken, 100);
  assert.deepEqual(first.rows.map(r => [r.unitId, r.taken, r.percent, r.dtps]),
    [['tank', 80, 80, 40], ['mage', 20, 20, 10]]);
  assert.deepEqual(first.rows[0].takenTypes, { PHYSICAL: 10, ARTS: 20, TRUE: 30, ELEMENT: 20 });
  assert.equal(first.rows[1].types.ARTS, 20);
  assert.equal(stats.summary(20).rows[0].unitId, 'mage');
  stats.beginWave(21);
  assert.deepEqual(stats.summary(21, true, 'taken').rows, []);
  hit(mage, 40, enemy);
  const next = stats.summary(30, true, 'taken');
  assert.equal(next.taken, 40);
  assert.equal(next.rows[0].dtps, 40);
  assert.equal(stats.summary(30, false, 'taken').taken, 140);
  assert.equal(stats.summary(30).damage, 20);
});

test('新硎阵亡后铁矛头受击归属原席位，次数盾不虚增敌方战报或决战伤害', () => {
  for (const turns of [0, 2, 4]) {
    const { w, add } = arena();
    const tracker = observeCombat(w);
    const u = add(def('1207'));
    u.turns = turns;
    const attacker = add(soldier, 'RED', 8);
    attacker.atk = 500;
    damage(attacker, u, c, 1, 'TRUE');
    u.hp = 0;
    tracker.step();
    const children = w.all.filter(v => v.parentId === u.id);
    assert.equal(children.length, Math.max(1, 4 - turns));
    w.stats.finalDamage = { BLUE: 0, RED: 0 };
    for (const child of children) damage(attacker, child, c, 1, 'TRUE');
    for (let i = 0; i < 10; i++) tracker.step();
    const stats = tracker.snapshot();
    const blue = stats.find(p => p.ownerId === 1);
    assert.deepEqual(blue.units.map(v => v.unitId), [u.unitId]);
    const [row] = blue.units;
    assert.equal(row.taken, 500);
    assert.ok(row.summonSeconds >= children.length);
    assert.equal(row.summonTaken, children.length);
    const taken = w.stats.summary(w.tick, false, 'taken');
    assert.equal(taken.taken, 500 + children.length);
    assert.deepEqual(taken.rows.map(r => [r.unitId, r.summonTaken]), [[u.unitId, children.length]]);
    assert.equal(row.summonHits, children.length);
    assert.equal(row.summonPressure, 500 * children.length);
    assert.equal(stats.find(p => p.ownerId === 4).damage, 500 + children.length);
    assert.equal(w.stats.finalDamage.RED, children.length);
  }
});

test('新硎为 IV 突击，仅前四次断刃攻击享受 250% 爆发，出刀节奏不变', () => {
  const { w, add } = arena();
  const u = add(def('1207'));
  assert.deepEqual([u.tier, u.role, u.range, u.atk], [4, '突击', 0.8, 495]);
  stationary(add(soldier, 'RED', 1));
  const hits = [];
  w.onLaunch = (src, target, kind, a) => {
    if (src === u) hits.push({ scale: a.scale, tick: w.tick });
  };
  for (let i = 0; i < 110 && hits.length < 5; i++) w.stepTick();
  assert.deepEqual(hits.map(h => h.scale), [2.5, 2.5, 2.5, 2.5, 1]);
  assert.deepEqual(hits.slice(1).map((h, i) => h.tick - hits[i].tick), [18, 18, 18, 18]);
});

test('卡德霍从各自出兵步起每 50 步闪现 9 格，平时待机，不占突袭冷却', () => {
  const { travelRange, travelTicks } = def('2145').adapted.raid;
  assert.deepEqual([travelTicks, travelRange], [50, 9]);
  assert.deepEqual(defs.filter((d) => d.adapted?.raid?.travelTicks).map((d) => d.id), ['enemy_2145_cadejo']);
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const dir = side === 'BLUE' ? 1 : -1;
    w.tick = 37;
    const u = add(def('2145'), side, 0, -2);
    const events = [];
    w.onNativeFx = (kind, p) => { if (kind === 'blink') events.push([w.tick, p]); };
    for (let age = 1; age <= 106; age++) {
      w.stepTick();
      assert.equal(u.x, age < 50 ? 0 : dir * 9 * Math.floor(age / 50));
      assert.equal(u.y, -2);
      assert.equal(u.prevX, u.x);
      assert.ok(!u.moving && !u.raidReady);
      const cycle = age % 50;
      const clip = cycle >= 48 ? 'Skill_2_Begin' : age >= 50 && cycle < 6 ? 'Skill_2_End' : undefined;
      assert.equal(combatPose(u, w.tick)?.clip, clip);
    }
    assert.deepEqual(events, [1, 2].map((n) => [37 + n * 50, {
      id: u.id, fx: n === 1 ? 0 : dir * 9, fy: -2, x: n * dir * 9, y: -2, travel: true,
    }]));
  }
});

test('卡德霍行进闪现遵守两端边界、占位和控制，不因远程推挤滑步', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const dir = side === 'BLUE' ? 1 : -1;
    const u = add(def('2145'), side, dir * 45, 6);
    let jumps = 0;
    w.onNativeFx = (kind) => { if (kind === 'blink') jumps++; };
    for (let i = 0; i < 100; i++) w.stepTick();
    assert.equal(jumps, 1);
    assert.equal(dir * u.x + u.radius, 48);
    assert.ok(Math.abs(u.y) + u.radius <= 7);
  }
  const { w, add } = arena();
  const u = add(def('2145'));
  const obstacle = stationary(add(soldier, 'BLUE', 9));
  add(byName('弩手'), 'BLUE', -1.2);
  for (let i = 0; i < 49; i++) {
    w.stepTick();
    assert.equal(u.x, 0);
    assert.equal(u.y, 0);
  }
  w.stepTick();
  assert.ok(u.x > 0 && obstacle.x - u.x >= obstacle.radius + u.radius);
  const x = u.x;
  while (w.tick < 99) w.stepTick();
  u.stun = 5;
  w.stepTick();
  assert.equal(u.x, x);
});

test('卡德霍行进起手中遇敌优先突袭，只落地一次，之后从落地步重新计时', () => {
  const { w, add } = arena();
  const u = add(def('2145'));
  const jumps = [];
  w.onNativeFx = (kind, p) => { if (kind === 'blink') jumps.push([w.tick, p.travel]); };
  while (w.tick < 48) w.stepTick();
  assert.ok(u.raid.travel);
  const enemy = stationary(add(soldier, 'RED', 5));
  w.stepTick();
  assert.equal(u.raid.target, enemy.id);
  w.stepTick();
  assert.equal(u.raidReady, 450);
  assert.ok(enemy.hp < enemy.maxHp);
  enemy.hp = 0;
  while (w.tick < 100) w.stepTick();
  assert.deepEqual(jumps, [[50, false], [100, true]]);
  assert.equal(u.raidReady, 450);
});

test('卡德霍优先 6 格内地面坦克，落点遵守两端边界，突袭只伤及沿途敌人', () => {
  for (const dir of [1, -1]) {
    const { w, add } = arena();
    const team = dir === 1 ? 'BLUE' : 'RED', enemy = dir === 1 ? 'RED' : 'BLUE';
    const u = add(def('2145'), team, dir * 41, 6);
    const target = stationary(add(soldier, enemy, dir * 47, 6));
    target.role = '坦克';
    const path = stationary(add(soldier, enemy, dir * 43, 6));
    Object.assign(path, { role: '输出', melee: false });
    const outside = stationary(add(soldier, enemy, dir * 44, 3));
    const effects = [];
    w.onNativeFx = (kind, p) => { if (kind === 'blink') effects.push(p); };
    w.stepTick();
    assert.equal(u.raid.target, target.id);
    w.stepTick();
    assert.equal(u.x, 41 * dir);
    w.stepTick();
    assert.equal(effects.length, 1);
    assert.deepEqual([u.prevX, u.prevY, u.raidReady], [u.x, u.y, 403]);
    assert.equal(u.raidGuardUntil, w.tick + 28);
    assert.ok(Math.abs(u.x) + u.radius <= 48 && Math.abs(u.y) + u.radius <= 7);
    assert.ok(Math.abs(Math.hypot(u.x - target.x, u.y - target.y) - u.radius - target.radius - 0.08) < 1e-6);
    for (const v of [path, target]) {
      assert.equal(v.hp, v.maxHp - Math.round(0.96 * u.atk));
      assert.equal(actionInterval(v, 30), 100);
    }
    assert.equal(outside.hp, outside.maxHp);
    assert.equal(actionInterval(outside, 30), 30);
    for (let i = 0; i < 100; i++) w.stepTick();
    assert.equal(actionInterval(target, 30), 30);
    assert.equal(effects.length, 1);
  }
});

test('卡德霍不锁远处、隐匿或空中目标，起手后失去目标或被控时原地收招', () => {
  for (const reason of ['far', 'air', 'stealth', 'dead', 'escape', 'stun']) {
    const { w, add } = arena();
    const u = add(def('2145'));
    u.speed = 0;
    const v = stationary(add(soldier, 'RED', reason === 'far' ? 6.01 : 5));
    if (reason === 'air') v.air = true;
    if (reason === 'stealth') v.traits = ['stealth'];
    w.stepTick();
    assert.equal(!!u.raid, ['dead', 'escape', 'stun'].includes(reason), reason);
    if (reason === 'dead') v.hp = 0;
    if (reason === 'escape') v.x = 9;
    if (reason === 'stun') u.stun = 20;
    w.stepTick();
    w.stepTick();
    assert.ok(!u.raid && !v.slowAttackUntil, reason);
    assert.deepEqual([u.x, u.y], [0, 0]);
  }
});

test('卡德霍遇到饱和落点时原地收招，不穿越阻挡或造成沿途伤害', () => {
  const { w, add } = arena();
  const u = add(def('2145'));
  const v = stationary(add(soldier, 'RED', 4));
  v.radius = 0.44;
  for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]])
    stationary(add(soldier, 'BLUE', 4 + 1.2 * x, 1.2 * y)).radius = 0.25;
  w.stepTick();
  assert.equal(u.raid.target, v.id);
  w.stepTick();
  w.stepTick();
  assert.deepEqual([u.x, u.y, u.raidReady, v.hp], [0, 0, 13, v.maxHp]);
  assert.ok(!u.raid && !v.slowAttackUntil && !u.waiting);
});

test('圣卫铳骑复起五秒后解除无敌，保留三次物法护盾', () => {
  const { w, add } = arena();
  const u = add(byName('博卓卡斯替，圣卫铳骑'));
  const foe = stationary(add(soldier, 'RED', 1.5));
  w.stepTick();
  u.hp = 0;
  w.stepTick();
  assert.equal(u.stage, 2);
  assert.equal(u.safeUntil, w.tick + 50);
  assert.equal(u.sweep, w.tick + 40);
  for (let i = 0; i < 50; i++) {
    damage(foe, u, c, 1, 'TRUE');
    damage(foe, u, c, 1, 'ARTS');
    assert.equal(u.hp, u.maxHp);
    assert.equal(u.hitShield, 3);
    w.stepTick();
  }
  assert.equal(u.invulnerable, false);
  damage(foe, u, c, 1, 'TRUE');
  assert.ok(u.hp < u.maxHp);
  const before = u.hp;
  for (let i = 0; i < 3; i++) damage(foe, u, c, 1, 'ARTS');
  assert.equal(u.hp, before);
  damage(foe, u, c, 1, 'ARTS');
  assert.ok(u.hp < before);
});

test('奎隆无忧觉转阶段无敌四秒，期间不可索敌，结束当步即可受击', () => {
  const { w, add } = arena();
  const u = add(byName('奎隆，摩诃萨埵权化'));
  const foe = stationary(add(soldier, 'RED', 3));
  for (let i = 0; i < 100; i++) w.stepTick();
  assert.equal(u.stage, 2);
  u.hp = 0;
  w.stepTick();
  assert.equal(u.stage, 3);
  assert.equal(u.safeUntil, w.tick + 40);
  assert.equal(u.leaderPose.clip, 'C_Revive');
  const archer = add(byName('弩手'), 'RED', -2);
  const alternate = stationary(add(soldier, 'BLUE', 1));
  archer.speed = u.speed = 0;
  u.taunt = 5;
  for (let i = 0; i < 40; i++) {
    archer.cd = 0;
    damage(foe, u, c, 1, 'TRUE');
    assert.equal(u.hp, u.maxHp);
    w.stepTick();
    assert.equal(archer.targetId, i < 39 ? alternate.id : u.id);
  }
  assert.ok(!u.invulnerable);
  damage(foe, u, c, 1, 'TRUE');
  assert.ok(u.hp < u.maxHp);
});

test('奎隆两管生命、弗莱蒙特三管与本地黑棺上限', () => {
  const { w, add } = arena();
  const u = add(byName('奎隆，摩诃萨埵权化'));
  stationary(add(soldier, 'RED', 3));
  for (let i = 0; i < 100; i++) w.stepTick();
  assert.equal(u.stage, 2);
  assert.equal(u.hp, 1626);
  u.hp = 0;
  w.stepTick();
  assert.deepEqual([u.stage, u.hp], [3, 1626]);
  const f = add(def('2080'), 'BLUE', -20);
  f.chargesHeld = 3;
  assert.ok(Math.abs(mitigation(f, null, 'ARTS') - 0.55) < 1e-6);
  add(soldier, 'RED', -10).hp = 0;
  w.stepTick();
  assert.ok(!f.coffins);
  for (let i = 0; i < 6; i++) add(soldier, 'RED', -17, i - 3).hp = 0;
  stationary(add(soldier, 'RED', -22));
  f.hp = 0;
  w.stepTick();
  assert.deepEqual([f.maxHp, f.phase, f.hp, f.coffins], [def('2080').hp, 2, Math.round(f.maxHp * 0.35), 4]);
  f.hp = 0;
  w.stepTick();
  assert.deepEqual([f.phase, f.hp], [3, Math.round(f.maxHp * (0.25 + 4 * 0.025))]);
  f.hp = u.hp = 0;
  w.stepTick();
  assert.ok(!w.all.includes(f) && !w.all.includes(u));
});

test('凋零骑士在前 16 秒内实际打出三枚延迟爆炸箭，远处目标不受影响', () => {
  const { w, add } = arena();
  const u = add(byName('凋零骑士'));
  const skill = u.engine.skills.find((s) => s.prefabKey === 'TripleAttack');
  assert.deepEqual([skill.initCooldown, skill.cooldown], [10, 16]);
  const targets = [-2, 0, 2].map((y) => stationary(add(soldier, 'RED', 2, y)));
  const far = stationary(add(soldier, 'RED', 10));
  const arrows = [];
  w.onNativeFx = (kind, p) => { if (p.kind === 'blastArrow') arrows.push([kind, w.tick]); };
  while (w.tick < 160) w.stepTick();
  assert.equal(arrows.length, 6);
  assert.deepEqual(arrows.map(([kind]) => kind), [...Array(3).fill('telegraph'), ...Array(3).fill('explode')]);
  assert.equal(arrows[3][1] - arrows[0][1], 25);
  // Each target takes at least the full arrow after its own distance reduction.
  for (const v of targets) {
    const distance = Math.hypot(v.x - u.x, v.y - u.y);
    assert.ok(v.maxHp - v.hp >= Math.round(768 * (1 - 0.07 * (distance - 1.5) / 4)));
  }
  assert.equal(far.hp, far.maxHp);
});
test('all nominations point to playable definitions with the assigned role and tier', () => {
  assert.equal(new Set(selected.map((d) => d.id)).size, selected.length);
  assert.equal(selected.length, 381);
  assert.ok(!selected.some((u) => u.id === 'enemy_10123_uareap'));
  assert.ok(!defs.some((u) => u.id === 'enemy_10123_uareap'));
  assert.equal(defs.find((u) => u.id === 'enemy_10123_uareap_2').tier, 3);
  assert.equal(additions.length, 150);
  for (const d of selected) {
    const u = defs.find((u) => u.id === d.id);
    const patch = require('../data/rb_units_report.json').savedOverrides[d.id];
    assert.deepEqual([u.name, u.tier, u.role], [d.name, patch?.tier ?? d.tier, patch?.role ?? d.role], d.id);
  }
  for (const u of additions.flatMap((d) => [d, ...(d.reinforcements ?? [])])) {
    assert.ok(u.skel && u.bodyRadius > 0 && u.attackClip && u.idleClip && u.moveClip && hasAttackFx(u.fxKind), u.name);
    assert.ok(existsSync('public/assets/local/rb/faces/' + u.modelId + '.png'), u.modelId);
    verifyClips(u);
  }
});

function simulate(d) {
  const { w, add } = arena();
  const u = add(d);
  const friend = add(soldier, 'BLUE', -1);
  friend.hp = 100;
  friend.atk = 1;
  for (const x of [1, 2.5])
    Object.assign(add(soldier, 'RED', x), { hp: 500000, maxHp: 500000, atk: 5, speed: 0 });
  // Isolated wounded units expose leaked heals, damage, control and auras.
  const remote = [stationary(add(soldier, 'BLUE', -40)), stationary(add(soldier, 'RED', 40))];
  for (const v of remote) v.hp = 2000;
  for (let i = 0; i < 300; i++) {
    if (i === 95) u.hp = Math.max(1, Math.round(u.hp * 0.3));
    if (d.adapted && [172, 232, 292].includes(i)) u.hp = 0;
    w.stepTick();
    for (const v of remote) {
      if (v.hp !== 2000 || v.maxHp !== 100000 || v.elem || v.stun || v.cold || v.tomb ||
          v.fieldHaste || v.fieldSlow || v.armorPenalty || v.armor || v.command || v.engineHaste ||
          v.ashBonus || v.healTargets?.length || v.slow || v.hitShield || v.invulnerable)
        throw Error('Remote unit affected on tick ' + w.tick + ' by ' + d.id);
    }
    for (const actor of w.all) verifyClips(actor);
    if (i % 25 === 0 || [172, 232, 292, 299].includes(i)) finite(w);
  }
  return w.computeHash();
}
test('each eligible unit completes a 300 tick battle with finite state, including death and recovery', () => {
  const failures = [];
  for (const d of defs) {
    try {
      const hash = simulate(d);
      if (d.adapted) assert.equal(simulate(d), hash);
    } catch (e) {
      failures.push(d.id + ' ' + e.message + ' ' + e.stack.split('\n')[1]);
    }
  }
  assert.deepEqual(failures, []);
});

test('移动单位及召唤物的射程、技能和光环均有局部上限', () => {
  for (const u of defs) {
    assert.doesNotMatch([u.abilityText, u.casting?.hint].join(' '), /全场|全图|无限范围|全体敌人/);
    for (const v of [u, u.brood, u.engine?.child, u.bossData?.token, ...(u.reinforcements || [])]) {
      if (!v) continue;
      if (v.casting?.radius != null)
        assert.ok(v.casting.radius > 0 && v.casting.radius <= 7);
      for (const r of [v.range, v.auraRange, v.engine?.reach, v.native?.reach,
        v.chalice?.radius, v.chefAura?.radius, v.flyPulse?.radius,
        ...Object.values(v.adapted?.skills || {}).flatMap((s) => [s.range_radius, s.projectile_range])])
        if (r != null) assert.ok(r >= 0 && r <= 7, u.id + ' ' + r);
    }
    const forms = u.engine?.forms;
    if (forms?.stone || forms?.husk || forms?.reborn) assert.ok(c.tierValuation.balance.phaseHp[u.family] < 1);
  }
});

test('mixed squads exercise delayed skills, battlefield effects and cross-team minions', () => {
  for (let i = 0; i < additions.length; i += 8) {
    const { w, add } = arena();
    for (let n = 0; n < 8; n++) {
      const d = additions[(i + n) % additions.length];
      for (const side of ['BLUE', 'RED']) {
        const u = add(d, side, (side === 'BLUE' ? -1 : 1) * (1 + n % 2), Math.floor(n / 2) - 2);
        u.hp = u.maxHp *= 15;
      }
    }
    for (let n = 0; n < 560; n++) {
      w.stepTick();
      for (const actor of w.all) verifyClips(actor);
      if (n % 20 === 0 || n === 559) finite(w);
    }
  }
});

test('blood debt is team-local and changes an allied archer’s released projectile', () => {
  const { w, add } = arena();
  const blue = add(def('1278')), red = add(def('1278'), 'RED', 2);
  add(def('1277')).hp = add(def('1279')).hp = 0;
  blue.cd = red.cd = 2;
  const hits = [];
  w.onLaunch = (source, v, event, action) => hits.push([source.side, action.payload.damageType]);
  for (let n = 0; n < 9; n++) w.stepTick();
  assert.deepEqual(hits, [['BLUE', 'ARTS'], ['RED', 'PHYSICAL']]);
});

test('引星棘刺双投脱手后各自漂移、伤害、减疗和回复至到期，阵亡后统计仍归原主', () => {
  const { w, add } = arena();
  const caster = add(byName('引星棘刺'));
  const v = stationary(add(soldier, 'RED', 3));
  const patient = stationary(add(soldier, 'BLUE', 3, 0.95));
  patient.hp = 20000;
  caster.castReady = 0;
  for (let i = 0; i < 16; i++) w.stepTick();
  assert.deepEqual(w.fields.map((z) => [z.start, z.end]), [[1, 151], [16, 166]]);
  const before = w.stats.summary(w.tick);
  caster.hp = 0;
  for (let t = 17; t <= 150; t++) w.stepTick();
  assert.ok(!w.all.includes(caster));
  assert.ok(w.fields.every((z) => z.x > 4 && z.r > 2 && z.sourceId === caster.id));
  assert.ok(v.antiHealUntil > w.tick);
  const after = w.stats.summary(w.tick);
  assert.ok(after.healing > before.healing && after.damage > before.damage);
  w.stepTick();
  assert.equal(w.fields.length, 1);
  for (let t = 152; t <= 166; t++) w.stepTick();
  assert.equal(w.fields.length, 0);
  assert.ok(v.antiHealUntil <= w.tick);
  const row = w.stats.summary(w.tick).rows.find((r) => r.unitId === caster.unitId);
  assert.equal(row.types.ARTS, v.maxHp - v.hp);
  // Two pulses of the first throw and one of the second landed with the caster still present.
  assert.equal(row.types.ARTS - before.damage, 27 * Math.round(caster.atk * 1.8));
  assert.equal(row.healing, 30 * Math.round(caster.atk * 0.18));
  const hp = [patient.hp, v.hp];
  for (let i = 0; i < 12; i++) w.stepTick();
  assert.deepEqual([patient.hp, v.hp], hp);
});

test('扎罗重生及显形后的无敌期不吸引攻击，结束后重新参与仇恨排序', () => {
  const { w, add } = arena();
  const wolf = add(byName('扎罗，“狼之主”'), 'RED', 2);
  const archer = add(byName('弩手'));
  const other = stationary(add(soldier, 'RED', 3.5));
  Object.assign(archer, { range: 5, hp: 1e6, maxHp: 1e6, speed: 0 });
  Object.assign(wolf, { speed: 0, cd: 1000 });
  w.stepTick();
  assert.equal(archer.targetId, wolf.id);
  damage(archer, wolf, c, 100, 'TRUE');
  w.stepTick();
  assert.equal(wolf.form, 'reborn');
  const fired = [];
  w.onLaunch = (u, v) => { if (u === archer) fired.push(v.id); };
  for (let i = 0; i < 405; i++) w.stepTick();
  assert.ok(wolf.visible && wolf.engineImmune && !wolf.engineHidden);
  const wisdel = stationary(add(byName('维什戴尔')));
  wisdel.shadows = 1;
  while (w.tick % 25) w.stepTick();
  assert.deepEqual(wisdel.shadowTargets, [other.id]);
  archer.cd = 0;
  w.stepTick();
  assert.equal(archer.targetId, other.id);
  assert.ok(fired.length > 0 && fired.every((id) => id === other.id));
  other.hp = 0;
  w.stepTick();
  assert.equal(archer.targetId, null);
  for (let i = 0; i < 100; i++) w.stepTick();
  assert.ok(!wolf.engineImmune);
  archer.cd = 0;
  w.stepTick();
  assert.equal(archer.targetId, wolf.id);
});

test('朔壳普攻射程边缘能召唤身形，起手、落地、免伤和冷却均按实战计时', () => {
  const { w, add } = arena();
  const u = add(def('2126'));
  const v = stationary(add(soldier, 'RED', u.range + 0.1));
  for (let i = 0; i < 199; i++) w.stepTick();
  assert.ok(!u.body && !u.moving);
  w.stepTick();
  const body = w.all.find((a) => a.id === u.body);
  assert.equal(body.unitId, 'enemy_2128_dysuib');
  assert.equal(body.parentId, u.id);
  assert.equal(body.born, 200);
  assert.equal(u.clocks.body, 740);
  assert.ok(body.visible && !body.waiting && body.hp > 0 && u.invulnerable);
  assert.ok(Math.hypot(body.x - v.x, body.y - v.y) >= body.radius + v.radius - 1e-6);
  assert.equal(combatPose(u, w.tick).clip, 'Skill_2');
  assert.equal(combatPose(body, w.tick).clip, 'Start');
  for (let i = 0; i < 38; i++) w.stepTick();
  assert.ok(body.visible && !combatPose(body, w.tick) && body.idleClip === 'Idle');
  for (let i = 238; i < 500; i++) w.stepTick();
  assert.ok(!w.all.includes(body) && !u.invulnerable);
  for (let i = 500; i < 739; i++) w.stepTick();
  assert.ok(!u.body);
  w.stepTick();
  assert.ok(u.body && u.body !== body.id);
});

test('散华骑士团学徒蓄力 3 秒并同步预警，烛骑士保持 2 秒', () => {
  for (const [id, duration] of [['enemy_1184_cadkgt', 3], ['enemy_1184_cadkgt_3', 2]]) {
    const { w, add } = arena();
    const u = add(defs.find((d) => d.id === id));
    const foe = stationary(add(soldier, 'RED', 1.4));
    u.cd = 999;
    const warnings = [];
    w.onNativeFx = (kind, p) => { if (kind === 'telegraph') warnings.push(p.dur); };
    const s = u.adapted.skills.ChargeAttack;
    w.stepTick(); // Establish first contact before advancing the initial cooldown.
    w.tick = s.first - 1;
    w.stepTick();
    assert.deepEqual(warnings, [duration]);
    assert.equal(u.channel.end, w.tick + 10 * duration);
    for (let i = 1; i < duration * 10; i++) w.stepTick();
    assert.equal(foe.hp, foe.maxHp);
    w.stepTick();
    assert.equal(foe.maxHp - foe.hp, Math.round(u.atk * s.atk_scale));
  }
});

test('烛骑士换目标、原目标阵亡和短暂无目标都不重置蓄力，按时命中当前目标或原落点', () => {
  for (const mode of ['nearer', 'death', 'empty']) {
    const { w, add } = arena();
    const u = stationary(add(byName('烛骑士薇薇安娜')));
    const first = stationary(add(soldier, 'RED', 3));
    const other = stationary(add(soldier, 'RED', -6));
    const events = [];
    w.onNativeFx = (kind, p) => events.push([kind, w.tick, p.x]);
    const s = u.adapted.skills.ChargeAttack;
    w.stepTick(); // Establish first contact before advancing the initial cooldown.
    w.tick = s.first - 1;
    w.stepTick();
    const { start, end } = u.channel;
    assert.equal(end - start, 20);
    for (let i = 1; i < 20; i++) {
      if (i === 3 && mode !== 'nearer') first.hp = 0;
      if (i === 8) other.x = -1.4;
      if (i === 14 && mode === 'empty') other.x = 6;
      w.stepTick();
      assert.deepEqual([u.channel.start, u.channel.end, u.leaderPose.start], [start, end, start]);
      assert.ok(u.visible);
      if (i === 9) assert.deepEqual([u.channel.id, u.facing, u.channel.aimX], [other.id, -1, -1.4]);
      assert.equal(other.hp, other.maxHp);
    }
    w.stepTick();
    assert.equal(u.channel, null);
    assert.deepEqual(events, [['telegraph', start, 3], ['scorchBurst', end, mode === 'empty' ? 3 : -1.4]]);
    assert.equal(other.maxHp - other.hp, mode === 'empty' ? 0 : Math.round(u.atk * s.atk_scale));
    if (mode === 'nearer') assert.equal(first.hp, first.maxHp);
    assert.equal(u.clocks.ChargeAttack, start + s.cd);
  }
});

test('烛骑士起手后缴械不重置进度，眩晕和冻结会终止显形和蓄力', () => {
  for (const control of ['stun', 'frozen', 'engineStun', 'engineFrozen']) {
    const { w, add } = arena();
    const u = stationary(add(byName('烛骑士薇薇安娜')));
    const v = stationary(add(soldier, 'RED', 2));
    w.stepTick(); // Establish first contact before advancing the initial cooldown.
    w.tick = u.adapted.skills.ChargeAttack.first - 1;
    w.stepTick();
    const { end } = u.channel;
    u.engineDisarmed = true;
    w.stepTick();
    assert.equal(u.channel.end, end);
    u.engineDisarmed = false;
    u[control] = 1;
    w.stepTick();
    assert.ok(!u.channel && !u.leaderPose && u.revealUntil <= w.tick);
    while (w.tick <= end) w.stepTick();
    assert.equal(v.hp, v.maxHp);
  }
});

test('凯尔希开技前后按目标边缘计算 5.9 格射程，保留 170% 治疗倍率', () => {
  const { w, add } = arena();
  const u = add(byName('凯尔希·思衡托'));
  const a = stationary(add(soldier, 'RED', 5.91));
  u.speed = 0;
  assert.deepEqual([u.range, u.casting.healRadius, u.casting.healScale, u.casting.scale], [5.9, 3, 1.7, 1.22]);
  const edge = u.range + a.radius;
  a.x = edge + 0.01;
  w.stepTick();
  assert.equal(u.castStart, undefined);
  a.x = edge;
  w.stepTick();
  assert.equal(u.castStart, 2);
  a.x = edge + 0.01;
  for (let i = 0; i < 40; i++) w.stepTick();
  assert.equal(a.hp, a.maxHp);
  a.x = edge;
  for (let i = 0; i < 40; i++) w.stepTick();
  assert.ok(a.hp < a.maxHp);
});

test('真言首次接敌开技，持续 40 秒，80 秒周期到达后实际第二次开技', () => {
  const { w, add } = arena();
  const u = add(byName('真言'));
  for (let i = 0; i < 250; i++) w.stepTick();
  assert.equal(u.castStart, undefined);
  stationary(add(soldier, 'RED', u.x + 2, u.y));
  w.stepTick();
  const start = w.tick;
  assert.equal(u.castStart, start);
  assert.equal(u.castUntil - u.effectAt, 400);
  assert.equal(u.castReady, start + 800);
  while (w.tick < start + 799) w.stepTick();
  assert.equal(u.castStart, start);
  for (let i = 0; i <= Math.ceil(u.bat * 10) && u.castStart === start; i++) w.stepTick();
  assert.ok(u.castStart >= start + 800 && u.castStart <= start + 800 + Math.ceil(u.bat * 10));
});

test('真言 S3 双方均可在 7 格起手、转向新目标且不向 3 格追近', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const dir = side === 'BLUE' ? 1 : -1, enemy = dir === 1 ? 'RED' : 'BLUE';
    const u = add(byName('真言'), side);
    const a = stationary(add(soldier, enemy, 7 * dir));
    const b = stationary(add(soldier, enemy, -6.8 * dir));
    const far = stationary(add(soldier, enemy, 7.2 * dir, 2));
    Object.assign(u, { facing: -dir, castReady: 0 });
    a.taunt = 3;
    w.stepTick();
    assert.equal(u.castStart, 1);
    assert.equal(u.facing, dir);
    a.hp = 0;
    for (let i = 0; i < 22; i++) {
      w.stepTick();
      assert.equal(u.facing, -dir);
      assert.equal(u.targetId, b.id);
      assert.ok(!u.moving && u.x === 0);
    }
    assert.ok(b.hp < b.maxHp && b.palsy > 0);
    assert.equal(far.hp, far.maxHp);
    assert.ok(!far.palsy);
  }
});

test('黍 S3 每七步治疗，随治疗目标提供支援，不播种、不拉回、不延长普攻射程', () => {
  const { w, add } = arena();
  const u = add(byName('黍'));
  const ally = stationary(add(soldier, 'BLUE', -1.5));
  const foe = stationary(add(soldier, 'RED', 1));
  ally.hp = 1000;
  u.castReady = 0;
  for (let i = 0; i < 3; i++) w.stepTick();
  assert.equal(ally.hp, 1000 + Math.round(u.atk * 2.25));
  assert.equal(u.range, 1.05);
  assert.equal(u.field, undefined);
  assert.equal(u.patient, ally.id);
  assert.equal(u.nextHarvest, w.tick + 7);
  assert.equal(foe.maxHp - foe.hp, Math.round(u.atk * 1.5));
  const hp = ally.hp;
  for (let i = 0; i < 6; i++) w.stepTick();
  assert.equal(ally.hp, hp);
  w.stepTick();
  assert.equal(ally.hp - hp, 85 + Math.round(u.atk * 2.25));
  foe.x = -2.6;
  w.stepTick();
  assert.equal(ally.harvest, 0.25);
  assert.equal(foe.sownPoint, undefined);
  foe.x = 3;
  w.stepTick();
  assert.equal(foe.x, 3);
  assert.equal(ally.harvest, 0);
  const end = u.castUntil;
  while (w.tick < end) {
    w.stepTick();
    assert.equal(u.field, undefined);
    assert.equal(foe.sownPoint, undefined);
  }
});

test('a channel exposes a hidden caster and can be interrupted', () => {
  const { w, add } = arena();
  const u = add(def('1184'));
  const foe = add(soldier, 'RED', 2);
  foe.hp = foe.maxHp = 50000;
  foe.speed = 0;
  w.stepTick();
  assert.equal(u.visible, false);
  while (w.tick < u.adapted.skills.ChargeAttack.first) w.stepTick();
  assert.ok(u.visible && u.channel && u.leaderPose.clip === 'Skill_Loop');
  u.stun = 10;
  w.stepTick();
  assert.ok(!u.channel && !u.leaderPose);
  w.stepTick();
  assert.equal(u.visible, false);
});

test('rampage follows the shared elemental lockout and briefly disrupts the target', () => {
  const { w, add } = arena();
  const u = add(def('2134'));
  const v = add(soldier, 'RED', 1.5);
  Object.assign(v, { hp: 50000, maxHp: 50000, atk: 1, cd: 999, speed: 0 });
  u.atk = 2000;
  for (let n = 0; n < 100 && !v.elem?.until; n++) w.stepTick();
  assert.equal(v.elem?.type, 'rampage');
  assert.equal(v.elem.until - w.tick, 100);
  assert.equal(v.palsy, 1);
});

test('an ejected traffic officer has its own sprite and only temporary stealth', () => {
  const { w, add } = arena();
  const u = add(def('1332'));
  u.hp = 0;
  for (let i = 0; i < 4; i++) w.stepTick();
  const child = w.all.find((v) => v.parentId === u.id);
  assert.equal(child.family, '1333');
  assert.ok(!child.visible);
  for (let i = 0; i < 55; i++) w.stepTick();
  assert.ok(child.visible);
});

test('ammo depletion swaps the shredder to melee and a caretaker can replenish it', () => {
  const { w, add } = arena();
  const u = add(def('1216'));
  const healer = add(def('10089'), 'BLUE', -1);
  stationary(add(soldier, 'RED', 1.3));
  u.rounds = 0;
  w.stepTick();
  assert.equal(u.range, 0.9);
  for (let n = 0; n < healer.adapted.skills.RangeHeal.first + 2; n++) w.stepTick();
  assert.ok(u.rounds > 0 && u.range === u.origin.range);
});
test('骸骨拷打者仅从五格内敌我阵亡获得 8% 治疗和 6% 加攻，满十层后只回血', () => {
  const { w, add } = arena();
  const u = add(byName('萨卡兹骸骨拷打者'));
  const base = u.atk;
  u.engineFixed = true;
  u.hp = 1;
  function fall(side, x) {
    add(soldier, side, x).hp = 0;
    w.stepTick();
    w.stepTick();
  }
  fall('RED', 5.01);
  assert.deepEqual([u.hp, u.atk], [1, base]);
  const heal = Math.round(u.maxHp * 0.08);
  for (let i = 1; i <= 11; i++) {
    fall(i % 2 ? 'BLUE' : 'RED', 5);
    assert.equal(u.hp, 1 + i * heal);
    assert.equal(u.atk, Math.round(base * (1 + Math.min(i, 10) * 0.06)));
  }
  assert.equal(w.stats.match.get(u.unitId).healing, 11 * heal);
});

test('骸骨拷打者每秒附近阵亡一人时，持续每秒 380 真伤仍能将其击倒', () => {
  const { w, add } = arena();
  const u = add(byName('萨卡兹骸骨拷打者'));
  const foe = stationary(add(soldier, 'RED', 1.2));
  foe.atk = 38;
  u.engineFixed = true;
  for (let t = 1; t <= 200 && u.hp > 0; t++) {
    if (t % 10 === 0) add(soldier, t % 20 ? 'RED' : 'BLUE', 3, 1).hp = 0;
    damage(foe, u, c, 1, 'TRUE');
    w.stepTick();
  }
  assert.ok(u.hp <= 0 && w.tick > 100 && w.tick < 150);
  assert.equal(w.all.filter(v => v.family === '1367').length, 2);
});

test('血珀两条生成路径均不挡路、不吸引索敌，二十人沿上墙推进与空路一致', () => {
  function march(parentId) {
    const { w, add } = arena();
    const parent = parentId && add(defs.find((d) => d.id === parentId), 'RED', 0, 6.5);
    if (parent?.family === '1547') {
      summon(w, parent);
      summon(w, parent);
      w.all = w.pendingChildren.splice(0);
    } else if (parent) {
      w.stepTick();
      parent.hp = 0;
      w.stepTick();
    }
    const amber = w.all.filter((u) => u.family === '1367');
    assert.equal(amber.length, parentId ? 2 : 0, parentId);
    assert.ok(amber.every((u) => !occupiesSpace(u)));
    const troop = Array.from({ length: 20 }, (_, i) => add(soldier, 'BLUE',
      -1 - Math.floor(i / 4), 6.5 - i % 4));
    for (let i = 0; i < 25; i++) w.stepTick();
    assert.ok(troop.every((u) => !u.targetId && !u.shot && u.moving));
    assert.ok(troop[0].x > 0);
    const path = troop.map((u) => [u.x, u.y]);
    for (let i = 0; i < 90; i++) w.stepTick();
    assert.ok(!w.all.some((u) => u.family === '1367'));
    return path;
  }
  const clear = march();
  for (const id of ['enemy_1363_spnshd', 'enemy_1363_spnshd_2', 'enemy_1364_spnaxe_2', 'enemy_1547_blord'])
    assert.deepEqual(march(id), clear, id);
  for (const d of defs.flatMap((v) => v.reinforcements ?? []).filter((u) => !u.air && u.speed === 0))
    assert.ok(!occupiesSpace(d), d.unitId);
  assert.ok(occupiesSpace({ minion: true, speed: 1, runner: true, supportOnly: true }));
  assert.ok(occupiesSpace({ speed: 0, engineRoot: true }));
});

test('rebirth and summoned support survive cleanup, with finite lifetimes', () => {
  const { w, add } = arena();
  const u = add(def('2037')), v = add(def('2071'), 'RED', 1);
  u.hp = v.hp = 0;
  w.stepTick();
  assert.equal(u.phase, 2);
  assert.equal(u.maxTargets, 5);
  assert.ok(w.all.some((x) => x.parentId === v.id && x.family === '2073'));
  for (let i = 0; i < 301; i++) w.stepTick();
  assert.ok(!w.all.some((x) => x.parentId === v.id));
});
test('absorbed damage consumes the shield and true damage bypasses it', () => {
  const { add } = arena();
  const u = add(def('10210')), v = add(soldier, 'RED', 1);
  damage(v, u, c, 0.1);
  assert.ok(u.hp === u.maxHp && u.barrier < u.maxHp && u.barrier > 0);
  const before = u.barrier;
  damage(v, u, c, 1, 'TRUE');
  assert.equal(u.hp, u.maxHp - v.atk);
  assert.equal(u.barrier, before);
});

test('第六版仅追加 43 个完整编号，保留既有提名，所有派生体有对应特效', () => {
  const group = defs.filter((d) => d.sixth);
  assert.equal(group.length, 43);
  assert.deepEqual(group.map((u) => u.id).sort(), selected.slice(323, 366).map((u) => u.id).sort());
  assert.equal(defs.find((d) => d.id === 'enemy_1104_lfkght_3').tier, 4);
  for (const d of group) {
    for (const v of [d, ...(d.reinforcements || [])]) {
      assert.ok(v.range <= 6.5 && v.modelScale > 0 && v.visualHeight > 0, v.name);
      assert.ok(hasAttackFx(v.fxKind) && !['orb', 'bolt'].includes(v.fxKind), v.name);
    }
    const { w, add } = arena();
    const u = add(d);
    u.speed = 0;
    const v = stationary(add(soldier, 'RED', 2));
    const far = stationary(add(soldier, 'RED', 30));
    far.atk *= 10;
    for (let i = 0; i < 180; i++) {
      if (i === 155) u.hp = Math.floor(u.maxHp * 0.4);
      if (i === 167) u.hp = 0;
      w.stepTick();
      if (i % 20 === 0) finite(w);
      assert.ok(v.hp > 0 && far.hp === far.maxHp && !far.fieldSlow && !far.suppressedUntil &&
        !far.stun && !far.elem && far.visible, d.id + ' tick ' + w.tick);
    }
  }
});

test('圣愚两侧行军不空放，国度选六格内敌群，跳过近身诱饵与播撒击杀的目标', () => {
  for (const dir of [1, -1]) {
    const { w, add } = arena();
    const foe = dir === 1 ? 'RED' : 'BLUE';
    const u = stationary(add(def('1603'), dir === 1 ? 'BLUE' : 'RED'));
    for (let i = 0; i < 250; i++) w.stepTick();
    assert.equal(u.contactTick, null);
    const bait = stationary(add(soldier, foe, dir));
    for (const y of [-1, 0, 1]) stationary(add(soldier, foe, 2 * dir, y)).hp = 1;
    const group = [-1, 0, 1].map(y => stationary(add(soldier, foe, 5.8 * dir, y)));
    for (let i = 0; i < 149; i++) w.stepTick();
    assert.ok(!w.fields?.length);
    w.stepTick();
    const zone = w.fields.find(a => a.kind === 'domain');
    assert.deepEqual([zone.x, zone.y, zone.r], [5.5 * dir, 0.5, 2]);
    assert.ok(group.every(v => v.domainTick === w.tick));
    assert.notEqual(bait.domainTick, w.tick);
  }
});

test('标准 2v2 两侧惘核越过地面敌军继续飞行，受控时停步，脱离圣愚后失去护卫效果，满 14 秒消散', () => {
  for (const dir of [1, -1]) {
    const { w, add } = arena(standardConfig(c, 2, 77, defs));
    const u = stationary(add(def('1603'), dir === 1 ? 'BLUE' : 'RED'));
    const foe = stationary(add(soldier, dir === 1 ? 'RED' : 'BLUE', dir * 3));
    while (w.tick < 150) w.stepTick();
    const cores = w.all.filter((v) => v.parentId === u.id);
    assert.equal(cores.length, 3);
    const hp = foe.hp;
    for (const v of cores) {
      verifyClips(v);
      assert.ok(v.air && v.minion && v.supportOnly && v.moveClip === 'Move');
    }
    cores[0].stun = 2;
    w.stepTick();
    assert.ok(u.coreGuard && !cores[0].moving && cores[1].moving);
    while (w.tick < 240) w.stepTick();
    assert.ok(cores.every((v) => v.moving && v.facing === dir && dir * v.x > 6.5));
    assert.equal(u.coreGuard, false);
    assert.equal(foe.hp, hp);
    while (w.tick < 289) w.stepTick();
    assert.ok(cores.every((v) => v.hp > 0));
    w.stepTick();
    assert.ok(cores.every((v) => v.hp <= 0));
  }
});

test('友方黑蛇倒下时圣愚的三片国度也瞄准敌阵，无目标则等敌人进入六格', () => {
  const { w, add } = arena();
  const u = stationary(add(def('1603')));
  const snake = stationary(add(soldier, 'BLUE', -2));
  snake.name = '不死的黑蛇';
  w.stepTick();
  snake.hp = 0;
  w.stepTick();
  assert.ok(u.serpent && !w.fields?.length);
  const foe = stationary(add(soldier, 'RED', 5));
  w.stepTick();
  assert.deepEqual(w.fields.map(a => [a.x, a.y]), [[5.5, -2.5], [5.5, 0.5], [5.5, 3.5]]);
  assert.equal(foe.domainTick, w.tick);
  w.stepTick();
  assert.equal(w.fields.length, 3);
});

test('最后的圣愚在第 15 秒播撒，国度 140 步不叠加，丧亡的赐告可承受且只触发一次', () => {
  const { w, add } = arena();
  const u = stationary(add(def('1603')));
  const v = stationary(add(soldier, 'RED', 3));
  v.role = null; // Isolate Arts resistance from distance falloff.
  v.res = 50;
  const out = stationary(add(soldier, 'RED', 5.51));
  const edge = stationary(add(soldier, 'RED', 5.5, 2.5));
  const ally = stationary(add(soldier, 'BLUE', 3, 1));
  const far = stationary(add(soldier, 'RED', 9));
  while (w.tick < 149) w.stepTick();
  assert.ok(!w.fields?.length);
  w.stepTick();
  const zone = w.fields.find((a) => a.kind === 'domain');
  assert.deepEqual([zone.start, zone.end, zone.x, zone.y, zone.r], [150, 290, 3.5, 0.5, 2]);
  assert.equal(actionInterval(edge, 10), 20);
  assert.equal(actionInterval(v, 10), 20);
  assert.equal(actionInterval(ally, 10), 10);
  assert.equal(actionInterval(out, 10), 10);
  assert.equal(w.all.filter((a) => a.parentId === u.id).length, 3);
  w.fields.push({ ...zone });
  const before = [v.hp, out.hp, ally.hp];
  const bursts = [];
  w.onNativeFx = (kind, p) => {
    if (kind === 'operator' && p.key === 'enemy_hlystp_skill02_hit') bursts.push([p.x, p.y]);
  };
  u.hp = u.maxHp / 2 - 1;
  w.stepTick();
  assert.equal(actionInterval(v, 10), 20);
  assert.equal(mitigation(u, v, 'PHYSICAL'), 0.35);
  assert.equal(mitigation(u, v, 'TRUE'), 1);
  assert.equal(before[0] - v.hp, Math.round(u.atk * 3 / 2));
  assert.ok(v.hp > 0);
  assert.deepEqual([out.hp, ally.hp, far.hp], [before[1], before[2], far.maxHp]);
  const after = v.hp;
  w.stepTick();
  assert.equal(v.hp, after);
  assert.deepEqual(bursts, [[v.x, v.y], [edge.x, edge.y]]);
  u.hp = 0;
  while (w.tick < 289) w.stepTick();
  assert.equal(actionInterval(v, 10), 20);
  w.stepTick();
  assert.equal(actionInterval(v, 10), 10);
  assert.equal(w.fields.length, 0);
});

test('子裔链术师组长最多命中六人，末跳也附带凋亡损伤', () => {
  const { w, add } = arena();
  add(defs.find((d) => d.id === 'enemy_1225_dkmage_2'), 'BLUE', -10);
  const targets = [1, 2, 3, 4, 5, 6, 7].map((x) => stationary(add(soldier, 'RED', -10 + x * 0.9)));
  for (let i = 0; i < 15; i++) w.stepTick();
  assert.deepEqual(targets.map((a) => a.elem?.type || null), [...Array(6).fill('apoptosis'), null]);
});

test('左手压制六格内攻击最高的三人，重生一次，链术师只跳三次并留下重生造物', () => {
  const { w, add } = arena();
  const u = stationary(add(defs.find((d) => d.id === 'enemy_1104_lfkght_3')));
  const v = stationary(add(soldier, 'RED', 4));
  const other = stationary(add(soldier, 'RED', 1.8));
  const third = stationary(add(soldier, 'RED', 3));
  const fourth = stationary(add(soldier, 'RED', 5));
  other.atk = 300;
  third.atk = 200;
  fourth.atk = 100;
  const far = stationary(add(soldier, 'RED', 7));
  v.atk = 500;
  far.atk = 900;
  while (w.tick < 100) w.stepTick();
  assert.equal(effectiveAtk(v), 250);
  assert.equal(effectiveAtk(other), 150);
  assert.equal(effectiveAtk(third), 100);
  assert.equal(effectiveAtk(fourth), 100);
  assert.equal(effectiveAtk(far), 900);
  u.hp = 0;
  w.stepTick();
  assert.equal(u.recoverEnd, w.tick + 50);
  while (w.tick < 151) w.stepTick();
  assert.ok(!u.invulnerable);
  u.hp = 0;
  w.stepTick();
  assert.ok(u.dead);
  const mage = add(def('1225'), 'BLUE', -10);
  const targets = [1, 2, 3, 4, 5].map((x) => stationary(add(soldier, 'RED', -10 + x)));
  for (let i = 0; i < 15; i++) w.stepTick();
  assert.deepEqual(targets.map((a) => a.elem?.type || null), ['apoptosis', 'apoptosis', 'apoptosis', 'apoptosis', null]);
  assert.ok(targets.every((v, i) => i === 0 || v.hp > targets[i - 1].hp));
  mage.hp = 0;
  w.stepTick();
  assert.ok(w.all.some((v) => v.parentId === mage.id && v.family === '1221'));
});

test('机械犬专注攻击附侵蚀，破盾打断联动，机械之心仅在近处搭档存活时修复，双倒启动涅槃', () => {
  const { w, add } = arena();
  const u = stationary(add(def('8010')));
  const v = stationary(add(soldier, 'RED', 1.5));
  const far = stationary(add(soldier, 'RED', 9));
  far.role = '坦克';
  w.stepTick();
  const dog = w.all.find((a) => a.parentId === u.id);
  assert.ok(dog?.dogModule);
  while (w.tick < 25) w.stepTick();
  assert.equal(v.elem?.type, 'erosion');
  assert.equal(u.hitShield, 7);
  for (let i = 0; i < 6; i++) damage(v, u, c, 1, 'PHYSICAL');
  assert.equal(u.hitShield, 1);
  assert.ok(!u.linkBroken && !dog.stun);
  damage(v, u, c, 1, 'ARTS');
  w.stepTick();
  assert.ok(dog.stun && !u.hitShield);
  u.hp = 0;
  w.stepTick();
  assert.ok(u.repaired && u.invulnerable && u.phase === 1);
  w.stepTick();
  assert.ok(u.hp > 1 && u.hp < u.maxHp);
  dog.hp = 0;
  w.stepTick();
  assert.equal(u.phase, 2);
  const before = v.hp;
  for (let i = 0; i < 30; i++) w.stepTick();
  assert.ok(v.hp < before && v.breakUntil > w.tick);
  assert.equal(far.hp, far.maxHp);
  assert.ok(w.all.some((a) => a.parentId === u.id && a.advanced));
  finite(w);
});

test('补给车只强化五格内造物，凋亡随攻击生效，离开后恢复', () => {
  const { w, add } = arena();
  const truck = stationary(add(def('1224'), 'BLUE', -2));
  const u = add(def('1222'));
  u.hp = 0;
  const v = stationary(add(soldier, 'RED', 1));
  w.stepTick();
  const child = w.all.find((a) => a.parentId === u.id);
  assert.equal(child.rebornGuard, 0.9);
  for (let i = 0; i < 10; i++) w.stepTick();
  assert.equal(effectiveAtk(child), child.atk * 1.1);
  assert.equal(v.elem?.type, 'apoptosis');
  truck.x = -8;
  w.stepTick();
  assert.equal(effectiveAtk(child), child.atk);
});

test('轰击者炮弹离手后固定落点，四秒到期时只命中范围内目标', () => {
  const { w, add } = arena();
  const u = add(def('1361'));
  const v = stationary(add(soldier, 'RED', 2));
  const other = stationary(add(soldier, 'RED', 3));
  for (let i = 0; i < 10 && !w.fields?.length; i++) w.stepTick();
  const field = w.fields.find((a) => a.kind === 'shell');
  assert.equal(field.end - field.start, 40);
  v.x = 8;
  u.cd = 200;
  while (w.tick < field.end - 1) w.stepTick();
  assert.equal(other.hp, other.maxHp);
  w.stepTick();
  assert.ok(other.hp < other.maxHp && v.hp === v.maxHp);
});

test('第七批 14 个编号、阶位、骨骼、头像和攻击特效齐全', () => {
  const group = defs.filter((v) => v.seventh);
  assert.equal(group.length, 14);
  assert.deepEqual(group.map((u) => u.id).sort(), selected.slice(366, 380).map((u) => u.id).sort());
  for (const d of group) {
    assert.equal(d.tier, selected.find((s) => s.id === d.id).tier);
    assert.ok(d.hp > 0 && d.atk > 0 && d.bat > 0 && d.range <= 6.5 && hasAttackFx(d.fxKind));
    assert.ok(existsSync('public/assets/local/rb/faces/' + d.id + '.png'), d.id);
    verifyClips(d);
  }
});

test('两种超新星术师不依赖蒸汽，特战术师双打，溟痕射手仅命中局域三人', () => {
  for (const d of defs.filter((v) => ['1350','1233'].includes(v.family) || v.id === 'enemy_1038_lunmag_2')) {
    const { w, add } = arena();
    const u = add(d);
    const count = d.family === '1038' ? 2 : 3;
    const targets = [-1.5, -0.5, 0.5, 1.5].map((y) => stationary(add(soldier, 'RED', 2, y)));
    const far = stationary(add(soldier, 'RED', 6.6));
    for (let i = 0; i < 20; i++) w.stepTick();
    assert.equal(u.extraTargets.length, count - 1, d.name);
    assert.equal(targets.filter((v) => v.hp < v.maxHp).length, count, d.id);
    assert.equal(far.hp, far.maxHp);
  }
});

test('结构性原理双向主动推进，穿过友军后停下攻击，脱战继续行军', () => {
  for (const dir of [1, -1]) {
    const { w, add } = arena(), side = dir > 0 ? 'BLUE' : 'RED';
    const u = stationary(add(def('8010'), side));
    const foe = stationary(add(soldier, dir > 0 ? 'RED' : 'BLUE', 5 * dir));
    foe.hp = foe.maxHp = 100000;
    const ally = stationary(add(soldier, side, 2 * dir));
    w.stepTick();
    const dog = w.all.find((v) => v.id === u.paired);
    const start = dog.x;
    for (let i = 0; i < 12; i++) w.stepTick();
    assert.ok(dog.moving && (dog.x - start) * dir > 1);
    assert.equal(ally.x, 2 * dir);
    assert.equal(occupiesSpace(dog), false);
    for (let i = 0; i < 38; i++) w.stepTick();
    assert.ok(dog.shot && !dog.moving && dog.x * dir < foe.x * dir);
    const stop = dog.x;
    foe.hp = 0;
    for (let i = 0; i < 12; i++) w.stepTick();
    assert.ok((dog.x - stop) * dir > 0);
  }
});

test('机械师护盾和聚焦召回远端搭档，补召至多一只且不阻挡', () => {
  const { w, add } = arena(), u = stationary(add(def('8010')));
  stationary(add(soldier, 'RED', 3));
  const dogs = () => w.all.filter((a) => a.parentId === u.id && a.hp > 0);
  w.stepTick();
  const dog = dogs()[0];
  assert.equal(occupiesSpace(dog), false);
  dog.x = 8;
  while (w.tick < 10) w.stepTick();
  assert.ok(Math.abs(dog.x - u.x) < 2 && u.hitShield === 7);
  dog.hp = 0;
  w.stepTick();
  while (w.tick < 64) w.stepTick();
  assert.equal(dogs().length, 1);
  dogs()[0].hp = 0;
  while (w.tick < 82) w.stepTick();
  assert.equal(dogs().length, 1);
  assert.ok(u.focus && u.paired === dogs()[0].id);
});

test('仅四族享受环境免除，灵幛在普通地面不扩散远处目标', () => {
  for (const f of ['1158', '1395', '1422', '1425', '1427', '1376', '1415', '10043']) {
    const { w, add } = arena();
    const u = add(defs.find((d) => d.family === f));
    const speed = u.speed;
    for (let i = 0; i < 5; i++) w.stepTick();
    assert.ok(!u.tripReady && !u.sprintSpeed && !u.form?.includes('infection'));
    if (f === '1158' || f === '1395') {
      assert.equal(u.visible, true, f);
      assert.ok(!u.laneEffect && !(u.engineOut > 1));
      continue;
    }
    const at = (x) => stationary(add(soldier, 'RED', u.x + x));
    const first = at(1), mid = at(f === '1427' ? 4 : 2.3), far = at(f === '1427' ? -4.01 : 6);
    if (f === '1427') u.speed = 0;
    if (f === '1376') u.beats = 2;
    const hits = [];
    w.onImpact = (id, target, type) => hits.push(type);
    w.stepTick();
    if (f === '1415') assert.ok(!u.stun && !u.tripReady && mid.hp === mid.maxHp);
    if (f === '10043') assert.equal(u.speed, speed * 3);
    for (let i = 0; i < 15; i++) w.stepTick();
    if (f === '10043') assert.equal(u.speed, speed);
    if (f === '1422') assert.ok(hits.includes('ARTS'));
    if (f === '1425') assert.notEqual(u.form, 'infection');
    if (f === '1427') assert.equal(mid.hp, mid.maxHp, f);
    if (f === '1376') assert.ok(mid.hp < mid.maxHp, f);
    assert.equal(far.hp, far.maxHp, f);
  }
});

test('首发榴弹双倍范围伤害后转近战，雪怪与冰原狂战士仅对冻结目标增伤', () => {
  for (const f of ['1143', '1066', '1193']) {
    const strike = (frozen) => {
      const { w, add } = arena(), u = add(def(f));
      const v = stationary(add(soldier, 'RED', f === '1193' ? 1 : 2));
      const other = stationary(add(soldier, 'RED', v.x + 1));
      v.frozen = frozen ? 50 : 0;
      v.role = other.role = '辅助';
      for (let i = 0; i < 18; i++) w.stepTick();
      if (f === '1143') {
        assert.ok(u.spentLauncher && u.melee && u.range === 0.8 && u.attackClip === 'Attack_B');
        assert.equal(u.speed, u.origin.speed * 3);
        assert.equal(v.maxHp - v.hp, u.atk * 2);
        assert.equal(other.hp, v.hp);
      }
      return v.maxHp - v.hp;
    };
    const normal = strike(false);
    assert.ok(normal > 0);
    assert.equal(strike(true), Math.round(normal * ({ 1143: 1, 1066: 1.5, 1193: 2 })[f]));
  }
});

test('锋盔精锐首次接敌准备 15 秒，只压制一人且仅复活一次', () => {
  const { w, add } = arena(), u = stationary(add(defs.find((v) => v.id === 'enemy_1104_lfkght_2')));
  for (let i = 0; i < 250; i++) w.stepTick();
  const a = stationary(add(soldier, 'RED', 4)), b = stationary(add(soldier, 'RED', 2));
  a.atk = 500;
  b.atk = 300;
  for (let i = 0; i < 149; i++) w.stepTick();
  assert.equal(effectiveAtk(a), 500);
  w.stepTick();
  assert.deepEqual([effectiveAtk(a), effectiveAtk(b)], [250, 300]);
  assert.equal(a.suppressedUntil, w.tick + 250);
  u.hp = 0;
  w.stepTick();
  assert.equal(u.recoverEnd, w.tick + 50);
  for (let i = 0; i < 51; i++) w.stepTick();
  u.hp = 0;
  w.stepTick();
  assert.ok(!w.all.includes(u));
});

test('两款灵幛近身群攻无需地形，五格内额外命中须双方脚下均有污染', () => {
  assert.deepEqual([...new Set(defs.filter((u) => u.laneEffect).map((u) => u.family))].sort(),
    ['10043', '1350', '1376', '1422']);
  const nazg = defs.filter((u) => u.family === '1427');
  assert.equal(nazg.length, 2);
  for (const d of nazg) for (const source of [false, true]) {
    const { w, add } = arena(standardConfig(c, 2, 77, defs));
    const u = add(d);
    u.speed = 0;
    w.stepTick();
    const at = x => stationary(add(soldier, 'RED', x));
    const front = at(1.1), rear = at(-1.3), clean = at(3), edge = at(5), far = at(-5.01);
    for (const x of source ? [0, 5, -5] : [5, -5]) {
      w.kitFx.push({ kind: 'pollution', x, y: 0, r: 0.5, end: 100 });
    }
    for (let i = 0; i < 10; i++) w.stepTick();
    assert.ok(front.hp < front.maxHp && rear.hp < rear.maxHp, d.id);
    assert.equal(clean.hp, clean.maxHp, d.id);
    assert.equal(edge.hp < edge.maxHp, source, d.id);
    assert.equal(far.hp, far.maxHp, d.id);
  }
});

test('标准战场枯朽战车制造的真实污染可触发灵幛，污染消退后只打近身', () => {
  for (const d of defs.filter((u) => u.family === '1427')) {
    const { w, add } = arena(standardConfig(c, 2, 77, defs));
    const tank = add(byName('尖端萨卡兹枯朽战车'), 'BLUE', -2);
    const u = add(d);
    u.speed = tank.speed = 0;
    u.cd = 15;
    const near = stationary(add(soldier, 'RED', 1));
    const extra = stationary(add(soldier, 'RED', 2.1));
    const hits = [];
    w.onImpact = (src, target) => {
      if (src === u.id) hits.push(target.id);
    };
    while (w.tick < 25) w.stepTick();
    const zone = w.kitFx.find(p => p.kind === 'pollution' && p.id === tank.id);
    assert.ok(zone, d.id);
    assert.deepEqual(hits.sort(), [near.id, extra.id].sort(), d.id);
    tank.cd = 1000;
    u.cd = 1000;
    while (w.tick <= zone.end) w.stepTick();
    hits.length = 0;
    u.cd = 0;
    for (let i = 0; i < 10; i++) w.stepTick();
    assert.deepEqual(hits, [near.id], d.id);
  }
});

test('枣大刀旋斩开始和循环绑定真实骨骼，遇敌持续冲锋并保持硬碰撞', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = arena();
    const dir = side === 'BLUE' ? 1 : -1;
    const u = add(def('2112'), side);
    const v = stationary(add(soldier, side === 'BLUE' ? 'RED' : 'BLUE', 1.1 * dir));
    const data = readSkeleton(u.skel);
    for (let i = 0; i < 20; i++) {
      w.stepTick();
      const pose = combatPose(u, w.tick);
      assert.equal(pose?.clip, i < 4 ? 'B_Skill_Begin' : 'B_Skill_Loop');
      assert.ok(data.findAnimation(pose.clip));
      assert.ok(u.moving || dir * u.x >= 2 * u.speed - 1e-6);
      assert.ok(Math.hypot(u.x - v.x, u.y - v.y) >= u.radius + v.radius - 1e-6);
    }
    assert.ok(dir * (u.x - v.x) > 1);
    assert.ok(!combatPose(u, u.spinEnd));
  }
});

test('枣大刀双向穿过密集前排，攻击后排时不与敌军叠位', () => {
  for (const side of ['RED', 'BLUE']) {
    const { w, add } = arena(standardConfig(c, 2, 77, defs));
    const enemy = side === 'RED' ? 'BLUE' : 'RED', dir = side === 'RED' ? -1 : 1;
    const u = add(def('2112'), side);
    const front = [-2, -1, 0, 1, 2].map((y) => stationary(add(soldier, enemy, dir * 1.1, y)));
    const rear = stationary(add(soldier, enemy, dir * 4.1, 0.4));
    Object.assign(rear, { melee: false, range: 5 });
    for (let i = 0; i < 20; i++) {
      w.stepTick();
      for (const v of [...front, rear])
        assert.ok(Math.hypot(u.x - v.x, u.y - v.y) >= u.radius + v.radius - 1e-6);
    }
    assert.ok(u.x * dir > 2.5 && u.x * dir < 4.1);
    assert.ok(rear.hp < rear.maxHp);
  }
});

test('枣大刀可越前排但不可借穿阵绕过可露希尔战术点', () => {
  const { w, add } = arena(standardConfig(c, 2, 77, defs));
  const u = add(def('2112'));
  stationary(add(soldier, 'RED', 1.1));
  w.commands = [{ action: 'barrier', x: 2, y: 0, r: 1.2, tick: 0, triggerTick: 0, impact: 0 }];
  for (let i = 0; i < 20; i++) {
    w.stepTick();
    assert.ok(Math.hypot(u.x - 2, u.y) >= u.radius + 1.2 - 1e-6);
  }
  assert.ok(u.spinStart > 0);
});

test('遮天面包机不空耗冷却，每次只投一弹，离开落点者避开，后进入者被炸，投弹后死亡不撤销命中', () => {
  const { w, add } = arena(standardConfig(c, 2, 77, defs));
  const u = add(byName('遮天面包机'), 'BLUE', -20);
  const shots = [], bursts = [];
  w.onLaunch = (a, b, kind, shot) => {
    if (a === u) shots.push([w.tick, kind, shot.fullFlight, b.x, b.y]);
  };
  w.onNativeFx = (kind, p) => { if (kind === 'explode') bursts.push([w.tick, p.x, p.y, p.r]); };
  for (let i = 0; i < 250; i++) w.stepTick();
  assert.equal(u.bombAt, undefined);
  const x = u.x, y = u.y;
  const left = stationary(add(soldier, 'RED', x - 0.6, y));
  const right = stationary(add(soldier, 'RED', x + 0.6, y));
  const air = stationary(add(byName('遮天面包机'), 'RED', x - 0.9, y));
  const friend = stationary(add(soldier, 'BLUE', x, y + 0.9));
  w.stepTick();
  assert.deepEqual(shots, [[251, 'droneBomb', 3, x, y]]);
  assert.equal(combatPose(u, w.tick).clip, 'Attack');
  assert.equal(right.hp, right.maxHp);
  left.x = x - 2;
  const late = stationary(add(soldier, 'RED', x - 0.5, y));
  u.hp = 0;
  for (let i = 0; i < 3; i++) w.stepTick();
  assert.deepEqual(bursts, [[254, x, y, 1]]);
  for (const v of [late, right]) assert.equal(v.maxHp - v.hp, u.atk * 2);
  for (const v of [left, air, friend]) assert.equal(v.hp, v.maxHp);
  for (let i = 0; i < 21; i++) w.stepTick();
  assert.equal(shots.length, 1);
});

test('遮天面包机仅周期投弹，贴身飞越而不停步，负嘲讽低于可攻击地面目标', () => {
  const { w, add } = arena();
  const u = add(defs.find((d) => d.family === '10147'));
  const bow = stationary(add(soldier, 'RED', 0.6));
  const ally = stationary(add(soldier, 'BLUE', -2));
  Object.assign(bow, { range: 5, targetMask: 'AIR_FIRST', cd: 0, atk: 1 });
  const hits = [];
  w.onLaunch = (a, b, kind, action) => {
    if (a === u) {
      assert.ok(action.pulse);
      hits.push(w.tick);
    }
  };
  assert.equal(u.taunt, -1);
  w.stepTick();
  assert.equal(bow.targetId, ally.id);
  ally.hp = 0;
  bow.cd = 0;
  w.stepTick();
  assert.equal(bow.targetId, u.id);
  for (let i = 0; i < 50; i++) {
    bow.x = u.x + 0.3;
    const x = u.x;
    w.stepTick();
    assert.ok(u.x > x && !u.shot && !u.targetId && !u.cd);
  }
  assert.deepEqual(hits, [1, 26, 51]);
  assert.ok(bow.hp < bow.maxHp);
});

test('荷谟伊勇士和司霆惊蛰使用 V 阶突击预算，果酱款未入池', () => {
  for (const id of ['enemy_1157_hymwr', 'rb_op_leizi2']) {
    const u = defs.find((d) => d.id === id);
    assert.deepEqual([u.tier, u.role], [5, '突击']);
  }
  assert.ok(!defs.some((u) => u.id === 'enemy_10147_nsbomb_2'));
});

test('首击召唤、雪球、榴弹和冰爆弹不随同一击的额外命中重复触发', () => {
  for (const family of ['1349', '1144', '1388', '1143', '1070']) {
    const { w, add } = arena();
    const u = add(def(family)), v = add(soldier, 'RED', 1);
    const releases = [];
    for (const [shot, followup] of [[1, false], [1, false], [1, true], [2, false]]) {
      u.shot = shot;
      const a = { scale: 1, payload: {}, followup };
      releaseExpansion(w, a, u, v);
      releases.push(a);
    }
    if (family === '1349' || family === '1144') assert.equal(w.pendingChildren.length, 1, family);
    else assert.deepEqual(releases.map((a) => !!(a.payload.snow || a.payload.coldBomb || a.area)),
      [true, false, false, false], family);
  }
});

test('两种咸鳞汁推荐者只消耗一次酒桶，换目标和再次接敌不重放', () => {
  for (const d of defs.filter((v) => v.family === '10044')) {
    const { w, add } = arena();
    const u = add(d), hits = [];
    u.speed = 0;
    const victim = () => Object.assign(add(soldier, 'RED', 0.9), { hp: 100000, maxHp: 100000, def: 0, speed: 0, stun: 1000 });
    const step = (n) => { for (let i = 0; i < n; i++) w.stepTick(); };
    let zones = 0;
    w.onNativeFx = (key, p) => { if (p.kind === 'barrel') zones++; };
    w.onLaunch = (source, v, kind, a) => {
      if (source === u) hits.push(a.scale * a.payload.atk);
    };
    step(250);
    assert.ok(!u.spent);
    const v = victim();
    step(90);
    assert.ok(u.spent, d.id);
    assert.deepEqual([u.attackClip, u.idleClip, u.moveClip], ['B_Attack', 'B_Idle', 'B_Move']);
    v.hp = 0;
    step(20);
    victim();
    step(90);
    assert.ok(hits.length >= 4 && hits[0] > hits[1] * 2, JSON.stringify(hits));
    assert.ok(hits.slice(1).every((n) => n === hits[1]));
    assert.equal(zones + (w.fields ?? []).filter((a) => a.kind === 'rum').length, 1);
  }
});

test('虚幻空载飞行不普攻，10 秒装填，长时间脱战只保留一枚冰爆弹', () => {
  const { w, add } = arena(), u = add(def('1070'));
  const speed = u.speed, shots = [];
  w.onLaunch = (source, v, event, a) => {
    if (source === u) shots.push([attackKind(u, event, a), a.payload.coldBomb, a.payload.damageType, u.attackClip]);
  };
  const advance = (n) => { for (let i = 0; i < n; i++) w.stepTick(); };
  advance(250);
  assert.ok(!u.bombed && !shots.length && u.attackClip === 'Attack');
  const target = (x) => {
    const v = add(defs.find((d) => d.name === '弩手'), 'RED', u.x + x, u.y);
    return Object.assign(v, { hp: 50000, maxHp: 50000, res: 0, def: 9999, stun: 1000 });
  };
  const main = target(2), other = target(3.2);
  advance(1);
  assert.equal(u.shot, w.tick);
  advance(u.windupTicks);
  assert.deepEqual(shots, [['droneBomb', 10, 'ARTS', 'Idle_2']]);
  assert.deepEqual([u.bombed, u.bombShot, u.form, u.idleClip, u.moveClip, u.speed],
    [true, u.shot, 'bombed', 'Idle_2', 'Move_Loop_2', speed]);
  verifyClips(u);
  for (let i = 0; i < 8 && other.hp === 50000; i++) advance(1);
  assert.deepEqual([main.hp, other.hp], [50000 - u.atk, 50000 - u.atk]);
  assert.deepEqual([main.cold, other.cold], [100, 100]);
  const due = u.shot + u.windupTicks + 100;
  assert.equal(u.bombReadyAt, due);
  advance(due - w.tick - 1);
  assert.ok(u.bombed && u.x > other.x);
  assert.equal(shots.length, 1);
  assert.deepEqual([main.hp, other.hp], [50000 - u.atk, 50000 - u.atk]);
  main.hp = other.hp = 0;
  advance(1);
  assert.deepEqual([u.bombed, u.attackClip, u.moveClip], [false, 'Attack', 'Move_Loop']);
  advance(210);
  assert.equal(shots.length, 1);
  const next = target(2);
  advance(1 + u.windupTicks);
  assert.deepEqual(shots, [shots[0], ['droneBomb', 10, 'ARTS', 'Idle_2']]);
  advance(50);
  assert.equal(next.hp, 50000 - u.atk);
  assert.equal(shots.length, 2);
});
