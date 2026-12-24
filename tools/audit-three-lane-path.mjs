// Geometry control. Use a first-wave packet with synthetic formations (ignore price and draw limits).
// No hostile troops. Keep all opposing structures, unit speeds, hitboxes and collision rules.
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE } from '../shared/rb_threeLane.js';
const {c,units}=library.get();
const h=new WaveSyncHost(c,units,77);
h.teamLimit=2;
h.variant=THREE_LANE;
for (const slot of [0,1,3,4])h.seats[slot]={ws:{readyState:1,send(){}}};
h.start(0);
for (const slot of [0,1]) {
  h.act(h.players[slot],{type:M.C2S_DRAW_UNIT,col:3,row:1});
  h.act(h.players[slot],{type:M.C2S_LANE_ORDER,lane:'north',action:'select'});
}
while(h.tick<200)h.step();
const wave=h.history[0];
const soldier='enemy_1046_agent';
const coord=(u)=>[u.leg,+u.x.toFixed(2),+u.y.toFixed(2),u.targetId??null];
for(const pattern of [1,24,48,'mixed'])for(const lane of ['north','south','mid']){
  const n=pattern==='mixed'?48:pattern;
  const packet=structuredClone(wave);
  for (const seat of packet.seats) {
    if(seat.side!=='BLUE')continue;
    seat.lane=lane;
    const s=seat.spawns[0];
    seat.spawns=Array.from({length:n===1?Number(seat.slot===(lane==='north'?1:0)):n===24?12:24},(_,k)=>{
      const row=n===1?(lane==='north'?3:0):k%4, col=n===1?3:Math.floor(k/4);
      const unitId=pattern==='mixed'?h.pool[1][k%h.pool[1].length].id:soldier;
      return {...s,unitId,cardId:k+1,lane,x:-36.5+col,y:row-1.5,offset:row-1.5};
    });
  }
  const w=new RbWorld(h.c,h.pool);
  w.enqueue(packet);
  const crossed=new Set(),traces=new Map();
  while(w.tick<2000){
    w.stepTick();
    for (const u of w.all)if(u.task==='main'){
      if(u.x>=0)crossed.add(u.id);
      if([200,600,1000,1500,2000].includes(w.tick)){
        if(!traces.has(u.id))traces.set(u.id,[]);
        traces.get(u.id).push(coord(u));
      }
    }
  }
  const stuck=w.all.filter(u=>u.task==='main'&&u.x<0&&!crossed.has(u.id));
  console.log(JSON.stringify({lane,pattern,n,crossed:crossed.size,stuck:stuck.length,
    example:traces.get(stuck[0]?.id)??[...traces.values()][0]}));
}
