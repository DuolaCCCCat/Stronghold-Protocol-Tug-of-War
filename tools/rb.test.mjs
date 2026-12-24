import { buildMatchPool, rollDoubleMergeOptions } from '../server/sim_rb/merge.js';
import { EMOTE_CATALOG, EMOTE_THEMES } from '../shared/constants.js';
import { communication, emoteInfo } from '../shared/rb_communication.js';
import { branchPanel } from '../shared/rb_branches.js';
import { buildWaveSpawnSnapshot } from '../server/sim_rb/spawnWave.js';
import { createRng } from '../server/sim/rng.js';
import { STANDARD } from '../shared/rb_threeLane.js';
import { skillGauge } from '../public/rb/skillGauge.js';
import { FogOfWar, sightRadius } from '../public/rb/fogOfWar.js';
import { landExpansion } from '../server/sim_rb/expansionCombat.js';
import { begin, skillHit } from '../server/sim_rb/skills.js';
import { chill } from '../server/sim_rb/expansionEffects.js';
import { attack, resolveAttacks } from '../server/sim_rb/attacks.js';
import { AIM_SPAN, ZOOM_STEP, cameraFrame, detailPosition, plotCell, layoutPlots, openingView } from '../public/rb/plotLayout.js';
import { advanceElevation, levitate } from '../server/sim_rb/levitate.js';
import { separate } from '../server/sim_rb/collision.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRbGateway, WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { readProfile, saveProfile } from '../public/rb/profile.js';
import { avatarUrl } from '../shared/rb_profile.js';
import { inheritCredit } from '../server/sim_rb/combatStats.js';
import { applyElement } from '../server/sim_rb/nativeEnemy.js';
import { summon } from '../server/sim_rb/expansionEffects.js';
import { RbRoom } from '../server/match_rb/RbRoom.js';
import { baseIncomeAt, mergeGroups, pair, TIER_LIMITS, upgrades } from '../shared/rb_rules.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');

test('空地独立占位，同层分离，落地重新寻找空位', () => {
  const make = (id, air) => ({ id, hp: 1, x: 0, y: 0, radius: 0.4, air, fresh: true, side: 'BLUE' });
  const ground = make(1, false),
    flight = make(2, true),
    drone = make(3, true);
  const world = { all: [ground, flight, drone], tick: 1, c };
  separate(world);
  assert.deepEqual([ground.x, ground.y, flight.x, flight.y], [0, 0, 0, 0]);
  assert.ok(!drone.waiting && Math.hypot(drone.x, drone.y) >= 0.8);
  flight.air = false;
  separate(world);
  assert.ok(!flight.waiting && Math.hypot(flight.x, flight.y) >= 0.8);
  assert.deepEqual([ground.x, ground.y], [0, 0]);
});

const bay = { type: M.C2S_BUILD_TECH, key: 'engineeringBay', col: -2, row: 0 };
const academy = { type: M.C2S_BUILD_TECH, key: 'ghostAcademy', col: -2, row: 2 };
const game = () => new WaveSyncHost({ ...c, legacyCasual: true }, units, 42);
function step(r, n) {
  for (let i = 0; i < n; i++) r.advance();
}
function recruitFixture() {
  const r = game(), p = r.players[0];
  p.funds = 10000;
  // One role makes the ordinary draw's unit index explicit. Keep the seeded pity pick.
  const pool = r.pool[1] = r.pool[1].slice(0, 6).map((d) => ({ ...d, role: '突击' }));
  const draw = (index) => {
    r.rng = Object.assign(() => (index + 0.5) / pool.length, { pick: r.rng.pick });
    r.act(p, { type: M.C2S_DRAW_UNIT, col: p.plotUnits.length, row: 0 });
    return p.plotUnits.at(-1).unitId;
  };
  return { r, p, pool, draw };
}
test('Q guarantees a pair on draw six without consuming pity on a rejected order', () => {
  const { r, p, pool, draw } = recruitFixture();
  assert.equal(r.c.rules.recruitPairPity, 6);
  assert.equal(p.recruitPairMisses, 0);
  const first = [0, 1, 2, 3, 4].map(draw);
  assert.deepEqual(first, pool.slice(0, 5).map((u) => u.id));
  assert.equal(p.recruitPairMisses, 5);
  assert.equal(r.players[1].recruitPairMisses, 0);
  assert.throws(() => r.act(p, { type: M.C2S_DRAW_UNIT, col: 0, row: 0 }));
  p.funds = 0;
  assert.throws(() => draw(5));
  assert.equal(p.recruitPairMisses, 5);
  p.funds = c.economy.drawUnitCost;
  assert.ok(first.includes(draw(5)));
  assert.equal(p.recruitPairMisses, 0);
  assert.equal(p.funds, 0);
});
test('Q natural pair on draw three restarts the streak immediately', () => {
  const { p, pool, draw } = recruitFixture();
  draw(0);
  draw(1);
  assert.equal(p.recruitPairMisses, 2);
  assert.equal(draw(0), pool[0].id);
  assert.equal(p.recruitPairMisses, 0);
  for (const i of [2, 3, 4, 5]) {
    assert.equal(draw(i), pool[i].id);
    assert.equal(p.recruitPairMisses, i - 1);
  }
});
test('Q keeps overdue pity when no tier I or only locked cards are present', () => {
  const { r, p, pool, draw } = recruitFixture();
  p.plotUnits.push({ id: ++r.serial, unitId: r.pool[2][0].id, col: 0, row: 0 });
  p.recruitPairMisses = 5;
  assert.equal(draw(0), pool[0].id);
  assert.equal(p.recruitPairMisses, 6);
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: p.plotUnits[1].id });
  assert.equal(draw(0), pool[0].id);
  assert.equal(p.recruitPairMisses, 7);
  assert.equal(draw(1), pool[0].id);
  assert.equal(p.recruitPairMisses, 0);
});
test('Q pity prioritizes a single over duplicate and locked copies, then falls back to duplicates', () => {
  const { r, p, pool, draw } = recruitFixture();
  for (const i of [0, 0, 1, 2]) draw(i);
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: p.plotUnits[3].id });
  p.recruitPairMisses = 5;
  assert.equal(draw(5), pool[1].id);
  assert.equal(p.recruitPairMisses, 0);
  p.recruitPairMisses = 5;
  assert.ok([pool[0].id, pool[1].id].includes(draw(5)));
  assert.equal(p.recruitPairMisses, 0);
});
test('RB workshop rejects cross-zone, fractional, out-of-bounds and overlapping builds without payment', () => {
  const r = game();
  const mine = { type: M.C2S_BUILD_PYLON, col: -1, row: 4 };
  for (const p of [r.players[0], r.players[3]]) {
    const reject = (m) => {
      const before = JSON.stringify(p);
      assert.throws(() => r.act(p, m));
      assert.equal(JSON.stringify(p), before);
    };
    p.funds = 49;
    reject(bay);
    p.funds = 1000;
    for (const action of [bay, academy, mine]) {
      for (const col of [0, 1, 9, -3, -1.5, '-2', null, undefined]) reject({ ...action, col });
      for (const row of [-1, 8, 1.5, '1', null, undefined]) reject({ ...action, row });
    }
    for (const action of [bay, academy]) {
      reject({ ...action, col: -1 });
      reject({ ...action, row: 7 });
    }
    r.act(p, { type: M.C2S_DRAW_UNIT, col: 0, row: 0 });
    for (const col of [-2, -1]) for (let row = 0; row < 8; row++) {
      reject({ type: M.C2S_DRAW_UNIT, col, row });
      reject({ type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: p.plotUnits[0].id, col, row });
    }
    r.act(p, bay);
    assert.equal(p.funds, 750);
    reject({ ...bay, row: 6 });
    reject({ ...academy, row: 1 });
    for (const col of [-2, -1]) for (const row of [0, 1]) reject({ ...mine, col, row });
    r.act(p, mine);
    assert.equal(p.funds, 750);
    reject({ ...academy, row: 3 });
    reject({ ...academy, row: 4 });
    r.act(p, { ...academy, row: 6 });
    assert.equal(p.funds, 750 - c.tech.ghostAcademy.buildCost);
    reject(academy);
    p.cooldowns.tower = 0;
    reject(mine);
    reject({ ...mine, row: 7 });
    r.act(p, { ...mine, col: -2 });
    assert.equal(p.funds, 650 - c.tech.ghostAcademy.buildCost);
  }
});
test('income in discrete 10s pulses, placement, tower cooldown and payment', () => {
  const r = game(),
    p = r.players[0];
  const tower = { type: M.C2S_BUILD_PYLON, col: -2, row: 0 };
  r.act(p, tower);
  assert.throws(() => r.act(p, { ...tower, col: -1 }));
  step(r, 99);
  assert.equal(p.funds, 204);
  step(r, 1);
  assert.equal(p.funds, 238);
  step(r, 2500);
  assert.throws(() => r.act(p, tower));
  r.act(p, { ...tower, col: -1 });
  assert.equal(p.pylons.length, 2);
});
test('income follows actual spawns in both room clocks, independent of early wave packets', () => {
  const room = new RbRoom(c, units, 42);
  const host = game();
  host.running = true;
  host.seats = host.players.map(() => ({}));
  const rates = [30, 30, 30, 30, 35, 35, 35, 35, 40, 40, 40, 40, 45];
  for (const r of [room, host]) {
    r.players[0].pylons = [{ last: 0 }, { last: 0 }, { last: 0 }];
  }
  let expected = 200;
  for (let tick = 1; tick <= 3500; tick++) {
    room.advance();
    host.step();
    const wave = host.history.filter((packet) => packet.spawnTick <= tick).length;
    assert.equal(baseIncomeAt(c, tick), rates[wave], 'tick ' + tick);
    if (tick % 100 === 0) expected += rates[wave];
    if (tick % 50 === 0) expected += 3 * 4;
    for (const r of [room, host]) assert.equal(r.players[0].funds, expected, 'tick ' + tick);
  }
  assert.equal(host.history[3].spawnTick, 1050);
  assert.equal(baseIncomeAt(c, 1035), 30);
  assert.equal(baseIncomeAt(c, 1050), 35);
  assert.equal(baseIncomeAt(c, 2250), 40);
  assert.equal(baseIncomeAt(c, 150 + 135 * 300 - 1), 195);
  assert.equal(baseIncomeAt(c, 150 + 135 * 300), 200);
  assert.equal(baseIncomeAt(c, 150 + 199 * 300), 200);
});
test('近身详情卡随投影翻转，离屏与窄屏保持在安全区内', () => {
  assert.deepEqual(detailPosition(50, 200, 20, 800, 500, 300, 200), [70, 100]);
  assert.deepEqual(detailPosition(740, 200, 20, 800, 500, 300, 200), [420, 100]);
  assert.deepEqual(detailPosition(400, 200, 20, 800, 500, 300, 200, 100), [80, 100]);
  assert.deepEqual(detailPosition(400, 200, 20, 800, 500, 300, 200, -100), [420, 100]);
  assert.deepEqual(detailPosition(150, 200, 20, 800, 500, 300, 200, 100), [258, 100]);
  assert.deepEqual(detailPosition(650, 200, 20, 800, 500, 300, 200, -100), [242, 100]);
  assert.deepEqual(detailPosition(160, 60, 20, 320, 500, 300, 200), [10, 80]);
  assert.deepEqual(detailPosition(160, 420, 20, 320, 500, 300, 200), [10, 200]);
  for (const x of [-400, 0, 160, 320, 1000]) for (const y of [-300, 0, 100, 400]) {
    const [left, top] = detailPosition(x, y, 35, 320, 210, 300, 200);
    assert.ok(left >= 0 && top >= 0 && left + 300 <= 320 && top + 200 <= 210);
  }
});
test('模拟宝藏：六座独立按最后一击发奖、共识按宝箱去重与重放', () => {
  function replay(selfId, first = 'BLUE') {
    const w = new RbWorld(c, {}, selfId);
    const boxes = w.all.filter((u) => u.kind === 'treasure');
    const fog = new FogOfWar('BLUE', c.map);
    fog.update(w);
    assert.deepEqual(boxes.map((u) => [u.x, u.y, u.hp, u.atk]), [-5, -3, -1, 1, 3, 5].map((y) => [0, y, 3000, 0]));
    assert.ok(boxes.every((u) => !fog.units.has(u.id) && !fog.pick(u) && u.modelId === 'enemy_9038_achest'));
    w.tick = 149;
    const hit = (i, side, atk) => damage({
      ownerId: side === 'BLUE' ? 1 : 4, side, atk, traits: [],
    }, boxes[i], c, 1, 'TRUE');
    hit(0, 'RED', 2999);
    hit(1, 'BLUE', 2000);
    w.stepTick();
    assert.equal(w.events.length, 0);
    hit(0, first, 1);
    hit(0, 'RED', 50000);
    hit(1, 'RED', 50000);
    hit(2, 'BLUE', 3000);
    w.stepTick();
    w.stepTick();
    assert.deepEqual(w.events, [first, 'RED', 'BLUE'].map((side, i) => ({
      event: 'TREASURE_DESTROYED', treasureId: boxes[i].id, side, tick: 151,
    })));
    assert.equal(w.stats.structures.size, 0);
    assert.equal(w.all.filter((u) => u.kind === 'treasure').length, 3);
    return [w.computeHash(), w.events];
  }
  const [hash, events] = replay(1);
  assert.deepEqual(replay(4), [hash, events]);
  assert.notEqual(replay(1, 'RED')[0], hash);
  const host = game();
  const mail = host.players.map(() => []);
  host.players[4] = null;
  host.seats = host.players.map((p, i) => p && { ws: { readyState: 1, send: (s) => mail[i].push(JSON.parse(s)) } });
  host.quorum = 2;
  host.tick = 155;
  host.history = [{ spawnTick: 150 }];
  for (const m of events) {
    host.report(0, m);
    host.report(0, m);
    host.report(1, { ...m, tick: 152 });
    host.report(1, { ...m, side: m.side === 'BLUE' ? 'RED' : 'BLUE' });
  }
  for (const seat of [0, 1]) host.report(seat, { ...events[0], treasureId: 1 });
  assert.ok(host.players.every((p) => !p || p.funds === 200));
  host.report(1, events[0]);
  assert.deepEqual(host.players.map((p) => p?.funds), [210, 210, 210, 200, undefined, 200]);
  assert.deepEqual(mail.map((msgs) => msgs.length), [2, 2, 2, 0, 0, 0]);
  assert.deepEqual(mail[2][0], {
    type: M.S2C_SELF_ECON_STATE, tick: 155, patch: { funds: 210 },
  });
  assert.deepEqual(mail[2][1], {
    type: M.S2C_MILESTONE_CONFIRMED, ...events[0], bounty: 10,
  });
  for (const m of events.concat(events)) host.report(1, m);
  for (const m of events) {
    host.report(0, { ...m, tick: 152 });
    host.report(0, { ...m, side: m.side === 'BLUE' ? 'RED' : 'BLUE' });
  }
  assert.deepEqual(host.players.map((p) => p?.funds), [220, 220, 220, 210, undefined, 210]);
  assert.deepEqual(mail.map((msgs) => msgs.length), [4, 4, 4, 2, 0, 2]);
});
test('模拟宝藏：双方自动索敌，开视野后可见', () => {
  const w = new RbWorld(c, units);
  const fog = new FogOfWar('BLUE', c.map);
  for (const [side, ownerId, x, y] of [['BLUE', 1, -0.8, -3], ['RED', 4, 0.8, 3]]) {
    w.spawn({ side, ownerId, buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ x, y, unitId: units.find((d) => d.name === '士兵').id }] });
  }
  for (let i = 0; i < 15; i++) w.stepTick();
  fog.update(w);
  for (const y of [-3, 3]) assert.ok(w.all.find((u) => u.kind === 'treasure' && u.y === y)?.hp < 3000);
  assert.ok([...fog.units.values()].some((u) => u.kind === 'treasure' && fog.pick(u) === u.id));
});
test('five independent pylons without research, sixth rejected even off cooldown', () => {
  const r = game();
  const p = r.players[0];
  const build = (row) => r.act(p, { type: M.C2S_BUILD_PYLON, col: -1, row });
  p.funds = 0;
  for (let i = 0; i < 5; i++) {
    const funds = p.funds;
    build(i);
    assert.equal(funds - p.funds, i ? 100 : 0);
    step(r, 2600);
  }
  const before = p.funds;
  assert.throws(() => build(5), /已达资源开采站上限/);
  assert.equal(p.funds, before);
  assert.equal(p.pylons.length, 5);
  step(r, 50);
  assert.equal(p.funds, before + 20);
});
test('bots can fill the default pylon cap and only research the remaining economy upgrades', () => {
  const room = new RbRoom(c, units, 42);
  const p = room.players[0];
  // Allow for recruitment between the five construction windows.
  p.funds = 20000;
  for (let second = 1; second <= 1080; second++) {
    step(room, 10);
    room.bot(p);
  }
  assert.equal(p.pylons.length, 5);
  assert.deepEqual(p.engineeringBay, { col: -2, row: 0 });
  assert.deepEqual(p.ghostAcademy, { col: -2, row: 2 });
  assert.ok(p.pylons.every((u) => u.col < 0 && u.row >= 4));
  assert.ok(p.plotUnits.every((u) => u.col >= 0));
  assert.equal(p.levels.C, 1);
  assert.ok(p.levels.D > 0);
  assert.deepEqual(Object.keys(p.levels), ['C', 'D', 'U', 'R', 'B', 'M']);
});
test('cancel caches all choices, consumes mark', () => {
  const r = game(),
    p = r.players[0];
  p.randomSpawnUnlocked = true;
  function create(tier, id) {
    return { id, unitId: r.pool[tier][0].id, col: id, row: 1, ownerId: p.id };
  }
  p.plotUnits = [create(1, 10), create(1, 11)];
  r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 10 });
  r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 11 });
  assert.equal(p.randomSpawnTargetPlotUnitId, 11);
  const ask = { type: M.C2S_REQUEST_MERGE, a: 10, b: 11 };
  r.act(p, ask);
  const first = p.offer;
  assert.ok(first.options.some((o) => o.tier === 2) && first.options.some((o) => o.tier === 1));
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  r.act(p, ask);
  assert.deepEqual(p.offer, first);
  r.act(p, { type: M.C2S_CONFIRM_MERGE, index: 0 });
  assert.equal(p.randomSpawnTargetPlotUnitId, null);
  assert.equal(p.plotUnits.length, 1);
});
test('RB tiers use Roman numerals, keep their colors and restrict extra spawns to I and II', () => {
  const labels = Object.values(c.tierValuation.tierLabels);
  for (const key of ['code', 'name'])
    assert.deepEqual(labels.map((l) => l[key]), ['I', 'II', 'III', 'IV', 'V', 'VI']);
  assert.deepEqual(labels.map((l) => l.color), ['#FFFFFF', '#4ADE80', '#38BDF8', '#F87171', '#FACC15', '#CC95FF']);
  const r = game(), p = r.players[0];
  p.randomSpawnUnlocked = true;
  p.plotUnits = [{ id: 1, unitId: r.pool[3][0].id, ownerId: p.id }];
  assert.throws(() => r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 1 }), /只能指定 I 或 II 阶单位/);
});

test('live ranks and stat limits apply only to the intended variants', () => {
  const defs = new Map(units.filter((u) => u.eligible).map((u) => [u.id, u]));
  for (const [id, tier] of [
    ['1291_dusrch', 1], ['1291_dusrch_2', 2], ['2016_csphtm', 3], ['10162_mnctpt', 3],
    ['1024_mortar', 2], ['1024_mortar_2', 3],
    ['1118_lidbox', 1], ['1118_lidbox_2', 2], ['1062_rager_2', 2],
    ['10087_hlchgr', 1], ['10087_hlchgr_2', 2], ['1092_mdgint', 2], ['1092_mdgint_2', 3],
    ['1019_jshoot', 1], ['1019_jshoot_2', 3], ['1309_mhboar', 3],
    ['1402_tgshd', 3], ['1402_tgshd_2', 3],
    ['1148_dssbr_2', 1], ['1197_sfshu_2', 2], ['1513_dekght_2', 4], ['1513_dekght', 3],
    ['1041_lazerd', 2], ['1041_lazerd_2', 3], ['10123_uareap', undefined], ['10123_uareap_2', 3],
  ]) assert.equal(defs.get('enemy_' + id)?.tier, tier, id);
  const light = defs.get('enemy_1291_dusrch');
  for (const [id, speed] of [['1000_gopro_2', 2.17], ['1195_sfyin', 1.75], ['1118_lidbox', 1.87],
    ['1118_lidbox_2', 1.85], ['1165_duhond', 1.96], ['1197_sfshu_2', 1.63]]) {
    assert.equal(defs.get('enemy_' + id).speed, speed, id);
  }
  assert.deepEqual([light.role, light.trueSightRadiusTiles], ['辅助', 1.3]);
  assert.deepEqual([light.hp, light.atk, light.def, light.res, light.range], [1168, 304, 31, 5, 0.8]);
  const heavy = defs.get('enemy_1291_dusrch_2');
  assert.ok(heavy.hp > light.hp && heavy.atk > light.atk);
  const catapult = defs.get('enemy_10162_mnctpt');
  assert.deepEqual([catapult.atk, catapult.range, catapult.engine.reach], [332, 6.28, 6.28]);
  assert.equal(catapult.engine.talent['Attack.attack@times'], 3);
  const a1 = defs.get('enemy_1041_lazerd'), a2 = defs.get('enemy_1041_lazerd_2');
  assert.ok(a1.range <= 3 && a2.range <= 3.9);
  assert.ok(a1.hp < a2.hp && a1.atk / a1.bat < a2.atk / a2.bat);
  const siege = defs.get('enemy_10123_uareap_2');
  assert.deepEqual([siege.hp, siege.atk, siege.range], [1505, 555, 3.15]);
  const snow = defs.get('rb_op_sbell2'), silver = defs.get('rb_op_svash2');
  assert.equal(snow.tier, 5);
  assert.equal(silver.tier, 3);
  assert.ok(snow.hp === 2694 && snow.atk / snow.bat < 270);
  assert.ok(silver.hp === 2403 && silver.atk / silver.bat < 210);
  assert.equal(c.tierValuation.balance.mechanism.enemy_1321_wdarft.atk, 0.855);
  assert.equal(defs.get('enemy_1321_wdarft').atk, 1125);
  const corrupted = defs.get('enemy_1513_dekght'), withered = defs.get('enemy_1513_dekght_2');
  assert.deepEqual([corrupted.role, corrupted.hp, corrupted.atk, corrupted.def, corrupted.bat], ['坦克', 3663, 353, 102, 3.68]);
  assert.deepEqual([withered.role, withered.hp, withered.atk, withered.def, withered.bat], ['输出', 1646, 627, 19, 4]);
  assert.equal(defs.get('enemy_1427_lrnazg_2').bat, 3.25);
});

test('伊莎玛拉按复起预算变身，两种形态共用射程', () => {
  const { w, add } = skirmish();
  const u = add('伊莎玛拉，腐化之心', 0, 0);
  const { basePanels, savedOverrides } = require('../data/rb_units_report.json');
  const base = basePanels[u.unitId];
  assert.deepEqual([base.hp, base.atk, base.range], [3267, 1032, 6.5]);
  const { hp, atk, range } = { ...base, ...savedOverrides[u.unitId] };
  const target = add('士兵', range, 0, 'RED');
  assert.deepEqual([u.stage, u.maxHp, u.atk, u.range], [1, hp, atk, range]);
  w.stepTick();
  assert.equal(u.targetId, target.id);
  u.charge = u.bossData.skills.change.cost;
  w.stepTick();
  assert.deepEqual([u.stage, u.maxHp, u.atk, u.range], [2, Math.round(hp * 1.5), Math.round(atk * 1.625), range]);
  assert.equal(u.leaderPose.clip, 'Start_02');
  const start = u.leaderPose.start;
  target.cd = 1000;
  target.hp = target.maxHp = 100000;
  while (u.leaderPose) {
    assert.equal(u.leaderPose.start, start);
    w.stepTick();
  }
  u.hp = 0;
  w.stepTick();
  assert.equal(u.stage, 1);
  assert.ok(!u.leaderPose);
  const back = w.tick;
  u.charge = u.bossData.skills.change.cost;
  for (let i = 1; i < 100; i++) {
    w.stepTick();
    assert.equal(u.stage, 1);
    assert.ok(!u.leaderPose?.clip.startsWith('Start'));
  }
  w.stepTick();
  assert.deepEqual([u.stage, u.leaderPose.clip, u.leaderPose.start], [2, 'Start_02', back + 100]);
});
test('灵幛收窄单击伤害预算，保留 4.1 秒普攻间隔', () => {
  const { w, add } = skirmish();
  const u = add('“灵幛”', 0, 0);
  const target = add('士兵', 1.2, 0, 'RED');
  Object.assign(target, { hp: 100000, maxHp: 100000, atk: 1 });
  const shots = [];
  w.onLaunch = (source) => {
    if (source === u) shots.push(w.tick);
  };
  for (let i = 0; i < 130; i++) w.stepTick();
  assert.deepEqual([u.maxHp, u.atk, u.interval], [3178, 820, 41]);
  assert.equal(shots.length, 4);
  assert.deepEqual(shots.slice(1).map((tick, i) => tick - shots[i]), [41, 41, 41]);
});

test('the shared pool draws 77 unique units with matching IV and V role quotas', () => {
  const { tierCaps } = c.matchPool;
  const seen = Object.fromEntries(Object.keys(tierCaps).map((t) => [t, new Set()]));
  assert.deepEqual(Object.keys(tierCaps).map((t) => units.filter((u) => u.eligible && u.tier === +t).length),
    [103, 90, 119, 60, 26, 12]);
  for (const tier of [4, 5, 6]) {
    const { total, quotas } = tierCaps[tier];
    assert.ok(Object.values(quotas).reduce((sum, n) => sum + n, 0) <= total);
  }
  assert.deepEqual(tierCaps[4].quotas, { 坦克: 1, 突击: 1, 输出: 1, 治疗: 1 });
  assert.deepEqual(tierCaps[5].quotas, { 坦克: 1, 突击: 1, 输出: 1, 治疗: 1 });
  assert.deepEqual(tierCaps[6].quotas, {});
  assert.deepEqual(tierCaps[3].quotas, { 坦克: 4, 突击: 3, 输出: 2, 辅助: 1 });
  assert.equal(tierCaps[3].randomRemainder, true);
  let medicDraws = 0;
  // The larger I/II pools spread low-weight picks over more seeded draws.
  const samples = 2048;
  for (let seed = 1; seed <= samples; seed++) {
    const pool = buildMatchPool(units, tierCaps, createRng(seed));
    const replay = buildMatchPool(units, tierCaps, createRng(seed));
    const ids = (draw) => Object.values(draw).flat().map((u) => u.id);
    assert.deepEqual(ids(pool), ids(replay));
    if (pool[3].some((u) => u.role === '治疗')) medicDraws++;
    assert.deepEqual(Object.values(pool).map((group) => group.length), [14, 18, 18, 14, 9, 4]);
    assert.equal(new Set(Object.values(pool).flat().map((u) => u.id)).size, 77);
    for (const tier of [1, 2, 3, 4, 5, 6]) {
      for (const [role, quota] of Object.entries(tierCaps[tier].quotas))
        if (units.some((u) => u.eligible && u.tier === tier && u.role === role))
          assert.ok(pool[tier].filter((u) => u.role === role).length >= quota, role + ' seed ' + seed);
      for (const u of pool[tier]) seen[tier].add(u.id);
    }
  }
  const newEnemies = units.filter((v) => v.seventh);
  assert.equal(newEnemies.length, 14);
  for (const d of newEnemies) assert.ok(seen[d.tier].has(d.id), d.id);
  assert.ok(medicDraws > 0 && medicDraws < samples, 'III medic must be possible but optional');
  assert.ok(seen[1].has('enemy_1291_dusrch') && !seen[2].has('enemy_1291_dusrch'));
  assert.ok(seen[2].has('enemy_1291_dusrch_2'));
  assert.ok(seen[3].has('enemy_2016_csphtm') && !seen[4].has('enemy_2016_csphtm'));
  assert.ok(seen[2].has('enemy_1024_mortar'));
  assert.ok(seen[1].has('enemy_1040_bombd') && !seen[2].has('enemy_1040_bombd'));
  assert.ok(seen[1].has('enemy_1070_iced') && !seen[2].has('enemy_1070_iced'));
  assert.ok(seen[3].has('rb_op_svash2'));
  assert.ok(seen[2].has('enemy_1197_sfshu_2') && !seen[3].has('enemy_1197_sfshu_2'));
  assert.ok(seen[3].has('enemy_1402_tgshd_2'));
  assert.ok(seen[3].has('enemy_2111_dyyrz2') && !seen[4].has('enemy_2111_dyyrz2'));
  assert.equal(seen[4].size, 60);
  assert.equal(units.find((d) => d.id === 'enemy_1402_tgshd_2').role, '坦克');
  assert.ok(seen[4].has('rb_op_ela') && !seen[5].has('rb_op_ela'));
  for (const id of ['rb_op_glady', 'enemy_1557_trcerb', 'enemy_2141_shsgz2'])
    assert.ok(seen[4].has(id) && !seen[5].has(id));
  assert.ok(seen[5].has('rb_op_agoat2') && !seen[6].has('rb_op_agoat2'));
  assert.ok(seen[4].has('enemy_1580_mnchrn') && !seen[5].has('enemy_1580_mnchrn'));
  assert.ok(seen[5].has('rb_op_sbell2') && !seen[4].has('rb_op_sbell2'));
  for (const id of ['enemy_1350_mgcshp', 'enemy_2052_smgia']) assert.ok(seen[3].has(id));
  for (const u of units.filter((u) => u.family === '1427')) assert.equal(u.role, '突击');
  assert.ok(seen[3].has('enemy_1500_skulsr'));
  assert.equal(seen[5].size, 26);
  assert.ok(seen[5].has('rb_op_leizi2'));
  assert.ok(seen[5].has('enemy_1157_hymwr'));
  assert.ok(seen[6].has('enemy_1547_blord'));
  assert.equal(seen[6].size, 11);
  assert.ok(!seen[6].has('rb_op_haruka'));
});

test('IV 阶艾拉与 V 阶莫斯提马只参与普通补位，允许抽到或落选', () => {
  for (const [tier, id] of [[4, 'rb_op_ela'], [5, 'rb_op_mostma']]) {
    const results = new Set();
    for (let seed = 1; seed <= 64; seed++) {
      const pool = buildMatchPool(units, c.matchPool.tierCaps, createRng(seed));
      results.add(pool[tier].some((u) => u.id === id));
    }
    assert.equal(results.size, 2, id);
  }
});

test('辅助库存不超过保底名额时，按无辅助配额的相同种子补位', () => {
  for (const tier of [1, 3, 4]) {
    const cap = c.matchPool.tierCaps[tier];
    const count = cap.quotas.辅助 ?? 1;
    const supports = units.filter((u) => u.eligible && u.tier === tier && u.role === '辅助').slice(0, count);
    const candidates = units.filter((u) => u.role !== '辅助' || supports.includes(u));
    const { 辅助, ...rest } = cap.quotas;
    const draw = (quotas) => buildMatchPool(candidates, { [tier]: { ...cap, quotas } }, createRng(42))[tier];
    assert.deepEqual(draw({ ...rest, 辅助: count }), draw(rest));
  }
});

test('VI excludes Haruka before shuffling and covers all 330 four-card subsets', () => {
  const candidates = units.filter((u) => u.eligible && u.tier === 6 && u.id !== 'rb_op_haruka');
  const draws = new Set();
  for (let seed = 1; seed <= 8192; seed++) {
    const expected = createRng(seed).shuffle(candidates.slice()).slice(0, 4);
    const actual = buildMatchPool(units, { 6: c.matchPool.tierCaps[6] }, createRng(seed))[6];
    assert.deepEqual(actual.map((u) => u.id), expected.map((u) => u.id));
    draws.add(actual.map((u) => u.id).sort().join(','));
  }
  assert.equal(draws.size, 330);
});

test('IV and V fill missing roles by seeded shuffle without score bias', () => {
  for (const tier of [4, 5]) {
    const candidates = units.filter((u) => u.eligible && u.tier === tier);
    const cap = c.matchPool.tierCaps[tier];
    for (let seed = 1; seed <= 16; seed++) {
      const rng = createRng(seed);
      const guaranteed = Object.keys(cap.quotas).flatMap((role) =>
        rng.shuffle(candidates.filter((u) => u.role === role)).slice(0, 1),
      );
      const fill = rng.shuffle(candidates.filter((u) => !guaranteed.includes(u)));
      const draw = buildMatchPool(candidates, { [tier]: cap }, createRng(seed))[tier];
      assert.deepEqual(draw.map((u) => u.id), guaranteed.concat(fill).slice(0, cap.total).map((u) => u.id));
    }
  }
});

for (const [tier, cap] of [[5, 4], [6, 1]]) {
  test('roll, cache, confirm and bot respect the per-player cap of ' + cap + ' at ' + c.tierValuation.tierLabels[tier].code, () => {
    assert.equal(TIER_LIMITS[tier], cap);
    assert.equal(c.rules.maxUnitsByTier[tier], cap);
    const r = game(), p = r.players[0], sourceTier = tier - 1;
    const sourceUnitId = r.pool[sourceTier][0].id, target = r.pool[tier][0].id;
    const other = r.pool[tier === 5 ? 6 : 5][1].id;
    const make = (unitId) => ({ unitId, id: ++r.serial, col: r.serial % 10, row: Math.floor(r.serial / 10) });
    for (const n of [cap - 1, cap, cap + 1]) {
      const roll = rollDoubleMergeOptions({
        sourceTier, sourceUnitId, matchPool: r.pool, rng: createRng(8),
        postConsumeOwnedMap: new Map([[target, n], [other, 1]]),
        maxUnitsByTier: c.rules.maxUnitsByTier,
      });
      assert.equal(roll.options.length, tier === 6 && n >= cap ? 0 : 3);
      assert.equal(roll.upgradeBlocked, n >= cap);
      assert.equal(roll.options.every((o) => o.tier === sourceTier), n >= cap);
    }
    const a = make(sourceUnitId), b = make(sourceUnitId);
    p.plotUnits = [a, b, ...(tier === 6 ? [make(sourceUnitId)] : []), ...Array.from({ length: cap - 1 }, () => make(target)), make(other)];
    r.players[1].plotUnits = [make(target)];
    const ask = { type: M.C2S_REQUEST_MERGE, a: a.id, b: b.id };
    r.act(p, ask);
    const index = p.offer.options.findIndex((o) => o.tier === tier);
    assert.ok(index >= 0);
    const open = p.offer;
    p.plotUnits.push(make(target));
    const before = structuredClone(p.plotUnits);
    const confirm = { type: M.C2S_CONFIRM_MERGE, index };
    assert.throws(() => r.act(p, confirm), tier === 6 ? /场上没有 VI/ : /人数上限/);
    assert.deepEqual(p.plotUnits, before);
    r.act(p, { type: M.C2S_CANCEL_MERGE });
    if (tier === 6) assert.throws(() => r.act(p, ask));
    else {
      r.act(p, ask);
      assert.ok(p.offer.upgradeBlocked && p.offer.options.every((o) => o.tier === sourceTier));
    }
    p.plotUnits.pop();
    r.act(p, ask);
    assert.deepEqual(p.offer, open);
    r.act(p, confirm);
    const count = () => p.plotUnits.filter((v) => r.defs[v.unitId].tier === tier).length;
    assert.equal(count(), cap);
    p.plotUnits = [a, b, ...p.plotUnits];
    r.bot(p);
    assert.ok(count() <= cap);
  });
}
test('flex slot upgrades at the configured threshold for each source tier', () => {
  const r = game();
  for (const [sourceTier, rate] of [[1, 0.75], [2, 0.70], [3, 0.65], [4, 0.60]]) {
    assert.equal(c.rules.mergeComposition.flexSlotUpgradeRates[sourceTier], rate);
    for (const roll of [rate - 0.001, rate]) {
      const { options } = rollDoubleMergeOptions({
        sourceTier, sourceUnitId: r.pool[sourceTier][0].id, matchPool: r.pool,
        postConsumeOwnedMap: new Map(), rng: () => roll,
      });
      assert.equal(options.filter((o) => o.isUpgrade).length, roll < rate ? 2 : 1);
    }
  }
});
test('V 合 VI 不同种子均为 2 VI + 1 V，三个位置均可抽到 V', () => {
  const r = game();
  assert.equal(c.rules.mergeComposition.flexSlotUpgradeRates[5], 1);
  assert.deepEqual(c.rules.mergeComposition.fifth, { materials: 2, guaranteedSameTier: 1, guaranteedNextTier: 2 });
  const positions = new Set();
  for (let seed = 1; seed <= 512; seed++) {
    const { options } = rollDoubleMergeOptions({
      sourceTier: 5, sourceUnitId: r.pool[5][0].id, matchPool: r.pool,
      postConsumeOwnedMap: new Map(), rng: createRng(seed),
    });
    assert.deepEqual(options.map((o) => o.tier).sort(), [5, 6, 6]);
    assert.equal(options.filter((o) => o.isUpgrade).length, 2);
    positions.add(options.findIndex((o) => o.tier === 5));
  }
  assert.equal(positions.size, 3);
});
test('拖拽任意两个 V 只消耗选中的两张，其他单位原位保留', () => {
  for (let a = 1; a <= 3; a++) {
    for (let b = a + 1; b <= 4; b++) {
      const r = game(), p = r.players[0];
      p.plotUnits = r.pool[5].slice(0, 4).map((u, col) => ({ id: ++r.serial, unitId: u.id, col, row: 0 }));
      assert.deepEqual(mergeGroups(p, r.defs), [[1, 2, 3, 4]]);
      assert.equal(pair(p, r.defs, b)[0], b);
      const ask = { type: M.C2S_REQUEST_MERGE, a, b };
      const kept = structuredClone(p.plotUnits.filter((u) => u.id !== a && u.id !== b));
      r.act(p, ask);
      assert.equal(p.offer.options.length, 3);
      const index = p.offer.options.findIndex((o) => o.tier === 6);
      assert.ok(index >= 0);
      assert.deepEqual(p.offer.materialIds, [a, b]);
      r.act(p, { type: M.C2S_CONFIRM_MERGE, index });
      assert.equal(p.plotUnits.length, 3);
      assert.deepEqual(p.plotUnits.slice(0, 2), kept);
      assert.equal(r.defs[p.plotUnits[2].unitId].tier, 6);
    }
  }
});
test('V 满员时 IV 不主动合成，仍可拖动同名 IV 手动合成', () => {
  const r = game(), p = r.players[0];
  const make = (tier) => ({ id: ++r.serial, unitId: r.pool[tier][0].id, col: r.serial, row: 0 });
  p.plotUnits = [make(4), make(4), ...Array.from({ length: 4 }, () => ({ ...make(5), locked: true }))];
  p.funds = 0;
  const before = structuredClone(p.plotUnits);
  assert.deepEqual(mergeGroups(p, r.defs), []);
  assert.equal(pair(p, r.defs, 1), undefined);
  assert.equal(pair(p, r.defs), undefined);
  r.bot(p);
  assert.deepEqual(p.plotUnits, before);
  r.act(p, { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 });
  assert.ok(p.offer.options.every((o) => o.tier === 4 && !o.triggersChainMerge));
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  p.plotUnits.pop();
  assert.deepEqual(pair(p, r.defs), [1, 2]);
});
test('VI blocks V highlights, requests, stale same-tier confirmations and bot fallback', () => {
  const r = game(), p = r.players[0];
  const make = (tier) => ({ id: ++r.serial, unitId: r.pool[tier][0].id, col: r.serial, row: 0 });
  p.plotUnits = Array.from({ length: 4 }, () => make(5));
  const ask = { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 };
  r.act(p, ask);
  const index = p.offer.options.findIndex((o) => o.tier === 6);
  assert.ok(index >= 0);
  p.plotUnits.push(make(6));
  const before = structuredClone(p.plotUnits);
  assert.deepEqual(mergeGroups(p, r.defs), []);
  assert.throws(() => r.act(p, { type: M.C2S_CONFIRM_MERGE, index }));
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  assert.throws(() => r.act(p, ask));
  p.funds = 0;
  r.bot(p);
  assert.deepEqual(p.plotUnits, before);
  p.plotUnits.push(make(1), make(1));
  assert.deepEqual(pair(p, r.defs), [6, 7]);
});
test('cached IV offers require four V, two unlocked and no active VI for chain merge', () => {
  const r = game(), p = r.players[0];
  const make = (unit) => ({ id: ++r.serial, unitId: unit.id, col: r.serial, row: 0 });
  p.plotUnits = [make(r.pool[4][0]), make(r.pool[4][0]), ...r.pool[5].slice(0, 3).map(make)];
  const ask = { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 };
  r.act(p, ask);
  const upgrades = () => p.offer.options.filter((o) => o.tier === 5);
  const ids = upgrades().map((o) => o.unitId);
  assert.ok(ids.length && upgrades().every((o) => o.triggersChainMerge));
  for (const plotUnitId of [3, 4, 5]) r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId });
  assert.ok(upgrades().every((o) => !o.triggersChainMerge));
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: 3 });
  assert.ok(upgrades().every((o) => o.triggersChainMerge));
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  const third = p.plotUnits.pop();
  r.act(p, ask);
  assert.ok(upgrades().length && upgrades().every((o) => !o.triggersChainMerge));
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  p.plotUnits.push(third, make(r.pool[6][0]));
  r.act(p, ask);
  assert.deepEqual(upgrades().map((o) => o.unitId), ids);
  assert.ok(upgrades().every((o) => !o.triggersChainMerge));
});
test('automatic merge protects the marked unit even when clicked', () => {
  const r = game(), p = r.players[0];
  p.plotUnits = Array.from({ length: 3 }, (_, col) => ({ id: ++r.serial, unitId: r.pool[1][0].id, col, row: 0 }));
  p.randomSpawnTargetPlotUnitId = 1;
  assert.deepEqual(pair(p, r.defs), [2, 3]);
  assert.deepEqual(pair(p, r.defs, 3), [3, 2]);
  const [a, b] = pair(p, r.defs, 1);
  assert.deepEqual([a, b], [2, 3]);
  r.act(p, { type: M.C2S_REQUEST_MERGE, a, b });
  r.act(p, { type: M.C2S_CONFIRM_MERGE, index: 0 });
  assert.equal(p.randomSpawnTargetPlotUnitId, 1);
  assert.equal(p.plotUnits[0].id, 1);
});
test('plot locks exclude individual copies from pairing, requests and pending confirmations', () => {
  const r = game(), p = r.players[0];
  const toggle = (plotUnitId) => r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId });
  const make = (col) => ({ id: ++r.serial, unitId: r.pool[1][0].id, ownerId: p.id, col, row: 0 });
  p.plotUnits = [make(0), make(1)];
  toggle(1);
  assert.equal(pair(p, r.defs), undefined);
  p.plotUnits.push(make(2));
  assert.deepEqual(pair(p, r.defs), [2, 3]);
  assert.equal(pair(p, r.defs, 1), undefined);
  assert.throws(() => r.act(p, { type: M.C2S_REQUEST_MERGE, a: 2, b: 1 }), /已锁定单位无法合成/);
  r.act(p, { type: M.C2S_REQUEST_MERGE, a: 2, b: 3 });
  const options = structuredClone(p.offer.options);
  toggle(2);
  assert.equal(pair(p, r.defs), undefined);
  assert.deepEqual(mergeGroups(p, r.defs), []);
  const confirm = { type: M.C2S_CONFIRM_MERGE, index: 0 };
  assert.throws(() => r.act(p, confirm), /已锁定单位无法合成/);
  assert.deepEqual(p.plotUnits.map((u) => u.id), [1, 2, 3]);
  toggle(2);
  assert.deepEqual(p.offer.options, options);
  r.act(p, confirm);
  assert.deepEqual(p.plotUnits.map((u) => [u.id, u.locked]), [[1, true], [4, false]]);
});
test('不足四张 V 时同名和混合对子都不能手动、自动或由机器人合成', () => {
  for (const count of [2, 3]) for (const same of [true, false]) {
    const r = game(), p = r.players[0];
    p.plotUnits = Array.from({ length: count }, (_, col) => ({
      id: ++r.serial, unitId: r.pool[5][same ? 0 : col].id, col, row: 0,
    }));
    p.autoMerge = 6;
    p.levels.M = 1;
    p.funds = 0;
    const before = structuredClone(p.plotUnits);
    assert.equal(pair(p, r.defs), undefined);
    assert.deepEqual(mergeGroups(p, r.defs), []);
    assert.throws(() => r.act(p, { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 }), /持有 4 张/);
    r.automate(p);
    r.bot(p);
    assert.deepEqual(p.plotUnits, before);
  }
});

test('锁定 V 计入四张门槛，确认时复核持有数和所选两张的锁定状态', () => {
  const r = game(), p = r.players[0];
  const ask = { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 };
  const confirm = { type: M.C2S_CONFIRM_MERGE, index: 0 };
  p.plotUnits = [0, 1, 2, 3].map((col) => ({
    id: ++r.serial, unitId: r.pool[5][0].id, col, row: 0, locked: col >= 2,
  }));
  assert.deepEqual(pair(p, r.defs), [1, 2]);
  assert.throws(() => r.act(p, { ...ask, b: 1 }));
  r.act(p, ask);
  const fourth = p.plotUnits.pop();
  assert.throws(() => r.act(p, confirm), /持有 4 张/);
  p.plotUnits.push(fourth);
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: 2 });
  assert.equal(pair(p, r.defs), undefined);
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: 3 });
  assert.deepEqual(pair(p, r.defs), [1, 3]);
  assert.throws(() => r.act(p, confirm), /已锁定/);
  assert.equal(p.plotUnits.length, 4);
});

test('自动合成和机器人从四张 V 中只用两张，场上已有 VI 不再继续合成', () => {
  for (const mode of ['automate', 'bot']) {
    const r = game(), p = r.players[0];
    p.plotUnits = r.pool[5].slice(0, 4).map((u, col) => ({ id: ++r.serial, unitId: u.id, col, row: 0 }));
    p.autoMerge = 6;
    p.levels.M = 1;
    p.funds = 0;
    r[mode](p);
    r[mode](p);
    assert.deepEqual(p.plotUnits.map((u) => r.defs[u.unitId].tier), [5, 5, 6]);
  }
});
test('a locked copy still spawns and accepts the extra spawn mark', () => {
  const r = game(), p = r.players[0];
  r.act(p, { type: M.C2S_DRAW_UNIT, col: 0, row: 0 });
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: 1 });
  assert.equal(buildWaveSpawnSnapshot(p, c, r.rng).spawns.length, 1);
  p.randomSpawnUnlocked = true;
  r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 1 });
  const wave = buildWaveSpawnSnapshot(p, c, () => 0.99);
  assert.equal(wave.spawns.length, c.tech.engineeringBay.randomSpawnUnlock.initialMaxSpawnCount);
  assert.ok(wave.spawns.every((u) => u.unitId === p.plotUnits[0].unitId && !('locked' in u)));
});
test('extra spawns roll 3–4 initially and 3–10 at max level only for the marked plot', () => {
  const r = game(), p = r.players[0];
  p.randomSpawnUnlocked = true;
  p.plotUnits = r.pool[1].slice(0, 2).map((u, col) => ({ id: col + 1, unitId: u.id, ownerId: p.id, col, row: 0 }));
  r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 1 });
  const { randomSpawnUnlock: unlock, randomSpawnUpgrade: upgrade } = c.tech.engineeringBay;
  assert.deepEqual([unlock.minSpawnCount, unlock.initialMaxSpawnCount, upgrade.maxUpgradeCount], [3, 4, 6]);
  for (let level = 0; level <= upgrade.maxUpgradeCount; level++) {
    p.randomSpawnCapLevel = level;
    const max = 4 + level;
    for (let count = 3; count <= max; count++) {
      const roll = count === 3 ? 0 : count === max ? 0.999 : (count - 3 + 0.5) / (max - 2);
      const { spawns } = buildWaveSpawnSnapshot(p, c, () => roll);
      assert.equal(spawns.filter((u) => u.unitId === p.plotUnits[0].unitId).length, count);
      assert.equal(spawns.filter((u) => u.unitId === p.plotUnits[1].unitId).length, 1);
      assert.equal(new Set(spawns.map((u) => u.x + ',' + u.y)).size, count + 1);
    }
  }
});
test('automation research, switches, purchase pity and reconnect use server state', () => {
  const r = game(), packets = [];
  for (const slot of [0, 1, 3]) r.seats[slot] = { ws: { readyState: 1, send(data) {
    if (slot === 0) packets.push(JSON.parse(data));
  } } };
  r.start(0);
  const p = r.players[0];
  const toggle = (key, value) => r.act(p, { type: M.C2S_SET_AUTOMATION, key, value });
  const study = (key) => r.act(p, { type: M.C2S_START_UPGRADE, key });
  assert.throws(() => study('B'));
  p.funds = 650;
  r.act(p, bay);
  for (const key of ['randomSpawnUnlock', 'randomSpawnUpgrade', 'autoBuy', 'autoMerge', 'releaseProtocol'])
    assert.equal(c.tech.engineeringBay[key].hotkey, undefined);
  for (const k of ['B', 'M']) {
    study(k);
    assert.equal(p.queue[k], 600);
    assert.throws(() => study(k));
  }
  assert.equal(p.funds, 0);
  step(r, 599);
  assert.throws(() => toggle('B', true));
  assert.throws(() => toggle('M', 2));
  step(r, 1);
  for (const value of [1, 7, -1, 2.1, '3', null, true]) assert.throws(() => toggle('M', value));
  assert.throws(() => toggle('B', 1));
  assert.throws(() => toggle('R', true));
  assert.ok(!p.autoBuy && !p.autoMerge);
  const id = r.pool[1][0].id;
  p.plotUnits.push({ id: ++r.serial, unitId: id, col: 0, row: 0 });
  p.recruitPairMisses = 5;
  p.funds = 0;
  toggle('B', true);
  p.funds = c.economy.drawUnitCost;
  r.step();
  assert.deepEqual(p.plotUnits.map((u) => [u.unitId, u.col]), [[id, 0], [id, 1]]);
  assert.equal(p.recruitPairMisses, 0);
  assert.equal(p.funds, 0);
  assert.ok(packets.some((m) => m.type === M.S2C_SELF_ECON_STATE && m.self?.plotUnits.length === 2));
  const select = (tier) => r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', tier });
  for (const tier of [0, 1, 7, 3.5, '4']) assert.throws(() => select(tier));
  select(5);
  assert.deepEqual([p.autoMerge, p.autoMergeTier, p.plotUnits.length], [0, 5, 2]);
  r.sync(0);
  assert.equal(packets.at(-1).self.autoMergeTier, 5);
  const switchMerge = (enabled) => r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', enabled });
  assert.throws(() => switchMerge('true'));
  assert.throws(() => r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', enabled: true, tier: 4 }));
  switchMerge(true);
  assert.equal(p.autoMerge, 5);
  assert.equal(p.plotUnits.length, 1);
  select(2);
  r.sync(0);
  const replay = packets.at(-1);
  assert.equal(replay.self.autoBuy, true);
  assert.equal(replay.self.autoMerge, 2);
  assert.equal(replay.players[0].autoMerge, 2);
  assert.equal(r.roster('RED').players[0].autoMerge, undefined);
  r.step();
  assert.equal(p.plotUnits.length, 1);
  assert.equal(r.defs[p.plotUnits[0].unitId].tier, 2);
  switchMerge(false);
  assert.equal(p.autoMergeTier, 2);
  toggle('B', false);
  p.funds = 999;
  r.step();
  assert.equal(p.plotUnits.length, 1);
});
test('自动购买立即填满空位，连续抽取与逐次手动招募的保底、资金和顺序一致', () => {
  const r = game(), ref = game();
  const p = r.players[0], manual = ref.players[0], cost = c.economy.drawUnitCost;
  for (const seat of [p, manual]) {
    seat.funds = 13 * cost + 7;
    seat.engineeringBay = bay;
    seat.levels.B = 1;
  }
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'B', value: true });
  for (let i = 0; i < 13; i++) ref.act(manual, { type: M.C2S_DRAW_UNIT, col: i % 10, row: Math.floor(i / 10) });
  assert.deepEqual(p.plotUnits, manual.plotUnits);
  assert.deepEqual([p.funds, p.recruitPairMisses], [7, manual.recruitPairMisses]);
  p.funds += 70 * cost;
  assert.ok(r.automate(p));
  assert.equal(p.plotUnits.length, 80);
  assert.equal(new Set(p.plotUnits.map((u) => u.col + 10 * u.row)).size, 80);
  assert.equal(p.funds, 3 * cost + 7);
  assert.equal(r.automate(p), false);
});

test('自动合成在一次指令内处理全部对子，遵守阶位上限并立即补购腾出的格子', () => {
  const r = game(), p = r.players[0];
  p.engineeringBay = bay;
  p.levels.M = p.levels.B = 1;
  p.plotUnits = Array.from({ length: 80 }, (_, i) => ({
    unitId: r.pool[1][0].id, id: ++r.serial, col: i % 10, row: Math.floor(i / 10), locked: i >= 8,
  }));
  p.funds = c.economy.drawUnitCost;
  p.autoBuy = true;
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', value: 2 });
  assert.equal(p.plotUnits.filter((v) => r.defs[v.unitId].tier === 2).length, 4);
  assert.equal(p.plotUnits.filter((v) => v.locked).length, 72);
  assert.equal(p.funds, 0);
  assert.equal(p.plotUnits.length, 77);
  assert.equal(r.automate(p), false);
});

test('automation skips locks, tier caps and manual offers, preserving the marked third copy', () => {
  const r = game(), p = r.players[0];
  Object.assign(p, { engineeringBay: bay, autoMerge: 2, funds: 0 });
  p.levels.M = p.levels.B = 1;
  const card = (tier, locked = false, i = 0) => ({
    unitId: r.pool[tier][i].id, id: ++r.serial, ownerId: p.id, col: r.serial % 10, row: 0, locked,
  });
  const marked = card(1), locked = card(1, true);
  p.randomSpawnTargetPlotUnitId = marked.id;
  p.plotUnits = [marked, locked, card(1), card(1), card(2), card(2)];
  r.act(p, { type: M.C2S_REQUEST_MERGE, a: p.plotUnits[2].id, b: p.plotUnits[3].id });
  const offer = p.offer;
  assert.equal(r.automate(p), false);
  const choices = offer.options.map((o) => o.unitId);
  p.autoBuy = true;
  p.funds = c.economy.drawUnitCost;
  assert.equal(r.automate(p), true);
  assert.equal(p.funds, 0);
  assert.equal(p.offer, offer);
  assert.deepEqual(p.offer.options.map((o) => o.unitId), choices);
  p.plotUnits.at(-1).locked = true;
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  assert.ok(r.automate(p));
  assert.equal(p.randomSpawnTargetPlotUnitId, marked.id);
  assert.ok(p.plotUnits.includes(marked) && p.plotUnits.includes(locked));
  assert.equal(r.automate(p), false);
  p.autoMerge = 6;
  p.plotUnits = [card(4), card(4), ...[0, 1, 2, 3].map((i) => card(5, true, i))];
  assert.equal(r.automate(p), false);
  for (const v of p.plotUnits) v.locked = false;
  assert.ok(r.automate(p));
  assert.ok(p.plotUnits.some((u) => r.defs[u.unitId].tier === 6));
  p.plotUnits = [card(5), card(5), card(6)];
  assert.equal(r.automate(p), false);
  p.autoBuy = true;
  p.autoMerge = 0;
  p.funds = 999;
  p.plotUnits = Array.from({ length: 80 }, (_, i) => ({ ...card(1), col: i % 10, row: Math.floor(i / 10) }));
  assert.equal(r.automate(p), false);
  assert.equal(p.funds, 999);
});
test('engineering research has a deadline and prerequisite', () => {
  const r = game(),
    p = r.players[0];
  p.funds = 9999;
  const upgrade = (key) => r.act(p, { type: M.C2S_START_UPGRADE, key });
  assert.equal(p.engineeringBay, null);
  assert.throws(() => upgrade('C'));
  r.act(p, bay);
  assert.equal(p.funds, 9949);
  assert.throws(() => r.act(p, { ...bay, row: 2 }));
  assert.deepEqual(Object.keys(upgrades(c)), ['C', 'D', 'U', 'R', 'B', 'M']);
  for (const k of ['A', 'S', 'F', 'X']) assert.throws(() => upgrade(k), /指令不可用/);
  assert.throws(() => upgrade('D'), /先解锁额外刷兵/);
  assert.throws(() => r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN }), /先解锁额外刷兵/);
  const before = p.funds;
  upgrade('C');
  assert.equal(p.funds, before - 300);
  assert.equal(p.queue.C - r.tick, 600);
  step(r, 599);
  assert.equal(p.randomSpawnUnlocked, false);
  step(r, 1);
  assert.equal(p.randomSpawnUnlocked, true);
  p.funds = 119;
  assert.throws(() => upgrade('D'), /资金不足/);
  p.funds = 120;
  upgrade('D');
  assert.equal(p.funds, 0);
  step(r, 350);
  assert.equal(p.randomSpawnCapLevel, 1);
  assert.deepEqual(p.levels, { C: 1, D: 1, U: 0, R: 0, B: 0, M: 0 });
});
function onlineGame(n) {
  const r = game();
  for (let slot = 0; slot < n; slot++) r.seats[slot] = { ws: { readyState: 1, send() {} } };
  for (let slot = n; slot < r.players.length; slot++) r.bots.add(slot);
  r.start(0);
  return r;
}
test('解除协议付费一次，600 步后可按阶出售，重连保留权限和队列', () => {
  const host = game(), logs = [];
  host.seats[0] = { ws: { readyState: 1, send: (value) => logs.push(JSON.parse(value)) } };
  host.bots.add(3);
  host.start(0);
  const p = host.players[0], unlock = () => host.act(p, { type: M.C2S_START_UPGRADE, key: 'R' });
  const sell = (plotUnitId) => host.act(p, { type: M.C2S_SELL_PLOT_UNIT, plotUnitId, refund: 99999 });
  for (let i = 1; i <= 6; i++)
    p.plotUnits.push({ id: i, ownerId: p.id, unitId: host.pool[i][0].id, col: i, row: 0 });
  p.randomSpawnTargetPlotUnitId = 1;
  host.act(p, bay);
  assert.throws(unlock, /资金不足/);
  p.funds = 300;
  unlock();
  assert.equal(p.funds, 0);
  assert.throws(unlock);
  step(host, 599);
  host.sync(0);
  assert.equal(logs.at(-1).self.queue.R, 600);
  assert.throws(() => sell(1), /解除协议/);
  step(host, 1);
  assert.throws(unlock);
  host.players[3].plotUnits.push({ id: 7, ownerId: 4, unitId: host.pool[1][0].id });
  assert.throws(() => sell(7));
  assert.throws(() => sell('1'));
  for (const [i, refund] of [100, 200, 400, 800, 1600, 3200].entries()) {
    const funds = p.funds;
    sell(i + 1);
    assert.throws(() => sell(i + 1));
    assert.equal(p.funds - funds, refund);
    assert.equal(p.plotUnits.length, 5 - i);
  }
  host.sync(0);
  const { self } = logs.at(-1);
  assert.equal(self.randomSpawnTargetPlotUnitId, null);
  assert.equal(self.levels.R, 1);
  assert.equal(self.funds, p.funds);
  assert.deepEqual(self.plotUnits, []);
});
test('1vN 按开局非空席位补偿，允许连续使用，阵容变化不重新发放', () => {
  for (const slots of [[2, 5], [2, 3, 5], [0, 1, 2, 4], [0, 2, 4, 5], [0, 1, 3, 4, 5]]) {
    const host = game();
    for (const slot of slots) host.bots.add(slot);
    host.start(0);
    host.tick = 1200;
    for (const p of host.players.filter(Boolean)) {
      const count = slots.filter((i) => host.players[i].side === p.side).length;
      const limit = count === 1 ? slots.length - 1 : 1;
      assert.deepEqual(p.nukes.sources, Array(limit).fill(p.id));
      host.act(p, academy);
      const fire = () => host.act(p, { type: M.C2S_LAUNCH_NUKE, x: 1, y: 0 });
      for (let i = 0; i < limit; i++) assert.equal(fire().type, M.S2C_NUKE_SCHEDULED);
      assert.throws(fire);
      assert.deepEqual(p.nukes.spent, Array(limit).fill(p.id));
    }
  }
});
test('speed requires 1/1, 2/2, 3/3, 3/4, 4/5, 5/6 online humans and debounces changes for 300 ms', () => {
  for (const [n, need] of [[1, 1], [2, 2], [3, 3], [4, 3], [5, 4], [6, 5]]) {
    const r = onlineGame(n);
    assert.deepEqual(r.speedVote, { agreed: [], voters: n, need, on: false, speed: 1 });
    r.setSpeedVote(0, 'true', 0);
    r.setSpeedVote(n, true, 0);
    assert.deepEqual(r.speedVote.agreed, []);
    for (let i = 0; i < need; i++) {
      assert.equal(r.speed, 1);
      r.setSpeedVote(i, true, 0);
    }
    assert.equal(r.speed, 1.5);
    r.setSpeedVote(0, true, 250);
    r.setSpeedVote(0, false, 299);
    assert.equal(r.speedVote.agreed.length, need);
    r.setSpeedVote(0, false, 300);
    assert.equal(r.speed, 1);
    assert.equal(r.speedVote.on, false);
  }
});
test('losing a yes vote drops 3/4 below the three-player threshold, and offline seats cannot vote', () => {
  const r = onlineGame(4);
  for (const slot of [0, 1, 2]) r.setSpeedVote(slot, true, 0);
  assert.equal(r.speed, 1.5);
  r.seats[0].ws = null;
  r.refreshSpeed(1000);
  assert.deepEqual(r.speedVote, { agreed: [1, 2], voters: 3, need: 3, on: false, speed: 1 });
  r.setSpeedVote(0, false, 1001);
  assert.equal(r.seats[0].speedAgree, true);
  r.vacate(3, 1100);
  assert.equal(r.speed, 1.5);
  assert.equal(r.tick, 16);
});
test('room clock preserves fractional ticks across rate changes, pauses offline and replays identically', () => {
  const r = onlineGame(1);
  r.advanceClock(1000);
  assert.equal(r.tick, 10);
  r.setSpeedVote(0, true, 1050);
  for (const now of [1063, 1110, 1381, 1954, 2050]) r.advanceClock(now);
  assert.equal(r.tick, 25);
  r.setSpeedVote(0, false, 2050);
  r.advanceClock(2100);
  assert.equal(r.tick, 26);
  r.setSpeedVote(0, true, 3100);
  r.advanceClock(33100);
  assert.equal(r.tick, 486);
  const direct = onlineGame(1);
  while (direct.tick < r.tick) direct.step();
  assert.deepEqual(r.history, direct.history);
  const replay = (host) => {
    const world = new RbWorld(host.c, host.pool);
    for (const event of JSON.parse(JSON.stringify(host.history))) world.enqueue(event);
    while (world.tick < host.tick) world.stepTick();
    return world.computeHash();
  };
  assert.equal(replay(r), replay(direct));
  r.vacate(0, 33100);
  assert.equal(r.speed, 1);
  assert.equal(r.speedVote.voters, 0);
  r.advanceClock(60000);
  assert.equal(r.tick, 486);
});
function gatewayClients(t) {
  const server = new EventEmitter();
  const attach = createRbGateway(server);
  t.after(() => server.emit('close'));
  function join(token, avatarId, options = {}) {
    const ws = new EventEmitter();
    const messages = [];
    ws.readyState = 1;
    ws.send = (data) => messages.push(JSON.parse(data));
    ws.close = ws.terminate = () => {
      ws.readyState = 3;
      ws.emit('close');
    };
    ws.command = (type, fields = {}) => ws.emit('message', JSON.stringify({ type, ...fields }));
    ws.last = (type) => messages.findLast((m) => m.type === type);
    attach(ws);
    if (!options.lobby) ws.command(M.C2S_JOIN_ROOM, { room: 'TEST', token, avatarId, ...options });
    return ws;
  }
  return join;
}
test('标准原型四席入房、候补同步和重新连接仅向队友公开阵型', async (t) => {
  const join = gatewayClients(t);
  const host = join(undefined, undefined, { intent: 'create' });
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 2, variant: STANDARD });
  const guests = [join(),join(),join()];
  const state = (ws) => ws.last(M.S2C_ROOM_STATE);
  const token = state(host).token;
  const ally = guests.find(ws => state(ws).slot === 1);
  const enemies = guests.filter(ws => state(ws).slot >= 3);
  assert.equal(enemies.length, 2);
  for (const ws of guests) ws.command(M.C2S_TOGGLE_READY);
  host.command(M.C2S_START_MATCH);
  const log = ws => ws.last(M.S2C_RECONNECT_REPLAY_LOG);
  for (const ws of [host,...guests]) {
    const b = ws.last(M.S2C_BRIEFING);
    assert.equal(b.stage, 'preview');
    ws.command(M.C2S_SKIP_PREVIEW, { matchId:b.matchId });
  }
  for (const ws of [host,...guests]) {
    assert.equal(log(ws), undefined);
    const b = ws.last(M.S2C_BRIEFING);
    assert.equal(b.stage, 'pick');
    assert.equal(b.rows.flat().length, 31);
    ws.command(M.C2S_PICK_COMMANDER, { matchId:b.matchId, id:['faust','frost',null,'w','closure'][b.slot] });
  }
  assert.equal(host.last(M.S2C_BRIEFING).stage, 'load');
  for (let i = 0; i < 80 && !log(host); ++i) await new Promise(resolve => setTimeout(resolve, 50));
  for (const ws of [host,...guests]) {
    const m = log(ws);
    assert.equal(m.variant, STANDARD);
    assert.deepEqual(m.activeBlue, [0,1]);
    assert.deepEqual(m.activeRed, [3,4]);
    for (const p of m.players.filter(Boolean)) {
      if (p.side === m.self.side) assert.equal(p.plotUnits.length,2);
      else assert.ok(!('plotUnits' in p) && !('benches' in p));
    }
  }
  const plotUnitId = log(host).self.plotUnits[1].id;
  host.command(M.C2S_MOVE_PLOT_UNIT, { plotUnitId, col:-1, row:4 });
  assert.equal(ally.last(M.S2C_TEAMMATE_PLOT_SYNC).plotUnits[1].col, -1);
  for (const ws of enemies) assert.equal(ws.last(M.S2C_TEAMMATE_PLOT_SYNC), undefined);
  host.close();
  const recovered = log(join(token));
  assert.equal(recovered.matchId,log(host).matchId);
  assert.equal(recovered.self.plotUnits[1].col,-1);
  assert.equal(recovered.players[3].plotUnits, undefined);
});
test('休闲房默认 3V3，不自动填 AI，只有房主能切换，缩编检查双方真人后才清除 AI', (t) => {
  const join = gatewayClients(t);
  const host = join(undefined, undefined, { intent: 'create' });
  const state = () => host.last(M.S2C_ROOM_STATE);
  assert.equal(state().teamLimit, 3);
  assert.deepEqual(state().players.flatMap((p) => p ? [p.slot] : []), [0]);
  const guest = join();
  guest.command(M.C2S_SET_ROOM_MODE, { teamLimit: 1 });
  assert.equal(state().teamLimit, 3);
  host.command(M.C2S_SET_BOT, { slot: 2, enabled: true });
  for (const slot of [1, 4, 5]) {
    guest.command(M.C2S_SELECT_SIDE, { slot });
    host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 1 });
    assert.match(host.last(M.S2C_ERROR).message, /换位/);
    assert.equal(state().teamLimit, 3);
    assert.equal(state().players[slot].isBot, false);
    assert.equal(state().players[2].isBot, true);
  }
  guest.command(M.C2S_SELECT_SIDE, { slot: 3 });
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 2 });
  assert.equal(state().players[2], null);
  for (const slot of [1, 4]) host.command(M.C2S_SET_BOT, { slot, enabled: true });
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 1 });
  assert.equal(state().teamLimit, 1);
  assert.deepEqual(state().activeBlue, [0]);
  assert.deepEqual(state().activeRed, [3]);
  guest.command(M.C2S_SELECT_SIDE, { slot: 1 });
  assert.equal(guest.last(M.S2C_ROOM_STATE).slot, 3);
  guest.command(M.C2S_TOGGLE_READY);
  host.command(M.C2S_START_MATCH);
  assert.equal(guest.last(M.S2C_RECONNECT_REPLAY_LOG).c.rules.teamSize, 1);
});

test('1V1 创建、人数切换、开局与重连沿用真实队伍人数和固定地图席位', (t) => {
  const join = gatewayClients(t);
  const host = join(undefined, undefined, { intent: 'create', teamLimit: 1 });
  const state = () => host.last(M.S2C_ROOM_STATE);
  assert.equal(state().teamLimit, 1);
  for (const teamLimit of [3, 2, 1]) {
    host.command(M.C2S_SET_ROOM_MODE, { teamLimit });
    assert.equal(state().teamLimit, teamLimit);
  }
  for (const slot of [1, 2, 3, 4, 5]) host.command(M.C2S_SET_BOT, { slot, enabled: true });
  assert.deepEqual(state().activeBlue, [0]);
  assert.deepEqual(state().activeRed, [3]);
  assert.ok(join().last(M.S2C_ERROR));
  host.command(M.C2S_START_MATCH);
  for (const client of [host, join(state().token)]) {
    const log = client.last(M.S2C_RECONNECT_REPLAY_LOG);
    assert.equal(log.teamSize, 1);
    assert.equal(log.c.rules.teamSize, 1);
    assert.equal(log.c.rules.mode, '1v1');
    assert.deepEqual(log.activeBlue, [0]);
    assert.deepEqual(log.activeRed, [3]);
    assert.equal(log.players[3].side, 'RED');
  }
});

test('小队开局不改变公共配置，返房后仍能扩回六席', () => {
  const r = new WaveSyncHost(c, units, 42);
  r.teamLimit = 2;
  for (const slot of [0, 1, 3, 4]) r.setBot(slot, true);
  r.start();
  assert.equal(r.c.rules.teamSize, 2);
  assert.equal(c.rules.teamSize, 3);
  r.winner = 'BLUE';
  r.returnRoom();
  assert.equal(r.teamLimit, 2);
  assert.equal(r.players.length, 6);
  r.teamLimit = 3;
  r.setBot(5, true);
  r.start();
  assert.deepEqual(r.activeRed, [3, 4, 5]);
});

test('等待室同步档案、换席、就绪、AI 立绘、缩编保护与聊天', (t) => {
  const join = gatewayClients(t);
  const host = join(), guest = join();
  const state = () => host.last(M.S2C_ROOM_STATE);
  const profile = { name: 'Rook', cups: 4, avatarId: 'char_010_chen', illustration: 'char_010_chen_2', live: false };
  guest.command(M.C2S_UPDATE_PROFILE, profile);
  for (const [k, v] of Object.entries(profile)) assert.equal(state().players[1][k], v);
  guest.command(M.C2S_TOGGLE_READY);
  assert.equal(state().players[1].ready, true);
  guest.command(M.C2S_SELECT_SIDE, { slot: 0 });
  assert.equal(state().players[0].name, '博士');
  guest.command(M.C2S_SELECT_SIDE, { slot: 5 });
  assert.equal(state().players[1], null);
  assert.equal(state().players[5].ready, false);
  assert.equal(state().players[5].cups, 4);
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 2 });
  assert.match(host.last(M.S2C_ERROR).message, /第三席/);
  assert.equal(state().teamLimit, 3);
  guest.command(M.C2S_ROOM_CHAT, { text: '  ok  ' });
  const row = { side: 'RED', name: 'Rook', text: 'ok' };
  assert.deepEqual(host.last(M.S2C_ROOM_CHAT).row, row);
  guest.command(M.C2S_SELECT_SIDE, { slot: 3 });
  assert.deepEqual(state().chat, [row]);
  guest.command(M.C2S_SET_BOT, { slot: 2, enabled: true });
  assert.equal(state().players[2], null);
  host.command(M.C2S_SET_BOT, { slot: 2, enabled: true });
  host.command(M.C2S_UPDATE_PROFILE, { slot: 2, ...profile });
  assert.equal(guest.last(M.S2C_ROOM_STATE).players[2].illustration, profile.illustration);
  assert.equal(state().players[2].cups, 0);
  guest.command(M.C2S_UPDATE_PROFILE, { slot: 2, illustration: 'char_003_kalts_1' });
  assert.equal(state().players[2].illustration, profile.illustration);
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 2 });
  assert.equal(state().teamLimit, 2);
  assert.equal(state().players[2], null);
  guest.command(M.C2S_SELECT_SIDE, { slot: 2 });
  assert.equal(guest.last(M.S2C_ROOM_STATE).slot, 3);
  host.command(M.C2S_SET_ROOM_MODE, { teamLimit: 3 });
  assert.equal(state().teamLimit, 3);
  assert.equal(state().players[2], null);
  guest.command(M.C2S_PING, { stamp: 42 });
  assert.equal(guest.last(M.S2C_PONG).stamp, 42);
});

test('队友设施即时同步，重连和名单仅向同队公开，跨席出售、移动和锁定均拒绝', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const join = gatewayClients(t);
  const owner = join(), ally = join(), enemy = join();
  const token = ally.last(M.S2C_ROOM_STATE).token;
  enemy.command(M.C2S_SELECT_SIDE, { slot: 3 });
  ally.command(M.C2S_TOGGLE_READY);
  enemy.command(M.C2S_TOGGLE_READY);
  owner.command(M.C2S_START_MATCH);
  const delta = () => ally.last(M.S2C_TEAMMATE_PLOT_SYNC);
  const privateFields = ['plotUnits', 'pylons', 'engineeringBay', 'converter', 'ghostAcademy', 'levels', 'queue', 'cooldowns', 'nukes'];
  const isolated = (p) => {
    for (const key of privateFields) assert.ok(!(key in p), key);
  };
  isolated(enemy.last(M.S2C_RECONNECT_REPLAY_LOG).players[0]);
  const initial = ally.last(M.S2C_RECONNECT_REPLAY_LOG).players[0];
  assert.equal(initial.engineeringBay, null);
  assert.equal(initial.ghostAcademy, null);
  owner.command(M.C2S_ORDER_FACILITY, { key: 'engineeringBay' });
  assert.equal(owner.last(M.S2C_SYNC_STATE).self.order, 'engineeringBay');
  now = 90000;
  owner.command(M.C2S_SPEED_VOTE, { agree: true });
  assert.deepEqual(delta().engineeringBay, { col: -2, row: 0 });
  owner.command(M.C2S_ORDER_FACILITY, { key: 'converter' });
  assert.deepEqual(delta().converter, { col: -2, row: 2 });
  owner.command(M.C2S_ORDER_FACILITY, { key: 'ghostAcademy' });
  assert.deepEqual(delta().ghostAcademy, { col: -2, row: 4 });
  assert.equal(enemy.last(M.S2C_TEAMMATE_PLOT_SYNC).slot, 3);
  owner.command(M.C2S_START_UPGRADE, { key: 'U' });
  assert.ok(owner.last(M.S2C_ERROR));
  assert.deepEqual(delta().queue, {});
  assert.deepEqual(delta().nukes, { sources: [1], spent: [] });
  for (const key of ['registered', 'funds', 'offer', 'pendingMergeByTier', 'recruitPairMisses']) assert.ok(!(key in delta()));
  now = 241000;
  owner.command(M.C2S_SPEED_VOTE, { agree: false });
  assert.equal(delta().levels.U, 1);
  assert.deepEqual(delta().queue, {});
  owner.command(M.C2S_LAUNCH_NUKE, { x: 0, y: 0 });
  assert.deepEqual(delta().nukes, { sources: [], spent: [1] });
  owner.command(M.C2S_DRAW_UNIT, { col: 1, row: 0 });
  const copies = delta().plotUnits;
  assert.equal(copies.length, 3);
  const [copy] = copies;
  ally.command(M.C2S_ORDER_FACILITY, { key: 'engineeringBay' });
  now += 61000;
  ally.command(M.C2S_SPEED_VOTE, { agree: true });
  assert.equal(ally.last(M.S2C_SELF_ECON_STATE).patch.levels.R, 1);
  for (const type of [M.C2S_SELL_PLOT_UNIT, M.C2S_TOGGLE_LOCK_PLOT_UNIT, M.C2S_MOVE_PLOT_UNIT]) {
    const prior = ally.last(M.S2C_ERROR);
    ally.command(type, { plotUnitId: copy.id, slot: 0, col: 5, row: 4 });
    assert.notEqual(ally.last(M.S2C_ERROR), prior);
  }
  ally.close();
  const back = join(token);
  assert.equal(back.last(M.S2C_ROSTER), undefined);
  for (const type of [M.S2C_RECONNECT_REPLAY_LOG]) {
    const p = back.last(type).players[0];
    for (const key of privateFields) assert.ok(key in p, key);
    assert.deepEqual(p.plotUnits, copies);
    assert.equal(p.levels.U, 1);
    assert.deepEqual(p.nukes, { sources: [], spent: [1] });
    isolated(back.last(type).players[3]);
    isolated(enemy.last(type).players[0]);
  }
  assert.equal(enemy.last(M.S2C_TEAMMATE_PLOT_SYNC).slot, 3);
});

test('离线只转交剩余次数，保留原始来源，重连和全队暂离不复制次数', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const join = gatewayClients(t);
  const a = join(), b = join(), enemy = join();
  const tokenA = a.last(M.S2C_ROOM_STATE).token, tokenB = b.last(M.S2C_ROOM_STATE).token;
  enemy.command(M.C2S_SELECT_SIDE, { slot: 5 });
  b.command(M.C2S_TOGGLE_READY);
  enemy.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_START_MATCH);
  assert.deepEqual(enemy.last(M.S2C_RECONNECT_REPLAY_LOG).self.nukes.sources, [6, 6]);
  b.close();
  now = 119999;
  a.command(M.C2S_SPEED_VOTE, { agree: true });
  assert.equal(a.last(M.S2C_NUKE_INHERITED), undefined);
  const fresh = join(tokenB);
  assert.deepEqual(fresh.last(M.S2C_RECONNECT_REPLAY_LOG).self.nukes.sources, [2]);
  now += 121000;
  a.command(M.C2S_SPEED_VOTE, { agree: false });
  assert.equal(a.last(M.S2C_NUKE_INHERITED), undefined);
  fresh.close();
  now += 120000;
  a.command(M.C2S_SPEED_VOTE, { agree: true });
  const inherited = a.last(M.S2C_NUKE_INHERITED);
  assert.equal(inherited.fromId, 2);
  assert.deepEqual(inherited.nukes.sources, [1, 2]);
  assert.equal(enemy.last(M.S2C_NUKE_INHERITED), undefined);
  const returned = join(tokenB);
  assert.deepEqual(returned.last(M.S2C_RECONNECT_REPLAY_LOG).self.nukes.sources, []);
  now += 121000;
  a.command(M.C2S_SPEED_VOTE, { agree: true });
  a.command(M.C2S_ORDER_FACILITY, { key: 'ghostAcademy' });
  a.command(M.C2S_LAUNCH_NUKE, { x: 0, y: 0 });
  assert.deepEqual(a.last(M.S2C_SELF_ECON_STATE).self.nukes, { sources: [2], spent: [1] });
  a.close();
  now += 120000;
  returned.command(M.C2S_SPEED_VOTE, { agree: true });
  assert.deepEqual(returned.last(M.S2C_NUKE_INHERITED).nukes.sources, [2]);
  returned.close();
  now += 120000;
  const back = join(tokenA);
  assert.deepEqual(back.last(M.S2C_RECONNECT_REPLAY_LOG).self.nukes, { sources: [2], spent: [1] });
  back.command(M.C2S_LAUNCH_NUKE, { x: 0, y: 0 });
  assert.deepEqual(back.last(M.S2C_SELF_ECON_STATE).self.nukes, { sources: [], spent: [1, 2] });
  assert.deepEqual(join(tokenB).last(M.S2C_RECONNECT_REPLAY_LOG).self.nukes.sources, []);
});
test('单人加 AI：六座模拟宝藏即时结算，返回房间后可重新领奖', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const a = gatewayClients(t)();
  a.command(M.C2S_SET_BOT, { slot: 3, enabled: true });
  for (let round = 0; round < 2; round++) {
    a.command(M.C2S_START_MATCH);
    const log = a.last(M.S2C_RECONNECT_REPLAY_LOG);
    assert.equal(log.self.funds, 0);
    assert.equal(log.tick, 0);
    assert.deepEqual(log.history, []);
    const world = new RbWorld(log.c, log.pool, log.self.id);
    now += 16000;
    a.command(M.C2S_SPEED_VOTE, { agree: true });
    world.enqueue(a.last(M.S2C_WAVE_SPAWN_PACKET));
    while (world.tick < 160) world.stepTick();
    for (const box of world.all.filter((u) => u.kind === 'treasure')) {
      assert.equal(box.hp, 3000);
      damage({ ownerId: 1, side: 'BLUE', atk: 3000, traits: [] }, box, c, 1, 'TRUE');
    }
    world.stepTick();
    assert.equal(world.events.length, 6);
    const before = a.last(M.S2C_SELF_ECON_STATE);
    a.command(M.C2S_BATTLE_MILESTONE, world.events[0]);
    assert.equal(a.last(M.S2C_SELF_ECON_STATE), before);
    now += 400;
    a.command(M.C2S_SPEED_VOTE, { agree: false });
    for (const [i, event] of world.events.entries()) {
      a.command(M.C2S_BATTLE_MILESTONE, event);
      assert.equal(a.last(M.S2C_SELF_ECON_STATE).patch.funds, before.patch.funds + (i + 1) * 10);
      assert.deepEqual(a.last(M.S2C_MILESTONE_CONFIRMED), { type: M.S2C_MILESTONE_CONFIRMED, ...event, bounty: 10 });
    }
    a.command(M.C2S_BATTLE_MILESTONE, { event: 'BOSS_DESTROYED', side: 'RED', tick: 165 });
    const prior = a.last(M.S2C_ROOM_STATE);
    a.command(M.C2S_RETURN_ROOM);
    assert.notEqual(a.last(M.S2C_ROOM_STATE), prior);
    assert.equal(a.last(M.S2C_ROOM_STATE).players[3].isBot, true);
  }
});
test('模拟宝藏：第二名真人断线时重算待确认票，重连后恢复两票共识', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const join = gatewayClients(t);
  const a = join(), b = join();
  const token = b.last(M.S2C_ROOM_STATE).token;
  a.command(M.C2S_SET_BOT, { slot: 3, enabled: true });
  b.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_START_MATCH);
  now = 16000;
  a.command(M.C2S_SPEED_VOTE, { agree: true });
  const event = { event: 'TREASURE_DESTROYED', side: 'BLUE', tick: 160, treasureId: 5 };
  a.command(M.C2S_BATTLE_MILESTONE, event);
  assert.equal(a.last(M.S2C_SELF_ECON_STATE).patch.funds, 90);
  b.close();
  assert.equal(a.last(M.S2C_SELF_ECON_STATE).patch.funds, 100);
  const restored = join(token);
  assert.equal(restored.last(M.S2C_RECONNECT_REPLAY_LOG).self.funds, 100);
  restored.command(M.C2S_BATTLE_MILESTONE, event);
  const next = { ...event, treasureId: 6 };
  a.command(M.C2S_BATTLE_MILESTONE, next);
  assert.equal(a.last(M.S2C_SELF_ECON_STATE).patch.funds, 100);
  restored.command(M.C2S_BATTLE_MILESTONE, next);
  assert.equal(a.last(M.S2C_SELF_ECON_STATE).patch.funds, 110);
});
test('返回房间：普通玩家和房主逐人返房，保留席位并重新开局', (t) => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const join = gatewayClients(t);
  const a = join(), b = join(undefined, 'char_010_chen_2');
  b.command(M.C2S_SELECT_SIDE, { slot: 4 });
  b.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_SET_BOT, { slot: 5, enabled: true });
  const original = b.last(M.S2C_ROOM_STATE);
  for (const caller of [b, a]) {
    a.command(M.C2S_START_MATCH);
    const snapshot = b.last(M.S2C_RECONNECT_REPLAY_LOG);
    assert.ok(!snapshot.winner && !snapshot.history.length && snapshot.tick === 0);
    assert.equal(snapshot.speed, 1);
    assert.equal(snapshot.self.funds, 0);
    assert.equal(snapshot.self.plotUnits.length, 2);
    b.command(M.C2S_RETURN_ROOM);
    b.command(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId: snapshot.self.plotUnits[0].id });
    assert.equal(b.last(M.S2C_SELF_ECON_STATE).self.plotUnits[0].locked, true);
    now += 16000;
    b.command(M.C2S_SPEED_VOTE, { agree: true });
    const end = { event: 'BOSS_DESTROYED', side: 'RED', tick: 150 };
    for (const ws of [a, b]) ws.command(M.C2S_BATTLE_MILESTONE, end);
    assert.equal(a.last(M.S2C_MATCH_END).winner, 'BLUE');
    const prior = b.last(M.S2C_ROOM_STATE);
    const other = caller === b ? a : b;
    const review = other.last(M.S2C_ROOM_STATE);
    assert.deepEqual(other.last(M.S2C_MATCH_END).returns, { returned: 0, total: 2 });
    caller.command(M.C2S_RETURN_ROOM);
    assert.equal(other.last(M.S2C_ROOM_STATE), review);
    assert.deepEqual(other.last(M.S2C_RETURN_STATUS).returns, { returned: 1, total: 2 });
    assert.equal(caller.last(M.S2C_ROOM_STATE).returns.returned, 1);
    other.command(M.C2S_RETURN_ROOM);
    assert.notEqual(b.last(M.S2C_ROOM_STATE), prior);
    const returned = b.last(M.S2C_ROOM_STATE);
    assert.ok(returned.remaining > 899000 && returned.remaining <= 900000);
    const expected = structuredClone(original);
    expected.remaining = returned.remaining;
    expected.players[0].cups = caller === b ? 1 : 2;
    assert.deepEqual(returned, expected);
    assert.equal(a.last(M.S2C_ROOM_STATE).players[5].isBot, true);
    assert.ok(!a.last(M.S2C_ERROR) && !b.last(M.S2C_ERROR));
  }
});
test('plot locks survive movement, economy updates and gateway reconnects', (t) => {
  const join = gatewayClients(t);
  const a = join(), b = join();
  const token = a.last(M.S2C_ROOM_STATE).token;
  b.command(M.C2S_SELECT_SIDE, { slot: 3 });
  b.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_START_MATCH);
  const unit = () => (a.last(M.S2C_SELF_ECON_STATE) || a.last(M.S2C_RECONNECT_REPLAY_LOG)).self.plotUnits[0];
  assert.equal(unit().locked, false);
  const plotUnitId = unit().id;
  b.command(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId });
  assert.ok(b.last(M.S2C_ERROR));
  a.command(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId });
  assert.equal(unit().locked, true);
  a.command(M.C2S_MOVE_PLOT_UNIT, { plotUnitId, col: 4, row: 2 });
  assert.deepEqual([unit().col, unit().row, unit().locked], [4, 2, true]);
  a.close();
  const log = join(token).last(M.S2C_RECONNECT_REPLAY_LOG);
  assert.deepEqual(log.self.plotUnits[0], unit());
  assert.deepEqual(log.players[0].plotUnits[0], unit());
  assert.equal(b.last(M.S2C_ROSTER).players[0].plotUnits, undefined);
});
test('gateway recounts disconnects, restores standing votes on reconnect and drops vacated seats', (t) => {
  const join = gatewayClients(t);
  const a = join(), b = join(undefined, 'char_010_chen_2');
  assert.equal(a.last(M.S2C_ROOM_STATE).players[1].avatarId, 'char_010_chen_2');
  const token = b.last(M.S2C_ROOM_STATE).token;
  b.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_START_MATCH);
  assert.ok(a.last(M.S2C_ERROR));
  a.command(M.C2S_SET_BOT, { slot: 5, enabled: true });
  assert.equal(b.last(M.S2C_ROOM_STATE).players[5].isBot, true);
  a.command(M.C2S_SET_BOT, { slot: 5, enabled: false });
  b.command(M.C2S_SELECT_SIDE, { slot: 4 });
  b.command(M.C2S_TOGGLE_READY);
  a.command(M.C2S_START_MATCH);
  a.command(M.C2S_SPEED_VOTE, { agree: true });
  assert.equal(b.last(M.S2C_SPEED_STATE).speed, 1);
  b.close();
  assert.equal(a.last(M.S2C_SPEED_STATE).speed, 1.5);
  const rejoined = join(token);
  assert.equal(a.last(M.S2C_SPEED_STATE).speed, 1);
  rejoined.command(M.C2S_SPEED_VOTE, { agree: true });
  rejoined.close();
  assert.deepEqual(a.last(M.S2C_SPEED_STATE).speedVote.agreed, [0]);
  const restored = join(token);
  const log = restored.last(M.S2C_RECONNECT_REPLAY_LOG);
  assert.equal(log.players[4].avatarId, 'char_010_chen_2');
  assert.deepEqual(log.activeBlue, [0]);
  assert.deepEqual(log.activeRed, [4]);
  assert.equal(log.players[1], null);
  assert.equal(log.speed, 1.5);
  assert.deepEqual(log.speedVote, { agreed: [0, 4], voters: 2, need: 2, on: true, speed: 1.5 });
  assert.deepEqual(log.speedVote, a.last(M.S2C_SPEED_STATE).speedVote);
  restored.command(M.C2S_LEAVE_ROOM);
  assert.deepEqual(a.last(M.S2C_ROSTER).activeRed, []);
  assert.equal(a.last(M.S2C_ROSTER).players[4], null);
  assert.deepEqual(a.last(M.S2C_SPEED_STATE).speedVote, { agreed: [0], voters: 1, need: 1, on: true, speed: 1.5 });
});
test('red mirror, frozen board, alternating slots and fixed stats', () => {
  const r = game();
  r.running = true;
  for (const p of r.players) {
    r.seats[p.slot] = {};
    r.act(p, { type: M.C2S_DRAW_UNIT, col: 9, row: 3 });
  }
  while (r.tick < 135) r.step();
  const wave = r.history[0];
  assert.equal(wave.spawnTick, 150);
  assert.equal(wave.redWave.spawns[0].x, 38.5);
  assert.equal(wave.blueWave.spawns[0].x, -38.5);
  r.players[0].plotUnits[0].col = 1;
  while (r.tick < 735) r.step();
  assert.equal(wave.blueWave.spawns[0].x, -38.5);
  assert.equal(r.history[1].blueWave.ownerId, 2);
  assert.equal(r.history[2].blueWave.buffs.atkMult, 1);
});
test('nuke single use, legality, scheduled damage and boss immunity', () => {
  const r = game(),
    p = r.players[0],
    w = new RbWorld(c, r.pool);
  r.act(p, academy);
  const m = { type: M.C2S_LAUNCH_NUKE, x: 32, y: 0 };
  assert.throws(() => r.act(p, m));
  r.tick = 1200;
  w.tick = 1200;
  assert.throws(() => r.act(p, { ...m, y: 8 }));
  const packet = r.act(p, m);
  assert.throws(() => r.act(p, m));
  assert.throws(() => r.act(p, { type: M.C2S_START_UPGRADE, key: 'U' }));
  w.enqueue(packet);
  for (let i = 0; i < 35; i++) w.stepTick();
  assert.equal(w.all.find((u) => u.kind === 'boss' && u.side === 'RED').hp, 2100000);
  const statue = w.all.find((u) => u.kind === 'statue' && u.side === 'RED');
  w.detonate({ ...packet, x: 23.5 });
  assert.equal(statue.hp, statue.maxHp - 330);
  const own = w.all.find((u) => u.kind === 'statue' && u.side === 'BLUE');
  w.detonate({ ...packet, x: -23.5 });
  assert.equal(own.hp, own.maxHp);
});
test('same tick quorum counts distinct seats, once per statue', () => {
  const r = game();
  r.tick = 500;
  r.quorum = 2;
  r.history = [{ spawnTick: 150 }];
  const m = { event: 'STATUE_DESTROYED', side: 'RED', tick: 470 };
  r.report(0, m);
  r.report(0, m);
  r.report(1, { ...m, tick: 471 });
  assert.equal(r.players[0].funds, 200);
  r.report(1, m);
  r.report(2, m);
  assert.deepEqual(
    r.players.map((p) => p.funds),
    [800, 800, 800, 200, 200, 200],
  );
  r.report(0, { ...m, event: 'BOSS_DESTROYED' });
  r.report(1, { ...m, event: 'BOSS_DESTROYED' });
  assert.equal(r.winner, 'BLUE');
});
test('either army can spawn on a boss and walk across its centre', () => {
  const boss = new RbWorld(c, {}).all.find((u) => u.kind === 'boss');
  for (const side of ['BLUE', 'RED']) {
    const dx = side === 'BLUE' ? 0.25 : -0.25;
    const unit = { id: 10, side, fresh: true, x: boss.x, y: boss.y, radius: 0.4 };
    const world = { c, tick: 1, all: [boss, unit] };
    separate(world);
    assert.deepEqual([unit.x, unit.y, !!unit.waiting], [boss.x, boss.y, false]);
    Object.assign(unit, { prevX: boss.x - dx, prevY: boss.y, dx: 2 * dx, dy: 0, moving: true });
    separate(world);
    assert.deepEqual([unit.x, unit.y], [boss.x + dx, boss.y]);
  }
});
test('boss attacks exactly one target, allies pass through', () => {
  const r = game(),
    w = new RbWorld(c, r.pool);
  const d = r.pool[1].find((u) => u.role === '坦克' && u.family !== '1249');
  const boss = w.all[0];
  w.all = [boss];
  for (const side of ['RED', 'BLUE'])
    w.spawn({
      side,
      buffs: { hpMult: 2, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [0, 1, 2].map((y) => ({ x: side === 'RED' ? -28 : -35, y, unitId: d.id })),
    });
  w.stepTick();
  assert.equal(w.all.filter((u) => u.side === 'RED' && u.hp < u.maxHp).length, 1);
  for (let i = 0; i < 30; i++) w.stepTick();
  assert.ok(w.all.filter((u) => !u.kind && u.side === 'BLUE').every((u) => u.x > boss.x));
});
test('pool, trait coverage, deterministic JSON replay', () => {
  const r = game(),
    w = new RbWorld(c, r.pool);
  assert.deepEqual(
    Object.values(r.pool).map((t) => t.length),
    [14, 18, 18, 14, 9, 4],
  );
  const traits = new Set(units.flatMap((u) => u.traits));
  for (const role of ['坦克', '突击', '输出', '辅助'])
    assert.ok(r.pool[1].some((u) => u.role === role));
  for (const id of ['enemy_1021_bslime', 'enemy_1009_lurker', 'enemy_1169_duphlx', 'enemy_1045_hammer']) {
    assert.ok(units.some((u) => u.id === id && u.eligible && u.native));
  }
  assert.ok(!units.some((u) => ['9014', '9015', '1314', '1315', '1316', '2028'].includes(u.family)));
  assert.ok(units.filter((u) => u.original && u.eligible).length >= 35);
  assert.ok(
    Object.values(r.pool)
      .flat()
      .some((u) => u.trueSight && !u.traits.includes('stealth')),
  );
  assert.ok(!traits.has('unblockable'));
  r.running = true;
  for (let i = 0; i < 2400; i++) r.step();
  for (const packet of r.history) w.enqueue(packet);
  while (w.tick < 1350) w.stepTick();
  const replay = new RbWorld(c, r.pool);
  for (const packet of r.history) replay.enqueue(packet);
  while (replay.tick < w.tick) replay.stepTick();
  while (w.tick < 2400) {
    w.stepTick();
    replay.stepTick();
  }
  assert.equal(w.computeHash(), replay.computeHash());
});

function skirmish(selfId) {
  const w = new RbWorld(c, { 1: units }, selfId);
  w.all = [];
  const add = (name, x, y, side = 'BLUE', ownerId = side === 'BLUE' ? 1 : 4) => {
    const d = units.find((v) => v.name === name || v.id === name);
    w.spawn({
      side, ownerId,
      buffs: { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId: d.id, x, y }],
    });
    return w.all.at(-1);
  };
  return { w, add };
}
test('克莱门莎近战接敌启动风暴潮，舱体推进三格，脱战仍按原时钟结束', () => {
  const { w, add } = skirmish();
  const u = add('rb_op_clemnt', 0, 0);
  assert.deepEqual([u.maxHp, u.atk, u.range, u.casting.interval], [5900, 220, 1.05, 5]);
  for (let i = 0; i < 250; i++) w.stepTick();
  assert.ok(!u.cabin);
  const v = add('重装防御者', u.x + 1, u.y, 'RED');
  v.speed = u.speed = 0;
  v.hp = v.maxHp = 100000;
  w.stepTick();
  const start = u.effectAt;
  assert.equal(u.castUntil, start + 160);
  while (w.tick < start + 15) w.stepTick();
  assert.equal(u.cabin.x, u.cabin.origin + 3);
  v.x = u.x + 9;
  while (w.tick < start + 159) w.stepTick();
  assert.ok(u.cabin);
  w.stepTick();
  assert.equal(u.cabin, null);
});

test('帝国的甲胄从接敌到五发齐射动作结束严格停步，随后恢复推进', () => {
  const { w, add } = skirmish();
  const u = add('enemy_10027_vtsk', 0, 0);
  const v = add('重装防御者', 4, 0, 'RED');
  v.speed = 0;
  v.hp = v.maxHp = 100000;
  let shots = 0;
  w.onLaunch = (source, target, kind) => {
    if (source === u && kind === 'barrage') shots++;
  };
  const start = [u.x, u.y];
  for (let i = 0; i < 5 + u.engine.clips.Skill_1; i++) {
    w.stepTick();
    assert.deepEqual([u.x, u.y], start, String(i));
    assert.equal(u.moving, false);
    assert.equal(shots, i < 5 ? 0 : 5);
    if (i === 5) {
      assert.equal(u.enginePose.clip, 'Skill_1');
      u.warp = { x: 2, y: 1 };
      u.tow = { x: 2, y: 1, until: w.tick + 5 };
    }
  }
  w.stepTick();
  assert.ok(u.x > start[0]);
});

test('帝国的甲胄满半秒接敌齐射，空窗不积攒轮次，重新接敌不重置冷却', () => {
  for (const start of [4, 7]) {
    const { w, add } = skirmish();
    const u = add('enemy_10027_vtsk', 0, 0);
    const v = add('重装防御者', start, 0, 'RED');
    u.speed = v.speed = 0;
    v.hp = v.maxHp = 100000;
    const shots = [];
    w.onLaunch = (source, target, kind) => {
      if (source === u && kind === 'barrage') shots.push(target.id);
    };
    const step = (n) => {
      for (let i = 0; i < n; i++) w.stepTick();
    };
    if (start === 7) step(250);
    assert.equal(shots.length, 0);
    v.x = 4;
    step(5);
    assert.equal(shots.length, 0);
    step(1);
    assert.deepEqual(shots, Array(5).fill(v.id));
    v.x = 7;
    step(8);
    v.x = 4;
    step(10);
    assert.equal(shots.length, 5);
    assert.ok(Math.abs(u.range - 2.4) < 1e-6);
    step(137);
    assert.equal(shots.length, 5);
    step(10);
    assert.equal(shots.length, 10);
    v.x = 7;
    step(370);
    assert.equal(shots.length, 10);
    v.x = 4;
    step(6);
    assert.equal(shots.length, 15);
  }
});

test('雅气唯一对应 II 阶，所有本体及朔壳的身形均不受次数流失影响', () => {
  const [ya, ...others] = units.filter((u) => u.name === '雅气' || u.name === '雅集');
  assert.deepEqual([ya.id, ya.tier, ...others], ['enemy_1197_sfshu_2', 2]);
  assert.ok(units.every((u) => !u.animatedLoss));
  for (const name of ['雅气', '“自在”', '玉双剑', '朔壳']) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0);
    const child = name === '朔壳' && summon(w, u);
    for (let i = 0; i < 55; i++) w.stepTick();
    assert.equal(u.hp, u.maxHp, name);
    if (child) {
      const v = w.all.find((x) => x.id === child);
      assert.equal(v.hp, v.maxHp);
      assert.ok(!v.animatedLoss);
    }
  }
});
test('仅三种死亡召唤物独立流失受击次数，第五秒归零', () => {
  assert.deepEqual(units.filter((u) => u.engine?.child?.animatedLoss).map((u) => u.name).sort(),
    ['磨砻', '雅气', '堂皇'].sort());
  for (const [parent, child, count, hp] of [
    ['磨砻', '木制瑞印', 2, 2], ['雅气', '诗画卷轴', 3, 4], ['堂皇', '铁灯盘', 1, 45],
  ]) {
    const { w, add } = skirmish();
    const u = add(parent, 0, 0);
    assert.match(u.abilityText, /阵亡后生成的化物/);
    w.stepTick();
    u.hp = 0;
    w.stepTick();
    const children = w.all.filter((v) => v.animatedLoss && v.name === child);
    assert.equal(children.length, count, child);
    for (let sec = 1; sec <= 5; sec++) {
      for (let i = 0; i < 10; i++) w.stepTick();
      for (const v of children) assert.equal(v.hp, hp * (5 - sec) / 5, child);
    }
  }
});
test('两阶帝国炮火先兆者与自制投石机 · 射程内直接起手，超出目标碰撞边缘则先接近', () => {
  for (const [id, range] of [['enemy_1112_emppnt', 4.23], ['enemy_1112_emppnt_2', 4.28], ['enemy_10162_mnctpt', 6.28]]) {
    for (const gap of [0, 0.01]) {
      const { w, add } = skirmish();
      const u = add(id, 0, 0);
      const v = add('士兵', range, 0, 'RED');
      v.speed = 0;
      v.x += v.radius + gap;
      w.stepTick();
      assert.equal(u.targetId === v.id, gap === 0, id);
      assert.equal(u.x > 0, gap > 0, id);
    }
  }
});
test('两阶帝国炮火先兆者 · 预警、延迟炮击和爆炸共用 1.90 格落点半径', () => {
  for (const [id, range, radius] of [
    ['enemy_1112_emppnt_2', 4.28, 1.9],
    ['enemy_1112_emppnt', 4.23, 1.9],
  ]) {
    const { w, add } = skirmish();
    const u = add(id, -range, 0);
    assert.equal(u.range, range);
    assert.ok(u.abilityText.includes(radius + ' 格'));
    const group = [0, radius, radius + 0.01].map((x) => add('士兵', x, 0, 'RED'));
    for (const v of group) Object.assign(v, { hp: 5000, maxHp: 5000, def: 0, visible: true });
    const fx = [];
    w.onNativeFx = (kind, p) => {
      assert.equal(p.scaledShell, true);
      fx.push([kind, p.x, p.y, p.r, w.tick]);
    };
    attack(w, u, group[0], 1, false);
    u.hp = 0;
    group[0].x = 5;
    w.tick = 29;
    resolveAttacks(w);
    assert.ok(group.every((v) => v.hp === 5000));
    w.tick++;
    resolveAttacks(w);
    assert.deepEqual(group.map((v) => 5000 - v.hp), [0, Math.round(u.atk * (1 - 0.07 * Math.min(1, (range + radius - 1.5) / 4))), 0]);
    assert.deepEqual(fx, [['bombardShell', 0, 0, radius, 0], ['bombard', 0, 0, radius, 30]]);
  }
});
test('IV 阶两位塔露拉 · 烈焚灼息按新攻击折算，半血强化保留', () => {
  for (const [id, hp, atk, base, def, res] of [
    ['enemy_1503_talula', 2987, 451, 300, 144, 31],
    ['enemy_3002_ftrtal', 3578, 524, 300, 96, 26],
  ]) {
    const { w, add } = skirmish();
    const u = add(id, 0, 0), foe = add('士兵', 2, 0, 'RED');
    assert.deepEqual([u.tier, u.hp, u.atk, u.range], [4, hp, atk, 4.1]);
    Object.assign(foe, { hp: 100000, maxHp: 100000, cd: 9999, speed: 0 });
    for (let i = 0; i < 250 && !foe.dragon; i++) w.stepTick();
    assert.ok(Math.abs(foe.dragon.power - base * atk / 600) < 1e-6);
    assert.equal(!!u.corona, id === 'enemy_1503_talula');
    u.cd = 1000;
    u.corona = w.tick + 1000;
    const before = foe.hp;
    for (let i = 0; i < 10; i++) w.stepTick();
    // DragonFire scales its blackboard by the precomputed ATK ratio.
    assert.equal(before - foe.hp, Math.round(base * (atk / 600)));
    u.hp = Math.floor(hp / 2) - 1;
    w.stepTick();
    assert.deepEqual([u.stage, u.def, u.res], [2, def, res]);
  }
  const op = units.find((u) => u.id === 'rb_op_oxi');
  assert.deepEqual([op.tier, op.hp, op.atk], [5, 3719, 177]);
});
function dodgeCount(source, target, type, n = 500) {
  let misses = 0;
  for (let i = 0; i < n; i++) {
    target.hp = target.maxHp;
    const lost = damage(source, target, c, 1, type);
    if (lost === 0) misses++;
    else assert.ok(lost > 0);
  }
  target.hp = target.maxHp;
  return misses;
}
test('卢西恩与幻影仅被地面近战接敌时失去物法闪避，脱离即恢复', () => {
  const { w, add } = skirmish();
  const lucien = add('卢西恩，“猩红血钻”', 0, 0);
  const bow = add('弩手', 1, 0, 'RED');
  const melee = add('拳师囚犯', -4, 0, 'RED');
  const air = add('御4', 0, 0, 'RED');
  assert.deepEqual([lucien.tier, lucien.hp, lucien.atk, lucien.def, lucien.res, lucien.range, lucien.bat],
      [3, 1837, 673, 51, 15, 0.9, 2.34]);
  assert.equal(lucien.engine.talent['evade.prob'], 0.4);
  for (const u of [bow, melee, air, lucien]) u.cd = 500;
  let fx = 0;
  w.onNativeFx = (name) => { if (name === 'dodge') fx++; };
  w.stepTick();
  const phys = dodgeCount(bow, lucien, 'PHYSICAL'), arts = dodgeCount(bow, lucien, 'ARTS');
  for (const n of [phys, arts]) assert.ok(n > 160 && n < 240);
  assert.equal(dodgeCount(bow, lucien, 'TRUE', 50), 0);
  assert.equal(dodgeCount(bow, lucien, 'ELEMENT', 50), 0);
  assert.equal(fx, phys + arts);
  melee.x = -1;
  w.stepTick();
  for (const type of ['PHYSICAL', 'ARTS']) assert.equal(dodgeCount(bow, lucien, type, 40), 0);
  melee.x = -5;
  w.stepTick();
  assert.ok(dodgeCount(bow, lucien, 'ARTS', 50) > 0);
  melee.x = -1;
  for (let i = 0; i < 105; i++) w.stepTick();
  const phantom = w.all.find((v) => v.family === '2017');
  assert.ok(phantom);
  melee.x = -6;
  w.stepTick();
  assert.ok(dodgeCount(bow, phantom, 'PHYSICAL', 50) > 0);
});
test('闪避真实弹道时圣杯不分摊，命中才产生受击效果', () => {
  const { w, add } = skirmish();
  const u = add('卢西恩，“猩红血钻”', 0, 0);
  const cup = add('殉亡魂灵圣杯', 0, 1);
  const bow = add('弩手', 3, 0, 'RED');
  assert.equal(cup.hp, 2571);
  u.cd = bow.cd = 500;
  w.stepTick();
  Object.assign(bow, { atk: 100, windupTicks: 0, traits: ['slowOnHit'] });
  let impacts = 0;
  w.onImpact = () => impacts++;
  for (let i = 0; i < 40; i++) {
    u.hp = u.maxHp;
    u.slow = 0;
    cup.hp = cup.maxHp;
    attack(w, bow, u, 1, false);
    for (let j = 0; j < 20 && w.attacks.length; j++) resolveAttacks(w);
    assert.equal(w.attacks.length, 0);
    const landed = u.hp < u.maxHp;
    assert.equal(cup.maxHp - cup.hp, landed ? 95 : 0);
    assert.equal(u.slow, landed ? 20 : 0);
  }
  assert.ok(impacts > 0 && impacts < 40);
});
test('马特奥的亲卫只在近战接敌时失去 40% 减伤，碎骨切换近战与榴弹', () => {
  for (const contact of [false, true]) {
    const { w, add } = skirmish();
    const guard = add('马特奥的亲卫', 0, 0);
    const foe = add(contact ? '拳师囚犯' : '弩手', 1, 0, 'RED');
    w.stepTick();
    const source = { ...foe, atk: 200, traits: [] };
    assert.equal(damage(source, guard, c, 1, 'PHYSICAL'), (contact ? 200 : 120) - guard.def);
    assert.equal(damage(source, guard, c, 1, 'ARTS'), contact ? 180 : 108);
    assert.equal(damage(source, guard, c, 1, 'TRUE'), 200);
    const duel = skirmish();
    const skull = duel.add('碎骨', 0, 0);
    const target = duel.add(foe.name, 1, 0, 'RED');
    const other = duel.add('弩手', 1, 1, 'RED');
    for (const v of [target, other]) Object.assign(v, { hp: 5000, maxHp: 5000, cd: 500, def: 0 });
    for (let i = 0; i < 10; i++) duel.w.stepTick();
    assert.equal(5000 - target.hp, Math.round(skull.atk * (contact ? 1 : 0.26)));
    assert.equal(5000 - other.hp, contact ? 0 : Math.round(skull.atk * 0.26));
    assert.equal(!!target.defDown, !contact);
  }
});
test('出场与堂皇施加隐匿当帧即生效，反隐仍有效，光环到期立即显形', () => {
  for (const name of ['节日爵士乐手', '扶桥老手', '隐形弩手', '山海众秘使']) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0), bow = add('弩手', 3, 0, 'RED');
    w.stepTick();
    assert.equal(u.visible, false, name);
    assert.notEqual(bow.targetId, u.id);
    add('技术侦察兵', 0, 2, 'RED');
    w.stepTick();
    assert.equal(u.visible, true, name);
  }
  const { w, add } = skirmish();
  const caster = add('堂皇', 0, 0);
  const ally = add('士兵', 0, 1);
  ally.speed = caster.speed = 0;
  Object.assign(add('士兵', -1, 0, 'RED'), { speed: 0, cd: 999, hp: 1e6 });
  for (let tick = 1; tick <= 80; tick++) {
    w.stepTick();
    assert.equal(ally.visible, tick < 50 || tick >= 80, String(tick));
  }
});
test('冲锋单位接敌后的小幅移动不重置首击，脱离后可以重新蓄力', () => {
  for (const name of ['萨卡兹穿刺手', '赏金猎人“骑士”']) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0);
    const foe = add('拳师囚犯', 1, 0, 'RED');
    Object.assign(foe, { cd: 500, hp: 50000 });
    for (let i = 0; i < 10; i++) w.stepTick();
    assert.equal(u.kitState[0].on, false);
    u.moving = true;
    w.stepTick();
    assert.equal(u.kitState[0].on, false);
    foe.x = 5;
    u.moving = true;
    w.stepTick();
    assert.equal(u.kitState[0].on, true);
  }
});
test('曼弗雷德双闪与咸鳞汁推荐者的物理闪避光环按各自概率结算', () => {
  const { w, add } = skirmish();
  const manfred = add('曼弗雷德', -4, 0);
  add('咸鳞汁推荐者', 0, 0);
  const ally = add('士兵', 0, 1), foe = add('士兵', 1, 0, 'RED');
  for (const u of [foe, ally, manfred]) Object.assign(u, { cd: 500, speed: 0 });
  foe.hp = 50000;
  for (let i = 0; i < 12; i++) w.stepTick();
  for (const type of ['PHYSICAL', 'ARTS']) {
    const count = dodgeCount(foe, manfred, type);
    assert.ok(count > 185 && count < 265);
  }
  const count = dodgeCount(foe, ally, 'PHYSICAL');
  assert.ok(count > 360 && count < 440);
  assert.equal(dodgeCount(foe, ally, 'ARTS', 50), 0);
});
test('萨卡兹悖谬暴虐兵长 · 仅首击对目标周围 3 格内的其他敌人溅射', () => {
  const { w, add } = skirmish();
  const captain = add('萨卡兹悖谬暴虐兵长', -1, 0);
  const main = add('士兵', 0, 0, 'RED');
  const inside = add('士兵', 2.5, 0, 'RED');
  const edge = add('士兵', 0, 3, 'RED');
  const outside = add('士兵', -3.01, 0, 'RED');
  const ally = add('士兵', 1, 0);
  const targets = [main, inside, edge, outside, ally];
  for (const u of targets) Object.assign(u, { hp: 5000, maxHp: 5000, def: 0 });
  assert.equal(captain.role, '输出');
  const atk = captain.atk;
  const splash = (distance) => Math.round(atk * 1.5 * (1 - 0.07 * (distance - 1.5) / 4));
  captain.windupTicks = 0;
  const blasts = [];
  w.onNativeFx = (kind, p) => {
    if (kind === 'explode') blasts.push([p.kind, p.x, p.y, p.r]);
  };
  attack(w, captain, main, 1, false);
  assert.deepEqual(targets.map((u) => 5000 - u.hp), [atk, splash(3.5), splash(Math.sqrt(10)), 0, 0]);
  attack(w, captain, main, 1, false);
  assert.deepEqual(targets.map((u) => 5000 - u.hp), [2 * atk, splash(3.5), splash(Math.sqrt(10)), 0, 0]);
  assert.deepEqual(blasts, [['aoeAttack', 0, 0, 3]]);
});
test('暴鸰首次接敌立即投弹，空载加速不普攻，10 秒后重新投弹', () => {
  function trial(x) {
    const { w, add } = skirmish();
    const u = add('暴鸰', 0, 0);
    // Use ranged targets to isolate the bomb's unmitigated splash.
    const target = add('弩手', x, 0, 'RED');
    const other = add('弩手', x + 1, 0, 'RED');
    for (const v of [target, other])
      Object.assign(v, { hp: 10000, maxHp: 10000, atk: 1, def: 0, speed: 0, stun: 500 });
    const launches = [];
    w.onLaunch = (source, v, kind) => {
      if (source === u) launches.push([w.tick, kind, u.form, u.shot]);
    };
    let entry, impact;
    for (let i = 0; i < 85; i++) {
      w.stepTick();
      if (!entry && Math.hypot(u.x - target.x, u.y - target.y) <= u.range + target.radius) {
        entry = w.tick;
        assert.deepEqual(launches, [[entry, 'droneBomb', 'bombed', undefined]]);
        assert.equal(u.idleClip, 'Idle_2');
        assert.equal(u.moveClip, 'Move_Loop_2');
        assert.ok(!u.enginePose && !u.runner && !w.attacks.length);
      }
      if (!impact && other.hp < 10000) {
        impact = w.tick;
        assert.equal(target.hp, 10000 - u.atk);
      }
    }
    assert.ok(x === 2 ? entry === 1 : entry > 1);
    assert.ok(impact > entry);
    assert.equal(other.hp, 10000 - u.atk);
    assert.ok(u.x > other.x && u.speed > 0.8125);
    assert.equal(u.bombReadyAt, entry + 100);
    while (w.tick < entry + 99) w.stepTick();
    assert.equal(launches.length, 1);
    const next = add('弩手', u.x + 1, u.y, 'RED');
    Object.assign(next, { hp: 10000, maxHp: 10000, stun: 500, def: 0 });
    w.stepTick();
    assert.deepEqual(launches.map(([t, kind]) => [t, kind]), [[entry, 'droneBomb'], [entry + 100, 'droneBomb']]);
    assert.equal(u.bombReadyAt, entry + 200);
    for (let i = 0; i < 100; i++) w.stepTick();
    assert.equal(next.hp, 10000 - u.atk);
    assert.equal(launches.length, 2);
    assert.equal(u.moveClip, 'Move_Loop');
    assert.equal(u.speed, 0.8125);
    return { entry, impact, launches, hash: w.computeHash() };
  }
  for (const x of [2, 4]) {
    const result = trial(x);
    assert.deepEqual(trial(x), result);
  }
});
test('厨师 · normal shots, attack skills and heal actions use the live aura', () => {
  function trial(name, chef) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0);
    const target = add('弩手', 2, 0, u.healOnly ? 'BLUE' : 'RED');
    Object.assign(target, { hp: 25000, maxHp: 50000, atk: 0, speed: 0, def: 0, res: 0, stun: 500 });
    u.speed = 0;
    if (chef) add('炫目刀技厨师', -1.5, 0).speed = 0;
    let count = 0;
    w.onLaunch = (source) => { if (source === u) count++; };
    for (let i = 0; i < 100; i++) w.stepTick();
    return [count, Math.abs(target.hp - 25000)];
  }
  for (const [name, base, buffed] of [['弩手', 4, 6], ['逻各斯', 7, 9], ['梅菲斯特', 3, 4]]) {
    const [n, amount] = trial(name, false);
    const [m, boosted] = trial(name, true);
    assert.deepEqual([n, m], [base, buffed], name);
    assert.ok(amount > 0 && boosted * n === amount * m, name);
  }
});
test('厨师 · native arts pulses see RES before support, overlapping chefs do not stack', () => {
  const { w, add } = skirmish();
  const u = add('弩手', 0, 0), enemy = add('深溟巢涌者', 1, 0, 'RED');
  const chef = add('炫目刀技厨师', -2.5, 0, 'BLUE', 2);
  const other = add('炫目刀技厨师', 0, -1.5);
  const air = add('妖怪MKII', 0, -1);
  for (const v of [u, air, chef, other]) v.speed = v.atk = 0;
  const pulse = () => {
    const before = u.hp;
    for (let i = 0; i < 10; i++) w.stepTick();
    return before - u.hp;
  };
  const protectedLoss = Math.round(enemy.atk * (1 - (u.res + 25) / 100));
  assert.equal(pulse(), protectedLoss);
  assert.deepEqual([u.chefHaste, u.chefRes], [50, 25]);
  assert.ok(!enemy.chefRes && !air.chefHaste);
  other.hp = 0;
  assert.equal(pulse(), protectedLoss);
  chef.x = -2.51;
  assert.equal(pulse(), Math.round(enemy.atk * (1 - u.res / 100)));
  assert.deepEqual([u.chefHaste, u.chefRes], [0, 0]);
});
test('寻路者只在发射瞬间消耗原表的一发弹药，后续攻击不再强化', () => {
  for (const name of ['寻路者狙击手', '寻路者术师']) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0), foe = add('士兵', 2, 0, 'RED');
    Object.assign(foe, { hp: 10000, maxHp: 10000, def: 0, res: 0, visible: true });
    assert.deepEqual(skillGauge(u, 0).ammo, [1, 1]);
    for (let i = 0; i < 2; i++) {
      u.windupTicks = 0;
      const hp = foe.hp;
      attack(w, u, foe, 1, false);
      assert.deepEqual(skillGauge(u, 0).ammo, [0, 1]);
      assert.equal(w.attacks[0].burn || 0, i ? 0 : u.startingRound.burn);
      for (let j = 0; j < 20 && w.attacks.length; j++) resolveAttacks(w);
      assert.equal(hp - foe.hp, Math.round(u.atk * (i ? 1 : u.startingRound.scale) * (1 - 0.07 / 8)));
    }
  }
});
test('萨科塔之眼可夺走原生或技能弹药，清空后恢复普通攻击', () => {
  const magazines = units.filter((u) => u.eligible && (u.nativeAmmo || u.casting?.ammo));
  assert.equal(magazines.length, 12);
  for (const d of magazines) {
    const { w, add } = skirmish();
    const u = add(d.name, 0, 0), eye = add('“萨科塔之眼”', 2, 0, 'RED');
    eye.cd = u.cd = 500;
    w.stepTick();
    eye.windupTicks = 0;
    if (u.casting) begin(u, w.tick, eye);
    const max = u.ammoMax;
    for (let n = max; n > 0; n--) {
      assert.deepEqual(skillGauge(u, w.tick).ammo, [n, max]);
      attack(w, eye, u, 1, false);
      assert.equal(w.attacks.length, 0);
      assert.equal(u.rounds, n - 1);
    }
    assert.deepEqual(skillGauge(u, w.tick).ammo, u.nativeAmmo ? [0, max] : null);
    attack(w, eye, u, 1, false);
    assert.equal(w.attacks.length, 1);
  }
});
test('凯尔希·思衡托 · S2 十发用完后回到技力条并重新装填', () => {
  const { w, add } = skirmish();
  const u = add('凯尔希·思衡托', 0, 0), foe = add('士兵', 2, 0, 'RED');
  Object.assign(foe, { hp: 100000, maxHp: 100000, atk: 1 });
  const seen = [];
  for (let i = 0; i < 550; i++) {
    w.stepTick();
    if (u.rounds === seen.at(-1)) continue;
    seen.push(u.rounds);
    assert.deepEqual(skillGauge(u, w.tick).ammo, u.rounds ? [u.rounds, 10] : null);
    if (seen.length === 12) break;
  }
  assert.deepEqual(seen, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 10]);
});
test('圣堂剑士 · 5/5, one round per 6 s, permanent boosts stop after the fifth', () => {
  const { w, add } = skirmish();
  const u = add('圣堂剑士', 0, 0), other = add('圣堂剑士', 0, 2);
  const { atk, speed } = u;
  assert.equal(other.rounds, 5);
  Object.assign(add('士兵', 1, 0, 'RED'), { speed: 0, cd: 999, hp: 1e6 });
  for (let i = 0; i <= 370; i++) {
    const n = Math.min(5, Math.floor(i / 60));
    assert.deepEqual([u.rounds, u.ammoMax], [5 - n, 5]);
    assert.deepEqual(skillGauge(u, w.tick).ammo, [u.rounds, u.ammoMax]);
    assert.equal(u.atk, Math.round(atk * (1 + n * 0.2)));
    assert.ok(Math.abs(u.speed - speed * (1 + n * 0.2)) < 1e-8);
    w.stepTick();
  }
});
test('RB cold pairs across ice slugs and FrostNova, immobilizes, disarms and lowers RES until expiry', () => {
  const { w, add } = skirmish();
  const v = add('士兵', 0, 0, 'RED');
  Object.assign(v, { hp: 50000, maxHp: 50000, res: 50, role: null, speed: 0, cd: 30 });
  const slug = add('冰爆源石虫', -1, 0);
  slug.hp = 0;
  w.stepTick();
  assert.equal(v.cold, 100);
  assert.ok(!v.frozen);
  const frost = add('霜星', -3, 0);
  frost.speed = 0;
  frost.castReady = 300;
  frost.extraTargets = [];
  skillHit(frost, v, [v], [v], w.tick, c, w);
  frost.cd = 300;
  assert.deepEqual([v.cold, v.frozen], [0, 100]);
  const hit = { atk: 100, traits: [], side: 'BLUE' };
  assert.equal(damage(hit, v, c, 1, 'ARTS'), 65);
  v.speed = 1;
  v.cd = 0;
  v.range = 1;
  const x = v.x;
  for (let i = 0; i < 49; i++) w.stepTick();
  assert.equal(v.x, x);
  v.range = 5;
  for (let i = 0; i < 50; i++) w.stepTick();
  assert.equal(v.frozen, 1);
  assert.equal(v.x, x);
  assert.ok(!v.shot);
  w.stepTick();
  assert.equal(v.frozen, 0);
  assert.equal(damage(hit, v, c, 1, 'ARTS'), 50);
  w.stepTick();
  assert.ok(v.shot);
});
test('RB native chain cold and 圣聆初雪 share a stack, with one application per snow attack', () => {
  const { w, add } = skirmish();
  const chain = add('陷落雪祀', -2, 0);
  const snow = add('圣聆初雪', -3, 0);
  const v = add('士兵', 0, 0, 'RED');
  Object.assign(v, { hp: 50000, maxHp: 50000, speed: 0, cd: 200 });
  snow.cd = snow.castReady = 100;
  for (let i = 0; i < 20 && !v.cold; i++) w.stepTick();
  assert.ok(v.cold && !v.frozen);
  chain.cd = 100;
  snow.extraTargets = [];
  skillHit(snow, v, [v], [v], w.tick, c, w);
  assert.equal(v.frozen, 50);
  assert.equal(v.cold, 0);
  w.stepTick();
  assert.equal(v.cold, 0);
});
test('RB mixed cold uses post-resistance maximum once and respects frozen immunity', () => {
  const { add } = skirmish();
  const v = add('士兵', 0, 0);
  v.controlResist = 0.5;
  chill(v, 2);
  chill(v, 5);
  assert.deepEqual([v.cold, v.frozen], [0, 25]);
  chill(v, 1);
  assert.equal(v.cold, 5);
  const immune = add('士兵', 2, 0);
  immune.immunities = { frozen: true };
  chill(immune, 3);
  chill(immune, 2);
  assert.ok(!immune.frozen && !immune.stun);
  assert.equal(immune.cold, 30);
});
test('RB 雪牝 and 寒灾 can freeze through successive real projectile hits', () => {
  for (const name of ['“雪牝”', '“寒灾”']) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0), v = add('士兵', 1.5, 0, 'RED');
    Object.assign(v, { hp: 50000, maxHp: 50000, speed: 0, cd: 200 });
    u.clocks.ice = 200;
    for (let i = 0; i < 60 && !v.frozen; i++) w.stepTick();
    assert.ok(v.frozen > 0 && v.stun > 0, name);
  }
});

test('维什戴尔 · S3 每发对爆炸范围内所有敌人造成一次全额物理伤害', () => {
  const { w, add } = skirmish();
  const u = add('维什戴尔', 0, 0);
  const first = add('士兵', 6, 0, 'RED');
  const group = [first, ...Array.from({ length: 8 }, (_, i) => add('士兵', 7.5, (i - 4) / 2.5, 'RED'))];
  group.push(add('士兵', 6, 2.4, 'RED'));
  group[1].air = true;
  const outside = add('士兵', 6, 2.41, 'RED');
  const ally = add('士兵', 5, 0);
  for (const v of [...group, outside, ally]) Object.assign(v, { hp: 10000, maxHp: 10000, def: 0, visible: true });
  begin(u, 1, first);
  u.extraTargets = [];
  skillHit(u, first, [first], [first, ally, outside], u.effectAt, c, w);
  assert.equal(u.rounds, 5);
  assert.equal(u.flash.r, 2.4);
  assert.equal(u.extraTargets.length, group.length - 1);
  for (const v of group) assert.equal(10000 - v.hp, Math.round(u.atk * 6.16 * 0.93), String(v.id));
  assert.deepEqual([outside.hp, ally.hp], [10000, 10000]);
});
test('维什戴尔 · initial 45/50, six shots, SP recovery on depletion and reload', () => {
  const { w, add } = skirmish();
  const u = add('维什戴尔', 0, 0);
  u.speed = 0;
  const meter = () => skillGauge(u, w.tick);
  assert.equal(meter().sp / meter().spMax, 0.9);
  while (w.tick < 110) w.stepTick();
  assert.equal(meter().sp, meter().spMax);
  assert.equal(meter().ammo, null);
  const foe = add('士兵', 3, 0, 'RED');
  foe.speed = foe.atk = 0;
  foe.hp = foe.maxHp = 1e8;
  w.stepTick();
  assert.deepEqual(meter().ammo, [6, 6]);
  foe.x = 18;
  while (w.tick < u.effectAt + 60) w.stepTick();
  assert.deepEqual(meter().ammo, [6, 6], 'no target spends no ammo');
  foe.x = 3;
  const first = w.tick + 1;
  for (let shot = 1; shot <= 6; shot++) {
    while (w.tick < first + (shot - 1) * u.casting.interval - 1) w.stepTick();
    assert.deepEqual(meter().ammo, [7 - shot, 6]);
    w.stepTick();
    assert.deepEqual([u.rounds, u.ammoMax], [6 - shot, 6]);
  }
  assert.equal(meter().ammo, null);
  assert.equal(u.castUntil, w.tick);
  assert.equal(skillPose(u, w.tick).clip, u.casting.clip);
  assert.equal(meter().sp, 0);
  const end = w.tick;
  assert.equal(u.castReady, end + 500);
  while (w.tick < end + 250) w.stepTick();
  assert.equal(meter().sp / meter().spMax, 0.5);
  while (w.tick < end + 530 && !meter().ammo) w.stepTick();
  assert.deepEqual(meter().ammo, [6, 6]);
  assert.equal(u.shadows, 3);
});
test('attack recovery counts normal attacks and resets for the next skill attack', () => {
  for (const [name, cost] of [['迷迭香', 2]]) {
    const { w, add } = skirmish();
    const u = add(name, 0, 0), target = add('士兵', 1, 0, 'RED');
    target.hp = target.maxHp = 1e7;
    target.speed = target.atk = u.speed = 0;
    for (let n = 1; n <= cost; n++) {
      u.cd = 0;
      w.stepTick();
      const meter = skillGauge(u, w.tick);
      assert.equal(meter.sp, n, name);
      assert.equal(meter.spMax, cost);
      assert.equal(meter.active, false);
    }
    u.cd = 0;
    w.stepTick();
    assert.equal(u.shieldSp, 0);
    assert.equal(skillGauge(u, w.tick).active, true);
  }
});
test('斩业星熊 S3 地狱变相：自然回复、生命加成、三个目标二连击和交替动作', () => {
  const { w, add } = skirmish();
  const u = add('斩业星熊', 0, 0), hp = u.maxHp;
  const targets = [1, 1.3, 1.6, 1.9].map((x) => Object.assign(add('士兵', x, 0, 'RED'),
    { hp: 1e6, maxHp: 1e6, def: 0, role: null }));
  assert.deepEqual([u.atk, u.maxHp, u.range], [670, 7528, 1.05]);
  assert.deepEqual([u.slot, u.casting.skillId, u.castReady, u.casting.active], [3, 'skchr_hsgma2_3', 80, 320]);
  begin(u, 80, targets[0]);
  assert.equal(u.maxHp, hp * 2);
  for (const [i, clip] of ['Skill_3_Loop_A', 'Skill_3_Loop_B'].entries()) {
    const t = u.effectAt + i * 16;
    skillHit(u, targets[0], targets, targets, t, c, w);
    assert.equal(skillPose(u, t).clip, clip);
  }
  const total = 4 * Math.round(u.atk * 3.3);
  assert.deepEqual(targets.map((v) => 1e6 - v.hp), [total, total, total, 0]);
});

test('斩业星熊致命伤从待机或 S3 进入二阶段，四连击，锁血期间禁疗，恰好 110 步后自动退场', () => {
  for (const active of [false, true]) {
    const { w, add } = skirmish();
    const u = add('斩业星熊', 0, 0), hp = u.maxHp;
    const foe = Object.assign(add('士兵', 1, 0, 'RED'),
      { hp: 1e7, maxHp: 1e7, speed: 0, cd: 9999, def: 0, role: null, atk: 1e6 });
    if (active) begin(u, w.tick, foe);
    const lethal = () => damage(foe, u, c, 1, 'TRUE');
    lethal();
    assert.deepEqual([u.hp, u.maxHp, u.lockUntil], [1, hp * 2, 110]);
    assert.equal(skillPose(u, 0).clip, 'Skill_3_Begin');
    while (w.tick < u.effectAt) w.stepTick();
    assert.equal(skillPose(u, w.tick).clip, 'Skill_3_Loop_C');
    assert.equal(foe.maxHp - foe.hp, 4 * Math.round(u.atk * 3.3));
    while (w.tick < 109) {
      lethal();
      w.stepTick();
    }
    lethal();
    assert.equal(u.hp, 1);
    assert.equal(skillGauge(u, 109).sp, 1);
    assert.equal(restore(u, 500, w.tick), 0);
    assert.equal(u.hp, 1);
    w.stepTick();
    assert.equal(w.tick, 110);
    assert.equal(u.hp, 0);
    assert.ok(u.dead && !w.all.includes(u));
  }
});

test('我执拒绝单奶、群奶、纯烬 S2、凯尔希医疗单元、缓回和吸血，治疗不计入统计', () => {
  const { w, add } = skirmish(1);
  const u = add('斩业星熊', 0, 0), medic = add('纯烬艾雅法拉', -2, 0);
  const kalts = add('凯尔希·思衡托', -2, 2), saria = add('塞雷娅', 0, 2);
  const foe = Object.assign(add('士兵', 1, 0, 'RED'), { atk: 1e6, hp: 1e7, maxHp: 1e7, cd: 500, speed: 0 });
  damage(foe, u, c, 1, 'TRUE');
  assert.equal(u.lockUntil, 110);
  for (const count of [1, 3]) {
    medic.healCount = count;
    assert.equal(heal(medic, w.all, 0), false);
    assert.equal(restore(u, 1000, 0, true, medic), 0);
  }
  u.selfRegen = true;
  u.elementRegenTicks = [{ next: 1, end: 21, amount: 30, heal: 100, stacks: 1 }];
  landExpansion(w, { payload: { drain: 1 } }, foe, u, 500);
  const launches = [];
  w.onLaunch = (from, to, event) => launches.push([from.id, to.id, event]);
  for (const caster of [medic, kalts, saria]) begin(caster, w.tick, foe);
  for (let i = 0; i < 12; i++) {
    w.stepTick();
    assert.equal(u.hp, 1);
  }
  assert.ok(kalts.rounds < 10);
  assert.ok(!launches.some(([, id]) => id === u.id));
  assert.equal(u.received ?? 0, 0);
  assert.equal(w.stats.summary(w.tick).healing, 0);
  assert.equal(w.stats.summary(w.tick, true).healing, 0);
  const other = add('士兵', -1, -1);
  other.hp -= 100;
  w.stepTick();
  assert.deepEqual(medic.healTargets, [other.id]);
  assert.ok(w.stats.summary(w.tick).healing > 0);
});

test('真言射程、三头犬生命与攻击、维什戴尔攻击使用本轮校准的基础面板', () => {
  const { basePanels } = require('../data/rb_units_report.json');
  assert.deepEqual([basePanels.rb_op_mantra.range, basePanels.rb_op_mantra.atk], [5.4, 126]);
  assert.equal(basePanels.enemy_1557_trcerb.hp, 3806);
  assert.equal(basePanels.enemy_1557_trcerb.atk, 704);
  assert.deepEqual([basePanels.rb_op_glady.hp, basePanels.rb_op_glady.atk], [4266, 382]);
  const veil = units.find((u) => u.id === 'rb_op_agoat2');
  assert.deepEqual([veil.tier, veil.slot, veil.casting.veilTicks, veil.casting.veilScale], [5, 2, 200, 9]);
  assert.equal(basePanels.rb_op_wisdel.atk, 428);
  assert.equal(basePanels.rb_op_thorn2.atk, 290);
  assert.equal(basePanels.enemy_2141_shsgz2.atk, 401);
});
test('RB skill HUD follows recovery sources, activation duration and ammo', () => {
  const gauge = (type, state = {}) => skillGauge({ hp: 1, casting: units.find((u) => u.casting?.type === type).casting, ...state }, 100);
  assert.equal(gauge('mind', { shieldSp: 1 }).spMax, 2);
  assert.equal(gauge('oni', { lockUntil: 150, castUntil: 150 }).sp, 50);
  assert.equal(gauge('reprisal', { charges: 3, nextCharge: 135 }).sp, 35);
  assert.equal(gauge('logos', { castUntil: 250 }).sp, 150);
  const recovered = gauge('logos', { castStart: 0, castUntil: 80, castReady: 750 });
  assert.equal(recovered.sp, 20);
  assert.equal(recovered.spMax, 670);
  assert.equal(gauge('bind', { castStart: 1, castUntil: 50 }), null);
  assert.equal(gauge('dawn', { hp: 0 }), null);
  assert.equal(gauge('dawn', { preview: true }), null);
});
test('矩兽阵亡只伤害对手，同波、前波和另一席的友军均保留', () => {
  const { w, add } = skirmish();
  const prior = add('寻险水手', -8, 0);
  prior.ownerId = 1;
  w.stepTick();
  const boss = add('矩兽', 0, 0),
    friend = add('温顺的武装大驮兽', -3, 0),
    partner = add('集团军中坚盾卫', -6, 0);
  boss.ownerId = friend.ownerId = 1;
  partner.ownerId = 2;
  const victim = add('重装防御者', 5.5, 0, 'RED');
  const distant = add('重装防御者', 5.51, 2, 'RED');
  boss.speed = victim.speed = distant.speed = 0;
  let blast;
  w.onNativeFx = (kind, fx) => { if (kind === 'beastBlast') blast = fx; };
  w.stepTick();
  const before = victim.hp;
  const hp = [prior, friend, partner].map((x) => x.hp);
  boss.hp = 0;
  w.stepTick();
  assert.ok(victim.hp < before);
  assert.equal(distant.hp, distant.maxHp);
  assert.equal(blast.r, 5.5);
  assert.equal(boss.engine.talent['OutOfControll.atk_scale'], 3.8);
  assert.ok(before - victim.hp > boss.atk * 2);
  assert.deepEqual(
    [prior, friend, partner].map((x) => x.hp),
    hp,
  );
  assert.ok([prior, friend, partner].every((x) => w.all.includes(x) && !x.dead));
  assert.equal(partner.taunt, 1);
});
test('exact enemy keys, native hooks and replayable attack state', () => {
  const { w, add } = skirmish();
  const hammer = add('粉碎攻坚手', 0, 0);
  const target = add('重装防御者', 1, 0, 'RED');
  target.maxHp = target.hp = 50000;
  target.atk = 0;
  target.speed = 0;
  for (let i = 0; i < 3; i++) {
    hammer.cd = 0;
    for (let j = 0; j <= hammer.windupTicks; j++) w.stepTick();
    assert.equal(hammer.kitState[0].n, i + 1);
    assert.equal(!!target.stun, i === 2);
  }
  assert.ok(target.stun >= 69);
  const copy = Object.assign(new RbWorld(c, { 1: units }), JSON.parse(JSON.stringify(w)));
  for (let i = 0; i < 20; i++) {
    w.stepTick();
    copy.stepTick();
  }
  assert.equal(copy.computeHash(), w.computeHash());
});
test('native spawn flags, shield and low health power are independent', () => {
  const { w, add } = skirmish();
  const stealth = add('隐形弩手', 0, 0),
    scout = add('技术侦察兵', 5, 0, 'RED');
  const shield = add('莱茵生命防卫科高级成员', -3, 0);
  const seeker = add('寻仇者', -1, 0);
  const attacker = add('术师', 8, 0, 'RED');
  const base = seeker.atk;
  w.stepTick();
  assert.equal(stealth.visible, false);
  scout.x = 2;
  w.stepTick();
  assert.equal(stealth.visible, true);
  damage(attacker, shield, c);
  assert.equal(shield.hp, shield.maxHp);
  damage(attacker, shield, c);
  assert.ok(shield.hp < shield.maxHp);
  seeker.hp = Math.round(seeker.maxHp / 2);
  damage(attacker, seeker, c);
  assert.equal(seeker.atk, Math.round(base * (1 + seeker.native.talent['atkup.atk'])));
});
function assertBodySpacing(group) {
  for (let i = 0; i < group.length; i++) {
    const u = group[i];
    assert.ok(!u.waiting && Math.abs(u.x) + u.radius <= 48 && Math.abs(u.y) + u.radius <= 7);
    for (const v of group.slice(i + 1))
      assert.ok(Math.hypot(u.x - v.x, u.y - v.y) >= u.radius + v.radius - 1e-6, u.id + '/' + v.id);
  }
}

test('深池伙友卫队精英行进与围攻停步均保留完整近战半径', () => {
  const { w, add } = skirmish();
  const team = Array.from({ length: 6 }, (_, i) =>
    add('深池伙友卫队精英', -4 - i % 3 * 1.3, i < 3 ? 0 : 1.3));
  const target = Object.assign(add('深池重甲卫士', 0, 0, 'RED'),
    { hp: 1e7, maxHp: 1e7, speed: 0, cd: 500 });
  for (let i = 0; i < 100; i++) {
    w.stepTick();
    assertBodySpacing([...team, target]);
  }
  assert.ok(team.filter((u) => u.shot && !u.moving).length >= 4);
  assert.ok(team.some((u) => u.x > 0 && u.shot));
});

test('已经重叠的停步近战重新占位，不靠攻击结束或继续移动解开', () => {
  const { w, add } = skirmish();
  const group = Array.from({ length: 3 }, () =>
    Object.assign(add('深池伙友卫队精英', -1.1, 0), { fresh: false }));
  const foe = Object.assign(add('深池重甲卫士', 0, 0, 'RED'),
    { speed: 0, cd: 500, hp: 1e7, maxHp: 1e7 });
  w.stepTick();
  assert.ok(group.every((u) => u.shot && !u.moving));
  assertBodySpacing([...group, foe]);
  for (let i = 0; i < 48; i++) w.stepTick();
  assertBodySpacing([...group, foe]);
  assert.ok(group.every((u) => u.shot > 1));
});

test('深池绕出相邻大体型碰撞圈的凹口，并可侧推正在攻击的友方远程', () => {
  const { w, add } = skirmish();
  const front = add('深池伙友卫队精英', -3, 0);
  const wall = [-1.2, 0, 1.2].map((y) => Object.assign(add('深池伙友卫队', 0, y, 'RED'),
    { hidden: true, speed: 0 }));
  for (let i = 0; i < 75; i++) {
    w.stepTick();
    assertBodySpacing([front, ...wall]);
  }
  assert.ok(front.x > 2);
  const bow = add('深池暗影术师', front.x + 1, front.y);
  const foe = Object.assign(add('深池重甲卫士', front.x + 4.5, front.y, 'RED'),
    { speed: 0, cd: 500, hp: 1e7, maxHp: 1e7 });
  w.stepTick();
  assert.ok(bow.pushed && bow.targetId === foe.id);
  for (let i = 0; i < 55; i++) w.stepTick();
  assert.ok(front.x > bow.x && front.targetId === foe.id);
});

test('额外出兵咸鳞汁推荐者从双方边列入场，携桶绕过大体型阻挡，不在原地往返', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = skirmish();
    const dir = side === 'BLUE' ? 1 : -1;
    const wave = buildWaveSpawnSnapshot({
      id: 1, side, randomSpawnUnlocked: true, randomSpawnTargetPlotUnitId: 1, randomSpawnCapLevel: 6,
      plotUnits: [{ id: 1, unitId: 'enemy_10044_wintun', col: 0, row: 0 }],
    }, c, () => 0.99);
    w.spawn(wave);
    const copies = w.all.slice();
    assert.equal(copies.length, 10);
    for (const dy of [-1.2, 0, 1.2]) {
      const blocker = add('深池伙友卫队精英', -40 * dir, -3.5 + dy, dir === 1 ? 'RED' : 'BLUE');
      Object.assign(blocker, { hidden: true, speed: 0 });
    }
    for (let i = 0; i < 86; i++) {
      w.stepTick();
      assertBodySpacing(w.all);
      assert.ok(copies.every((u) => u.dx * dir > 0 && u.radius === u.bodyRadius));
    }
    assert.ok(copies.every((u) => u.x * dir > -34));
  }
});

test('collision radii, lateral spread and attack access under crowding', () => {
  const { w, add } = skirmish();
  const boss = new RbWorld(c, {}).all.find((u) => u.side === 'RED' && u.kind === 'boss');
  boss.atk = 0;
  w.all.push(boss);
  for (let i = 0; i < 30; i++) add(i % 4 ? '猎狗pro' : '士兵', 24 - (i % 6), 0);
  const attacks = new Set();
  for (let tick = 0; tick < 160; tick++) {
    w.stepTick();
    for (let i = 1; i < w.all.length; i++) {
      const u = w.all[i];
      if (u.shot) attacks.add(u.id);
      for (let j = i + 1; j < w.all.length; j++) {
        const v = w.all[j];
        if (!!u.air !== !!v.air || u.waiting || v.waiting) continue;
        if (Math.hypot(u.x - v.x, u.y - v.y) < u.radius + v.radius - 1e-6)
          assert.fail('melee bodies overlapped at tick ' + tick);
      }
    }
  }
  assert.ok(attacks.size >= 6, 'attackers ' + attacks.size);
  assert.ok(w.all.some((u) => u.y > 2) && w.all.some((u) => u.y < -2));
});
test('healers prioritise wounded patients and retreat when alone', () => {
  for (const count of [1, 3]) {
    const { w, add } = skirmish();
    const medic = add('纯烬艾雅法拉', 0, 0);
    Object.assign(medic, { casting: null, healCount: count });
    const patients = [-2, 0, 2].map((y) => add('士兵', 2, y));
    for (const p of patients) p.hp = Math.ceil(p.maxHp / 2);
    w.stepTick();
    assert.equal(medic.healTargets.length, count);
    w.all = [medic];
    w.stepTick();
    assert.ok(medic.retreating && medic.x < 0);
    medic.healOnly = false;
    medic.supportOnly = true;
    medic.atk = 0;
    const x = medic.x;
    w.stepTick();
    assert.ok(medic.x < x);
  }
});
test('御4：5.5 格内扣防后物理减伤 25%，同名不叠加', () => {
  const { w, add } = skirmish();
  const ally = add('士兵', 0, 0);
  const source = add('御4', 5.5, 0);
  assert.equal(source.auraRange, 5.5);
  const foe = add('士兵', -1, 0, 'RED');
  for (const u of w.all) Object.assign(u, { speed: 0, cd: 30 });
  Object.assign(ally, { def: 100, res: 0 });
  Object.assign(foe, { atk: 300, damageType: 'PHYSICAL', windupTicks: 0 });
  w.stepTick();
  assert.equal(source.physicalDR, 0);
  const hit = (type, expected) => {
    ally.hp = ally.maxHp;
    foe.damageType = type;
    attack(w, foe, ally, 1, false);
    assert.equal(ally.maxHp - ally.hp, expected);
  };
  hit('PHYSICAL', 150);
  hit('ARTS', 300);
  hit('TRUE', 300);
  const second = add('御4', 0, 2);
  w.stepTick();
  hit('PHYSICAL', 150);
  source.x = 5.51;
  second.side = 'RED';
  w.stepTick();
  hit('PHYSICAL', 200);
});
test('空中光环：护障·P 独享额外 1.5 格，普通护障、寒霜和圣杯维持原边界', () => {
  const drones = units.filter((u) => u.eligible && u.roleGroup === 'AIR' && u.supportOnly);
  assert.deepEqual(drones.map((u) => u.name).sort(), ['御4', '寒霜', '护障', '护障·P', '殉亡魂灵圣杯'].sort());
  for (const name of ['护障', '护障·P', '寒霜', '殉亡魂灵圣杯']) {
    const frost = name === '寒霜', chalice = name === '殉亡魂灵圣杯';
    const radius = chalice ? 3.2 : name === '护障·P' ? 5.5 : 4;
    assert.ok(drones.find((u) => u.name === name).abilityText.includes(radius + ' 格'));
    const { w, add } = skirmish();
    const source = add(name, 0, 0);
    const side = frost ? 'RED' : 'BLUE';
    const inside = add('士兵', radius, 0, side), outside = add('士兵', -radius - 0.01, 0, side);
    assert.equal(source.auraRange, radius);
    for (const u of w.all) Object.assign(u, { speed: 0, cd: 50, res: 0 });
    for (let i = 0; i < 5; i++) w.stepTick();
    if (frost) {
      assert.equal(inside.timed['ab:frost'].m.aspd, -50);
      assert.ok(!outside.timed?.['ab:frost']);
    } else {
      const attacker = { side: 'RED', atk: 100, traits: [] };
      const before = source.hp;
      assert.equal(damage(attacker, inside, c, 1, 'ARTS'), chalice ? 5 : 70, name);
      assert.equal(damage(attacker, outside, c, 1, 'ARTS'), 100, name);
      assert.equal(before - source.hp, chalice ? 95 : 0);
    }
  }
  assert.equal(c.sim.auraRadius, 3);
  assert.equal(units.find((u) => u.id === 'enemy_1040_bombd').auraRange, 2);
});
test('单目标受疗不限制同一步的多来源再生，离开三格光环后不再生效', () => {
  const { w, add } = skirmish();
  const source = add('士兵', 0, 0);
  source.regen = true;
  source.traits = ['armorAura'];
  const second = add('士兵', 0, 1);
  second.regen = true;
  source.atk = 500;
  second.atk = 1000;
  source.cd = 30;
  const a = add('士兵', 2, 0),
    b = add('士兵', 4, 0);
  a.hp -= 200;
  b.hp -= 200;
  w.tick = 9;
  w.stepTick();
  assert.equal(a.hp, a.maxHp - 200 + 40 + 80);
  assert.ok(a.armor > 0);
  assert.equal(b.hp, b.maxHp - 200);
  assert.equal(b.armor, 0);
  w.all = [a, b];
  w.stepTick();
  assert.equal(a.armor, 0);
});
test('双方主基地独立反隐，烟雾不能覆盖侦测，离开 10 格恢复隐匿', () => {
  for (const side of ['BLUE', 'RED']) {
    const { w, add } = skirmish();
    const core = new RbWorld(c, units).all.find((v) => v.kind === 'boss' && v.side === side);
    const dir = side === 'BLUE' ? 1 : -1;
    const u = add('士兵', core.x + dir * 10, 0, side === 'BLUE' ? 'RED' : 'BLUE');
    Object.assign(u, { traits: ['stealth'], hp: 50000, maxHp: 50000, speed: 0 });
    w.all.push(core);
    assert.equal(core.trueSightRadiusTiles, 10);
    w.stepTick();
    assert.ok(u.visible);
    assert.equal(core.targetId, u.id);
    w.fields = [{ kind: 'smoke', x: u.x, y: 0, r: 2, start: w.tick, end: 200 }];
    u.traits = [];
    core.cd = 0;
    w.stepTick();
    assert.ok(u.visible && core.shot === w.tick);
    u.x += dir * 0.1;
    w.stepTick();
    assert.equal(u.visible, false);
    u.x -= dir;
    w.stepTick();
    assert.equal(u.visible, true);
    w.all = [u];
    w.stepTick();
    assert.equal(u.visible, false);
  }
});

test('逻各斯技能前摇及攻击间隔保持后排，失去目标才推进，再次接敌停步', () => {
  const { w, add } = skirmish();
  const caster = add('逻各斯', 0, 0);
  const target = add('士兵', 6, 0, 'RED');
  Object.assign(target, { hp: 100000, maxHp: 100000, speed: 0, stun: 1000 });
  w.stepTick();
  assert.ok(caster.castUntil > w.tick);
  assert.equal(caster.x, 0);
  target.x = 6.95;
  for (let i = 0; i < 50; i++) {
    w.stepTick();
    assert.deepEqual([caster.x, caster.y, caster.targetId], [0, 0, target.id]);
  }
  assert.ok(target.hp < target.maxHp);
  target.x = 9;
  w.stepTick();
  assert.ok(caster.moving && caster.x > 0);
  for (let i = 0; i < 60 && caster.moving; i++) w.stepTick();
  const stop = caster.x;
  assert.ok(stop >= 2 && stop < 2.2);
  for (let i = 0; i < 20; i++) w.stepTick();
  assert.equal(caster.x, stop);
  assert.equal(caster.targetId, target.id);
});
test('艾雅法拉点燃射程为 5.5 格，纯烬版本不变，施法后丢失目标仍定身', () => {
  const { w, add } = skirmish();
  const caster = add('艾雅法拉', 0, 0);
  assert.equal(caster.range, 5.5);
  assert.equal(units.find(d => d.id === 'rb_op_kalts2').range, 5.9);
  assert.equal(units.find(d => d.id === 'rb_op_agoat2').range, 6);
  const target = add('猎狗pro', 5, 0, 'RED');
  w.stepTick();
  target.hp = 0;
  w.stepTick();
  assert.ok(caster.castUntil > w.tick);
  assert.equal(caster.x, 0);
});
test('爱国者提高两阶段攻击力，行军四连击仍按每击 52% 结算', () => {
  const { w, add } = skirmish();
  const u = add('爱国者', 0, 0);
  const target = add('士兵', 1.2, 0, 'RED');
  Object.assign(target, { hp: 50000, maxHp: 50000, def: 0, speed: 0, cd: 500 });
  assert.equal(u.atk, 1841);
  w.stepTick();
  assert.deepEqual(u.bossHits.map(h => h.scale), [0.52, 0.52, 0.52, 0.52]);
  for (let i = 0; i < 30; i++) w.stepTick();
  assert.equal(target.maxHp - target.hp, 4 * Math.round(1841 * 0.52));
  u.hp = 0;
  w.stepTick();
  assert.equal(u.atk, 2209);
});

test('爱国者重整结束 4 秒后向远程敌人投出首矛，后续冷却 20 秒', () => {
  const { w, add } = skirmish();
  const u = add('爱国者', 0, 0);
  u.hp = 0;
  w.stepTick();
  const first = u.recover + 40;
  assert.equal(u.nextSpear, first);
  while (w.tick < first - 1) w.stepTick();
  const target = add('维什戴尔', u.x + 5, u.y, 'RED');
  assert.equal(u.bossHits.length, 0);
  w.stepTick();
  assert.equal(u.bossHits[0].target, target.id);
  assert.equal(u.nextSpear, first + 200);
});
test('爱国者行军姿态双防翻倍，重整后保留强化后的基础抗性', () => {
  const { w, add } = skirmish();
  const u = add('爱国者', 0, 0);
  const hit = (type) => damage({ side: 'RED', atk: 500, x: u.x, y: u.y, traits: [] }, u, c, 1, type);
  assert.deepEqual([u.def, u.res], [224, 60]);
  assert.deepEqual([hit('PHYSICAL'), hit('ARTS'), hit('TRUE')], [276, 200, 500]);
  u.hp = 0;
  w.stepTick();
  assert.equal(u.stage, 2);
  for (let i = 0; i < 121; i++) w.stepTick();
  assert.equal(u.phaseName, '毁灭姿态');
  assert.deepEqual([u.def, u.res], [112, 30]);
  assert.deepEqual([hit('PHYSICAL'), hit('ARTS'), hit('TRUE')], [388, 350, 500]);
});
test('all six official sets use catalog IDs, never paths or chat presets', () => {
  assert.deepEqual(EMOTE_THEMES.map((th) => th.emotes.length), [6, 6, 6, 6, 6, 6]);
  for (const entry of EMOTE_CATALOG) {
    assert.equal(emoteInfo(entry.id), entry);
    assert.deepEqual(communication({ emote: entry.id, text: 'ignored' }), { emote: entry.id });
  }
  for (const emote of ['constructor', '../basic', '👍', null, { id: 1 }])
    assert.equal(communication({ emote }), undefined);
  assert.equal(communication({ phrase: 0 }), undefined);
  assert.equal([...communication({ text: '  ' + '你'.repeat(121) }).text].length, 120);
});

test('both core skins use their measured idle, attack and death set without changing objective stats', () => {
  const { structureSkins } = require('../data/rb_units_report.json');
  const cores = new RbWorld(c, {}).all.filter((u) => u.kind === 'boss');
  assert.deepEqual(cores.map((u) => [u.side, u.name, u.modelId, u.x]), [
    ['BLUE', '假想敌：胄', 'enemy_9013_acstmk', -34.5],
    ['RED', '假想敌：械', 'enemy_9029_acfnc', 34.5],
  ]);
  for (const u of cores) {
    const skin = structureSkins[u.side], prefix = u.side === 'BLUE' ? '' : 'A_';
    assert.equal(skin.modelId, u.modelId);
    assert.deepEqual([skin.idleClip, skin.attackClip, skin.dieClip], ['Idle', 'Attack', 'Die'].map((v) => prefix + v));
    assert.ok(skin.visualHeight > 3 && skin.visualHeight < 4.5 && Math.abs(skin.visualBase) < 0.25);
    assert.deepEqual([u.maxHp, u.damageType, u.atk, u.bonusAtkVsEliteOrBoss, u.interval], [2100000, 'TRUE', 1800, 2900, 6]);
    assert.deepEqual(u.pulse, { cooldownTicks: 180, radius: 1.8, extraTargets: 3, damageRatio: 0.4 });
  }
});

test('core burst deals true damage locally, with bounded targets and a separate cooldown', () => {
  const { w, add } = skirmish();
  const core = new RbWorld(c, {}).all[0];
  w.all.push(core);
  for (let i = 0; i < 6; i++)
    Object.assign(add('士兵', -27, i * 0.95 - 2.85, 'RED'), { hp: 5000, maxHp: 5000, def: 5000, res: 90, speed: 0 });
  w.tick = 179;
  w.stepTick();
  assert.ok(core.extraTargets.length > 0 && core.extraTargets.length <= 3);
  for (const target of w.all.filter((v) => v.side === 'RED')) {
    const loss = target.id === core.targetId ? 1800 : core.extraTargets.includes(target.id) ? 720 : 0;
    assert.equal(5000 - target.hp, loss);
  }
  assert.equal(core.pulseReady, 360);
  core.cd = 0;
  w.stepTick();
  assert.equal(core.extraTargets.length, 0);
});
test('stealth and detector radius, anti-air priority', () => {
  const { w, add } = skirmish();
  const attacker = add('弩手', 0, 0);
  const v = add('士兵', 1, 0, 'RED');
  v.traits = ['stealth'];
  const flyer = add('妖怪MKII', 2, 0, 'RED');
  w.stepTick();
  assert.equal(v.visible, false);
  assert.equal(attacker.targetId, flyer.id);
  attacker.trueSight = true;
  attacker.cd = 0;
  w.stepTick();
  assert.equal(v.visible, true);
  assert.equal(attacker.targetId, flyer.id);
});

test('crowded arrivals wait nearby and re-enter when space opens', () => {
  const { w, add } = skirmish();
  for (let i = 0; i < 220; i++) add('士兵', -43, 0);
  w.stepTick();
  const waiting = w.all.filter((u) => u.waiting);
  assert.ok(waiting.length > 0);
  assert.ok(w.all.every((u) => Math.abs(u.x + 43) < 5.1));
  w.all = [waiting[0]];
  for (let i = 0; i < 10; i++) w.stepTick();
  assert.equal(w.all[0].waiting, false);
});
test('warhead upgrade belongs to operations centre and requires both facilities', () => {
  const r = game(),
    p = r.players[0];
  p.funds = 1000;
  const upgrade = { type: M.C2S_START_UPGRADE, key: 'U' };
  assert.throws(() => r.act(p, upgrade));
  r.act(p, bay);
  r.act(p, academy);
  r.act(p, upgrade);
  step(r, 250);
  assert.equal(p.levels.U, 1);
});

import { skillPose } from '../public/rb/skillPose.js';
import { damage, heal, restore } from '../server/sim_rb/traits.js';
test('three taunt levels, visibility and range before taunt, collision independent of aggro', () => {
  const { w, add } = skirmish();
  assert.ok(units.every((u) => (u.id === 'enemy_10147_nsbomb' ? u.taunt === -1 : [0, 1].includes(u.taunt)) && !('blockCnt' in u)));
  const bow = add('弩手', 0, 0),
    close = add('士兵', 1, 0, 'RED'),
    guard = add('游击队盾卫', 2, 0, 'RED');
  assert.equal(close.taunt, 0);
  assert.equal(guard.taunt, 1);
  w.stepTick();
  assert.equal(bow.targetId, guard.id);
  bow.cd = 0;
  guard.traits = ['stealth'];
  w.stepTick();
  assert.equal(bow.targetId, close.id);
  bow.cd = 0;
  guard.traits = [];
  guard.x = 14;
  w.stepTick();
  assert.equal(bow.targetId, close.id);
});
test('RB attack and extended skill targeting respect the six and seven tile limits', () => {
  for (const u of units) {
    assert.ok(u.range <= 7 && (u.phaseRange ?? 0) <= 7 && (u.engine?.reach ?? 0) <= 7, u.id);
  }
  for (const [name, limit] of [['炮手', 6], ['炮击组长', 7], ['逻各斯', 7]]) {
    for (const x of [limit, limit + 0.01]) {
      const { w, add } = skirmish();
      const attacker = add(name, 0, 0);
      const target = add('士兵', x, 0, 'RED');
      if (attacker.casting) Object.assign(attacker, { castUntil: 20, effectAt: 0, castReady: 30 });
      w.stepTick();
      assert.equal(attacker.targetId === target.id, x === limit, name + ' at ' + x);
      if (name === '炮手' && x === limit) {
        assert.ok(w.attacks.length);
        target.x = limit + 0.01;
        w.stepTick();
        assert.equal(w.attacks.length, 0);
      }
    }
  }
});
test('admission, bounded stats, 29 operators have movement and authored clips', () => {
  const g = game();
  assert.ok(g.pool[5].every((u) => u.mergeable));
  assert.ok(g.pool[6].every((u) => !u.mergeable));
  const selected = units.filter((u) => u.eligible && (u.charId || u.tier >= 4));
  assert.equal(selected.filter((u) => u.charId).length, 29);
  assert.ok(
    selected.every(
      (u) =>
        u.eligible &&
        (u.charId
          ? u.reviewed && u.casting?.clip && u.casting.cycle > 0 && u.move
          : u.casting?.channelled || u.engine || u.native || u.adapted || u.leader || u.healOnly || u.pulseOnly ||
            (u.salvo?.count > 0 && u.salvo.cd > 0 && u.salvo.radius > 0) ||
            (u.chefAura?.radius > 0 && u.chefAura.haste > 0 && u.chefAura.res > 0)),
    ),
  );
  assert.deepEqual(
    selected
      .filter((u) => u.tier === 6 && u.charId)
      .map((u) => u.casting.type)
      .sort(),
    ['aglna2', 'closur', 'dawn', 'haruka', 'harvest', 'nearl2', 'oni', 'palsy', 'tide', 'yu'],
  );
  const { basePanels, overrides, calibration } = require('../data/rb_units_report.json');
  for (const u of units.filter((u) => u.eligible)) {
    const b = c.tierValuation.balance;
    const mechanism = b.mechanism[u.id] ?? b.mechanism[u.family];
    const tier = mechanism?.statTier ?? u.tier;
    const target = c.tierValuation.tierStatTargets[tier];
    const melee = u.melee;
    const role = mechanism?.statRole ?? basePanels[u.id].role;
    const life = ((melee && b.roleMultipliers['近战' + role]) || b.roleMultipliers[role])[0];
    const base =
      target.hp * b.hpMultiplier * life * target.multiplier * (melee ? b.meleeBonus.hp : 1) *
      (u.charId ? b.operatorHpMultiplier : 1) * (mechanism?.hp ?? 1) *
      (b.phaseHp[u.id] ?? b.phaseHp[u.family] ?? 1);
    // Verify both the calibrated base and the panel after the admin's explicit HP override.
    const hp = basePanels[u.id].hp;
    assert.ok(hp >= Math.round(base * (1 - b.curve.hp)) && hp <= Math.round(base * (1 + b.curve.hp)), u.id);
    const activeHp = branchPanel(calibration.byId[u.id].basis, u.role).hp;
    assert.equal(u.hp, overrides[u.id]?.hp ?? activeHp, u.id);
    if (['1092', '10078', '2003'].includes(u.family)) {
      assert.equal(u.windupTicks, Math.round(Math.min(1, u.bat / 5.167) * 27.67));
      assert.ok(Math.abs(u.attackSeconds - Math.min(5.167, u.bat)) < 1e-6);
    } else assert.ok(u.windupTicks >= 1 && u.windupTicks <= 4);
    assert.ok(basePanels[u.id].def <= b.defCaps[tier] && basePanels[u.id].res <= b.resCaps[tier]);
    if (u.id === 'rb_op_yu') {
      assert.deepEqual([u.def, u.res], [800, 72]);
      assert.deepEqual([u.def, u.res], [overrides[u.id].def, overrides[u.id].res]);
    } else assert.ok(u.def <= b.defCaps[tier] && u.res <= b.resCaps[tier]);
  }
});
test('取消单目标受疗上限，同步多来源完整入账，减疗与缺血量仍生效', () => {
  for (const maxHp of [1000, 4000, 9000]) {
    const v = { hp: 1, maxHp };
    assert.equal(restore(v, 800, 5), 800);
    assert.equal(restore(v, 150, 5, true), 150);
    v.antiHealUntil = 8;
    assert.equal(restore(v, 80, 6), 40);
    assert.equal(restore(v, 10000, 8), maxHp - 991);
    assert.equal(restore(v, 1, 8), 0);
    assert.equal(v.hp, maxHp);
  }
});
test('every reviewed skill enters a valid animation and resolves with finite state', () => {
  for (const d of units.filter((u) => u.reviewed)) {
    const w = new RbWorld(c, { 1: units });
    w.all = [];
    const spawn = (unitId, x, y, side) => {
      w.spawn({
        side,
        buffs: { hpMult: 100, atkMult: 1, defMult: 1, resFlatBonus: 0 },
        spawns: [{ unitId, x, y }],
      });
      return w.all.at(-1);
    };
    const hero = spawn(d.id, 0, 0, 'BLUE');
    const friend = spawn('enemy_1000_gopro_2', 0, 1, 'BLUE');
    friend.hp /= 2;
    const foe = spawn('enemy_1000_gopro_2', 1.1, 0, 'RED');
    foe.speed = 0;
    friend.speed = 0;
    w.stepTick();
    if (d.casting.initialSp == null && !d.casting.attackCost && !d.casting.reactive && !d.casting.channelled) assert.ok(skillPose(hero, w.tick)?.clip, d.name);
    const poses = new Set();
    const duration = d.casting.type === 'blaze2' ? 300 : d.casting.type === 'haruka' ? 510 : 440;
    for (let i = 0; i < duration; i++) {
      const pose = skillPose(hero, w.tick);
      if (pose) poses.add(pose.clip);
      if (hero.rooted) assert.equal(hero.moving, false, d.name);
      if (i === 32) {
        const replay = Object.assign(new RbWorld(c, { 1: units }), JSON.parse(JSON.stringify(w)));
        replay.stepTick();
        w.stepTick();
        assert.equal(replay.computeHash(), w.computeHash(), d.name);
      } else w.stepTick();
      assert.ok(
        w.all.every((u) => [u.hp, u.x, u.y].every(Number.isFinite)),
        d.name,
      );
    }
    assert.ok(poses.has(d.casting.clip), d.name + ' ' + [...poses].join('/'));
    if (d.casting.end) assert.ok(poses.has(d.casting.end), d.name);
    if (d.casting.ammo) assert.deepEqual([hero.rounds, hero.ammoMax], [0, d.casting.ammo], d.name);
  }
});

test('windup, launch, flight after source death and saved impact use the same tick', () => {
  const { w, add } = skirmish(1);
  const bow = add('弩手', 0, 0),
    target = add('士兵', 3, 0, 'RED');
  bow.speed = target.speed = 0;
  bow.range = 5;
  bow.windupTicks = 2;
  const hp = target.hp;
  w.stepTick();
  assert.equal(target.hp, hp);
  assert.equal(w.attacks[0].release, 3);
  w.stepTick();
  w.stepTick();
  assert.equal(w.attacks[0].flight, 2);
  assert.equal(target.hp, hp);
  w.all = [target];
  const replay = Object.assign(new RbWorld(c, { 1: units }), JSON.parse(JSON.stringify(w)));
  w.stepTick();
  replay.stepTick();
  assert.equal(target.hp, hp);
  w.stepTick();
  replay.stepTick();
  assert.ok(target.hp < hp);
  assert.equal(w.stats.summary(w.tick).damage, hp - target.hp);
  assert.equal(w.computeHash(), replay.computeHash());
});
test('elimination during windup cancels the shot', () => {
  const { w, add } = skirmish();
  const bow = add('弩手', 0, 0),
    target = add('士兵', 3, 0, 'RED');
  bow.range = 5;
  bow.windupTicks = 3;
  w.stepTick();
  bow.hp = 0;
  for (let i = 0; i < 10; i++) w.stepTick();
  assert.equal(target.hp, target.maxHp);
  assert.equal(w.attacks.length, 0);
});

import { normalMotion } from '../public/rb/skillPose.js';
import { existsSync } from 'node:fs';
test('a short swing finishes before the next attack and never overrides a skill', () => {
  const u = { shot: 10, cd: 20, interval: 30, attackSeconds: 0.7 };
  assert.equal(normalMotion(u, 12, false).elapsed, 0.2);
  assert.equal(normalMotion(u, 17, false), null);
  assert.equal(normalMotion({ ...u, pose: {} }, 12, false), null);
});
test('one skill-free ranged gun per side replaces the statue and four guards', () => {
  const room = game();
  const world = new RbWorld(room.c, room.pool);
  const guards = world.all.filter((v) => v.guard && v.kind === 'statue');
  assert.deepEqual(Object.keys(room.c.structuresBlue), ['boss', 'statue']);
  assert.equal(world.all.length, 12);
  assert.equal(world.all.filter((u) => u.kind === 'outpost').length, 2);
  assert.deepEqual(guards.map((u) => [u.kind, u.side, u.x, u.y]),
    [['statue', 'BLUE', -23.5, 0], ['statue', 'RED', 23.5, 0]]);
  for (const v of guards) {
    assert.equal(v.modelId, 'enemy_9017_achunt');
    assert.equal(v.name, '假想敌：铳');
    assert.ok(v.hp >= 70000 && v.def > 0 && v.res > 0 && v.range > 7);
    assert.ok(v.antiAir && v.trueSight && v.immuneDebuffs);
    assert.ok(!v.native && !v.engine && !v.casting && !v.leader && !v.traits.length);
    assert.equal(v.interval, 11);
  }
  world.stepTick();
  assert.ok(guards.every((v) => !v.hidden));
  assert.equal(world.all[0].range, 10);
  const { w, add } = skirmish();
  const guard = guards[0];
  w.all.push(guard);
  const target = add('士兵', guard.x + 9, guard.y, 'RED');
  Object.assign(target, { speed: 0, air: true, traits: ['stealth'] });
  w.stepTick();
  assert.equal(guard.shot, undefined);
  target.x = guard.x + 3;
  const full = target.hp;
  for (let i = 0; i < 20; i++) w.stepTick();
  assert.ok(target.hp < full);
});
test('RB defenders keep 50% faster attacks with 75% gun penetration and true base hits', () => {
  for (const [kind, seconds, shots, tier, atk] of [
    ['statue', 1.6, [1, 12, 22, 33], 1, 1300],
    ['boss', 0.9, [1, 7, 13, 19], 1, 1800],
    ['boss', 0.9, [1, 7, 13, 19], 4, 2900],
  ]) {
    const { w, add } = skirmish();
    const defender = new RbWorld(c, {}).all.find((u) => u.kind === kind && u.side === 'BLUE');
    assert.equal(defender.atkIntervalSec, seconds / 1.5);
    assert.equal(defender.damageType, kind === 'statue' ? 'PHYSICAL' : 'TRUE');
    if (kind === 'statue') assert.equal(defender.ignoreDefPct, 0.75);
    w.all.push(defender);
    const target = add('士兵', defender.x + 4, 0, 'RED');
    Object.assign(target, { tier, hp: 50000, maxHp: 50000, def: 1600, res: 90, role: null, speed: 0, cd: 100 });
    const fired = [], losses = [];
    while (w.tick < shots.at(-1)) {
      const hp = target.hp;
      w.stepTick();
      if (defender.shot === w.tick) fired.push(w.tick);
      if (hp !== target.hp) losses.push(hp - target.hp);
    }
    assert.deepEqual(fired, shots, kind);
    // The gun's fourth projectile is still winding up on the last tick.
    const expected = kind === 'statue' ? atk - target.def * 0.25 : atk;
    assert.deepEqual(losses, Array(kind === 'statue' ? 3 : 4).fill(expected), kind);
  }
});
test('gun rejects control, native debuffs, binding, elemental buildup and DoT while taking normal damage', () => {
  const { w, add } = skirmish();
  const gun = new RbWorld(c, {}).all[1];
  w.all.push(gun);
  const foe = add('士兵', gun.x + 1, 0, 'RED');
  Object.assign(foe, { atk: 300, traits: ['slowOnHit', 'stunOnHit'], leader: '1510', cd: 1 });
  for (let i = 0; i < 2; i++) attack(w, foe, gun, 1, false);
  assert.ok(gun.hp < gun.maxHp);
  const before = gun.hp;
  for (const element of ['neural', 'erosion', 'burn', 'apoptosis']) applyElement(w, gun, element, 5000, foe);
  damage(foe, gun, c, 1, 'ARTS', true);
  assert.equal(gun.hp, before);
  for (const type of ['bind', 'punch', 'ignite', 'frost', 'refusal', 'vortex', 'snow']) {
    const caster = { ...foe, casting: { type, active: 20, cooldown: 60, interval: 1, targets: 1, scale: 1 },
      extraTargets: [] };
    begin(caster, 1, gun);
    skillHit(caster, gun, [gun], [gun], 1, c);
  }
  for (const key of ['stun', 'cold', 'frozen', 'slow', 'gauges', 'defDown', 'sunder', 'eroded',
    'elementUntil', 'burnRes', 'bleed', 'bound', 'tow', 'timed']) assert.ok(!gun[key], key);
});
test('destroyed gun summons one allied Fin at its position, awards the opponents once and ends building credit', () => {
  const host = game();
  host.history = [{ spawnTick: 150 }];
  host.tick = 150;
  host.quorum = 1;
  const w = new RbWorld(c, {}, 1);
  w.tick = 149;
  const gun = w.all.find((u) => u.side === 'RED' && u.kind === 'statue');
  const a = { side: 'BLUE', ownerId: 1, unitId: 'a', atk: 500000, traits: [] };
  damage(a, gun, c, 1, 'TRUE');
  w.stepTick();
  assert.deepEqual(w.events, [{ event: 'STATUE_DESTROYED', side: 'RED', tick: 150 }]);
  host.report(0, w.events[0]);
  host.report(0, w.events[0]);
  assert.deepEqual(host.players.map((p) => p.funds), [800, 800, 800, 200, 200, 200]);
  const [fin] = w.all.filter((u) => u.patrol);
  assert.equal(fin.maxHp, 90000);
  assert.deepEqual([fin.modelId, fin.side, fin.x, fin.y], ['enemy_9037_aceel', gun.side, gun.x, gun.y]);
  assert.ok(!fin.kind && fin.minion);
  damage(a, fin, c, 1, 'TRUE');
  w.stepTick();
  assert.equal(w.events.length, 1);
  assert.ok(!w.all.some((u) => u.patrol));
  assert.equal(w.stats.structures.get(1).damage, gun.maxHp);
  assert.equal(w.stats.summary(w.tick).damage, gun.maxHp + fin.maxHp);
});
test('both patrols reverse at the 4/5 boundary and stay inside even under forced movement', () => {
  const w = new RbWorld(c, {});
  for (const u of w.all) if (u.kind === 'statue') u.hp = 0;
  w.stepTick();
  const fins = w.all.filter((u) => u.patrol);
  assert.equal(fins.length, 2);
  for (let i = 0; i < 800; i++) {
    w.stepTick();
    for (const u of fins) {
      const x = u.side === 'BLUE' ? -u.x : u.x;
      assert.ok(x >= 9.6 && x <= 48 && Math.abs(u.y) <= 7);
      assert.ok(Math.abs(u.x - u.prevX) <= u.speed / c.sim.tickRateHz + 1e-9);
      if (x === 9.6) u.reachedFront = true;
      if (x >= 47) u.reachedHome = true;
    }
  }
  for (const u of fins) {
    assert.ok(u.reachedFront && u.reachedHome);
    u.warp = { x: 0, y: 0 };
  }
  w.stepTick();
  for (const u of fins) assert.ok(Math.abs(u.x) >= 9.6);
});
test('Fin ignores a nearby enemy outside its range, attacks inside, cancels windup and resumes the route', () => {
  const { w, add } = skirmish();
  const gun = new RbWorld(c, {}).all[1];
  gun.hp = 0;
  w.all.push(gun);
  w.stepTick();
  const fin = w.all.find((v) => v.patrol);
  const target = add('士兵', gun.x, 2, 'RED');
  Object.assign(target, { speed: 0, hp: 3000, maxHp: 3000 });
  for (let i = 0; i < 6; i++) w.stepTick();
  assert.ok(fin.x > gun.x && fin.y === 0 && !fin.shot);
  target.x = fin.x;
  target.y = 1.5;
  const stop = fin.x;
  w.stepTick();
  assert.equal(fin.targetId, target.id);
  assert.equal(fin.x, stop);
  target.y = 2;
  for (let i = 0; i < 6; i++) w.stepTick();
  assert.ok(fin.x > stop && fin.y === 0 && !fin.targetId);
  assert.equal(target.hp, target.maxHp);
  target.x = fin.x;
  target.y = 1.5;
  for (let i = 0; i < 6; i++) w.stepTick();
  assert.ok(target.hp < target.maxHp && !fin.moving);
});
test('collision sizes, multi-target armor and portrait coverage', () => {
  const { w, add } = skirmish();
  const mech = add('R-11突击动力装甲', 0, 0);
  const small = add('遮天面包机', -1.5, 0);
  assert.ok(mech.radius > small.radius && mech.visualHeight > small.visualHeight * 2);
  for (let i = -2; i <= 2; i++) add('士兵', 1, i, 'RED');
  w.stepTick();
  assert.equal(new Set([mech.targetId, ...mech.extraTargets]).size, 4);
  for (const d of [
    ...units,
    ...[...Object.values(require('../data/rb_operator_overrides.json').structureSkins).slice(0, 2),
      c.structuresBlue.statue.modelId, c.patrol.modelId].map((id) => ({ id })),
  ]) {
    assert.ok(
      existsSync(
        'public/assets/' + (d.charId ? 'char/avatar/' + d.charId : 'local/rb/faces/' + d.id) + '.png',
      ),
      d.name || d.id,
    );
  }
});

test('fog uses live allied circles, melee minimum, permanent plot ownership and visible picks only', () => {
  for (const side of ['BLUE', 'RED']) {
    const fog = new FogOfWar(side, c.map);
    const w = new RbWorld(c, {});
    const enemy = { side: side === 'BLUE' ? 'RED' : 'BLUE', x: 1.4, y: 0, radius: 0.4, id: 100, hp: 10 };
    const ally = { side, x: 0, y: 0, radius: 0.4, id: 101, hp: 10, range: 0.8 };
    w.all.push(ally, enemy);
    fog.update(w);
    assert.equal(sightRadius(ally), 5);
    for (const range of [undefined, 0, 1.8, 5, 6.5, 8])
      assert.equal(sightRadius({ range }), Math.max(5, range || 0));
    assert.equal(fog.pick(enemy), enemy.id);
    assert.equal(fog.point(3, 4), true);
    assert.ok(!fog.point(5.001, 0));
    assert.equal(fog.units.size, 11);
    for (const u of w.all.filter((v) => v.kind)) {
      assert.equal(fog.units.has(u.id), u.side === side || u.kind === 'treasure');
      assert.equal(fog.point(u.x, u.y), u.side === side || u.kind === 'treasure');
    }
    for (const flags of [{ hp: 0 }, { dead: true }, { waiting: true }]) {
      w.all[w.all.indexOf(ally)] = { ...ally, ...flags };
      w.tick++;
      fog.update(w);
      assert.equal(fog.pick(enemy), undefined);
      w.all[w.all.length - 2] = ally;
    }
    ally.range = 100;
    enemy.visible = false;
    w.tick++;
    fog.update(w);
    assert.ok(fog.point(enemy.x, enemy.y) && !fog.units.has(enemy.id));
    for (const p of layoutPlots(c.map.plot)) {
      const own = p.flip === (side === 'RED');
      for (const x of [p.left, p.left + 0.5, p.left + 1.5, p.originX, p.cx, p.originX + p.cols])
        for (const y of [p.originY, p.cz, p.originY + p.rows]) assert.equal(fog.point(x, y), own);
    }
    ally.hp = 0;
    w.all = [ally];
    w.tick++;
    fog.update(w);
    for (const p of layoutPlots(c.map.plot)) assert.equal(fog.point(p.cx, p.cz), p.flip === (side === 'RED'));
  }
});

test('plot deltas, roster changes and replay never send opponent plots, combat replay and fog stay independent', () => {
  const host = game();
  const mail = host.players.map(() => []);
  for (const p of host.players) {
    host.seats[p.slot] = { name: 'P' + p.slot, ws: { readyState: 1, send: (data) => mail[p.slot].push(JSON.parse(data)) } };
    p.funds = 1000;
    host.act(p, { type: M.C2S_DRAW_UNIT, col: p.slot, row: 0 });
    host.act(p, { type: M.C2S_BUILD_PYLON, col: -2, row: 7 });
    host.act(p, bay);
    host.act(p, academy);
  }
  host.start(0);
  while (host.tick < 5) host.step();
  host.act(host.players[1], { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: host.players[1].plotUnits[0].id });
  while (host.tick < 160) host.step();
  host.vacate(2, 0);
  const worlds = [];
  for (const slot of [0, 4]) {
    host.sync(slot);
    const side = host.players[slot].side;
    const messages = mail[slot];
    const deltas = messages.filter((m) => m.type === M.S2C_TEAMMATE_PLOT_SYNC);
    assert.deepEqual(deltas.map((m) => m.slot), side === 'BLUE' ? [0, 1, 2, 1, 0] : [3, 4, 5]);
    if (side === 'BLUE') {
      assert.equal(deltas.at(-2).plotUnits[0].locked, true);
      assert.deepEqual(deltas.at(-1).nukes.sources, [1, 3]);
    }
    const snapshots = messages.filter((m) => [M.S2C_ROSTER, M.S2C_RECONNECT_REPLAY_LOG].includes(m.type));
    assert.equal(snapshots.length, 3);
    for (const snapshot of snapshots) {
      for (const p of snapshot.players.filter(Boolean)) {
        if (p.side === side) {
          assert.ok(p.plotUnits.length && p.pylons.length);
          assert.deepEqual(p.engineeringBay, { col: -2, row: 0 });
          assert.deepEqual(p.ghostAcademy, { col: -2, row: 2 });
        } else {
          for (const key of ['plotUnits', 'pylons', 'engineeringBay', 'ghostAcademy', 'levels', 'queue'])
            assert.ok(!(key in p));
        }
      }
    }
    const log = snapshots.at(-1);
    assert.ok(log.history[0].blueWave.spawns.length && log.history[0].redWave.spawns.length);
    const w = new RbWorld(log.c, log.pool, log.self.id);
    for (const packet of log.history) w.enqueue(packet);
    const fog = new FogOfWar(side, c.map);
    while (w.tick < log.tick) {
      if (w.tick === 145) for (const u of w.all) if (u.guard) u.hp = 0;
      w.stepTick();
      const hash = w.computeHash();
      fog.update(w);
      assert.equal(w.computeHash(), hash);
    }
    const fin = w.all.find((u) => u.side === side && u.patrol);
    assert.equal(fog.pick(fin), fin.id);
    worlds.push(w.computeHash());
  }
  assert.equal(worlds[0], worlds[1]);
});

test('all six islands occupy one southern row and mirror across the lane centre', () => {
  assert.equal(c.rules.mode, '3v3');
  assert.equal(c.rules.teamSize, 3);
  const { plot, xBounds, yBounds, corridor, barrierZones } = c.map;
  const south = barrierZones.find((zone) => zone.id === 'south_separator');
  assert.deepEqual(south.yBounds, [corridor.walkableYBounds[1], 11]);
  assert.deepEqual([plot.cols, plot.rows, plot.borderPaddingTiles], [10, 8, 1]);
  const plots = [...plot.bluePlots, ...plot.redPlots];
  assert.deepEqual(plots.map((p) => p.slot), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(plots.map((p) => p.originX), [-44, -28, -12, 36, 20, 4]);
  const border = plot.borderPaddingTiles;
  for (const p of plots) {
    const x = p.originX, y = p.originY;
    assert.equal(y, south.yBounds[1]);
    assert.ok(x - plot.facilityCols - border >= xBounds[0] && x + plot.cols + border <= xBounds[1]);
    assert.ok(y - border > corridor.walkableYBounds[1] && y + plot.rows + border <= yBounds[1]);
    const mirror = plots[(p.slot + 3) % 6];
    assert.equal(x + mirror.originX + plot.cols - plot.facilityCols, 0);
    assert.equal(y, mirror.originY);
  }
});

test('six mirrored 12×8 decks have 16 left workshop cells and 80 separate soldier cells each', () => {
  const plots = layoutPlots(c.map.plot).sort((a, b) => a.cx - b.cx);
  for (const [i, p] of plots.entries()) {
    assert.deepEqual([p.width, p.rows, p.cx, p.cz], [12, 8, -40 + 16 * i, 15]);
    if (i) assert.equal(p.left - plots[i - 1].left - p.width, 4);
    for (let row = 0; row < 8; row++) for (let j = -1; j <= 12; j++) {
      const pt = plotCell(p, p.left + j + 0.5, p.originY + row + 0.5);
      assert.equal(pt.workshop, j === 0 || j === 1);
      assert.equal(pt.inside, j >= 2 && j < 12);
      assert.equal(pt.col, pt.inside && p.flip ? 11 - j : j - 2);
      assert.equal(pt.row, row);
    }
  }
});

test('普通相机比瞄准相机低一档，横屏最窄端保留至少 24 个完整格', () => {
  for (const aspect of [0.45, 0.8, 1, 1.78, 2.4, 3.5, 6]) {
    const frame = (span, aiming) => cameraFrame(c.map, 900 * aspect, 900, 0, 0, span, aiming);
    const aim = frame(AIM_SPAN, true);
    const full = frame(1e5);
    assert.equal(AIM_SPAN, 17);
    if (aspect >= 1) assert.ok(full.height * aspect / (1 + Math.tan(13 * Math.PI / 180) * 0.55947 / 0.82904) >= 25 - 1e-6);
    assert.ok(full.height < aim.height);
    assert.ok(Math.abs(full.height * ZOOM_STEP - aim.height) < 1e-6);
    assert.equal(frame(aim.span).height, full.height);
    assert.equal(frame(aim.span, true).height, aim.height);
  }
});

test('opening views include the lane and home island, zoom stays inside the fog overlay', () => {
  const plots = layoutPlots(c.map.plot);
  for (const [w, h] of [[1366, 556], [568, 174], [320, 324]]) {
    // Project ground points using the same 26 degree perspective and tilt as RbScene3D.
    function visible(frame, x, z) {
      const distance = frame.height / (2 * Math.tan(13 * Math.PI / 180));
      const half = frame.height / 2 * (1 - (z - frame.z) * 0.55947 / distance);
      assert.ok(Math.abs(x - frame.x) < half * w / h && Math.abs(z - frame.z) * 0.82904 < half,
        `${w}×${h} clips (${x}, ${z})`);
    }
    for (const sign of [-1, 1]) {
      const full = cameraFrame(c.map, w, h, sign * 50, sign * 21, 200);
      const slope = Math.tan(13 * Math.PI / 180) * 0.55947;
      assert.ok(full.height <= 29.001 && full.height * w / h <= 80.001);
      assert.ok(full.z - full.height / (2 * (0.82904 - slope)) > c.map.yBounds[0] - 8);
      assert.ok(full.z + full.height / (2 * (0.82904 + slope)) < c.map.yBounds[1] + 8);
      assert.ok(Math.abs(full.x) + full.height * w / h * 0.82904 / (2 * (0.82904 - slope)) < 70);
    }
    const home = cameraFrame(c.map, w, h, 0, 15, 11);
    assert.ok(cameraFrame(c.map, w, h, 0, 15, 11 * 1.14).height > home.height);
    for (const plot of plots) {
      const start = cameraFrame(c.map, w, h, ...openingView(plot));
      visible(start, plot.cx, 0);
      visible(start, plot.cx, plot.cz);
      // The back row now needs a pan or the dedicated island shortcut.
      const frame = cameraFrame(c.map, w, h, plot.cx, plot.cz, 200);
      visible(frame, plot.left, plot.cz);
      for (const edge of [-1, 1]) visible(frame, plot.cx + edge * 6, plot.cz + 5);
    }
  }
});

test('sparse human-only 1v1, 1v2, 2v2, 2v3 and 3v3 rotate by occupied seat with no phantom income or plots', () => {
  for (const [blue, red] of [
    [[2], [5]], [[1], [3, 5]], [[0, 2], [4, 5]], [[1, 2], [3, 4, 5]], [[0, 1, 2], [3, 4, 5]],
  ]) {
    const r = game(), original = r.players.slice();
    const occupied = [...blue, ...red], plots = new Set();
    r.bot = () => assert.fail('no implicit bots');
    for (const i of occupied) {
      r.seats[i] = { name: 'P' + i, ws: { readyState: 1, send(data) {
        const packet = JSON.parse(data);
        if (packet.type === M.S2C_TEAMMATE_PLOT_SYNC) {
          assert.equal(original[packet.slot].side, original[i].side);
          plots.add(packet.slot);
        }
      } } };
      r.act(r.players[i], { type: M.C2S_DRAW_UNIT, col: 0, row: 0 });
    }
    r.start(0);
    assert.deepEqual(r.activeBlue, blue);
    assert.deepEqual(r.activeRed, red);
    while (r.history.length < 7) r.step();
    assert.deepEqual([...plots], occupied);
    for (const p of original) {
      if (occupied.includes(p.slot)) assert.ok(p.funds > 0);
      else {
        assert.equal(r.players[p.slot], null);
        assert.equal(p.funds, c.economy.startingCrystals);
        assert.throws(() => r.act(p, { type: M.C2S_DRAW_UNIT, col: 1, row: 1 }));
      }
    }
    for (const { wave, blueWave, redWave } of r.history) {
      assert.equal(blueWave.ownerId, blue[wave % blue.length] + 1);
      assert.equal(redWave.ownerId, red[wave % red.length] + 1);
      assert.equal(blueWave.spawns.length + redWave.spawns.length, 2);
    }
  }
});

test('only explicitly added bots train units and take turns, leaving removes a seat without replacement', () => {
  const r = game();
  r.seats[2] = {};
  assert.throws(() => r.start(0));
  r.bots.add(3);
  r.bots.add(5);
  r.start(0);
  while (r.tick < 450) r.step();
  assert.deepEqual(r.history.map((p) => p.redWave.ownerId), [4, 6]);
  assert.ok(r.history.every((p) => p.redWave.spawns.length));
  r.vacate(2, 0);
  while (r.tick < 750) r.step();
  assert.equal(r.history.at(-1).blueWave, null);
  assert.equal(r.players[2], null);
});

test('structure contribution counts actual hostile HP only, including guards, core and commander damage', () => {
  const w = new RbWorld(c, {}, 1);
  const target = (kind, side = 'RED') => w.all.find((u) => u.kind === kind && u.side === side);
  const a = { side: 'BLUE', ownerId: 1, unitId: 'a', traits: [], atk: 58 };
  assert.equal(w.stats.structurePercent(1), 0);
  damage(a, target('boss'), c, 1, 'TRUE');
  assert.equal(w.stats.structurePercent(1), 100);
  const tower = target('statue');
  tower.hp = 42;
  damage({ ...a, ownerId: 3 }, tower, c, 1, 'TRUE');
  damage(a, target('statue', 'BLUE'), c, 1, 'TRUE');
  assert.deepEqual([1, 2, 3].map((id) => w.stats.structurePercent(id)), [58, 0, 42]);
  const guard = target('boss');
  guard.hitShield = 1;
  damage(a, guard, c, 1, 'ARTS');
  assert.equal(w.stats.structures.get(1).damage, 58);
  damage(a, guard, c, 1, 'TRUE');
  assert.equal(w.stats.structures.get(1).damage, 116);
  const statue = target('statue');
  statue.hp = statue.maxHp;
  w.detonate({ ownerId: 2, side: 'BLUE', level: 0, x: statue.x, y: statue.y });
  assert.ok(w.stats.structures.get(2).damage >= 330);
  assert.equal(w.stats.summary(10).damage, 116);
});

test('local unit records merge duplicates, count effective healing, split damage types, credit summons and reset by wave', () => {
  const { w, add } = skirmish(1);
  const a = add('士兵', 1, 1), b = add('士兵', 2, 2);
  const bow = add('弩手', 3, 1), ally = add('弩手', 4, 1, 'BLUE', 2);
  const foe = add('弩手', 5, 1, 'RED');
  Object.assign(foe, { hp: 10000, maxHp: 10000, def: 0, res: 0 });
  const strike = (u, amount, type) => {
    u.atk = amount;
    damage(u, foe, c, 1, type);
  };
  strike(a, 30, 'PHYSICAL');
  strike(b, 10, 'ARTS');
  strike(inheritCredit({ ...bow, unitId: 'token' }, a), 20, 'TRUE');
  strike(ally, 300, 'TRUE');
  strike(bow, 40, 'TRUE');
  damage(foe, a, c, 0.05, 'TRUE');
  ally.hp = ally.maxHp - 7;
  restore(ally, 1000, 10, true, bow);
  restore(ally, 1000, 10, true, bow);
  restore(a, 1000, 10, true, ally);
  const { damage: total, healing, rows } = w.stats.summary(20);
  assert.equal(total, 100);
  assert.equal(healing, 7);
  assert.deepEqual(rows.map((r) => [r.unitId, r.percent, r.dps, r.hps]), [[a.unitId, 60, 30, 0], [bow.unitId, 40, 20, 3.5]]);
  assert.deepEqual(rows[0].types, { PHYSICAL: 30, ARTS: 10, TRUE: 20, ELEMENT: 0 });
  w.stats.beginWave(21);
  applyElement(w, foe, 'burn', 5000, bow);
  const current = w.stats.summary(30, true);
  assert.ok(current.damage > 0);
  assert.equal(current.damage, current.rows[0].types.ELEMENT);
  assert.equal(w.stats.summary(30).damage, 100 + current.damage);
  assert.equal(current.healing, 0);
});

test('the three brood projectiles keep their summoner after it leaves play', () => {
  const { w, add } = skirmish(1);
  const parent = add('枯朽萃聚使徒', 0, 0);
  w.stepTick();
  const seeds = w.all.filter((u) => u.seed);
  assert.equal(seeds.length, 3);
  assert.ok(seeds.every((u) => u.atk === Math.round(parent.atk * 0.6)));
  w.all = seeds;
  const target = add('士兵', 1, 0, 'RED');
  target.hp = target.maxHp = 10000;
  target.speed = 0;
  for (let i = 0; i < 10; i++) w.stepTick();
  const result = w.stats.summary(w.tick);
  assert.ok(result.damage > 0);
  assert.equal(result.damage, target.maxHp - target.hp);
  assert.deepEqual(result.rows.map((r) => r.unitId), [parent.unitId]);
});

test('replay from authoritative waves reconstructs local statistics without changing the hash', () => {
  const pool = { 1: units.filter((d) => ['弩手', '士兵'].includes(d.name)) };
  function replay(id) {
    const w = new RbWorld(c, pool, id);
    const wave = (side, ownerId, x) => ({
      side, ownerId, buffs: { atkMult: 1, hpMult: 10, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId: pool[1].find((d) => d.name === '弩手').id, x, y: 0 }],
    });
    for (const spawnTick of [1, 70])
      w.enqueue({ spawnTick, blueWave: wave('BLUE', 2, -1), redWave: wave('RED', 4, 1) });
    while (w.tick < 120) w.stepTick();
    return w;
  }
  const first = replay(2), second = replay(2), idle = replay(1);
  assert.equal(first.computeHash(), idle.computeHash());
  assert.equal(idle.stats.summary(120).damage, 0);
  for (const scope of [false, true]) {
    assert.ok(first.stats.summary(120, scope).damage > 0);
    assert.deepEqual(first.stats.summary(120, scope), second.stats.summary(120, scope));
  }
});

test('lobby persists independent avatar, outfit and motion preferences', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) };
  const profile = { avatarId: 'skin:char_017_huang_as_1', illustration: 'char_003_kalts_sale_14', live: false };
  saveProfile(storage, profile);
  assert.deepEqual(readProfile(storage), profile);
  assert.equal(avatarUrl(profile.avatarId), '/assets/char/skin_avatar/char_017_huang_as_1.png');
  assert.equal(avatarUrl('../x'), '/assets/char/avatar/char_003_kalts.png');
  saveProfile(storage, { ...profile, live: true });
  assert.equal(readProfile(storage).live, true);
});
﻿
test('基地墙边 64 名浮空单位下方站满双方地面部队，全部落地后 128 人恢复前进', () => {
  const w = { all: [], c, tick: 1 };
  const [left, right] = c.map.corridor.walkableXBounds, [low, high] = c.map.corridor.walkableYBounds;
  function body(x, y, side) {
    const u = { x, y, prevX: x, prevY: y, id: w.all.length + 1, side, radius: 0.39, range: 4, hp: 100 };
    w.all.push(u);
    return u;
  }
  for (let i = 0; i < 64; i++) {
    const u = body(left + 0.39 + (i % 8) * 1.56, low + 0.39 + Math.floor(i / 8) * 1.56, 'BLUE');
    assert.ok(levitate(w, { x: u.x, y: u.y, side: 'RED' }, u, 25));
  }
  separate(w);
  for (const u of w.all.slice()) body(u.x, u.y, u.id % 2 ? 'BLUE' : 'RED');
  w.tick += 25;
  for (const u of w.all) advanceElevation(w, u);
  separate(w);
  const start = w.all.map((u) => u.x);
  for (let t = 0; t < 60; t++) {
    w.tick++;
    for (const u of w.all) Object.assign(u, { prevX: u.x, prevY: u.y, rooted: false, moving: true, dx: 0.1, dy: 0 });
    separate(w);
    for (const u of w.all) {
      assert.ok(!u.waiting && !u.air);
      assert.ok(u.x >= left + u.radius && u.x <= right - u.radius && u.y >= low + u.radius && u.y <= high - u.radius);
    }
  }
  assert.equal(w.all.filter((u, i) => u.x > start[i] + 1).length, 128);
});

test('无 squeezing 标记的异阵营重叠能逐步退出，不能穿入新阻挡', () => {
  const make = (id, x, side) => ({ id, x, y: 0, prevX: x, prevY: 0, hp: 10, side, radius: 0.4, range: 4 });
  const u = make(1, 0, 'BLUE'), foe = make(2, -0.1, 'RED'), wall = make(3, 1.2, 'RED');
  foe.rooted = wall.rooted = true;
  const w = { all: [u, foe, wall], c, tick: 0 };
  for (let i = 0; i < 16; i++) {
    const before = Math.hypot(u.x - foe.x, u.y);
    if (before >= 0.8 - 1e-9) break;
    Object.assign(u, { prevX: u.x, prevY: u.y, moving: true, dx: 0.1, dy: 0 });
    separate(w);
    assert.ok(Math.hypot(u.x - foe.x, u.y) > before);
    assert.ok(Math.hypot(u.x - wall.x, u.y) >= 0.8 - 1e-9);
    w.tick++;
  }
  assert.ok(Math.hypot(u.x - foe.x, u.y) >= 0.8 - 1e-9);
});

test('定向邀请拒绝、排队排除、接受及队伍与全体交流', (t) => {
  const join = gatewayClients(t);
  const host = join(), other = join(), peer = join(null, null, { lobby: true });
  peer.command(M.C2S_PRESENCE, { name: 'Aurora' });
  const online = () => {
    host.command(M.C2S_LIST_PLAYERS);
    return host.last(M.S2C_PLAYERS).players;
  };
  const [{ id }] = online();
  peer.command(M.C2S_QUICK_MATCH, { enabled: true });
  assert.deepEqual(online(), []);
  peer.command(M.C2S_QUICK_MATCH, { enabled: false });
  const seat = { slot: 3, playerId: id };
  host.command(M.C2S_INVITE, seat);
  assert.deepEqual(online(), []);
  peer.command(M.C2S_RESPOND, { id: peer.last(M.S2C_INVITE).id, accept: false });
  assert.equal(online().length, 1);
  other.command(M.C2S_INVITE, seat);
  peer.command(M.C2S_RESPOND, { id: peer.last(M.S2C_INVITE).id, accept: true });
  const red = join(peer.last(M.S2C_ENTER_ROOM).token);
  assert.equal(red.last(M.S2C_ROOM_STATE).slot, 3);
  for (const ws of [other, red]) ws.command(M.C2S_TOGGLE_READY);
  host.command(M.C2S_START_MATCH);
  for (const invalid of [{ phrase: 2 }, { emote: '👍' }, { emote: '../unknown' }])
    host.command(M.C2S_COMMUNICATE, invalid);
  assert.equal(other.last(M.S2C_COMMUNICATE), undefined);
  const emote = 'autochess_battle_happy';
  host.command(M.C2S_COMMUNICATE, { emote, team: true });
  assert.equal(other.last(M.S2C_COMMUNICATE).emote, emote);
  assert.equal(host.last(M.S2C_COMMUNICATE).emote, emote);
  assert.equal(red.last(M.S2C_COMMUNICATE), undefined);
  red.command(M.C2S_COMMUNICATE, { emote, team: false });
  assert.equal(host.last(M.S2C_COMMUNICATE).team, false);
  assert.equal(other.last(M.S2C_COMMUNICATE).slot, 3);
  assert.equal(red.last(M.S2C_COMMUNICATE).emote, emote);
  other.command(M.C2S_COMMUNICATE, { text: ' hi ', team: false });
  assert.equal(red.last(M.S2C_COMMUNICATE).text, 'hi');
});
