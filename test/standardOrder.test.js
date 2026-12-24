import test from 'node:test';
import assert from 'node:assert/strict';
import { standardConfig, frontlineConfig } from '../shared/rb_threeLane.js';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { createRng } from '../server/sim/rng.js';
import { incoming } from '../server/sim_rb/leaders.js';
import { changePhase } from '../server/sim_rb/expansionPhases.js';
import { deathKit } from '../server/sim_rb/stronghold.js';

const { c: base, units } = library.get();
const c = standardConfig(base, 2, 77, units);
const span = c.rules.slotSpan;
const ids = ['enemy_1002_nsabr', 'enemy_1006_shield', 'enemy_1003_ncbow', 'enemy_1011_wizard'];
const defs = ids.map((id) => units.find((d) => d.id === id));
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
const sides = ['BLUE', 'RED'];
const world = () => new RbWorld(c, { defs });
const soldier = (x, y, cardId, k = 0) => ({ unitId: ids[k], x, y, cardId, lane: 'mid', task: 'main' });
const deploy = (w, side, spawns) => w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, buffs, spawns });

function checkMirror(w) {
  const blue = new Map();
  let red = 0;
  for (const u of w.all) if (!u.kind && u.side === 'BLUE') blue.set(u.cardId, u);
  for (const u of w.all) {
    if (u.kind || u.side !== 'RED') continue;
    red++;
    const v = blue.get(u.cardId);
    assert.ok(v && u.x === -v.x && u.y === v.y && u.hp === v.hp && u.cd === v.cd,
      `mirror divergence at tick ${w.tick}, card ${u.cardId}`);
  }
  assert.equal(blue.size, red);
}

test('标准 2v2 同帧互杀涵盖零前摇、普通前摇与同时到达的弹道', () => {
  for (const [kind, windup] of [[0, 0], [0, 4], [2, 0], [2, 4]]) {
    const w = world();
    for (const side of sides) {
      const dx = kind ? 1.1 : 0.45;
      deploy(w, side, [soldier(side === 'BLUE' ? -dx : dx, 0, 1, kind)]);
    }
    const troops = w.all.filter((u) => !u.kind);
    for (const u of troops) Object.assign(u, { atk: 10000, windupTicks: windup });
    let launches = 0;
    w.onLaunch = () => launches++;
    for (let i = 0; i < 20 && !troops[0].dead; i++) {
      w.all.reverse();
      w.attacks.reverse();
      w.stepTick();
      assert.equal(troops[0].hp, troops[1].hp);
    }
    assert.equal(launches, 2);
    assert.ok(troops.every((u) => u.dead));
  }
});

test('标准 2v2 八波同阵，交换生成顺序和反复打乱编号不变的实体，逐帧血量位置镜像、每波哈希一致', () => {
  const rng = createRng(876);
  const roster = [1, 1, 0, 0, 2, 2, 3, 3];
  const outcomes = [];
  for (const blueFirst of [true, false]) for (const listed of ['BLUE', 'RED', 'shuffle']) {
    const w = world(), hashes = [];
    let launches = 0;
    w.tick = 1200;
    w.onLaunch = () => launches++;
    for (let n = 0; n < 8; n++) {
      const begin = w.all.length;
      for (const side of blueFirst ? sides : sides.slice().reverse()) {
        const dir = side === 'BLUE' ? 1 : -1;
        const troops = roster.map((k, i) => soldier(-dir * (20 + Math.floor(i / 4) * 1.25),
          (i % 4 - 1.5) * 1.1, i + 7 + n * 100, k));
        deploy(w, side, listed === 'shuffle' ? rng.shuffle(troops) : troops);
      }
      if (listed !== 'shuffle' && w.all[begin].side !== listed) {
        const group = w.all.splice(begin);
        w.all.push(...group.slice(8), ...group.slice(0, 8));
      }
      for (let t = 0; t < 300; t++) {
        if (listed === 'shuffle') rng.shuffle(w.all);
        w.stepTick();
        checkMirror(w);
      }
      hashes.push(w.computeHash());
    }
    assert.ok(launches > 100);
    assert.equal(w.lanes.siege.length, 0);
    assert.ok(w.all.filter((u) => u.kind).every((u) => u.hp === u.maxHp));
    outcomes.push(hashes);
  }
  for (const result of outcomes.slice(1)) assert.deepEqual(result, outcomes[0]);
});

function packet(seed, n) {
  const rng = createRng(seed);
  const formations = [0, 1].map((slot) => Array.from({ length: 8 }, (_, row) => ({
    cardId: n * 100 + slot * 8 + row + 1, row, col: 4 + rng.int(2), unitId: rng.pick(ids),
    lane: 'mid', task: 'main',
  })));
  const seats = [0, 1, span, span + 1].map((slot) => ({
    slot, side: slot < span ? 'BLUE' : 'RED', ownerId: slot + 1, buffs, lane: 'mid',
    spawns: formations[slot % span].slice(),
  }));
  return { version: c.lanes.version, spawnTick: 1201 + n * 300, seats };
}

test('标准 2v2 四席密集编队同帧移动不抢位，交换封包内顺序和恢复检查点后仍同步', () => {
  for (const seed of [1, 11, 12, 14]) {
    const a = world(), rng = createRng(89);
    let b = world();
    a.tick = b.tick = 1200;
    for (let n = 0; n < 4; n++) {
      const packetB = packet(seed, n);
      for (const seat of rng.shuffle(packetB.seats)) rng.shuffle(seat.spawns);
      a.enqueue(packet(seed, n));
      b.enqueue(packetB);
      for (let t = 0; t < 300; t++) {
        a.stepTick();
        b.stepTick();
        checkMirror(a);
        if (!t) assert.equal(a.all.filter((u) => u.deployed === a.tick).length, 32);
      }
      if (n === 1) {
        const save = captureWorld(b);
        assert.ok(save);
        b = recoverWorld(c, { defs }, null, structuredClone(save));
      }
      assert.equal(a.computeHash(), b.computeHash());
    }
  }
});

test('标准 2v2 优势阵容换边，爱国者召出和实际拆塔进度对称', () => {
  const rng = createRng(1);
  const formations = [6, 4].map((count) => [0, 1].map((slot) =>
    Array.from({ length: count }, (_, i) => ({
      cardId: slot * 8 + i + 1, row: i + (8 - count) / 2, col: 4 + rng.int(2),
      unitId: rng.pick(ids), lane: 'mid', task: 'main',
    }))));
  const results = sides.map((attacker) => {
    const w = world();
    w.tick = 1200;
    const seats = [0, 1, span, span + 1].map((slot) => {
      const side = slot < span ? 'BLUE' : 'RED';
      return { slot, side, ownerId: slot + 1, buffs, lane: 'mid',
        spawns: formations[side === attacker ? 0 : 1][slot % span] };
    });
    for (let n = 0; n < 5; n++) w.enqueue({ version: c.lanes.version, spawnTick: 1201 + n * 300, seats });
    const tower = w.all.find((u) => u.kind === 'statue' && u.side !== attacker);
    for (let i = 0; i < 1500; i++) w.stepTick();
    const loss = tower.maxHp - tower.hp;
    assert.ok(loss > 0 && w.lanes.siege[0]?.side === attacker);
    return { loss, siege: w.lanes.siege.map((p) => [p.side === attacker, p.tick, p.stats.buildings]) };
  });
  assert.deepEqual(results[0], results[1]);
});

test('标准 2v2 换边后曼弗雷德闪避序列、弗莱蒙特传送与磨砻分裂偏移镜像', () => {
  const outcomes = sides.map((side,i) => {
    const sign = i ? -1 : 1, w = new RbWorld(c,{ units });
    const body = (unitId,x) => ({ ...soldier(sign*x,0,1),unitId });
    deploy(w,side,[body('enemy_1528_manfri',-2),body('enemy_1195_sfyin',-3)]);
    deploy(w,sides[1-i],[body('enemy_2080_skzlwy',1)]);
    w.stepTick();
    const find = f => w.all.find(u=>u.family===f);
    const man = find('1528'), split = find('1195'), caster = find('2080');
    const dodge = Array.from({length:24},()=>incoming(caster,man,'ARTS',caster));
    assert.ok(dodge.includes(null) && dodge.includes(1));
    changePhase(w,caster);
    assert.ok(man.warp);
    deathKit(w,split);
    const children = w.pendingChildren.filter(u=>u.family==='1196');
    assert.equal(children.length,2);
    return {dodge,x:sign*man.warp.x,y:man.warp.y,split:children.map(u=>sign*u.x)};
  });
  assert.deepEqual(outcomes[0],outcomes[1]);
});

test('旧单街保持原有连续编号与开局时间', () => {
  const legacy = frontlineConfig(base, 2, 77, units);
  const w = new RbWorld(legacy, { defs });
  const next = w.serial + 1;
  deploy(w, 'RED', [soldier(3, 0, 1)]);
  assert.equal(w.all.at(-1).id, next);
  assert.equal(w.lanes.storm.ready, 450);
  assert.equal(world().lanes.storm.ready, 750);
});
