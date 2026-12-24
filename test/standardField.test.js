import assert from 'node:assert/strict';
import test from 'node:test';
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { damage } from '../server/sim_rb/traits.js';
import { landWave } from '../server/sim_rb/laneMarch.js';
import { advanceStandard } from '../server/sim_rb/standardField.js';
import { standardRow } from '../shared/rb_standardFormation.js';

const { c: base, units } = library.get();
const config = standardConfig(base, 2, 77, units);
const ids = ['enemy_1002_nsabr', 'enemy_1006_shield', 'enemy_1003_ncbow',
  'enemy_1011_wizard', 'enemy_10088_hlsnip_2', 'rb_op_wisdel', 'enemy_1020_obsv', 'enemy_1019_jshoot'];
const defs = ids.map((id) => units.find((u) => u.id === id));
const arena = () => new RbWorld(structuredClone(config), { defs });
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
function unit(w, side, n, x, y, props = {}) {
  const slot = side === 'BLUE' ? 0 : w.c.rules.slotSpan;
  w.spawn({ side, slot, ownerId: slot + 1, buffs, spawns: [{
    unitId: ids[n], x, y, lane: 'mid', task: 'main', cardId: w.all.length, deployed: w.tick, slot,
  }] });
  return Object.assign(w.all.at(-1), props);
}
function ticks(w, n) {
  for (let i = 0; i < n; i++) w.stepTick();
}
const endurance = { hp: 100000, maxHp: 100000 };
const dummy = { ...endurance, speed: 0, atk: 0 };
const turret = (w) => w.all.find((u) => u.kind === 'statue' && u.side === 'RED');

test('standard | fixed eight-row formation, both seats on both sides, one live VI and one live clone per mark', () => {
  const w = arena();
  const packets = [];
  for (const side of ['BLUE', 'RED']) {
    for (const i of [0, 1]) {
      const slot = (side === 'BLUE' ? 0 : w.c.rules.slotSpan) + i;
      const card = (row, col, n) => ({ unitId: ids[n], row, col, slot, cardId: col * 8 + row + 1,
        task: 'main', lane: 'mid' });
      packets.push({ buffs, side, slot, ownerId: slot + 1, spawns: [
        ...Array.from({ length: 8 }, (_, row) => card(row, 5, i === 0 ? 2 : 1)),
        card(3, 0, 5), { ...card(0, 5, 0), extra: true, reinforcement: 0 },
        { ...card(7, 5, 0), extra: true, reinforcement: 1 },
      ] });
    }
  }
  const deal = () => landWave(w, { seats: structuredClone(packets) });
  deal();
  const troops = w.all.filter((u) => !u.kind);
  assert.equal(troops.length, 44);
  for (const u of troops) {
    assert.equal(u.y, standardRow(u.row));
    assert.ok(Math.abs(u.x) > w.c.lanes.core && Math.abs(u.x) < w.c.lanes.end);
    if (u.col === 5 && !u.extra && u.melee) {
      const ally = troops.find((v) => v.side === u.side && v.col === 5 && v.row === u.row && !v.extra && !v.melee);
      assert.ok(Math.abs(u.x) < Math.abs(ally.x));
    }
  }
  ticks(w, 20);
  // Faster members can slip past allies, but should stay in the same rank.
  for (const u of troops) {
    assert.equal(u.lateral, standardRow(u.row));
    assert.ok(Math.abs(u.y - u.lateral) < 0.75, [u.row, u.y, u.lateral].join('/'));
  }
  deal();
  assert.equal(w.all.filter((u) => u.extra).length, 8);
  assert.equal(w.all.filter((u) => u.tier === 6).length, 4);
  const old = w.all.find((u) => u.extra && u.reinforcement === 1 && u.slot === 0);
  old.hp = 0;
  deal();
  const current = w.all.filter((u) => u.extra && u.slot === 0 && u.hp > 0);
  assert.equal(current.length, 2);
  assert.ok(current.some((u) => u.reinforcement === 1 && u.id !== old.id));
});

test('标准房 · 中圈外的侦察兵在 3.3 格内使隐形弩手可被锁定，离开范围恢复隐匿', () => {
  for (const side of ['BLUE','RED']) {
    const w = arena(), sign = side === 'BLUE' ? 1 : -1;
    const enemy = unit(w,side === 'BLUE'?'RED':'BLUE',7,sign*1.5,4.5,dummy);
    const scout = unit(w,side,6,-sign*2.5,4.5,dummy);
    const shooter = unit(w,side,4,-sign*2.5,4,{...endurance,speed:0});
    let shots = 0;
    w.onLaunch = (u,v) => { if (u===shooter && v===enemy) shots++; };
    ticks(w,20);
    assert.ok(!enemy.spotted && !enemy.visible);
    assert.equal(shots,0);
    scout.x = -sign*1.5;
    ticks(w,40);
    assert.ok(!enemy.spotted && enemy.visible && shots>0);
    scout.x = -sign*2.5;
    ticks(w,enemy.hideDelay+2);
    assert.equal(enemy.visible,false);
  }
});

test('射程校准只扩展正向对兵射程，标记两侧互为镜像', () => {
  for (const side of ['BLUE','RED']) {
    const sign = side === 'BLUE' ? 1 : -1;
    for (const [extra,y,calibrated,hit] of [[.4,0,false,false],[.4,0,true,true],[.55,0,true,false],[.4,2.5,true,false]]) {
      const w = arena();
      const archer = unit(w, side, 2, -2*sign, 0, { speed:0, contactTick:null, calibrated });
      const target = unit(w, sign > 0 ? 'RED' : 'BLUE', 0, sign * (archer.range + extra - 2), y, dummy);
      ticks(w,10);
      assert.equal(archer.targetId === target.id,hit);
      assert.equal(archer.contactTick === 1,hit);
    }
    const w = arena();
    const tower = w.all.find(u => u.kind === 'statue' && u.side !== side);
    const archer = unit(w, side, 2, 0, 0, { speed:0, contactTick:null, calibrated:true });
    archer.x = tower.x - sign * (archer.range + .25);
    ticks(w,5);
    assert.notEqual(archer.targetId,tower.id);
  }
});

test('射程校准令 7 格远程在新增半格内完成前摇、发射并扣血，超距或未标记不生效', () => {
  for (const sign of [1,-1]) for (const [gap,marked,hit] of [[7.4,true,true],[7.51,true,false],[7.4,false,false]]) {
    const w = arena();
    const u = unit(w,sign>0?'BLUE':'RED',2,-sign*3.5,0,{
      speed:0, range:7, calibrated:marked, windupTicks:5, contactTick:null
    });
    const v = unit(w,sign>0?'RED':'BLUE',0,sign*(gap-3.5),0,dummy);
    ticks(w,1);
    if (hit) assert.ok(w.attacks.some(a=>a.source===u.id && a.target===v.id && a.release>w.tick));
    ticks(w,32);
    assert.equal(v.hp < v.maxHp,hit);
  }
});

test('同嘲讽优先正面，高嘲讽可跨排，单独的侧翼目标能直接触发接敌并被集火', () => {
  for (const sign of [1,-1]) {
    const w=arena(), side=sign>0?'BLUE':'RED', other=sign>0?'RED':'BLUE';
    const archer=unit(w,side,2,-sign,-.75,{range:5,contactTick:null});
    const flank=unit(w,other,0,-.5*sign,2.25,dummy);
    ticks(w,1);
    assert.equal(archer.contactTick,1);
    assert.equal(archer.targetId,flank.id);
    assert.equal(archer.y,-.75);
    const front=unit(w,other,0,3*sign,-.75,dummy);
    for (const [taunt,focusUntil,expected] of [[0,0,front],[1,0,flank],[0,99,flank]]) {
      Object.assign(flank,{taunt,focusUntil});
      archer.cd=0;
      ticks(w,1);
      assert.equal(archer.targetId,expected.id);
    }
    flank.focusUntil=0;
    w.c.lanes.strip=false;
    archer.cd=0;
    ticks(w,1);
    assert.equal(archer.targetId,flank.id);
  }
});

test('标准远程可跨排攻击，超距不命中，对位前排仍能保护后排', () => {
  function hit(row, targetRow) {
    const w = arena();
    const archer = unit(w, 'BLUE', 4, -1, standardRow(row));
    const target = unit(w, 'RED', 0, 1.5, standardRow(targetRow), dummy);
    ticks(w, 1);
    return archer.targetId === target.id;
  }
  assert.equal(hit(3, 3), true);
  assert.equal(hit(3, 7), true);
  assert.equal(hit(6, 7), true);
  assert.equal(hit(6, 3), true);
  assert.equal(hit(7, 0), false);
  function cover(row) {
    const w = arena();
    const archer = unit(w, 'BLUE', 2, -1, 3.75, endurance);
    const attacker = unit(w, 'RED', 0, 4, 5.25, endurance);
    unit(w, 'BLUE', 1, -0.2, standardRow(row), endurance);
    let exposed = false, shots = 0;
    w.onLaunch = (u, v) => {
      if (u === archer && !exposed) shots++;
      if (u === attacker && v === archer) exposed = true;
    };
    ticks(w, 140);
    return shots;
  }
  assert.ok(cover(6) > cover(3));
});

test('standard | self-defence, delayed turn, two independent back hits, heavy damage, wind-up and turn lock', () => {
  function scene() {
    const w = arena();
    const archer = unit(w, 'BLUE', 2, -1, 0, { hp: 5000, maxHp: 5000 });
    const front = unit(w, 'RED', 0, 1, 0, dummy);
    const back = unit(w, 'RED', 0, -3, 0, dummy);
    const hit = (source, atk, attackTick) => {
      source.atk = atk;
      archer.operatorTick = w.tick;
      damage(source, archer, w.c, 1, 'TRUE', false, source, source, attackTick);
      source.atk = 0;
    };
    return { w, archer, front, back, hit };
  }
  {
    const { w, archer, front, back } = scene();
    front.hp = 0;
    back.x = -2.25;
    ticks(w, 1);
    assert.equal(archer.targetId, back.id);
    assert.equal(archer.fieldTurn, undefined);
  }
  {
    const { w, archer, front, back } = scene();
    front.hp = 0;
    ticks(w, 4);
    assert.equal(archer.shot, undefined);
    ticks(w, 1);
    assert.equal(archer.targetId, back.id);
  }
  for (const mode of ['two', 'heavy', 'volley', 'dot']) {
    const { w, archer, front, back, hit } = scene();
    hit(back, mode === 'heavy' ? 950 : 100, 0);
    if (mode !== 'heavy') hit(back, 100, mode === 'two' ? 1 : mode === 'volley' ? 0 : undefined);
    ticks(w, 1);
    const reverse = mode === 'two' || mode === 'heavy';
    assert.equal(archer.targetId, reverse ? back.id : front.id);
    if (reverse) {
      hit(front, 950, 2);
      ticks(w, 10);
      assert.equal(archer.fieldTurn.sign, -1);
      back.hp = 0;
      ticks(w, 1);
      assert.equal(archer.fieldTurn.sign, 1);
    }
  }
  const { w, archer, back, hit } = scene();
  ticks(w, 1);
  hit(back, 1000, 0);
  archer.windupTicks = 4;
  ticks(w, 3);
  assert.equal(archer.fieldTurn, undefined);
  ticks(w, 1);
  assert.equal(archer.fieldTurn.sign, -1);
});

test('standard | blocked lateral intent detours before yielding, pressure never grants extra reach', () => {
  const u = { x: 1, y: 0, side: 'BLUE', radius: 0.4, range: 4, targetId: 2 };
  const goal = { id: 2, x: 1, y: 5, side: 'RED', hp: 1000, radius: 0.4 };
  const blocker = { ...u, y: 0.85, hp: 1000 };
  for (let t = 0; t <= 15; t++) {
    u.operatorTick = t;
    advanceStandard(u, goal, [u, blocker, goal], 0.12);
    if (t === 0) assert.equal(u.dx, 0);
    if (t === 5) assert.ok(u.dx > 0);
  }
  assert.equal(u.blockedBy, 'ally');
  assert.equal(u.yields, 1);
  assert.equal(u.targetId, null);
  assert.ok(u.dx < 0);
  const w = arena();
  const archer = unit(w, 'BLUE', 2, 0.5, -2, endurance);
  unit(w, 'RED', 0, 1, 2.25, dummy);
  for (const x of [0.5, -0.5, 1.5]) unit(w, 'BLUE', 1, x, -1.05, dummy);
  for (let i = 0; i < 80 && !archer.shot; i++) w.stepTick();
  assert.ok(archer.shot);
  assert.ok((archer.prevX-1)**2 + (archer.prevY-2.25)**2 <= archer.range**2);
});

test('分散的五名射手沿原排开火，不为同一目标向中线靠拢', () => {
  for(const sign of [1,-1]) for (const x of [0,6]) {
    const w=arena(), rows=[-3,-1.5,0,1.5,3];
    const group=rows.map(y=>unit(w,sign>0?'BLUE':'RED',2,sign*(x-9),y,{speed:1,range:5}));
    const target=unit(w,sign>0?'RED':'BLUE',0,sign*x,0,dummy);
    const hits=new Map();
    w.onLaunch=(u,v)=>{ if(v===target && !hits.has(u.id)) hits.set(u.id,w.tick); };
    ticks(w,65);
    assert.equal(hits.size,5);
    assert.deepEqual(group.map(u=>u.y),rows);
    for(const u of group)
      assert.equal(group.filter(v=>(u.x-v.x)**2+(u.y-v.y)**2<=1.5**2).length,1);
  }
});

test('standard | outside ranks approach an intact tower and cannot hit the core first', () => {
  for (const y of [-5.25, 5.25]) {
    const w = arena();
    const archer = unit(w, 'BLUE', 2, -20, y, endurance);
    const tower = turret(w);
    const core = w.all.find((v) => v.kind === 'boss' && v.side === 'RED');
    ticks(w, 168);
    assert.equal(archer.y, y);
    ticks(w, 150);
    assert.ok(archer.shot);
    assert.ok(archer.hp < archer.maxHp);
    assert.ok(tower.hp < tower.maxHp);
    assert.equal(core.hp, core.maxHp);
  }
});

test('standard | tower and long-range archer acquire at six tiles centre-to-centre only', () => {
  const w = arena();
  const tower = turret(w);
  const archer = unit(w, 'BLUE', 4, 3, 0, { ...endurance, speed: 0 });
  ticks(w, 10);
  assert.equal(tower.shot, undefined);
  assert.equal(archer.shot, undefined);
  archer.x = tower.x - 6.01;
  ticks(w, 5);
  assert.equal(tower.shot, undefined);
  assert.equal(archer.shot, undefined);
  archer.x = tower.x - 6;
  ticks(w, 10);
  assert.equal(tower.shot, 16);
  assert.equal(archer.shot, 16);
  assert.ok(tower.hp < tower.maxHp);
  assert.ok(archer.hp < archer.maxHp);
});

test('standard | every third burst selects at most two distinct troops near its primary, never Patriot', () => {
  for (const sweep of [false, true]) {
    const w = arena();
    w.c.lanes.sweep = sweep;
    const tower = turret(w);
    const lead = unit(w, 'BLUE', 0, 7, 0, { ...dummy, taunt: 2 });
    const left = unit(w, 'BLUE', 0, 7, -1, dummy);
    const right = unit(w, 'BLUE', 0, 7, 1, dummy);
    const far = unit(w, 'BLUE', 0, 7, 2, dummy);
    const patriot = unit(w, 'BLUE', 0, 6, 0, { ...dummy, golem: true });
    const fired = [];
    w.onLaunch = (u, v, kind, a) => { if (u === tower) fired.push([v.id, a.scale]); };
    ticks(w, 35);
    assert.equal(fired.filter(([id]) => id === lead.id).length, 3);
    assert.equal(fired.length, sweep ? 5 : 3);
    for (const v of [left, right]) assert.equal(fired.some(([id, k]) => id === v.id && k === 0.5), sweep);
    assert.equal(far.hp, far.maxHp);
    assert.equal(patriot.hp, patriot.maxHp);
  }
});

test('standard | late scaling applies to building hits only and excludes siege actor', () => {
  const w = arena();
  const normal = unit(w, 'BLUE', 0, 8, 0, { atk: 1000 });
  const tower = turret(w);
  const guard = unit(w, 'RED', 0, 9, 0, dummy);
  function hit(tick, target = tower) {
    target.operatorTick = tick;
    return damage(normal, target, w.c, 1, 'TRUE');
  }
  assert.equal(hit(10799), 1000);
  assert.equal(hit(10800), 1050);
  assert.equal(hit(11100), 1100);
  assert.equal(hit(14999), 1500);
  assert.equal(hit(14999, guard), 1000);
  normal.golem = true;
  normal.siegeFactor = 2;
  normal.siegeStats = { buildings: 0 };
  assert.equal(hit(14999), 2000);
});
