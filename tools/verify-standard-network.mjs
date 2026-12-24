// Four independent local connections, using the public room protocol and a real clock.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../server/index.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { STANDARD } from '../shared/rb_threeLane.js';

process.env.RB_BALANCE = '0';
const app = await startServer({port:0});
const connections = [];
const rhodes=process.argv.includes('--rhodes');
const combo=rhodes || process.argv.includes('--relay-vortex');
const support=combo || process.argv.includes('--support');
const endTick=combo ? 1350:550;
const picks=rhodes ? ['faust','closure','kalts2','doctor'] : support ? ['faust','closure','kalts2','glady'] : ['faust','closure','w','frost'];
async function join(token) {
  const ws = new WebSocket('ws://127.0.0.1:'+app.port+'/ws?mode=rb');
  const messages = [];
  const send = (type,data={}) => ws.send(JSON.stringify({type,...data}));
  const wait = async (type,accept=()=>true,ms=9000) => {
    const start = Date.now();
    while (Date.now()-start<ms) {
      const error = messages.find(m=>m.type===M.S2C_ERROR);
      if (error) throw Error(JSON.stringify(error));
      const found = messages.find(m=>m.type===type && accept(m));
      if (found) return found;
      await sleep(25);
    }
    throw Error('Timeout '+type+' latest '+messages.at(-1)?.type+' tick '+messages.at(-1)?.tick);
  };
  ws.onmessage = ({data})=>messages.push(JSON.parse(data));
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  send(M.C2S_JOIN_ROOM,{room:'FOUR',intent:connections.length?'join':'create',name:'P'+connections.length,token});
  const client = {ws, messages, wait, send};
  connections.push(client);
  if (!token) client.lobby = await wait(M.S2C_ROOM_STATE);
  return client;
}
const replay = M.S2C_RECONNECT_REPLAY_LOG;
const wave = M.S2C_WAVE_SPAWN_PACKET;
function play(client, snapshot, packets) {
  const w = new RbWorld(snapshot.c,snapshot.pool);
  for (const pkt of packets) w.enqueue(structuredClone(pkt));
  const hashes = [];
  for (let i=1;i<=endTick;i++) {
    w.stepTick();
    for (const event of w.events.splice(0)) if (client && event.event==='LANE_INTERVAL')
      client.send(M.C2S_BATTLE_MILESTONE,{...event,matchId:snapshot.matchId});
    if (i===250 || i===550 || i===endTick) {
      const hash = w.computeHash();
      hashes.push(hash);
      client?.send(M.C2S_STATE_HASH,{tick:i,hash});
    }
  }
  return hashes;
}
try {
  const a = await join();
  a.send(M.C2S_SET_ROOM_MODE,{variant:STANDARD,teamLimit:2});
  await a.wait(M.S2C_ROOM_STATE,m=>m.variant===STANDARD);
  for (let i=0;i<3;i++) (await join()).send(M.C2S_TOGGLE_READY);
  await a.wait(M.S2C_ROOM_STATE,m=>m.players.filter(p=>p?.ready).length>=3 && m.players.filter(Boolean).length===4);
  a.send(M.C2S_START_MATCH);
  await Promise.all(connections.map(async c => {
    const b = await c.wait(M.S2C_BRIEFING, m => m.stage === 'preview');
    c.send(M.C2S_SKIP_PREVIEW, { matchId: b.matchId });
  }));
  const briefing = await Promise.all(connections.map(c=>c.wait(M.S2C_BRIEFING, m => m.stage === 'pick')));
  for (const [i,c] of connections.entries()) {
    const b = briefing[i];
    assert.deepEqual(b.rows.map(row=>row.length),[6,6,6,5,4,4]);
    assert.ok(b.players.every(p=>!p?.plotUnits));
    c.send(M.C2S_PICK_COMMANDER,{matchId:b.matchId,id:picks[i]});
  }
  for (const c of connections) {
    const load = await c.wait(M.S2C_BRIEFING,m=>m.stage==='load');
    assert.deepEqual(load.picks,[picks[0],picks[1],null,picks[2],picks[3],null]);
  }
  const starts = await Promise.all(connections.map(c=>c.wait(replay)));
  assert.deepEqual(starts.map(m=>m.slot),[0,1,3,4]);
  const card = starts[0].self.plotUnits[1];
  const move = row=>a.send(M.C2S_MOVE_PLOT_UNIT,{plotUnitId:card.id,col:card.col,row});
  const syncMove = async row=>{
    const mate = connections[1], start = mate.messages.length;
    const changed = p=>p.slot===0 && p.plotUnits.some(u=>u.id===card.id && u.row===row);
    const offset = a.messages.length;
    move(row);
    await mate.wait(M.S2C_TEAMMATE_PLOT_SYNC,m=>mate.messages.indexOf(m)>=start && changed(m));
    const msg = await a.wait(M.S2C_SYNC_STATE,m=>a.messages.indexOf(m)>=offset && changed(m.self));
    return msg.tick;
  };
  await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=210,30000);
  a.send(M.C2S_COMMAND,{action:'arrow',matchId:starts[0].matchId,x:26,y:0});
  const orders = await Promise.all(connections.map(c=>c.wait(M.S2C_COMMAND)));
  assert.ok(orders.every(o=>o.power >= 800 && o.impact === o.tick+29 && o.triggerTick === o.tick+19));
  await sleep(500);
  const before = await syncMove(6);
  await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=240);
  const after = await syncMove(card.row);
  assert.ok(before>=210 && before<235 && after>=235 && after<250);
  await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=450,32000);
  const matchId=starts[0].matchId;
  connections[1].send(M.C2S_COMMAND,{action:'pay',matchId});
  if (combo) {
    connections[2].send(M.C2S_COMMAND,{action:'relay',matchId,x:0,y:0,to:{x:rhodes?-7:7,y:0}});
    if (rhodes) {
      connections[3].send(M.C2S_COMMAND,{action:'focus',matchId,x:0,y:0});
      await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=760,38000);
      connections[2].send(M.C2S_COMMAND,{action:'denial',matchId,x:-1,y:0});
    }
    // Let Gladia charge 90 SP, then allow the last pulse to resolve.
    await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=1200,100000);
    connections[3].send(M.C2S_COMMAND,{action:rhodes?'deploy':'maelstrom',matchId,x:rhodes?-5:0,y:0});
    await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=endTick,25000);
  } else if (support) {
    await a.wait(M.S2C_TICK_HEARTBEAT,m=>m.tick>=450,12000);
    connections[2].send(M.C2S_COMMAND,{action:'denial',matchId,x:2,y:0});
    connections[3].send(M.C2S_COMMAND,{action:'hook',matchId,x:-1,y:0});
  } else {
    connections[2].send(M.C2S_COMMAND,{action:'mine',matchId,x:1,y:0});
    connections[3].send(M.C2S_COMMAND,{action:'cold',matchId,x:0,y:0});
  }
  const pay=await connections[1].wait(M.S2C_SYNC_STATE,m=>m.self?.energy?.tick>=450);
  assert.equal(pay.self.funds,starts[1].self.funds+5*80);
  assert.equal(pay.self.energy.sp,10+Math.floor(pay.tick/15)-40);
  const hashes = [];
  for (const [i,c] of connections.entries()) {
    await c.wait(wave,m=>m.spawnTick===550,40000);
    const packets = c.messages.filter(m=>m.type===wave);
    assert.deepEqual(packets.slice(0,2).map(m=>m.seats.find(s=>s.slot===0).spawns.find(u=>!u.extra&&u.cardId===card.id).row),[6,card.row]);
    const casts=c.messages.filter(m=>m.type===M.S2C_COMMAND);
    if (rhodes) {
      assert.deepEqual(casts.map(m=>m.action).sort(),['arrow','denial','deploy','focus','relay']);
      assert.deepEqual(casts.find(m=>m.action==='relay').to,{x:-3.5,y:0});
    } else if (combo) {
      assert.deepEqual(casts.map(m=>m.action),['arrow','relay','maelstrom']);
      assert.deepEqual(casts[1].to,{x:3.5,y:0});
      assert.ok(!('ids' in casts[1]));
      assert.equal(casts[2].r,2.4);
    } else assert.deepEqual(casts.map(m=>m.action).sort(),support ? ['arrow','denial','hook'] : ['arrow','cold','mine']);
    hashes.push(play(c,starts[i],[...casts,...packets]));
    assert.deepEqual(hashes.at(-1),hashes[0]);
  }
  const seat = connections[3];
  seat.ws.close();
  await sleep(250);
  const restored = await join(seat.lobby.token);
  const log = await restored.wait(replay);
  assert.equal(log.slot,4);
  assert.deepEqual(play(null,log,log.history),hashes[0]);
  for (const c of connections) {
    const {slot} = await c.wait(replay);
    for (const m of c.messages) {
      assert.notEqual(m.type,M.S2C_ERROR);
      if (m.type===M.S2C_TEAMMATE_PLOT_SYNC) assert.equal(m.slot<3,slot<3);
      if (m.type===replay || m.type===M.S2C_ROSTER) for (const [i,p] of m.players.entries())
        if ((i<3)!==(slot<3)) assert.ok(!p?.plotUnits?.length);
    }
  }
  console.log(JSON.stringify({seats:starts.map(m=>m.slot),hashes,reconnect:log.tick,before,after,rows:[6,card.row]}));
} finally {
  for (const {ws} of connections) ws.close();
  await app.close();
}
