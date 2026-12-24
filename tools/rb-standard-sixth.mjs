// [ASSUMED] VI-only placement and cooldown sensitivity, one variable per run.
import { isMainThread, parentPort } from 'node:worker_threads';
import { definitions } from './rb-standard-stages.mjs';
import { schedule, run } from './rb-standard-matchups.mjs';
import { batch } from './rb-batch.mjs';
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';

const {c:base, units} = library.get();
const c = standardConfig(base,2,77,units), defs = definitions(c,units);
const tide = 'rb_op_thorn2', sea = 'enemy_2039_syskad';
const variants = [[tide,[1.65,1.85,2.05]],[sea,[100,80,65]]];

function trial({id,value,ids,scene}) {
  const cards = new Map(defs);
  const d = structuredClone(cards.get(id));
  if (id===tide) d.casting.maxRadius = value;
  else d.bossData.skills.change.cooldown = value;
  cards.set(id,d);
  return [ids,ids.toReversed()].map(order=>{
    const index = order.indexOf(id), side = index ? 'RED':'BLUE';
    const stages = new Map();
    let first = 0, repeat = 0, blocked = 0;
    function watch(w) {
      for (const u of w.all) {
        if (u.side!==side || u.unitId!==id || u.hp<=0) continue;
        const prev = stages.get(u.id);
        if (u.stage===2 && prev!==2) {
          if (u.changeReady) repeat++;
          else first++;
        }
        if (u.stage===1 && u.charge>=d.bossData.skills.change.cost && w.tick<u.changeReady) blocked++;
        stages.set(u.id,u.stage);
      }
    }
    const score = run(c,cards,order,scene,11050,id===sea ? watch:undefined)[index];
    return {id,value,scene,...score,first,repeat,blocked};
  });
}
if (isMainThread) {
  const scheduleVI = [...schedule(defs,[6]),...schedule(defs,[6],Infinity,true)];
  const jobs = variants.flatMap(([id,values])=>values.flatMap(value=>
    scheduleVI.filter(j=>j.ids.includes(id)).map(j=>({...j,id,value}))));
  const rows = (await batch(import.meta.url,{},jobs)).flat();
  for (const [id,values] of variants) for (const value of values) {
    const line = rows.filter(x=>x.id===id && x.value===value);
    const by = Object.groupBy(line,x=>x.scene);
    const sum = (list,k)=>list.reduce((n,r)=>n+r[k],0);
    const avg = (list,k)=>+(sum(list,k)/list.length).toFixed(2);
    console.log(JSON.stringify({ id,value,tests:line.length,damage:avg(line,'damage'),
      first:sum(line,'first'),repeat:sum(line,'repeat'),blocked:sum(line,'blocked'),
      margin:Object.fromEntries(Object.entries(by).map(([s,v])=>[s,avg(v,'margin')])) }));
  }
} else parentPort.on('message',j=>parentPort.postMessage(trial(j)));
