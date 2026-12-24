// Four independent client simulations. Simulate delivery order and delayed clocks in memory.
// The separate tools/verify-three-lane.mjs checks the actual WebSocket gateway.
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE } from '../shared/rb_threeLane.js';
const {c,units}=library.get();
const h=new WaveSyncHost(c,units,77);
h.teamLimit=2;
h.variant=THREE_LANE;
const slots=[0,1,3,4], clients=[];
const tracked=[M.S2C_WAVE_SPAWN_PACKET,M.S2C_LANE_ORDER,M.S2C_TACTICAL_SKILL_SCHEDULED];
for(const [i,slot] of slots.entries()){
  const peer={slot,delay:[0,2,4,7][i],index:0,hashes:new Map()};
  clients.push(peer);
  h.seats[slot]={ready:true,ws:{readyState:1,send(msg){
    const pkt=JSON.parse(msg);
    if(pkt.type===M.S2C_RECONNECT_REPLAY_LOG){
      peer.w=new RbWorld(pkt.c,pkt.pool,slot+1);
      peer.index=0;
      peer.confirmed=pkt.confirmed;
      for(const item of pkt.history)peer.w.enqueue(item);
    }else if(tracked.includes(pkt.type)) {
      peer.w.enqueue(pkt);
      // duplicate packet on the slowest seat
      if(slot===4)peer.w.enqueue(structuredClone(pkt));
    }
  }}};
}
h.owner=h.seats[0];
h.start(0);
const act=(slot,type,data={})=>{
  const pkt=h.act(h.players[slot],{...data,type});
  if(pkt)h.record(pkt);
};
const order=(slot,lane,action='select')=>act(slot,M.C2S_LANE_ORDER,{lane,action});
for(const slot of [1,3]){
  act(slot,M.C2S_BUILD_TECH,{key:'scanner',col:-2,row:0});
  act(slot,M.C2S_DRAW_UNIT,{col:3,row:1});
  act(slot,M.C2S_MOVE_PLOT_UNIT,{plotUnitId:h.players[slot].plotUnits[0].id,col:6,row:slot===1?0:2});
}
const events=w=>w.events.filter(e=>e.event==='LANE_INTERVAL').map(({tick,winner,frames})=>({tick,winner,frames}));
function catchUp(peer,target){
  const {w,slot}=peer;
  while(w.tick<target&&!w.lanes.winner){
    w.stepTick();
    if(w.wave){
      const hash=w.computeHash();
      if(peer.hashes.has(w.tick))assert.equal(peer.hashes.get(w.tick),hash,'replay mismatch');
      peer.hashes.set(w.tick,hash);
      h.report(slot,{type:M.C2S_STATE_HASH,tick:w.tick,hash});
    }
    while(peer.index<w.events.length){
      const e=w.events[peer.index++];
      if(e.event==='LANE_INTERVAL'&&e.tick>peer.confirmed)
        h.report(slot,{type:M.C2S_BATTLE_MILESTONE,matchId:h.matchId,...e});
    }
  }
}
const drops=[[284,314],[890,925],[2085,2130],[16781,16798]];
let raided=false,scanned=false;
while(h.tick<h.c.lanes.limit&&!h.winner){
  h.step();
  const t=h.tick;
  if(t%10===0)for(const slot of [0,4])h.bot(h.players[slot]);
  if(t===160)for(const slot of [1,3])act(slot,M.C2S_SCAN,{x:0,y:0});
  if(t===284)order(1,'north');
  if(t===286)order(1,'south');
  // Send a live guard down the crossing after its first arrival.
  if(t===800)order(1,'north','raid');
  if(t===1400)order(1,'north','recall');
  if(drops.some(([start])=>start===t)){
    h.seats[4].ws.readyState=3;
    h.refreshQuorum(3);
  }
  if(drops.some(([,end])=>end===t)){
    h.seats[4].ws.readyState=1;
    h.refreshQuorum(4);
    h.sync(4);
  }
  for(const peer of clients)if(h.seats[peer.slot].ws.readyState===1)catchUp(peer,t-peer.delay);
  if(t<200&&clients[0].w.lanes.scans.length===2)scanned=true;
  if(t>800&&t<1400&&clients[0].w.all.some(u=>u.task==='raid'))raided=true;
}
for(const peer of clients)catchUp(peer,h.tick);
const hashes=clients.map(peer=>peer.w.computeHash());
const wavePackets=h.history.filter(pkt=>pkt.seats);
assert.deepEqual(wavePackets.slice(0,2).map(k=>k.seats[1].lane),['north','south']);
assert.ok(scanned&&raided,'expected overlapping scans and a live raid');
assert.ok(h.winner);
assert.equal(h.ledger.through,h.tick);
assert.ok(!h.hashMismatch);
assert.equal(new Set(hashes).size,1);
for(const {w,hashes} of clients){
  assert.equal(w.lanes.winner,h.winner);
  assert.equal(hashes.size,wavePackets.length);
  assert.deepEqual(hashes,clients[0].hashes);
  assert.deepEqual(events(w),h.ledger.log);
}
console.log(JSON.stringify({tick:h.tick,waves:wavePackets.length,confirmed:h.ledger.through,
  winner:h.winner,hashes,intervals:h.ledger.log.length,drops,scanned,raided,
  recalls:clients[0].w.events.filter(e=>e.event==='RECALL').length,
  mines:clients[0].w.events.filter(e=>e.event==='MINE').length,
  golems:clients[0].w.lanes.siege.length}));

// Synthetic, persistent disagreement after one retry. This is a failure probe,
// not a claim that any clean client produced a divergent world.
for (const size of [1,2]) {
  const r=new WaveSyncHost(c,units,77);
  r.teamLimit=size;
  r.variant=THREE_LANE;
  const ids=size===1?[0,3]:slots;
  for(const i of ids)r.seats[i]={ready:true,ws:{readyState:1,send(){}}};
  r.owner=r.seats[0];
  r.start(0);
  const ballot=(i,winner='')=>r.report(i,{type:M.C2S_BATTLE_MILESTONE,event:'LANE_INTERVAL',
    tick:r.tick,matchId:r.matchId,frames:'000'.repeat(10),winner});
  while(r.tick<r.c.lanes.limit){
    r.step();
    if(r.tick%10===0&&r.tick<r.c.lanes.limit)for(const i of ids)ballot(i);
  }
  for(let j=0;j<2;j++)for(const i of ids)ballot(i,i<3?'BLUE':'RED');
  for(let j=0;j<300;j++)r.step();
  const deadline=Date.now()+65000;
  while(!r.winner && Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50));
  // No troops, no damage. The server's independent replay must yield a draw.
  assert.equal(r.winner,'DRAW');
  assert.equal(r.ledger.through,16800);
  assert.equal(r.ledger.log.length,1680);
  assert.equal(r.ledger.pending.size,0);
  console.log(JSON.stringify({syntheticSplit:size+'v'+size,tick:r.tick,confirmed:r.ledger.through,
    retries:r.ledger.retried.size,winner:r.winner||null,pending:r.ledger.pending.size}));
}
