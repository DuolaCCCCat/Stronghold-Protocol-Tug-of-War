// [ASSUMED] Read-only counterfactual geometry. Never send commands or change combat.
import assert from 'node:assert/strict';
import { standardSamples } from './standard-reports.mjs';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { untargetable } from '../server/sim_rb/traits.js';
import { STANDARD } from '../shared/rb_threeLane.js';

const { c, units } = library.get();
const baseline = standardSamples();
const wire = v=>JSON.parse(JSON.stringify(v));
const contains = (p,u,r)=> (p.x-u.x)**2+(p.y-u.y)**2<=r*r;
const digits = n=>Math.round(n*100)/100;
const compact = list=>list.map(u=>[u.side==='BLUE'?0:1,digits(u.x),digits(u.y),Math.ceil(u.hp),u.maxHp,u.moving?1:0,u.immuneDebuffs?1:0,u.id]);
const only = process.argv.find(s=>s.startsWith('--seed='))?.slice(7);
for (const ref of baseline.filter(r=>!only || r.seed===Number(only))) {
  const room = new WaveSyncHost(c,units,ref.seed);
  room.variant = STANDARD;
  room.teamLimit = 2;
  for (const id of [0,1,3,4]) room.setBot(id,true);
  room.start();
  try {
    const w = new RbWorld(wire(room.c),wire(room.pool),1);
    assert.equal(w.c.network.tacticalLeadTicks,19);
    let packet = 0;
    const samples = [], active = [];
    while (!w.lanes.winner && w.tick < w.c.lanes.limit) {
      if (w.tick < w.c.lanes.stop) room.step();
      while (packet<room.history.length) w.enqueue(wire(room.history[packet++]));
      w.stepTick();
      w.events.length=0;
      if (w.tick < 900 || w.tick>=15000) continue;
      if (w.tick%100!==0 && !active.length) continue;
      const army=w.all.filter(u=>u.cardId!=null && !u.kind && !u.golem && !u.minion && !u.dead &&
        u.hp>0 && u.visible!==false && !u.hidden && !u.waiting && !untargetable(u) && Math.abs(u.x)<=12);
      if (w.tick%100===0 && w.tick<=14900) {
        // Aim at an actual visible opponent, never a predicted future position.
        for (const side of ['RED','BLUE']) {
          const enemies=army.filter(u=>u.side===side);
          const targets=enemies.filter(u=>Math.abs(u.x)<=8 && Math.abs(u.y)<=4.5);
          if (!targets.length || !army.some(u=>u.side!==side && Math.abs(u.x)<=8)) continue;
          const n=u=>enemies.filter(v=>contains(u,v,1.65)).length;
          const counts=new Map(targets.map(u=>[u,n(u)]));
          targets.sort((a,b)=>counts.get(b)-counts.get(a)||Math.abs(a.x)-Math.abs(b.x)||a.id-b.id);
          const {x,y}=targets[0];
          active.push({side,x,y,t:w.tick,start:n(targets[0]),caught:new Set(),pictures:[],ward:new Set()});
        }
      }
      for (const a of active) {
        const dt=w.tick-a.t, enemies=army.filter(u=>u.side===a.side);
        if (dt===0 || dt===19 || dt===39 || dt===49) {
          if (process.argv.includes('--frames') && a.side==='RED') a.pictures.push(compact(army));
        }
        if (dt===19) {
          const cluster=enemies.filter(u=>contains(a,u,1.65));
          a.shield=cluster.length;
          const distance=u=>(a.x-u.x)**2+(a.y-u.y)**2;
          for (const u of cluster.sort((x,y)=>distance(x)-distance(y)||x.id-y.id).slice(0,4)) a.ward.add(u.id);
        }
        if (dt===39) {
          const sign=a.side==='RED'?1:-1;
          const first=enemies.filter(u=>Math.abs(a.y-u.y)<=.75 && Math.abs(u.x)<=9)
            .sort((x,y)=>sign*(x.x-y.x)||x.id-y.id)[0];
          a.arrow=first?.maxHp||0;
        }
        if (dt===49) {
          const cluster=enemies.filter(u=>contains(a,u,1.65));
          a.blast=cluster.length;
          const distance=u=>(a.x-u.x)**2+(a.y-u.y)**2;
          a.covered=cluster.sort((x,y)=>distance(x)-distance(y)||x.id-y.id).slice(0,5).filter(u=>a.ward.has(u.id)).length;
          a.large=enemies.filter(u=>contains(a,u,3)).length;
        }
        if (dt>=19 && dt<79) for (const u of enemies)
          if (u.moving && !u.immuneDebuffs && Math.abs(a.x-u.x)<=1.5 && Math.abs(a.y-u.y)<=1.5) a.caught.add(u.id);
      }
      while (active.length && w.tick-active[0].t>=78) {
        const {caught,pictures,ward,...v}=active.shift();
        samples.push({...v,x:digits(v.x),y:digits(v.y),frost:caught.size,...(pictures.length && {pictures})});
      }
    }
    assert.equal(w.computeHash(),ref.hash);
    console.log(JSON.stringify({seed:ref.seed,hash:ref.hash,samples}));
  } finally {room.ledger.close();}
}
