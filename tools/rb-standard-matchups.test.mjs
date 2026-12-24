import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { RbRoom } from '../server/match_rb/RbRoom.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { skillHint } from '../shared/rb_recruits.js';
import { battleText } from '../shared/rb_abilityText.js';
import { leaderTick, revive } from '../server/sim_rb/leaders.js';
import { definitions } from './rb-standard-stages.mjs';
import { schedule, teams, scenes, run, objectivesHP, waveSize } from './rb-standard-matchups.mjs';
import { push } from './rb-standard-push.mjs';
import { advanceAreas, throwTide } from '../server/sim_rb/expansionEffects.js';
import { operatorShot } from '../server/sim_rb/operatorSkills.js';
import { damage } from '../server/sim_rb/traits.js';
import { ready } from '../server/sim_rb/skills.js';

const {c:base,units} = library.get();
const c = standardConfig(base,2,77,units);
const raw = definitions(c,units,false), defs = definitions(c,units);

function sample(id,n,tuned=true) {
  const pool = tuned ? defs : raw;
  const w = new RbWorld(c,{units:[pool.get(id),pool.get('enemy_1002_nsabr')]});
  const add = (unitId,x,slot)=>{
    w.spawn({side:slot?'RED':'BLUE',slot,ownerId:slot+1,
      buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
      spawns:[{unitId,x,y:0,cardId:w.all.length,task:'main',lane:'mid'}]});
    return w.all.at(-1);
  };
  const caster = add(id,-1,0);
  const targets = Array.from({length:n},(_,i)=>Object.assign(add('enemy_1002_nsabr',i/10,3),
    {hp:10000,maxHp:10000,res:0,def:0,visible:true}));
  return {w,caster,targets};
}

test('标准莫斯提马只拦截近身目标，免推者也播放命中特效，圈外后排不受波及', () => {
  const id = 'rb_op_mostma';
  const {w,caster,targets} = sample(id,4);
  const events = [];
  w.onNativeFx = (_,p)=>{ if (p.key?.startsWith('mostma_')) events.push(p.key); };
  assert.equal(caster.range,3.5);
  assert.match(skillHint(caster.casting),/160%/);
  assert.equal(raw.get(id).range,4.5);
  assert.equal(raw.get(id).casting.scale,2.7);
  Object.assign(caster,{x:-1.5,speed:0,cd:0});
  const group = targets.slice(0,3), far = targets[3];
  group.forEach((v,i)=>Object.assign(v,{x:1,y:i-1,speed:0,cd:1000,superArmor:i!==1}));
  Object.assign(far,{x:2.65,y:0,speed:0,cd:1000});
  for (let i=0;i<110 && !caster.skillShot;i++) w.stepTick();
  assert.equal(caster.range,4);
  assert.equal(events.filter(k=>k==='mostma_skill_03_start').length,1);
  assert.equal(events.filter(k=>k==='mostma_skill_03_hit').length,3);
  assert.ok(group.every(v=>v.hp<v.maxHp && v.timeSlow===.66));
  assert.equal(far.hp,far.maxHp);
  assert.ok(!far.timeSlow);
});

test('标准房圣愚行军 25 秒不空放，接敌第 55 步展开国度，三只惘核主动前飞', () => {
  const {w,caster} = sample('enemy_1603_hlystp2',0);
  caster.speed = 0;
  caster.cd = 900;
  for (let i=0;i<250;i++) w.stepTick();
  assert.equal(caster.contactTick,null);
  w.spawn({side:'RED',slot:3,ownerId:4,buffs:{hpMult:50,atkMult:1,defMult:1,resFlatBonus:0},
    spawns:[{unitId:'enemy_1002_nsabr',x:2,y:0,cardId:20,task:'main',lane:'mid'}]});
  Object.assign(w.all.at(-1),{speed:0,cd:900});
  for (let i=0;i<54;i++) w.stepTick();
  assert.ok(!w.fields?.some(v=>v.kind==='domain'));
  w.stepTick();
  const a = w.fields.find(v=>v.kind==='domain');
  assert.equal(a.r,2);
  assert.equal(a.end-w.tick,140);
  const cores = w.all.filter(u=>u.parentId===caster.id);
  assert.equal(cores.length,3);
  const xs = cores.map(u=>u.x);
  for (let i=0;i<20;i++) w.stepTick();
  assert.ok(cores.every((v,i)=>v.air && v.x>xs[i]));
});

test('辐能源石虫回技后换敌不透支炼金单元，两次初始投掷后每次实充只投一个', () => {
  const {w,caster,targets} = sample('rb_op_thorn2',4);
  const id = 'enemy_1352_eslime';
  w.defs[id] = defs.get(id);
  w.spawn({side:'BLUE',slot:0,ownerId:1,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
    spawns:[{unitId:id,x:-2,y:0,cardId:50,task:'main',lane:'mid'}]});
  const bug = Object.assign(w.all.at(-1),{speed:0,cd:10000});
  targets.forEach((v,i)=>Object.assign(v,{x:1,y:i-2,hp:1e6,maxHp:1e6,cd:10000,speed:0}));
  const shots = [], marks = new Set();
  for (let i=0;i<410;i++) {
    if (i===34) bug.hp=0;
    if (i%10===0) targets.forEach((v,n)=>{ v.taunt = n===i/10%4 ? 2 : 0; });
    w.stepTick();
    if (w.tick===36) {
      assert.equal(caster.nextCharge,191);
      assert.equal(caster.castReady,191);
      assert.equal(ready({...caster,castReady:0,cd:0},w.tick),false);
    }
    if (caster.shot===w.tick) marks.add(caster.targetId);
    for (const f of w.fields ?? []) if (f.kind==='tide' && f.start===w.tick) shots.push(w.tick);
    assert.ok(caster.charges>=0 && caster.charges<=2);
  }
  assert.equal(marks.size,4);
  assert.deepEqual(shots,[1,16,196,391]);
});

test('炼金区对每名地面目标造成完整伤害与减疗，空中和免疫目标除外', () => {
  for (const n of [1,3,6]) {
    const {w,caster,targets} = sample('rb_op_thorn2',n+2);
    caster.atk = 1000;
    targets[n].air = true;
    targets[n+1].immuneDebuffs = true;
    throwTide(w,caster,targets[0],w.tick);
    for (const v of targets.slice(0,n)) {
      assert.equal(10000-v.hp,1800);
      assert.ok(v.antiHealUntil>w.tick);
    }
    assert.deepEqual(targets.slice(n).map(v=>v.hp),[10000,10000]);
  }
});

test('标准炼金区随中心移动，扩至 1.85 格后停止扩张，退场仍按同一边界结算', () => {
  const {w,caster,targets} = sample('rb_op_thorn2',2);
  caster.atk = 1000;
  throwTide(w,caster,targets[0],0);
  const area = w.fields[0];
  assert.equal(area.r,1.5);
  assert.match(skillHint(caster.casting),/1\.85/);
  assert.equal(raw.get(caster.unitId).casting.maxRadius,undefined);
  caster.hp = 0;
  for (let i=1;i<=39;i++) {
    w.tick = i;
    advanceAreas(w);
    assert.equal(area.r,Math.min(1.85,1.5+i/100));
  }
  assert.ok(area.x>0.39);
  targets.forEach((v,i)=>Object.assign(v,{x:area.x+area.dx,y:area.y+1.85+i*.01,hp:10000,antiHealUntil:0}));
  w.tick = 40;
  advanceAreas(w);
  assert.deepEqual(targets.map(v=>v.hp),[8200,10000]);
  assert.ok(targets[0].antiHealUntil>40 && !targets[1].antiHealUntil);
  w.tick = 149;
  advanceAreas(w);
  assert.equal(area.r,1.85);
  w.tick = 150;
  advanceAreas(w);
  assert.equal(w.fields.length,0);
});

test('标准伊莎玛拉退形后前 5 秒保护，满 8 秒并充能完成才能再次变身', () => {
  const {w,caster:u} = sample('enemy_2039_syskad',1);
  assert.equal(raw.get(u.unitId).bossData.skills.change.cooldown,100);
  assert.match(battleText(defs.get(u.unitId)),/8 秒/);
  w.tick = 23;
  Object.assign(u,{entered:1,charge:60});
  leaderTick(w,u);
  assert.equal(u.stage,2);
  u.hp = 0;
  assert.ok(revive(w,u));
  assert.equal(u.charge,0);
  assert.equal(u.stage,1);
  u.charge = 60;
  for (let i=1;i<=80;i++) {
    w.tick++;
    leaderTick(w,u);
    assert.equal(u.invulnerable,i<50);
    assert.equal(u.stage,i<80 ? 1:2);
  }
  assert.ok(revive(w,u));
  w.tick += 80;
  u.charge = 59;
  leaderTick(w,u);
  assert.equal(u.stage,1);
});

test('真言只扩散溢出伤害，三格外不跳，原模式仍只跳至一人', () => {
  for (const tuned of [true,false]) {
    const {w,caster,targets} = sample('rb_op_mantra',4,tuned);
    caster.jumps = [];
    targets[0].palsy = 2;
    targets[3].x = 3.1;
    operatorShot(caster,targets[0],[targets[0]],targets,1,c,w);
    const arcs = caster.jumps.filter(j=>j.from && j.at===3);
    assert.deepEqual(arcs.map(x=>x.id),targets.slice(1,tuned?3:2).map(v=>v.id));
    assert.equal(targets[1].palsy??0,0);
  }
});

test('临光、星熊只降低建筑受伤倍率，对士兵的真实伤害不变', () => {
  for (const id of ['rb_op_nearl2','rb_op_hsgma2']) {
    const {w,caster,targets} = sample(id,1);
    const tower = w.all.find(v=>v.kind==='statue' && v.side==='RED');
    caster.atk = 1000;
    const hit = (v,scale)=>{
      const before = v.hp;
      damage({...caster,siegeFactor:scale},v,c,1,'TRUE');
      return before-v.hp;
    };
    assert.equal(hit(targets[0],caster.siegeFactor),hit(targets[0],1));
    assert.ok(Math.abs(hit(tower,caster.siegeFactor)-hit(tower,1)*caster.siegeFactor)<=1);
  }
});

test('标准房预览、对战和离线复评采用同一次校准，公共库及休闲房不变', () => {
  const seen = new Set();
  for (let seed=1;seed<=80;seed++) {
    const room = new RbRoom(c,units,seed);
    const w = new RbWorld(c,room.pool);
    for (const d of Object.values(room.defs)) {
      seen.add(d.id);
      assert.equal(w.defs[d.id],d);
      const expected = defs.get(d.id);
      for (const k of ['atk','hp','def','res','range','speed','siegeFactor'])
        assert.equal(d[k],expected[k],d.id+'/'+k);
      if (d.melee) assert.equal(d.range,raw.get(d.id).range);
    }
  }
  for (const id of ['rb_op_nearl2','rb_op_hsgma2','rb_op_aglna2','enemy_1603_hlystp2']) assert.ok(seen.has(id));
  const original = new RbRoom(base,units,77);
  for (const d of Object.values(original.defs)) {
    const u = units.find(v=>v.id===d.id);
    assert.equal(d.atk,u.atk);
    assert.equal(d.hp,u.hp);
  }
  assert.equal(raw.get('enemy_1603_hlystp2').adapted.skills.SummonKingdom.first,150);
  assert.equal(defs.get('enemy_1603_hlystp2').adapted.skills.SummonKingdom.first,55);
  assert.equal(raw.get('rb_op_aglna2').casting.bb.buff_duration_levitate,12);
  for (const id of ['rb_op_nearl2','rb_op_hsgma2']) {
    const d = defs.get(id);
    assert.ok(skillHint(d.casting).includes(Math.round(100*d.siegeFactor)+'%'));
    assert.equal(raw.get(id).siegeFactor,undefined);
  }
});

test('六阶全对位只排一次，红蓝互换，满编组与干员联动组各 14 人且不重格', () => {
  const jobs = schedule(defs,[6]);
  const count = [...defs.values()].filter(d=>d.tier===6).length;
  assert.equal(jobs.length,count*(count-1)/2*Object.keys(scenes).length);
  assert.equal(new Set(jobs.map(x=>x.scene+x.ids.toSorted().join('/'))).size,jobs.length);
  const ids = ['rb_op_mantra','rb_op_hsgma2'];
  assert.equal(waveSize(teams(defs,ids,'rush')),7);
  assert.equal(waveSize(teams(defs,ids,'skirmish')),3);
  for (const scene of ['casts','wideCasts','centre','wing']) {
    const seats = teams(defs,ids,scene);
    assert.equal(waveSize(seats),28);
    assert.throws(()=>waveSize(seats.slice(1)),/Unequal/);
    for (const s of seats) {
      assert.equal(s.spawns.length,14);
      assert.equal(new Set(s.spawns.map(x=>x.row*6+x.col)).size,14);
      assert.equal(s.spawns.filter(x=>defs.get(x.unitId).tier===6).length,+(s.slot%3===0));
      assert.equal(s.spawns.some(x=>defs.get(x.unitId).tier===5),scene==='casts'||scene==='wideCasts');
    }
  }
  const a = run(c,defs,ids,'rush',11050);
  assert.deepEqual(run(c,defs,ids,'rush',11050),a);
  for (const key of ['margin','centre','siege']) assert.equal(a[0][key]+a[1][key],0);
});

test('标准房连续补麻痹不能跳过连续两次攻击，换靶和重连保留下一次攻击', () => {
  const pool = { units:[defs.get('enemy_1003_ncbow'),defs.get('enemy_1002_nsabr')] };
  const w = new RbWorld(c,pool,1);
  function place(side,x,cardId) {
    const slot = side==='BLUE'?0:3;
    w.spawn({side,slot,ownerId:slot+1,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
      spawns:[{unitId:pool.units[slot?1:0].id,x,y:0,cardId,task:'main',lane:'mid'}]});
    return w.all.at(-1);
  }
  const actor = place('BLUE',-1,1);
  const victim = place('RED',1,2);
  actor.palsy = 2;
  w.stepTick();
  assert.ok(actor.palsyRecovery && actor.cd>0);
  victim.hp = 0;
  const replacement = place('RED',1.6,3);
  replacement.cd = 500;
  const restored = recoverWorld(c,pool,1,structuredClone(captureWorld(w)));
  for (const sim of [w,restored]) {
    const a = sim.all.find(u=>u.id===actor.id);
    assert.ok(a.palsyRecovery);
    const delay = a.cd;
    for (let i=0;i<delay;i++) { a.palsy=2; sim.stepTick(); }
    assert.equal(a.shot,sim.tick);
    assert.equal(a.palsyRecovery,false);
    assert.equal(a.targetId,replacement.id);
    for (let i=0;i<delay;i++) { a.palsy=2; sim.stepTick(); }
    assert.equal(a.palsyRecovery,true);
  }
});

test('推进统计包含已离场建筑，护送走真实攻城逻辑，指挥官使用房间指令', () => {
  const w = new RbWorld(c,{units:[]});
  const loss = objectivesHP(w);
  const tower = w.all.find(u=>u.kind==='statue' && u.side==='RED');
  tower.hp = -1;
  w.all.splice(w.all.indexOf(tower),1);
  assert.equal(loss('BLUE'),tower.maxHp);
  assert.equal(loss('RED'),0);
  for (const side of [0,1]) {
    const f = mode=>push(c,defs,{id:'rb_op_nearl2',layout:0,mode},side);
    assert.ok(f('escort').patriot>0);
    for (const mode of ['freeze','arrow','maelstrom']) assert.ok(f(mode).ordered);
  }
});
