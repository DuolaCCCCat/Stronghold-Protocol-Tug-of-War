import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { beginBriefing, briefingFor, skipPreview, pickCommander, issueCommand, calibrate } from '../server/match_rb/commanders.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { STANDARD } from '../shared/rb_threeLane.js';
import { COMMANDERS, canCalibrate, commandPower, spAt, commandWait, relayLanding, relayDestination } from '../shared/rb_commanders.js';
import { standardForecast } from '../public/rb/plotLayout.js';
import { operatorSkill } from '../public/rb/skillFacts.js';

const { c, units } = library.get();
const slots = [0,1,3,4];
const wire = x => JSON.parse(JSON.stringify(x));
test('紫箭、投枪、地雷、D12 与涡流按施放时间成长，22 分钟后封顶', () => {
  const actions = ['arrow', 'spear', 'mine', 'bomb', 'maelstrom'];
  const powerAt = tick => actions.map(action => commandPower(action, tick));
  assert.deepEqual(powerAt(0), [800, 600, 352, 560, 928]);
  assert.deepEqual(powerAt(3000), [960, 720, 422, 672, 1114]);
  assert.deepEqual(powerAt(6000), [1080, 810, 475, 756, 1253]);
  assert.deepEqual(powerAt(7800), [1365, 1024, 601, 850, 1583]);
  assert.deepEqual(powerAt(9600), [1650, 1238, 726, 944, 1914]);
  assert.deepEqual(powerAt(13200), [2100, 1575, 924, 1093, 2436]);
  assert.deepEqual(powerAt(14400), powerAt(13200));
});

test('标准席位开局关闭自动合成并预设 III 阶', t => {
  const r = room(t);
  for (const slot of slots) {
    assert.equal(r.players[slot].autoMerge, 0);
    assert.equal(r.players[slot].autoMergeTier, 3);
  }
});

function room(t) {
  const r = new WaveSyncHost(c, units, 77);
  r.teamLimit = 2;
  r.variant = STANDARD;
  for (const slot of slots) r.setBot(slot, true);
  r.start();
  r.bots.clear();
  t.after(() => r.ledger.close());
  return r;
}
test('详情按定义取技能编号，四个席位的敌军施法者没有干员技能图标', t => {
  const r = room(t);
  const enemy = units.find(u => u.casting && !u.charId);
  const op = units.find(u => u.charId && u.slot === 3);
  assert.ok(op && enemy);
  const world = new RbWorld(r.c, { 1:[op,enemy] });
  for (const slot of slots) {
    const wave = { slot, ownerId:slot+1, side:slot<3?'BLUE':'RED',
      buffs:{hpMult:1, atkMult:1, defMult:1, resFlatBonus:0},
      spawns:[enemy,op].map((u,i)=>({unitId:u.id,slot,x:i,y:0})) };
    world.spawn(wave);
    for (const u of world.all.slice(-2)) {
      assert.equal(u.slot, slot);
      const skill = operatorSkill(world.defs[u.unitId]);
      if (u.charId) {
        assert.equal(skill.slot, 3);
        assert.ok(skill.icon.endsWith('_3.png'));
      } else assert.equal(skill, null);
    }
  }
});
test('赛前冻结计时、私密选人、重复与过期选择、重连、超时补选及加载', t => {
  const r = room(t);
  for (const slot of slots) r.seats[slot] = { ws:{ readyState:1, send(){} }, token:'t'+slot };
  beginBriefing(r, -8000);
  const msg = { matchId: r.matchId };
  pickCommander(r, 0, { ...msg, id: 'w' }, -5000);
  skipPreview(r, 0, msg, -4000);
  skipPreview(r, 0, msg, -3000);
  skipPreview(r, 1, { matchId: 'expired' }, -1000);
  const preview = briefingFor(r, 0, -500);
  assert.equal(preview.remaining, 500);
  assert.equal(preview.ready, 1);
  assert.equal(preview.skipped, true);
  assert.equal(briefingFor(r, 1, -500).skipped, false);
  r.advanceClock(0);
  assert.equal(briefingFor(r, 1, 0).remaining, 25000);
  assert.equal(briefingFor(r, 1, 0).ready, 0);
  const pick = (slot, id, matchId = r.matchId) => pickCommander(r,slot,{matchId,id},100);
  pick(0,'__proto__');
  pick(0,'w','other');
  assert.equal(r.players[0].commander, undefined);
  pick(0,'w');
  pick(0,'frost');
  assert.throws(()=>pick(1,'w'));
  pick(3,'w');
  r.advanceClock(24999);
  r.step();
  assert.equal(r.tick, 0);
  const b = briefingFor(r,1,24999);
  assert.equal(b.remaining, 1);
  assert.deepEqual(b.rows.map(row=>row.length),[6,6,6,5,4,4]);
  assert.deepEqual(b.picks,['w',null,null,null,null,null]);
  assert.ok(b.players.every(p=>!p?.plotUnits && !p?.commander));
  r.advanceClock(25000);
  assert.equal(r.briefing.stage,'load');
  for (const i of [1,4]) assert.notEqual(r.players[i].commander,'w');
  r.advanceClock(27500);
  assert.equal(r.briefing,null);
  assert.equal(r.tick,0);
  r.advanceClock(27600);
  assert.equal(r.tick,1);
});
test('末位真人推动阶段，AI 不能代选，截止及跨阶段旧操作无效', t => {
  const r = room(t);
  for (const slot of slots) r.seats[slot] = { token:'t' + slot };
  for (const slot of [3,4]) r.bots.add(slot);
  const msg = { matchId:r.matchId, id:'doctor' };
  beginBriefing(r, 0);
  skipPreview(r, 3, msg, 1);
  skipPreview(r, 0, msg, 2);
  skipPreview(r, 1, msg, 8000);
  assert.equal(briefingFor(r, 1, 8000).ready, 1);
  skipPreview(r, 1, msg, 7999);
  skipPreview(r, 1, msg, 8000);
  assert.deepEqual(r.briefing, { stage:'pick', ends:32999 });
  pickCommander(r, 3, msg, 9000);
  assert.equal(r.players[3].commander, undefined);
  pickCommander(r, 0, msg, 10000);
  assert.equal(briefingFor(r, 1, 12000).picks[0], 'doctor');
  for (const now of [32999,33000]) pickCommander(r, 1, { ...msg, id:'w' }, now);
  assert.equal(r.players[1].commander, undefined);
  pickCommander(r, 1, { ...msg, id:'w' }, 32998);
  pickCommander(r, 1, msg, 32999);
  assert.deepEqual(r.briefing, { stage:'load', ends:35498 });
  assert.equal(r.players[1].commander, 'w');
  assert.ok(r.players[3].commander && r.players[4].commander);
});
test('技力和技能由服务端结算，40 SP 额外工资不改变工资时钟', t => {
  const r = room(t), p = r.players[0];
  p.commander='closure';
  const cast = (action, fields={}) => issueCommand(r,p,{action,matchId:r.matchId,...fields});
  const messages = [];
  r.broadcast = m => messages.push(m);
  r.tick=449;
  assert.equal(cast('pay'),false);
  const start=p.funds;
  r.tick++;
  assert.equal(cast('pay'),true);
  assert.equal(cast('pay'),false);
  assert.deepEqual(messages,[]);
  assert.equal(p.funds,start+80);
  assert.equal(spAt(p,450),0);
  assert.equal(spAt(p,750),20);
  assert.equal(commandWait(p,750,COMMANDERS.closure.skills[0]),300);
  r.tick=499;
  r.advance();
  assert.equal(p.funds,start+160);
  for (const [tick,wage] of [[3100,100],[6200,120]]) {
    r.tick=tick;
    const before=p.funds;
    assert.equal(cast('pay'),true);
    assert.equal(p.funds,before+wage);
  }
  r.tick+=100;
  assert.equal(cast('arrow',{x:0,y:0}),false);
  assert.equal(cast('barrier',{x:0,y:0}),false);
  assert.equal(cast('wildcard',{x:0,y:0}),false);
  p.commander='patriot';
  assert.equal(cast('rally',{x:2,y:-1,power:1000,side:'RED'}),true);
  assert.equal(r.history[0].power,0);
  assert.equal(r.history[0].side,'BLUE');
  assert.equal(r.history[0].impact,r.tick+19);
  r.tick=15000;
  assert.equal(cast('pay'),false);
});
test('紫箭开局达到星术师满血线，校准跨两次锁定只给本体', t => {
  const r=room(t), p=r.players[0];
  const caster=units.find(u=>u.name==='风情街“星术师”');
  assert.ok(commandPower('arrow',0)-caster.def>=caster.hp);
  assert.equal(commandPower('arrow',13200),2100);
  const def=Object.values(r.defs).find(canCalibrate);
  p.commander='faust';
  r.tick=300;
  r.next=550;
  const card=p.plotUnits[1];
  card.unitId=def.id;
  const events = [];
  r.broadcast = m => events.push(m);
  assert.ok(issueCommand(r,p,{matchId:r.matchId, action:'aim', cardId:card.id}));
  assert.deepEqual(events,[]);
  for (const n of [1,2,3]) {
    const data={cardId:card.id,unitId:def.id};
    const w=calibrate(p,{spawns:[{...data,extra:true},{...data}]});
    assert.equal(w.spawns[0].calibrated,undefined);
    assert.equal(!!w.spawns[1].calibrated,n<=2);
  }
});
test('校准允许所有分支，预览随备战格镜像，候补和无射程棋子不消耗技力', t => {
  const r=room(t);
  for (const slot of [0,r.c.rules.slotSpan]) {
    const p=r.players[slot], card=p.plotUnits[1];
    p.commander='faust';
    const plot=(slot ? r.c.map.plot.redPlots : r.c.map.plot.bluePlots)[0];
    const g={self:p,slot,world:{defs:r.defs},c:r.c,selected:card.id};
    const selectable=units.filter(canCalibrate);
    assert.deepEqual(new Set(selectable.map(d=>d.role)),new Set(['坦克','突击','输出','治疗','辅助']));
    for(const d of selectable) {
      assert.ok(d.tier<=5);
      g.world.defs={ [d.id]:d };
      Object.assign(card,{unitId:d.id,row:6,col:1});
      const f=standardForecast(g);
      assert.equal(f.x,plot.originX+(slot?4.5:1.5));
      assert.equal(f.y,plot.originY+6.5);
      assert.equal(f.sign,slot?-1:1);
    }
    card.col=-1;
    assert.equal(standardForecast(g),null);
    assert.ok(!canCalibrate(units.find(d=>d.id==='enemy_2085_skzjxd')));
    assert.ok(!canCalibrate(units.find(d=>d.tier===6)));
    r.tick=300;
    r.next=550;
    const sp=spAt(p,r.tick);
    assert.equal(issueCommand(r,p,{matchId:r.matchId,action:'aim',cardId:card.id}),false);
    assert.equal(spAt(p,r.tick),sp);
  }
});

test('射程校准跟随实卡与布阵预览，候补不消耗次数，两波锁定后预览复原', t => {
  const r = room(t), p = r.players[0], card = p.plotUnits[1];
  const def = Object.values(r.defs).find(canCalibrate);
  p.commander='faust';
  card.unitId=def.id;
  r.tick=300;
  r.next=550;
  const g = {self:p, world:{defs:r.defs}, c:r.c, movingId:card.id, action:'move', valid:true,
    hover:{inside:true,col:card.col,row:card.row}};
  const base=standardForecast(g).range;
  assert.ok(issueCommand(r,p,{matchId:r.matchId,action:'aim',cardId:card.id}));
  assert.equal(standardForecast(g).range,base+.5);
  const col=card.col;
  card.col=-1;
  calibrate(p,{spawns:[]});
  assert.equal(p.calibration.waves,2);
  card.col=col;
  for (const n of [1,2,3]) {
    const w=new RbWorld(r.c,r.pool);
    r.tick=r.next-15;
    r.laneWave(r.tick);
    const packet=wire(r.locked);
    w.tick=packet.spawnTick-1;
    w.enqueue(packet);
    w.stepTick();
    const soldier=w.all.find(u=>!u.extra && u.slot===0 && u.cardId===card.id);
    assert.ok(soldier);
    assert.equal(!!soldier.calibrated,n<=2);
    assert.equal(standardForecast(g).range,n===1?base+.5:base);
    r.tick=r.next;
    r.laneWave(r.tick);
  }
});

test('战场边界按技能分别校验，错误投递不扣 SP', t => {
  const r = room(t), p = r.players[0];
  r.tick = 2000;
  const cast = (action, opts={}) => issueCommand(r,p,{ matchId:r.matchId, action, x:0, y:0, ...opts });
  p.commander = 'faust';
  assert.equal(cast('arrow',{x:r.c.lanes.end+.01}),false);
  assert.equal(cast('arrow',{x:r.c.lanes.end,y:-6}),true);
  p.commander = 'frost';
  for (const action of ['cold','freeze']) {
    r.tick += 1500;
    assert.equal(cast(action,{x:r.c.lanes.end+.1}),false);
    assert.equal(cast(action,{x:-r.c.lanes.end,y:6}),true);
  }
  r.tick += 1500;
  p.commander = 'kalts2';
  const data = { x:-5, y:0, to:{x:-18,y:0} };
  for (const to of [null,{},{x:-5,y:0},{x:-7,y:NaN},{x:-Infinity,y:0}])
    assert.equal(cast('relay',{...data,to}),false);
  assert.equal(cast('relay',{...data,x:r.c.lanes.core+.1,to:{x:11,y:0}}),false);
  assert.equal(spAt(p,r.tick),100);
  assert.equal(cast('relay',data),true);
  assert.deepEqual(r.history.at(-1).to,{x:-8.5,y:0});
  assert.ok(!('ids' in r.history.at(-1)));
  assert.equal(spAt(p,r.tick),60);
  r.tick += 1500;
  assert.equal(cast('relay',{...data,ids:[5],sourceTick:r.tick-999,to:{x:-7,y:1}}),true);
  assert.deepEqual(r.history.at(-1).to,{x:-7,y:1});
  assert.ok(!('sourceTick' in r.history.at(-1)));
  assert.ok(!('ids' in r.history.at(-1)));
});

test('投递自动截断距离并保持方向，红蓝镜像，外圈和贴边落点合法', t => {
  const {c} = room(t);
  for (const side of ['BLUE','RED']) {
    const d = side==='BLUE' ? -1:1;
    const land = (x,y,x1,y1) => relayLanding(c,side,{x:d*x,y},{x:d*x1,y:y1});
    const to = land(5,0,11,8);
    assert.ok(Math.abs(to.x-7.1*d)<1e-8 && Math.abs(to.y-2.8)<1e-8);
    assert.deepEqual(land(5,0,2,0),{x:2*d,y:0});
    assert.deepEqual(land(13,0,22,0),{x:16.5*d,y:0});
    assert.deepEqual(land(5,5,5,8),{x:5*d,y:6});
    const clipped = land(-4,0,-2,0);
    assert.ok(relayDestination(c,side,{x:-4*d,y:0},clipped));
    assert.equal(clipped.x,-2*d);
  }
});

test('标准房全图狙击和寒霜，其他战术可守家，只禁敌方核心后方，红蓝镜像', t => {
  const r = room(t);
  const {core,end} = r.c.lanes;
  for (const slot of [0,3]) {
    const p = r.players[slot], dir = slot ? -1 : 1;
    for (const {id,skills} of Object.values(COMMANDERS)) for (const {action,r:radius} of skills) {
      if (!radius) continue;
      p.commander = id;
      const cast = (x,y) => {
        r.tick=2100;
        delete p.energy;
        return issueCommand(r,p,{action,x,y,side:slot?'BLUE':'RED',matchId:r.matchId,to:{x,y:0}});
      };
      const full = ['arrow','cold','freeze'].includes(action);
      assert.equal(cast(-dir*end,5.99),true,action);
      assert.equal(cast(dir*core,-6),true,action);
      assert.equal(cast(dir*(core+.01),1),full,action);
      assert.equal(cast(dir*end,-6),full,action);
      assert.equal(cast(0,6.01),false,action);
      assert.equal(cast(0,NaN),false,action);
    }
  }
});

test('旧协议路障回放持续六秒，双方地面兵不能穿过，空军可飞越', t => {
  const r = room(t);
  for (const slot of [0,3]) for (const air of [true,false]) {
    const world = new RbWorld(r.c, { 1:units });
    world.spawn({slot, side:slot?'RED':'BLUE', ownerId:slot+1,
      buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
      spawns:[{unitId:'enemy_1002_nsabr', x:slot?3:-3, y:0, lane:'mid', task:'main', cardId:1,slot}]});
    const u = world.all.at(-1);
    Object.assign(u, {air, speed:1.4, marchY:0});
    world.enqueue({type:M.S2C_COMMAND, action:'barrier', tick:0, triggerTick:1, impact:1,
      orderId:0, side:'BLUE', x:0, y:0, r:1.2});
    let closest=Infinity;
    for(let i=0; i<60; i++) {
      world.stepTick();
      assert.equal(world.commands.length,1);
      closest = Math.min(closest, Math.hypot(u.x,u.y));
    }
    if (air) assert.ok(closest < 1, 'air '+closest);
    else assert.ok(closest >= 1.2 + u.radius - 1e-8, 'ground '+closest);
    world.stepTick();
    assert.equal(world.commands.length,0);
    for(let i=0; i<35; i++) world.stepTick();
    assert.ok(slot ? u.x<0 : u.x>0);
  }
});
test('标准房最后九帧先确认核心生死，再允许进入决战', t => {
  for (const winner of ['BLUE','']) {
    const r = room(t);
    const world = new RbWorld(r.c, r.pool);
    const wire = [];
    r.seats[0] = { ws:{ readyState:1, send(m){ wire.push(JSON.parse(m)); } } };
    r.quorum=1;
    world.tick=r.tick=r.ledger.through=14990;
    for(let i=0;i<9;i++) {
      if(winner && i===8) world.all.find(u=>u.kind==='boss' && u.side==='RED').hp=0;
      r.step();
      world.stepTick();
    }
    const event = world.events.find(e=>e.event==='LANE_INTERVAL');
    assert.equal(event.frames.length,9);
    assert.equal(event.winner,winner);
    assert.ok(wire.some(m=>m.type===M.S2C_TICK_HEARTBEAT && m.tick===14999));
    r.step();
    assert.equal(r.tick,14999);
    r.report(0, { ...event, matchId:r.matchId });
    r.step();
    assert.equal(Boolean(r.finalWorld),!winner);
    if(winner) assert.equal(r.winner,'BLUE');
  }
});
test('标准房25分钟重整，空出中圈，完整重放与断线切点和主机决战同哈希', t => {
  const r=room(t);
  const world=new RbWorld(wire(r.c),wire(r.pool),1);
  world.tick=r.tick=14999;
  world.lanes.dealt.fill(500);
  world.lanes.storm.active='BLUE';
  world.commands.push({action:'barrier',triggerTick:14989,impact:14989});
  const recovered=recoverWorld(r.c,r.pool,4,structuredClone(captureWorld(world,true)));
  r.step();
  const packet=r.history.at(-1);
  assert.equal(packet.type,M.S2C_FINALE);
  assert.equal(packet.waves.length,4);
  for(const w of [world,recovered]) {
    w.enqueue(wire(packet));
    w.stepTick();
    assert.equal(w.finale.start,15000);
    assert.equal(w.lanes.storm.active,null);
    assert.ok(!w.all.some(u=>u.kind||u.golem));
    assert.equal(w.commands.length,0);
    assert.equal(w.computeHash(),r.finalWorld.computeHash());
  }
  while(!r.winner && r.tick<16200) {
    r.step();
    world.stepTick();
    recovered.stepTick();
  }
  assert.ok(['BLUE','RED'].includes(r.winner));
  for(const w of [world,recovered]) {
    assert.equal(w.finale.winner,r.winner);
    assert.equal(w.computeHash(),r.finalWorld.computeHash());
  }
});
