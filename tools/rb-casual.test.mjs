import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { BotVision } from '../server/match_rb/botVision.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { buildWaveSpawnSnapshot } from '../server/sim_rb/spawnWave.js';
import { frontline, antiAir } from '../server/sim_rb/merge.js';
import { restore } from '../server/sim_rb/traits.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { casualConfig } from '../shared/rb_casual.js';
import { baseIncomeAt, wavesSpawned } from '../shared/rb_rules.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { advanceSupport, resolveTactic } from '../server/sim_rb/tactical.js';

const { c, units } = library.get();
function start(bots = false) {
  const h = new WaveSyncHost(c, units, 77);
  h.teamLimit = 1;
  for (const i of [0,3]) {
    if (bots) h.bots.add(i);
    else h.seats[i] = { ws:{ readyState:1, send() {} } };
  }
  h.start(0);
  return h;
}
const order = key => ({ type: M.C2S_ORDER_FACILITY, key });
const cast = skill => ({ type: M.C2S_CAST_TACTICAL_SKILL, skill, x:0, y:0 });

test('休闲 · 两张开局牌、增员预锁、工资和决战时间独立于公共模板', () => {
  const h = start(), p = h.players[0];
  assert.equal(h.vision, null);
  assert.equal(p.plotUnits.length, 2);
  const [a,b] = p.plotUnits;
  assert.ok(frontline(h.defs[a.unitId]) && antiAir(h.defs[b.unitId]));
  assert.notEqual(a.unitId,b.unitId);
  assert.equal(p.randomSpawnTargetPlotUnitId, a.id);
  const wave = tick => buildWaveSpawnSnapshot(p,h.c,h.rng,tick).spawns;
  const first = wave(150);
  h.act(p, {type:M.C2S_ASSIGN_RANDOM_SPAWN,plotUnitId:b.id});
  assert.equal(first.filter(s => s.unitId === a.unitId).length, 5);
  for (const [tick,n] of [[3599,5],[3600,6],[18000,10],[30000,10]])
    assert.equal(wave(tick).filter(s => s.unitId === b.unitId).length, n);
  assert.deepEqual([100,6100,12100,18100,30600].map(t => baseIncomeAt(h.c,t)), [90,120,150,160,0]);
  assert.equal(wavesSpawned(h.c,31200),102);
  assert.equal(h.finalTick,31200);
  assert.equal(h.finalTick+h.c.finale.maxDurationSec*10,33000);
  assert.equal(c.finale.startSec,5400);
  assert.equal(h.c.structuresBlue.boss.hp,480000);
  assert.equal(c.structuresBlue.boss.hp,2100000);
});

test('休闲 · 末波打完后停薪，保留决战前 60 秒破城机会，双方守住才转入决战', () => {
  const prepare = () => {
    const h = start(), p = h.players[0];
    h.tick = 30429;
    h.next = 30450;
    h.wave = 101;
    while (h.tick < 30599) h.step();
    const money = h.c.economy.bench.cost;
    p.funds = money;
    p.order = 'bench';
    p.offer = { materialIds: [] };
    h.step();
    assert.equal(p.benches.length, 0);
    assert.equal(p.funds, money);
    assert.equal(p.order, null);
    assert.equal(p.offer, null);
    assert.throws(() => h.act(p, order('converter')));
    while (h.tick < 31199) h.step();
    assert.equal(p.funds, money);
    assert.equal(h.wave, 102);
    assert.ok(!h.finalWorld);
    return h;
  };
  const won = prepare();
  for (const slot of [0,3]) won.report(slot, {event:'BOSS_DESTROYED',side:'BLUE',tick:won.tick});
  assert.ok(won.winner);
  assert.ok(!won.finalWorld);
  const held = prepare();
  held.step();
  assert.equal(held.finalWorld.tick, 31200);
  assert.equal(held.history.at(-1).type, M.S2C_FINALE);
});

test('休闲 · 预约优先自动购买，可以取消。技能互不占用，决战前禁止跨界投放', () => {
  const h = start(), p = h.players[0];
  assert.throws(()=>h.act(p,cast('pulse')));
  assert.throws(()=>h.act(p,order('constructor')));
  h.act(p,order('converter'));
  assert.equal(p.order,'converter');
  h.act(p,order('converter'));
  assert.equal(p.order,null);
  h.act(p,order('converter'));
  p.autoBuy = true;
  for (let i=0;i<300;i++) h.step();
  assert.deepEqual(p.converter,{col:-2,row:2});
  assert.equal(p.funds,70);
  assert.throws(()=>h.act(p,order('converter')));
  h.act(p,order('engineeringBay'));
  for (let i=0;i<200;i++) h.step();
  const beam = h.act(p,cast('suppress'));
  h.act(p,cast('pulse'));
  assert.throws(()=>h.act(p,cast('pulse')));
  assert.equal(p.skills.pulse.until,h.tick+900);
  assert.equal(p.skills.suppress.until,h.tick+900);
  const w = new RbWorld(h.c,h.pool,1);
  w.tick = beam.triggerTick - 1;
  w.enqueue(beam);
  for(let i=0;i<7;i++) w.stepTick();
  assert.equal(w.supportZones.length,1);
  const copy = recoverWorld(h.c,h.pool,1,structuredClone(captureWorld(w)));
  for(let i=0;i<81;i++) {
    copy.stepTick();
    w.stepTick();
    assert.equal(copy.computeHash(),w.computeHash());
  }
  assert.equal(copy.supportZones.length,0);
  h.tick = h.finalTick - 1;
  assert.throws(()=>h.act(p,cast('suppress')));
});

test('休闲 · 抑制按受治疗者判定，双方不叠乘，移出恢复。脉冲无人数上限且保留免疫', () => {
  const w = {tick:50,c:casualConfig(c,1),all:[]};
  for (let i=0;i<15;i++) w.all.push({side:i ? 'RED':'BLUE',id:i+1,x:1,y:0,hp:100,maxHp:1000,traits:[]});
  const [ally,immune,foe] = w.all;
  immune.immuneDebuffs = true;
  for (const skill of ['suppress','suppress','pulse']) resolveTactic(w,{skill,x:0,y:0,side:'BLUE'});
  advanceSupport(w);
  assert.equal(ally.stun,undefined);
  assert.equal(immune.stun,undefined);
  assert.equal(w.all.filter(u=>u.stun===30).length,13);
  assert.equal(restore(ally,100,w.tick),20);
  assert.equal(restore(foe,100,w.tick),20);
  w.tick++;
  foe.x=5;
  advanceSupport(w);
  assert.equal(restore(foe,100,w.tick),100);
});

test('标准和休闲 AI · 空场、隐藏和阵亡单位不施法，偏离中线时瞄准密集交战点', () => {
  for (const config of [casualConfig(c,1),standardConfig(c,2,77,units)]) {
    const v = new BotVision(config,[units]);
    const skill = config.casual ? 'pulse':'freeze';
    const aim = () => v.aim('BLUE',skill,2,19);
    const soldier = (id,x,y,side='RED') => ({id,side,x,y,hp:500,maxHp:500,cardId:id,range:3,visible:true,traits:[]});
    v.world.all = [soldier(1,7,3,'BLUE'),{...soldier(2,6,3),hidden:true},{...soldier(3,8,3),hp:0}];
    assert.equal(aim(),undefined);
    v.world.tick++;
    v.views.clear();
    v.world.all.push(soldier(4,5,-1),soldier(5,8,3),soldier(6,8.5,3),soldier(7,9,3));
    const target = aim();
    assert.ok(target.x>=8 && target.x<=9 && target.y===3);
    v.reserve('BLUE',skill,target,80);
    assert.ok(!aim() || aim().x===5);
  }
});

test('休闲 AI · 战斗观察与独立客户端回放逐波一致', () => {
  const h = start(true), w = new RbWorld(h.c,h.pool,1);
  for(const p of h.players) if(p) {
    p.funds = 200;
    h.act(p,order('converter'));
  }
  let i = 0;
  while(h.tick<950){
    h.step();
    for (;i<h.history.length;i++) w.enqueue(structuredClone(h.history[i]));
    w.stepTick();
    if(h.tick%50===0) assert.equal(h.vision.world.computeHash(),w.computeHash());
  }
  assert.ok(h.history.some(m=>m.skill==='pulse'));
});
