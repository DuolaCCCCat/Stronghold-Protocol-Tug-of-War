import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { formation } from './rb-fifty.mjs';

const require = createRequire(import.meta.url);
const units = require('../data/rb_units_all.json');
const defs = units.filter((d) => d.eligible);
const byId = new Map(defs.map((d) => [d.id, d]));
const medic = (slot) => byId.get(slot.unitId).role === '治疗';

test('50v50 六档治疗只替换后排固定槽位，人数和未换槽位不变', () => {
  const base = formation(defs, 31, 0, 0);
  for (const n of [0, 1, 2, 3, 6, 12]) {
    const slots = formation(defs, 31, n, 0);
    assert.equal(slots.length, 50);
    assert.equal(slots.filter(medic).length, n);
    slots.forEach((slot, i) => {
      if (!medic(slot)) assert.deepEqual(slot, base[i]);
      else assert.ok(i >= 20);
    });
  }
  const first = Array.from({ length: 5 }, (_, i) => formation(defs, 31, 1, i).find(medic).unitId);
  assert.equal(new Set(first).size, 5);
});
