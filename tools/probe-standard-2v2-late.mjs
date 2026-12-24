// Called by node tools/probe-standard-2v2-economy.mjs 1000 --late
// [ASSUMED] Compare post-first-VI salaries. Only the income differs within a policy.
import assert from 'node:assert/strict';
import { createRng } from '../server/sim/rng.js';

export function review({samples, poolFor, budget, trial}) {
  const pools = Array.from({length:samples}, (_,i) => poolFor(6,i+1));
  // Last payroll before the 16:25 wave, then 17 waves through 24:55.
  const first = 980, end = 1490, windows = (end-first)/30;
  const seats = samples*4, plans = [];
  const pct = (n, total) => +(100*n/total).toFixed(2);
  const distribution = (values) => {
    const a = values.sort((a,b) => a-b);
    return [.1,.5,.9].map(q => a[Math.ceil(q*a.length)-1]);
  };
  for (const cadence of [0,60]) {
    let common;
    for (const [after16,after20] of [[120,120],[120,80],[100,80],[80,60]]) {
      const income = Array.from({length:end/10+1}, (_,j) => {
        const loss = Math.max(0,Math.min(j,120)-first/10)*(120-after16) +
          Math.max(0,j-120)*(120-after20);
        return Math.floor((budget(j*10,false,0)-loss)/200);
      });
      const demand = [0,0,0,0]; // Confirmations between successive wave locks, 3 means 3+.
      const start = [], total = [], draws = [], peak = [], backlog = [], five = [], automated = [];
      let hadPause = 0, belowVI = 0, affected = 0, peakAtTick = 0;
      for (let i=0; i<samples; i++) for (let slot=0; slot<4; slot++) {
        const phase = createRng(923012+4*i+slot).int(6)*10;
        let prev, base, baseDraws, baseSize, max = 0, paused = false, lastTick;
        trial(pools[i],12345+(i+1)*4+slot,{keep:true,gate:960,cadence,checks:2,phase,until:end},
          income,(sec,hand,vi,_,manual,count) => {
            if (sec===first) {
              base = prev = lastTick = manual;
              baseDraws = count;
              baseSize = hand.length;
              start.push([manual,count,vi,baseSize]);
            }
            if (sec<=first) return;
            if (count<income[sec/10]) paused = true;
            peakAtTick = Math.max(peakAtTick,manual-lastTick);
            lastTick = manual;
            if ((sec-first)%30) return;
            const n = manual-prev;
            demand[Math.min(n,3)]++;
            max = Math.max(max,n);
            prev = manual;
            if (sec===end) {
              total.push(manual-base);
              draws.push(count-baseDraws);
              // Every pair removes one card. No selling, gifts or purchases above tier I.
              automated.push(baseSize+count-baseDraws-hand.length-(manual-base));
              peak.push(max);
              backlog.push(income[end/10]-count);
              five.push(hand.filter(u=>u.tier===5).length);
              if (paused) hadPause++;
              if (!vi) belowVI++;
              if (max>=2) affected++;
            }
          });
      }
      if (common) assert.deepEqual(start,common);
      else common = start;
      assert.equal(demand.reduce((a,b)=>a+b,0),seats*windows);
      plans.push({cadence,after16,after20,scheduledDraws:income.at(-1)-income[first/10],
        actualDraws:distribution(draws), autoMerges:distribution(automated),
        confirmations:distribution(total), wavePeak:distribution(peak),
        peakAtTick, confirmationsByWavePct:demand.map(n=>pct(n,seats*windows)),
        anyMultiPct:pct(affected,seats), anyPurchasePausePct:pct(hadPause,seats),
        endUnbought:distribution(backlog), endV:distribution(five), endNoVIPct:pct(belowVI,seats)});
    }
  }
  console.log(JSON.stringify({samples,seats,windows,percentiles:[10,50,90],plans},null,2));
}
