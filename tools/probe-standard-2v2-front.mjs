// Offline companion to probe-standard-2v2-economy.mjs. Use node tools/probe-standard-2v2-economy.mjs 1000 --front
// [ASSUMED] Three VI offer policies, two gate times, and hypothetical spawn counts. No game state or combat.
import assert from 'node:assert/strict';
import { createRng } from '../server/sim/rng.js';
import { rollDoubleMergeOptions } from '../server/sim_rb/merge.js';
import { roles } from '../shared/rb_roles.js';
import { tactics } from '../shared/rb_tactical.js';
import { approvedEnemy } from '../shared/rb_roster.js';

const active = new Set(Object.keys(tactics).map((k) => 'rb_op_' + k));
const pct = (x) => +(x * 100).toFixed(2);
function quantiles(a) {
  const list = [...a].sort((x,y) => x - y);
  return [.1,.5,.9].map(q => list[Math.ceil(q * list.length) - 1]);
}

// Enumerate the three possible V positions. As in rollDoubleMergeOptions, prefer
// unrepresented roles across all three slots, then draw a role before its member.
function missRate(pool, source) {
  function visit(order, chosen) {
    if (!order.length) return 1;
    const available = pool[order[0]].filter(u => !chosen.includes(u) && u !== source);
    const diverse = available.filter(u => !chosen.some(v => v.role === u.role));
    const eligible = diverse.length ? diverse : available;
    const groups = roles.map(role => eligible.filter(u => u.role === role)).filter(group => group.length);
    assert.ok(groups.length);
    let prob = 0;
    for (const group of groups) for (const card of group) {
      if (!active.has(card.id))
        prob += visit(order.slice(1), [...chosen,card]) / groups.length / group.length;
    }
    return prob;
  }
  return [[5,6,6],[6,5,6],[6,6,5]].reduce((p,order) => p + visit(order, []) / 3, 0);
}

function offers(pools, c) {
  const rates = c.rules.mergeComposition.flexSlotUpgradeRates;
  assert.equal(rates[5], 1);
  const rng = createRng(4971);
  let empirical = 0;
  const trials = 100;
  const rows = pools.map(pool => {
    const k = pool[6].filter(u => active.has(u.id)).length;
    const miss = pool[5].map(source => missRate(pool, source));
    const q = miss.reduce((s,x) => s+x,0)/miss.length;
    for (let j = 0; j < trials; j++) {
      const { options } = rollDoubleMergeOptions({sourceTier:5,sourceUnitId:rng.pick(pool[5]).id,
        postConsumeOwnedMap:new Map(), ownedByTier:{}, matchPool:pool, upgradeRates:rates, rng});
      assert.equal(options.filter(u => u.tier === 6).length,2);
      if (!options.some(u => active.has(u.unitId))) empirical++;
    }
    return {k, q, uniform: (4-k)*(3-k)/12};
  });
  const result = {};
  for (const min of [0,1,2]) {
    const selected = rows.filter(r => r.k >= min);
    const avg = fn => selected.reduce((p,r) => p + fn(r),0)/selected.length;
    const policies = {};
    for (const method of ['uniform','q']) {
      policies[method] = {seatMissing:pct(avg(r => r[method])),
        neither:pct(avg(r => r[method]**4)),
        onlyOneTeam:pct(avg(r => 2*r[method]**2*(1-r[method]**2))),
        both:pct(avg(r => (1-r[method]**2)**2))};
    }
    result[min] = {pools:selected.length, ...policies};
  }
  const empiricalMiss = pct(empirical/(trials*pools.length));
  return {result, samples:trials*pools.length, empiricalMiss};
}

function formation(units) {
  const ranged = units.filter(u => u.eligible && (u.charId ? u.tier < 4 || (u.reviewed && u.casting) : approvedEnemy(u))
    && !['enemy_1506_patrt','enemy_1092_mdgint','rb_op_haruka'].includes(u.id)
    && !u.melee && !u.supportOnly && !u.healOnly && u.atk>0);
  const angles = [1.5,2,3.5,5,6.5].map(dx => {
    const dy = Array.from({length:8}, (_,i) => Math.abs(i-3)*1.5).filter(y => y*y+dx*dx <= 49);
    return {dx,circle:dy.length,fan120:dy.filter(y=>y<=dx*Math.sqrt(3)).length,
      fan90:dy.filter(y=>y<=dx).length,strip:dy.filter(y=>y<=2.25).length};
  });
  const covering = (dx,dy) => ranged.filter(u=>u.range*u.range >= dx*dx+dy*dy).length;
  return {ranged:ranged.length, rangeQuantiles:quantiles(ranged.map(u=>u.range)),
    reachesTwoRowsAtTwo:covering(2,3), reachesThreeRowsAt3_5:covering(3.5,4.5),
    atLeast6:ranged.filter(u=>u.range>=6).length, atLeast5:ranged.filter(u=>u.range>=5).length,
    atLeast7:ranged.filter(u=>u.range>=7).length, angles};
}

export function review({samples, poolFor, budget, trial, units, c}) {
  const pools = Array.from({length:samples}, (_,i) => poolFor(6, i+1));
  const income = Array.from({length:121}, (_,i) => Math.floor(budget(i*10, false, 0)/200));
  const data = {samples, geometry:formation(units), offers:offers(pools,c), gates:[], waves:[]};
  for (const behavior of ['immediate','minute20','staggered']) for (const gate of [900,930,960]) {
    const cadence = behavior === 'immediate' ? 0 : 60;
    const compareWaves = gate === 960 && behavior !== 'staggered';
    const snapshots = [620,920,980,1190].map(sec=>({sec,byTeam:[]}));
    const opts = {keep:true, gate, cadence, checks:2};
    let first = 0, gap = 0, four = 0, next = 0;
    let scheduled = 0, scheduledGap = 0;
    for (let i=0;i<samples;i++) {
      const seats = [0,1,2,3].map(slot => {
        const counts = [];
        const phase = behavior === 'staggered' ? createRng(923012+4*i+slot).int(6)*10 : 20;
        let second = false, reserved = false;
        const row = trial(pools[i], 12345+(i+1)*4+slot,{...opts,phase},income,(sec,hand,vi,unused) => {
          // [ASSUMED] A spare confirmation can reserve two Vs before the gate. No sales or
          // cancellation in this model, and V cards have no other use before unlocking.
          if (sec < gate && unused > 0 && hand.filter(u=>u.tier===5).length >= 2) reserved = true;
          if (sec===gate+50) second=vi>0;
          if (!compareWaves || !snapshots.some(s=>s.sec===sec)) return;
          // [ASSUMED] Fill the 14 field slots with locked cards then the highest tiers.
          const cards = [...hand].sort((a,b) => Number(b.fixed)-Number(a.fixed) || b.tier-a.tier).slice(0,14);
          const low = cards.filter(u=>u.tier<=2).length;
          assert.ok(low>=1);
          counts.push([cards.length+1, low, cards.length+Math.min(low,2), cards.length+low]);
        });
        return {first:Number(row.firstWave),second:Number(second),scheduled:Number(reserved||row.firstWave),counts};
      });
      first += seats.reduce((s,r)=>s+r.first,0);
      next += seats.reduce((s,r)=>s+r.second,0);
      scheduled += seats.reduce((s,r)=>s+r.scheduled,0);
      if (Math.abs(seats[0].scheduled+seats[1].scheduled-seats[2].scheduled-seats[3].scheduled)===2) scheduledGap++;
      if (seats.every(r=>r.first)) four++;
      if (Math.abs(seats[0].first+seats[1].first-seats[2].first-seats[3].first)===2) gap++;
      if (compareWaves) snapshots.forEach((shot,j)=>{
        for (const offset of [0,2]) shot.byTeam.push(seats[offset].counts[j].map((v,k)=>v+seats[offset+1].counts[j][k]));
      });
    }
    data.gates.push({gate,behavior,seatVI:pct(first/(4*samples)),nextVI:pct(next/(4*samples)),twoVsZero:pct(gap/samples),allFour:pct(four/samples),
      scheduledVI:pct(scheduled/(4*samples)),scheduledGap:pct(scheduledGap/samples)});
    if (compareWaves) for (const {sec,byTeam} of snapshots) {
      const columns = [0,1,2,3].map(k=>quantiles(byTeam.map(team=>team[k])));
      data.waves.push({sec,cadence,normal:columns[0],low:columns[1],twoMarks:columns[2],allLowDouble:columns[3]});
    }
  }
  console.log(JSON.stringify(data,null,2));
}
