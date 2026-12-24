import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { roster, waveTierChanges } from '../shared/rb_roster.js';
import { compare, distribution } from './rb-dispersion.mjs';
import { waveTuning } from './rb-wave-tuning.mjs';
import { waveBoard, waveAudit } from './rb-waves.mjs';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');
const report = require('../data/rb_units_report.json');
const pool = units.filter((u) => u.eligible);
const defs = new Map(pool.map((u) => [u.id, u]));
const roles = ['坦克', '突击', '输出', '辅助', '治疗'];

test('双阵容各阶每波镜像，所有入池单位只替换同阶同职能测试位', () => {
  for (const tier of [1, 2, 3, 4, 5, 6]) for (const layout of [0, 1]) for (const index of [0, 1, 2]) {
    const blue = waveBoard(c, tier, layout, index, 'BLUE').spawns;
    const red = waveBoard(c, tier, layout, index, 'RED').spawns;
    assert.equal(blue.length, 10);
    assert.deepEqual(red, blue.map((s) => ({ ...s, x: -s.x })));
    assert.equal(new Set(blue.map((s) => [s.x, s.y].join('/'))).size, 10);
    const formation = blue.map((s) => defs.get(s.unitId));
    assert.equal(formation.filter((u) => u.role === '治疗').length, +(tier >= 3 || index > 0));
    for (const candidate of pool.filter((u) => u.tier === tier)) {
      const slot = roles.indexOf(candidate.role);
      const reference = waveBoard(c, tier, layout, index, 'BLUE', null, candidate.role).spawns;
      const baseline = reference.map((s) => defs.get(s.unitId));
      assert.equal(baseline[slot].tier, tier);
      assert.equal(baseline[slot].role, candidate.role);
      assert.equal(baseline.filter((u) => u.tier === 6).length, +(tier === 6));
      assert.ok(baseline.filter((u) => u.tier === 5).length <= 4);
      const replaced = waveBoard(c, tier, layout, index, 'BLUE', candidate);
      assert.deepEqual(replaced.spawns, reference.map((s, i) => i === slot ? { ...s, unitId: candidate.id } : s));
    }
  }
});

test('暴鸰、虚幻均为一阶，两者保留原面板', () => {
  for (const [id, ...expected] of [
    ['enemy_1040_bombd', 1, 557, 616, 8, 5, 5, 3.2, 0.8125],
    ['enemy_1070_iced', 1, 670, 126, 10, 7, 1, 4, 0.8125],
  ]) {
    const { tier, hp, atk, def, res, bat, range, speed } = defs.get(id);
    assert.deepEqual([tier, hp, atk, def, res, bat, range, speed], expected, id);
  }
});

test('调阶不移动原始样本，按配置保留面板并保持提名身份', () => {
  assert.deepEqual(Object.values(report.calibration.tiers).map((r) => r.size), [88, 74, 95, 55, 21, 7]);
  assert.deepEqual(Object.values(report.calibration.tiers).map((r) => r.budgetSize), [102, 92, 118, 61, 26, 12]);
  const star = defs.get('enemy_1350_mgcshp');
  assert.deepEqual([star.tier, star.hp, star.atk, star.def, star.bat], [3, 728, 344, 10, 3.52]);
  for (const [id, { from, via, to, keepStats }] of Object.entries(waveTierChanges)) {
    if (via) assert.equal(Math.abs(from - via), 1);
    assert.equal(Math.abs((via ?? from) - to), 1);
    assert.equal(roster.get(id).tier, to);
    assert.equal(defs.get(id).tier, to);
    assert.equal(report.calibration.byId[id].basis.tier, to);
    if (keepStats) assert.equal(c.tierValuation.balance.mechanism[id].statTier, from);
    assert.equal(defs.get(id).nominated, id !== 'enemy_1062_rager_2');
  }
});

test('校准仅作用于已入池变体，离散度使用插值分位且拒绝混合职能', () => {
  for (const [id, changes] of Object.entries(waveTuning)) {
    assert.ok(defs.has(id), id);
    for (const [key, value] of Object.entries(changes)) {
      assert.ok(['hp', 'atk', 'bat', 'speed'].includes(key), key);
      assert.ok(Number.isFinite(value) && value > 0);
    }
  }
  assert.deepEqual(distribution([30, 10, 20]), { min: 10, p10: 12, median: 20, p90: 28, max: 30, span: 20, spread: 16 });
  const group = (values) => values.map((dps, id) => {
    const row = { dps, share: dps / 100, taken: 0, life: 10, hps: 0 };
    return { id, tier: 1, role: '输出', sizes: { compact: row, wide: row } };
  });
  const a = group([10, 20, 30]), b = group([20, 30, 40]);
  const [result] = compare(a, b.toReversed());
  assert.equal(result.before.index.median, 100);
  assert.equal(result.after.index.median, 150);
  b[0].role = '突击';
  assert.throws(() => compare(a, b), /Different tier/);
});

test('三波实战保留前波单位，镜像基准位团队差为零', async () => {
  const [r] = await waveAudit(c, units, [defs.get('enemy_10089_hlsprt')]);
  for (const s of Object.values(r.sizes)) {
    assert.ok(Object.values(s).every(Number.isFinite));
    assert.deepEqual([s.lift, s.mitigation, s.survival], [0, 0, 0]);
    assert.ok(s.firstHit > c.spawning.firstWaveDelaySec && s.hps > 0 && s.peak > 20 && s.overlap > 0);
  }
});
