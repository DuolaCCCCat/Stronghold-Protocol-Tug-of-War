// Offline 2v2 design lab only. Run with Node 24. No game sources are written.
// [ASSUMED] Isolate ordinary formation density and the source of Patriot mitigation.
// This is the narrow front test harness, not a replay of the proposed eight-row map.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const edits = new Set();
// --order --standard measures the playable rules without instrumenting the engine.
const standard = process.argv.includes('--order') && process.argv.includes('--standard');
const hooks = registerHooks({
  load(url, ctx, next) {
    const mod = next(url, ctx);
    if (standard) return mod;
    if (!/\/server\/sim_rb\/(combatSystem|traits|laneObjectives)\.js$/.test(url)) return mod;
    let source = mod.source.toString();
    const insert = (marker, patch) => {
      assert.equal(source.split(marker).length,2,'Engine changed: '+marker);
      source = source.replace(marker,patch+'\n'+marker);
      edits.add(marker);
    };
    if (url.endsWith('/laneObjectives.js')) {
      // In the active-objective variants use 300 ticks to capture and 150 to erase.
      const swap = (old, replacement) => {
        assert.equal(source.split(old).length,2,'Engine changed: '+old);
        source = source.replace(old,replacement);
        edits.add(old);
      };
      swap('<= STORM_RADIUS ** 2) mid.push(u)', '<= (w.c.lab.capture ? 3 : STORM_RADIUS) ** 2) mid.push(u)');
      swap('front ? FRONT.capture : STORM_RATE', 'w.c.lab.capture ? 1 : front ? FRONT.capture : STORM_RATE');
      swap('front ? FRONT.reverse : STORM_REVERSE', 'w.c.lab.capture ? 2 : front ? FRONT.reverse : STORM_REVERSE');
      swap('Math.abs(s.points) < STORM_LIMIT', 'Math.abs(s.points) < (w.c.lab.capture ? 300 : STORM_LIMIT)');
    } else if (url.endsWith('/combatSystem.js')) {
      // Keep the original four-tile template available; all other trials are centre-to-centre.
      insert('  if (u.family === \'10034\' && !v.kind) return u.radius', `
        if (u.kind==='statue' && u.labCentre) return reach;
        if (!u.kind && v.kind==='statue' && v.labCentre)
          return Math.min(v.range, attackRangeLimit(u), reach + v.radius);`);
      insert('    if (u.kind && !u.guard) {', `
        if (u.kind==='statue') {
          u.labShots = (u.labShots||0)+1;
          if (u.labPeriod && u.labShots % u.labPeriod===0) {
            const others = all.filter(v => !v.kind && !v.golem && v!==first && v.side!==u.side &&
              v.hp>0 && !v.dead && v.visible && !v.hidden && !v.waiting && !untargetable(v) &&
              dist2(u,v)<=u.range**2 && dist2(first,v)<=u.labRadius**2)
              .sort((a,b)=>dist2(first,a)-dist2(first,b)||a.id-b.id);
            for (const v of others.slice(0,2)) {
              attack(world,u,v,0.5,false);
              u.labExtra = (u.labExtra||0)+1;
            }
          }
        }`);
    } else {
      insert('  amount = absorb(v, Math.max(1, Math.round(shieldDamage(v, amount))), type);',`
        if (v.golem && (type==='PHYSICAL'||type==='ARTS')) {
          const tower = (u.structureKind || u.kind)==='statue';
          if (c.lab.all || (tower && c.lab.tower)) amount *= 0.8;
          if (tower && c.lab.escort && v.labGuard) amount *= 0.85;
        }`);
    }
    return {...mod,source};
  },
});
const { library } = await import('../server/match_rb/library.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { settleLanes, siegeStats } = await import('../server/sim_rb/laneObjectives.js');
const { frontlineConfig, standardConfig } = await import('../shared/rb_threeLane.js');
hooks.deregister();
assert.equal(edits.size,standard ? 0 : 7);
const { c:base,units } = library.get();
const template = frontlineConfig(base,2,77,units);
const ids = ['enemy_1002_nsabr','enemy_1006_shield','enemy_1003_ncbow','enemy_1011_wizard','enemy_10088_hlsnip_2'];
const defs = ids.map(id=>units.find(u=>u.id===id));
assert.ok(defs.every(Boolean));
const profiles = {
  template4:{original:true}, centre6:{}, sweep:{period:3}, rapidSweep:{period:2},
  heavy:{atk:925}, towerDR:{period:3,tower:true}, allDR:{period:3,all:true},
  escortDR:{period:3,escort:true},
};
const cases = {
  loose:{attackers:[0,0,0,0],spacing:1.8},
  tight:{attackers:[0,0,0,0],spacing:0.85},
  mixed:{attackers:[1,1,0,0,2,2,3,3],spacing:0.85},
  mass:{attackers:Array(12).fill(0),spacing:0.85},
  solo:{siege:true},
  defended:{siege:true, defenders:[1,1,2,2,3,3]},
  escorted:{siege:true, attackers:[1,1,2,2,3,3], defenders:[1,1,2,2,3,3]},
  sniper:{attackers:[4]},
  repeatMass:{attackers:Array(12).fill(0),spacing:0.85,repeat:true},
  repeatMixed:{attackers:[1,1,0,0,2,2,3,3],spacing:0.85,repeat:true},
};
function arena(lab) {
  const c = structuredClone(template);
  c.lab = lab;
  Object.assign(c.structuresBlue.statue,{labCentre:!lab.original, labPeriod:lab.period, labRadius:1.6,
    rangeTiles:lab.original?4:6, trueSightRadiusTiles:lab.original?4:6, atk:lab.atk??740});
  const w = new RbWorld(c,{defs});
  w.tick=1200; // No overtime or late terminal. Only the siege actor samples the chosen minute.
  return w;
}
function spawn(w, army, list, x, step, spacing, offset) {
  if (!list.length) return;
  w.spawn({side:army,ownerId:army==='BLUE'?1:4,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
    spawns:list.map((k,i)=>({
      unitId:ids[k], x:x+step*Math.floor(i/4)*1.25,
      y:((i%4)-(Math.min(4,list.length-4*Math.floor(i/4))-1)/2)*spacing,
      lane:'mid', task:'main', cardId:i+7+offset, deployed:w.tick,
    }))});
}
function run({attackers=[],defenders=[],siege,spacing=1.1,repeat}, lab, min, side) {
  const sign = side==='BLUE'?1:-1;
  const w = arena(lab);
  const target = w.all.find(v=>v.side!==side && v.kind==='statue');
  const core = w.all.find(v=>v.side!==side && v.kind==='boss');
  let actor;
  if (siege) {
    const flag = {x:0,y:0,side,hp:1,visible:true,lane:'mid',task:'main',cardId:2,eligibleTicks:15};
    w.lanes.storm.points=-996*sign;
    w.all.push(flag);
    settleLanes(w);
    w.all=w.all.filter(v=>v!==flag);
    actor=w.all.find(v=>v.golem);
    assert.ok(actor);
    Object.assign(actor,siegeStats(min*600));
  }
  // New captures are disabled. Spawn the same local encounter on each side of the street.
  w.lanes.storm.ready=1e6;
  function deploy(offset) {
    spawn(w,side,attackers,sign*1.65,-sign,spacing,offset);
    spawn(w,target.side,defenders,sign*8,sign,spacing,offset);
  }
  deploy(0);
  const live = () => w.all.filter(u=>u.side===side && !u.kind && !u.dead && u.hp>0);
  let cleared=null, first=null, towerDown=null, left30=null;
  const waves = [];
  for(let i=1;i<=900;i++){
    if (repeat && (i===301 || i===601)) {
      deploy(i);
      cleared=null;
    }
    if (lab.escort && actor) actor.labGuard = live().filter(u=>u!==actor && u.hp>0 &&
      (u.x-actor.x)**2+(u.y-actor.y)**2<=9).length>=2;
    w.stepTick();
    if(target.hp<target.maxHp && first===null) first=i/10;
    if(target.hp<=0 && towerDown===null) towerDown=i/10;
    if(i===300) left30=live().length;
    if(!live().length && cleared===null) cleared=i/10;
    if (repeat && i%300===0) waves.push([live().length,target.maxHp-Math.max(0,target.hp)]);
    if(w.lanes.winner || (!repeat && cleared!==null && i>=Math.max(300,cleared*10+25))) break;
  }
  assert.equal(w.lanes.siege.length,Number(!!siege));
  return {first,cleared,towerDown,left30,towerLoss:target.maxHp-Math.max(0,target.hp),
    coreLoss:core.maxHp-Math.max(0,core.hp),main:target.labShots||0,secondary:target.labExtra||0,
    patriot:actor?.siegeStats.buildings??0,...(repeat ? {waves} : {})};
}
// Optional diagnostic. Change just the insertion order of the newly spawned
// units after assigning IDs. Never rewrite a registered unit's identity.
function auditOrder(firstSpawn,firstListed) {
  const w = standard ? new RbWorld(standardConfig(base,2,77,units),{defs}) : arena({...profiles.sweep,capture:true});
  w.tick=1200;
  let asymmetry;
  const towers = ['BLUE','RED'].map(s=>w.all.find(t=>t.kind==='statue' && t.side===s));
  for (let n=0;n<8;n++) {
    const begin = w.all.length;
    const roster = cases.mixed.attackers;
    for (const army of [firstSpawn,firstSpawn==='RED'?'BLUE':'RED']) {
      const dir = army==='BLUE'?1:-1;
      spawn(w,army,roster,-20*dir,-dir,1.1,n*100);
    }
    if (firstListed!==firstSpawn) {
      const fresh = w.all.splice(begin);
      assert.equal(fresh.length,2*roster.length);
      w.all.push(...fresh.slice(roster.length),...fresh.slice(0,roster.length));
    }
    for (let t=0;t<300;t++) {
      w.stepTick();
      if (!standard || asymmetry) continue;
      for (const u of w.all) {
        if (u.side!=='BLUE'||u.kind) continue;
        const v=w.all.find(a=>a.side==='RED'&&a.cardId===u.cardId);
        if (v && u.x===-v.x && u.y===v.y && u.hp===v.hp) continue;
        const state=a=>a && [a.x,a.y,a.hp,a.dx,a.dy];
        asymmetry={tick:w.tick,card:u.cardId,blue:state(u),red:state(v)};
        break;
      }
    }
  }
  return {firstSpawn,firstListed,lossBlueRed:towers.map(t=>t.maxHp-t.hp),
    ...(standard && {hash:w.computeHash(),asymmetry}),
    siege:w.lanes.siege.map(p=>[p.side,(p.tick-1200)/10,p.stats.buildings])};
}
if (process.argv.includes('--order')) {
  const sides = ['BLUE','RED'];
  console.log(JSON.stringify(sides.flatMap(s=>sides.map(l=>auditOrder(s,l))),null,2));
  process.exit(0);
}
const results = [];
for (const [name,condition] of Object.entries(cases)) {
  for(const minute of condition.siege?[2,6,15,22]:[2]) {
    for(const [profile,lab] of Object.entries(profiles)) {
      if(!condition.siege && (lab.tower||lab.all||lab.escort)) continue;
      for(const side of ['BLUE','RED']) results.push({name,minute,profile,side,...run(condition,lab,minute,side)});
    }
  }
}
assert.ok(results.some(r=>r.secondary>0));
assert.ok(results.some(r=>r.patriot>0));
// Eight simultaneous waves per side, with and without the proposed central capture.
// One initial advantage versus repeated advantages. Measure which tower takes
// damage in each 30s window. Mark no contact explicitly, never infer a win.
const exchanges = [];
for (const capture of [false,true]) for (const plan of ['opening','sustained','equal']) {
  const variants = capture ? ['centre6','sweep','heavy','towerDR'] : ['centre6','sweep','heavy','rapidSweep'];
  for (const profile of variants) for (const side of ['BLUE','RED']) for (const firstSpawn of ['BLUE','RED']) {
    const w = arena({...profiles[profile],capture});
    if (!capture) w.lanes.storm.ready = 1e6;
    const towers = [side,side==='BLUE'?'RED':'BLUE'].map(s=>w.all.find(u=>u.kind==='statue' && u.side!==s));
    const waves = [];
    for (let n=0;n<8;n++) {
      const before = towers.map(t=>Math.max(0,t.hp));
      for (const army of [firstSpawn,firstSpawn==='RED'?'BLUE':'RED']) {
        const plus = army===side && (plan==='sustained'||(plan==='opening' && !n));
        const direction = army==='BLUE'?1:-1;
        const roster = plus ? [1,1,0,0,0,0,0,0,2,2,3,3] : cases.mixed.attackers;
        spawn(w,army,roster,-20*direction,-direction,1.1,n*100);
      }
      for (let t=0;t<300 && !w.lanes.winner;t++) w.stepTick();
      waves.push(towers.map((u,i)=>before[i]-Math.max(0,u.hp)));
      if (towers.some(u=>u.hp<=0) || w.lanes.winner) break;
    }
    if (!capture) assert.equal(w.lanes.siege.length,0);
    const siege = w.lanes.siege.map(p=>[p.side,(p.tick-1200)/10,p.stats.buildings]);
    exchanges.push({capture,plan,profile,side,firstSpawn,waves,siege});
  }
}
console.log(JSON.stringify({profiles,ids,cases,results,exchanges},null,2));
