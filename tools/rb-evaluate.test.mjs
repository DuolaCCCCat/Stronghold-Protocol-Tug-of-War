import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { backgrounds, baseline, diagnose, evaluate, healingCheck, selectUnits } from './rb-evaluate.mjs';
import { compatibleCore, hundred } from './rb-hundred.mjs';
import { snowball } from './rb-snowball.mjs';

const require = createRequire(import.meta.url);
const units = require('../data/rb_units_all.json');
const c = require('../data/rb_config.json');
const ref = require('../docs/research/rb-paired-reference.json');
const band = baseline(Array.from({ length: 11 }, (_, i) => ({ tier: 5, single: i, fourth: i - 10 })));

test('冻结基准逐卡唯一，涵盖本轮高阶角色与五种职能的 III 阶参照', () => {
  const { version, rows } = require('../docs/research/rb-paired-bands.json');
  assert.equal(version, ref.version);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  const bands = baseline(rows);
  assert.deepEqual([3, 4, 5, 6].map((t) => bands[t].count), [16, 61, 24, 10]);
  const group = new Set();
  for (const r of rows) {
    const [unit] = selectUnits(units, r.id);
    if (r.id === 'rb_op_ela') {
      assert.deepEqual([r.tier, unit.tier, unit.role], [5, 4, '辅助']);
      assert.ok(compatibleCore({ tier: r.tier, role: '辅助' }, unit));
    } else if (r.id === 'rb_op_sbell2') {
      assert.deepEqual([r.tier, unit.tier, unit.role], [4, 5, '输出']);
      assert.ok(compatibleCore({ tier: r.tier, role: '输出' }, unit));
    } else if (['enemy_1513_dekght', 'enemy_2052_smgia', 'enemy_2111_dyyrz2'].includes(r.id)) {
      const role = r.id === 'enemy_2111_dyyrz2' ? '突击' : '坦克';
      assert.deepEqual([r.tier, unit.tier, unit.role], [4, 3, role]);
      assert.ok(compatibleCore({ tier: r.tier, role }, unit));
    } else assert.equal(unit.tier, r.tier, r.id);
    if (r.tier === 3) group.add(unit.role);
  }
  assert.equal(group.size, 5);
  for (const controls of [ref.hundredControls, ref.snowballControls]) {
    assert.equal(controls.length, 6);
    assert.equal(new Set(controls.map((s) => s.seed + '/' + s.layout)).size, 6);
  }
});

test('V 阶新对照覆盖原有 24 人，司霆惊蛰不进入自身评估样本', () => {
  const v = require('../docs/research/rb-paired-v.json');
  const old = require('../docs/research/rb-paired-bands.json').rows.filter((r) => r.tier === 5);
  assert.equal(v.sourceVersion, ref.version);
  assert.deepEqual(v.rows.map((r) => r.id), old.map((r) => r.id));
  assert.ok(v.rows.every((r) => r.tier === 5 && r.id !== 'rb_op_leizi2' &&
    Number.isFinite(r.single) && Number.isFinite(r.fourth)));
  for (const key of ['hundredControls', 'snowballControls']) {
    const fixture = (r) => [r.layout, r.seed];
    assert.deepEqual(v[key].map(fixture), ref[key].map(fixture));
  }
});

test('评估只接受已入池完整 ID，按首次输入顺序去重，拒绝空名单和退池单位', () => {
  const ids = ['rb_op_shu', 'rb_op_mostma'];
  assert.deepEqual(selectUnits(units, ids.join(', ') + ',' + ids[0]).map((u) => u.id), ids);
  for (const s of [undefined, '', ',rb_op_shu', 'shu', 'enemy_10123_uareap']) {
    assert.throws(() => selectUnits(units, s), /eligible/);
  }
});

test('诊断对照固定分布，P10 和 P90 闭区间，升降阶须双轴越界', () => {
  const check = (single, fourth, tier = 5) => diagnose({ single, fourth, tier }, { [tier]: band[5] });
  assert.equal(check(1, -1).diagnosis, '达标');
  assert.equal(check(5, -5).quadrant, '强强');
  assert.equal(check(0, -6).diagnosis, '建议补强');
  assert.equal(check(0, -10).diagnosis, '建议降阶');
  assert.equal(check(10, 0).diagnosis, '建议升阶');
  assert.equal(check(10, 0, 6).diagnosis, '建议削弱');
  assert.equal(check(0, -10, 1).diagnosis, '建议补强');
  assert.equal(check(10, -10).diagnosis, '建议削弱单波、补强四波');
  assert.equal(check(9, -8).single.width, 8);
});

test('治疗探针对每个目标数单独校验，拒绝平级、缺档或遥跌出目标带', () => {
  const rows = [50, 390, 650].map((single, i) => ({
    id: i === 2 ? 'rb_op_haruka' : String(i), tier: [3, 5, 6][i], single, pair: single * 2, triple: single * 3,
  }));
  assert.ok(healingCheck(rows).pass);
  const hybrid = { id: 'rb_op_kalts2', tier: 5, single: 230, pair: 460, triple: 690 };
  assert.ok(healingCheck([...rows, hybrid]).pass);
  assert.ok(!healingCheck([...rows, { ...hybrid, single: 405 }]).pass);
  assert.ok(!healingCheck(rows.slice(1)).pass);
  rows[2].single = 615;
  assert.ok(!healingCheck(rows).pass);
  rows[2].single = 650;
  rows[1].triple = rows[2].triple;
  assert.ok(!healingCheck(rows).gradients.triple);
});

test('短局双轴评估支持历史快照中不存在的新卡，拒绝原阵漂移', async () => {
  const short = structuredClone(ref);
  short.c.finale.maxDurationSec = 0.2;
  Object.assign(short.c.spawning, { firstWaveDelaySec: 0.1, turnIntervalSec: 0.2 });
  const { single, fourth } = backgrounds(short);
  short.hundredControls = JSON.parse(JSON.stringify((await hundred(single.c, single.units, [])).controls));
  short.snowballControls = (await snowball(fourth.c, fourth.units, [])).controls;
  const [source] = selectUnits(units, 'rb_op_yato2');
  const next = { ...source, id: 'rb_op_fixture_new' };
  const run = () => evaluate(c, [...units, next], next.id + ',' + source.id, short, band);
  const r = await run();
  assert.deepEqual(r.battles, { single: 18, fourth: 18 });
  assert.deepEqual(r.results.map((d) => d.id), [next.id, source.id]);
  assert.equal(r.healing, null);
  assert.equal(r.results[0].single.value, 0);
  short.snowballControls[0].first++;
  await assert.rejects(run(), /controls changed/);
});
