// Boundary checks and scripted adversarial hand-offs. No combat worlds here.
import assert from 'node:assert/strict';
import { createBounty } from './probe-lane-bounty.mjs';
import { richAt } from '../shared/rb_threeLane.js';
function game(plan, rich=()=>null) {
  const b=createBounty(plan);
  let t=0;
  function step(n, south=0, north=0, summon=0, terminal=false) {
    for(let i=0;i<n;i++)b.tick(++t,[north,south],summon,rich(t),terminal);
  }
  return {step,view:b.inspect,pick:b.pick};
}
{
  const {step,view}=game('light.mine');
  step(399,1);
  step(1,2);
  assert.equal(view().log.length,0);
  step(399,2);
  step(600,4);
  step(50);
  step(1,2);
  step(1,1);
  assert.deepEqual(view().paid,[20,0]);
  step(3000,1);
  step(1,2);
  step(5,2);
  assert.deepEqual(view().paid,[20,100]);
  step(2000,2);
  step(1,1,0,0,true);
  assert.deepEqual(view().paid,[20,100]);
}
{
  const {step,view,pick}=game('full.both');
  step(800,1,1);
  step(1,2,2);
  assert.deepEqual(view().paid,[0,80]);
  assert.equal(pick('RED','south'),'south');
  for(const who of [1,2,2,1,1,1,2,2,2,2,2,1])step(1,0,0,who);
  assert.deepEqual(view().log.filter(e=>e.key==='mid').map(e=>e.gold),[50,75,100]);
}
{
  const {step,view}=game('light.guard');
  step(400,1,1);
  step(1,2,2);
  // Both flip: the new side's 0.1 income has already closed part of the gap.
  assert.deepEqual(view().paid,[0,39.9]);
  assert.equal(view().total[0],view().total[1]+view().paid[1]);
}
{
  const {step,view}=game('light.reserve');
  step(2600,1,1);
  step(1,2,2);
  assert.deepEqual(view().paid,[0,40]);
}
{
  const {step,view,pick}=game('light.mine');
  step(400,1,0);
  assert.equal(pick('RED','north'),'north');
  step(400,1,0);
  assert.equal(pick('RED','north'),'south');
  assert.equal(pick('BLUE','north'),'north');
  step(50,3,0);
  step(1,2,0);
  assert.deepEqual(view().paid,[0,40]);
}
// Start on a rich rotation. Over the same 480 seconds both teams hold one
// mine or alternate after each 40 s of production, with a 5 s gap per switch.
// Codes describe actual production after the 5 s qualification has elapsed.
function constant(plan) {
  const {step,view}=game(plan,t=>richAt(88,t+899));
  step(4800,2,1);
  const {total,paid}=view();
  return {total,paid,net:total.map((v,i)=>v+paid[i])};
}
function alternate(plan,seed=88,period=450) {
  const {step,view}=game(plan,t=>richAt(seed,t+899));
  for(let i=0,t=0;t<4800;i++){
    const gap=i?Math.min(50,4800-t):0;
    step(gap);
    t+=gap;
    const n=Math.min(period-50,4800-t);
    step(n,i%2?1:2,i%2?2:1);
    t+=n;
  }
  const {total,paid}=view();
  return {total,paid,net:total.map((v,i)=>v+paid[i])};
}
for(const plan of ['full.mine','light.off','light.mine','light.guard','light.reserve']) {
  const hold=constant(plan);
  const swap=alternate(plan);
  const periods=[450,650,850,1050,1250,1650,2050,2450];
  const max=Math.max(...periods.flatMap(p=>[77,88].map(s=>alternate(plan,s,p).net.reduce((a,b)=>a+b,0))));
  console.log(JSON.stringify({plan,hold,swap,max}));
  if(plan==='light.reserve')assert.ok(max<=hold.net[0]+hold.net[1]);
}
