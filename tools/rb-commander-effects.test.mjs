import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { focusResponders } from '../server/sim_rb/combatSystem.js';
import { focusTarget, tickCommands, relayCandidates, relayMoves } from '../server/sim_rb/commanderEffects.js';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { settleLanes } from '../server/sim_rb/laneObjectives.js';
import { damage } from '../server/sim_rb/traits.js';
import { actionInterval } from '../server/sim_rb/nativeEnemy.js';
import { canDisplace } from '../server/sim_rb/levitate.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { COMMANDERS, commandPower } from '../shared/rb_commanders.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const { c: base, units } = library.get();
const c = standardConfig(base, 2, 77, units);
const skills = Object.values(COMMANDERS).flatMap(o => o.skills);
function order(action, id = 1, tick = 1000, x = 0, y = 0) {
  const { r, delay } = action === 'barrier' ? {r:1.2,delay:19} : skills.find(s => s.action === action);
  return { action, side: 'BLUE', type: M.S2C_COMMAND, slot: 0, ownerId: 1, orderId: id, x, y,
    tick, triggerTick: tick + 19, impact: tick + delay, r, power: commandPower(action, tick) };
}
function setup() {
  const w = new RbWorld(c, { units }, 1);
  function add(x = 0, props = {}) {
    const side = props.side ?? 'RED', slot = side === 'BLUE' ? 0 : c.rules.slotSpan;
    w.spawn({ side, ownerId: slot + 1, slot,
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
      spawns: [{ unitId: props.unitId ?? 'enemy_1002_nsabr', x, y: 0, cardId: w.all.length, task: 'main', lane: 'mid' }] });
    return Object.assign(w.all.at(-1), { hp: 5000, maxHp: 5000, def: 0, res: 0, role: '输出', melee: false,
      speed: 0, visible: true, traits: [], ...props });
  }
  function at(t) {
    w.tick = t;
    for (const u of w.all) u.operatorTick = t;
    tickCommands(w);
  }
  return { w, add, at };
}

test('紫箭按落地时的最近单位结算，副本可挡箭，隐匿、召唤物、攻城单位不参与', () => {
  const { w, add, at } = setup();
  const chosen = add(), nearer = add(1.1, { extra: true, air: true });
  const skipped = [{ traits: ['stealth'] }, { golem: true }, { minion: true }, { token: true },
    { invulnerable: true }, { cardId: null }, { side: 'BLUE' }].map(props => add(0, props));
  const p = order('arrow');
  w.commands = [p];
  at(1019);
  chosen.x = 1.5;
  nearer.x = 0.89;
  at(1028);
  assert.equal(nearer.hp, 5000);
  at(1029);
  assert.deepEqual(p.actualHits, [nearer.id]);
  assert.equal(nearer.hp, 5000 - p.power);
  assert.equal(nearer.stun,25);
  assert.ok([...skipped, chosen].every(u => u.hp === 5000));
  assert.equal(w.stats.owners.get(1).damage, p.power);
  at(1033);
  assert.equal(w.commands.length, 1);
  at(1034);
  assert.equal(w.commands.length, 0);
  nearer.x = 1;
  w.commands = [order('arrow', 2, 1100)];
  at(1129);
  assert.deepEqual(w.commands[0].actualHits, []);
});

test('D12 只挂三人，跟随存活载体，叠爆两次各计防御，盾只消耗一次', () => {
  const { w, add, at } = setup();
  const bodies = [add(0), add(0.1), add(0.2)];
  const missed = add(1.2), victim = add(4, { def: 100 }), shield = add(4, { hitShield: 2 });
  const p = order('bomb');
  w.commands = [p];
  at(1019);
  assert.deepEqual(p.carriers, bodies.map(v => v.id));
  for (const u of bodies) u.x += 4;
  at(1048);
  assert.equal(victim.hp, 5000);
  at(1049);
  assert.equal(victim.hp, 5000 - (p.power + Math.round(p.power / 2) - 200));
  assert.equal(victim.stun,25);
  assert.equal(shield.hitShield, 1);
  assert.equal(missed.hp, 5000);
  assert.equal(p.bombs.length, 3);
  const q = order('bomb', 2, 1100, 4);
  w.commands = [q];
  at(1119);
  for (const u of w.all.filter(u => q.carriers.includes(u.id))) u.hidden = true;
  at(1149);
  assert.deepEqual(q.bombs, []);
  assert.deepEqual(q.actualHits, []);
});

test('地雷限一枚，仅显形地面单位触发。覆盖、超时与路障寿命不错误引爆', () => {
  const { w, add, at } = setup();
  const p = order('mine'), q = order('mine', 2, 1100), barrier = order('barrier');
  const air = add(0, { air: true });
  w.commands = [p, barrier];
  at(1019);
  assert.equal(air.hp, 5000);
  at(1079);
  assert.deepEqual(w.commands, [p]);
  w.commands.push(q);
  at(1119);
  assert.ok(p.expired && q.doneTick == null);
  const ground = add(0.7);
  at(1120);
  assert.deepEqual(q.actualHits, [air.id, ground.id]);
  assert.equal(ground.stun, 35);
  const r = order('mine', 3, 1300);
  w.commands = [r];
  at(1669);
  assert.ok(r.expired);
  assert.equal(ground.hp, 5000 - q.power);
});

test('寒潮每 2 秒独立施加寒冷，冻结至多一次，保留本体寒冷和免疫', () => {
  const { w, add, at } = setup();
  const u = add(), native = add(1, { cold: 30 }), immune = add(1.5, { immuneDebuffs: true });
  const p = order('cold');
  w.commands = [p];
  at(1019);
  assert.equal(u.commandSlowUntil, 1020);
  assert.equal(immune.commandSlowUntil, undefined);
  at(1039);
  assert.equal(u.commandColdUntil, 1079);
  assert.ok(actionInterval(u, 10) > 10);
  at(1059);
  assert.equal(u.stun, 20);
  assert.equal(native.cold, 30);
  assert.equal(immune.stun, undefined);
  u.stun = u.frozen = 0;
  at(1079);
  assert.equal(u.stun, 0);
  assert.equal(p.doneTick, 1079);
  assert.equal(actionInterval(u, 10), 10);
});

test('霜冻新星冻结限八人，暂停双方进度 60 帧，重叠不续，禁止追溯', () => {
  const { w, add, at } = setup();
  const s = w.lanes.storm;
  const group = Array.from({ length: 9 }, (_, i) => add(i / 10));
  s.points = 298;
  w.commands = [order('freeze')];
  at(1019);
  assert.equal(group.filter(u => u.stun === 40).length, 8);
  assert.equal(s.iceUntil, 1079);
  w.commands.push(order('freeze', 2, 1010));
  for (let t = 1019; t < 1079; t++) {
    at(t);
    settleLanes(w);
    assert.equal(s.points, 298);
  }
  at(1079);
  settleLanes(w);
  assert.equal(s.points, 299);
  at(1080);
  settleLanes(w);
  assert.equal(s.active, 'RED');
  w.commands.push(order('freeze', 3, 1100));
  at(1119);
  assert.equal(s.iceUntil, 1079);
  assert.equal(s.active, 'RED');
  for (const [tick, x] of [[150, 0], [1000, 3.01]]) {
    const a = setup();
    a.w.commands.push(order('freeze', 1, tick, x));
    a.at(tick + 19);
    assert.equal(a.w.lanes.storm.iceUntil, undefined);
  }
});

test('号令优先于同帧投枪，人数、双抗、持续、建筑与眩晕免疫', () => {
  const { w, add, at } = setup();
  const a = Array.from({ length: 7 }, (_, i) => add(i / 10));
  a[1].immunities = { stun: true };
  const ally = add(0, { side: 'BLUE' });
  const spear = order('spear'), rally = { ...order('rally', 2, 1015), ownerId: 4, side: 'RED', slot: 3 };
  w.commands = [spear, rally];
  at(1034);
  assert.equal(rally.actualHits.length, 6);
  assert.equal(spear.actualHits.length, 5);
  assert.equal(a[0].hp, 5000 - spear.power + 40);
  assert.equal(a[0].stun, 25);
  assert.ok(!a[1].stun);
  assert.equal(a[5].hp, 5000);
  assert.equal(a[6].commandRallyUntil, undefined);
  a[0].atk = ally.atk = 100;
  assert.equal(damage(ally, a[0], c, 1, 'ARTS'), 90);
  assert.equal(damage(a[0], ally, c, 1, 'PHYSICAL'), 115);
  const siege = { ...ally, golem: true };
  assert.equal(damage(a[0], siege, c, 1, 'PHYSICAL'), 100);
  assert.equal(damage(a[0], { ...ally, kind: 'statue' }, c, 1, 'PHYSICAL'), 100);
  at(1094);
  assert.equal(damage(a[0], ally, c, 1, 'PHYSICAL'), 100);
  assert.equal(damage(ally, a[0], c, 1, 'ARTS'), 100);
});

test('D12 扩大标记与爆破半径，边缘仍以圆心判定', () => {
  const { w, add, at } = setup();
  const carrier = add(2.09), hit = add(3.78), out = add(3.8);
  const p = order('bomb');
  w.commands = [p];
  at(1019);
  assert.deepEqual(p.carriers,[carrier.id]);
  at(1049);
  assert.equal(hit.stun,25);
  assert.equal(out.hp,5000);
});

test('投递只选择生效时起点圈内的友军', () => {
  const { w, add, at } = setup();
  const own = { side:'BLUE', ownerId:1 };
  const u = add(-5,own), ally = add(-5,{ ...own, ownerId:2, y:1 });
  const other = add(-5,{ ...own,y:-1 });
  const p = { ...order('relay',1,1000,-5), to:{x:-7,y:0} };
  assert.deepEqual(relayCandidates(w,{side:'BLUE',id:1},p,p.r),[u.id,ally.id,other.id]);
  other.y = -2;
  const later = add(-5,{ ...own,y:-1 });
  w.commands = [p];
  at(1019);
  assert.deepEqual(p.actualHits,[u.id,ally.id,later.id]);
  assert.deepEqual([u.x,u.y,ally.x,other.x,later.x],[-7,0,-7,-5,-7]);
  assert.equal(u.hp,5000);
});

test('投递最多三人，落点被占用时沿原线缩短距离，额外士兵和召唤物不参与', () => {
  for (const side of ['BLUE','RED']) {
    const {w,add,at}=setup();
    const d = side==='BLUE' ? -1 : 1;
    const p = { ...order('relay',1,1000,5*d), side, to:{x:8.5*d,y:0} };
    const nearest = add(5*d,{side});
    const a = add(5*d,{side,x:5*d,y:1}), b = add(5*d,{side,x:5*d,y:-1});
    const third = add(6*d,{side}), fourth = add(3.7*d,{side});
    add(8.5*d,{side});
    for (const tag of ['extra','minion','engineFixed','golem'])
      add(5*d,{side,[tag]:true,air:true});
    const dead = add(5*d,{side,air:true});
    dead.hp = 0;
    w.commands = [p];
    at(1019);
    assert.deepEqual(p.actualHits,[nearest.id,a.id,b.id]);
    assert.ok(nearest.x*d>5 && nearest.x*d<8.5);
    assert.deepEqual([a.x,b.x,third.x,fourth.x],[8.5*d,8.5*d,6*d,3.7*d]);
  }
});

test('投递不再带走已经离圈的留守者，重连一致', () => {
  for (const side of ['BLUE','RED']) {
    const {w,add} = setup();
    const d=side==='BLUE'?1:-1;
    w.tick=993;
    const ally=add(-5*d,{side,ownerId:88,immuneControl:true,speed:1.3});
    w.stepTick();
    const x=ally.x, y=ally.y;
    const p={...order('relay',1,1000,x,y),side,to:{x:x-d*3.5,y},sourceTick:w.tick};
    while(w.tick<1000) w.stepTick();
    w.enqueue(p);
    while(w.tick<1018) w.stepTick();
    assert.ok((ally.x-x)*d > p.r);
    const saved=structuredClone(captureWorld(w));
    const restored=recoverWorld(c,{units},1,saved);
    restored.enqueue(structuredClone(p));
    assert.ok(ally.hold);
    const before=ally.x;
    w.stepTick();
    restored.stepTick();
    assert.deepEqual(w.commands[0].actualHits,[]);
    assert.ok(Math.abs(before-ally.x)<.5);
    assert.equal(w.computeHash(),restored.computeHash());
  }
});

test('投递预览和结算均识别真实近地悬浮棋子，保留空层与敌对位移免疫', () => {
  const ids = ['enemy_1171_durokt','enemy_2025_syufo','enemy_2037_sygirl','enemy_2125_dylnpp'];
  for (const side of ['BLUE','RED']) for (const unitId of ids) {
    const {w,at,add} = setup();
    const d = side==='BLUE' ? -1 : 1, slot = side==='BLUE' ? 1 : 4;
    w.spawn({side,slot,ownerId:slot+1,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
      spawns:[{unitId,x:5*d,y:0,cardId:13,task:'main',lane:'mid'}]});
    const v = w.all.at(-1);
    w.stepTick();
    assert.ok(v.air,unitId);
    const x = v.x;
    const p = {...order('relay',1,1000,x),side,to:{x:x+3.5*d,y:0}};
    const immune = !canDisplace(v);
    if (['2025','2037'].includes(v.family)) assert.ok(immune);
    add(p.to.x,{side});
    assert.deepEqual(relayCandidates(w,p,p,p.r),[v.id],unitId);
    v.lift={until:1030};
    assert.deepEqual(relayCandidates(w,p,p,p.r),[]);
    v.lift=null;
    w.commands=[p];
    at(1019);
    assert.deepEqual(p.actualHits,[v.id],unitId);
    assert.ok(Math.abs(v.x-p.to.x)<1e-8 && v.air);
    assert.equal(!canDisplace(v),immune);
  }
});

test('投递可越过敌军，不能越过战术点或落在友军身上，空地分层', () => {
  for (const type of ['enemy','barrier','ally','air']) {
    const { w, add, at } = setup();
    const u = add(-4,{side:'BLUE',ownerId:1});
    const p = { ...order('relay',1,1000,-4), to:{x:-7,y:0} };
    w.commands = [p];
    if (type === 'barrier') w.commands.push(order('barrier',2,990,-5.6));
    else if (type === 'ally') add(-7,{side:'BLUE'});
    else add(-5.5,{air:type==='air'});
    at(1019);
    if (type==='air' || type==='enemy') assert.equal(u.x,-7);
    else if (type==='ally') assert.ok(u.x < -5 && u.x >= -7+2*u.radius);
    else assert.ok(u.x <= -4 && u.x >= -5.5+u.radius,type);
  }
});

test('全向前送可提前选空地，越兵、不越塔，三人预览不改动世界', () => {
  for (const side of ['RED','BLUE']) {
    const { w, add, at } = setup(), d = side === 'BLUE' ? 1 : -1;
    const p = { ...order('relay',1,1000,0), side, to:{x:3.5*d,y:0} };
    w.commands = [p];
    assert.deepEqual(relayCandidates(w,p,p,p.r),[]);
    const u = add(0,{side, hold:true});
    add(1.6*d,{side:side==='BLUE'?'RED':'BLUE'});
    const partner = add(0,{side,y:1,ownerId:2});
    add(2.6*d,{kind:'statue',y:1,radius:.45});
    const hash = w.computeHash();
    const preview = relayMoves(w,p,true);
    assert.equal(w.computeHash(),hash);
    at(1019);
    assert.deepEqual(p.landings,preview);
    assert.equal(u.x,3.5*d);
    assert.ok(Math.abs(partner.x)<2.6);
    assert.ok(!u.hold);
  }
});

test('校准实战半格加成覆盖近战、治疗及辅助光环，相同棋子的未标记部署不受影响', () => {
  for (const unitId of ['enemy_1002_nsabr','enemy_1006_shield','enemy_1507_mephi','enemy_1017_defdrn',
    'enemy_1355_mrfly','enemy_1042_frostd','enemy_1430_lrrook_2']) {
    for (const calibrated of [false,true,false]) {
      const {w,add}=setup();
      w.spawn({ side:'BLUE',slot:0,ownerId:1,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
        spawns:[{unitId,x:-2,y:0,task:'main',lane:'mid',slot:0,cardId:99,calibrated}] });
      const u=w.all.at(-1), d=w.defs[unitId];
      const hostile=u.hostileAura || !(u.healOnly || u.supportOnly);
      u.speed=0;
      const gap=(d.auraRange || d.range+(d.healOnly?0:.3))+.35;
      const v=add(u.x+gap,{side:hostile?'RED':'BLUE',hp:3500,radius:.3,atk:0,cd:999});
      for(let i=0;i<12;i++) w.stepTick();
      const active= u.physicalAura ? !!v.physicalDR : u.family==='1355' ? !!v.timed?.['ab:mrfly'] :
        u.family==='1042' ? !!v.timed?.['ab:frost'] : u.chalice ? u.chalice.radius>=gap :
        u.healOnly ? v.hp>3500 : v.hp<3500;
      assert.equal(active,calibrated,unitId+' '+calibrated);
    }
  }
});

test('保护性拒止单发群体伤疗，含边界与悬浮目标，保留禁疗和免疫', () => {
  const { w, add, at } = setup();
  const guard = { side:'BLUE',hp:4000 };
  const u = add(0,guard), sick = add(1,{...guard, lockUntil:6100}), siege = add(0,{ ...guard, golem:true });
  const critical = add(1.5,{...guard,ownerId:2,hp:1000});
  const less = add(.4,{...guard,hp:4800});
  add(.8,guard);
  const v = add(.5), immune = add(.4,{immunities:{slow:true}});
  add(1);
  const last = add(1.5,{air:true}), far = add(1.501), hidden = add(0,{hidden:true});
  const farFriend = add(-1.501,guard);
  const p = order('denial',1,6000);
  w.commands = [p];
  at(6019);
  assert.equal(p.actualHits.length,4);
  assert.equal(p.healed.length,4);
  assert.equal(u.hp,4378);
  assert.equal(critical.hp,1378);
  assert.equal(less.hp,5000);
  assert.equal(farFriend.hp,4000);
  assert.equal(sick.hp,4000);
  assert.equal(siege.hp,4000);
  assert.equal(v.hp,4730);
  assert.equal(v.denialUntil,6044);
  assert.ok(!immune.denialUntil);
  assert.equal(last.hp,4730);
  assert.equal(last.denialUntil,6044);
  assert.equal(far.hp,5000);
  assert.equal(hidden.hp,5000);
  at(6029);
  assert.equal(v.hp,4730);
  assert.equal(p.doneTick,6019);
});

test('博士集火只引导合法射程内两席输出、突击的普通攻击目标', () => {
  for (const role of ['输出','突击','坦克']) {
    const { w, add } = setup();
    const front = add(1,{taunt:2}), goal = add(2);
    const shooters = [1,2].map((ownerId,i) => add(-1,{side:'BLUE', y:i*.75, ownerId, range:4, role}));
    const distant = add(-2,{side:'BLUE',range:3,role});
    w.tick=1018;
    w.commands=[order('focus',1,1000,2)];
    w.stepTick();
    assert.equal(goal.focusUntil,1099);
    assert.equal(focusTarget(w.all,'BLUE',w.commands[0]),goal);
    assert.deepEqual(focusResponders(w.all, goal, true).map(u=>u.id),
      role==='坦克' ? [] : shooters.map(u=>u.id));
    for(const u of shooters) assert.equal(u.targetId,role==='坦克'?front.id:goal.id);
    assert.equal(distant.targetId,front.id);
  }
});

test('集火八秒内全队对标记目标减免后增伤两成，不叠加，不放大自伤或元素损伤', () => {
  const { w, add, at } = setup();
  const v = add(0,{def:100,res:50}), other = add(.2);
  const u = add(1,{side:'BLUE',role:'坦克',ownerId:2,atk:200});
  const hit = (target=v, type='TRUE', src=u) => {
    const before=target.hp;
    damage(src,target,w.c,1,type);
    return before-target.hp;
  };
  w.commands=[order('focus'), order('focus',2,1010)];
  at(1019);
  assert.equal(hit(v,'PHYSICAL'),120);
  assert.equal(hit(v,'ARTS'),120);
  assert.equal(hit(other),200);
  assert.equal(hit(v,'TRUE',{...u,side:'RED'}),200);
  assert.equal(hit(v,'ELEMENT'),200);
  at(1029);
  assert.equal(v.focusUntil,1109);
  assert.equal(hit(),240);
  v.immuneDebuffs=true;
  assert.equal(hit(),200);
  v.immuneDebuffs=false;
  at(1108);
  assert.equal(hit(),240);
  at(1109);
  assert.equal(hit(),200);
});

test('最后部署可在敌方半场诱发开场炮击，不占点，独立到期', () => {
  const { w, at } = setup();
  w.spawn({side:'RED',ownerId:4,slot:3,buffs:{hpMult:1,atkMult:1,defMult:1,resFlatBonus:0},
    spawns:[{cardId:1,unitId:'enemy_10027_vtsk',x:10,y:4,lane:'mid',task:'main'}]});
  const enemy = w.all.at(-1);
  w.tick=1018;
  const p=order('deploy',1,1000,7,4);
  w.commands=[p];
  w.stepTick();
  const decoy=w.all.find(u=>u.decoy);
  assert.equal(decoy.id,p.actualHits[0]);
  assert.equal(decoy.hp,p.power);
  assert.ok(enemy.barrageUntil>w.tick);
  assert.equal(decoy.retireAt,1099);
  const q=order('deploy',2,1100);
  w.commands=[q];
  at(1119);
  const v=w.all.find(u=>u.id===q.actualHits[0]);
  assert.ok(v.minion && !v.cardId);
  w.tick=1198;
  w.stepTick();
  assert.ok(!w.all.includes(v));
});

test('最后部署消耗 50 SP，落地首秒减伤六成，第十步后恢复正常', () => {
  assert.equal(COMMANDERS.doctor.skills[1].cost,50);
  const {w,add,at}=setup();
  const shooter=add(3,{atk:200});
  const p=order('deploy');
  w.commands=[p];
  at(1019);
  const guard=w.all.find(u=>u.decoy);
  for (const [tick,loss] of [[1019,80],[1028,80],[1029,200]]) {
    at(tick);
    const hp=guard.hp;
    damage(shooter,guard,w.c,1,'TRUE');
    assert.equal(hp-guard.hp,loss);
  }
});

test('牵引朝己方核心，重量缩短距离，受控免疫且无法穿过阻挡', () => {
  for (const [mass,flags,expected] of [[2,{},-2.25],[4,{},-1.125],[1,{immuneControl:true},0]]) {
    const { w, add, at } = setup();
    const u = add(0,{mass,...flags});
    w.commands = [order('hook')];
    at(1019);
    assert.equal(u.x,expected);
  }
  const { w, add, at } = setup();
  const u = add(0,{mass:1}), v = add(-1,{side:'BLUE'});
  w.commands = [order('hook')];
  at(1019);
  assert.ok(u.x - v.x >= u.radius + v.radius - 1e-8);
});

test('牵引和深海涡流按重量拉动领袖和免晕单位，浮空仍受限', () => {
  const targets = [
    [{ unitId: 'enemy_1502_crowns' }, 1, 1],
    [{ unitId: 'enemy_1506_patrt', leader: '1506', bossData: { bb: {} } }, 7, 2 / 7],
    [{ unitId: 'enemy_1603_hlystp2' }, 10, 1 / 5],
    [{ immunities: { stun: true }, mass: 1 }, 1, 1],
  ];
  for (const [action, distance] of [['hook', 2.25], ['maelstrom', .75]]) {
    for (const [props, mass, scale] of targets) {
      const { w, add, at } = setup();
      const u = add(1, props);
      if (props.unitId) assert.equal(u.boss, true);
      if (u.unitId === 'enemy_1603_hlystp2') assert.equal(u.immunities.stun, true);
      assert.equal(u.mass, mass);
      assert.equal(canDisplace(u), false);
      const p = order(action);
      w.commands = [p];
      at(p.impact);
      assert.ok(Math.abs(u.x - (1 - distance * scale)) < 1e-8, action + ' ' + u.unitId);
    }
  }
});

test('牵引和深海涡流不移动攻城单位、特殊动作中或免控、免位移的目标', () => {
  for (const action of ['hook', 'maelstrom']) {
    for (const key of ['golem', 'recover', 'lotus', 'raid', 'immuneControl', 'shiftImmune']) {
      const { w, add, at } = setup();
      const u = add(1, { [key]: true });
      const p = order(action);
      w.commands = [p];
      at(p.impact);
      assert.equal(u.x, 1, action + ' ' + key);
    }
  }
});

test('牵引对两侧镜像的整排五人一起生效，圈外与免疫目标不动', () => {
  for (const sign of [1,-1]) {
    const { w, add, at } = setup();
    const side = sign > 0 ? 'RED' : 'BLUE';
    const group = [1,.5,0,-.5,-1].map(x => add(x*sign,{side,radius:.18,mass:1}));
    const outside = add(1.51*sign,{side}), fixed = add(0,{side,y:1.2,immuneControl:true});
    const p = {...order('hook'),side:sign>0?'BLUE':'RED'};
    w.commands = [p];
    at(1019);
    assert.equal(p.actualHits.length,5);
    assert.deepEqual(group.map(u=>u.x*sign),[-1.25,-1.75,-2.25,-2.75,-3.25]);
    assert.equal(outside.x,1.51*sign);
    assert.equal(fixed.y,1.2);
  }
});

test('深海涡流对第七人施加牵引，伤害仍只给最近六人', () => {
  const {w,add,at} = setup();
  for(let i=0;i<6;i++) add(-.25*(i+1),{engineFixed:true});
  const last = add(2,{mass:1});
  const p = order('maelstrom');
  w.commands = [p];
  at(p.impact);
  assert.equal(last.hp,5000);
  assert.equal(last.x,1.25);
  assert.equal(p.actualHits.length,6);
});

test('深海涡流半径 2.4 格，六次向心拉动加末击，面板总伤一致，结束正常释放', () => {
  const { w, add, at } = setup();
  const u = add(2.4,{mass:1}), fixed = add(-2,{engineFixed:true});
  const heavy = add(0,{y:2.4,mass:4,air:true}), outside = add(0,{y:-2.41});
  const p = order('maelstrom');
  assert.equal(p.r,2.4);
  assert.equal(p.impact,1024);
  w.commands = [p];
  for (let i = 1019; i <= 1083; i++) {
    at(i);
    const count = Math.max(0,Math.floor((i-p.impact)/10)+1);
    assert.ok(Math.abs(u.x - Math.max(0,2.4-.75*count)) < 1e-6);
    assert.ok(Math.abs(heavy.y - (2.4-.375*count)) < 1e-6);
    assert.equal(p.doneTick,undefined);
  }
  assert.ok(u.hp>5000-p.power);
  at(1084);
  assert.equal(fixed.x,-2);
  assert.ok(Math.abs(u.x) < 1e-6);
  assert.equal(outside.hp,5000);
  assert.equal(u.hp,5000-p.power);
  assert.equal(fixed.hp,u.hp);
  assert.equal(heavy.hp,u.hp);
  assert.equal(p.doneTick,1084);
  at(1089);
  assert.equal(w.commands.length,0);
});

test('深海涡流每次重新锁定最近六人，已离圈者和攻城爱国者不参与', () => {
  const {w, add, at} = setup();
  const p = order('maelstrom');
  const golem = add(0,{golem:true});
  const units = Array.from({length:7}, (_,i) => add(.3*(i+1),{engineFixed:true}));
  w.commands = [p];
  at(p.impact);
  assert.deepEqual(p.actualHits,units.slice(0,6).map(u=>u.id));
  const previous = units[0].hp;
  units[0].x = 3;
  at(p.impact+10);
  assert.deepEqual(p.actualHits,units.slice(1).map(u=>u.id));
  assert.equal(units[0].hp,previous);
  assert.equal(golem.hp,5000);
});

test('真实逐帧指令队列，镜像输入逆序达成相同哈希，重包不重复结算', () => {
  const replay = reverse => {
    const { w, add } = setup();
    w.tick = 1000;
    const target = add();
    const actions = [order('arrow'), order('arrow'), order('freeze', 2)];
    for (const p of reverse ? actions.toReversed() : actions) w.enqueue(JSON.parse(JSON.stringify(p)));
    for (let i = 0; i < 29; i++) w.stepTick();
    assert.equal(target.hp, 5000 - actions[0].power);
    assert.equal(target.frozen, 30);
    assert.equal(w.lanes.storm.points, 18);
    return w.computeHash();
  };
  assert.equal(replay(false), replay(true));
});
