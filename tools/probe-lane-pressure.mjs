// Offline pressure test. Node 24. Script only the team's routes, except for
// "post", where each mid player also tries to garrison their own flank.
// node tools/probe-lane-pressure.mjs base off wings mid 77,81,87,88 mirror
// Per-side sums of mine payments are per player, in twentieths. Time is in 10 Hz ticks.
import assert from 'node:assert/strict';
const [siege='base', mine='off', left='live', right='live', seeds='77', mirror='single'] = process.argv.slice(2);
// "dry" and "cap2" are single-variable side-income controls with the middle mine off.
assert.ok(['off','neutral','fresh','grant','dry','cap2','supply'].includes(mine));
if (siege !== 'base') {
  process.argv.splice(2, 0, siege, '--import-only');
  await import('./probe-patriot-siege.mjs');
  process.argv.splice(2,1);
}
const { library } = await import('../server/match_rb/library.js');
const { WaveSyncHost } = await import('../server/match_rb/WaveSyncHost.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { teamPlan, reserveFront } = await import('../server/match_rb/laneStrategy.js');
const { RB_MSG:M } = await import('../shared/rb_protocol.js');
const { THREE_LANE, richAt, MINES, MINE_RADIUS, mineRate20 } = await import('../shared/rb_threeLane.js');
const {c,units} = library.get();
const slots=[0,1,3,4], teams=['BLUE','RED'];
const idx = side => side === 'BLUE' ? 0 : 1;
const opposite = side => side === 'BLUE' ? 'RED' : 'BLUE';
function script(name, h) {
  const second = h.next > 3600;
  const rich = richAt(h.seed, Math.max(900,h.next+350));
  switch (name) {
    case 'live': return null;
    case 'wings': return ['north','south'];
    case 'mid': return ['mid','mid'];
    case 'post': return ['mid','mid'];
    case 'one': return ['mid',rich];
    case 'pivot': return second ? ['mid','mid'] : ['north','south'];
    case 'answer': return second ? ['mid',rich] : ['mid','mid'];
    case 'early': return h.next > 1200 ? ['mid',rich] : ['mid','mid'];
    case 'trade': return second ? ['north','south'] : ['mid','mid'];
    default: throw Error(name);
  }
}
// [ASSUMED] An 80s temporary normal mine. Capture from neutral with tier I-IV
// main ground bodies passing through, no extra post or command, no free ownership.
// "grant" is a deliberately adverse case giving the summoner the whole budget.
function middle(w, state) {
  const s = w.lanes.storm;
  if (!s.round || w.tick>=s.ready || w.lanes.winner) {
    state.ticks.clear();
    state.progress=[0,0];
    return -1;
  }
  const ready=[false,false], present=[false,false], producer=[false,false];
  const next=new Map();
  for(const u of w.all) {
    if (u.lane!=='mid'||u.task!=='main'||!u.eligibleTicks||u.x**2+u.y**2>MINE_RADIUS**2) continue;
    const t=(state.ticks.get(u.id)||0)+1;
    next.set(u.id,t);
    const i=idx(u.side);
    if(t>=15)ready[i]=true;
    // In fresh mode survivors can contest, but earning requires another wave.
    if(u.tier<=4 && (mine!=='fresh'||u.deployed>w.lanes.siege.at(-1).tick)) {
      present[i]=true;
      if(t>=15)producer[i]=true;
    }
  }
  state.ticks=next;
  for(const i of [0,1]) {
    if(!present[i])state.progress[i]=0;
    else if(!ready[1-i])state.progress[i]++;
  }
  return [0,1].find(i=>producer[i]&&!ready[1-i]&&state.progress[i]>=50) ?? -1;
}
function run(seed, names) {
  const h=new WaveSyncHost(c,units,seed);
  h.variant=THREE_LANE;
  h.teamLimit=2;
  for(const slot of slots)h.seats[slot]={ws:{readyState:1,send(){}}};
  h.start(0);
  const w=new RbWorld(h.c,h.pool);
  const stats=teams.map((side,i)=>({
    side,plan:names[i],money:0,middle:0,shadow:0,summonerPay:0,doubled:0,longest:0,streak:0,
    firstDouble:null,first80:null,withSummon:0,withBoth:0,orders:[],groups:new Map(),
    snapshots:[],summons:[],firstHit:null,statueDown:null,sideHits:0,rebate:0,
    vsTwo:0,withOne:0,creditedSummoner:0,earningRounds:new Set(),windows:[],
    core:w.all.find(v=>v.kind==='boss'&&v.side!==side),
    statue:w.all.find(v=>v.kind==='statue'&&v.side!==side),
  }));
  const decide=h.botLane.bind(h);
  h.botLane=p=>{
    if(h.next-h.tick===20 && h.lanePlans?.[p.side]?.tick!==h.tick) {
      const lanes=script(names[idx(p.side)],h);
      if(lanes) {
        h.lanePlans??={};
        const plan=teamPlan(h,p.side);
        for(const q of h.players)if(q?.side===p.side)plan.orders[q.slot]=lanes[q.slot%3];
        h.lanePlans[p.side]=plan;
      }
    }
    if(names[idx(p.side)]==='post' && h.next-h.tick===20 && !p.plotUnits.some(v=>v.col>=6)) {
      const front=reserveFront(p,h.defs);
      const spare=p.plotUnits.filter(v=>v.col>=0&&v.col<6&&v!==front&&h.defs[v.unitId].tier<5&&h.defs[v.unitId].roleGroup!=='AIR')
        .sort((a,b)=>h.defs[a.unitId].tier-h.defs[b.unitId].tier||a.id-b.id)[0];
      if(spare&&p.plotUnits.length>=2)h.act(p,{type:M.C2S_MOVE_PLOT_UNIT,plotUnitId:spare.id,col:6,row:p.slot%3?2:0});
    }
    return decide(p);
  };
  const wave=h.laneWave.bind(h);
  h.laneWave=t=>{
    if(t%10===0)for(const slot of slots)h.bot(h.players[slot]);
    wave(t);
  };
  let history=0,events=0;
  const midState={ticks:new Map(),progress:[0,0]};
  while(!h.winner && h.tick<h.c.lanes.limit) {
    h.step();
    while(history<h.history.length)w.enqueue(h.history[history++]);
    w.stepTick();
    const t=w.tick;
    if (w.wave) {
      const packet=h.history.findLast(v=>v.spawnTick===t);
      for(const a of stats) {
        const seats=packet.seats.filter(v=>v.side===a.side);
        a.orders.push(seats.map(v=>v.lane[0]).join(''));
        const main=seats.flatMap(v=>v.spawns).filter(v=>v.task==='main'&&v.lane==='mid'&&!v.extra&&h.defs[v.unitId].roleGroup!=='AIR');
        if(main.length)a.groups.set(t,{t,n:main.length,gate:false,zone:false,shots:0,lastAlive:t});
      }
    }
    for(const u of w.all) {
      if(u.task!=='main'||u.minion||u.extra||u.waiting||u.dead||u.hp<=0)continue;
      const x=u.side==='BLUE'?u.x:-u.x;
      if(u.lane==='mid'&&!u.air) {
        const g=stats[idx(u.side)].groups.get(u.deployed);
        if(!g)continue;
        g.lastAlive=t;
        if(x>=-12)g.gate=true;
        if(u.eligibleTicks>=15)g.zone=true;
      } else if(u.lane!=='mid'&&u.shot===t&&x>10) {
        const v=w.all.find(v=>v.id===u.targetId);
        if(v?.side!==opposite(u.side)||v.lane!=='mid'||v.task!=='main'||v.air||v.extra||v.minion)continue;
        const g=stats[idx(v.side)].groups.get(v.deployed);
        if(g&&!g.gate&&(v.side==='BLUE'?v.x:-v.x)<-12) {
          g.shots++;
          stats[idx(u.side)].sideHits++;
        }
      }
    }
    const last=w.lanes.siege.at(-1);
    const candidate=middle(w,midState);
    const grant=last && w.lanes.storm.ready>t && !w.lanes.winner?idx(last.side):-1;
    if(grant>=0) {
      const windows=stats[grant].windows;
      if(last.tick===t)windows.push({tick:t,length:0,alive:0,own:0,foe:0,empty:0,contested:0,
        firstFoe:null,newAlly:null,newFoe:null});
      const record=windows.at(-1);
      record.length++;
      if(w.all.some(u=>u.id===last.id&&u.hp>0))record.alive++;
      // Use the actual storm circle and the original 1.5s qualification.
      const counts=w.lanes.counts.mid;
      if(counts[1-grant])record.firstFoe??=t-last.tick;
      const control=counts[grant]?(counts[1-grant]?'contested':'own'):(counts[1-grant]?'foe':'empty');
      record[control]++;
      for(const u of w.all)if(u.lane==='mid'&&u.task==='main'&&u.deployed>last.tick&&u.eligibleTicks>=15)
        record[u.side===last.side?'newAlly':'newFoe']??=t-last.tick;
    }
    if(candidate>=0) {
      stats[candidate].shadow+=2;
      if(candidate===grant)stats[candidate].summonerPay+=2;
    }
    // [ASSUMED] A supply node fills the missing first mine only. A paused
    // flank is not paying, so fighting over both also allows relief.
    const producing = lane => !w.lanes[lane].paused && w.lanes[lane].owner;
    const eligibleSupply=mine==='supply' && candidate>=0 &&
      !MINES.some(l=>producing(l)===teams[candidate]);
    const pay=mine==='neutral'||mine==='fresh'||eligibleSupply?candidate:mine==='grant'?grant:-1;
    if(pay>=0) {
      stats[pay].middle+=2;
      if(pay===grant)stats[pay].creditedSummoner+=2;
      if(MINES.every(l=>producing(l)===teams[1-pay]))stats[pay].vsTwo+=2;
      if(MINES.filter(l=>producing(l)===teams[pay]).length===1)stats[pay].withOne+=2;
      stats[pay].earningRounds.add(w.lanes.storm.round);
      for(const p of h.players)if(p?.side===teams[pay])h.credit(p,2);
    }
    for(const a of stats) {
      if(!a.statueDown&&a.statue.hp<=0)a.statueDown=t;
      if(!a.firstHit&&a.core.hp<a.core.maxHp)a.firstHit=t;
      const held=MINES.filter(l=>w.lanes[l].owner===a.side&&!w.lanes[l].paused);
      const gross=held.reduce((n,l)=>n+mineRate20(h.c.lanes,t,l),0);
      const net=mine==='dry'?0:mine==='cap2'?Math.min(4,gross):gross;
      a.money+=net;
      a.rebate+=gross-net;
      const both=held.length===2;
      if(both) {
        a.doubled++;
        a.firstDouble??=t;
        a.longest=Math.max(a.longest,++a.streak);
        if(a.streak===800)a.first80??=t;
        if(pay===idx(a.side))a.withBoth++;
      } else a.streak=0;
      if(last?.tick===t&&last.side===a.side) {
        a.summons.push(t);
        if(both)a.withSummon++;
      }
      if(t%3600===0||w.lanes.winner) {
        const players=h.players.filter(p=>p?.side===a.side);
        a.snapshots.push({t,side:a.money/20,mid:a.middle/20,draws:players.reduce((k,p)=>k+p.draws,0),
          giants:a.summons.length,damage:a.core.maxHp-Math.max(a.core.hp,0)});
      }
    }
    while(events<w.events.length) {
      const e=w.events[events++];
      if(e.event==='LANE_INTERVAL')for(const slot of slots)
        h.report(slot,{type:M.C2S_BATTLE_MILESTONE,matchId:h.matchId,...e});
      // Reverse the experimental cut in twentieths after the real ledger credits
      // the whole interval, before any next-tick orders or purchases.
      if(e.event==='LANE_INTERVAL')for(const a of stats)if(a.rebate) {
        for(const p of h.players)if(p?.side===a.side) {
          // Room.credit is for deposits. Subtract in twentieths and normalize
          // both fields together: JS remainder would otherwise go negative.
          const balance=p.funds*20+p.remainder-a.rebate;
          p.funds=Math.floor(balance/20);
          p.remainder=balance-p.funds*20;
          assert.ok(p.remainder>=0&&p.remainder<20);
        }
        a.rebate=0;
      }
    }
  }
  assert.equal(h.ledger.through,w.tick);
  const results=stats.map(({groups,core,statue,...a})=>{
    const all=[...groups.values()].filter(g=>w.tick-g.t>=1200);
    const failed=g=>!g.gate&&g.lastAlive<w.tick;
    let streak=0,blocked=0,chain=0,miss=0,lost=0,maxLost=0;
    for(const g of all){
      if(failed(g)&&g.shots&&g.t===chain+400)streak++;
      else streak=failed(g)&&g.shots?1:0;
      if(!g.zone&&g.t===chain+400)lost++;
      else lost=g.zone?0:1;
      blocked=Math.max(blocked,streak);
      maxLost=Math.max(maxLost,lost);
      if(!g.zone)miss++;
      chain=g.t;
    }
    return {...a,earningRounds:[...a.earningRounds],orders:a.orders.join(' '),damage:core.maxHp-Math.max(0,core.hp),mainWaves:all.length,
      gateFail:all.filter(failed).length,sideFail:all.filter(g=>failed(g)&&g.shots).length,blocked,miss,maxLost,
      failed:all.filter(failed),hash:w.computeHash()};
  });
  console.log(JSON.stringify({seed,siege,mine,names,tick:w.tick,winner:h.winner,sides:results}));
}
for(const seed of seeds.split(',').map(Number)) {
  run(seed,[left,right]);
  if(mirror==='mirror'&&left!==right)run(seed,[right,left]);
}
