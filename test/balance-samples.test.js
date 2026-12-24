import { rankUnits } from '../public/rb/rankOrder.js';
import { play } from '../tools/rb-ai-matches.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { issueCommand } from '../server/match_rb/commanders.js';
import { STANDARD } from '../shared/rb_threeLane.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { balanceRecorder, revision } from '../server/match_rb/balance.js';
import { library, repo } from '../server/match_rb/library.js';
import { report } from '../tools/rb-samples.mjs';
import { RB_MSG as M } from '../shared/rb_protocol.js';

function fixture(t) {
  mkdirSync(join(repo, '.cache'), { recursive: true });
  const root = mkdtempSync(join(repo, '.cache', 'balance-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const warnings = [];
  const recorder = balanceRecorder(root, msg => warnings.push(msg));
  const lib = library.get();
  const room = new WaveSyncHost(lib.c, lib.units, 123, recorder.bind(lib));
  room.teamLimit = 1;
  room.setBot(0, true);
  room.setBot(3, true);
  room.start();
  room.participants[0].name = 'SECRET_NAME';
  room.participants[0].isBot = false;
  room.chat.push({ text: 'SECRET_CHAT' });
  return { root, room, recorder, warnings, lib };
}

test('标准双排自动保存策略、指令、实际落点与技能统计，重连和拒绝指令不重复记账', async t => {
  const { root, recorder, warnings, lib } = fixture(t);
  const r = new WaveSyncHost(lib.c, lib.units, 77, recorder.bind(lib));
  const slots = [0,1,3,4];
  r.variant = STANDARD;
  r.teamLimit = 2;
  for (const slot of slots) r.setBot(slot,true);
  r.start();
  t.after(() => r.ledger.close());
  r.bots.clear();
  for (const [i,slot] of slots.entries()) {
    r.participants[slot].isBot = i === 3;
    r.seats[slot] = { ws:{readyState:1,send(){}}, token:'SECRET_TOKEN' };
    r.players[slot].commander = ['kalts2','doctor','closure','faust'][i];
  }
  r.refreshQuorum(4);
  r.c.finale = { ...r.c.finale, maxDurationSec:5 };
  r.c.lanes.stop = r.finalTick = 1150;
  const w = new RbWorld(r.c,r.pool);
  const cast = (slot,action,x=0,y=0,to) => issueCommand(r,r.players[slot],{action,x,y,to,matchId:r.matchId});
  let index = 0;
  while (!r.winner && r.tick<1250) {
    r.step();
    if (r.tick===450) {
      assert.ok(cast(0,'relay',-17,5,{x:-14,y:5}));
      assert.equal(cast(0,'relay',-17,5,{x:-14,y:5}),false);
      assert.ok(cast(3,'pay'));
      assert.ok(cast(4,'arrow',0));
    }
    if (r.tick===750) {
      assert.ok(cast(1,'deploy',-3));
      assert.ok(cast(0,'denial',0));
    }
    if (r.tick===1050) assert.ok(cast(1,'focus',0));
    for (const packet of r.history.slice(index)) w.enqueue(structuredClone(packet));
    index = r.history.length;
    w.stepTick();
    for (const event of w.events.splice(0)) if (event.event==='LANE_INTERVAL')
      for (const slot of slots) r.report(slot,{...event,matchId:r.matchId});
  }
  assert.ok(r.winner);
  r.finish(r.winner,r.tick);
  await recorder.flush();
  assert.deepEqual(warnings,[]);
  const data=report(root);
  assert.equal(data.matches,1);
  assert.equal(data.simulated,1);
  assert.equal(data.samples[0].orders.length,6);
  assert.equal(data.samples[0].commandsMeasured,true);
  assert.equal(data.commanders.length,4);
  assert.equal(data.skills.find(o=>o.action==='pay').funds,80);
  assert.equal(data.skills.find(o=>o.action==='relay').empty,1);
  assert.equal(data.skills.find(o=>o.action==='deploy').effective,1);
  assert.equal(data.skills.find(o=>o.action==='focus').resolved,1);
  assert.equal(data.skills.find(o=>o.action==='denial').resolved,1);
  const file=join(root,data.samples[0].replay);
  const saved=gunzipSync(readFileSync(file)).toString();
  assert.ok(!saved.includes('SECRET_TOKEN'));
  assert.equal(JSON.parse(saved).commandLog.length,6);
  // Simulate a delayed second writer with a different payload for the same ID.
  r.commandLog = [];
  recorder.bind(lib)(r);
  await recorder.flush();
  assert.equal(gunzipSync(readFileSync(file)).toString(),saved);
  assert.equal(report(root).skills.find(o => o.action === 'relay').survival3s,null);
  assert.ok(readFileSync(join(root,'reports','skills.csv'),'utf8').includes('保护性拒止'));
  assert.deepEqual(warnings,[]);
  assert.equal(report(root,{ai:'human'}).samples[0].orders.length,5);
  assert.equal(report(root,{ai:'bot'}).skills[0].action,'arrow');
  assert.equal(report(root,{ai:'pvp'}).matches,0);
});

test('beta samples preserve hand vs deployment, filter versions and cache offline combat', async t => {
  const { root, room, recorder, warnings, lib } = fixture(t);
  const [a, b] = room.pool[5];
  room.players[0].plotUnits = [{ unitId: a.id, col: 0 }, { unitId: a.id, col: -1 }, { unitId: b.id, col: -1 }];
  const wave = (ownerId, side, x) => ({ ownerId, side,
    buffs: { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 },
    spawns: [{ unitId: a.id, x, y: 0 }] });
  room.record({ type: M.S2C_WAVE_SPAWN_PACKET, spawnTick: 1, wave: 0,
    blueWave: wave(1, 'BLUE', -0.5), redWave: wave(4, 'RED', 0.5) });
  room.record({ type: M.S2C_WAVE_SPAWN_PACKET, spawnTick: 101, wave: 1, blueWave: wave(1, 'BLUE', -1) });
  room.finish('BLUE', 100);
  room.finish('RED', 100);
  await recorder.flush();
  assert.deepEqual(warnings, []);
  const quick = report(root);
  const dashboard = report(root, { dashboard: true });
  assert.equal('samples' in dashboard, false);
  assert.deepEqual(dashboard.units, quick.units);
  assert.equal(quick.matches, 1);
  const both = quick.units.find(u => u.id === a.id);
  assert.deepEqual([both.deployedMatches, both.deployedSeats, both.spawns], [1, 2, 2]);
  assert.equal(quick.tiers.find(r => r.tier === 5).deployedMatches, 1);
  assert.equal(quick.simulated, 0);
  assert.equal(both.combinedPerSpawn, null);
  assert.equal(both.summonHitsPerSpawn, null);
  assert.equal(quick.release, 'beta');
  assert.equal(quick.bots, 1);
  assert.equal(quick.samples[0].waves, 1);
  const raw = gunzipSync(readFileSync(join(root, quick.samples[0].replay))).toString();
  assert.ok(!raw.includes('SECRET_'));
  assert.deepEqual(Object.keys(JSON.parse(raw).seats[0]), ['id', 'side', 'isBot', 'hand']);
  assert.equal(JSON.parse(raw).seed, 123);
  const human = report(root, { ai: 'human', replay: true, mode: '1v1' });
  assert.deepEqual(human.errors, []);
  assert.equal(human.simulated, 1);
  const u = human.units.find(u => u.id === a.id);
  assert.deepEqual([u.heldSeats, u.heldCopies, u.benchCopies, u.winRate, u.spawns], [1, 2, 1, 1, 1]);
  assert.ok(u.aliveSeconds > 0);
  assert.ok(u.damage > 0 && u.taken > 0);
  assert.equal(human.units.find(u => u.id === b.id).deployedSeats, 0);
  assert.equal(human.tiers.find(r => r.tier === 5).heldSeats, 1);
  assert.equal(report(root, { ai: 'bot' }).simulated, 1);
  assert.equal(report(root, { ai: 'pvp' }).matches, 0);
  assert.equal(report(root, { release: 'V0.1.0' }).matches, 0);
  const next = revision({ ...lib, c: { ...lib.c, testChange: 1 } });
  assert.notEqual(next.build, quick.build);
  assert.equal(report(root, next).matches, 0);
  assert.throws(() => report(root, { ...next, replay: true }), /current build/);
});

test('summon metrics use parent deployments and distinguish legacy samples from measured zero', async t => {
  for (const legacy of [false, true]) {
    const { root, room, lib, recorder } = fixture(t);
    const { id } = room.pool[4][0];
    const wave = { ownerId: 1, side: 'BLUE', spawns: [{ unitId: id }, { unitId: id }] };
    room.record({ type: M.S2C_WAVE_SPAWN_PACKET, spawnTick: 1, wave: 0, blueWave: wave });
    room.finish('BLUE', 100);
    await recorder.flush();
    const unit = { unitId: id, taken: 100, aliveSeconds: 5 };
    if (!legacy) Object.assign(unit, { summonTaken: 4, summonPressure: 600, summonHits: 4, summonSeconds: 8 });
    room.matchId += '-combat';
    recorder.bind(lib)(room, [{ ownerId: 1, units: [unit] }]);
    await recorder.flush();
    const result = report(root);
    for (const row of [result.units.find(r => r.id === id), result.tiers.find(r => r.tier === 4)]) {
      assert.equal(row.takenPerSpawn, 50);
      assert.equal(row.summonHitsPerSpawn, legacy ? null : 2);
      assert.equal(row.summonPressurePerSpawn, legacy ? null : 300);
      assert.equal(row.combinedPerSpawn, legacy ? null : 350);
      assert.equal(row.secondsPerSpawn, 2.5);
    }
  }
});

test('finale stats stay distinct and replays reproduce the winner', async t => {
  const { root, room, recorder, warnings } = fixture(t);
  room.finalTick = 1;
  for (const p of room.players) if (p) p.plotUnits = [];
  room.players[0].plotUnits = [{ unitId: room.pool[1][0].id, row: 0, col: 1 }];
  room.step();
  assert.equal(room.winner, 'BLUE');
  await recorder.flush();
  assert.deepEqual(warnings, []);
  const data = report(root, { replay: true });
  assert.deepEqual(data.errors, []);
  assert.equal(data.finales, 1);
  assert.equal(data.simulated, 1);
  assert.equal(data.units.reduce((n, u) => n + u.spawns, 0), 1);
});

test('hash disagreement and departed seats are excluded from balance rates', async t => {
  const { root, room, recorder } = fixture(t);
  room.hashMismatch = true;
  room.finish('RED', 30);
  await recorder.flush();
  assert.equal(report(root).excluded, 1);
  assert.equal(report(root).matches, 0);
  const other = fixture(t);
  other.room.players[0] = null;
  other.room.finish('RED', 30);
  await other.recorder.flush();
  assert.equal(report(other.root).excluded, 1);
});

test('rankings separate all six tiers and roles, keeping missing metrics below measured zero', () => {
  const units = Array.from({ length: 6 }, (_, i) => ({
    tier: i + 1, role: '坦克', id: 'tank' + i, heldSeats: 2, damagePerSpawn: 20,
  }));
  for (const u of [...units]) units.push({ ...u, role: '治疗', id: 'heal' + u.tier });
  const filter = { metric: 'damagePerSpawn', query: '', minimum: 1, role: '坦克' };
  const rank = opts => rankUnits(units, { ...filter, ...opts }, u => u.id).map(u => u.id);
  for (let tier = 1; tier <= 6; tier++) assert.deepEqual(rank({ tier }), ['tank' + (tier - 1)]);
  units.push({ ...units[0], id: 'missing', damagePerSpawn: null }, { ...units[0], id: 'zero', damagePerSpawn: 0 });
  assert.deepEqual(rank({ tier: 1 }), ['tank0', 'zero', 'missing']);
  assert.deepEqual(rank({ minimum: 3 }), []);
  assert.deepEqual(rank({ query: 'HEAL3', role: '' }), ['heal3']);
});

test('offline AI matches use both teams and agree with replay through the finale', async t => {
  const { root, lib, recorder } = fixture(t);
  const c = { ...lib.c, legacyCasual: true, finale: { ...lib.c.finale, startSec: 50 } };
  const { host, combat } = play({ ...lib, c }, 17002, 1);
  assert.equal(host.bots.size, 2);
  assert.equal(host.history.filter(p => p.blueWave).length, 2);
  assert.ok(host.finalWorld && host.winner);
  assert.ok(combat.length > 0);
  // Replay independently from the packets, without seeding the combat cache.
  recorder.bind(lib)(host);
  await recorder.flush();
  const data = report(root, { replay: true });
  assert.deepEqual(data.errors, []);
  const total = key => combat.flatMap(p => p.units).reduce((s, u) => s + u[key], 0);
  for (const key of ['damage', 'taken', 'healing', 'aliveSeconds'])
    assert.ok(Math.abs(data.units.reduce((s, u) => s + u[key], 0) - total(key)) < 1e-6);
});
