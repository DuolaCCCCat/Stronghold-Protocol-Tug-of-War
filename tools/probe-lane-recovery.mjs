// Offline 2v2 only. Node 24, one world, time in ticks, reporting seats share it.
// node tools/probe-lane-recovery.mjs death80 9 split off 77,81,87,88
// [ASSUMED] First side takes both wings for N waves then concentrates mid.
// While its Patriot is alive it sends the next available waves to both flanks.
// Defender starts double mid. Both keep the actual economy and bot roster.
// N=0 is symmetric until the first summon. Its actual owner then plays A.
import assert from 'node:assert/strict';
import { createBounty } from './probe-lane-bounty.mjs';
// Optional seventh argument e.g. light.mine. Without it, keep original output.
const [clock='death80', opening='9', reply='split', casts='off', seeds='77,81,87,88', attack='raid', planName] = process.argv.slice(2);
assert.ok(['spawn80','death80','death40','floor40','counter'].includes(clock));
assert.ok(['raid','escort','extend'].includes(attack));
assert.ok(['off','scan'].includes(casts));
assert.ok(['mid','split','stack','swing','both','post','early','focus','brief','recover','hunt'].includes(reply));
assert.ok(Number.isInteger(+opening) && +opening>=0);
process.argv.splice(2,0,'combo','--import-only');
await import('./probe-patriot-siege.mjs');
process.argv.splice(2,1);
const { library } = await import('../server/match_rb/library.js');
const { WaveSyncHost } = await import('../server/match_rb/WaveSyncHost.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { teamPlan, reserveFront } = await import('../server/match_rb/laneStrategy.js');
const { RB_MSG:M } = await import('../shared/rb_protocol.js');
const { THREE_LANE, richAt, MINES, mineRate20 } = await import('../shared/rb_threeLane.js');
const { c, units } = library.get();
const slots=[0,1,3,4], teams=['BLUE','RED'];
const center=['mid','mid'], wings=['north','south'];
function run(seed, a) {
  const b=teams[1-teams.indexOf(a)];
  const h=new WaveSyncHost(c,units,seed);
  h.variant=THREE_LANE;
  h.teamLimit=2;
  for(const slot of slots)h.seats[slot]={ws:{readyState:1,send(){}}};
  h.start(0);
  const bounty=planName?createBounty(planName):null;
  bounty?.install(h);
  const w=new RbWorld(h.c,h.pool);
  const core=side=>w.all.find(v=>v.kind==='boss'&&v.side===side);
  const baseA=core(a), baseB=core(b);
  const statueB=w.all.find(v=>v.kind==='statue'&&v.side===b);
  const sum=(side,key)=>h.players.filter(p=>p?.side===side).reduce((n,p)=>n+p[key],0);
  const events=[], orders=[], scans=[0,0], money=[0,0];
  let trigger=null, current=null, streak=0, maxHold=0, holdAt=null, firstRecapture=null;
  let double=0, lostStatue=null, broken=null, soloWaves=0, newCenter=null;
  const act=h.act.bind(h);
  h.act=(p,m)=>{
    if(m.type===M.C2S_SCAN && casts==='off')return;
    assert.ok(![M.C2S_CAST_TACTICAL_SKILL,M.C2S_LAUNCH_NUKE,M.C2S_ASSIGN_RANDOM_SPAWN].includes(m.type));
    if(m.type===M.C2S_LANE_ORDER)assert.equal(m.action,'select');
    return act(p,m);
  };
  const route=side=>{
    const rich=richAt(seed, Math.max(900,h.next+350));
    const live=current && !current.dead;
    const gap=current?.dead ? h.tick-current.dead : -1;
    if(side===a) {
      if(h.wave<+opening)return wings;
      if(attack!=='escort' && (live || (attack==='extend' && gap>=0 && gap<400)))return wings;
      return center;
    }
    if(reply==='early' && h.wave>=3)return ['mid',rich];
    if(!trigger)return center;
    if(reply==='hunt')return ['mid',bounty.pick(b,rich)];
    if(reply==='split')return ['mid',rich];
    if(reply==='focus')return ['mid',trigger.rich];
    if(reply==='both' && live)return wings;
    if(reply==='stack' && live)return [rich,rich];
    if(reply==='brief' && live && !current.waves)return [rich,rich];
    if(reply==='swing' && gap>=0 && gap<400)return [rich,rich];
    if(reply==='recover' && !live)return ['mid',rich];
    return center;
  };
  const decide=h.botLane.bind(h);
  h.botLane=p=>{
    if(h.next-h.tick===20 && h.lanePlans?.[p.side]?.tick!==h.tick) {
      h.lanePlans??={};
      const plan=teamPlan(h,p.side);
      const lanes=route(p.side);
      for(const q of h.players)if(q?.side===p.side)plan.orders[q.slot]=lanes[q.slot%3];
      h.lanePlans[p.side]=plan;
    }
    if(reply==='post' && p.side===b && trigger && h.next-h.tick===20 && !p.plotUnits.some(v=>v.col>=6)) {
      const front=reserveFront(p,h.defs);
      const spare=p.plotUnits.filter(v=>v.col>=0&&v.col<6&&v!==front&&h.defs[v.unitId].tier<5&&h.defs[v.unitId].roleGroup!=='AIR')
        .sort((x,y)=>h.defs[x.unitId].tier-h.defs[y.unitId].tier||x.id-y.id)[0];
      if(spare&&p.plotUnits.length>=2)h.act(p,{type:M.C2S_MOVE_PLOT_UNIT,plotUnitId:spare.id,col:6,row:p.slot%3?2:0});
    }
    return decide(p);
  };
  const wave=h.laneWave.bind(h);
  h.laneWave=t=>{
    if(t%10===0)for(const slot of slots)h.bot(h.players[slot]);
    wave(t);
  };
  let sent=0, read=0;
  const snapshot=()=>({t:w.tick,delta:(money[0]-money[1])/20,draws:sum(a,'draws')-sum(b,'draws'),
    damageA:baseA.maxHp-Math.max(0,baseA.hp),damageB:baseB.maxHp-Math.max(0,baseB.hp)});
  while(!h.winner && h.tick<h.c.lanes.limit) {
    h.step();
    while(sent<h.history.length) {
      const m=h.history[sent++];
      if(m.action==='scan')scans[Number(m.side===b)]++;
      w.enqueue(m);
    }
    w.stepTick();
    const t=w.tick;
    if(w.wave) {
      const packet=h.history.findLast(v=>v.spawnTick===t);
      const code=side=>packet.seats.filter(v=>v.side===side).map(v=>v.lane[0]).join('');
      orders.push(code(a)+'/'+code(b));
      if(current && !current.dead && t-20>current.t) {
        current.waves++;
        if(code(a)==='ns')soloWaves++;
      }
    }
    if(!lostStatue && statueB.hp<=0)lostStatue=t;
    const owned=side=>MINES.filter(l=>w.lanes[l].owner===side&&!w.lanes[l].paused);
    const left=owned(a), right=owned(b);
    for(const [i,list] of [left,right].entries())for(const lane of list)
      money[i]+=mineRate20(h.c.lanes,t,lane);
    if(trigger) {
      if(left.length===2)double++;
      if(left.length<2)broken??=t;
      if(right.length) {
        firstRecapture??=t;
        maxHold=Math.max(maxHold,++streak);
        if(streak>=400)holdAt??=t;
      } else streak=0;
      if(w.lanes.counts.mid[teams.indexOf(b)]>0 && !w.lanes.counts.mid[teams.indexOf(a)])newCenter??=t;
    }
    // After combat, the world removes fallen units before objective evaluation.
    // Freeze immediately on arrival, then start the timer on the removal tick.
    for(const e of events)if(!e.dead && !w.all.some(v=>v.id===e.id)) {
      e.dead=t;
      if(clock!=='spawn80') {
        assert.equal(e,events.at(-1));
        e.ready=clock==='death40'?t+400:clock==='floor40'?Math.max(e.t+800,t+400):t+800;
        w.lanes.storm.ready=e.ready;
      }
    }
    // [ASSUMED] Early reopening on a successful counterpush. Same contest
    // eligibility as a live storm. Neither team gets gratis progress.
    const prior=events.at(-1);
    if(clock==='counter' && prior?.dead && t+1<prior.ready) {
      const i=teams.indexOf(prior.side);
      const counts=w.lanes.counts.mid;
      if(counts[1-i] && !counts[i]) {
        prior.advanced=prior.ready-t-1;
        w.lanes.storm.ready=prior.ready=t+1;
      }
    }
    const last=w.lanes.siege.at(-1);
    if(last?.tick===t) {
      if(+opening===0 && !events.length && last.side!==a)return false;
      const prev=events.at(-1);
      if(prev)assert.ok(prev.ready && t>=prev.ready+249);
      const e={id:last.id,t,side:last.side,dead:null,waves:0,ready:null,escorts:last.escorts};
      if(clock==='spawn80')e.ready=t+800;
      else w.lanes.storm.ready=h.c.lanes.limit+1;
      events.push(e);
      if(last.side===a) {
        current=e;
        trigger??={...snapshot(),index:events.length-1,rich:richAt(seed,t),both:left.length===2,hash:w.computeHash()};
      }
    }
    if(clock!=='spawn80' && events.length && !events.at(-1).dead)assert.equal(w.lanes.storm.points,0);
    while(read<w.events.length) {
      const m=w.events[read++];
      if(m.event==='LANE_INTERVAL')for(const slot of slots)
        h.report(slot,{type:M.C2S_BATTLE_MILESTONE,matchId:h.matchId,...m});
    }
  }
  assert.equal(h.ledger.through,w.tick);
  if(bounty) {
    const totals=bounty.inspect().total;
    assert.deepEqual(money.map(n=>n/20),a==='BLUE'?totals:totals.reverse());
  }
  if(casts==='off')assert.equal(scans[0]+scans[1],0);
  if(opening>0)assert.equal(orders.slice(0,+opening).filter(i=>i.startsWith('ns/')).length,+opening);
  const future=trigger?events.slice(trigger.index+1):[];
  for(const [i,e] of events.entries())e.buildings=w.lanes.siege[i].stats.buildings;
  console.log(JSON.stringify({clock,opening:+opening,reply,casts,attack,seed,a,b,trigger,holdAt,firstRecapture,maxHold,
    double,broken,newCenter,lostStatue,soloWaves,scans,next:future[0]?.side,retake:future.find(e=>e.side===b)?.t,
    end:snapshot(),winner:h.winner,hash:w.computeHash(),orders:orders.join(' '),events,bounty:bounty?.inspect()}));
  return true;
}
for(const seed of seeds.split(',').map(Number)) {
  if(+opening===0) {
    assert.ok(reply!=='early');
    assert.ok(run(seed,'BLUE')||run(seed,'RED'));
  } else for(const a of teams)run(seed,a);
}
