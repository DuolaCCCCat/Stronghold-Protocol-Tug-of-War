import test from 'node:test';
import assert from 'node:assert/strict';
import { Container, Graphics, Texture } from 'pixi.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { COMMANDERS } from '../shared/rb_commanders.js';
import { syncCommanderFx } from '../public/rb/CommanderNativeFx.js';
import { seatPose } from '../public/rb/CommanderSeats.js';
import { drawCommanderFx } from '../public/rb/CommanderFx.js';

// Keep the real Pixi 7 vector API and avoid creating an HTML canvas under Node.
function renderer(t) {
  const white = Object.getOwnPropertyDescriptor(Texture, 'WHITE');
  Object.defineProperty(Texture, 'WHITE', { value: Texture.EMPTY });
  t.after(() => Object.defineProperty(Texture, 'WHITE', white));
  class Label extends Container {
    anchor = { set() {} };
  }
  const bridge = { root: new Container(), P: { Graphics, Text: Label }, flight: 1 };
  const fog = { units: new Map(), point: () => true };
  const calls = [];
  const scene = { c: { lanes: { standard:true, core:20, end:28, tower:12, radius:3 },
    structuresBlue:{statue:{rangeTiles:6}} }, bridge, fog, batch: (...args) => calls.push(args) };
  const g = { self: { side: 'BLUE' }, world: { tick: 0 } };
  const pair = [0, 0];
  function screen(x, y, z) {
    assert.ok([x, y, z].every(Number.isFinite));
    pair[0] = 300 + x * 40;
    pair[1] = 240 + y * 32 - z * 16;
    return pair;
  }
  function draw(tick, rich = true, ending = false) {
    g.world.tick = tick;
    calls.length = 0;
    drawCommanderFx(scene, g, screen, () => 40, .5, rich, ending);
    return bridge.commandsFx;
  }
  return { g, fog, draw, calls };
}
function order(action) {
  const { r, delay } = action === 'barrier' ? { r:1.2, delay:19 } : Object.values(COMMANDERS).flatMap(v => v.skills).find(v => v.action === action);
  return { action, type: M.S2C_COMMAND, side: 'BLUE', x: 0, y: 0, r, tick: 10,
    triggerTick: 29, impact: 10 + delay };
}

test('指挥官瞄准与公开预警不依赖画质，无队列和回放时间跳转安全', t => {
  const { g, draw } = renderer(t);
  const fx = draw(1);
  assert.equal(fx.count, 0);
  const p = order('arrow');
  g.world.queue = [p];
  draw(9);
  assert.equal(fx.count, 0);
  draw(10, false);
  assert.equal(fx.count, 1);
  draw(10, true, true);
  assert.equal(fx.labels[0].visible, false);
  g.world.queue.length = 0;
  for (const action of ['arrow', 'spear', 'bomb', 'mine', 'freeze', 'cold', 'rally', 'barrier']) {
    const skill = order(action);
    g.world.commands = [];
    g.aimCommand = skill;
    draw(14, false);
    assert.ok(fx.ground.geometry.graphicsData.length);
    assert.equal(fx.count, 0);
    g.aimCommand = null;
    g.world.commands = [skill];
    draw(action === 'bomb' ? 28 : skill.impact - 1);
    assert.equal(fx.count, 1);
    draw(skill.impact);
    if (action !== 'barrier' && action !== 'cold') {
      skill.doneTick = skill.impact;
      if (action === 'bomb') skill.bombs = [{ x: 1, y: 2 }];
      draw(skill.impact + 2);
      assert.ok(fx.ground.geometry.graphicsData.length);
      draw(skill.impact + 5);
      assert.equal(fx.ground.geometry.graphicsData.length, 0);
    }
  }
  assert.equal(fx.labels.length, 1);
});

test('瞄准仅禁敌方出兵区，紫箭和霜星可选全场，投递来源与落点可在低画质下区分', t => {
  const {g,draw,fog} = renderer(t);
  g.currentOrder = order('spear');
  const fx = draw(10,false);
  const masked = fx.ground.geometry.graphicsData.length;
  g.currentOrder = order('arrow');
  draw(10,false);
  assert.ok(fx.ground.geometry.graphicsData.length < masked);
  g.currentOrder = order('freeze');
  draw(10,false);
  assert.ok(fx.ground.geometry.graphicsData.length < masked);
  g.currentOrder = order('relay');
  g.relayOrigin = {x:-4,y:0,ids:[10]};
  fog.units.set(10,{id:10,x:-4,y:0,side:'BLUE',focusUntil:101});
  g.aimCommand = {...order('relay'), x:-2, invalid:true};
  draw(10,false);
  assert.ok(fx.ground.geometry.graphicsData.length > masked);
  assert.ok(fx.over.geometry.graphicsData.length);
  g.currentOrder = g.aimCommand = g.relayOrigin = null;
  g.world.commands = [{...order('relay'),to:{x:-1,y:0}},order('hook'),order('denial'),order('maelstrom')];
  draw(25,false);
  assert.equal(fx.count,4);
  draw(36,false);
  assert.ok(fx.ground.geometry.graphicsData.length);
  draw(37,false,true);
  assert.equal(fx.ground.geometry.graphicsData.length,0);
});

test('挂弹不泄露迷雾内单位，战术点阻挡与地雷到期显示独立', t => {
  const { g, fog, draw, calls } = renderer(t);
  const bomb = { ...order('bomb'), carriers: [8, 9] };
  const mine = order('mine');
  g.world.commands = [bomb, mine, order('barrier')];
  const fx = draw(30);
  assert.ok(calls.some(([kind]) => kind === 'hex'));
  assert.equal(fx.count, 0);
  const v = { x: -2, y: 0, prevX: -3, id: 9, side: 'RED', commandRallyUntil: 58, commandColdUntil: 51 };
  fog.units.set(v.id, v);
  draw(32);
  assert.equal(fx.count, 1);
  assert.equal(fx.labels[0].x, 200);
  v.x = -1;
  draw(33);
  assert.equal(fx.labels[0].x, 220);
  fog.units.clear();
  mine.expired = true;
  g.world.commands = [mine];
  draw(36);
  assert.equal(fx.count, 0);
  assert.equal(fx.ground.geometry.graphicsData.length, 0);
  assert.equal(calls.length, 0);
});

function nativeRenderer() {
  const shots = [];
  const system = {
    active: true, tier: 'full',
    spawn(key, point, opts) {
      const handle = {
        key, point, opts, alive: true,
        kill() { this.alive = false; },
        place(next) { this.point = next; },
      };
      shots.push(handle);
      return handle;
    },
  };
  const battle = { official: { system } };
  const units = new Map();
  const scene = { plots: [{ cx: -4.1, cz: 12, originX: -7, originY: 8 }],
    bridge: { alpha: .5 }, fog: { units, point: () => true } };
  const world = { tick: 0, queue: [], commands: [] };
  const self = { side: 'BLUE', plotUnits: [] };
  const game = { world, self, slot: 0 };
  function draw(tick) {
    world.tick = tick;
    syncCommanderFx(battle, scene, game);
    return shots.filter(h => h.alive).map(h => h.key);
  }
  return { shots, world, self, draw, system, units, scene };
}

test('投递落点、屏障、命中牵引和涡流复用各自的本地技能特效', () => {
  const { world, units, draw, shots } = nativeRenderer();
  units.set(7,{id:7,x:-1,y:0,side:'RED'});
  world.commands = [
    {...order('relay'),doneTick:29,to:{x:-2,y:1}},
    {...order('hook'),doneTick:29,actualHits:[7]},order('denial'),order('maelstrom'),
  ];
  const start=draw(29);
  assert.ok(start.includes('kalts2_skill_03_range_01'));
  assert.ok(start.includes('glady_skill_01_hit'));
  assert.deepEqual(shots.find(h=>h.key==='kalts2_skill_03_teleport_end_01').point.pos.slice(0,2),[-12,-10]);
  assert.ok(draw(34).includes('glady_skill_03_range'));
  assert.deepEqual(draw(93),['glady_skill_03_range','glady_skill_03_range_02']);
  assert.deepEqual(draw(94),['glady_skill_03_range_03']);
  assert.deepEqual(draw(99),[]);
});

test('深海涡流按指令独立播放原生底纹、旋流和脉冲，不跟随隐藏目标，低画质留范围', t => {
  const {shots,world,draw,scene} = nativeRenderer();
  const p = {...order('maelstrom'),orderId:81,actualHits:[43]};
  world.commands = [p,{...p,orderId:82,side:'RED'}];
  scene.fog.point = () => false;
  scene.bridge.alpha = 1;
  assert.deepEqual(draw(33),[]);
  scene.bridge.alpha = .5;
  assert.equal(draw(34).length,6);
  draw(34);
  assert.equal(shots.length,6);
  assert.equal(draw(39).length,4);
  assert.equal(draw(44).length,6);
  assert.equal(shots.length,8);
  assert.ok(shots.every(h=>h.point.pos[0]===-10 && h.point.pos[1]===-9));
  scene.fxQuality = 'low';
  assert.deepEqual(draw(45),[]);
  const fx = renderer(t);
  fx.g.world.commands = [p];
  assert.ok(fx.draw(93,false).ground.geometry.graphicsData.length>0);
  assert.equal(seatPose(p,93).clip,'Skill_3_Loop');
  assert.equal(seatPose(p,94).clip,'Skill_3_End');
  assert.equal(seatPose(p,106),null);
});

test('OfficialFx | queue cloning, pause, projected bolt travel and single hit', () => {
  const { shots, world, draw } = nativeRenderer();
  const p = { ...order('arrow'), x: 3, y: -2, orderId: 7 };
  world.queue = [p];
  assert.deepEqual(draw(9), []);
  draw(10);
  assert.deepEqual(shots[0].point.pos.slice(0,2), [-7,-7]);
  for (let tick = 11; tick <= 28; tick++) draw(tick);
  world.queue = [];
  world.commands = [{ ...p }];
  draw(29);
  draw(29);
  assert.equal(shots.length, 1);
  draw(34);
  const trail = shots.find(h => h.key === 'faust_skill_01_trail');
  const x = trail.point.pos[0];
  draw(37);
  assert.ok(trail.point.pos[0] > x);
  world.commands[0].doneTick = 39;
  assert.deepEqual(draw(39), ['faust_skill_01_hit']);
  assert.equal(shots.at(-1).point.rootScale, .36);
  assert.deepEqual(draw(44), []);
});

test('OfficialFx | six-second cold, cover, rally, bomb carrier fog and teardown', () => {
  const { system, units, world, draw, shots } = nativeRenderer();
  const bomb = { ...order('bomb'), carriers: [1] };
  world.commands = [bomb, order('cold'), order('barrier'), order('mine')];
  const start = draw(29);
  assert.ok(start.includes('frstar2_skill_02_range'));
  assert.ok(start.includes('closur_skill_01_shied_01'));
  assert.ok(!start.includes('cqbw_skill_03_buff'));
  units.set(1, { id: 1, side: 'RED', x: 3, prevX: 2, y: 4, commandRallyUntil: 89 });
  const visible = draw(30);
  assert.ok(visible.includes('patrt_buff_01_start'));
  assert.deepEqual(shots.find(h => h.key === 'cqbw_skill_03_buff').point.pos, [-7.5,-13,-.55]);
  units.clear();
  const hidden = draw(31);
  assert.ok(!hidden.includes('cqbw_skill_03_buff') && !hidden.includes('patrt_buff_01_start'));
  bomb.doneTick = bomb.impact;
  bomb.bombs = [{ x: 2, y: 3 }];
  assert.ok(draw(bomb.impact).includes('cqbw_skill_03_hit'));
  assert.ok(draw(88).includes('frostd_buff_01_range'));
  assert.deepEqual(draw(89), ['cqbw_skill_02_buff']);
  system.active = false;
  assert.deepEqual(draw(90), []);
  system.active = true;
  assert.deepEqual(draw(91), ['cqbw_skill_02_buff']);
  world.finale = {};
  assert.deepEqual(draw(92), []);
});

test('OfficialFx | private confirmation distinguishes pay from cover and aim from arrow', () => {
  for (const [commander, cost, key] of [['closure',40,'closur_skill_02_buff_01'],
    ['faust',30,'faust_attack_01_start'], ['faust',20,null], ['closure',25,null]]) {
    const { self, draw } = nativeRenderer();
    Object.assign(self, { commander, plotUnits: [{ id: 7, col: 1, row: 2 }], calibration: { id: 7 } });
    draw(449);
    self.energy = { tick: 450, sp: 40-cost };
    assert.deepEqual(draw(450), key ? [key] : []);
    assert.deepEqual(draw(462), []);
  }
});
