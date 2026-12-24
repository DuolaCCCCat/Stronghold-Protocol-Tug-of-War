import { frameLoop, drawFrame, reconnectState, loadQueue, timed } from '../public/rb/reconnect.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { safePair } from '../server/match_rb/standardBoard.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { settleLanes } from '../server/sim_rb/laneObjectives.js';
import { frontline, antiAir } from '../server/sim_rb/merge.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { STANDARD, standardConfig } from '../shared/rb_threeLane.js';
import { standardDepth } from '../shared/rb_standardFormation.js';
import { commanderSeats, layoutPlots, plotCell, plotX } from '../public/rb/plotLayout.js';
import { commanderCast, drawCommanders, loadCommanders, prepareCommanders, seatPose } from '../public/rb/CommanderSeats.js';
import { FogOfWar } from '../public/rb/fogOfWar.js';

const { c: base, units } = library.get();
const slots = [0,1,3,4];
const wire = data => JSON.parse(JSON.stringify(data));
function match(t) {
  const r = new WaveSyncHost(base,units,77);
  r.variant = STANDARD;
  r.teamLimit = 2;
  for (const i of slots) r.setBot(i,true);
  r.start();
  t.after(() => r.ledger.close());
  r.bots.clear();
  return r;
}
function add(r,p,tier,col,row,index=0) {
  const id = ++r.serial;
  p.plotUnits.push({ id, ownerId:p.id, unitId:r.pool[tier][index].id, locked:false, col, row });
  return id;
}

test('标准房限定四席，射程不碰中圈，六个纵深都在己方核心后方', t => {
  const empty = new WaveSyncHost(base,units,77);
  empty.variant = STANDARD;
  empty.teamLimit = 2;
  for (const i of [0,1,3]) empty.setBot(i,true);
  assert.throws(() => empty.start());
  assert.throws(() => standardConfig(base,3,77,units));
  const r = match(t);
  assert.deepEqual(Object.values(r.pool).map(row => row.length),[6,6,6,5,4,4]);
  const w = new RbWorld(r.c,r.pool);
  for (const sign of [-1,1]) {
    const us = w.all.filter(u => Math.sign(u.x) === sign);
    const core = us.find(u => u.kind === 'boss');
    const tower = us.find(u => u.kind === 'statue');
    assert.equal(sign*tower.x - tower.range - r.c.lanes.radius,3);
    assert.equal(sign*(core.x - tower.x),8);
    for (let i=0;i<6;i++) {
      const x = standardDepth(i,r.c.lanes);
      assert.ok(x > sign*core.x && x < r.c.map.corridor.walkableXBounds[1]);
    }
  }
  for (const p of r.players.filter(Boolean)) {
    assert.ok(frontline(r.defs[p.plotUnits[0].unitId]));
    assert.ok(antiAir(r.defs[p.plotUnits[1].unitId]));
    assert.equal(p.funds,200);
    assert.equal(p.benches.length,6);
    assert.equal(p.capacity,14);
  }
});

test('蓝 A、蓝 B、红 A、红 B 从左到右同排，敌方不显示，所有出战格与候补格可逆', t => {
  const { map } = match(t).c;
  const original = structuredClone(map);
  const plots = layoutPlots(map.plot);
  const row = plots.filter(p=>!p.inactive);
  for (const [i,p] of row.entries()) {
    assert.ok(Math.abs(p.cx+row[3-i].cx)<1e-8);
    if (i === 2) assert.equal(p.left-row[1].left-row[1].width,map.plot.commandGap);
    else if (i) assert.ok(Math.abs(p.cx-row[i-1].cx-map.plot.islandSpacing)<1e-8);
  }
  assert.deepEqual(row.map(p=>p.slot),slots);
  const seats = commanderSeats(plots);
  assert.deepEqual(seats.map(s => s.slot), slots);
  for (const s of seats) {
    assert.equal(s.x > 0, s.slot >= 3);
    assert.ok(Math.abs(s.x) + 1.9 < row[2].left);
    for (const p of row) {
      const hit = plotCell(p,s.x,s.z);
      assert.ok(!hit.inside && !hit.workshop);
    }
    for (const other of seats) if (other !== s)
      assert.ok(Math.hypot(other.x-s.x,other.z-s.z) > 2.7);
  }
  for (let i=0;i<4;i++) {
    const p = row[i];
    assert.equal(p.cz,row[0].cz);
    assert.ok(p.originY > map.corridor.walkableYBounds[1]);
    assert.equal(p.cx<0,i<2);
    if (i) assert.ok(row[i-1].left+row[i-1].width < p.left);
  }
  for (const i of slots) {
    const fog = new FogOfWar(i<3 ? 'BLUE':'RED',map);
    for (const p of row) assert.equal(fog.point(p.cx,p.cz), (i<3)===(p.slot<3));
    const plot = plots[i];
    for (let row=0;row<8;row++) for (let col=-1;col<6;col++) {
      const p = plotCell(plot,plotX(plot,col),plot.originY+row+.5);
      assert.deepEqual([p.col,p.row,p.inside,p.workshop],[col,row,col>=0,col<0 && row>0 && row<7]);
    }
  }
  assert.deepEqual(map,original);
});

test('标准经济按十秒结算，25 分钟停止发钱、招募和增兵', t => {
  const r = match(t), p = r.players[0];
  for (const [tick,delta] of [[99,0],[100,80],[3000,80],[3100,100],[6000,100],[6100,120],[14900,120],[15000,0]]) {
    const before = p.funds;
    r.tick = tick-1;
    r.advance();
    assert.equal(p.funds-before,delta);
  }
  assert.throws(() => r.act(p,{type:M.C2S_DRAW_UNIT,col:0,row:1}));
  r.next = 15000;
  r.laneWave(15000);
  assert.deepEqual(r.history,[]);
  const w = new RbWorld(r.c,r.pool);
  w.tick = 14999;
  for (let n=0;n<29;n++) w.stepTick();
  assert.equal(w.lanes.winner,'');
  w.stepTick();
  assert.equal(w.lanes.winner,'DRAW');
});

test('满编购买进入候补，换入保留人数，候补不随波出战，增援标记自动换人', t => {
  const r = match(t), p = r.players[0];
  p.autoBuy = true;
  p.autoMerge = 0;
  p.funds = 5000;
  r.automate(p);
  assert.equal(p.plotUnits.length,20);
  assert.equal(p.plotUnits.filter(u => u.col<0).length,6);
  const reserve = p.plotUnits.find(u => u.col<0), front = p.plotUnits[0];
  const move = (col,row) => r.act(p,{type:M.C2S_MOVE_PLOT_UNIT,plotUnitId:reserve.id,col,row});
  assert.throws(() => move(0,7));
  move(front.col,front.row);
  assert.equal(front.col,-1);
  assert.notEqual(front.id,p.randomSpawnTargetPlotUnitId);
  r.laneWave(235);
  const {spawns} = r.locked.seats[0];
  assert.equal(spawns.filter(u => !u.extra).length,14);
  assert.equal(spawns.filter(u => u.extra).length,1);
  assert.ok(spawns.some(u => u.cardId === reserve.id));
  assert.ok(!spawns.some(u => u.cardId === front.id));
});

test('预约 VI 绑定两张 V，移动保留，锁定解除，16 分钟兑现且同席只出一个 VI', t => {
  const r = match(t), p = r.players[0];
  const a = add(r,p,5,1,6), b = add(r,p,5,2,6,1);
  function queue() {
    r.act(p,{type:M.C2S_REQUEST_MERGE,a,b});
    r.act(p,{type:M.C2S_CONFIRM_MERGE,index:p.offer.options.findIndex(o=>o.tier===6)});
    assert.deepEqual(p.reservation.materialIds,[a,b]);
    assert.equal(p.offer,null);
  }
  queue();
  r.act(p,{type:M.C2S_MOVE_PLOT_UNIT,plotUnitId:a,col:-1,row:1});
  assert.deepEqual(p.reservation.materialIds,[a,b]);
  for (let i=0;i<2;i++) r.act(p,{type:M.C2S_TOGGLE_LOCK_PLOT_UNIT,plotUnitId:b});
  assert.equal(p.reservation,null);
  queue();
  r.tick = 9598;
  r.next = 9850;
  r.step();
  assert.ok(p.reservation);
  r.step();
  assert.equal(p.reservation,null);
  const vi = p.plotUnits.filter(u => r.defs[u.unitId].tier === 6);
  assert.equal(vi.length,1);
  assert.equal(vi[0].col,-1);
  r.act(p,{type:M.C2S_MOVE_PLOT_UNIT,plotUnitId:vi[0].id,col:2,row:6});
  while (r.tick < 9850) r.step();
  assert.equal(r.history[0].seats[0].spawns.filter(u => u.unitId === vi[0].unitId).length,1);
});

test('16:20 工资到账，16:23.4 确认赶上本波，锁定帧后的确认顺延一波', t => {
  for (const delay of [0,34,35,36]) {
    const r = match(t), p = r.players[0];
    const a = add(r,p,5,1,6), b = add(r,p,5,2,6,1);
    p.funds = 80;
    r.tick = 9799;
    r.next = 9850;
    r.step();
    assert.equal(p.funds,200);
    r.act(p,{type:M.C2S_DRAW_UNIT,col:3,row:6});
    assert.equal(p.funds,0);
    r.act(p,{type:M.C2S_REQUEST_MERGE,a,b});
    while (r.tick < 9800 + delay) r.step();
    r.act(p,{type:M.C2S_CONFIRM_MERGE,index:p.offer.options.findIndex(o=>o.tier===6)});
    while (r.tick < 10150) r.step();
    const wave = r.history.find(m=>m.seats[0].spawns.some(u=>r.defs[u.unitId].tier===6));
    assert.equal(wave.spawnTick,delay < 35 ? 9850 : 10150);
  }
});

test('卖出材料撤销 VI 预约，正常兑现不会关掉另一组合成选择', t => {
  for (const sell of [false,true]) {
    const r = match(t), p = r.players[0];
    const a = add(r,p,5,1,6), b = add(r,p,5,2,6,1);
    r.act(p,{type:M.C2S_REQUEST_MERGE,a,b});
    r.act(p,{type:M.C2S_CONFIRM_MERGE,index:p.offer.options.findIndex(o=>o.tier===6)});
    if (sell) r.act(p,{type:M.C2S_SELL_PLOT_UNIT,plotUnitId:b});
    assert.equal(!!p.reservation,!sell);
    const other = [add(r,p,3,3,6),add(r,p,3,4,6,1)];
    r.act(p,{type:M.C2S_REQUEST_MERGE,a:other[0],b:other[1]});
    const before = wire(p.offer.options);
    r.tick = 9599;
    r.next = 9850;
    r.step();
    assert.deepEqual(p.offer.materialIds,other);
    assert.deepEqual(wire(p.offer.options),before);
    assert.equal(p.plotUnits.some(u=>r.defs[u.unitId].tier===6),!sell);
  }
});

test('空军可占点，增援副本无效，争夺和空圈冻结，反占双倍，爱国者死后再计休整', t => {
  const r = match(t), w = new RbWorld(r.c,r.pool);
  const body = { x:0,y:0,task:'main',visible:true,hp:1,air:true };
  const blue = { ...body,cardId:1,side:'BLUE',extra:true };
  const red = { ...body,cardId:2,side:'RED' };
  const s = w.lanes.storm;
  w.all.push(blue);
  w.tick = 749;
  const run = n => { while (n--) { w.tick++; settleLanes(w); } };
  run(2);
  assert.equal(s.points,0);
  blue.extra = false;
  run(20);
  w.all.push(red);
  run(10);
  assert.equal(s.points,-20);
  blue.x = 4;
  run(5);
  assert.equal(s.points,-10);
  red.x = 4;
  run(10);
  assert.equal(s.points,-10);
  blue.x = 0;
  run(289);
  assert.equal(s.round,0);
  run(1);
  const boss = w.all.find(u=>u.golem);
  assert.equal(boss.unitId,'enemy_1506_patrt');
  run(750);
  assert.equal(s.round,1);
  assert.equal(s.ready,null);
  boss.hp = 0;
  run(1);
  assert.equal(s.ready,w.tick+450);
  run(449);
  assert.equal(s.points,0);
  run(1);
  assert.equal(s.points,-1);
});

test('自动合成保护增援和最后两张前排，候补与场上配对优先保留场上位置', t => {
  const r = match(t), p = r.players[0];
  const soldier = p.plotUnits[0], index = r.pool[1].findIndex(u => u.id === soldier.unitId);
  p.plotUnits = [soldier];
  const other = add(r,p,1,1,1,index);
  p.randomSpawnTargetPlotUnitId = null;
  assert.equal(safePair(p,r.defs,3),undefined);
  p.randomSpawnTargetPlotUnitId = soldier.id;
  const reserve = add(r,p,1,-1,1,index);
  p.plotUnits.reverse();
  assert.deepEqual(safePair(p,r.defs,3),[other,reserve]);
  r.automate(p);
  assert.equal(p.plotUnits.length, 3);
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', enabled: true });
  assert.equal(p.autoMerge, 3);
  r.automate(p);
  assert.equal(p.plotUnits.length,2);
  assert.ok(p.plotUnits.every(u => u.col>=0));
  assert.ok(p.plotUnits.includes(soldier));
});

test('十分钟第二增援只在对照组启用，两个标记分开且不可同时指向同一张', t => {
  const r = match(t), p = r.players[0];
  r.tick = 6000;
  r.resolveStandard(p);
  assert.equal(p.extraSlot,false);
  r.c.lanes.doubleMark = true;
  r.resolveStandard(p);
  assert.ok(p.secondTarget && p.secondTarget !== p.randomSpawnTargetPlotUnitId);
  assert.throws(() => r.act(p,{ type:M.C2S_ASSIGN_RANDOM_SPAWN, second:true,
    plotUnitId:p.randomSpawnTargetPlotUnitId }));
  r.next = 6250;
  r.laneWave(6235);
  assert.deepEqual(r.locked.seats[0].spawns.filter(s=>s.extra).map(s=>s.reinforcement).sort(),[0,1]);
});

test('旧增援未阵亡时交换两枚标记，另一标记空出也不能复制同一张棋子', t => {
  const r = match(t), p = r.players[0];
  r.c.lanes.doubleMark = true;
  r.tick = 6000;
  r.resolveStandard(p);
  r.next = 6250;
  r.laneWave(6235);
  const w = new RbWorld(r.c,r.pool);
  w.tick = 6249;
  w.enqueue(wire(r.locked));
  w.stepTick();
  const copies = () => w.all.filter(u=>u.extra && u.slot===0 && u.hp>0 && !u.dead);
  const old = copies().find(u=>u.reinforcement===1);
  assert.equal(copies().length,2);
  copies().find(u=>u.reinforcement===0).hp = 0;
  r.act(p,{type:M.C2S_ASSIGN_RANDOM_SPAWN,plotUnitId:old.cardId});
  for (const tick of [6550,6850]) {
    r.next = tick;
    r.laneWave(tick-15);
    w.tick = tick-1;
    w.enqueue(wire(r.locked));
    w.stepTick();
    assert.equal(copies().filter(u=>u.cardId===old.cardId).length,1);
    assert.equal(copies().find(u=>u.cardId===old.cardId).reinforcement,tick===6550?1:0);
    old.hp = 0;
  }
});

test('四席逐波与全量重放哈希相同，交叉确认 115 秒帧记录', t => {
  const r = match(t);
  for (const i of slots) r.seats[i] = { ws:{ readyState:1, send() {} } };
  r.refreshQuorum(4);
  const worlds = slots.map(i=>new RbWorld(wire(r.c),wire(r.pool),i+1));
  let index = 0;
  while (r.tick < 1150) {
    r.step();
    const packets = r.history.slice(index);
    index = r.history.length;
    for (const [j,w] of worlds.entries()) {
      for (const p of packets) {
        const packet = wire(p);
        if (j%2) packet.seats.reverse();
        w.enqueue(packet);
      }
      w.stepTick();
      for (const event of w.events.splice(0)) if (event.event === 'LANE_INTERVAL')
        r.report(slots[j],{...event, matchId:r.matchId});
      if (packets.length) r.report(slots[j],{type:M.C2S_STATE_HASH,tick:w.tick,hash:w.computeHash()});
    }
  }
  assert.equal(r.ledger.through,1150);
  assert.equal(r.hashMismatch,false);
  assert.deepEqual(r.history.map(p=>p.spawnTick),[250,550,850,1150]);
  const replay = new RbWorld(r.c,r.pool);
  for (const p of wire(r.history)) replay.enqueue(p);
  for (let i=0;i<r.tick;i++) replay.stepTick();
  const hash = replay.computeHash();
  for (const w of worlds) assert.equal(w.computeHash(),hash);
});

test('指挥台复用七套骨骼，公开施法按席位触发，私人技能仅自己可见', async t => {
  t.mock.method(globalThis,'fetch',async () => ({ ok:true, json: async () => units }));
  const models = await loadCommanders();
  assert.deepEqual(Object.keys(models).sort(), ['closure','faust','frost','glady','kalts2','patriot','w']);
  assert.equal(models.kalts2.id,'rb_op_kalts2');
  assert.equal(models.glady.id,'rb_op_glady');
  const pose = (action,age) => seatPose({action,tick:100},100+age);
  assert.equal(pose('relay',14).clip,'Skill_3_End');
  assert.equal(pose('denial',12).clip,'Skill_2_Attack');
  assert.equal(pose('hook',19).clip,'Skill_1_End');
  assert.equal(pose('maelstrom',23).clip,'Skill_3_Startup');
  assert.ok(pose('maelstrom',24).loop);
  assert.ok(pose('maelstrom',83).loop);
  assert.equal(pose('maelstrom',84).clip,'Skill_3_End');
  assert.equal(pose('maelstrom',96),null);
  for (const d of Object.values(models)) assert.ok(d.skel && d.idleClip && d.attackClip);
  const cast = { type: M.S2C_COMMAND, slot: 3, tick: 150 };
  const world = { queue: [cast], commands: [], tick: 149 };
  const game = { world, self: { energy: { tick: 150 } }, slot: 1 };
  assert.equal(commanderCast(game,3),null);
  world.tick++;
  assert.deepEqual(slots.map(i => commanderCast(game,i)),[null,150,150,null]);
  world.commands.push(world.queue.shift());
  world.tick += 12;
  assert.equal(commanderCast(game,3),150);
  world.tick++;
  assert.deepEqual(slots.map(i => commanderCast(game,i)),[null,null,null,null]);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
function seats(ids, models) {
  const players = ids.map((commander, slot) => ({ commander, slot }));
  const game = { slot:0, self:players[0], players, world:{ tick:1 } };
  const drawn = [], marks = [], sprites = [];
  const bridge = { generation:1, ready:true, renderer:{}, root:{ addChild:s => sprites.push(s) },
    P:{ Assets:{ load:async () => ({ valid:true }) }, Sprite:class {
      anchor = { set() {} };
      position = { set() {} };
    } },
    draw(id) { drawn.push(id); return true; } };
  const scene = { commandModels:models, commandSeats:players.map(({slot}) => ({slot,x:slot,z:0,level:0})),
    batch:(shape,x) => { if (shape === 'gem') marks.push(x); }, bridge };
  const draw = () => drawCommanders(scene,game,() => [0,0],() => 10,0,false);
  return { scene, bridge, draw, drawn, marks, sprites };
}

test('己方、他方和双方博士不等表，八人缺桥能力逐席占位，换桥不复用精灵', async t => {
  t.mock.method(globalThis,'fetch',async () => ({ ok:true, json:async () => units }));
  const models = await loadCommanders();
  for (const ids of [['doctor','w'], ['w','doctor'], ['doctor','doctor'], ['doctor', ...Object.keys(models)]]) {
    const f = seats(ids);
    f.draw();
    await flush();
    f.draw();
    f.draw();
    const count = ids.filter(id => id === 'doctor').length;
    assert.equal(f.sprites.length, count);
    f.scene.commandModels = models;
    f.draw();
    assert.equal(f.drawn.length, ids.length - count);
    f.scene.bridge = { ...f.bridge, generation:2 };
    f.draw();
    await flush();
    f.draw();
    assert.equal(f.sprites.length, count * 2);
  }
  for (const key of ['P','root','renderer','ready']) {
    const f = seats(['doctor',...Object.keys(models)], models);
    const saved = f.bridge[key];
    delete f.bridge[key];
    f.draw();
    assert.equal(f.marks.length, 8);
    f.bridge[key] = saved;
    f.draw();
    await flush();
    f.draw();
    assert.equal(f.sprites.length, 1);
  }
});

test('坏贴图和单席异常不影响后席，已销毁场景拒收迟到贴图与模型表', async t => {
  t.mock.method(globalThis,'fetch',async () => ({ ok:true, json:async () => units }));
  const f = seats(['doctor','w','frost'], await loadCommanders());
  f.bridge.P.Assets.load = async () => { throw Error('texture'); };
  f.bridge.draw = id => {
    if (id === 'commander-1') throw Error('rig');
    f.drawn.push(id);
    return true;
  };
  f.draw();
  await flush();
  f.draw();
  assert.deepEqual(f.drawn,['commander-2','commander-2']);
  assert.deepEqual(f.marks,[0,1,0,1]);
  const late = seats(['doctor']);
  const deferred = Promise.withResolvers();
  late.bridge.P.Assets.load = () => deferred.promise;
  late.draw();
  const table = prepareCommanders(late.scene);
  late.scene.disposed = true;
  deferred.resolve({ valid:true });
  await table;
  await flush();
  late.draw();
  assert.equal(late.sprites.length, 0);
  assert.equal(late.scene.commandModels, undefined);
});

test('损坏、缺项与非成功响应不发布指挥官表，可单独重试', async t => {
  let response;
  t.mock.method(globalThis,'fetch', async () => response);
  for (response of [{ ok:false,json:async () => units },{ ok:true,json:async () => [] },{ ok:true,json:async () => null }])
    await assert.rejects(loadCommanders());
  const scene = {};
  await prepareCommanders(scene);
  assert.ok(scene.commandError);
  response = { ok:true,json:async () => units };
  await Promise.all([prepareCommanders(scene),prepareCommanders(scene)]);
  assert.ok(scene.commandModels.w && !scene.commandError);
});

test('单帧绘制失败后只续约一次，模拟异常上抛，未知进度无百分比', () => {
  const queue = [], errors = [];
  let count = 0;
  const scene = { draw() { if (++count === 1) throw Error('draw'); return true; } };
  const start = frameLoop(time => drawFrame(scene, {}, time, null, e => errors.push(e)), fn => queue.push(fn));
  start();
  start();
  for (const time of [1,2,3]) {
    assert.equal(queue.length, 1);
    queue.shift()(time);
  }
  assert.equal(errors.length, 1);
  assert.equal(count, 3);
  assert.equal(queue.length, 1);
  frameLoop(() => { throw Error('sim'); }, fn => queue.push(fn))();
  assert.throws(() => queue.pop()(4), /sim/);
  assert.equal(reconnectState('assets',100).percent, null);
  assert.equal(reconnectState('replay',15000).timedOut, true);
});

function mockBridge(extra) {
  const source = readFileSync(new URL('../public/rb/Spine3DBridge.js', import.meta.url),'utf8');
  const scope = { loadQueue, timed, performance, console, setTimeout, clearTimeout, fxAtlas:() => ({ tex:{} }),
    BattleFx:class {}, ...extra };
  return runInNewContext(source.replace(/^import .*|^export \{.*$/gm,'').replaceAll('export ','') + '\nSpine3DBridge',scope);
}

test('桥原子发布，提前请求去重，失败可单飞重试，处置和超时丢弃迟到结果', async () => {
  let destroyed = 0, calls = 0, fail = true;
  const pixi = Promise.withResolvers(), late = Promise.withResolvers();
  const P = { Container:class { addChild() {} destroy() {} }, Graphics:class {},
    Renderer:class { destroy() { destroyed++; } } };
  const Bridge = mockBridge({ ensurePixi:() => pixi.promise,
    BattleFx:class { constructor() { if (fail) throw Error('fx'); } },
    loadSpineData:async ({skel}) => {
      calls++;
      if (skel === 'late') return late.promise;
      if (calls === 1) throw Error('model');
      return { animations:[] };
    } });
  const bridge = new Bridge({ append() {} });
  bridge.requestModel('w');
  bridge.requestModel('w');
  await flush();
  assert.equal(calls, 0);
  pixi.resolve(P);
  await flush();
  assert.equal(destroyed, 1);
  assert.ok(!bridge.ready && !bridge.renderer);
  fail = false;
  await Promise.all([bridge.retry(),bridge.retry()]);
  await flush();
  assert.ok(bridge.ready && bridge.fx && bridge.renderer);
  assert.equal(calls, 1);
  assert.equal(bridge.loaded, 0);
  assert.equal(bridge.data.has('w'),false);
  assert.equal(bridge.failed.size, 1);
  await Promise.all([bridge.retry(),bridge.retry()]);
  await flush();
  assert.equal(calls, 2);
  assert.equal(bridge.loaded, 1);
  bridge.requestModel('late');
  await flush();
  bridge.dispose();
  bridge.dispose();
  late.resolve({ animations:[] });
  await flush();
  assert.equal(bridge.loaded, 1);
  assert.equal(destroyed, 2);
  assert.equal(bridge.bars, null);
  assert.equal(bridge.renderer, null);
  assert.equal(bridge.ready, false);
  await assert.rejects(timed(new Promise(() => {}), 5), /timeout/);
});

test('桥初始化迟到不挂载，挂起的模型超时释放队列且旧结果不能覆盖重试', async () => {
  const pixi = Promise.withResolvers(), late = Promise.withResolvers();
  let mounts = 0, calls = 0;
  const P = { Container:class { addChild() {} destroy() {} }, Graphics:class {}, Renderer:class { destroy() {} } };
  const Bridge = mockBridge({ ensurePixi:() => pixi.promise,
    timed:(p, timeout) => timed(p, timeout ?? 10),
    loadSpineData:async () => ++calls === 1 ? late.promise : { name:'new' } });
  const parent = { append() { mounts++; } };
  const old = new Bridge(parent);
  old.dispose();
  pixi.resolve(P);
  await flush();
  assert.equal(mounts, 0);
  const bridge = new Bridge(parent);
  await bridge.initializing;
  assert.equal(mounts, 1);
  bridge.requestModel('hung');
  assert.equal(bridge.pending.size, 1);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(bridge.failed.size, 1);
  assert.equal(bridge.pending.size, 0);
  assert.equal(bridge.total, 1);
  bridge.retry();
  bridge.retry();
  await flush();
  late.resolve({ name:'old' });
  await flush();
  assert.equal(calls, 2);
  assert.equal(bridge.data.get('hung').name, 'new');
  assert.equal(bridge.loaded, 1);
  assert.equal(bridge.total, 1);
  bridge.dispose();
});

test('重连面板无未知进度数字，错误立即可重试且旧 ready 计时器不会隐藏错误', () => {
  let hide, disclose;
  const elements = { progress:{ removeAttribute(key) { delete this[key]; } } };
  const panel = { hidden:true, classList:{ toggle() {} }, querySelector:key => elements[key] ??= {} };
  const source = readFileSync(new URL('../public/rb/reconnectBoot.js', import.meta.url),'utf8');
  const recovery = runInNewContext(source.replace(/^import .*$/gm,'').replace('export const','const') + '\nrecovery', {
    reconnectState, recoveryStore:() => ({}), document:{ getElementById:() => panel },
    location:{ hash:'#TEST' }, sessionStorage:{}, performance, t:key => key,
    clearTimeout(id) { if (id === disclose) disclose = null; },
    clearInterval() {}, setInterval:() => 1,
    setTimeout(fn, ms) {
      if (ms === 250) return disclose = fn;
      assert.equal(ms, 420);
      return hide = fn;
    },
  });
  assert.ok(panel.hidden && disclose);
  const initial = disclose;
  recovery.show('sync');
  assert.equal(disclose, initial);
  recovery.close();
  assert.ok(panel.hidden && !disclose);
  recovery.show('connect');
  disclose();
  assert.equal(panel.hidden, false);
  recovery.show('replay', 3, 5);
  assert.equal(elements.progress.value, 64);
  recovery.show('assets');
  assert.ok(!('value' in elements.progress));
  assert.equal(elements.strong.textContent, '正在准备战场');
  assert.doesNotMatch(elements.small.textContent, /%|0\/0/);
  recovery.show('ready');
  recovery.show('partial');
  hide();
  assert.equal(panel.hidden, false);
  assert.equal(elements.footer.hidden, false);
  assert.equal(elements['.retry'].textContent, '重试资源');
  let attempts = 0;
  recovery.retry = () => attempts++;
  elements['.retry'].onclick();
  assert.equal(attempts, 1);
  recovery.close();
  assert.ok(panel.hidden);
});
