import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { duel } from './rb-fifty.mjs';
import { army, coreSlots, hundred, seats } from './rb-hundred.mjs';

const require = createRequire(import.meta.url);
const units = require('../data/rb_units_all.json');
const c = require('../data/rb_config.json');
const defs = units.filter((u) => u.eligible);
const byId = new Map(defs.map((d) => [d.id, d]));
const card = (s) => byId.get(s.unitId);
const isMedic = (s) => card(s).role === '治疗';
const layouts = ['balanced', 'heavy', 'ranged'];
const candidates = defs.filter((u) => u.tier >= 4);

test('百人基底按 50/42/8 入场，阵型、核心槽和阵容种子可复现', () => {
  assert.deepEqual([4, 5, 6].map((t) => candidates.filter((u) => u.tier === t).length), [60, 26, 12]);
  for (const layout of layouts) for (const seed of [31, 97]) {
    const a = army(defs, layout, seed);
    assert.deepEqual(a, army(defs, layout, seed));
    const red = army(defs, layout, seed + 13);
    assert.notDeepEqual(a, red);
    assert.ok(seats(red, byId, [], c.rules.maxUnitsByTier).every((p) =>
      p[3] === 25 && p[4] === 21 && p[5] === 4 && p[6] === 0));
    assert.equal(new Set(a.map((s) => s.x + '/' + s.y)).size, 100);
    assert.ok(a.every((s) => s.x >= 2 && s.x < 16 && Math.abs(s.y) <= 6.31));
    assert.equal(new Set(a.map((s) => card(s).role)).size, 5);
    assert.equal(a.filter((s) => card(s).role === '坦克').length, { balanced: 26, heavy: 38, ranged: 20 }[layout]);
    for (const u of candidates) {
      const slots = coreSlots(a, byId, u.tier, u.role);
      assert.equal(new Set(slots).size, { 4: 8, 5: 4, 6: 2 }[u.tier]);
      assert.ok(slots.every((i) => card(a[i]).tier === Math.min(u.tier, 5)));
      const simulated = a.map((s, i) => slots.includes(i) ? { ...s, unitId: u.id } : s);
      const players = seats(simulated, byId, slots, c.rules.maxUnitsByTier);
      assert.ok(players.every((p) => p[3] === 25 && p[4] === 21));
      assert.deepEqual(players.map((p) => p[5]), u.tier === 6 ? [3, 3] : [4, 4]);
      assert.ok(players.every((p) => p[6] === +(u.tier === 6) && p.core === slots.length / 2));
      if (u.tier === 4) {
        // The frozen IV board has no support slots. Use ranged output as the control.
        const expected = u.role === '辅助' ? '输出' : u.role;
        assert.ok(slots.every((i) => card(a[i]).role === expected));
      }
      if (u.role !== '治疗') assert.ok(slots.every((i) => !isMedic(a[i])));
    }
  }
});

test('治疗对照仅改变相应人员，七档保持阶数与其余槽位不变', () => {
  for (const layout of layouts) for (const seed of [31, 97, 163, 239, 307, 401]) {
    let prior;
    for (const n of [0, 2, 4, 6, 10, 16, 24]) {
      const a = army(defs, layout, seed, n);
      assert.equal(a.length, 100);
      assert.deepEqual([3, 4, 5].map((t) => a.filter((s) => card(s).tier === t).length), [50, 42, 8]);
      assert.equal(a.filter(isMedic).length, n);
      assert.ok(seats(a, byId, [], c.rules.maxUnitsByTier).every((p) => p[5] === 4 && p[6] === 0));
      if (prior) for (const [i, s] of a.entries()) {
        if (!isMedic(s) || isMedic(prior[i])) assert.deepEqual(s, prior[i]);
      }
      prior = a;
    }
  }
});

test('百人审计保留决战胜负与超时标记，同阵型同种子逐局做差', async () => {
  const short = { ...c, finale: { ...c.finale, maxDurationSec: 0.3 } };
  const result = await hundred(short, units, [candidates[0]]);
  assert.equal(result.battles, 12);
  assert.equal(result.timeouts, 12);
  const [r] = result.cards;
  assert.equal(r.samples.length, 6);
  assert.deepEqual(Object.keys(r.perLayout), layouts);
  assert.equal(r.delta.margin, 0);
  for (const [i, sample] of r.samples.entries()) {
    const base = result.controls[i];
    assert.equal(sample.seed, base.seed);
    assert.equal(sample.layout, base.layout);
    assert.equal(sample.seconds, 0.3);
    assert.ok(sample.win === 0 || sample.win === 1);
    assert.equal(sample.left + sample.right, 200);
    assert.ok(sample.control >= sample.hard);
    assert.ok(Object.values(sample.core).every(Number.isFinite));
  }
});

test('固定背景复测只替换核心，双方其余同名棋子保留原面板', () => {
  const short = { ...c, finale: { ...c.finale, maxDurationSec: 0.1 } };
  const d = byId.get('rb_op_yato2');
  const slot = { unitId: d.id, x: 3, y: 0 };
  const home = [slot, { ...slot, y: 2 }];
  const overrides = new Map([[slot, { ...d, atk: d.atk + 10 }]]);
  const { rows } = duel(short, defs, home, [{ ...slot }], false, null, overrides);
  assert.deepEqual(rows.map((r) => r.actor.atk), [d.atk + 10, d.atk, d.atk]);
});

test('2v2 任一席位超出单人上限时拒绝开始', () => {
  for (const [id, n] of [['rb_op_yato2', 9], ['rb_op_aglna2', 3]]) {
    const slots = Array.from({ length: n }, () => ({ unitId: id }));
    for (const caps of [c.rules.maxUnitsByTier, {}, { 5: 5, 6: 2 }]) {
      assert.throws(() => seats(slots, byId, [], caps), /cap/);
    }
  }
});
