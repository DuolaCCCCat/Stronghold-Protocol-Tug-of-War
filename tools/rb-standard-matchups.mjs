// Standard 2v2 controlled comparisons. Each pair plays both colours in one scene.
// [ASSUMED] Fixed formations deliberately isolate the chosen card from draft luck.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { definitions, reinforce } from './rb-standard-stages.mjs';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { batch } from './rb-batch.mjs';

export const scenes = {
  rush: [1,3,'1006_shield_3:54 1059_buster_2:53 1104_lfkght_2:52 1045_hammer_2:44 1002_nsabr:43 1018_aoemag_2:33'],
  split: [1,2,'1006_shield:50 1104_lfkght_2:56 1057_gansho_2:31 1022_dmage_2:35 10122_uacann:27'],
  armor: [1,4,'1092_mdgint_2:53 1045_hammer_2:55 1006_shield_3:52 1011_wizard:33 10089_hlsprt:34'],
  air: [1,3,'1006_shield_3:54 10026_vtzepl_2:42 1005_yokai_3:45 1017_defdrn:33 1022_dmage_2:34 1003_ncbow:22'],
  hold: [2,3,'1006_shield_3:54 1104_lfkght_2:52 1059_buster_2:46 1022_dmage_2:33 10122_uacann:35 10089_hlsprt:24 1017_defdrn:21'],
  skirmish: [1,4,'1006_shield_3:53 1057_gansho_2:34'],
};
const buffs = { hpMult:1, atkMult:1, defMult:1, resFlatBonus:0 };
const packed = { centre:[2,3,''], wing:[2,2,''], casts:[2,3,''], wideCasts:[2,2,''] };
// Keep the same formation and replace one card of each selected family.
// Mantra's passive responds to nearby operator casts, absent in the enemy-only line.
const operators = {
  enemy_1103_wdkght_2:'rb_op_demkni', enemy_10229_agactr_2:'rb_op_glady',
  enemy_10122_uacann_2:'rb_op_amgoat', enemy_10089_hlsprt:'rb_op_agoat2',
};
const round = x => +x.toFixed(3);
const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length;
const fields = ['margin','centre','siege','damage','taken','healing','silent'];

// Keep references, even after the world removes a breached structure.
export function objectivesHP(w) {
  const buildings = w.all.filter(u=>u.kind==='boss' || u.kind==='statue');
  return side => buildings.filter(u=>u.side!==side)
    .reduce((total,u)=>total+u.maxHp-Math.max(0,u.hp),0);
}

export function teams(defs, ids, scene) {
  const [,lane,escorts] = scenes[scene] ?? packed[scene];
  return ids.flatMap((id,i)=>{
    const d = defs.get(id);
    const bench = escorts.split(' ').filter(Boolean).map(x=>{
      const [key,cell] = x.split(':');
      return ['enemy_'+key,+cell[0],+cell[1]];
    });
    const test = [id,d.melee || d.testFront ? 5 : 3,lane];
    return [[test],bench].map((cards,j)=>{
      const slot = i*3+j;
      const seat = { slot, side:i?'RED':'BLUE', ownerId:slot+1, lane:'mid', buffs,
        spawns:cards.map(([unitId,col,row],k)=>{
          if (!defs.get(unitId)?.eligible) throw Error('Invalid trial card '+unitId);
          return { unitId,slot,cardId:slot*100+k+1,lane:'mid',task:'main',col,row,standard:true };
        }) };
      if (packed[scene]) reinforce(seat,lane===2?2:0);
      if (scene==='casts' || scene==='wideCasts') {
        for (const s of seat.spawns) {
          if (operators[s.unitId]) s.unitId = operators[s.unitId];
        }
      }
      return seat;
    });
  });
}

export function waveSize(seats) {
  const counts = {BLUE:0,RED:0};
  for (const s of seats) counts[s.side] += s.spawns.length;
  if (!counts.BLUE || counts.BLUE!==counts.RED) throw Error('Unequal formations');
  return counts.BLUE;
}

export function run(c,defs,ids,scene,tick,observe) {
  const seats = teams(defs,ids,scene);
  const size = waveSize(seats);
  const cards = [...new Set(seats.flatMap(s=>s.spawns.map(v=>v.unitId)))];
  const w = new RbWorld(c,{units:cards.map(id=>defs.get(id))});
  const loss = objectivesHP(w);
  const waves = (scenes[scene] ?? packed[scene])[0];
  w.tick = tick-1;
  for (let i=0;i<waves;i++)
    w.enqueue({type:M.S2C_WAVE_SPAWN_PACKET,spawnTick:tick+i*300,seats,version:c.lanes.version});
  let centre = 0, siege = 0;
  const samples = [];
  for (let i=1;i<=waves*300;i++) {
    w.stepTick();
    if (observe) observe(w);
    if (w.lanes.winner) throw Error('Unexpected match end');
    if (i%10) continue;
    const [blue,red] = w.lanes.counts.mid;
    if (!!blue !== !!red) centre += Math.sign(blue-red);
    if (i<200 || i%50) continue;
    let net = 0;
    for (const u of w.all) {
      if (u.kind || u.dead || u.waiting || u.hp<=0 || u.minion || u.cardId==null) continue;
      net += (u.side==='BLUE'?1:-1)*Math.min(1,u.hp/u.maxHp);
    }
    samples.push(100*net/(size*Math.ceil(i/300)));
  }
  siege = loss('BLUE')-loss('RED');
  return ids.map((id,i)=>{
    const {damage,taken,healing} = w.stats.owners.get(i*3+1).units.get(id);
    const sign = i?-1:1;
    return {margin:sign*mean(samples),centre:sign*centre,siege:sign*siege,damage,taken,healing,silent:+(damage+healing===0)};
  });
}

function pair(c,defs,job) {
  const {ids,scene,tier} = job;
  const tick = tier===6 || packed[scene] ? 11050 : tier===5 ? 7750 : 5050;
  const a = run(c,defs,ids,scene,tick);
  const b = run(c,defs,ids.toReversed(),scene,tick).reverse();
  return { ...job, gap:round(Math.abs(a[0].margin-b[0].margin)),
    scores:a.map((p,i)=>Object.fromEntries(fields.map(k=>{
      const x = (p[k]+b[i][k])/2;
      if (!Number.isFinite(x)) throw Error('Invalid '+k+' on '+ids[i]);
      return [k,round(x)];
    }))) };
}

// Full round-robin by default. A partial IV smoke run can rotate opponents.
export function schedule(defs,tiers=[4,5,6],rounds=Infinity,dense=false) {
  const jobs = [];
  for (const tier of tiers) {
    if (dense && tier<5) throw Error('Only V and VI can be isolated from the escorts');
    const list = [...defs.values()].filter(u=>u.tier===tier).map(u=>u.id).sort();
    if (list.length%2) list.push(null);
    for (const scene of Object.keys(dense ? packed : scenes)) {
      if (tier===5 && ['casts','wideCasts'].includes(scene)) continue;
      const n = tier===4 || dense ? Math.min(rounds,list.length-1) : list.length-1;
      for (let j=0;j<n;j++) {
        for (let i=0;i<list.length/2;i++) {
          const ids = [list[i],list.at(-i-1)];
          if (ids.every(Boolean)) jobs.push({tier,scene,ids});
        }
        list.splice(1,0,list.pop());
      }
    }
  }
  return jobs;
}

export function rank(defs,pairs) {
  const trials = pairs.flatMap(({ids,scene,scores,gap})=>scores.map((s,i)=>({id:ids[i],scene,...s,gap})));
  return Object.values(Object.groupBy(trials,t=>t.id)).map(rows=>{
    const {id} = rows[0];
    const {tier,role,name,hp,atk} = defs.get(id);
    const perScene = Object.fromEntries(Object.entries(Object.groupBy(rows,r=>r.scene)).map(([k,x])=>
      [k,round(mean(x.map(r=>r.margin)))]));
    return {id,tier,role,name,hp,atk,tests:rows.length*2,
      ...Object.fromEntries([...fields,'gap'].map(k=>[k,round(mean(rows.map(r=>r[k])))])),
      perScene };
  }).sort((a,b)=>b.tier-a.tier || b.margin-a.margin);
}

if (!isMainThread && workerData?.matchups) {
  const { c,defs } = workerData;
  parentPort.on('message',job=>parentPort.postMessage(pair(c,defs,job)));
}

if (isMainThread && import.meta.main) {
  const arg = (k,d) => process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=')[1] ?? d;
  const tiers = arg('tiers','4,5,6').split(',').map(Number);
  const {c:base,units} = library.get();
  const c = standardConfig(base,2,77,units);
  const defs = definitions(c,units,!process.argv.includes('--raw'));
  // Placement sensitivity only. The regular ranking always uses the same
  // reach-based placement on both sides of the before/after comparison.
  if (process.argv.includes('--archer-front')) {
    const id = 'enemy_1157_hymwr';
    defs.set(id,{...defs.get(id),testFront:true});
  }
  const file = arg('panels');
  if (file) for (const [id,p] of Object.entries(JSON.parse(readFileSync(file,'utf8')))) {
    if (!defs.has(id)) throw Error(id);
    defs.set(id,{...defs.get(id),...p});
  }
  const focus = arg('focus');
  const jobs = schedule(defs,tiers,+arg('rounds',Infinity),process.argv.includes('--dense'))
    .filter(job=>!focus || job.ids.includes(focus));
  if (!jobs.length) throw Error('No matchups');
  const pairs = await batch(import.meta.url,{matchups:true,c,defs,progress:process.argv.includes('--progress')},jobs);
  const rows = rank(defs,pairs);
  console.log(JSON.stringify({tests:pairs.length*2,rows,pairs}));
}
