import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { advance, carryover, frontline, packets, quadrants, slope, summarizeSnowball } from './rb-snowball.mjs';
import { compatibleCore, seats } from './rb-hundred.mjs';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const defs = require('../data/rb_units_all.json').filter((d) => d.eligible);
const byId = new Map(defs.map((d) => [d.id, d]));
const fixture = { layout: 'balanced', seed: 31 };

test('双向调平不改变原近战和短手单位的普攻射程', () => {
  const ranges = {
    enemy_10027_vtsk: 2.4, enemy_1207_sfji_2: 0.8, enemy_1309_mhboar_2: 0.8,
    enemy_1320_wdrrl_2: 0.8, enemy_1364_spnaxe_2: 2.08, enemy_1535_wlfmster: 0.9,
    enemy_2082_skzdd: 0.9, enemy_2089_skzjkl: 0.9, enemy_2110_dyyrzf: 0.8,
    enemy_2141_shsgz2: 1.1, enemy_7012_wilder: 0.8, rb_op_glady: 2, rb_op_shu: 1.05, rb_op_yato2: 1.1,
  };
  for (const [id, range] of Object.entries(ranges)) assert.ok(Math.abs(byId.get(id).range - range) < 1e-6, id);
});

test('四波复核采用配对试算的阶位和面板，保留使徒的单波补正', () => {
  for (const [id, tier, hp, atk, bat, range] of [
    ['enemy_1547_blord', 6, 3100, 694, 3.2, 4.4],
    ['enemy_7012_wilder', 4, 2709, 644, 2.05, 0.8],
    ['enemy_1321_wdarft', 4, 1734, 1125, 4.4, 4],
    ['enemy_2141_shsgz2', 4, 4132, 401, 2, 1.1],
    ['rb_op_yato2', 5, 2795, 595, 1, 1.1],
    ['rb_op_thorn2', 6, 3213, 290, 1.5, 4.5],
    ['rb_op_wisdel', 6, 3693, 428, 1.79, 6.19],
  ]) {
    const u = byId.get(id);
    assert.deepEqual([u.tier, u.hp, u.atk, u.bat, u.range], [tier, hp, atk, bat, range], id);
  }
});

test('四波按正式出生板和轮替安排，逐席守住配额，蓝方换卡不动红方', () => {
  const base = packets(c, defs, fixture);
  assert.deepEqual(base.map((p) => p.spawnTick), [150, 450, 750, 1050]);
  assert.deepEqual(base.map((p) => [p.blueWave.ownerId, p.redWave.ownerId]), [[1, 4], [2, 5], [1, 4], [2, 5]]);
  for (const candidate of defs.filter((d) => d.tier >= 4)) {
    const waves = packets(c, defs, { ...fixture, candidate });
    for (const [i, { blueWave, redWave }] of waves.entries()) {
      assert.deepEqual(redWave, base[i].redWave);
      assert.deepEqual(blueWave.spawns, waves[0].blueWave.spawns);
      assert.equal(blueWave.spawns.length, 32);
      assert.equal(new Set(blueWave.spawns.map((d) => [d.x, d.y].join(','))).size, 32);
      for (const [j, s] of blueWave.spawns.entries()) {
        assert.ok(s.x <= -38.5 && Math.abs(s.y) <= 3.5);
        assert.equal(redWave.spawns[j].x, -s.x);
        assert.equal(redWave.spawns[j].y, s.y);
      }
      const tiers = blueWave.spawns.map((s) => byId.get(s.unitId).tier);
      assert.equal(tiers.filter((t) => t === 5).length, candidate.tier === 6 ? 3 : 4);
      assert.equal(tiers.filter((t) => t === 6).length, +(candidate.tier === 6));
      assert.ok(blueWave.spawns.filter((s) => s.unitId === candidate.id).length >= { 4: 4, 5: 2, 6: 1 }[candidate.tier]);
    }
  }
  const strict = { ...c, rules: { maxUnitsByTier: { 5: 3 } } };
  assert.throws(() => packets(strict, defs, fixture), /cap/);
});

test('续波按原始整波生命计，排除等待复起与死亡，斜率保留翻盘的负号和平局空值', () => {
  const units = [{ hp: 90 }, { hp: 0 }, { dead: true, hp: 50 }, { waiting: true, hp: 80 }];
  assert.deepEqual(carryover({ units, initialHp: 400 }), { count: 1, hpRatio: 0.225 });
  assert.equal(slope(0, 8), null);
  assert.equal(slope(2, 5), 2.5);
  assert.equal(slope(-3, 6), -2);
  assert.equal(slope(-3, -9), 3);
});

test('配对调阶使用新阶槽数，同名旧卡仍占原阶名额', () => {
  for (const [id, tier] of [['enemy_1547_blord', 4], ['enemy_7012_wilder', 5]]) {
    const candidate = byId.get(id);
    const prior = { ...candidate, tier };
    const original = defs.map((d) => d.id === id ? prior : d);
    assert.ok(compatibleCore(prior, candidate));
    assert.ok(!compatibleCore(prior, { ...candidate, tier: 3 }));
    const [wave] = packets(c, original, { ...fixture, candidate });
    assert.equal(wave.core.length, candidate.tier === 6 ? 1 : 4);
    const input = Array.from({ length: 4 }, () => ({ unitId: id }));
    const players = seats(input, new Map([[id, prior]]), [0, 1], c.rules.maxUnitsByTier, candidate.tier);
    assert.ok(players.every((d) => d[tier] === 1 && d[candidate.tier] === 1));
  }
});

test('战线抵抗单个穿越者干扰，守军清空时以尚存防线为准', () => {
  const unit = (side, x, kind) => ({ side, x, hp: 1, kind });
  const troops = [2, 4, 21].map((x) => unit('BLUE', x));
  const tower = unit('RED', 23.5, 'statue');
  const base = unit('RED', 34.5, 'boss');
  assert.equal(frontline([...troops, unit('RED', 6), tower, base]), 5);
  assert.equal(frontline([...troops, tower, base]), 13.75);
  tower.dead = true;
  assert.equal(frontline([...troops, tower, base]), 19.25);
});

test('短间隔验证四波共用战场，未接敌不伪造残留', () => {
  const short = { ...c, spawning: { ...c.spawning, firstWaveDelaySec: 0.1, turnIntervalSec: 0.2 } };
  const r = advance(short, defs, fixture);
  // Crowded spawns can wait for a free cell. Only active units count.
  for (const team of ['blue', 'red']) for (const [i, s] of r.samples.entries()) {
    assert.ok(s[team].count > i * 32 && s[team].count <= (i + 1) * 32);
  }
  assert.deepEqual(r.samples.map((s) => s.end), [4, 6, 8, 10]);
  assert.equal(r.slope, null);
  assert.ok(r.samples.every((s) => s.blue.contact === null && s.red.contact === null && s.push === 0));
  assert.equal(r.netDamage, 0);
});

test('缩短测试行程后两侧各自接战，上一波本体与场上种子分开记账', () => {
  const short = structuredClone(c);
  Object.assign(short.spawning, { firstWaveDelaySec: 0.1, turnIntervalSec: 1 });
  short.map.spawnBoard.blueOrigin.x = -11;
  short.map.spawnBoard.redOrigin.x = 1;
  const candidate = byId.get('enemy_1321_wdarft');
  const job = { ...fixture, candidate };
  const { samples } = advance(short, defs, job);
  // The denominator is spawn HP. Mudrock's shield raises current max HP after contact.
  const { blueWave, redWave } = packets(short, defs, job)[0];
  function maxCarry(wave) {
    let hp = 0, bonus = 0;
    for (const { unitId } of wave.spawns) {
      const d = byId.get(unitId);
      hp += d.hp;
      if (d.family === '1511') bonus += Math.round(d.hp * d.engine.talent['shield.max_hp']);
    }
    return +((hp + bonus) / hp).toFixed(4);
  }
  assert.equal(samples[0].blue.contact.carry, null);
  assert.ok(samples[1].blue.summons > 0);
  for (const s of samples.slice(1)) for (const side of [s.blue, s.red]) {
    const { tick, carry } = side.contact;
    assert.ok(tick >= s.spawnTick && tick <= s.end);
    assert.ok(carry.count > 0 && carry.count <= 32);
    assert.ok(carry.hpRatio > 0 && carry.hpRatio < maxCarry(side === s.blue ? blueWave : redWave));
    assert.equal(s.margin, s.blue.count - s.red.count);
  }
  assert.throws(() => packets(c, defs, { ...fixture, candidate: { ...candidate, tier: 5 } }), /tier/);
});

test('四波逐局配对，按阶分象限，拒绝不同种子或阶位错配', () => {
  const row = { ...fixture, samples: [{}, { blue: { contact: { carry: { count: 4, hpRatio: 0.1 } } } }],
    first: 0, fourth: -1, slope: null, push: 2, tower: 100, base: 0, netDamage: 20 };
  const result = summarizeSnowball([row], [{ ...row, fourth: 2, tower: 180, netDamage: 100 }]);
  assert.equal(result.delta.fourth, 3);
  assert.equal(result.delta.netDamage, 80);
  assert.equal(result.summary.carry, 4);
  assert.equal(result.summary.medianSlope, null);
  assert.throws(() => summarizeSnowball([row], [{ ...row, seed: 97 }]), /fixtures/);
  const hundred = { playersPerSide: 2, cards: [1, 1, 2, 2].map((margin, id) => ({ id, tier: 6, delta: { margin } })) };
  const snow = { cards: [0, 1, 0, 1].map((fourth, id) => ({ id, tier: 6, delta: { fourth } })) };
  assert.deepEqual(quadrants(hundred, snow).rows.map((r) => r.quadrant), ['弱弱', '弱强', '强弱', '强强']);
  snow.cards[0].tier = 5;
  assert.throws(() => quadrants(hundred, snow), /tier/);
});
