import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import c from '../data/rb_config.json' with { type: 'json' };
import units from '../data/rb_units_all.json' with { type: 'json' };
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { actionInterval } from '../server/sim_rb/nativeEnemy.js';
import { finalDeployment } from '../server/sim_rb/finale.js';
import { buildWaveSpawnSnapshot } from '../server/sim_rb/spawnWave.js';
import { damage } from '../server/sim_rb/traits.js';
import { occupiesSpace } from '../server/sim_rb/collision.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';
import { BUY_RESERVES, MAX_UNIT_RANGE, tacticalAt } from '../shared/rb_rules.js';
import { inspectPlot, layoutPlots } from '../public/rb/plotLayout.js';
import { combatPose } from '../public/rb/skillPose.js';
import { readSkeleton } from './rb-geometry.mjs';

const room = (seed = 72) => new WaveSyncHost({ ...c, legacyCasual: true }, units, seed);
const buffs = { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 };
const step = (w, n) => { for (let i = 0; i < n; i++) w.stepTick(); };
const plots = layoutPlots(c.map.plot);
function put(r, p, d, col, row, locked = false) {
  const u = { id: ++r.serial, unitId: d.id, ownerId: p.id, col, row, locked };
  p.plotUnits.push(u);
  return u;
}

test('v12 每局 0–2 格，全员布局一致且引用独立、可重放、只在士兵区，医疗和盾牌偏前，敌方不可见', () => {
  assert.equal(RB_PROTOCOL_VERSION, 37);
  const seen = new Set(), types = new Set();
  for (let i = 1; i <= 32; i++) {
    const r = room(i), count = r.players[0].tacticalTiles.length;
    seen.add(count);
    const again = room(i);
    const layouts = r.players.map((p) => p.tacticalTiles);
    assert.equal(new Set(layouts).size, r.players.length);
    assert.equal(new Set(layouts.flat()).size, count * r.players.length);
    for (const p of r.players) {
      const tiles = p.tacticalTiles;
      assert.deepEqual(tiles, again.players[p.slot].tacticalTiles);
      assert.equal(tiles.length, count);
      assert.deepEqual(tiles, layouts[0]);
      assert.equal(new Set(tiles.map((a) => a.col + 10 * a.row)).size, count);
      for (const { col, row, type } of tiles) {
        types.add(type);
        assert.ok(col >= 0 && col < 10 && row >= 0 && row < 8);
        if (type === 'medical' || type === 'shield') assert.ok(col >= 5);
      }
    }
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
  assert.deepEqual([...types].sort(), ['aim', 'medical', 'originium', 'shield', 'speed']);
  const r = room();
  r.bots = new Set([0, 1, 3]);
  r.start(0);
  assert.deepEqual(r.roster('BLUE').players[1].tacticalTiles, r.players[1].tacticalTiles);
  assert.equal(r.roster('RED').players[1].tacticalTiles, undefined);
});

test('重连还原地块、锁定出兵快照和预留档位，战斗回放哈希一致', () => {
  const r = room();
  let packet;
  r.seats[0] = { ws: { readyState: 1, send(data) { packet = JSON.parse(data); } } };
  r.bots.add(3);
  r.start(0);
  const p = r.players[0];
  p.tacticalTiles = [{ col: 0, row: 0, type: 'medical' }];
  p.levels.B = 1;
  p.engineeringBay = { col: -2, row: 0 };
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'B', reserve: 600 });
  p.funds = 600 + c.economy.drawUnitCost;
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'B', value: true });
  assert.equal(p.funds, 600);
  assert.equal(r.defs[p.plotUnits[0].unitId].tier, 1);
  while (r.tick < 250) r.step();
  r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: p.plotUnits[0].id, col: 1, row: 1 });
  r.sync(0);
  assert.equal(packet.self.autoBuyReserve, 600);
  assert.deepEqual(packet.self.tacticalTiles, p.tacticalTiles);
  assert.equal(packet.history[0].blueWave.spawns[0].tactical, 'medical');
  const live = new RbWorld(c, r.pool), replay = new RbWorld(packet.c, packet.pool, 1);
  for (const m of r.history) live.enqueue(m);
  for (const m of packet.history) replay.enqueue(m);
  step(live, r.tick);
  step(replay, packet.tick);
  assert.equal(live.computeHash(), replay.computeHash());
});

test('快速排序按职能和阶位排，蓝右红左，保护锁和地块，保留 B/M 和档位', () => {
  const r = room();
  for (const slot of [0, 3]) {
    const p = r.players[slot];
    Object.assign(p, { autoBuy: true, autoBuyReserve: 400, autoMerge: 5, autoMergeTier: 5,
      tacticalTiles: [{ col: 9, row: 3, type: 'speed' }, { col: 9, row: 4, type: 'shield' }] });
    const anchor = put(r, p, r.pool[1][0], 9, 3);
    const lock = put(r, p, r.pool[1][1], 9, 2, true);
    const order = ['坦克', '突击', '输出', '辅助', '治疗'];
    const defs = Object.values(r.defs);
    const moving = order.flatMap((role) => {
      const group = defs.filter((d) => d.role === role).sort((a, b) => b.tier - a.tier);
      const top = group.find((d) => d.tier < 6);
      return [top, ...Array(7).fill(group.at(-1))];
    }).reverse().map((d, i) => put(r, p, d, i % 8, Math.floor(i / 8)));
    assert.throws(() => r.act(p, { type: M.C2S_QUICK_SORT, slot: 2 }));
    r.act(p, { type: M.C2S_QUICK_SORT });
    assert.deepEqual([p.autoBuy, p.autoMerge, p.autoBuyReserve, p.autoMergeTier], [true, 5, 400, 5]);
    assert.deepEqual([anchor.col, anchor.row, lock.col, lock.row], [9, 3, 9, 2]);
    assert.ok(moving.every((u) => !tacticalAt(p, u.col, u.row)));
    assert.equal(new Set(p.plotUnits.map((u) => u.row * 10 + u.col)).size, p.plotUnits.length);
    const wave = buildWaveSpawnSnapshot(p, c, r.rng);
    // Within a tied tier, the earlier placement keeps priority.
    moving.sort((a, b) => {
      const x = r.defs[a.unitId], y = r.defs[b.unitId];
      return order.indexOf(x.role) - order.indexOf(y.role) || y.tier - x.tier || a.id - b.id;
    });
    const front = moving.map((u) => wave.spawns[p.plotUnits.indexOf(u)].x);
    for (let i = 1; i < front.length; i++)
      assert.ok(slot ? front[i] >= front[i - 1] : front[i] <= front[i - 1]);
    assert.ok(new Set(front).size >= 5);
    const snapshot = structuredClone(p.plotUnits);
    r.act(p, { type: M.C2S_QUICK_SORT });
    assert.deepEqual(p.plotUnits, snapshot);
  }
});

test('快速排序不满一列也严格分职能，蓝方从右往左，红方从左往右', () => {
  const r = room();
  for (const slot of [0, 3]) {
    const p = r.players[slot];
    p.tacticalTiles = [];
    const groups = ['坦克', '突击', '输出', '辅助', '治疗'].map((role, row) => {
      const d = Object.values(r.defs).find((v) => v.role === role && v.tier < 6);
      return [put(r, p, d, 0, row), put(r, p, d, 1, row)];
    });
    r.act(p, { type: M.C2S_QUICK_SORT });
    const wave = buildWaveSpawnSnapshot(p, c, r.rng);
    groups.forEach((pair, i) => {
      assert.deepEqual(pair.map((u) => u.col), [9 - i, 9 - i]);
      if (i) assert.equal(wave.spawns[i * 2].x - wave.spawns[i * 2 - 2].x, slot ? 1 : -1);
    });
  }
});

test('列不足时优先保留前排分列，满盘压紧，锁定与地块均不移动', () => {
  const r = room(), p = r.players[0];
  p.tacticalTiles = [{ col: 8, row: 1, type: 'speed' }, { col: 9, row: 4, type: 'shield' }];
  const fixed = [];
  const d = r.pool[1][0];
  for (let col = 0; col < 8; col++)
    for (let row = 0; row < 8; row++) fixed.push(put(r, p, d, col, row, true));
  fixed.push(put(r, p, d, 8, 1));
  const before = structuredClone(fixed);
  const spots = [8, 9].flatMap((col) => Array.from({ length: 8 }, (_, row) => ({ col, row })))
    .filter(({ col, row }) => !tacticalAt(p, col, row));
  const add = (role) => {
    const { col, row } = spots.shift();
    return put(r, p, Object.values(r.defs).find((v) => v.role === role && v.tier < 6), col, row);
  };
  const [output, assault, tank] = ['输出', '突击', '坦克'].map(add);
  r.act(p, { type: M.C2S_QUICK_SORT });
  assert.deepEqual([tank.col, assault.col, output.col], [9, 8, 8]);
  for (const col of [8, 9]) for (let row = 0; row < 8; row++) {
    if (!tacticalAt(p, col, row) && !p.plotUnits.some((v) => v.col === col && v.row === row)) put(r, p, d, col, row);
  }
  r.act(p, { type: M.C2S_QUICK_SORT });
  assert.deepEqual(fixed, before);
  assert.equal(p.plotUnits.length, 79);
  assert.equal(new Set(p.plotUnits.map((u) => u.row * 10 + u.col)).size, 79);
  assert.ok(!p.plotUnits.some((u) => u.col === 9 && u.row === 4));
});

test('B 五档只限制自动购买，恰好留足时成交，降档立即续买，混合和越界报文被拒绝', () => {
  assert.deepEqual(BUY_RESERVES, [0, 200, 400, 600, 800]);
  for (const reserve of BUY_RESERVES) {
    const r = room(), p = r.players[0], cost = c.economy.drawUnitCost;
    const set = (m) => r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'B', ...m });
    assert.equal(p.autoBuyReserve, 0);
    assert.throws(() => set({ reserve }));
    p.levels.B = 1;
    p.engineeringBay = { col: -2, row: 0 };
    for (const bad of [-1, 100, 1000, '400', null]) assert.throws(() => set({ reserve: bad }));
    assert.throws(() => set({ reserve, value: true }));
    set({ reserve });
    assert.equal(p.autoBuy, false);
    p.funds = reserve + cost - 1;
    set({ value: true });
    assert.equal(p.plotUnits.length, 0);
    p.funds++;
    assert.ok(r.automate(p));
    assert.equal(p.plotUnits.length, 1);
    assert.equal(p.funds, reserve);
    if (reserve) {
      r.act(p, { type: M.C2S_DRAW_UNIT, col: 2, row: 1 });
      p.funds = reserve;
      set({ reserve: 0 });
      assert.equal(p.funds, 0);
      assert.ok(p.autoBuy);
    }
  }
});

test('VI 双向拖换均拦截，手动与自动合成选择最近普通空格，无空位不消耗材料', () => {
  for (const auto of [false, true]) {
    const r = room(), p = r.players[0];
    p.tacticalTiles = [{ col: 3, row: 2, type: 'aim' }, { col: 4, row: 2, type: 'speed' }];
    const a = put(r, p, r.pool[5][0], 3, 2), b = put(r, p, r.pool[5][0], 4, 2);
    put(r, p, r.pool[5][1], 6, 2);
    put(r, p, r.pool[5][2], 7, 2);
    if (auto) {
      p.autoMerge = 6;
      p.levels.M = 1;
      assert.ok(r.automate(p));
    } else {
      r.act(p, { type: M.C2S_REQUEST_MERGE, a: a.id, b: b.id });
      const index = p.offer.options.findIndex((d) => d.tier === 6);
      r.act(p, { type: M.C2S_CONFIRM_MERGE, index });
    }
    assert.deepEqual(p.plotUnits.map((u) => r.defs[u.unitId].tier), [5, 5, 6]);
    assert.deepEqual(p.plotUnits.slice(0, 2).map((u) => u.col), [6, 7]);
    const six = p.plotUnits[2];
    assert.deepEqual([six.col, six.row], [3, 1]);
    const move = (u, col, row) => r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: u.id, col, row });
    assert.throws(() => move(six, 3, 2));
    const other = put(r, p, r.pool[1][0], 4, 2);
    assert.throws(() => move(other, 3, 1));
    assert.throws(() => move(six, 4, 2));
    move(other, 5, 1);
    move(six, 5, 1);
    assert.deepEqual([six.col, other.col], [5, 3]);
    r.act(p, { type: M.C2S_QUICK_SORT });
    assert.ok(!tacticalAt(p, six.col, six.row));
  }
  const r = room(), p = r.players[0];
  p.tacticalTiles = [{ col: 0, row: 0, type: 'aim' }, { col: 1, row: 0, type: 'speed' }];
  p.tacticalTiles.push({ col: 2, row: 0, type: 'speed' }, { col: 3, row: 0, type: 'shield' });
  for (let i = 0; i < 80; i++) put(r, p, r.pool[i < 4 ? 5 : 1][0], i % 10, Math.floor(i / 10), i >= 4);
  p.autoMerge = 6;
  p.levels.M = 1;
  assert.equal(r.automate(p), false);
  r.act(p, { type: M.C2S_REQUEST_MERGE, a: 1, b: 2 });
  const index = p.offer.options.findIndex((d) => d.tier === 6);
  assert.throws(() => r.act(p, { type: M.C2S_CONFIRM_MERGE, index }), /普通空格/);
  assert.equal(p.plotUnits.length, 80);
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  r.bot(p);
  assert.ok(p.plotUnits.every((u) => r.defs[u.unitId].tier !== 6));
  assert.equal(p.plotUnits.length, 80);
});

test('本人及队友可读空地块，有棋子时走详情卡，镜像敌方不可读', () => {
  const r = room();
  for (const slot of [0, 3]) {
    const self = r.players[slot], g = { self, slot, players: r.players, world: {} };
    for (const p of r.players) {
      p.tacticalTiles = [{ col: 2, row: 1, type: 'medical' }];
      p.plotUnits = [];
      const plot = plots[p.slot], point = { x: plot.originX + (plot.flip ? 7 : 2) + 0.5, y: plot.originY + 1.5 };
      const ally = p.side === self.side;
      assert.deepEqual(inspectPlot(g, plots, point), ally ? { slot: p.slot, key: 'tile', col: 2, row: 1 } : null);
      const u = put(r, p, r.pool[1][0], 2, 1);
      assert.deepEqual(inspectPlot(g, plots, point), ally && p !== self ? { slot: p.slot, key: 'unit', id: u.id } : null);
    }
  }
});

const soldier = { id: 'fixture', role: '突击', hp: 1000, atk: 100, def: 0, res: 0, bat: 2, tier: 1,
  speed: 1, bodyRadius: 0.25, range: 1, damageType: 'PHYSICAL', targetMask: 'GROUND', traits: [] };
function arena(d = soldier) {
  const w = new RbWorld(c, { 1: [d] });
  w.all = [];
  const add = (tactical, x = 0, side = 'BLUE') => {
    w.spawn({ side, buffs, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId: d.id, x, y: 0, tactical }] });
    return w.all.at(-1);
  };
  return { w, add };
}

test('医疗与源石按出兵后整秒结算，源石双攻、加速、盾牌乘算及 VI 防御性过滤', () => {
  const { w, add } = arena();
  const medic = add('medical'), ore = add('originium', 2), fast = add('speed', 4), tank = add('shield', 6);
  assert.equal(fast.speed, 1.2);
  assert.equal(ore.atk, 115);
  assert.equal(actionInterval(ore), 17);
  medic.hp = 500;
  step(w, 9);
  assert.deepEqual([medic.hp, ore.hp], [500, 1000]);
  step(w, 1);
  assert.deepEqual([medic.hp, ore.hp], [530, 985]);
  step(w, 10);
  assert.deepEqual([medic.hp, ore.hp], [560, 970]);
  const foe = { ...soldier, side: 'RED', x: tank.x, y: tank.y, atk: 1000 };
  tank.physicalDR = 0.9;
  damage(foe, tank, c);
  assert.equal(tank.hp, 915);
  damage(foe, tank, c, 1, 'TRUE');
  assert.equal(tank.hp, 65);
  for (const type of ['medical', 'shield', 'aim', 'speed', 'originium']) {
    const six = arena({ ...soldier, tier: 6 }).add(type);
    assert.deepEqual([six.tactical, six.tilePulse, six.atk, six.range, six.speed], [undefined, undefined, 100, 1, 1]);
  }
});

test('瞄准同时提升近战和 7 格远程的索敌与起手复核，额外出兵每个副本继承', () => {
  for (const range of [1, MAX_UNIT_RANGE]) for (const bonus of [false, true]) {
    const { w, add } = arena({ ...soldier, range, speed: 0 });
    const u = add(bonus ? 'aim' : null), enemy = add(null, range + 0.45, 'RED');
    enemy.cd = 999;
    step(w, 18);
    assert.equal(u.range, range + (bonus ? 0.5 : 0));
    assert.equal(enemy.hp < enemy.maxHp, bonus);
  }
  const r = room(), p = r.players[0];
  const u = put(r, p, r.pool[1][0], 1, 1);
  Object.assign(p, { randomSpawnUnlocked: true, randomSpawnTargetPlotUnitId: u.id,
    tacticalTiles: [{ col: 1, row: 1, type: 'aim' }] });
  const wave = buildWaveSpawnSnapshot(p, c, r.rng);
  u.col = 0;
  const w = new RbWorld(c, r.pool);
  w.all = [];
  w.spawn(wave);
  assert.ok(w.all.length >= 3);
  assert.ok(w.all.every((v) => v.range === r.defs[u.unitId].range + 0.5));
});

test('无胄盟弩手组长固定驻守，生命为铳的 40%，不释放便符，决战清场', () => {
  assert.equal(c.charm, undefined);
  assert.equal(c.outpost.idleClip, 'Idle');
  assert.ok(existsSync('public' + c.outpost.skel.replace('.skel', '.png')));
  assert.ok(readSkeleton(c.outpost.skel).findAnimation(c.outpost.idleClip));
  const w = new RbWorld(c, {}), posts = w.all.filter((u) => u.kind === 'outpost');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].x, -posts[1].x);
  for (const u of posts) {
    assert.equal(u.hp, 72800);
    assert.equal(u.hp, c.structuresBlue.statue.hp * 0.4);
    assert.equal(u.idleClip, 'Idle');
    assert.ok(Math.abs(u.x) < Math.abs(c.structuresBlue.statue.position[0]));
    assert.equal(occupiesSpace(u), false);
  }
  assert.deepEqual([c.outpost.def, c.outpost.res], [200, 30]);
  for (const k of ['intervalSec', 'speedBonus', 'haste', 'durationSec']) assert.equal(c.outpost[k], undefined);
  const serial = w.serial;
  for (let i = 0; i < 5; i++) {
    step(w, 15 * c.sim.tickRateHz);
    assert.equal(w.serial, serial);
    assert.ok(!w.all.some((u) => u.charm));
    for (const post of posts) {
      assert.equal(post.shot, undefined);
      assert.equal(combatPose(post, w.tick), null);
    }
  }
  assert.equal(posts[0].x, c.outpost.position[0]);
  w.enqueue({ type: M.S2C_FINALE, spawnTick: w.tick + 1, waves: [], tieSide: 'RED' });
  step(w, 1);
  assert.deepEqual(w.all, []);
});

test('前哨可受击，击破里程碑按阵营全员发放 300，重复上报只结一次', () => {
  const r = room(), wire = [];
  for (const slot of [0, 1, 2, 3, 4, 5])
    r.seats[slot] = { ws: { readyState: 1, send(s) { if (slot === 0) wire.push(JSON.parse(s)); } } };
  r.start(0);
  while (r.tick < 151) r.step();
  const w = new RbWorld(c, {});
  const post = w.all.find((u) => u.kind === 'outpost' && u.side === 'RED');
  w.tick = 150;
  damage({ ...soldier, side: 'BLUE', atk: 100000 }, post, c);
  step(w, 1);
  const [event] = w.events;
  assert.equal(event.event, 'OUTPOST_DESTROYED');
  const before = r.players.map((p) => p.funds);
  for (const slot of [0, 1, 2, 0]) r.report(slot, event);
  assert.deepEqual(r.players.map((p, i) => p.funds - before[i]), [300, 300, 300, 0, 0, 0]);
  assert.equal(wire.filter((m) => m.event === event.event && m.bounty === 300).length, 1);
  assert.equal(wire.at(-2).patch.funds, r.players[0].funds);
});

test('前哨及友军不减免外部物法伤害，经过不加移速与攻速', () => {
  const { w, add } = arena({ ...soldier, speed: 0 });
  const post = new RbWorld(c, {}).all.find((u) => u.kind === 'outpost' && u.side === 'BLUE');
  w.all.push(post);
  const ally = add(null, post.x + 1);
  step(w, 1);
  assert.equal(actionInterval(ally), 20);
  assert.equal(ally.postSpeed, undefined);
  assert.equal(ally.postUntil, undefined);
  const src = { ...soldier, x: post.x + 1.6, y: 0, side: 'RED' };
  damage(src, ally, c, 1, 'ARTS');
  assert.equal(ally.hp, 900);
  assert.equal(c.outpost.reduction, undefined);
  damage(src, post, c, 1, 'ARTS');
  assert.equal(post.hp, post.maxHp - 70);
  damage(src, ally, c);
  assert.equal(ally.hp, 800);
  damage(src, ally, c, 1, 'TRUE');
  assert.equal(ally.hp, 700);
  src.x = post.x + 1.1;
  damage(src, ally, c, 1, 'ARTS');
  assert.equal(ally.hp, 600);
  ally.y = src.y = 1;
  damage(src, ally, c);
  assert.equal(ally.hp, 500);
  step(w, 150);
  assert.equal(actionInterval(ally), 20);
});

test('拆除只改变本站收入与占用，保留冷却、首座记录和资金，拒绝越权与重复请求', () => {
  const r = room(), p = r.players[0], other = r.players[1], site = { col: -1, row: 7 };
  const build = { type: M.C2S_BUILD_PYLON, ...site };
  const remove = { type: M.C2S_DEMOLISH_PYLON, ...site };
  r.act(p, build);
  const end = p.cooldowns.tower;
  const funds = p.funds;
  assert.throws(() => r.act(other, remove));
  assert.throws(() => r.act(p, { ...remove, slot: 1 }));
  r.act(p, remove);
  assert.equal(p.pylons.length, 0);
  assert.equal(p.funds, funds);
  assert.equal(p.cooldowns.tower, end);
  assert.throws(() => r.act(p, remove));
  assert.throws(() => r.act(p, build));
  for (let i = 0; i < end; i++) r.advance();
  assert.equal(p.funds, other.funds);
  r.act(p, build);
  assert.equal(other.funds - p.funds, c.economy.pylon.cost);
});

test('无胄盟前哨固定在原位，六格内每 18 帧发射真实弩箭并结算护甲', () => {
  const { w, add } = arena({ ...soldier, speed: 0, role: '输出', def: 200, hp: 10000 });
  const p = new RbWorld(c, {}).all.find((u) => u.kind === 'outpost');
  assert.equal(p.modelId, 'enemy_1179_aruarw_2');
  assert.ok(existsSync('public/assets/local/rb/faces/' + p.modelId + '.png'));
  assert.ok(readSkeleton(p.skel).findAnimation(p.attackClip));
  assert.deepEqual([p.range, p.atk, p.interval], [6, c.structuresBlue.statue.atk * 0.6, 18]);
  const v = add(null, p.x + 6.01, 'RED'), shots = [];
  v.traits = [...v.traits, 'stealth'];
  w.all.push(p);
  w.onLaunch = (u, target, kind) => shots.push([w.tick, kind, target.id]);
  step(w, 30);
  assert.equal(p.shot, undefined);
  assert.equal(v.visible, false);
  assert.equal(p.trueSight, true);
  assert.equal(p.trueSightRadiusTiles, 6);
  v.x = p.x + 6;
  step(w, 36);
  assert.deepEqual(shots, [[35, 'arrow', v.id], [53, 'arrow', v.id]]);
  assert.equal(v.hp, v.maxHp - 2 * (780 - 200));
  assert.deepEqual([p.x, p.y], [-12.75, 0]);
  const red = new RbWorld(c, {}).all.find((u) => u.kind === 'outpost' && u.side === 'RED');
  assert.deepEqual([red.x, red.y, red.trueSight, red.trueSightRadiusTiles], [12.75, 0, true, 6]);
});

test('批 C · 观战席只占己方设施区一格，互斥、扣费、禁拆和出售', () => {
  const r = room(), p = r.players[0], site = { col: -1, row: 7 };
  const build = { type: M.C2S_BUILD_BENCH, ...site };
  const remove = { type: M.C2S_DEMOLISH_BENCH, ...site };
  assert.deepEqual(c.economy.bench, { maxCount: 2, cost: 400, cooldownSec: 180, cooldownTicks: 1800 });
  p.funds = 399;
  assert.throws(() => r.act(p, build), /资金不足/);
  p.funds = 2000;
  for (const patch of [{ col: 0 }, { col: -3 }, { row: 8 }, { row: -1 }, { col: -1.5 }, { row: '0' }, { slot: 1 }])
    assert.throws(() => r.act(p, { ...build, ...patch }));
  r.act(p, build);
  assert.deepEqual(p.benches, [site]);
  assert.equal(p.funds, 1600);
  assert.throws(() => r.act(p, build));
  assert.throws(() => r.act(p, { ...site, type: M.C2S_BUILD_PYLON }));
  assert.throws(() => r.act(r.players[1], remove));
  for (const [key, row] of [['engineeringBay', 0], ['ghostAcademy', 2]]) {
    const cmd = { type: M.C2S_BUILD_TECH, key, col: -2 };
    assert.throws(() => r.act(p, { ...cmd, row: 6 }));
    r.act(p, { ...cmd, row });
    assert.throws(() => r.act(p, { ...build, row: row + 1 }));
  }
  r.act(p, { type: M.C2S_BUILD_PYLON, col: -1, row: 4 });
  assert.throws(() => r.act(p, { ...build, row: 4 }));
  const u = put(r, p, r.pool[6][0], 3, 2);
  const move = { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: u.id, ...site };
  assert.throws(() => r.act(r.players[1], move));
  assert.throws(() => r.act(p, { ...move, row: 4 }));
  r.act(p, move);
  assert.throws(() => r.act(p, remove), /先移走/);
  r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: u.id });
  assert.equal(u.locked, true);
  const sell = { type: M.C2S_SELL_PLOT_UNIT, plotUnitId: u.id };
  assert.throws(() => r.act(p, sell), /解除协议/);
  p.levels.R = 1;
  r.act(p, sell);
  const funds = p.funds;
  r.act(p, remove);
  assert.equal(p.funds, funds);
  assert.deepEqual(p.benches, []);
  assert.throws(() => r.act(p, remove));
});

test('观战席允许 V、VI 阶双向交换，保留场上名额限制', () => {
  const r = room(), p = r.players[0];
  p.benches = [{ col: -1, row: 1 }];
  const reserve = put(r, p, r.pool[5][0], -1, 1);
  const low = put(r, p, r.pool[4][0], 0, 0);
  const top = put(r, p, r.pool[6][0], 1, 0);
  const move = (v, col, row) => r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: v.id, col, row });
  assert.throws(() => move(low, -1, 1), /仅可放置/);
  move(top, -1, 1);
  assert.equal(reserve.col, 1);
  r.tick = p.cooldowns.bench;
  move(top, 1, 0);
  r.tick = p.cooldowns.bench;
  const group = r.pool[5].slice(0, 4).map((d, i) => put(r, p, d, i, 3));
  assert.throws(() => move(reserve, 5, 2), /V 阶已达上限/);
  assert.throws(() => move(top, -1, 1), /V 阶已达上限/);
  move(reserve, 0, 3);
  assert.equal(group[0].col, -1);
});

test('批 C · V 手选同阶保留指定落位，待命 VI 释放名额，自动合成只取 VI，双向互换不受上限阻断', () => {
  for (let seed = 1; seed <= 32; seed++) {
    const r = room(seed), p = r.players[0];
    p.tacticalTiles = [{ col: 2, row: 0, type: 'aim' }];
    p.funds = 800;
    for (const col of [-1, -2]) r.act(p, { type: M.C2S_BUILD_BENCH, col, row: 1 });
    const first = put(r, p, r.pool[6][0], 0, 0);
    const move = (u, col, row) => r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: u.id, col, row });
    move(first, -1, 1);
    move(first, -2, 1);
    assert.throws(() => move(first, 2, 0), /战术地块/);
    move(first, 1, 0);
    assert.equal(p.cooldowns.bench, 1800);
    assert.throws(() => move(first, -1, 1), /180 秒/);
    r.tick = p.cooldowns.bench;
    move(first, -1, 1);
    r.tick = p.cooldowns.bench;
    p.randomSpawnUnlocked = true;
    assert.throws(() => r.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: first.id }));
    assert.deepEqual(buildWaveSpawnSnapshot(p, c, r.rng).spawns, []);
    assert.deepEqual(finalDeployment([p], c, r.rng).waves[0].spawns, []);
    const fifths = r.pool[5].slice(0, 4).map((d, col) => put(r, p, d, col, 2));
    move(fifths[0], -2, 1);
    assert.equal(buildWaveSpawnSnapshot(p, c, r.rng).spawns.length, 3);
    r.tick = p.cooldowns.bench;
    move(fifths[0], 0, 2);
    r.tick = p.cooldowns.bench;
    const ask = { type: M.C2S_REQUEST_MERGE, a: fifths[1].id, b: fifths[0].id };
    r.act(p, ask);
    const index = p.offer.options.findIndex((o) => o.tier === 5);
    const choice = p.offer.options[index];
    r.act(p, { type: M.C2S_CONFIRM_MERGE, index });
    assert.equal(p.plotUnits.length, 4);
    const v = p.plotUnits.at(-1);
    assert.deepEqual([v.unitId, v.col, v.row], [choice.unitId, 1, 2]);
    put(r, p, r.pool[5][0], 0, 3);
    p.autoMerge = 6;
    p.levels.M = 1;
    assert.ok(r.automate(p));
    const second = p.plotUnits.at(-1);
    const activeCol = second.col;
    assert.equal(r.defs[second.unitId].tier, 6);
    assert.equal(buildWaveSpawnSnapshot(p, c, r.rng).spawns.length, 3);
    const before = structuredClone(p.plotUnits);
    assert.throws(() => move(first, 4, 3), /直接拖到/);
    assert.deepEqual(p.plotUnits, before);
    move(first, second.col, second.row);
    assert.deepEqual([first.col, second.col], [activeCol, -1]);
    assert.throws(() => move(first, -1, 1), /180 秒/);
    assert.throws(() => move(first, -2, 1), /180 秒/);
    move(second, -2, 1);
    r.tick += 1799;
    assert.throws(() => move(second, first.col, first.row), /还需 1 秒/);
    move(second, -1, 1);
    r.tick++;
    move(first, -1, 1);
    assert.deepEqual(p.plotUnits, before);
    r.tick = p.cooldowns.bench;
    move(second, -2, 1);
    move(first, -2, 1);
    assert.deepEqual([first.col, second.col], [-2, -1]);
    r.act(p, { type: M.C2S_QUICK_SORT });
    assert.deepEqual([first.col, second.col], [-2, -1]);
  }
});

test('批 C · 待命 VI 不阻塞第 80 格，自动补位与全量、增量重连保持身份及锁定，仅队友可见', () => {
  const r = room(), p = r.players[0], mail = [[], [], [], []];
  for (const slot of [0, 1, 3])
    r.seats[slot] = { ws: { readyState: 1, send: (s) => mail[slot].push(JSON.parse(s)) } };
  r.start(0);
  p.funds = 400 + c.economy.drawUnitCost;
  r.act(p, { type: M.C2S_BUILD_BENCH, col: -1, row: 1 });
  const v = put(r, p, r.pool[6][0], 0, 0, true);
  const backup = put(r, p, r.pool[6][1], -1, 1, true);
  p.tacticalTiles = [];
  r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: v.id, col: -1, row: 1 });
  assert.equal(backup.col, 0);
  for (let i = 1; i < 80; i++) if (i !== 9) put(r, p, r.pool[1][0], i % 10, Math.floor(i / 10), true);
  p.autoBuy = true;
  p.levels.B = 1;
  r.step();
  assert.equal(p.plotUnits.length, 81);
  assert.equal(buildWaveSpawnSnapshot(p, c, r.rng).spawns.length, 80);
  r.sendPlot(p);
  const check = (snapshot) => {
    assert.deepEqual(snapshot.benches, p.benches);
    assert.equal(snapshot.cooldowns.bench, 1800);
    assert.deepEqual(snapshot.plotUnits.find((u) => u.id === v.id), v);
  };
  check(mail[0].find((m) => m.type === M.S2C_SYNC_STATE && m.self).self);
  check(mail[1].at(-1));
  assert.ok(!mail[3].some((m) => m.type === M.S2C_TEAMMATE_PLOT_SYNC));
  r.step();
  for (const resume of [undefined, { id: r.matchId, tick: r.tick, slot: 0 }]) {
    r.sync(0, resume);
    const packet = mail[0].at(-1);
    assert.equal(packet.after, resume?.tick);
    check(packet.self);
    check(packet.players[0]);
  }
  r.sync(3);
  assert.equal(mail[3].at(-1).players[0].benches, undefined);
});

test('批 E · 学徒阵亡按有效治疗记账，范围内每名存活友军只结算一次', () => {
  const w = new RbWorld(c, units, 1), fx = [], hits = [];
  const id = 'enemy_10156_mncrer';
  w.all = [];
  w.spawn({ side: 'BLUE', ownerId: 1, buffs, spawns: [
    { unitId: id, x: 0, y: 0 },
    ...[1.2, -1, 2.3].map((x) => ({ unitId: 'enemy_1002_nsabr', x, y: 0 })),
  ] });
  w.spawn({ side: 'RED', ownerId: 4, buffs, spawns: [{ unitId: 'enemy_1002_nsabr', x: 0, y: 1 }] });
  const [u, a, b, far, foe] = w.all;
  for (const v of w.all) v.x += 4; // 5.2 - 4 rounds above 1.2.
  assert.deepEqual([u.tier, u.role], [1, '坦克']);
  for (const v of w.all) Object.assign(v, { hp: 100, maxHp: 5000, speed: 0, cd: 100 });
  b.maxHp = 130;
  w.onNativeFx = (k, p) => fx.push([k, p.kind, p.r]);
  w.onLaunch = (s, t, k) => hits.push([s.id, t.id, k]);
  damage(foe, u, c, 10, 'TRUE');
  step(w, 2);
  assert.ok(!w.all.includes(u));
  assert.deepEqual([a.hp, b.hp, far.hp, foe.hp], [100 + u.atk * 5, 130, 100, 100]);
  assert.deepEqual(fx, [['explode', 'heal', 1.2]]);
  assert.deepEqual(hits, [[u.id, a.id, 'heal'], [u.id, b.id, 'heal']]);
  assert.equal(w.stats.match.get(id).healing, u.atk * 5 + 30);
  assert.equal(w.stats.waveOwners.get(1).healing, u.atk * 5 + 30);
});

test('批 E · 小八界仅按每两击反击，圈外不受影响', () => {
  const w = new RbWorld(c, units);
  w.all = [];
  w.spawn({ side: 'BLUE', ownerId: 1, buffs, spawns: [{ unitId: 'enemy_2125_dylnpp', x: 0, y: 0 }] });
  w.spawn({ side: 'RED', ownerId: 4, buffs, spawns: [2, 3.5, 4.6].map((x) => ({ unitId: 'enemy_1002_nsabr', x, y: 0 })) });
  const [u, a, b, far] = w.all;
  for (const v of w.all) Object.assign(v, { speed: 0, hp: 5000, maxHp: 5000, cd: 100 });
  assert.deepEqual([u.role, u.tier, u.air], ['坦克', 3, true]);
  assert.ok(u.atk >= 150 && u.range <= 2.4);
  for (let i = 1; i <= 4; i++) {
    const hp = [a.hp, b.hp];
    damage(a, u, c, 1, 'TRUE');
    step(w, 1);
    assert.equal(a.hp < hp[0] && b.hp < hp[1], i % 2 === 0);
    assert.equal(u.received, i % 2);
    assert.equal(far.hp, 5000);
  }
  let pulses = 0;
  w.onNativeFx = (kind, p) => { if (kind === 'scorchBurst' && p.r === 3.5) pulses++; };
  for (let i = 0; i < 5; i++) damage(a, u, c, 1, 'TRUE');
  step(w, 1);
  assert.equal(pulses, 2);
  assert.equal(u.received, 1);
});

test('批 E · 首次留位后合成第二名 VI，再替换启动全席冷却，拆建不能刷新', () => {
  const r = room(), p = r.players[0], site = { col: -1, row: 1 };
  p.funds = 1200;
  p.tacticalTiles = [];
  const build = { type: M.C2S_BUILD_BENCH, ...site };
  r.act(p, build);
  const u = put(r, p, r.pool[6][0], 1, 1);
  const move = (v, to) => r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: v.id, col: to.col, row: to.row });
  move(u, site);
  assert.equal(p.cooldowns.bench, 0);
  const [a, b] = r.pool[5].slice(0, 4).map((d, col) => put(r, p, d, col, 2));
  r.act(p, { type: M.C2S_REQUEST_MERGE, a: a.id, b: b.id });
  r.act(p, { type: M.C2S_CONFIRM_MERGE, index: p.offer.options.findIndex((o) => o.tier === 6) });
  const other = p.plotUnits.find((v) => v !== u && r.defs[v.unitId].tier === 6);
  assert.equal(r.defs[other.unitId].tier, 6);
  r.tick = 123;
  move(u, other);
  assert.equal(p.cooldowns.bench, 1923);
  p.levels.R = 1;
  r.act(p, { type: M.C2S_SELL_PLOT_UNIT, plotUnitId: other.id });
  r.act(p, { type: M.C2S_DEMOLISH_BENCH, ...site });
  r.act(p, build);
  r.tick += 91;
  assert.throws(() => move(u, site), (err) => err.params.seconds === 171 && /171 秒/.test(err.message));
  assert.ok(u.col >= 0);
});

test('批 E · 普通艾雅法拉仅保留 IV 阶，V 阶仅保留纯烬', () => {
  assert.deepEqual(units.filter((d) => d.name.endsWith('艾雅法拉')).map((d) => [d.id, d.tier]),
    [['rb_op_amgoat', 4], ['rb_op_agoat2', 5]]);
  for (let i = 1; i <= 16; i++) assert.ok(!room(i).pool[5].some((d) => d.name === '艾雅法拉'));
});

test('常规波次按行展开，侧排先绕至围攻者两翼再切入，保持镜像、硬碰撞与断点一致', () => {
  const d = { ...units.find((v) => v.id === 'enemy_1002_nsabr'), hp: 900000 };
  for (const side of ['BLUE', 'RED']) {
    const dir = side === 'BLUE' ? 1 : -1;
    const plotUnits = Array.from({ length: 24 }, (_, i) => ({
      id: i + 1, unitId: d.id, col: 9 - Math.floor(i / 8), row: i % 8,
    }));
    const wave = buildWaveSpawnSnapshot({ id: 1, side, plotUnits }, c, () => 0);
    const w = new RbWorld(c, [d]);
    w.spawn(wave);
    const ours = w.all.filter((u) => u.ownerId === 1);
    const front = ours.slice(0, 8);
    assert.deepEqual(front.map((u) => u.y), plotUnits.slice(0, 8).map((u) => u.row - 3.5));
    assert.ok(front.every((u) => u.x * dir === -38.5));
    w.spawn({ side: dir === 1 ? 'RED' : 'BLUE', ownerId: 4, buffs,
      spawns: [-1, 0, 1].map((y) => ({ x: -32 * dir, y, unitId: d.id })) });
    const attackers = w.all.filter((u) => u.ownerId === 4);
    step(w, 20);
    const copy = recoverWorld(c, [d], 1, structuredClone(captureWorld(w)));
    step(w, 20);
    assert.ok(front[0].y < -5 && front[7].y > 5);
    assert.ok(front.every((u, i) => !i || u.y > front[i - 1].y));
    assert.ok(front[3].shot || front[4].shot);
    for (let i = 0; i < 25; i++) {
      w.stepTick();
      for (const u of ours) for (const v of attackers)
        assert.ok((u.x - v.x) ** 2 + (u.y - v.y) ** 2 >= (u.radius + v.radius) ** 2 - 1e-8);
    }
    assert.ok(front[1].shot && front[1].y < -1.5 && front[1].x * dir > -32.5);
    assert.ok(front[6].shot && front[6].y > 1.5 && front[6].x * dir > -32.5);
    step(copy, 45);
    assert.equal(copy.computeHash(), w.computeHash());
  }
});

test('无敌军时八行扩展到走廊两翼，不触发接敌；决战沿用原阵型', () => {
  const d = units.find((v) => v.id === 'enemy_1002_nsabr');
  const w = new RbWorld(c, [d]);
  const plotUnits = Array.from({ length: 8 }, (_, row) => ({ id: row + 1, unitId: d.id, col: 9, row }));
  const wave = buildWaveSpawnSnapshot({ id: 1, side: 'BLUE', plotUnits }, c, () => 0);
  w.all = [];
  w.spawn(wave);
  step(w, 250);
  for (const [i, u] of w.all.entries()) {
    assert.ok(Math.abs(u.y - (i - 3.5) * 1.6) < 0.1);
    assert.ok(u.x > -6 && u.marchY == null);
    assert.equal(u.contactTick, null);
  }
  w.finale = {};
  w.spawn(wave);
  assert.ok(w.all.slice(-8).every((u) => u.marchY == null));
});
