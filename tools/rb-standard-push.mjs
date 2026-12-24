// [ASSUMED] 2v2 two-wave drill. Keep the defenders and launch clock fixed.
// Use the server's order validation for live skills. Legacy orders only model
// a hypothetical reintroduction and are never sent to a standard room.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { settleLanes } from '../server/sim_rb/laneObjectives.js';
import { issueCommand } from '../server/match_rb/commanders.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { canAimAt } from '../shared/rb_tactical.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { definitions } from './rb-standard-stages.mjs';
import { teams, objectivesHP } from './rb-standard-matchups.mjs';
import { batch } from './rb-batch.mjs';

const checks = [
  ['rush','enemy_1006_shield_3','enemy_1103_wdkght_2','rb_op_demkni'],
  ['split','enemy_1022_dmage_2','enemy_1225_dkmage_2','rb_op_phenxi'],
  ['hold','enemy_10089_hlsprt','enemy_1103_wdkght_2','rb_op_logos'],
  ['air','enemy_1059_buster_2','enemy_1275_dwlock_2','rb_op_oxi'],
];
const spells = { rally:'patriot', freeze:'frost', bomb:'w', denial:'kalts2', spear:'patriot',
  arrow:'faust', maelstrom:'glady' };
const legacy = new Set(['rb_op_nearl2','rb_op_shu','rb_op_yu']);
const avg = a => +(a.reduce((x,y)=>x+y,0)/a.length).toFixed(2);

// One uncontested tick left to charge. Use the real objective transition,
// then remove the marker so no extra fighter participates in the comparison.
export function escort(w,side) {
  const s = w.lanes.storm;
  s.points = (side==='BLUE'?-1:1)*(w.c.lanes.points-1);
  const marker = { x:0,y:0,side,task:'main',cardId:-1,visible:true,hp:1 };
  w.all.push(marker);
  settleLanes(w);
  w.all.splice(w.all.indexOf(marker),1);
  if (s.active!==side) throw Error('Patriot not deployed');
}

export function push(c,defs,{id,layout,mode},color) {
  const tier = defs.get(id).tier;
  const [scene] = checks[layout];
  const ids = [id,checks[layout][tier-3]];
  const seats = teams(defs,color ? ids.toReversed() : ids,scene);
  const cards = new Set(seats.flatMap(s=>s.spawns.map(x=>x.unitId)));
  if (mode==='legacy' && id==='rb_op_shu') cards.add('enemy_9012_acloon');
  const w = new RbWorld(c,{units:[...cards].map(k=>defs.get(k))});
  const side = color?'RED':'BLUE', dir = color?-1:1;
  const buildings = objectivesHP(w);
  const tower = w.all.find(u=>u.side!==side && u.kind==='statue');
  const core = w.all.find(u=>u.side!==side && u.kind==='boss');
  const tick = tier===6 ? 11050 : tier===5 ? 7750 : 5050;
  w.tick = tick-1;
  for (const at of [tick,tick+300])
    w.enqueue({type:M.S2C_WAVE_SPAWN_PACKET,spawnTick:at,version:c.lanes.version,seats});
  let first = null, pressure = 0, ordered = false;
  for (let step=1;step<=600 && !w.lanes.winner;step++) {
    w.stepTick();
    if (step===95 && mode==='escort') escort(w,side);
    if (step===123 && mode==='legacy') {
      const skill = id.slice(6);
      const x = (skill==='yu'?-1:2)*dir, y = 0;
      if (!legacy.has(id) || !canAimAt(c,side,skill,x,y)) throw Error(id);
      w.enqueue({type:M.S2C_TACTICAL_SKILL_SCHEDULED,ownerId:1+3*color,side,skill,x,y,
        triggerTick:w.tick+c.network.tacticalLeadTicks});
      ordered = true;
    }
    // Aim once at first contact, using only currently visible positions.
    // Long warnings can still miss a formation that runs past the reticle.
    if (spells[mode] && !ordered && step<=300) {
      const friendly = mode==='denial' || mode==='rally';
      const targets = w.all.filter(u=>u.cardId && !u.dead && !u.waiting && !u.hidden &&
        u.visible && u.hp>0 && !u.kind && Math.abs(u.x)<=9 &&
        (u.side===side)===friendly && Math.abs(u.y)<=5.4);
      const contact = targets.filter(u=>u.targetId || (u.shot && u.shot>=tick));
      if (contact.length) {
        const count = u=>targets.filter(v=>(u.x-v.x)**2+(u.y-v.y)**2<=4).length;
        const focus = contact.sort((a,b)=>count(b)-count(a)||a.id-b.id)[0];
        const {x,y} = focus;
        const p = {side,id:1+3*color,slot:3*color,commander:spells[mode]};
        ordered = issueCommand({c,tick:w.tick,matchId:1,record:m=>w.enqueue({...m,orderId:1})},
          p,{matchId:1,action:mode,x,y});
        if (!ordered) throw Error('Command rejected: '+mode);
      }
    }
    if (first===null && buildings(side)>0) first = step/10;
    if (step%10===0 && w.all.some(u=>u.side===side && u.task==='main' && u.hp>0 &&
      !u.minion && !u.waiting && u.x*dir>c.lanes.radius)) pressure++;
  }
  if ((spells[mode] || mode==='legacy') && !ordered) throw Error('Order missed: '+id+'/'+mode);
  const damage = buildings(side);
  return { damage, base:core.maxHp-Math.max(0,core.hp), first, touch:+(first!==null), pressure,
    taken:buildings(color?'BLUE':'RED'), broken:+(tower.hp<=0), ordered,
    patriot:mode==='escort'?w.lanes.siege[0].stats.buildings:0 };
}

export function pushSummary(defs,rows) {
  return Object.values(Object.groupBy(rows,r=>r.id+'/'+r.mode)).map(group=>{
    const {id,mode} = group[0];
    const trials = group.flatMap(g=>g.pair);
    const hits = trials.filter(x=>x.touch);
    return {id,name:defs.get(id).name,mode,tests:trials.length,first:hits.length?avg(hits.map(x=>x.first)):null,
      ...Object.fromEntries(['damage','base','touch','pressure','taken','broken','patriot']
        .map(k=>[k,avg(trials.map(x=>x[k]))]))};
  });
}
if (!isMainThread && workerData?.push) {
  const {c,defs} = workerData;
  parentPort.on('message',job=>parentPort.postMessage({...job,pair:[0,1].map(i=>push(c,defs,job,i))}));
}
if (isMainThread && import.meta.main) {
  const arg = (k,d) => process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=')[1] ?? d;
  const tiers = arg('tiers','4,5,6').split(',').map(Number);
  const only = arg('modes')?.split(',');
  const {c:base,units} = library.get();
  const c = standardConfig(base,2,77,units), defs = definitions(c,units,!process.argv.includes('--raw'));
  const jobs = [...defs.values()].filter(d=>tiers.includes(d.tier)).flatMap(({id,tier})=>{
    const modes = ['plain','escort',...(tier===6?Object.keys(spells):['rally','freeze']),
      ...(legacy.has(id) && process.argv.includes('--legacy')?['legacy']:[])];
    return modes.filter(m=>!only || only.includes(m)).flatMap(mode=>checks.map((_,layout)=>({id,mode,layout})));
  });
  if (!jobs.length) throw Error('No applicable modes');
  const trials = await batch(import.meta.url,{push:true,c,defs,progress:process.argv.includes('--progress')},jobs);
  console.log(JSON.stringify({tests:trials.length*2,rows:pushSummary(defs,trials),trials}));
}
