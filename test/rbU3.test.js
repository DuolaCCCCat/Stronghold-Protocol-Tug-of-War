import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ratio, fillStyle, segments } from '../public/rb/meter.js';
import { loadCommanders, seatPose } from '../public/rb/CommanderSeats.js';
import { COMMANDERS } from '../shared/rb_commanders.js';

test('meters clamp bad telemetry, reset immediately and stack without gaps', () => {
  for (const input of [[NaN, 10], [Infinity, 1], [2, 0], [-3, 2], [1, -1], [1, Infinity]])
    assert.equal(ratio(...input), 0);
  assert.deepEqual([0, 2, 4, 5, 0].map(n => fillStyle(n, 4).transform),
    ['scaleX(0)', 'scaleX(0.5)', 'scaleX(1)', 'scaleX(1)', 'scaleX(0)']);
  const rows = segments([['a'], ['b'], ['c']], { a: 2, b: 3, c: 9 }, 10);
  assert.deepEqual(rows.map(x => x.transform),
    ['scaleX(0.2)', 'translateX(20%) scaleX(0.3)', 'translateX(50%) scaleX(0.5)']);
});

test('doctor uses the optional client bundle without requiring it for other seats', async t => {
  const units = JSON.parse(readFileSync('data/rb_units_all.json', 'utf8'));
  let available = true;
  t.mock.method(globalThis, 'fetch', async path => {
    if (path === '/data/rb_units_all.json') return { ok: true, json: async () => units };
    assert.equal(path, '/assets/local/rb/doctor/available.json');
    if (!available) throw Error('offline');
    return { ok: true, json: async () => ({ rig: true, star: true }) };
  });
  assert.equal(COMMANDERS.doctor.face, '/assets/local/rb/commanders/doctor.png');
  const models = await loadCommanders();
  assert.equal(models.doctor.idleClip, 'Idle');
  assert.ok(models.doctor.star);
  for (const [action, clip] of [['focus', 'Attack_1'], ['deploy', 'Attack_3']]) {
    const order = { action, tick: 10 };
    assert.equal(seatPose(order, 9), null);
    assert.equal(seatPose(order, 10).clip, clip);
    assert.equal(seatPose(order, 23), null);
  }
  available = false;
  assert.equal(Object.keys(await loadCommanders()).length, 7);
});
