import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { mainOrders, teamPlan } from '../server/match_rb/laneStrategy.js';
import { settle } from '../public/rb/records.js';
import { settlementData } from '../public/rb/settlementData.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { beforeCombat, settleLanes, siegeStats } from '../server/sim_rb/laneObjectives.js';
import { canReceiveHealing, restore, damage, heal, support } from '../server/sim_rb/traits.js';
import { revive } from '../server/sim_rb/leaders.js';
import { landWave, executeOrder } from '../server/sim_rb/laneMarch.js';
import { inheritCredit, recordLoss } from '../server/sim_rb/combatStats.js';
import { antiAir, frontline } from '../server/sim_rb/merge.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE, CORE_X, POST_X, STATUE_X, FORK_X, HALF_WIDTH, MINE_Y, STORM_RADIUS, HUB_RADIUS, stormTicksLeft,
  OUTER_APPROACH, TURN_RADIUS, BRIDGE_HALF, LANE_ECONOMY_VERSION, linked, richAt, surface, postAt, confirmedIncome, mineDisplay, mineRate20, rate20 } from '../shared/rb_threeLane.js';
import { baseIncomeAt } from '../shared/rb_rules.js';
import { plotCell, plotX, layoutPlots } from '../public/rb/plotLayout.js';
import { FogOfWar } from '../public/rb/fogOfWar.js';

const { c, units } = library.get();
const wire = (p) => JSON.parse(JSON.stringify(p));
function room(size = 2, seed = 77, draft = false) {
  const h = new WaveSyncHost(c, units, seed);
  h.variant = THREE_LANE;
  h.teamLimit = size;
  for (const i of size === 1 ? [0, 3] : [0, 1, 3, 4]) {
    const packets = [];
    h.seats[i] = { ready: true, ws: { readyState: 1, send: (msg) => packets.push(JSON.parse(msg)) }, packets };
  }
  h.owner = h.seats[0];
  h.start(0, draft);
  return h;
}
function until(h, tick) {
  while (h.tick < tick && !h.winner) h.step();
}
const draw = (h, p, col = 3, row = 1) => h.act(p, { type: M.C2S_DRAW_UNIT, col, row });
const order = (h, p, lane, action = 'select') => h.act(p, { type: M.C2S_LANE_ORDER, lane, action });
const move = (h, p, col, row) => h.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: p.plotUnits[0].id, col, row });

test('四个外桥入口都有两处相切圆弧，含碰撞半径的桥缘与台阶分离', () => {
  assert.equal(OUTER_APPROACH.length, 5);
  const radius = .35;
  const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, [a,b].join(' vs '));
  for (const index of [1,3]) {
    const { a, b, u, v, center } = OUTER_APPROACH[index];
    const prev = OUTER_APPROACH[index-1], next = OUTER_APPROACH[index+1];
    assert.deepEqual(prev.b,a);
    assert.deepEqual(next.a,b);
    for (const [p, dir, tangent] of [[a,u,prev.u], [b,v,next.u]]) {
      const x = p.x-center.x, y = p.y-center.y;
      close(Math.hypot(x,y), TURN_RADIUS);
      close(x*dir.x+y*dir.y, 0);
      close(dir.x*tangent.x+dir.y*tangent.y, 1);
    }
    for (let j = 0; j <= 20; j++) {
      const dx = a.x+(b.x-a.x)*j/20-center.x, dy = a.y+(b.y-a.y)*j/20-center.y;
      for (const sx of [-1,1]) for (const sy of [-1,1]) for (const sign of [-1,1]) {
        const query = (offset, r) => {
          const k = (TURN_RADIUS+sign*offset)/Math.hypot(dx,dy);
          return surface(sx*(center.x+dx*k),sy*(center.y+dy*k),r);
        };
        assert.equal(query(BRIDGE_HALF-radius-.001,radius), 'outer');
        assert.equal(query(BRIDGE_HALF-radius+.001,radius), null);
        assert.equal(query(BRIDGE_HALF-.001,0), 'outer');
        assert.equal(query(BRIDGE_HALF+.001,0), null);
      }
    }
  }
});

test('三路 2v2 同帧快照、私有锁定、断线重放、四端哈希与重包', () => {
  const h = room(), p = h.players[0];
  assert.equal(h.quorum, 3);
  for (const u of h.players.filter(Boolean)) draw(h, u);
  until(h, 284);
  order(h, p, 'north');
  until(h, 286);
  order(h, p, 'south');
  h.sync(0);
  h.sync(3);
  assert.equal(h.seats[0].packets.at(-1).self.lockedLane, 'north');
  assert.equal(h.seats[3].packets.at(-1).players[0].lane, undefined);
  assert.equal(h.seats[3].packets.at(-1).history.length, 0);
  until(h, 1100);
  assert.deepEqual(h.history.map((v) => [v.lockTick, v.spawnTick, v.seats.length]),
    [[285, 300, 4], [685, 700, 4], [1085, 1100, 4]]);
  assert.deepEqual(h.history.map((v) => v.seats[0].lane), ['north', 'south', 'south']);
  const hashes = [];
  for (const slot of [0, 1, 3, 4]) {
    let w = new RbWorld(wire(h.c), wire(h.pool), slot + 1);
    for (const packet of h.history) {
      w.enqueue(wire(packet));
      w.enqueue(wire(packet));
    }
    let save;
    for (let i = 1; i <= 1100; i++) {
      w.stepTick();
      if (i === 300) assert.deepEqual(w.all.filter((u) => u.cardId).map((u) => u.slot), [0, 1, 3, 4]);
      if (i === 285) save = structuredClone(captureWorld(w));
      if (i === 687 && slot === 4) {
        // Native callbacks require a replay from the previous safe checkpoint.
        save = captureWorld(w) ?? save;
        assert.ok(save);
        h.sync(slot, { id: h.matchId, slot, tick: save.tick });
        w = recoverWorld(h.c, h.pool, slot + 1, structuredClone(save));
        for (const packet of h.seats[slot].packets.at(-1).history) w.enqueue(packet);
        while (w.tick < i) w.stepTick();
      }
    }
    hashes.push(w.computeHash());
  }
  assert.equal(new Set(hashes).size, 1);
});

test('1v1 每 25 秒齐出，保底、专属卡池、左右分区与禁建', () => {
  for (const seed of [1, 3, 89, 1002, 66023]) {
    const h = room(1, seed), p = h.players[0];
    assert.equal(h.quorum, 2);
    assert.deepEqual(Object.values(h.pool).map((t) => t.length), [6, 6, 5, 4, 3]);
    assert.equal(new Set(Object.values(h.pool).flat().map((u) => u.family || u.id)).size, 24);
    assert.ok(h.pool[1].some((u) => u.trueSight));
    assert.ok(h.pool[5].every((u) => !u.mergeable));
    assert.ok(!h.defs[h.c.golem.id]);
    draw(h, p);
    draw(h, p, 4);
    assert.ok(frontline(h.defs[p.plotUnits[0].unitId]));
    assert.ok(antiAir(h.defs[p.plotUnits[1].unitId]));
    assert.throws(() => h.act(p, { type: M.C2S_BUILD_PYLON, col: -2, row: 0 }));
    assert.throws(() => move(h, p, 7, 1));
    move(h, p, 6, 1);
    assert.equal(postAt(p, 6, 1).lane, 'north');
    const red = layoutPlots(h.c.map.plot)[3];
    assert.equal(plotCell(red, red.originX - 0.5, red.originY + 1.5).col, 6);
    assert.equal(plotCell(red, red.originX + 0.5, red.originY + 1.5).col, 5);
    p.plotUnits[0].unitId = h.pool[5][0].id;
    assert.throws(() => move(h, p, 6, 2));
    until(h, 550);
    assert.deepEqual(h.history.map((v) => v.spawnTick), [300, 550]);
  }
});

test('矿台 1.5 秒资格、5 秒接管、争夺、清空、隐匿和非本体排除', () => {
  const h = room(), w = new RbWorld(h.c, h.pool);
  const a = { side: 'BLUE', x: 0, y: -MINE_Y, hp: 100, maxHp: 100, cardId: 3,
    task: 'guard', tier: 1, lane: 'north', visible: false, traits: ['stealth'] };
  const b = { ...a, task: 'main', side: 'RED', visible: true, tier: 5, air: true };
  w.all.push(a, { ...b, air: true, token: true }, { ...b, extra: true }, { ...b, invulnerable: true }, { ...b, minion: true });
  const run = (n) => { while (n--) { w.tick++; beforeCombat(w); settleLanes(w); } };
  run(49);
  assert.equal(w.lanes.north.owner, null);
  run(1);
  assert.equal(w.lanes.north.owner, 'BLUE');
  w.all.push(b);
  run(14);
  assert.equal(w.lanes.north.paused, false);
  run(1);
  assert.ok(w.lanes.north.paused);
  b.hidden = true;
  run(1);
  assert.equal(w.lanes.north.paused, false);
  a.hp = 0;
  b.hidden = false;
  run(90);
  assert.equal(w.lanes.north.owner, null);
});

test('风暴冻结、独占反推、接棒、单只爱国者、休眠与终局优先', () => {
  const h = room(), w = new RbWorld(h.c, h.pool), s = w.lanes.storm;
  const a = { x: 0, y: 0, task: 'main', visible: true, hp: 100, cardId: 2, side: 'RED', lane: 'mid', eligibleTicks: 15 };
  const b = { ...a, side: 'BLUE' };
  w.tick = 900;
  s.points = -800;
  const run = (n) => { while (n--) { w.tick++; settleLanes(w); } };
  run(40);
  w.all.push(a, b);
  run(12);
  assert.equal(s.points, -800);
  b.air = true;
  run(20);
  assert.equal(s.points, -800);
  b.hidden = true;
  a.air = true;
  assert.equal(stormTicksLeft(s.points, a.side), 700);
  run(200);
  assert.equal(s.points, 0);
  const relief = { ...a, x: 4 };
  w.all.push(relief);
  run(499);
  assert.ok(relief.hold && !a.hold);
  assert.equal(s.points, 998);
  run(1);
  assert.equal(s.points, 0);
  const leader = w.all.find((u) => u.golem);
  assert.equal(leader.hp, siegeStats(w.tick).hp);
  assert.equal(leader.unitId, 'enemy_1506_patrt');
  assert.ok(leader.modelScale > units.find((u) => u.id === leader.unitId).modelScale);
  assert.ok(!Object.values(h.pool).flat().some((d) => ['enemy_1506_patrt', 'enemy_1092_mdgint'].includes(d.id)));
  assert.equal(s.active, 'RED');
  assert.equal(s.ready, null);
  assert.equal(h.c.golem.leader, undefined);
  assert.equal(leader.stage, 1);
  run(1800);
  assert.equal(s.points, 0);
  assert.equal(s.round, 1);
  assert.ok(!a.hold && !relief.hold);
  const snapshot = recoverWorld(h.c,h.pool,null,structuredClone(captureWorld(w)));
  assert.equal(snapshot.computeHash(), w.computeHash());
  leader.hp = 0;
  run(1);
  assert.equal(s.active, null);
  assert.equal(s.ready, w.tick+800);
  run(799);
  assert.equal(s.points, 0);
  run(1);
  assert.equal(s.points, 2);
  s.points = 998;
  w.all.find((u) => u.kind === 'boss' && u.side === 'BLUE').hp = 0;
  run(1);
  assert.equal(w.lanes.winner, 'RED');
  assert.equal(s.round, 1);
});

test('攻城爱国者绕过高嘲讽阻路兵，只拆三座建筑，禁疗且不复活', () => {
  for (const side of ['BLUE','RED']) {
    const h = room(), w = new RbWorld(h.c,h.pool);
    const dir = side === 'BLUE' ? 1 : -1;
    const enemy = side === 'BLUE' ? 'RED' : 'BLUE';
    for (const u of w.all) {
      u.atk = 0;
      if (u.side === enemy) u.hp = u.maxHp = u.kind === 'boss' ? 100000 : 100;
    }
    w.tick = 1000;
    w.lanes.storm.points = -998*dir;
    const holder = { id:1000, hp:1, x:0, y:0, visible:true, side, task:'main',
      lane:'mid', cardId:1, eligibleTicks:15 };
    w.all.push(holder);
    settleLanes(w);
    w.all = w.all.filter((u) => u !== holder);
    const siege = w.all.find((u) => u.golem);
    siege.hp -= 500;
    const hp = siege.hp;
    assert.equal(canReceiveHealing(siege,w.tick),false);
    assert.equal(restore(siege,500,w.tick,true,{role:'治疗',tier:5}),0);
    assert.equal(restore(siege,500,w.tick),0);
    const medic = { id:1001, side, x:1, y:1, atk:100, role:'治疗', tier:5,
      traits:['heal'], healCount:3, regen:true };
    const patient = { id:1002, side, x:2, y:1, hp:300, maxHp:600 };
    assert.equal(heal(medic, [siege], w.tick), false);
    heal(medic, [siege, patient], w.tick);
    assert.deepEqual(medic.healTargets, [patient.id]);
    const healed = patient.hp;
    support(medic, [siege, patient], w.tick, [], 4);
    assert.ok(healed > 300 && patient.hp > healed);
    siege.selfRegen = true;
    support(siege, [siege], w.tick, [], 4);
    delete siege.selfRegen;
    assert.equal(siege.hp,hp);
    assert.equal(revive(w,{...siege,leader:'1506',hp:0}),false);
    const block = { id:++w.serial, x:dir*2.25, y:0, side:enemy, hp:9000, maxHp:9000, atk:0,
      radius:.38, range:.2, speed:0, cd:10000, interval:40, taunt:100, melee:true,
      role:'坦克', targetMask:'GROUND', lane:'mid', traits:[], visible:true, fresh:true };
    w.all.push(block);
    damage(siege,block,w.c);
    assert.equal(block.hp,9000);
    const targets = new Set();
    w.onLaunch = (u,v) => { if (u.golem) targets.add(v.kind); };
    const core = w.all.find((u) => u.kind === 'boss' && u.side === enemy);
    for (let i = 0; i < 650 && core.hp === core.maxHp; i++) {
      w.stepTick();
      assert.notEqual(siege.targetId,block.id);
      assert.ok(Math.hypot(siege.x-block.x,siege.y-block.y) >= siege.radius+block.radius-1e-6);
    }
    assert.deepEqual([...targets],['outpost','statue','boss']);
    assert.ok(core.hp < core.maxHp);
    assert.equal(block.hp,9000);
    siege.hp = 0;
    w.stepTick();
    assert.ok(!w.all.includes(siege));
    assert.equal(w.lanes.storm.ready,w.tick+800);
    assert.equal(w.lanes.storm.active,null);
  }
});

test('持矿收入逐帧确认，争议增量冻结，重复包、伪造金额、AI 不计票', () => {
  for (const [owner, rich, gain] of [[0, false, 180], [1, false, 200], [1, true, 220]]) {
    const h = room(2, 2);
    const start = rich ? 900 : 0;
    until(h, start);
    h.ledger.through = start;
    const initial = h.players[0].funds;
    const ballot = (tick, code) => ({ type: M.C2S_BATTLE_MILESTONE, matchId: h.matchId, tick, winner: '',
      event: 'LANE_INTERVAL', frames: (code + '00').repeat(10), funds: 999999 });
    for (let tick = start + 10; tick <= start + 400; tick += 10) {
      until(h, tick);
      const m = ballot(tick, owner);
      h.report(0, m);
      h.report(0, m);
      h.report(1, m);
      if (tick === start + 10) {
        h.report(3, ballot(tick, 2));
        assert.equal(h.players[0].funds, initial + 4);
        assert.equal(h.players[0].remainder, 10);
        assert.equal(h.ledger.through, start);
      }
      h.report(4, m);
      h.report(3, m);
    }
    assert.equal(h.players[0].funds - initial, gain);
    assert.equal(h.players[1].funds, h.players[0].funds);
    assert.equal(h.players[3].funds - initial, 180);
    assert.equal(h.ledger.log.length, 40);
    assert.equal(richAt(2, 900), 'north');
    assert.equal(richAt(2, 2100), 'south');
  }
});

test('补防在途、驻守与突击共享存活锁，召回和调岗无死亡事件', () => {
  const h = room(), p = h.players[0], w = new RbWorld(h.c, h.pool);
  draw(h, p);
  move(h, p, 6, 0);
  until(h, 300);
  const spawn = () => landWave(w, h.history.at(-1));
  spawn();
  const guards = () => w.all.filter((u) => u.sourceKey);
  const a = guards()[0];
  spawn();
  assert.deepEqual(guards(), [a]);
  a.x = 0;
  a.y = -MINE_Y;
  executeOrder(w, order(h, p, 'north', 'raid'));
  assert.equal(a.task, 'raid');
  spawn();
  assert.deepEqual(guards(), [a]);
  order(h, p, 'north', 'recall');
  until(h, 700);
  spawn();
  assert.equal(guards().length, 1);
  assert.notEqual(guards()[0].id, a.id);
  move(h, p, 7, 2);
  until(h, 1100);
  spawn();
  assert.equal(guards().length, 1);
  assert.equal(guards()[0].lane, 'south');
  assert.ok(w.events.every((e) => e.event === 'RECALL'));
});

test('扫描独立充能、禁止越界、共用视野、拆建无法清冷却', () => {
  const h = room(), p = h.players[0];
  const build = () => h.act(p, { type: M.C2S_BUILD_TECH, key: 'scanner', col: -2, row: 0 });
  const scan = (player, y) => h.act(player, { type: M.C2S_SCAN, x: 0, y });
  build();
  assert.throws(() => scan(p, -15));
  until(h, 150);
  assert.throws(() => h.act(p, { type: M.C2S_SCAN, x: 10, y: -7 }));
  assert.throws(() => scan(h.players[1], -15));
  const w = new RbWorld(h.c, h.pool);
  const packet = scan(p, -15);
  w.enqueue(packet);
  w.tick = packet.triggerTick - 1;
  w.stepTick();
  const fog = new FogOfWar('BLUE', h.c.map);
  fog.update(w);
  assert.ok(fog.point(0, -15));
  h.act(p, { type: M.C2S_DEMOLISH_TECH, key: 'scanner' });
  build();
  until(h, 300);
  assert.throws(() => scan(p, 15));
  w.tick += 80;
  beforeCombat(w);
  fog.update(w);
  assert.ok(!fog.point(0, -15));
  assert.ok(!linked({ x: -12, y: 3 }, { x: -12, y: 10 }));
  assert.equal(surface(0, 8), 'south');
  assert.equal(surface(0, -8), 'north');
  assert.equal(surface(10, 7), null);
});

test('两侧主力过矿点直桥抵达中盘，参与争夺并从正面进攻前哨', () => {
  for (const slot of [0,3]) for (const lane of ['north','south']) {
    const h = room(), p = h.players[slot];
    draw(h, p, 2, 0);
    order(h, p, lane);
    until(h, 300);
    const w = new RbWorld(h.c, h.pool);
    for (const u of w.all) u.atk = 0;
    landWave(w, h.history[0]);
    const u = w.all.find((a) => a.task);
    u.speed = 1;
    w.tick = 900;
    let mine = false, bridge = false, capture = false;
    for (let i = 0; i < 1050; i++) {
      w.stepTick();
      assert.ok(surface(u.x, u.y, u.radius), JSON.stringify([u.x, u.y]));
      if (u.crossing) mine = true;
      if (Math.abs(u.y) > 6.5 && Math.abs(u.y) < 8.5 && Math.abs(u.x) < 2) bridge = true;
      if (u.lane !== 'mid') assert.ok(u.x * (slot ? -1 : 1) < 4.4);
      if (w.lanes.storm.points) capture = true;
      if (w.lanes.storm.round === 1 && u.targetId) break;
    }
    assert.ok(mine && bridge && capture, JSON.stringify([slot,lane,u.x,u.y,u.leg]));
    assert.equal(u.lane,'mid');
    assert.equal(w.all.find((v) => v.id === u.targetId)?.kind,'outpost');
  }
});

test('两矿同帧、跨秒余数、AI 不代投、掉线重入及终局幂等', () => {
  const h = room(1, 2);
  until(h, 910);
  h.ledger.through = 900;
  const p = h.players[0];
  const msg = { type: M.C2S_BATTLE_MILESTONE, event: 'LANE_INTERVAL', matchId: h.matchId,
    tick: 910, winner: '', frames: '110' + '330'.repeat(9) };
  h.bots.add(3);
  h.report(3, msg);
  h.report(0, msg);
  assert.equal(h.ledger.through, 900);
  h.bots.delete(3);
  const ws = h.seats[3].ws;
  h.seats[3].ws = null;
  h.refreshQuorum(1);
  assert.equal(h.ledger.through, 910);
  assert.deepEqual([p.funds, p.remainder], [809, 13]);
  h.seats[3].ws = ws;
  h.refreshQuorum(2);
  h.sync(3);
  assert.equal(h.seats[3].packets.at(-1).confirmed, 910);
  h.report(3, msg);
  assert.deepEqual([p.funds, p.remainder], [809, 13]);
  until(h, 914);
  const finish = { ...msg, winner: 'RED', tick: 914, frames: '000'.repeat(4) };
  h.report(0, finish);
  h.report(3, finish);
  h.report(3, finish);
  assert.equal(h.winner, 'RED');
  assert.equal(h.ledger.log.length, 2);
  assert.equal(h.seats[3].cups, 1);
  h.step();
  assert.equal(h.tick, 914);
  h.returnRoom(h.seats[0]);
  h.returnRoom(h.seats[3]);
  assert.equal(h.variant, THREE_LANE);
  assert.equal(h.running, false);
  h.start(0);
  assert.equal(h.ledger.through, 0);
  assert.equal(h.players[0].funds, 400);
});

test('四席窄桥对冲，地面和空军独立，双方接敌前无战斗目标', () => {
  const h = room();
  for (const p of h.players.filter(Boolean)) {
    draw(h, p, 2, 1);
    order(h, p, 'north');
  }
  until(h, 300);
  const w = new RbWorld(h.c, h.pool);
  for (const u of w.all) u.atk = 0;
  landWave(w, h.history[0]);
  const field = w.all.filter((u) => u.task);
  for (const u of field) {
    u.speed = 1;
    u.hp = u.maxHp = 100000;
    u.melee = true;
    u.range = 0.85;
    u.air = u.slot % 3 === 1;
    u.targetMask = 'GROUND';
  }
  let contact = false;
  for (let i = 0; i < 530; i++) {
    w.stepTick();
    if (i < 250) assert.ok(field.every((u) => !u.targetId));
    for (const u of field) {
      assert.ok(surface(u.x, u.y));
      if (u.targetId) contact = true;
      for (const v of field) {
        if (u.side === v.side || u.air !== v.air) continue;
        assert.ok((v.x - u.x) ** 2 + (v.y - u.y) ** 2 >= (v.radius + u.radius) ** 2 - 1e-8);
      }
    }
  }
  assert.ok(contact);
});

test('提前摧毁核心立即结束，扫描与增援不在终局后继续', () => {
  const h = room();
  const w = new RbWorld(h.c, h.pool);
  w.all.find((u) => u.kind === 'boss' && u.side === 'RED').hp = 0;
  w.stepTick();
  assert.equal(w.lanes.winner, 'BLUE');
  assert.equal(w.events.at(-1).winner, 'BLUE');
  const hash = w.computeHash();
  w.stepTick();
  assert.equal(w.computeHash(), hash);
});

test('资金分档与无额外事件的防线，召唤时刻决定爱国者面板', () => {
  const h = room(1);
  until(h, 9010);
  assert.equal(h.players[0].funds, 400 + 360 * 4.5 + 540 * 5.5 + 7);
  assert.equal(h.players[0].remainder, 0);
  for (const [tick, hp] of [[1200, 18000], [2400, 25000], [3600, 32000], [9000, 50000], [13200, 70000]]) {
    const w = new RbWorld(h.c, h.pool);
    assert.equal(w.all.length, 6);
    assert.deepEqual(w.all.slice(0, 2).map((u) => u.hp), [280000, 55000]);
    assert.equal(w.all[4].hp, 22000);
    w.tick = tick;
    w.lanes.storm.points = -998;
    w.all.push({ x: 0, y: 0, side: 'BLUE', hp: 100, visible: true, lane: 'mid',
      task: 'main', cardId: 2, eligibleTicks: 15 });
    settleLanes(w);
    const giant = w.all.find((u) => u.golem);
    assert.equal(giant.hp, hp);
    w.detonate({ side: 'RED', x: 0, y: 0, level: 10 });
    assert.equal(giant.hp, hp);
  }
});

test('三路双方核心等耐久，26 分钟单独一名爱国者不能拆掉满血核心', () => {
  const h = room();
  for (const side of ['BLUE', 'RED']) {
    const w = new RbWorld(h.c, h.pool);
    w.tick = 15600;
    w.lanes.storm.points = side === 'BLUE' ? -998 : 998;
    w.all = w.all.filter((u) => u.kind === 'boss');
    assert.deepEqual(w.all.map((u) => u.maxHp), [280000, 280000]);
    const core = w.all.find((u) => u.side !== side);
    const holder = { id:1000, hp:1, x:0, y:0, visible:true, side, task:'main',
      lane:'mid', cardId:1, eligibleTicks:15 };
    w.all.push(holder);
    settleLanes(w);
    w.all = w.all.filter((u) => u !== holder);
    const siege = w.all.find((u) => u.golem);
    while (w.tick < 16800 && siege.hp > 0 && core.hp > 0) w.stepTick();
    assert.ok(siege.hp <= 0);
    assert.ok(core.hp > 0 && core.hp < core.maxHp / 2);
    assert.equal(w.lanes.winner, '');
  }
});

test('巨像承伤按实际掉血记到原席位与防线，穿透过量伤害不计', () => {
  const g = { side: 'BLUE', hp: 80, golem: true, siegeStats: { taken: {} } };
  const pet = inheritCredit({}, { side: 'RED', ownerId: 4 });
  const shot = inheritCredit({}, pet);
  recordLoss(g, 100, shot, 'PHYSICAL');
  g.hp = 50;
  recordLoss(g, 80, { side: 'RED', kind: 'boss' }, 'TRUE');
  g.hp = -200;
  recordLoss(g, 50, { side: 'RED', structureKind: 'statue' }, 'PHYSICAL');
  assert.deepEqual(g.siegeStats.taken, { 4: 20, boss: 30, statue: 50 });
});

test('同帧同点的两次合法发射各执行一次，重发与重连包不重复', () => {
  const h = room();
  const packet = { type: M.S2C_NUKE_SCHEDULED, ownerId: 1, side: 'BLUE', x: 2, y: 0, level: 0, triggerTick: 1 };
  h.record(packet);
  h.record(packet);
  h.sync(0);
  const w = new RbWorld(h.c, h.pool);
  for (const p of [...h.history, ...h.seats[0].packets.at(-1).history]) w.enqueue(p);
  assert.equal(w.queue.length, 2);
  w.stepTick();
  assert.equal(w.warnings.length, 2);
  for (const p of h.history) w.enqueue(p);
  assert.equal(w.queue.length, 0);
});

test('波次哈希分歧时全员从头重放，同一波不重复触发', () => {
  const h = room(1);
  until(h, 300);
  const count = (slot) => h.seats[slot].packets.filter((p) => p.type === M.S2C_RECONNECT_REPLAY_LOG).length;
  const hash = (slot, value) => h.report(slot, { type: M.C2S_STATE_HASH, tick: 300, hash: value });
  hash(0, 'aaa');
  hash(3, 'bbb');
  hash(3, 'bbb');
  assert.equal(count(0), 2);
  assert.equal(count(3), 2);
  const sync = h.seats[0].packets.findLast((p) => p.type === M.S2C_RECONNECT_REPLAY_LOG);
  assert.equal(sync.after, undefined);
  assert.equal(sync.history[0].spawnTick, 300);
});

test('复算校验矿台区间与终局，连续两波驻守只统计实际生成的一次', async () => {
  const { simulate } = await import('../tools/rb-samples.mjs');
  const h = room();
  h.c.lanes.limit = 720;
  draw(h, h.players[0]);
  move(h, h.players[0], 6, 0);
  until(h, 720);
  const w = new RbWorld(h.c, h.pool);
  for (const packet of h.history) w.enqueue(packet);
  for (let i = 0; i < 720; i++) w.stepTick();
  const sample = wire({ c: h.c, pool: h.pool, history: h.history, endTick: 720, winner: w.lanes.winner,
    intervals: w.events.filter((e) => e.event === 'LANE_INTERVAL') });
  assert.equal(sample.history.length, 2);
  assert.equal(simulate(sample)[0].units[0].landed, 1);
  assert.throws(() => simulate({ ...sample, winner: 'RED' }), /settlement mismatch/);
  sample.intervals[0].frames = '100'.repeat(10);
  assert.throws(() => simulate(sample), /interval mismatch at tick 10/);
});

test('空队和驻军不计压力，两席共享同一份分兵计划，单人能独立回防', () => {
  for (const size of [1, 2]) {
    const h = room(size), p = h.players[0];
    for (const a of h.players.filter((v) => v?.side === 'BLUE')) draw(h, a);
    const id = p.plotUnits[0].unitId;
    const enemy = (lane, task) => ({ slot: 3, side: 'RED', lane, spawns: task ? [{ task, unitId: id }] : [] });
    h.lastOrders = mainOrders([enemy('mid'), enemy('north', 'guard')]);
    const initial = teamPlan(h, 'BLUE');
    h.lastOrders = mainOrders([enemy('north'), enemy('mid', 'guard')]);
    assert.deepEqual(teamPlan(h, 'BLUE'), initial);
    assert.equal(initial.threat, 0);
    h.lastOrders = mainOrders(Array.from({ length: size }, (_, i) => ({ ...enemy('mid', 'main'), slot: 3 + i })));
    assert.equal(teamPlan(h, 'BLUE').reason, 'contest');
    h.ledger.mines = [3, 0];
    const relief = teamPlan(h, 'BLUE');
    assert.equal(relief.reason, 'relieve');
    assert.ok(Object.values(relief.orders).includes('north'));
    for (const [side, reason] of [['BLUE', 'escort'], ['RED', 'defend']]) {
      h.ledger.giant = { side, tick: 0 };
      const plan = teamPlan(h, 'BLUE');
      assert.equal(plan.reason, reason);
      assert.deepEqual(Object.values(plan.orders), Array(size).fill('mid'));
    }
    until(h, 280);
    h.ledger.giant = { side: 'RED', tick: h.tick - 10 };
    for (const a of h.players.filter((v) => v?.side === 'BLUE')) h.bot(a);
    assert.equal(h.planLog.length, 1);
    assert.equal(h.planLog[0].reason, 'defend');
  }
});

test('AI 保留主区最后一名前排与已配置驻军，扫描写进可重放指令', () => {
  const h = room(1), p = h.players[0];
  draw(h, p);
  const front = p.plotUnits[0];
  const post = { ...front, id: 700, col: 6, row: 0 };
  p.plotUnits.push(post);
  p.funds = 150;
  h.act(p, { type: M.C2S_BUILD_TECH, key: 'scanner', col: -2, row: 0 });
  until(h, 280);
  h.ledger.giant = { side: 'BLUE', tick: 170 };
  h.bot(p);
  assert.ok(p.plotUnits.includes(front) && front.col < 6);
  assert.ok(p.plotUnits.includes(post) && post.col === 6);
  assert.equal(h.history.filter((v) => v.action === 'scan').length, 1);
  h.sync(0);
  assert.deepEqual(h.seats[0].packets.at(-1).history, wire(h.history));
});

test('召回在锁定前后重复操作只换一次来源，重连可区分待锁定与已锁定预约', () => {
  const h = room(), p = h.players[0];
  draw(h, p);
  move(h, p, 6, 0);
  until(h, 300);
  const card = p.plotUnits[0], revision = card.assignment;
  const recall = () => order(h, p, 'north', 'recall');
  recall();
  recall();
  assert.deepEqual(p.recalls, [card.id]);
  until(h, 685);
  recall();
  h.sync(0);
  const restored = h.seats[0].packets.at(-1).self;
  assert.deepEqual(restored.lockedRecalls, [card.id]);
  assert.deepEqual(restored.recalls, []);
  assert.equal(card.assignment, revision + 1);
  until(h, 700);
  assert.deepEqual(p.lockedRecalls, []);
  assert.deepEqual(h.history.at(-1).seats[0].recalls, [card.id]);
});

test('南北与红蓝镜像，混速混编各 48 人过岔口，无人滞留在甲板', () => {
  const h = room();
  for (const a of h.players.filter(Boolean)) draw(h, a);
  until(h, 300);
  for (const side of ['BLUE', 'RED']) for (const lane of ['north', 'south']) {
    const packet = wire(h.history[0]), sign = side === 'BLUE' ? 1 : -1;
    for (const seat of packet.seats) {
      seat.lane = lane;
      seat.spawns = seat.side !== side ? [] : Array.from({ length: 24 }, (_, i) => ({
        ...seat.spawns[0], lane, cardId: i + 1, unitId: h.pool[1][i % h.pool[1].length].id,
        x: (h.c.map.spawnBoard.blueOrigin.x + 0.5 + Math.floor(i / 4)) * sign, y: i % 4 - 1.5, offset: i % 4 - 1.5,
      }));
    }
    const w = new RbWorld(h.c, h.pool), crossed = new Set();
    w.enqueue(packet);
    while (w.tick < 2000 && crossed.size < 48) {
      w.stepTick();
      for (const u of w.all) if (u.task === 'main' && u.x * sign >= 0) crossed.add(u.id);
    }
    assert.equal(crossed.size, 48, side + '/' + lane);
  }
});

test('追击后错过入口的主力步行归队，不能穿越虚空或瞬移', () => {
  const h = room(1), p = h.players[0];
  draw(h, p);
  order(h, p, 'north');
  until(h, 300);
  const w = new RbWorld(h.c, h.pool);
  landWave(w, h.history[0]);
  const u = w.all.find((v) => v.task === 'main');
  Object.assign(u, { x: -7.61, y: -HALF_WIDTH + u.radius, leg: 3, speed: 1, contactTick: 1 });
  for (let i = 0; i < 650 && !u.crossing; i++) {
    const { x, y } = u;
    w.stepTick();
    assert.ok(surface(u.x, u.y, u.radius));
    assert.ok((x - u.x) ** 2 + (y - u.y) ** 2 <= 0.010001);
  }
  assert.ok(u.crossing && Math.abs(u.x) < 3.8 && u.y < -11);
});

const vote = (h, slot, tick, winner = '', code = '000') => h.report(slot, {
  type: M.C2S_BATTLE_MILESTONE, event: 'LANE_INTERVAL', matchId: h.matchId,
  tick, winner, frames: code.repeat((tick - 1) % 10 + 1),
});

test('轻矿收两种房型逐席核账，双普转富、停产、丢矿、换边、重包与增量重连', () => {
  for (const size of [1, 2]) {
    const h = room(size, 88);
    const slots = size === 1 ? [0, 3] : [0, 1, 3, 4];
    assert.equal(h.c.lanes.economyVersion, 2);
    assert.equal(h.c.economy.baseIncome, 4.5);
    assert.equal(h.c.economy.drawUnitCost, 200);
    // Empty prefix, then ten-frame intervals. Independent cumulative mine totals in twentieths.
    until(h, 870);
    h.ledger.through = 870;
    for (const [tick, code, blue, red, blueRate, redRate, warning] of [
      [880, '000', 0, 0, 0, 0, 0],
      [890, '220', 0, 20, 0, 1, 1],
      [900, '220', 0, 41, 0, 1.5, 1.5],
      [910, '240', 0, 61, 0, 1, 0],
      [920, '420', 0, 71, 0, 0.5, 0],
      [930, '341', 0, 71, 0, 0, 0],
      [940, '020', 0, 81, 0, 0.5, 0],
      [950, '110', 30, 81, 1.5, 0, 1.5],
      [960, '120', 50, 91, 1, 0.5, 0],
    ]) {
      until(h, tick);
      for (const slot of [...slots, ...slots]) vote(h, slot, tick, '', code);
      for (const slot of slots) {
        const p = h.players[slot], isBlue = p.side === 'BLUE';
        const amount = 8000 + tick * 9 + (isBlue ? blue : red);
        const packet = h.seats[slot].packets.at(-1);
        assert.equal(packet.type, M.S2C_SELF_ECON_STATE);
        assert.equal(packet.confirmed, tick);
        assert.deepEqual(packet.confirmedMines, [+code[0], +code[1]]);
        assert.deepEqual([p.funds, p.remainder], [Math.floor(amount / 20), amount % 20]);
        assert.deepEqual(packet.patch, { funds: p.funds, remainder: p.remainder });
        const hud = confirmedIncome({ ...packet, c: h.c, self: p });
        assert.equal(hud.bonus, isBlue ? blueRate : redRate);
        assert.equal(hud.enemyDouble, hud.bonus ? 0 : warning);
        h.sync(slot, { id: h.matchId, slot, tick: tick - 5 });
        const resumed = h.seats[slot].packets.at(-1);
        assert.equal(resumed.after, tick - 5);
        assert.deepEqual([resumed.self.funds, resumed.self.remainder], [p.funds, p.remainder]);
        assert.deepEqual(confirmedIncome({ ...resumed, c: h.c }), hud);
      }
    }
    assert.equal(h.ledger.log.length, 9);
  }
});

test('确认帧与本地画面分离，争议、追帧、缺快照时不报双矿，重投后恢复', () => {
  const h = room(1, 88);
  until(h, 890);
  h.ledger.through = 880;
  for (const slot of [0, 3]) vote(h, slot, 890, '', '220');
  until(h, 900);
  h.sync(0);
  const snapshot = h.seats[0].packets.at(-1);
  assert.equal(confirmedIncome(snapshot).enemyDouble, 1);
  assert.equal(confirmedIncome({ ...snapshot, catching: true }).enemyDouble, 0);
  assert.equal(confirmedIncome({ ...snapshot, confirmedMines: undefined }).enemyDouble, 0);
  vote(h, 0, 900, '', '220');
  vote(h, 3, 900, '', '240');
  const checking = h.seats[0].packets.at(-1);
  assert.equal(checking.checking, 891);
  assert.equal(confirmedIncome(checking).enemyDouble, 0);
  assert.deepEqual([h.players[3].funds, h.players[3].remainder], [806, 0]);
  vote(h, 3, 900, '', '220');
  const paid = h.seats[0].packets.at(-1);
  assert.equal(paid.checking, null);
  assert.equal(confirmedIncome({ ...snapshot, ...paid }).enemyDouble, 1.5);
  assert.deepEqual([h.players[3].funds, h.players[3].remainder], [807, 1]);
});

test('矿站灯、雷达与矿收栏在轮换和重连时读取同一帧', () => {
  const g = { world: { tick: 2106 }, c: { lanes: { seed: 0, economyVersion: LANE_ECONOMY_VERSION } }, self: { side: 'BLUE' },
    confirmed: 2090, confirmedMines: [1,4] };
  const committed = mineDisplay(g);
  assert.equal(committed.rich, 'north');
  const legacy = mineDisplay({ ...g, c: { lanes: { seed: 0 } } });
  assert.equal(legacy.rich, committed.rich);
  assert.equal(legacy.mines.north.rate, 1.5);
  assert.deepEqual(committed.mines.north, { side: 'BLUE', rate: 1 });
  assert.deepEqual(committed.mines.south, { side: 'RED', rate: 0 });
  const ahead = mineDisplay({ ...g, world: { tick:2090 }, confirmed:2100, confirmedMines:[1,2] });
  assert.equal(ahead.rich, 'south');
  assert.equal(ahead.mines.south.rate, 1);
  const recovering = mineDisplay({ ...g, catching:true });
  assert.equal(recovering.rich, 'south');
  assert.deepEqual(recovering.mines, {});
});

test('轮换当帧用新方向，工资分界及持一矿总收入对照旧配置', () => {
  const h = room(2, 88);
  until(h, 2100);
  h.ledger.through = 2090;
  for (const slot of [0, 1, 3]) vote(h, slot, 2100, '', '120');
  // North 9 rich + 1 ordinary, south 9 ordinary + 1 rich.
  for (const p of h.players.filter(Boolean)) {
    assert.equal(p.funds, 1345);
    assert.equal(p.remainder, p.side === 'BLUE' ? 19 : 11);
    h.sync(p.slot);
    assert.equal(confirmedIncome(h.seats[p.slot].packets.at(-1)).bonus, p.side === 'BLUE' ? 0.5 : 1);
  }
  const old = { seed: 88, version: 1 };
  const wages = room(1);
  for (const [tick, wage] of [[1, 9], [3600, 9], [3601, 11], [9000, 11], [9001, 14]]) {
    until(wages, tick - 1);
    const p = wages.players[0];
    const before = p.funds * 20 + p.remainder;
    wages.step();
    assert.equal(p.funds * 20 + p.remainder - before, wage);
    assert.equal(rate20(tick, h.c.lanes), wage);
    assert.equal(baseIncomeAt(h.c, tick - 1), wage / 2);
    assert.equal(baseIncomeAt({ lanes: old }, tick - 1), (wage - 1) / 2);
    for (const lane of ['north', 'south'])
      assert.equal(wage + mineRate20(h.c.lanes, tick, lane), rate20(tick, old) + mineRate20(old, tick, lane));
  }
});

test('经济版本不改同种子同操作的首抽、出兵包与旧配置战斗回放', () => {
  const current = room(1), old = room(1);
  delete old.c.lanes.economyVersion;
  old.c.economy.baseIncome = 4;
  const hashes = [current, old].map((h) => {
    for (const p of h.players.filter(Boolean)) draw(h, p);
    until(h, 550);
    const w = new RbWorld(wire(h.c), wire(h.pool));
    for (const packet of h.history) w.enqueue(wire(packet));
    while (w.tick < 550) w.stepTick();
    return w.computeHash();
  });
  assert.equal(current.c.lanes.version, 1);
  assert.deepEqual(current.players[0].plotUnits, old.players[0].plotUnits);
  assert.deepEqual(current.history, old.history);
  assert.equal(current.history.length, 2);
  assert.equal(hashes[0], hashes[1]);
});

test('双路驻军实战分票，独立复算补齐双矿到终局且每席只入账一次', async () => {
  const h = room(2, 88);
  h.c.lanes.limit = 950;
  for (const slot of [0, 1]) {
    draw(h, h.players[slot]);
    move(h, h.players[slot], 6, slot * 2);
  }
  until(h, 950);
  const w = new RbWorld(h.c, h.pool);
  for (const packet of h.history) w.enqueue(wire(packet));
  let earned = 0;
  while (w.tick < 950) {
    w.stepTick();
    for (const lane of ['north', 'south']) {
      const m = w.lanes[lane];
      if (m.owner === 'BLUE' && !m.paused) earned += lane === 'north' && w.tick >= 900 ? 2 : 1;
    }
  }
  assert.ok(earned > 0);
  for (const slot of [0, 1, 3, 4]) vote(h, slot, 10, '', slot < 3 ? '110' : '220');
  assert.equal(h.ledger.through, 0);
  h.ledger.verify(h);
  await new Promise((resolve) => h.ledger.worker.once('exit', resolve));
  assert.equal(h.winner, 'DRAW');
  assert.equal(h.ledger.through, 950);
  assert.deepEqual(h.ledger.mines, [1, 1]);
  for (const slot of [0, 1, 3, 4]) {
    vote(h, slot, 950, 'DRAW', '110');
    const p = h.players[slot];
    const amount = 950 * 9 + (slot < 3 ? 4000 + earned : 8000);
    assert.equal(p.funds * 20 + p.remainder, amount);
    const end = h.seats[slot].packets.findLast((m) => m.type === M.S2C_SELF_ECON_STATE);
    assert.deepEqual(end.patch, { funds: p.funds, remainder: p.remainder });
    assert.equal(end.confirmed, 950);
  }
});

test('重放重投能消除暂时分歧，分歧期间单方退出不令对方自动胜出', () => {
  const h = room(1);
  until(h, 10);
  vote(h, 0, 10, 'BLUE');
  vote(h, 3, 10, 'RED');
  const ws = h.seats[3].ws;
  h.seats[3].ws = null;
  h.refreshQuorum(1);
  assert.equal(h.winner, null);
  assert.equal(h.ledger.through, 0);
  h.seats[3].ws = ws;
  h.refreshQuorum(2);
  h.sync(3);
  assert.equal(h.seats[3].packets.at(-1).checking, 1);
  vote(h, 0, 10);
  vote(h, 3, 10);
  assert.equal(h.ledger.through, 10);
  assert.equal(h.ledger.checking, null);
  assert.equal(h.ledger.worker, undefined);
});

test('独立复算裁决持续分歧，核对已入账前缀，失败时无效局不发奖且可返房', async () => {
  for (const inconsistent of [false, true]) {
    const h = room(1);
    h.c.lanes.limit = 20;
    const saved = [];
    h.saveMatch = (r) => saved.push(r.winner);
    until(h, 20);
    for (const i of [0, 3]) vote(h, i, 10, '', inconsistent ? '100' : '000');
    const balance = h.players[0].funds;
    vote(h, 0, 20, 'BLUE', '100');
    vote(h, 3, 20, 'RED', '200');
    h.ledger.verify(h);
    h.sync(0);
    assert.equal(h.seats[0].packets.at(-1).checking, 11);
    const worker = h.ledger.worker;
    await new Promise((resolve) => worker.once('exit', resolve));
    const result = inconsistent ? 'INVALID' : 'DRAW';
    assert.equal(h.winner, result);
    assert.equal(h.ledger.through, inconsistent ? 10 : 20);
    assert.equal(h.ledger.pending.size, 0);
    vote(h, 0, 20, 'BLUE');
    h.finish('BLUE', 20);
    assert.deepEqual(saved, [result]);
    assert.equal(h.players[0].funds, balance);
    h.sync(0);
    const response = h.seats[0].packets.at(-1);
    assert.equal(h.seats[0].cups || 0, 0);
    if (inconsistent) assert.equal(response.settlement, null);
    else {
      const values = new Map();
      const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
      assert.equal(settle(storage, response.settlement), true);
      assert.equal(settle(storage, response.settlement), false);
      const data = settlementData({ ...response, world: new RbWorld(h.c, h.pool) });
      assert.equal(data.draw, true);
      assert.equal(data.me.delta, '0');
    }
    h.returnRoom(h.seats[0]);
    h.returnRoom(h.seats[3]);
    assert.equal(h.running, false);
    assert.equal(h.winner, null);
  }
});

test('三路开局自动购买与额外刷兵已解锁，预留资金与首波锁定独立生效', () => {
  for (const size of [1, 2]) {
    const h = room(size), p = h.players[0];
    assert.equal(p.levels.B, 1);
    assert.equal(p.levels.C, 1);
    assert.equal(p.autoBuy, false);
    assert.ok(!p.engineeringBay && p.randomSpawnUnlocked);
    const auto = (args) => h.act(p, { type: M.C2S_SET_AUTOMATION, key: 'B', ...args });
    auto({ reserve: 200 });
    auto({ value: true });
    assert.equal(p.funds, 200);
    assert.equal(p.plotUnits.length, 1);
    assert.throws(() => h.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', enabled: true }));
    const mark = () => h.act(p, { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: p.plotUnits[0].id });
    mark();
    until(h, 284);
    assert.equal(h.history.length, 0);
    assert.ok(!h.locked);
    until(h, 285);
    assert.ok(h.locked);
    until(h, 300);
    const { spawns } = h.history[0].seats[0];
    assert.ok([3, 4].includes(spawns.length));
    assert.equal(spawns.filter((u) => !u.extra).length, 1);
    assert.ok(spawns.every((u) => u.x < -CORE_X));
    move(h, p, 6, 0);
    assert.throws(mark);
    h.act(p, { type: M.C2S_BUILD_TECH, key: 'engineeringBay', col: -2, row: 0 });
    for (const key of ['B', 'C']) assert.throws(() => h.act(p, { type: M.C2S_START_UPGRADE, key }));
    h.act(p, { type: M.C2S_START_UPGRADE, key: 'D' });
    h.act(p, { type: M.C2S_DEMOLISH_TECH, key: 'engineeringBay' });
    assert.ok(p.autoBuy && p.randomSpawnUnlocked);
  }
  const classic = new WaveSyncHost(c, units, 77).players[0];
  assert.equal(classic.levels.B + classic.levels.C, 0);
});

test('红蓝备战区设施、主区、南北矿格全部镜像，前哨无法直接压住占点圈', () => {
  for (const size of [1, 2]) {
    const h = room(size), plots = layoutPlots(h.c.map.plot);
    for (let seat = 0; seat < size; seat++) {
      const blue = plots[seat], red = plots[seat + 3];
      assert.equal(blue.originY, red.originY);
      for (let col = -2; col <= 7; col++) for (let row = 0; row < 4; row++) {
        const x = plotX(blue, col), y = blue.originY + row + 0.5;
        assert.equal(x, -plotX(red, col));
        const cell = plotCell(red, -x, y);
        assert.deepEqual(cell, plotCell(blue, x, y));
        assert.equal(cell.col, col);
        assert.equal(cell.row, row);
        assert.equal(cell.workshop, col < 0);
        assert.equal(!!cell.post, col >= 6 && row % 2 * 2 + col - 6 < blue.postCount);
        assert.equal(surface(x, y), null);
      }
    }
    assert.equal(STATUE_X - POST_X, CORE_X - STATUE_X);
    assert.ok(POST_X - h.c.outpost.rangeTiles > STORM_RADIUS);
    assert.ok(HUB_RADIUS > STORM_RADIUS);
    assert.ok(linked({ x: 0, y: 3 }, { x: 0, y: 7 }));
    for (const x of [-10, 10]) for (const y of [-7, 7]) assert.equal(surface(x, y), null);
  }
});

test('飞行驻军可接管矿点，增殖副本不读条，空中主力可占中', () => {
  const h = room(), w = new RbWorld(h.c, h.pool);
  const guard = { side: 'BLUE', x: 0, y: MINE_Y, hp: 100, maxHp: 100, cardId: 99, air: true,
    task: 'guard', tier: 1, lane: 'south', visible: false };
  const main = { ...guard, cardId: 100, y: 0, visible: true, lane: 'mid', task: 'main' };
  w.all.push(guard, main, { ...main, side: 'RED', extra: true }, { ...guard, side: 'RED', token: true });
  w.tick = 900;
  for (let i = 0; i < 50; i++) { w.tick++; beforeCombat(w); settleLanes(w); }
  assert.equal(w.lanes.south.owner, 'BLUE');
  assert.equal(w.lanes.south.paused, false);
  assert.equal(w.lanes.storm.points, -72);
});

test('驻守棋子拖回主区时保留原士兵和生命，从桥口加入中路，同波不会重复刷兵', () => {
  for (const [slot,lane,row] of [[0,'north',0],[3,'south',2]]) {
    const h = room(), p = h.players[slot], w = new RbWorld(h.c,h.pool);
    draw(h,p);
    move(h,p,6,row);
    until(h,300);
    landWave(w,h.history[0]);
    const guard = w.all.find((u) => u.sourceKey);
    Object.assign(guard,{ x:slot ? 2 : -2, y:row ? 12 : -12, hp:117, stationed:true, speed:1 });
    order(h,p,lane);
    move(h,p,2,1);
    until(h,700);
    landWave(w,h.history[1]);
    assert.equal(guard.hp,117);
    assert.equal(guard.task,'main');
    assert.equal(guard.sourceKey,undefined);
    assert.deepEqual(w.all.filter((u) => u.cardId === guard.cardId),[guard]);
    assert.ok(!w.lanes.returning?.length);
    for (let i = 0; i < 190 && guard.lane !== 'mid'; i++) {
      w.stepTick();
      assert.ok(Math.abs(guard.x)<4.4 && surface(guard.x,guard.y,guard.radius));
    }
    assert.equal(guard.lane,'mid');
    until(h,1100);
    landWave(w,h.history[2]);
    assert.equal(w.all.filter((u) => u.cardId === guard.cardId).length,2);
  }
});

test('南北驻军从矿盘边缘经直桥主动撤防入中，来源锁不补刷，召回逐帧走回基地', () => {
  for (const [slot, lane, row] of [[0, 'north', 0], [0, 'south', 2], [3, 'north', 0], [3, 'south', 2]]) {
    const h = room(), p = h.players[slot], w = new RbWorld(h.c, h.pool);
    draw(h, p);
    move(h, p, 6, row);
    until(h, 300);
    landWave(w, h.history[0]);
    const guard = w.all.find((u) => u.sourceKey);
    const direction = slot ? -1 : 1, startY = (row ? 1 : -1) * MINE_Y;
    Object.assign(guard, { x: -direction * 3.5, y: startY, speed: 1, stationed: true });
    executeOrder(w, order(h, p, lane, 'raid'));
    assert.equal(guard.task, 'raid');
    let bridge = false;
    for (let i = 0; i < 240 && guard.x * direction < 3; i++) {
      w.stepTick();
      if (Math.abs(guard.y) < 8.5 && Math.abs(guard.y) > 6.5) {
        assert.ok(Math.abs(guard.x) <= 1.8);
        bridge = true;
      }
      assert.ok(surface(guard.x, guard.y, guard.radius));
    }
    assert.ok(bridge && guard.x * direction >= 3 && Math.abs(guard.y) < HALF_WIDTH);
    landWave(w, h.history[0]);
    assert.deepEqual(w.all.filter((u) => u.sourceKey), [guard]);
    order(h, p, lane, 'recall');
    until(h, 700);
    landWave(w, h.history[1]);
    const old = w.lanes.returning.find((u) => u.id === guard.id);
    assert.equal(old.x, guard.x);
    assert.equal(old.y, guard.y);
    assert.ok(!w.all.includes(guard));
    for (let i = 0; i < 300 && w.lanes.returning.length; i++) {
      const x = old.x, y = old.y;
      w.stepTick();
      assert.ok(Math.hypot(old.x - x, old.y - y) <= old.speed / 10 + 1e-5);
      assert.ok(surface(old.x, old.y));
    }
    assert.equal(w.lanes.returning.length, 0);
    assert.equal(old.x, -direction * FORK_X);
    assert.ok(w.events.some((e) => e.event === 'RECALL' && e.id === guard.id));
  }
});

test('private decks use a shared seeded menu, preserve reconnect and exclude unselected options', () => {
  const h = room(1, 77, true);
  const last = (slot) => h.seats[slot].packets.at(-1);
  const menu = last(0);
  assert.equal(menu.type, M.S2C_LANE_DRAFT);
  assert.deepEqual(menu.rows, last(3).rows);
  assert.deepEqual(menu.rows.map((r) => r.length), [8, 8, 7, 6, 5]);
  assert.equal(new Set(menu.rows.flat().map((d) => d.family || d.id)).size, 34);
  const picks = wire(menu.picks);
  h.step();
  h.advanceClock(10000);
  assert.equal(h.tick, 0);
  assert.throws(() => h.act(h.players[0], { type: M.C2S_DRAW_UNIT, col: 0, row: 0 }));
  const submit = (slot, picks, lock = true) =>
    h.selectDeck(slot, { picks, draftId: menu.draftId, lock }, 11000);
  for (const bad of [[], [[0]], null, [0,1,2,3,4,4], [0,1,2,3,4,9], [0,1,2,3,4,'5']]) {
    submit(0, [bad, ...picks.slice(1)]);
    assert.equal(last(0).rejected, true);
    assert.equal(h.draft.locked.size, 0);
  }
  for (const row of picks) row[row.length - 1] = row.length;
  submit(0, picks, false);
  h.sync(0, null, 11000);
  assert.deepEqual(last(0).picks, picks);
  assert.equal(last(0).remaining, 34000);
  submit(0, picks);
  assert.equal(last(3).ready, 1);
  assert.equal(last(3).picks, undefined);
  submit(0, menu.picks);
  submit(3, menu.picks);
  assert.equal(h.draft, null);
  assert.equal(last(3).deck.length, 24);
  assert.deepEqual(last(0).pool, last(3).pool);
  assert.notDeepEqual(last(0).deck, last(3).deck);
  const own = new Set(last(0).deck);
  for (const [tier, row] of picks.entries()) {
    assert.deepEqual(h.personalPools[0][tier + 1].map((u) => u.id), row.map((i) => menu.rows[tier][i].id));
  }
  h.advanceClock(11100);
  assert.equal(h.tick, 1);
  const p = h.players[0];
  p.funds = 5000;
  for (let i = 0; i < 12; i++) h.act(p, { type: M.C2S_DRAW_UNIT, col: i % 6, row: Math.floor(i / 6) });
  assert.ok(p.plotUnits.every((u) => own.has(u.unitId)));
  const a = p.plotUnits.find((u, i, arr) => arr.some((v) => v.id !== u.id && v.unitId === u.unitId));
  const b = p.plotUnits.find((u) => u.id !== a.id && u.unitId === a.unitId);
  h.act(p, { type: M.C2S_REQUEST_MERGE, a: a.id, b: b.id });
  assert.ok(p.offer.options.length && p.offer.options.every((u) => own.has(u.unitId)));
  h.sync(0);
  assert.deepEqual(last(0).deck, [...own]);
});

test('draft timeout keeps last valid picks without consuming economy or random draws', () => {
  const h = room(2, 120, true), ref = room(2, 120);
  h.advanceClock(44999);
  assert.equal(h.tick, 0);
  h.advanceClock(45000);
  assert.equal(h.draft, null);
  assert.deepEqual(h.personalPools[1], ref.pool);
  assert.equal(h.players[0].funds, ref.players[0].funds);
  assert.equal(h.rng(), ref.rng());
  h.advanceClock(45100);
  assert.equal(h.tick, 1);
});
