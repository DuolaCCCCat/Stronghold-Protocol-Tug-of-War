import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { settleLanes } from '../server/sim_rb/laneObjectives.js';
import { canDisplace } from '../server/sim_rb/levitate.js';
import { STANDARD, standardConfig } from '../shared/rb_threeLane.js';

const { c: base, units } = library.get();
const c = standardConfig(base, 2, 77, units);

function clearGround(all) {
  const group = all.filter((u) => !u.kind && !u.air);
  for (const [i, u] of group.entries()) {
    assert.ok(!u.waiting && Math.abs(u.y) <= 6 - u.radius + 1e-6);
    for (let j = 0; j < i; j++) {
      const v = group[j];
      assert.ok(Math.hypot(v.x - u.x, v.y - u.y) >= u.radius + v.radius - 1e-6);
    }
  }
}

function march(side, count, ranks) {
  const w = new RbWorld(c, {});
  const sign = side === 'BLUE' ? 1 : -1;
  const enemy = sign > 0 ? 'RED' : 'BLUE';
  for (const u of w.all) {
    u.atk = 0;
    if (u.side === enemy && u.kind === 'statue') u.hp = u.maxHp = 1000;
  }
  w.tick = 1100;
  w.lanes.storm.points = -299 * sign;
  const holder = { id: 1000, task: 'main', lane: 'mid', hp: 1, side, x: 0, y: 0, visible: true,
    standard: true, radius: 0.4, cardId: 1 };
  w.all.push(holder);
  settleLanes(w);
  clearGround(w.all);
  w.all = w.all.filter((u) => u !== holder);
  const siege = w.all.find((u) => u.golem);
  const hits = [];
  w.onLaunch = (u, v) => { if (u.golem) hits.push([w.tick, v.kind]); };
  for (let i = 0; i < count; i++) {
    // A full wall of stationary melee units. Neither team may stop the march.
    const x = sign * (Math.floor(i / ranks) * 1.05 + 0.001), y = (i % ranks - (ranks - 1) / 2) * 1.05;
    w.all.push({ id: 1000000 + i, side: i % 2 ? enemy : side, hp: 10000, maxHp: 10000, atk: 0,
      radius: 0.5, range: 1, speed: 0, cd: 10000, interval: 40, taunt: 0, melee: true,
      role: '坦克', targetMask: 'GROUND', lane: 'mid', traits: [], visible: true, x, y });
  }
  const air = { ...w.all.at(-1), id: 2000000, air: true, x: sign * 5, y: 0 };
  if (count) {
    w.all.push(air);
    siege.warp = { x: 8, y: 4 };
    siege.tow = { x: -4, y: 3, until: w.tick + 50 };
  }
  const core = w.all.find((u) => u.side === enemy && u.kind === 'boss');
  for (let i = 0; i < 400 && core.hp === core.maxHp; i++) {
    if (i % 5 === 0) w.all.reverse();
    w.stepTick();
    assert.equal(siege.y, 0);
    assert.equal(siege.blocked, 0);
    assert.equal(canDisplace(siege), false);
    assert.ok((siege.x - siege.prevX) * sign >= 0);
    if (count) {
      clearGround(w.all);
      assert.equal(air.y, 0);
      assert.equal(air.x, sign * 5);
    }
  }
  assert.deepEqual([...new Set(hits.map(([, kind]) => kind))], ['statue', 'boss']);
  assert.ok(core.hp < core.maxHp);
  for (const u of w.all) if (!u.golem && !u.kind) assert.equal(u.hp, u.maxHp);
  return { hits, hp: core.hp, x: sign * siege.x };
}

test('攻城爱国者沿中轴强制分开双方近战阵列，与空场的打塔帧、攻核帧和伤害一致', () => {
  const baseline = march('BLUE', 0, 0);
  for (const side of ['BLUE', 'RED']) {
    assert.deepEqual(march(side, 28, 7), baseline);
    assert.deepEqual(march(side, 88, 11), baseline);
  }
});

test('爱国者抵塔后，后续六名重装从两侧绕过拥堵队列并出手，红蓝镜像', () => {
  const unitId = 'enemy_1006_shield_3';
  function run(side) {
    const sign = side==='BLUE' ? 1 : -1, slot = sign>0 ? 0 : 3;
    const w = new RbWorld(c,{units:units.filter(d=>d.id===unitId)});
    for (const u of w.all) {
      u.atk = 0;
      if (u.kind==='statue') u.hp = u.maxHp = 1e7;
    }
    w.tick = 1100;
    w.lanes.storm.points = -299*sign;
    const marker = {id:1000,task:'main',lane:'mid',hp:1,side,x:0,y:0,visible:true,standard:true,radius:.4,cardId:1};
    w.all.push(marker);
    settleLanes(w);
    w.all = w.all.filter(u=>u!==marker);
    const siege = w.all.find(u=>u.golem);
    siege.atk = 10;
    for (let i=0;i<105;i++) w.stepTick();
    const towerX = siege.x;
    function add(x,y) {
      w.spawn({side,slot,ownerId:slot+1,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
        spawns:[{unitId,x,y,cardId:w.all.length+1,task:'main',lane:'mid'}]});
      return w.all.at(-1);
    }
    // Reproduce an occupied rank on each shoulder, leaving both flanks open.
    for (const y of [-3.25,-2.2,-1.16,1.16,2.2,3.25])
      Object.assign(add(towerX,y),{speed:0,cd:10000,atk:1});
    const followers = Array.from({length:6},(_,i)=>Object.assign(
      add((6.6-Math.floor(i/3)*1.1)*sign,(i%3-1)*1.05),{speed:1.6,atk:10}));
    for (let i=0;i<120;i++) {
      w.stepTick();
      clearGround(w.all);
      assert.equal(siege.x,towerX);
      assert.equal(siege.y,0);
    }
    assert.ok(followers.every(u=>u.shot && (u.x-towerX)*sign>0));
    return followers.map(u=>[u.shot,sign*u.x,u.y]);
  }
  assert.deepEqual(run('BLUE'),run('RED'));
});

test('标准房每席 14 棋子加增援，同格密排能在同一帧从核心后方入场', (t) => {
  const room = new WaveSyncHost(base, units, 77);
  room.variant = STANDARD;
  room.teamLimit = 2;
  const slots = [0, 1, 3, 4];
  for (const slot of slots) room.setBot(slot, true);
  room.start();
  t.after(() => room.ledger.close());
  room.bots.clear();
  for (const p of room.players.filter(Boolean)) {
    p.autoBuy = false;
    p.autoMerge = 0;
    p.plotUnits = Array.from({ length: p.capacity }, (_, i) => ({
      id: ++room.serial, ownerId: p.id, unitId: i ? 'enemy_10027_vtsk' : 'enemy_1006_shield',
      locked: false, col: i % 6, row: Math.floor(i / 6),
    }));
    p.randomSpawnTargetPlotUnitId = p.plotUnits[0].id;
  }
  room.laneWave(room.next - 15);
  room.laneWave(room.next);
  const packet = room.history.find((p) => p.seats);
  assert.deepEqual(packet.seats.map((s) => s.slot), slots);
  const w = new RbWorld(c, { defs: units });
  w.tick = packet.spawnTick - 1;
  w.enqueue(packet);
  w.stepTick();
  const troops = w.all.filter((u) => !u.kind);
  clearGround(troops);
  for (const slot of slots) {
    const group = troops.filter((u) => u.slot === slot);
    assert.equal(group.filter((u) => !u.extra).length, 14);
    assert.equal(group.filter((u) => u.extra).length, 1);
    assert.ok(group.every((u) => !u.waiting && u.deployed === w.tick && Math.abs(u.prevX) > c.lanes.core));
  }
});
