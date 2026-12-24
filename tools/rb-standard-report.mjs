// Join disjoint tier shards from rb-standard-matchups / rb-standard-push.
// The script prints CSV on stdout. Use a separate folder per balance revision.
import { readFileSync } from 'node:fs';
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { definitions } from './rb-standard-stages.mjs';
import { scenes } from './rb-standard-matchups.mjs';

const {c:base,units} = library.get();
const c = standardConfig(base,2,77,units);
const defs = definitions(c,units);
function collect(group) {
  const input = process.argv.find(x=>x.startsWith('--'+group+'='))?.split('=')[1];
  if (!input) throw Error('Missing --'+group+'=file.json[,file2.json]');
  const rows = input.split(',').flatMap(file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')).rows);
  const byId = new Map();
  for (const r of rows) {
    const k = r.id+'/'+(r.mode || '');
    if (byId.has(k)) throw Error('Overlapping tier shards: '+k);
    byId.set(k,r);
  }
  return (id,mode='')=>{
    const row = byId.get(id+'/'+mode);
    if (!row) throw Error('Incomplete results '+group+' '+id+' '+mode);
    return row;
  };
}
const before = collect('before'), after = collect('after');
const oldDense = collect('denseBefore'), dense = collect('dense');
const oldPush = collect('pushBefore'), push = collect('push');
const line = collect('line');
const format = x => x==null ? '' : typeof x==='number' ? String(x) : '"'+x.replaceAll('"','""')+'"';
const csv = xs=>console.log(xs.map(format).join(','));
const panel = d=>[d.hp,d.atk,d.def,d.res,d.range,d.speed,d.bat].join('/');
const meta = ['阶位','名称','职责','编号','原生命/攻','现生命/攻/防/抗/射程/移速/间隔'];
const sample = ['小队场数','原小队净差','小队净差','近战冲锋','远程分散','重甲','空地混编','持续作战','小规模','单边占圈秒差','小队平均输出','小队平均承伤','小队平均治疗','无伤害和治疗比例','换边净差绝对偏差'];
const mass = ['满编场数','原满编净差','满编净差','居中','两翼','干员居中','干员两翼'];
const siege = ['原无支援建筑伤害','无支援建筑伤害','首伤塔秒数（仅命中）','命中比例','破塔比例','核心损伤','压过中圈秒数','原护送建筑伤害','护送建筑伤害','其中爱国者','号令建筑伤害','霜冻建筑伤害','D12建筑伤害','屏障建筑伤害','投枪建筑伤害'];
const extra = ['紫箭建筑伤害','涡流建筑伤害'];
const active = ['rally','freeze','bomb','denial','spear','arrow','maelstrom'];
const titles = [...meta,...sample,...mass,'固定前排净差','加治疗净差','远程火力净差',
  ...siege,...extra,...[...siege.slice(-5),...extra].map(k=>'原'+k)];
process.stdout.write('\uFEFF');
csv(titles);
const cards = [...defs.values()].filter(d=>d.tier>=4);
const counts = Object.groupBy(cards,d=>d.tier);
for (const d of cards.sort((a,b)=>b.tier-a.tier || after(b.id).margin-after(a.id).margin)) {
  const {id,tier} = d, r = after(id), b = before(id), p = push(id,'plain'), e = push(id,'escort');
  const n = (counts[tier].length-1)*2;
  const f = tier>=5 ? dense(id) : null;
  function effects(get) {
    return active.map(k=>{
      if (tier<6 && k!=='rally' && k!=='freeze') return null;
      const v = get(id,k);
      if (v.tests!==8 || !Number.isFinite(v.damage)) throw Error('Incomplete push results for '+id+'/'+k);
      return v.damage;
    });
  }
  if (r.tests !== n*Object.keys(scenes).length || r.tests!==b.tests || p.tests!==8 ||
      f && (f.tests!==n*(tier===6 ? 4:2) || oldDense(id).tests!==f.tests) ||
      r.atk!==d.atk || r.hp!==d.hp || b.tier!==tier || !Number.isFinite(b.atk) || !Number.isFinite(b.hp))
    throw Error('Incomplete or stale results for '+id);
  const row = [
    tier,d.name,d.role,id,[b.hp,b.atk].join('/'),panel(d),
    r.tests,b.margin,r.margin,...Object.keys(scenes).map(k=>r.perScene[k]),
    r.centre,r.damage,r.taken,r.healing,r.silent,r.gap,
    f?.tests,f && oldDense(id).margin,f?.margin,f?.perScene.centre,f?.perScene.wing,f?.perScene.casts,f?.perScene.wideCasts,
    ...['line_margin','medic_margin','volley_margin'].map(k=>tier<6 ? line(id)[k] : null),
    oldPush(id,'plain').damage,p.damage,p.first,p.touch,p.broken,p.base,p.pressure,oldPush(id,'escort').damage,e.damage,e.patriot,
    ...effects(push),...effects(oldPush),
  ];
  if (row.length!==titles.length) throw Error('Column mismatch');
  csv(row);
}
