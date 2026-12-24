// Offline, in memory, for probe-lane-recovery only. All amounts here are per
// player. Internal accounting in twentieths, one frame is 0.1 s.
// [ASSUMED] Test pricing, mine turnover and a separate broken-summon-streak prize.
import assert from 'node:assert/strict';
import { MINES, richAt } from '../shared/rb_threeLane.js';

export function createBounty(plan) {
  const [price, mode] = plan.split('.');
  assert.ok(['full','light'].includes(price) && ['off','mine','both','guard','center','reserve'].includes(mode));
  const reduction = Number(price==='light');
  const flank = !['off','center'].includes(mode);
  const center = ['both','guard','center'].includes(mode);
  const mines = MINES.map(()=>({owner:0,frames:0}));
  const total=[0,0], paid=[0,0], log=[], samples=[];
  let last=0, chain=0, processed=0;
  const priceOf = m => Math.min(100, Math.floor(m.frames/400)*20);
  const limit = gap => mode==='reserve' ? Math.max(0,Math.floor((gap-4000)/400))*400 : Math.max(0,gap);
  function tick(t, codes, summon, rich, terminal=false) {
    assert.equal(++processed,t);
    const claims=[];
    for(let j=0;j<2;j++) {
      const who=codes[j];
      if(who!==1 && who!==2)continue; // unoccupied/contested: no accrual or reset
      const m=mines[j];
      total[who-1]+=(MINES[j]===rich?3:2)-reduction;
      if(m.owner!==who) {
        if(m.owner && flank && priceOf(m))claims.push({who,key:MINES[j],value:priceOf(m),held:m.frames});
        m.owner=who;
        m.frames=0;
      }
      m.frames++;
    }
    if(summon) {
      if(summon!==last) {
        if(center && chain>=2)claims.push({who:summon,key:'mid',value:Math.min(100,50+25*(chain-2)),held:chain});
        chain=0;
        last=summon;
      }
      chain++;
    }
    // Frozen pre-payment differential, shared across simultaneous claims. No
    // payout to either team on ties in guard mode, no payout on terminal tick.
    const diff=total[0]+paid[0]-total[1]-paid[1];
    // Reserve variant: keep a one-draw lead and settle whole 20-gold steps.
    const budget=[limit(-diff),limit(diff)];
    for(const v of claims) {
      const i=v.who-1, before=(i?diff:-diff)/20;
      const amount=terminal?0:(mode==='guard'||mode==='reserve')?Math.min(v.value*20,budget[i]):v.value*20;
      budget[i]-=amount;
      paid[i]+=amount;
      log.push({...v,t,before,gold:amount/20});
    }
    if(t%3600===0||terminal)samples.push({t,total:total.map(v=>v/20),paid:paid.map(v=>v/20)});
  }
  const inspect=()=>({plan,paid:paid.map(v=>v/20),total:total.map(v=>v/20),log,samples,processed});
  function install(h) {
    // Select one price table before the first tick. Production already uses
    // light income, so adjusting each deposit here would apply it twice.
    assert.equal(h.tick,0);
    assert.equal(h.ledger.through,0);
    h.c.lanes.economyVersion=price==='light'?2:1;
    h.c.economy.baseIncome=price==='light'?4.5:4;
    const credit=h.credit.bind(h);
    const ledger=h.ledger.credit.bind(h.ledger);
    h.ledger.credit=(room,m)=>{
      const from=paid.slice();
      for(let i=0;i<m.frames.length;i+=3) {
        const t=h.ledger.through+i/3+1;
        tick(t,[+m.frames[i],+m.frames[i+1]],+m.frames[i+2],richAt(h.seed,t),!!m.winner&&i+3===m.frames.length);
      }
      for(const p of h.players)if(p) {
        const i=Number(p.side==='RED');
        credit(p,paid[i]-from[i]);
      }
      ledger(room,m);
      assert.equal(processed,h.ledger.through);
    };
  }
  // [ASSUMED] One wave of rich premium = 20. Compare only public confirmed values.
  function pick(side,rich) {
    const id=side==='BLUE'?1:2;
    const gap=total[2-id]+paid[2-id]-total[id-1]-paid[id-1];
    const cap=(mode==='guard'||mode==='reserve')?limit(gap)/20:100;
    const score=mines.map((m,j)=>(MINES[j]===rich?20:0)+(flank&&m.owner&&m.owner!==id?Math.min(cap,priceOf(m)):0));
    return score[0]===score[1]?rich:MINES[Number(score[1]>score[0])];
  }
  return {tick,install,inspect,pick,reduction};
}
