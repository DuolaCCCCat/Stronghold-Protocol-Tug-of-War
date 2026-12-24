// [ASSUMED] Team contribution behind a common screen. Same opponents for all
// candidates, both colours. This does not feed the full round-robin score.
import { isMainThread, parentPort } from 'node:worker_threads';
import { library } from '../server/match_rb/library.js';
import { definitions } from './rb-standard-stages.mjs';
import { batch } from './rb-batch.mjs';
import { standardConfig } from '../shared/rb_threeLane.js';
import { scenes, run } from './rb-standard-matchups.mjs';

const { c:base,units } = library.get();
const c = standardConfig(base,2,77,units);
const defs = definitions(c,units);
const screen = '1006_shield_3:52 1045_hammer_2:54 1006_shield_3:55 1022_dmage_2:32 10122_uacann:24 1104_lfkght_2:44';
scenes.line = [2,3,screen];
scenes.medic = [2,3,screen+' 10089_hlsprt:23'];
scenes.volley = [2,3,'1006_shield_3:52 1045_hammer_2:55 1022_dmage_2:32 10122_uacann:24 1104_lfkght_2:44 1057_gansho_2:36 1018_aoemag_2:31'];
const references = {
  4:['enemy_1184_cadkgt_3','enemy_2075_skgly2','enemy_1509_mousek','enemy_1172_dugago_2'],
  5:['rb_op_phenxi','enemy_2008_flking','enemy_2124_dyjsfg','enemy_2037_sygirl'],
};
const mean = arr => +(arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(2);

if (isMainThread) {
  const subjects = [...defs.values()].filter(d=>references[d.tier]);
  const jobs = subjects.flatMap(({id,tier})=>references[tier].flatMap(other=>
    ['line','medic','volley'].map(scene=>({id,tier,other,scene}))));
  const results = await batch(import.meta.url,{},jobs);
  const rows = subjects.map(({id,tier,name})=>{
    const group = results.filter(r=>r.id===id);
    const stats = {};
    for (const scene of ['line','medic','volley']) {
      const subset = group.filter(r=>r.scene===scene);
      for (const k of ['margin','centre','damage','healing','taken']) {
        stats[scene+'_'+k] = mean(subset.flatMap(r=>r.both.map(s=>s[k])));
      }
    }
    return {id,tier,name,...stats};
  });
  console.log(JSON.stringify({tests:2*jobs.length,rows}));
} else {
  parentPort.on('message',({id,other,tier,scene})=>{
    const tick = tier===4 ? 5050:7750;
    const both = [run(c,defs,[id,other],scene,tick)[0],run(c,defs,[other,id],scene,tick)[1]];
    parentPort.postMessage({id,scene,both});
  });
}
