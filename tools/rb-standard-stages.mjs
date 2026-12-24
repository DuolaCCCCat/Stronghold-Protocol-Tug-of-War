// Offline stress fixtures, Node 24. Use the live standard four-seat simulation.
// [ASSUMED] Adjacent or separated squads, one or two complete 30 s waves.
// The only change between paired fights is swapping the sides of both squads.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { library } from '../server/match_rb/library.js';
import { standardCard } from '../server/match_rb/standardBalance.js';
import { approvedEnemy } from '../shared/rb_roster.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { batch } from './rb-batch.mjs';

const full = id => id.startsWith('rb_') ? id : 'enemy_' + id;
// Each team's A seat has one card. Seat B fields the same supporting formation.
// A vs A: same-tier, same-depth anchor. B vs B: common front and rear,
// plus a flanker/healer in the later windows. Four team compositions.
export const stages = {
  early: { tick:1450, max:3, teams:[
    ['1015_litamr','1011_wizard'],
    ['1002_nsabr','1003_ncbow'],
    ['1033_handax','1005_yokai_2'],
    ['1006_shield','1018_aoemag'],
  ] },
  mid: { tick:5050, max:5, teams:[
    ['1006_shield','1057_gansho_2','1059_buster_2'],
    ['1006_shield_3','1018_aoemag_2','10089_hlsprt'],
    ['1061_zomshd','1022_dmage','1005_yokai_3'],
    ['1045_hammer_2','10122_uacann','1072_dlancer'],
  ] },
  late: { tick:11050, max:6, teams:[
    ['1006_shield_3','1022_dmage_2','1104_lfkght_2','rb_op_agoat2'],
    ['1103_wdkght_2','1225_dkmage_2','1059_buster_2','10089_hlsprt'],
    ['1209_sfden_2','1024_mortar_2','1104_lfkght_2','1005_yokai_3'],
    ['1045_hammer_2','1275_dwlock_2','1059_buster_2','rb_op_kalts2'],
  ] },
};
const anchors = [null,
  ['1002_nsabr','1003_ncbow'], ['1006_shield','1057_gansho_2'],
  ['1006_shield_3','1022_dmage_2'], ['1103_wdkght_2','1225_dkmage_2'],
  ['rb_op_demkni','rb_op_clemnt'], ['rb_op_hsgma2','rb_op_mantra'],
];
const buffs = { atkMult:1, hpMult:1, defMult:1, resFlatBonus:0 };
const sides = ['BLUE','RED'];
const sum = values => values.reduce((a,b) => a+b,0);
const avg = values => sum(values) / values.length;
const round = n => +n.toFixed(3);
const median = values => {
  const a = values.toSorted((x,y) => x-y);
  return (a[(a.length-1)>>1] + a[a.length>>1]) / 2;
};

// [ASSUMED] Full 14 + 14 mirrors test splash and exposure in a late scrum.
// The test card is in A's centre or on its wing. Keep other A/B cards below
// tier V so combat stats cannot conflate another copy of the tested high tier.
export function reinforce(seat, layout) {
  const spread = layout >= 2;
  const wing = seat.slot % 3;
  const roster = [
    ['1006_shield_3',5],['1103_wdkght_2',5],['1045_hammer_2',5],['1006_shield_3',5],
    ['1059_buster_2',4],['1104_lfkght_2',4],['10229_agactr_2',4],['1059_buster_2',4],
    ['1022_dmage_2',3],['10122_uacann_2',3],['1005_yokai_3',3],['1022_dmage_2',3],
    ['10089_hlsprt',2],['1017_defdrn',2],
  ];
  const rows = spread ? [0,2,5,7] : [2,3,4,5];
  const spawns = wing ? [] : [seat.spawns[0]];
  for (const [i,[key,col]] of roster.entries()) {
    const row = rows[(i+wing*2)%4];
    const lane = layout % 2 ? 7-row : row;
    if (spawns.some(s=>s.row===lane && s.col===col)) continue;
    spawns.push({unitId:full(key),slot:seat.slot,lane:'mid',task:'main',col,row:lane,standard:true});
  }
  if (spawns.length !== 14) throw Error('Invalid full formation');
  seat.spawns = spawns.map((s,i)=>({...s,cardId:seat.slot*100+i+1}));
}

export function fixture(defs, id, stage, layout = 0, side = 0, crowded = false) {
  const actor = defs.get(id), scene = stages[stage];
  if (!actor?.eligible || actor.tier > scene.max) throw Error('Unavailable ' + stage + '/' + id);
  const rear = actor.role !== '坦克' && actor.role !== '突击';
  const control = full(anchors[actor.tier][+rear]);
  const seats = [];
  for (const index of [0,1]) {
    const team = scene.teams[layout].map(full);
    const main = index === side ? id : control;
    for (const seat of [0,1]) {
      const slot = index*3 + seat;
      const cards = seat ? team : [main];
      const spawns = cards.map((unitId,i) => {
        if (!defs.get(unitId)?.eligible) throw Error('Unavailable anchor ' + unitId);
        const [col,lane] = seat ? [[5,4],[3,4],[4,4],[2,3]][i] : [rear ? 3 : 5,3];
        const row = layout > 1 ? (seat ? [4,5,3,4][i] : 2) : lane;
        return { unitId, slot, cardId:slot*10 + i+1, lane:'mid', task:'main',
          row:layout % 2 ? 7-row : row, col, standard:true };
      });
      seats.push({ side:sides[index], slot, ownerId:slot+1, lane:'mid', buffs, spawns });
    }
  }
  if (crowded) {
    if (stage !== 'late' || actor.tier < 5) throw Error('Full trials use V–VI in late waves');
    for (const seat of seats) reinforce(seat,layout);
  }
  return { control, seats };
}

export function duel(c, defs, id, stage, layout, side, waves = 1, crowded = false) {
  const { control, seats } = fixture(defs,id,stage,layout,side,crowded);
  const ids = [...new Set(seats.flatMap(s=>s.spawns.map(u=>u.unitId)))];
  const w = new RbWorld(c,{ units:ids.map(i=>defs.get(i)) });
  const spawnTick = stages[stage].tick;
  w.tick = spawnTick - 1;
  for (let i = 0; i < waves; i++)
    w.enqueue({ type:M.S2C_WAVE_SPAWN_PACKET, spawnTick:spawnTick + i*300, seats, version:c.lanes.version });
  const mine = sides[side], owner = side*3+1, sign = side ? -1 : 1;
  const margins = [];
  let centre = 0, exchanges = 0, life = 0;
  for (let i = 1; i <= waves*300; i++) {
    w.stepTick();
    if (w.lanes.winner) throw Error('Unexpected early match end');
    if (i % 10) continue;
    let margin = 0;
    for (const u of w.all) {
      if (u.kind || u.dead || u.waiting || u.hp <= 0 || u.minion || u.cardId == null) continue;
      if (u.ownerId === owner && u.unitId === id) life++;
      margin += (u.side === mine ? 1 : -1) * u.hp / u.maxHp;
    }
    if (i >= waves*300 - 100 && i % 50 === 0) margins.push(margin);
    const [blue,red] = w.lanes.counts.mid;
    if (Boolean(blue) !== Boolean(red)) centre += sign * Math.sign(blue-red);
    if (blue && red) exchanges++;
  }
  const card = w.stats.owners.get(owner)?.units.get(id);
  if (!card || !Number.isFinite(card.damage + card.taken + card.healing + sum(margins)))
    throw Error('Invalid trial ' + stage + '/' + id);
  const {damage,taken,healing} = card;
  return {control, damage, taken, healing, life, centre, exchanges, margin:avg(margins), final:margins.at(-1)};
}

export function paired(c, defs, {id,stage,layout,waves=1,crowded=false}) {
  const pair = [0,1].map(side=>duel(c,defs,id,stage,layout,side,waves,crowded));
  return { id, stage, layout, waves, control:pair[0].control, ...Object.fromEntries(
    ['damage','taken','healing','life','centre','exchanges','margin','final'].map(key =>
      [key,round(avg(pair.map(row=>row[key])))])),
    gap:round(Math.abs(pair[0].margin-pair[1].margin)),
    edges:pair.map(row=>round(row.final)),
  };
}

export function review(units, pairs) {
  if (new Set(pairs.map(p=>p.waves)).size > 1) throw Error('Separate wave lengths before ranking');
  const defs = new Map(units.map(d=>[d.id,d]));
  const rows = Object.values(Object.groupBy(pairs,r=>r.id+'/'+r.stage)).map(matches=>{
    const {id,stage,control} = matches[0];
    const {name,tier,role} = defs.get(id);
    const edges = matches.flatMap(m=>m.edges);
    return { id,name,tier,role,stage,control,
      ...Object.fromEntries(['margin','damage','taken','healing','life','centre','exchanges'].map(key=>
        [key,round(avg(matches.map(r=>r[key])))])),
      ahead:edges.filter(x=>x>0).length,behind:edges.filter(x=>x<0).length,
      maxGap:Math.max(...matches.map(r=>r.gap)), trials:edges.length };
  });
  const groups = Object.groupBy(rows,r=>[r.stage,r.tier,r.role].join('/'));
  for (const group of Object.values(groups)) {
    const mid = median(group.map(r=>r.margin));
    for (const r of group) {
      r.peers = group.length;
      r.delta = round(r.margin-mid);
      r.rank = 1 + group.filter(x=>x.margin > r.margin).length;
    }
  }
  return rows;
}

// Same admission gate as sim_rb/merge.js (before per-match family sampling).
export function definitions(c, units, tuned = true) {
  return new Map(units.filter(u=>u.eligible && !c.matchPool.tierCaps[u.tier].excludedIds?.includes(u.id) &&
    (u.charId ? u.tier < 4 || (u.reviewed && u.casting) : approvedEnemy(u)))
    .map(u=>[u.id,tuned && c.lanes?.standard ? standardCard(u) : u]));
}
// Only replace the tested card's panel, never its teammates or the opponent.
// The CLI rejects comparison rosters containing any reference or support card.
export function previousPanels(defs, panels) {
  const result = new Map(defs);
  for (const [id, p] of Object.entries(panels)) {
    if (!defs.has(id) || !p || !Number.isSafeInteger(p.atk) || p.atk < 0 ||
        !Number.isSafeInteger(p.hp) || p.hp < 1) throw Error('Invalid HP or attack for ' + id);
    result.set(id, { ...defs.get(id), hp:p.hp, atk:p.atk });
  }
  return result;
}

if (!isMainThread && workerData?.stages) {
  const defs = definitions(workerData.c,workerData.units);
  const previous = workerData.panels && previousPanels(defs,workerData.panels);
  parentPort.on('message', job=>parentPort.postMessage(paired(workerData.c,job.before ? previous : defs,job)));
}

if (isMainThread && import.meta.main) {
  const args = process.argv.slice(2);
  const option = (key,fallback) => args.find(a=>a.startsWith('--'+key+'='))?.slice(key.length+3) ?? fallback;
  const { c:base, units } = library.get();
  const c = standardConfig(base,2,77,units);
  const defs = definitions(c,units);
  const path = option('compare','');
  const panels = path ? JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')) : null;
  const crowded = args.includes('--full');
  const ids = option('ids','') ? option('ids').split(',') : panels ? Object.keys(panels) :
    [...defs.keys()].filter(id=>!crowded || defs.get(id).tier>=5);
  const stagesUsed = option('stages',crowded?'late':'early,mid,late').split(',');
  const layouts = option('layouts','0,1').split(',').map(Number);
  const waves = Number(option('waves','1'));
  if (ids.some(id=>!defs.has(id)) || stagesUsed.some(k=>!Object.hasOwn(stages,k)) ||
      ![1,2].includes(waves) || layouts.some(n=>![0,1,2,3].includes(n)) ||
      [ids,stagesUsed,layouts].some(a=>new Set(a).size!==a.length))
    throw Error('Use unique eligible IDs, stages early,mid,late, layouts 0,1,2,3 and waves 1 or 2');
  const jobs = ids.flatMap(id=>stagesUsed.filter(stage=>defs.get(id).tier<=stages[stage].max)
    .flatMap(stage=>layouts.map(layout=>({id,stage,layout,waves,crowded}))));
  if (!jobs.length) throw Error('No available trials');
  process.env.RB_WORKERS = String(Math.min(4,Math.max(1,Number(process.env.RB_WORKERS)||4)));
  if (panels) {
    previousPanels(defs,panels);
    for (const job of jobs) {
      const {control,seats} = fixture(defs, job.id, job.stage, job.layout, 0, crowded);
      if (!Object.hasOwn(panels,job.id) || Object.hasOwn(panels,control) ||
          seats.some(s=>s.slot%3 === 1 && s.spawns.some(u=>Object.hasOwn(panels,u.unitId))))
        throw Error('Comparison must change only the tested card ' + job.id);
    }
  }
  const work = panels ? jobs.concat(jobs.map(j=>({...j,before:true}))) : jobs;
  const pairs = await batch(import.meta.url,{stages:true, c, units, panels, progress:args.includes('--progress')},work);
  const before = panels ? pairs.splice(jobs.length) : undefined;
  const rows = review(units,pairs);
  console.log(JSON.stringify({ units:ids.length, pairCount:work.length, matches:work.length*2, waves, layouts, crowded,
    rows, pairs, before }));
}
