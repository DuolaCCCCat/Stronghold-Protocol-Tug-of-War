// [ASSUMED] Offline geometry & HP budgets only. Do not mutate replay state.
// All times in ticks. Sample both attackers independently. An aim is not a cast.
import { standardSamples } from './standard-reports.mjs';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { untargetable } from '../server/sim_rb/traits.js';
import { STANDARD } from '../shared/rb_threeLane.js';

const reference = standardSamples();
const { c, units } = library.get();
const wire = v=>JSON.parse(JSON.stringify(v));
const dist = (u,v)=>(u.x-v.x)**2+(u.y-v.y)**2;
const closest = (u,v,r)=>v.filter(x=>dist(u,x)<=r*r)
  .sort((x,y)=>dist(u,x)-dist(u,y)||x.id-y.id);
const ok = u=>u.cardId!=null && !u.kind && !u.golem && !u.minion && !u.token && !u.dead && !u.hidden &&
  u.hp>0 && u.visible!==false && !u.waiting && !u.invulnerable && !u.engineImmune && !untargetable(u);
const point = u=>({x:u.x,y:u.y});
const physical = (v,raw)=>v.engineHits?1:Math.round(Math.max(raw*c.sim.damageFormula.physicalMinRatio,raw-v.def));
const curve=[[0,500],[3000,760],[6000,1080],[9600,1650],[13200,2100]];
function base(t) {
  for (let i=1;i<curve.length;i++) {
    const [l,a]=curve[i-1],[h,b]=curve[i];
    if (t<=h) return Math.round(a+(b-a)*(t-l)/(h-l));
  }
  return curve.at(-1)[1];
}
function target(army,tick) {
  // Pick highest-tier ranged unit. Prefer the lowest HP fraction at that tier.
  const ranged=army.filter(u=>!u.melee && !u.extra);
  ranged.sort((u,v)=>v.tier-u.tier || u.hp/u.maxHp-v.hp/v.maxHp || u.id-v.id);
  const bow=ranged[0];
  const packed=army.map(u=>({u,count:closest(u,army,1.8).length}))
    .sort((a,b)=>b.count-a.count || Math.abs(a.u.x)-Math.abs(b.u.x) || a.u.id-b.u.id)[0];
  return { t:tick, d:base(tick), bow:bow?{...point(bow),id:bow.id,moving:!!bow.moving,tier:bow.tier}:null,
    area:point(packed.u), result:{t:tick,side:packed.u.side} };
}
function resolve(a,army,tick) {
  const dt=tick-a.t;
  if (a.bow && (dt===29 || dt===39)) {
    const u=closest(a.bow,army,.9)[0];
    const r=a.result['arrow'+dt]={moving:a.bow.moving,tier:a.bow.tier,
      hit:!!u,aimed:u?.id===a.bow.id};
    if (u) {
      r.lethal=[.85,1,1.15].map(k=>physical(u,Math.round(a.d*k))>=u.hp);
      r.full=physical(u,a.d)>=u.maxHp;
    }
  }
  if (dt===19) a.tags=closest(a.area,army,1.8).slice(0,3).map(u=>u.id);
  // A defending player aims at the original telegraph 1 s after tags show.
  // Measure optimistic coverage only, with no early shield consumption.
  if (dt===48) a.shields=closest(a.area,army,2.25).slice(0,4).map(u=>u.id);
  if (dt===49) {
    // A lost or hidden carrier has no explosion in this conservative model.
    const live=army.filter(u=>a.tags.includes(u.id));
    const r=a.result.bombs={tagged:a.tags.length,live:live.length,hit:0,multi:0,lethal:[0,0,0,0],covered:0};
    for (const u of army) {
      const n=live.filter(v=>dist(u,v)<=1.45**2).length;
      if (!n) continue;
      r.hit++;
      if (n>1) r.multi++;
      const raw=Math.round(.65*a.d);
      const first=physical(u,raw);
      const tail=Math.round(.65*Math.min(a.d,1080)+.30*Math.max(0,a.d-1080));
      const overlap=rawHit=>physical(u,rawHit)+(n>1?physical(u,Math.round(.5*rawHit)):0);
      if (overlap(tail)>=u.hp && a.shields.includes(u.id)) r.covered++;
      [first,overlap(raw),first*n,overlap(tail)]
        .forEach((damage,j)=>{ if (u.hp<=damage) r.lethal[j]++; });
    }
  }
}
function play(ref) {
  const room=new WaveSyncHost(c,units,ref.seed);
  room.variant=STANDARD;
  room.teamLimit=2;
  for(const i of [0,1,3,4]) room.setBot(i,true);
  room.start();
  try {
    const w=new RbWorld(wire(room.c),wire(room.pool),1);
    assert.equal(w.c.network.tacticalLeadTicks,19);
    const samples=[];
    let packet=0, pending=[];
    while (!w.lanes.winner && w.tick<w.c.lanes.limit) {
      if (w.tick<w.c.lanes.stop) room.step();
      while (packet<room.history.length) w.enqueue(wire(room.history[packet++]));
      w.stepTick();
      w.events.length=0;
      if (w.tick<400 || w.tick>=15000 || ![0,19,29,39,48,49].includes(w.tick%100)) continue;
      const army=w.all.filter(ok);
      if (w.tick%100===0) {
        pending=[];
        for (const side of ['BLUE','RED']) {
          const around=army.filter(u=>Math.abs(u.x)<=14 && Math.abs(u.y)<=5.4);
          if (!around.some(v=>v.side!==side)) continue;
          const enemies=around.filter(v=>v.side===side);
          if (enemies.length) pending.push(target(enemies,w.tick));
        }
      } else for (const plan of pending) {
        resolve(plan,army.filter(u=>u.side===plan.result.side),w.tick);
        if (w.tick-plan.t===49) samples.push(plan.result);
      }
    }
    assert.equal(w.computeHash(),ref.hash);
    return { seed:ref.seed, hash:ref.hash, samples };
  } finally {room.ledger.close();}
}
const file=process.argv.find(a=>a.startsWith('--seed='))?.slice(7);
const chosen=reference.filter(r=>file==null||r.seed===Number(file));
assert.ok(chosen.length>0);
const runs=chosen.map(play);
if (file) {
  console.log(JSON.stringify(runs[0]));
} else {
  const frames=runs.flatMap(r=>r.samples);
  const rows=(from,to)=>frames.filter(v=>v.t>=from && v.t<to);
  const arrows=(list,key,moving)=>{
    const a=list.map(v=>v[key]).filter(v=>v && (moving==null||v.moving===moving));
    const count=f=>a.filter(f).length;
    return {n:a.length,hit:count(v=>v.hit),aimed:count(v=>v.aimed),
      aimedLethal:[0,1,2].map(k=>count(v=>v.aimed&&v.lethal[k])),
      aimedFull:count(v=>v.aimed&&v.full)};
  };
  const bombs=list=>{
    const a=list.map(v=>v.bombs);
    return {n:a.length,tagged:a.reduce((n,v)=>n+v.tagged,0),live:a.reduce((n,v)=>n+v.live,0),
      hit:a.reduce((n,v)=>n+v.hit,0),multi:a.reduce((n,v)=>n+v.multi,0),
      models:['single','secondHalf','fullStack','secondHalfSlowerAfter10min'],
      lethal:[0,1,2,3].map(i=>a.reduce((n,v)=>n+v.lethal[i],0)),
      triple:[0,1,2,3].map(i=>a.filter(v=>v.lethal[i]>=3).length),
      coveredInLastModel:a.reduce((n,v)=>n+v.covered,0)};
  };
  console.log(JSON.stringify({curve,runs:runs.map(({seed,hash,samples})=>({seed,hash,n:samples.length})),
    arrows29:arrows(frames,'arrow29'),arrows39:arrows(frames,'arrow39'),
    moving:arrows(frames,'arrow29',true),still:arrows(frames,'arrow29',false),
    bombs:bombs(rows(900,15000)),
    segments:[[400,3000],[3000,6000],[6000,9600],[9600,15000]].map(([from,to])=>({
      from,to,snipe:arrows(rows(from,to),'arrow29'),bombs:bombs(rows(Math.max(900,from),to))})),
    hp:[1,2,3,4,5,6].map(tier=>{
      const group=units.filter(u=>u.tier===tier&&u.eligible&&!u.melee);
      return {tier,count:group.length,median:group.map(u=>u.hp).sort((a,b)=>a-b)[Math.floor(group.length/2)],
        full:curve.map(([,d])=>group.filter(u=>physical(u,d)>=u.hp).length)};
    })
  },null,2));
}
