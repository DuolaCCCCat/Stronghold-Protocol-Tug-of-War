import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createAdmin, localWriter } from '../server/http/rbAdmin.js';
import { defaultMap, mapGrid, palette } from '../shared/rb_map.js';
import { createRequestHandler } from '../server/http/routes.js';
import { createLibrary, library } from '../server/match_rb/library.js';
import { RbRoom } from '../server/match_rb/RbRoom.js';
import { createDuel } from '../server/sim_rb/workbench.js';
import { applyBalance } from './rb-assignment.mjs';
import { approvedEnemy } from '../shared/rb_roster.js';
import { panel } from '../shared/rb_balance.js';
import { configureBranches, defaultBranches, defaultFalloff, defaultHealerAtkByTier, defaultHealingCurve, healingDraft, distanceReduction, threat } from '../shared/rb_branches.js';

const { c, units } = library.get();
const dog = units.find((u) => u.id === 'enemy_1000_gopro_2');
const op = units.find((u) => u.id === 'rb_op_wisdel');
const pick = { id: dog.id, name: dog.name, tier: dog.tier, role: dog.role };
const selection = { version: 1, explicit: true, enemies: [pick] };
const overrides = { version: 1, units: { [dog.id]: { hp: 2000, range: 2, tier: 3 } } };

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

test('RB writes require a loopback peer and matching local HTTP authority', () => {
  const allow = (remoteAddress, host, extra = {}) => localWriter({ socket: { remoteAddress }, headers: { host, ...extra } });
  assert.ok(allow('127.0.0.1', 'localhost:3225', { origin: 'http://localhost:3225' }));
  assert.ok(allow('::1', '[::1]'));
  assert.ok(allow('::ffff:127.0.0.1', '127.0.0.1'));
  assert.ok(!allow('192.168.1.3', 'localhost'));
  assert.ok(!allow('127.0.0.1', 'example.com'));
  assert.ok(!allow('127.0.0.1', 'localhost', { origin: 'http://localhost:1234' }));
  assert.ok(!allow('::1', '[::1]', { 'x-forwarded-for': '127.0.0.1' }));
});

test('HTTP entry and live summary, strict method and JSON boundaries', async (t) => {
  const host = await listen(t, createRequestHandler({ health: {}, log: console }));
  const entry = await fetch(host + '/rb-admin', { redirect: 'manual' });
  assert.equal(entry.headers.get('location'), '/rb/admin.html');
  const url = host + '/api/rb-admin/';
  const overview = await (await fetch(url + 'overview')).json();
  const pool = await (await fetch(url + 'units')).json();
  assert.equal(pool.length, overview.total);
  assert.equal(overview.total, overview.operators + overview.enemies);
  assert.ok(pool.some((u) => u.operator && u.skill));
  assert.ok(pool.every((u) => u.current && u.base && u.overrides));
  for (const [path, method] of [['rebuild', 'POST'], ['workbench/simulate', 'POST'],
    ['selection', 'PUT'], ['overrides', 'PUT'], ['map', 'PUT'], ['map/reset', 'POST']]) {
    const res = await fetch(url + path, { method, headers: { origin: 'http://example.net' } });
    assert.equal(res.status, 403);
  }
  assert.equal((await fetch(url + 'rebuild')).status, 405);
  assert.equal((await fetch(url + 'selection', { method: 'PUT', body: '{}' })).status, 415);
});

test('RB map admin persists only validated decoration, independent of the room library', async (t) => {
  const root = mkdtempSync('.cache/rb-map-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  const db = createLibrary(root);
  const admin = createAdmin({ ...db, get: () => ({ c }) }, () => assert.fail('unexpected rebuild'));
  const host = await listen(t, (req, res) => admin(req, res, req.url.slice(1)));
  const write = (body, reset = false) => fetch(host + (reset ? '/map/reset' : '/map'), {
    method: reset ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const read = async () => (await fetch(host + '/map')).json();
  const grid = mapGrid(c), original = defaultMap(grid);
  assert.deepEqual(original, { version: 1, tiles: [], props: [] });
  assert.deepEqual(await read(), JSON.parse(JSON.stringify({ grid, layout: original, palette })));
  assert.deepEqual(readdirSync(join(root, 'data')), []);
  const prop = { id: 'wall', x: -50, z: -21, rotation: 90 };
  const tile = { id: 'concreteArrow', x: 0, z: 0, rotation: 270, flipX: true };
  const saved = { version: 1, tiles: [tile], props: [prop] };
  assert.equal((await write(saved)).status, 200);
  assert.deepEqual(db.read('rb_map_layout'), saved);
  assert.deepEqual((await read()).layout, saved);
  for (const bad of [
    null, { ...saved, version: 2 }, { ...saved, map: {} }, { ...saved, props: {} },
    { ...saved, tiles: [prop] }, { ...saved, tiles: [tile, tile] }, { ...saved, tiles: [{ ...tile, flipX: 1 }] },
    { ...saved, tiles: [{ ...tile, id: 'padEquip', z: 6 }] },
    ...[{ id: 'bad' }, { id: 'steel' }, { z: -21.5 }, { z: 20 }, { x: -51 }, { x: 50 }, { x: '1' },
      { rotation: 45 }, { rotation: 360 }, { rotation: '90' }, { offset: 0 }, { x: 0, z: -8 },
      ...grid.islands.map(({ x, z }) => ({ x, z }))].map((patch) => ({ ...saved, props: [{ ...prop, ...patch }] })),
  ]) assert.equal((await write(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await write(saved, true)).status, 400);
  assert.deepEqual(db.read('rb_map_layout'), saved);
  assert.equal((await write(undefined, true)).status, 200);
  assert.deepEqual(db.read('rb_map_layout'), original);
  assert.deepEqual(readdirSync(join(root, 'data')), ['rb_map_layout.json']);
});

test('reviewed baseline, selection and explicit overrides have stable priority', () => {
  const sample = structuredClone([dog, op]);
  const report = {};
  const input = { ...selection, enemies: [{ ...pick, tier: 2, role: '辅助' }] };
  applyBalance(sample, report, overrides, input);
  assert.deepEqual(report.basePanels[dog.id], panel(dog));
  assert.equal(sample[0].hp, 2000);
  assert.equal(sample[0].tier, 3);
  assert.equal(sample[0].role, '辅助');
  assert.ok(approvedEnemy(sample[0]));
  assert.deepEqual(sample[1], op);
  const removed = structuredClone([dog, op]);
  applyBalance(removed, {}, overrides, { ...input, enemies: [] });
  assert.equal(removed[0].eligible, false);
  assert.equal(removed[1].eligible, true);
  assert.throws(() => applyBalance(structuredClone([dog]), {}, { version: 1, units: { [dog.id]: { range: 8 } } }));
});

test('new rooms use the edited pool while an existing room keeps its snapshot', () => {
  const first = new RbRoom(c, units, 41);
  const target = Object.values(first.defs).find((u) => !u.charId);
  const enemies = units.filter((u) => u.eligible && !u.charId).map(({ id, name, role, tier }) =>
    ({ id, name, role, tier }));
  const next = (picks) => {
    const copy = structuredClone(units);
    applyBalance(copy, {}, { version: 1, units: { [target.id]: { hp: target.hp + 100 } } },
      { version: 1, explicit: true, enemies: picks });
    return new RbRoom(c, copy, 41);
  };
  assert.equal(next(enemies.filter((u) => u.id !== target.id)).defs[target.id], undefined);
  const restored = next(enemies);
  assert.deepEqual(Object.keys(restored.defs), Object.keys(first.defs));
  assert.equal(restored.defs[target.id].hp, first.defs[target.id].hp + 100);
});

test('legacy snapshot maps the old assault role before the first rebuild, preserving seeded draws', (t) => {
  const root = mkdtempSync('.cache/rb-legacy-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const db = createLibrary(root);
  mkdirSync(join(root, 'data'));
  const writeOld = (name, value) =>
    writeFileSync(db.file(name), JSON.stringify(value).replaceAll('"突击"', '"先锋"'));
  writeOld('rb_config', c);
  writeOld('rb_units_all', units);
  writeOld('rb_units_report', { eligible: units.filter((u) => u.eligible).length, basePanels: { [dog.id]: panel(dog) } });
  const loaded = db.get();
  assert.equal(loaded.report.basePanels[dog.id].role, '突击');
  assert.deepEqual(loaded.c.sim.branches, defaultBranches);
  for (const tier of [1, 2, 3, 4, 5])
    assert.deepEqual(loaded.c.matchPool.tierCaps[tier].quotas, c.matchPool.tierCaps[tier].quotas);
  assert.deepEqual(Object.keys(new RbRoom(loaded.c, loaded.units, 41).defs), Object.keys(new RbRoom(c, units, 41).defs));
});

test('RB healing curve editor resets to the generated defaults and preserves legacy overrides', () => {
  const draft = healingDraft();
  assert.deepEqual(draft, { teamScale: 1.8, floor: 0.45, soloMultiplier: 1.95, bonusDecay: 0.25 });
  assert.deepEqual(draft, library.get().c.sim.healingCurve);
  draft.bonusDecay = 1;
  assert.equal(healingDraft().bonusDecay, 0.25);
  const legacy = { rate: 0.14, kneeHp: 4000, limitHp: 4600, teamScale: 3 };
  assert.deepEqual(healingDraft(legacy), { teamScale: 3, floor: 0.45, soloMultiplier: 1, bonusDecay: 1.25 });
});

test('atomic PUT, rebuild swaps the room snapshot, failed build rolls back', async (t) => {
  const root = mkdtempSync('.cache/rb-admin-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const db = createLibrary(root);
  mkdirSync(join(root, 'data'));
  mkdirSync(join(root, '.cache'), { recursive: true });
  const write = (name, value) => writeFileSync(db.file(name), JSON.stringify(value));
  writeFileSync(join(root, '.cache/rb-catalog.js'), 'globalThis.rbCatalog=' + JSON.stringify([pick]) + ';');
  write('rb_config', c);
  write('rb_enemy_selection', selection);
  write('rb_units_all', [dog, op]);
  write('rb_units_report', { eligible: 2, selection, basePanels: { [dog.id]: panel(dog) } });
  const prior = db.get();
  let broken = false;
  const admin = createAdmin(db, async () => {
    const beforeBuild = db.get();
    const next = structuredClone([dog, op]);
    const calibration = library.get().report.calibration;
    const report = { eligible: 2, calibration: { byId: { [dog.id]: calibration.byId[dog.id] } } };
    const config = structuredClone(c);
    const settings = db.read('rb_balance_overrides');
    configureBranches(config, settings);
    applyBalance(next, report, settings, db.read('rb_enemy_selection'));
    write('rb_config', config);
    write('rb_units_all', next);
    write('rb_units_report', report);
    assert.ok(db.building);
    if (broken) throw Error('Interrupted catalog');
    assert.equal(beforeBuild, db.get());
    return 'ok';
  });
  const host = await listen(t, (req, res) => admin(req, res, req.url.slice(1)));
  const call = (path, method, value) => fetch(host + '/' + path, {
    method, body: JSON.stringify(value), headers: { 'content-type': 'application/json' },
  });
  for (const invalid of [[pick, pick], [{ ...pick, tier: 7 }], [{ ...pick, role: 'x' }],
    [{ ...pick, name: 'x' }], [{ ...pick, id: 'enemy_unknown' }], [{ ...pick, extra: true }]]) {
    assert.equal((await call('selection', 'PUT', { ...selection, enemies: invalid })).status, 400);
  }
  assert.deepEqual(await (await call('selection')).json(), selection);
  const edited = { ...selection, enemies: [{ ...pick, tier: 4 }] };
  assert.ok((await call('selection', 'PUT', edited)).ok);
  assert.deepEqual(await (await call('selection')).json(), edited);
  for (const invalid of [{ speed: -1 }, { atk: '20' }, { bat: 0 }, { range: 8 }, { abilityText: 'x' }]) {
    const body = { version: 1, units: { [dog.id]: invalid } };
    assert.equal((await call('overrides', 'PUT', body)).status, 400);
  }
  const globals = structuredClone({ ...overrides, branches: defaultBranches, falloff: defaultFalloff });
  globals.healingCurve = { teamScale: 4, floor: 0.4, soloMultiplier: 1.4, bonusDecay: 0.9 };
  globals.healerAtkByTier = [0.18, 0.24, 0.3, 0.44, 0.6, 0.8];
  globals.branches.突击.output *= 1.2;
  globals.branches.突击.taunt = 2;
  globals.falloff.start = 1;
  globals.falloff.full = 4;
  globals.falloff.assault[2] = 0.17;
  for (const invalid of [
    { ...globals, branches: { ...globals.branches, 治疗: { ...globals.branches.治疗, taunt: -1 } } },
    { ...globals, healingCurve: { ...globals.healingCurve, teamScale: 0 } },
    ...[-0.1, 0.66, '1', null].map((floor) => ({ ...globals, healingCurve: { ...globals.healingCurve, floor } })),
    ...[0, -1, '1', null].map((bonusDecay) =>
      ({ ...globals, healingCurve: { ...globals.healingCurve, bonusDecay } })),
    ...[0.9, 2.01, '1.3', null].map((soloMultiplier) =>
      ({ ...globals, healingCurve: { ...globals.healingCurve, soloMultiplier } })),
    { ...globals, healingCurve: { ...globals.healingCurve, extra: 12 } },
    { ...globals, healerAtkByTier: [0.1, 0.2] },
    { ...globals, healerAtkByTier: [0, 1, 1, 1, 1, 1] },
    { ...globals, healerAtkByTier: [1, 2, 1, 2, 3, 4] },
    { ...globals, falloff: { ...globals.falloff, full: 1 } },
    { ...globals, falloff: { ...globals.falloff, tank: [0.2] } },
    { ...globals, falloff: { ...globals.falloff, melee: [0, 0, 0, 0, 0, 1] } },
  ]) assert.equal((await call('overrides', 'PUT', invalid)).status, 400);
  assert.ok((await call('overrides', 'PUT', globals)).ok);
  assert.deepEqual(await (await call('overrides')).json(), globals);
  assert.equal((await (await call('overview')).json()).pending, true);
  assert.equal(db.get().units[0].hp, dog.hp);
  assert.ok((await call('rebuild', 'POST', {})).ok);
  assert.equal(db.get().units[0].hp, 2000);
  assert.equal(db.get().units[0].atk, Math.round(dog.atk * 1.2));
  assert.equal((await (await call('overview')).json()).pending, false);
  const active = db.get();
  assert.deepEqual(active.c.sim.falloff, globals.falloff);
  assert.deepEqual(active.c.sim.healingCurve, globals.healingCurve);
  assert.ok(!('healingCapPerSecond' in active.c.sim));
  assert.deepEqual(prior.c.sim.healingCurve, defaultHealingCurve);
  assert.deepEqual(active.c.tierValuation.balance.healerAtkByTier, globals.healerAtkByTier);
  assert.deepEqual(prior.c.tierValuation.balance.healerAtkByTier, defaultHealerAtkByTier);
  const duel = createDuel(active.c, active.units, { blue: [{ unitId: dog.id }], red: [{ unitId: op.id }] });
  assert.equal(threat(duel.world.all[0]), 2);
  assert.equal(distanceReduction(duel.world.all[0], 4, duel.world.c.sim.falloff), 0.17);
  assert.equal(prior.c.sim.branches.突击.taunt, 0);
  assert.equal(prior.units[0].hp, dog.hp);
  assert.equal((await (await call('overview')).json()).overrides, 1);
  const converted = structuredClone(globals);
  converted.units[dog.id].role = '治疗';
  assert.ok((await call('overrides', 'PUT', converted)).ok);
  assert.ok((await call('rebuild', 'POST', {})).ok);
  const basis = library.get().report.calibration.byId[dog.id].basis;
  // The tier III override wins over the tier IV selection.
  assert.equal(db.get().units[0].atk, Math.round(basis.atk * defaultBranches.治疗.output * 0.3));
  broken = true;
  assert.ok((await call('overrides', 'PUT', { version: 1, units: {} })).ok);
  assert.equal((await call('rebuild', 'POST', {})).status, 500);
  assert.equal(db.get().units[0].hp, 2000);
  assert.equal(db.read('rb_units_all')[0].hp, 2000);
  assert.deepEqual(db.get().c.sim.falloff, globals.falloff);
  assert.ok(!readdirSync(join(root, 'data')).some((s) => s.endsWith('.tmp')));
  broken = false;
  for (const reset of ['falloff', 'branches', 'healerAtkByTier', 'healingCurve']) {
    const draft = { ...globals };
    delete draft[reset];
    assert.ok((await call('overrides', 'PUT', draft)).ok);
    assert.ok((await call('rebuild', 'POST', {})).ok);
    assert.deepEqual(db.get().c.tierValuation.balance.healerAtkByTier, draft.healerAtkByTier ?? defaultHealerAtkByTier);
    assert.deepEqual(db.get().c.sim.healingCurve, draft.healingCurve ?? defaultHealingCurve);
    assert.ok(!('healingCapPerSecond' in db.get().c.sim));
    assert.deepEqual(db.get().c.sim.falloff, draft.falloff ?? defaultFalloff);
    assert.deepEqual(db.get().c.sim.branches, draft.branches ?? defaultBranches);
    assert.equal(db.get().units[0].atk, reset === 'branches' ? dog.atk : Math.round(dog.atk * 1.2));
    assert.equal(db.get().units[0].hp, 2000);
  }
});

test('workbench is deterministic with per-copy damage, healing, cast markers and temporary patches', async (t) => {
  const url = await listen(t, createRequestHandler({ health: {}, log: console })) + '/api/rb-admin/workbench/simulate';
  const run = (input) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input) });
  const request = { blue: [{ unitId: op.id, overrides: { hp: 12000 } }],
    red: [{ unitId: dog.id, count: 3 }], ticks: 500 };
  const result = await (await run(request)).json();
  assert.equal(result.winner, 'BLUE');
  assert.deepEqual(result, await (await run(request)).json());
  assert.equal(result.survivors[0].maxHp, 12000);
  assert.equal(result.stats.length, 4);
  assert.equal(result.stats[0].damageDealt, result.stats[0].damage);
  assert.equal(result.damageBySide.BLUE, result.stats[0].damage);
  assert.ok(result.stats[0].casts > 0 && result.stats[0].dps > 0);
  assert.equal(result.stats[0].damage, result.stats.slice(1).reduce((s, u) => s + u.taken, 0));
  assert.ok(result.stats.every((u) => Number.isFinite(u.healing)));
  const healed = await (await run({
    blue: [{ unitId: 'rb_op_agoat2' }, { unitId: dog.id, overrides: { hp: 6000 } }],
    red: [{ unitId: dog.id, count: 2 }], ticks: 250,
  })).json();
  assert.ok(healed.stats[0].healing > 0);
  assert.notEqual(op.hp, 12000);
  const duel = createDuel(c, units, { ...request, ticks: 1, red: [{ unitId: op.id }] });
  duel.advance();
  assert.equal(duel.result().winner, 'DRAW');
  assert.deepEqual(duel.result().survivors.map((u) => u.maxHp), [12000, op.hp]);
  for (const extra of [{ ticks: 0 }, { ticks: 1801 }, { blue: [] }, { red: [{ unitId: 'absent' }] },
    { blue: [{ unitId: op.id, count: 13 }] }, { red: [{ unitId: dog.id, overrides: { hp: -1 } }] }])
    assert.equal((await run({ ...request, ...extra })).status, 400);
});
