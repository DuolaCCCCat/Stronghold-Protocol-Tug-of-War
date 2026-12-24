// Independent three-lane audit. Offline simulated seats only. No rule or balance changes.
// node tools/audit-three-lane.mjs 77,78,79 live live 2
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE, richAt } from '../shared/rb_threeLane.js';
const { c, units } = library.get();
const [seeds='77', blue='live', red='live', players='2'] = process.argv.slice(2);
const size = Number(players), sides = ['BLUE','RED'];
assert([1,2].includes(size));
const slots = size===1?[0,3]:[0,1,3,4];
function run(seed) {
  const policy = [blue,red];
  const h = new WaveSyncHost(c,units,seed);
  h.teamLimit = size;
  h.variant = THREE_LANE;
  for (const slot of slots) h.seats[slot]={ws:{readyState:1,send(){}}};
  h.start(0);
  // Both empty controls recruit nothing. Only the public direction differs.
  for(const slot of slots)if(policy[slot<3?0:1]==='emptyNorth')
    h.act(h.players[slot],{type:M.C2S_LANE_ORDER,lane:'north',action:'select'});
  const w = new RbWorld(h.c,h.pool);
  const attack = sides.map((side,i)=>({
    side,orders:[],posts:[],main:[],mine:0,firstHit:null,afterStatue:null,statueDown:null,peak30:0,
    maxX:-40,mainLate:new Set(),past30:new Set(),born:0,actions:{},deaths:{},late:{},
    core:w.all.find(u=>u.side!==side&&u.kind==='boss'),
    statue:w.all.find(u=>u.side!==side&&u.kind==='statue'),
  }));
  const team = p => p.side==='BLUE'?0:1;
  // Optional passive loss observer. Installed only in this audit process by --import.
  if(globalThis.auditLoss)globalThis.auditLoss=(target,credit,lost)=>{
    const x=target.x*(target.side==='BLUE'?1:-1);
    const by=credit.ownerId?'army':credit.kind||credit.structureKind||(credit.golem?'golem':'unknown');
    const record=(a,name,key,value)=>{
      const map=a[name]??={};
      map[key]=(map[key]||0)+value;
    };
    if(target.golem)record(attack[team(target)],'golemLoss',by,lost);
    if(target.kind==='boss')record(attack[1-team(target)],'coreLoss',by,lost);
    if(target.task!=='main'||target.minion||target.kind||x<24)return;
    const a=attack[team(target)];
    record(a,'deepLoss',by,lost);
    if(target.hp<=0)record(a,'lethal',by,1);
  };
  const act=h.act.bind(h);
  h.act=(p,m)=>{
    const r=act(p,m);
    const a=attack[team(p)].actions;
    a[m.type]=(a[m.type]||0)+1;
    return r;
  };
  const laneWave=h.laneWave.bind(h);
  // Same timing as WaveSyncHost.step. Test clients drive the actual bot routine
  // just before lock, then supply votes from one world. Not a network test.
  h.laneWave=t=>{
    if(t%10===0)for(const slot of slots){
      const p=h.players[slot],plan=policy[team(p)];
      if(plan==='empty'||plan==='emptyNorth')continue;
      h.bot(p);
      if(plan==='sort' && t===h.next-20 && !p.offer)h.act(p,{type:M.C2S_QUICK_SORT});
    }
    laneWave(t);
  };
  const lanes=h.botLane.bind(h);
  h.botLane=p=>{
    const plan=policy[team(p)];
    if(plan==='live'||plan==='sort')return lanes(p);
    if(plan==='centre'){p.lane='mid';return}
    if(plan==='north'){p.lane='north';return}
    throw Error('Unknown plan '+plan);
  };
  let messages=0, eventIndex=0, matching=0, emptyWaves=0;
  const waves=[], traces=new Map();
  while(!h.winner && h.tick<h.c.lanes.limit){
    h.step();
    while(messages<h.history.length)w.enqueue(h.history[messages++]);
    const old=w.all;
    w.stepTick();
    if(w.wave){
      const wave=h.history.findLast(k=>k.spawnTick===h.tick);
      const rows=wave.seats.map(p=>{
        const g=p.spawns.filter(s=>s.task==='guard'),b=p.spawns.filter(s=>s.task==='main');
        if(!b.length)emptyWaves++;
        return {slot:p.slot,lane:p.lane,main:b.length,posts:g.map(s=>s.lane[0]).join(''),
          tiers:b.map(s=>h.defs[s.unitId].tier).join('')};
      });
      for(const a of attack){
        const seats=rows.filter(o=>h.players[o.slot].side===a.side);
        a.orders.push(seats.map(x=>x.lane[0]).join(''));
        a.posts.push(seats.map(x=>x.posts).join(''));
        a.main.push(seats.reduce((s,x)=>s+x.main,0));
        a.born+=a.main.at(-1);
      }
      if (attack[0].orders.at(-1)===attack[1].orders.at(-1))matching++;
      waves.push({t:w.tick,rich:richAt(h.seed,w.tick),rows});
    }
    const alive=[0,0], front=[0,0], fire=[0,0], escort=[0,0];
    const giants = w.all.filter(u=>u.golem&&u.hp>0);
    for(const u of w.all){
      if(u.task!=='main'&&!u.golem)continue;
      const i=team(u), a=attack[i], x=i ? -u.x:u.x;
      a.maxX=Math.max(x,a.maxX);
      if(process.env.RB_AUDIT_PATH && u.task==='main' && (w.tick-u.deployed)%100===0){
        if(!traces.has(u.id))traces.set(u.id,{id:u.id,side:u.side,born:u.deployed,lane:u.lane,
          unit:u.name||u.unitId,role:u.roleGroup,sequence:[]});
        traces.get(u.id).sequence.push([u.leg,+u.x.toFixed(2),+u.y.toFixed(2),u.targetId??null,u.hp,!!u.moving]);
      }
      if (x>=30){a.past30.add(u.id);alive[i]++}
      if(a.statueDown && u.task==='main' && !u.minion && !u.extra && u.hp>0){
        if (x>=24 && !u.air && u.melee) front[i]++;
        if (x>=24 && u.shot===w.tick) fire[i]++;
        if(giants.some(g=>g.side===u.side&&(g.x-u.x)**2+(g.y-u.y)**2<=36))escort[i]++;
      }
      if (w.tick%100===0 && u.task==='main' && w.tick-u.deployed>=1200){
        a.mainLate.add(u.id);
        const key=[u.lane,u.leg,Math.round(u.x/2)*2,Math.round(u.y/2)*2].join('/');
        a.late[key]=(a.late[key]||0)+1;
      }
    }
    for(const u of old){
      if(!u.dead||u.kind||!(u.task==='main'||u.golem))continue;
      const x=u.side==='BLUE'?u.x:-u.x;
      const key=x>=30?'base':x>=24?'beyond':x>=12?'front':'field';
      const a=attack[team(u)];
      a.deaths[key]=(a.deaths[key]||0)+1;
    }
    for(const [i,a] of attack.entries()){
      a.peak30=Math.max(a.peak30,alive[i]);
      if(!a.statueDown&&a.statue.hp<=0)a.statueDown=w.tick;
      if(!a.firstHit&&a.core.hp<a.core.maxHp)a.firstHit=w.tick;
      if(!a.afterStatue&&a.statueDown && a.prev!=null&&a.core.hp<a.prev)a.afterStatue=w.tick;
      if(a.statueDown){
        if(!a.pushes || w.wave){
          (a.pushes??=[]).push({from:w.tick,front:0,shots:0,escort:0,hits:0});
        }
        const push=a.pushes.at(-1);
        push.front=Math.max(push.front,front[i]);
        push.shots+=fire[i];
        push.escort=Math.max(push.escort,escort[i]);
        if(a.core.hp<a.prev){push.hits++;a.idle=0}
        else a.idle=(a.idle||0)+1;
        a.maxIdle=Math.max(a.maxIdle||0,a.idle);
      }
      a.prev=a.core.hp;
    }
    while(eventIndex<w.events.length){
      const e=w.events[eventIndex++];
      if(e.event!=='LANE_INTERVAL')continue;
      const before=[h.players[0].funds,h.players[3].funds];
      for(const slot of slots)h.report(slot,{type:M.C2S_BATTLE_MILESTONE,matchId:h.matchId,...e});
      attack.forEach((a,i)=>a.mine+=h.players[3*i].funds-before[i]);
    }
  }
  assert.equal(w.tick,h.ledger.through);
  const result={seed,policy,size,tick:w.tick,winner:h.winner,hash:w.computeHash(),waves:waves.length,matching,emptyWaves,
    seats:h.players.filter(Boolean).map(p=>[p.slot,p.funds,p.draws,p.plotUnits.length]),
    sides:attack.map(a=>({
      pushes:a.pushes,maxIdle:a.maxIdle,orders:a.orders.join(' '),posts:a.posts.join('|'),main:a.main.join(','),mine:a.mine,born:a.born,
      golems:w.lanes.siege.filter(u=>u.side===a.side).length,
      siege:w.lanes.siege.filter(u=>u.side===a.side).reduce((s,u)=>s+u.stats.buildings,0),
      golemLoss:a.golemLoss,coreLoss:a.coreLoss,deepLoss:a.deepLoss,lethal:a.lethal,
      statueDown:a.statueDown,statueLeft:Math.max(0,a.statue.hp),firstHit:a.firstHit,afterStatue:a.afterStatue,
      damage:a.core.maxHp-Math.max(0,a.core.hp),maxX:+a.maxX.toFixed(1),past30:a.past30.size,peak30:a.peak30,
      mainLate:a.mainLate.size,hotspots:Object.entries(a.late).sort((x,y)=>y[1]-x[1]).slice(0,5),deaths:a.deaths,actions:a.actions,
    }))};
  if(process.env.RB_AUDIT_DETAIL)Object.assign(result,{detail:waves,plans:h.planLog});
  if(process.env.RB_AUDIT_PATH)result.traces=[...traces.values()].filter(t=>t.lane!=='mid'&&t.sequence.length>12&&t.sequence.at(-1)[0]===2);
  console.log(JSON.stringify(result));
}
for(const id of seeds.split(','))run(Number(id));
