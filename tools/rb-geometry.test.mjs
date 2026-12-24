import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { standardConfig } from '../shared/rb_threeLane.js';
import { measureModel, readSkeleton } from './rb-geometry.mjs';
import { originals } from './rb-sources.mjs';
import { skinPoint, unitPoint } from '../public/js/render/vfx/mounts.js';
import { modelScale, plotScale } from '../public/rb/modelGeometry.js';
import { combatPose } from '../public/rb/skillPose.js';
import { damage } from '../server/sim_rb/traits.js';
import { applyElement } from '../server/sim_rb/element.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { COLORS } from '../public/js/render/style.js';
import { settingsStore, updateSettings } from '../public/js/ui/settingsStore.js';
import { separate } from '../server/sim_rb/collision.js';
import * as T from 'three';
import { FogOfWar, fogOverlay, fxFogFilter, fadeGroundFx } from '../public/rb/fogOfWar.js';
import { commanderSeats, cameraFrame, inspectPlot, layoutPlots } from '../public/rb/plotLayout.js';
import { AdaptiveFx } from '../public/rb/fxLod.js';

const require = createRequire(import.meta.url);
const units = require('../data/rb_units_all.json');
const c = require('../data/rb_config.json');
const unit = (id) => units.find((u) => u.id === id);
const samples = {
  enemy_1025_reveng: [0.963, 1],
  enemy_1005_yokai_3: [0.5926, 1],
  enemy_1112_emppnt: [0.7037, 1.263],
  enemy_1112_emppnt_2: [0.7037, 1.263],
  enemy_1305_mhslim_2: [1, 1],
  enemy_10018_sgrobh: [1, 1],
  enemy_1158_divman: [0.8519, 1],
  enemy_1050_lslime: [1, 1],
};

// Exercise the bridge's actual draw code, Pixi transforms, Spine 3.8 clips and
// atlas attachments. No GL context needed to check the raster edges.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '/vendor/three.module.js') return next('three', context);
    if (specifier === './Sound.js')
      return { shortCircuit: true, url: 'data:text/javascript,export const audio={},sound=()=>{}' };
    if (specifier.startsWith('/js/')) return next(new URL('../public' + specifier, import.meta.url).href, context);
    if (specifier.startsWith('/shared/')) return next(new URL('..' + specifier, import.meta.url).href, context);
    return next(specifier, context);
  },
});
const { deathClips, DEATH_CAP, Spine3DBridge } = await import('../public/rb/Spine3DBridge.js');
const { BattleFx, boneOffset, healLabel, shieldTint, shieldPrefab, drawFirewalls } = await import('../public/rb/BattleFx.js');
const { RbAttackFx, PROJECTILES, attackKind, hasAttackFx } = await import('../public/rb/attackFx.js');
const { RbWiring, attackInfo } = await import('../public/rb/officialAttackFx.js');
const { facilities, facilityGeometry, lightDeck } = await import('../public/rb/facilityModel.js');
const { RbScene3D } = await import('../public/rb/RbScene3D.js');
const { buildTerrain, benchGeometry, BENCH_TOP } = await import('../public/rb/RbTerrain.js');
const { cityGeometry, BORE } = await import('../public/rb/CityGeometry.js');
const { loadCityDeck } = await import('../public/rb/CityDeck.js');
hooks.deregister();

test('city panels retain source UV0 and indexed bevels when swept or mirrored', () => {
  const mesh = { xyz: [-.5,.15,0,-.49,.16,0,-.49,.16,1], extent: [1,.16,1],
    uv: [.03,.11,.04,.1,.04,.7], faces: [0,1,2] };
  const kit = { city: new T.Texture(), emission: new T.Texture(), parts: { 695: mesh, 494: mesh } };
  const g = cityGeometry(kit);
  g.tile(1,2,0,[1,1,1],null);
  g.panel(494,[1,1,1],(x,h,z) => [-x,h,z],null,0,true);
  const { geometry, material } = g.build().getObjectByName('city-deck');
  assert.equal(material.map, kit.city);
  assert.deepEqual(geometry.attributes.uv.array, Float32Array.from([...mesh.uv,...mesh.uv]));
  assert.deepEqual([...geometry.index.array], [0,1,2,3,5,4]);
  assert.ok(geometry.attributes.position.getY(0) < 0);
  assert.equal(geometry.attributes.position.getY(1), 0);
  assert.ok(geometry.attributes.color.getX(0) < geometry.attributes.color.getX(1));
  assert.equal(geometry.attributes.slab.count,geometry.attributes.position.count);
});

test('standard shoulder fissures retain flat pavement, UV0 and lighting with no extra faces', async t => {
  const flat = { xyz: [-.49,.15,-.49, -.49,.15,.49, .49,.15,.49, .49,.15,-.49],
    extent: [1,.15,1], uv: [.1,.9,.1,.8,.2,.8,.2,.9], faces: [0,1,2,0,2,3] };
  const parts = { 695: flat, 494: flat, 158: flat, 19: flat };
  t.mock.method(globalThis,'fetch',async () => new Response(JSON.stringify(parts)));
  t.mock.method(T.TextureLoader.prototype,'loadAsync',async () => new T.Texture());
  const config = standardConfig(c,2,77,units);
  const plots = layoutPlots(config.map.plot).filter(p => !p.inactive);
  const build = async () => (await loadCityDeck(plots,-1,config)).getObjectByName('city-deck').geometry;
  const plain = await build();
  for (const id of [503,530,734]) parts[id] = { ...flat, uv: flat.uv.map(v => v*.5) };
  const marked = await build();
  for (const key of ['position','normal','uv','color','boundary','slab'])
    assert.deepEqual(marked.attributes[key].array,plain.attributes[key].array,key);
  assert.deepEqual(marked.index.array,plain.index.array);
  const { position, crack } = marked.attributes;
  const cells = new Set();
  for (let i = 0; i < crack.count; i++) if (crack.getX(i)) {
    assert.equal(position.getY(i),0);
    cells.add([Math.floor(position.getX(i)),Math.floor(position.getZ(i))].join(','));
  }
  assert.deepEqual([...cells],['-10,-6','-9,-6','16,5']);
});

test('uncached city keeps pavement through the corners of the circular opening', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  const config = standardConfig(c,2,77,units);
  const plots = layoutPlots(config.map.plot).filter(p => !p.inactive);
  const root = await loadCityDeck(plots,-1,config);
  assert.equal(root.userData.localCity, false);
  assert.equal(root.getObjectByName('overhead-cast'), undefined);
  for (const { x,z,level } of commanderSeats(plots)) {
    const down = new T.Raycaster(new T.Vector3(x,2,z),new T.Vector3(0,-1,0));
    const hit = down.intersectObject(root.getObjectByName('frames'))[0];
    assert.ok(Math.abs(hit.point.y-level) < 1e-5);
  }
  const { geometry, material } = root.getObjectByName('city-deck');
  assert.equal(material.map, null);
  const { position, boundary } = geometry.attributes;
  assert.equal(position.count, boundary.count);
  // A square recess would remove the panels hit by these four rays.
  const ray = new T.Raycaster();
  for (const x of [-1.6,1.6]) for (const z of [-1.6,1.6]) {
    ray.set(new T.Vector3(x,1,z), new T.Vector3(0,-1,0));
    assert.ok(ray.intersectObject(root.getObjectByName('city-deck')).length);
  }
  const shader = { uniforms: {}, vertexShader: T.ShaderLib.standard.vertexShader,
    fragmentShader: T.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.cityBore.value, BORE);
  assert.match(shader.fragmentShader, /radius < cityBore/);
});

test('RB 三种扩距技能的光圈直径与实际射程同步，在技能结束时消失', () => {
  for (const [type, radius] of [['mostma', 5.5], ['aglna2', 7.5], ['closur', 8]]) {
    const unit = units.find((u) => u.casting?.type === type);
    const u = { ...unit, range: unit.range + unit.casting.rangeBonus, x: 2, y: 3, effectAt: 4, castUntil: 10 };
    const draws = [];
    const scene = { fog: { point: () => true }, batch: (...args) => draws.push(args.slice(0, 6)) };
    for (const tick of [3, 4, 10]) RbScene3D.prototype.effects.call(scene, u, tick, 0, () => true, true);
    assert.deepEqual(draws, [['range', 2, 3, 2 * radius, 1, 2 * radius]]);
  }
});

test('扩距圈保持射程，8 格处宽 0.048 格，双边渐隐并裁到走廊内', () => {
  const scene = { c, batches: {}, scene: new T.Scene(), temp: new T.Object3D(), tint: new T.Color() };
  for (const radius of [8, 7.5, 5.5])
    RbScene3D.prototype.batch.call(scene, 'range', 2, 3, radius * 2, 1, radius * 2, 0xff9944, 0.12, false);
  const [mesh] = scene.scene.children;
  RbScene3D.prototype.batch.call(scene, 'ring', 2, 3, 12, 1, 12, 0xff9944, 0.12, false);
  assert.equal(mesh.count, 4);
  const { material: m, geometry: g } = mesh;
  assert.ok(m.vertexColors && m.transparent && !m.depthWrite);
  assert.equal(m.opacity, 0.24);
  assert.ok(Math.abs((g.parameters.outerRadius - g.parameters.innerRadius) * 16 - 0.048) < 1e-6);
  const colors = g.getAttribute('color');
  assert.deepEqual([0, 129, 258].map((i) => colors.getW(i)), [0, 1, 0]);
  for (const z of [-8, -7, 0, 7, 8])
    assert.equal(m.clippingPlanes.every((p) => p.distanceToPoint(new T.Vector3(0, 0, z)) >= 0), Math.abs(z) <= 7);
});

test('RB builds all six permanent plates and decks for either side before any player joins', async (t) => {
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => new T.Texture());
  const plots = layoutPlots(c.map.plot);
  const plates = [];
  RbScene3D.prototype.build.call({ plots, plate: (...args) => plates.push(args), batch() {} });
  assert.deepEqual(plates, [[0, 0, 96, 14], ...plots.map((p) => [p.cx, p.cz, 12, 8])]);
  for (const flip of [false, true]) {
    const scene = new T.Scene();
    const allied = plots.filter((p) => p.flip === flip);
    await buildTerrain(scene, allied, plots.filter((p) => p.flip !== flip));
    assert.equal(scene.children.length, 10);
    const mesh = scene.children.map((child) => child.geometry);
    for (const geo of mesh) {
      assert.equal(geo.groups.length, 0);
      assert.ok(geo.index.array.every((n) => n < geo.attributes.position.count));
      for (const a of Object.values(geo.attributes)) assert.ok(a.array.every(Number.isFinite));
    }
    const geo = mesh[0], pos = geo.attributes.position;
    const cells = new Set();
    for (let i = 0; i < Math.min(geo.drawRange.count, geo.index.count); i += 6) {
      const v = geo.index.getX(i);
      if (Math.abs(pos.getY(v) - 0.005) < 1e-6) cells.add(pos.getX(v) + ',' + (pos.getZ(v) - 1));
    }
    for (const p of plots) for (let i = 0; i < p.width; i++) for (let j = 0; j < p.rows; j++)
      assert.ok(cells.has((p.left + i) + ',' + (p.originY + j)), p.slot);
  }
});
const P = { ...require('pixi.js'), spine: require('@pixi-spine/runtime-3.8') };
// The bridge and Spine's clipping masks use separate Pixi packages in Node.
// Both need a canvas-free Texture.WHITE for geometry-only tests.
const core = require('@pixi/core');
P.Texture = { WHITE: P.Texture.EMPTY };
Object.defineProperty(core.Texture, 'WHITE', { value: core.Texture.EMPTY, configurable: true });
core.settings.ADAPTER.createCanvas = () => ({ getContext: () => null });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
function bridge(d) {
  const data = new Map([...new Set([d.skel, d.move].filter(Boolean))].map((s) => [s, readSkeleton(s)]));
  return Object.assign(Object.create(Spine3DBridge.prototype), {
    P, data, ready:true, pending:new Set(), failed:new Map(), actors: new Map(), poses: new Map(), frame: 0, tick: 10, root: new P.Container(),
    elementGaugeMax: c.sim.elementGaugeMax,
    bars: {
      beginFill() { return this; },
      drawRect(x, y) { this.top = y; return this; },
      endFill() { return this; },
    },
    renderer: {
      render(sprite, { renderTexture: t }) {
        const b = sprite.getBounds();
        assert.ok(b.x >= 2 && b.y >= 2 && b.right <= t.width - 2 && b.bottom <= t.height - 2,
          d.id + ' ' + JSON.stringify(b) + ' in ' + t.width + 'x' + t.height);
        this.raster = sprite;
      },
    },
  });
}
function draw(b, d, count, state = {}, flip = false) {
  b.frame++;
  assert.ok(b.draw(1, d, { ...d, hp: 1, maxHp: 2, ...state }, 128, 256, 80, flip, 1 / 24, count));
  const { sprite, shared } = b.actors.get(1);
  assert.equal(shared, count > 120);
  near(b.bars.top + 3, 256 - 4 - 80 * d.visualHeight);
  const raster = shared ? b.renderer.raster : null;
  if (shared) {
    near(sprite.pivot.x, raster.x);
    near(sprite.pivot.y, raster.y);
  }
  return [sprite.scale.x * (raster?.scale.x ?? 1), sprite.scale.y * (raster?.scale.y ?? 1), sprite.y];
}

test('地面备战模型以鞋底对齐平台，武器下垂不抬高模型，行军及空中单位仍使用原基准', () => {
  const corrected = units.filter(u => u.plotBase != null);
  assert.ok(corrected.length > 1);
  for (const d of corrected) {
    assert.notEqual(d.roleGroup, 'AIR');
    assert.ok(Math.abs(d.plotBase) <= 0.06 && d.visualBase - d.plotBase > 0.0399, d.id);
  }
  for (const id of ['enemy_2006_flsnip', 'enemy_7012_wilder']) {
    const d = unit(id), b = bridge(d);
    assert.ok(d.visualBase - d.plotBase > 0.2);
    for (const count of [1, 210]) for (const plot of [true, false]) {
      b.frame++;
      assert.ok(b.draw(1, d, d, 128, 256, 80, true, 0, count, null, plot));
      near(b.actors.get(1).sprite.y, 256 - 80 * (plot ? d.plotBase : d.visualBase));
    }
  }
});

test('全池地面棋子的骨骼弹道发射点高于地面', () => {
  const idx = require('../public/assets/local/fx/index.json');
  const checked = new Set(), low = [];
  for (const d of units.filter(d => d.eligible && !d.air && d.roleGroup !== 'AIR')) {
    const def = idx.units[d.modelId] ?? idx.units[d.modelId?.replace(/_\d+$/, '')];
    const skin = idx.skins[def?.skin];
    if (!skinPoint(skin, 'muzzle', false)?.bones) continue;
    const b = bridge(d);
    b.fx = { official: { wiring: { idx } } };
    const u = { ...d, tick: 12, shot: 10, interval: 16, cd: 14, hp: 1, maxHp: 1 };
    b.frame++;
    assert.ok(b.draw(1, d, u, 128, 256, 80, false, 0, 1), d.id);
    const view = { unit: u, facing: 1, launchOffset: b.actors.get(1).launchOffset,
      _headTiles: d.visualHeight, boneOffset };
    const point = unitPoint(skin, 'muzzle', { x: 10, y: 9, z: 0, view, tilt: 30 });
    if (!(point[2] < -0.04)) low.push(d.id);
    checked.add(d.id);
  }
  assert.ok(checked.has('enemy_10099_crvln') && checked.has('rb_op_logos'));
  assert.deepEqual(low, [], checked.size + ' / ' + low.join(', '));
});

test('弹道发射点跟随反派阵营角色和逻各斯 S3 的真实骨骼，左右镜像与人群烘焙一致', () => {
  const idx = require('../public/assets/local/fx/index.json');
  for (const id of ['enemy_10099_crvln', 'rb_op_logos']) {
    const d = unit(id), b = bridge(d), skill = !!d.charId;
    const skin = idx.skins[idx.units[d.modelId].skin];
    b.fx = { official: { wiring: { idx } } };
    for (const count of [1, 150, 210]) for (const flip of [false, true]) {
      const u = { ...d, id: 1, tick: 12, shot: 10, interval: 16, cd: 14, hp: 1, maxHp: 1 };
      if (skill) Object.assign(u, { castStart: 4, effectAt: 9, skillShot: 10, castUntil: 300, poseUntil: 305 });
      const pose = combatPose(u, u.tick);
      if (skill) assert.equal(pose.clip, 'Skill_3_Attack');
      b.frame++;
      assert.ok(b.draw(1, d, u, 128, 256, 80, flip, 0, count, pose));
      const actor = b.actors.get(1);
      const view = { unit: u, facing: flip ? -1 : 1, launchOffset: actor.launchOffset,
        _headTiles: d.visualHeight, boneOffset };
      const xyz = unitPoint(skin, 'muzzle', { x: 10, y: 9, z: 0, left: flip, view, tilt: 30 });
      const up = -xyz[2] * 2;
      assert.ok(Math.abs(up - 0.86) < 0.04, id + '/' + count + '/' + up);
      near(xyz[1], up * Math.cos(Math.PI / 6));
      assert.ok(Math.abs(xyz[0] - view.facing * (skill ? 0.3375 : 0.4982)) < 0.005);
      if (!skill && count > 200) assert.ok(actor.shared && b.bakers.size);
      view.launchOffset = { ...actor.launchOffset, up: -0.3 };
      assert.ok(unitPoint(skin, 'muzzle', { x: 10, y: 9, z: 0, view })[2] < -0.2);
    }
  }
});

test('行军和待机跨过共享人数、远景精度及离屏缓存边界时保持播放相位', () => {
  for (const id of ['rb_op_yato2', 'enemy_1011_wizard']) for (const moving of [false, true]) {
    const d = unit(id), b = bridge(d);
    b.bars.clear = () => {};
    Object.assign(b.renderer, { width: 640, height: 480 });
    let time = 0;
    for (const [count, px] of [[120, 80], [120, 80], [121, 80], [201, 40], [201, 80], [120, 80], [201, 40]]) {
      time += 0.08;
      b.begin(640, 480, null, time);
      assert.ok(b.draw(1, d, { ...d, moving }, 128, 256, px, false, 0.08, count));
      const actor = b.actors.get(1);
      const rig = actor.shared ? b.renderer.raster : actor.sprite;
      near(rig.state.getCurrent(0).trackTime, time);
    }
    b.begin(640, 480, null, time + 0.08);
    b.begin(640, 480, null, time + 0.16);
    assert.ok(b.draw(1, d, { ...d, moving }, 128, 256, 40, false, 0.08, 201));
    near(b.renderer.raster.state.getCurrent(0).trackTime, time + 0.16);
  }
});

test('同一次普攻切换独立和共享播放时包含当前帧插值，下一次普攻重新起手', () => {
  const d = unit('enemy_1011_wizard'), b = bridge(d);
  for (const [tick, alpha, count, shot] of [[10, 0.3, 120, 10], [10, 0.7, 121, 10],
    [11, 0.1, 120, 10], [11, 0.5, 121, 10], [26, 0.1, 120, 26]]) {
    Object.assign(b, { tick, alpha, loopTime: (tick + alpha) / 10 });
    b.frame++;
    b.draw(1, d, { ...d, shot, interval: 16, cd: 12 }, 128, 256, 80, false, 0.04, count);
    const actor = b.actors.get(1);
    const track = (actor.shared ? b.renderer.raster : actor.sprite).state.getCurrent(0);
    near(track.trackTime / track.timeScale, (tick + alpha - shot) / 10);
  }
});

test('短暂受阻保留行军骨骼一拍，持续停步或发起攻击立即使用战斗动作', () => {
  const d = unit('rb_op_yato2'), b = bridge(d);
  function frame(tick, state) {
    b.tick = tick;
    b.frame++;
    assert.ok(b.draw(1, d, { ...d, ...state }, 128, 256, 80, false, 1 / 24, 1));
    return b.actors.get(1);
  }
  const march = frame(10, { moving: true });
  assert.equal(frame(11, { blocked: 1 }).skel, d.move);
  assert.equal(frame(11, { blocked: 1 }).sprite, march.sprite);
  assert.equal(frame(12, { moving: true }).sprite, march.sprite);
  assert.equal(frame(13, { blocked: 1, shot: 13, cd: 10, interval: 15 }).clip, d.attackClip);
  frame(20, { moving: true });
  frame(21, { blocked: 1 });
  assert.equal(frame(22, { blocked: 2 }).skel, d.skel);
  frame(30, { moving: true });
  assert.equal(frame(31, { blocked: 1, stun: 2 }).skel, d.skel);
});

test('夜刀从基建行军切换至战斗施法', () => {
  const d = unit('rb_op_yato2'), b = bridge(d);
  const front = b.data.get(d.skel), back = readSkeleton(d.skel.replace('/front/', '/back/'));
  assert.deepEqual([front.animations.length, back.animations.length], [19, 16]);
  for (const data of [front, back])
    assert.ok(!data.animations.some((a) => /move|walk|run/i.test(a.name)));
  assert.deepEqual([d.attackClip, d.casting.begin, d.casting.clip, d.casting.end],
    ['Attack1', 'Start_3', 'Skill_Attack1', 'Skill_3_End']);
  draw(b, d, 1, { moving: true });
  draw(b, d, 1, { moving: true, pose: { clip: 'Start_3', start: 10, loop: false } });
  assert.equal(b.actors.get(1).clip, 'Start_3');
  assert.ok(!b.actors.get(1).sprite.state.tracks[1]);
});

test('司霆惊蛰浮空推进沿用战斗待机，落地后可切回行军', () => {
  const d = unit('rb_op_leizi2');
  for (const count of [1, 201]) {
    const b = bridge(d);
    for (const air of [true, false, true]) {
      b.frame++;
      assert.ok(b.draw(1, d, { ...d, moving: true, air }, 128, 256, 80, false, 1 / 24, count));
      const actor = b.actors.get(1);
      assert.equal(actor.skel, air ? d.skel : d.move);
      const sprite = count === 1 ? actor.sprite :
        [...b.poses.values()].find((a) => a.texture === actor.sprite.texture).sprite;
      assert.equal(sprite.state.getCurrent(0).animation.name, air ? 'Idle' : 'Move');
    }
  }
});

test('29 名干员技能动作均可加载，序时之匙使用有攻击事件的动作', () => {
  const pool = units.filter((u) => u.eligible && u.charId);
  assert.equal(pool.length, 29);
  for (const u of pool) {
    const data = readSkeleton(u.skel), s = u.casting;
    for (const clip of [s.clip, s.begin, s.end, s.idle, ...s.intro.map((p) => p.clip)].filter(Boolean))
      assert.ok(data.findAnimation(clip)?.duration > 0, u.name + ' ' + clip);
    if (s.type !== 'mostma') continue;
    assert.deepEqual([s.begin, s.idle, s.clip, s.end],
      ['Skill_2_Begin', 'Skill_2_Idle', 'Skill_2_Loop', 'Skill_2_End']);
    assert.ok(data.findAnimation(s.clip).timelines.some((t) => t.events?.some((e) => e.data.name === 'OnAttack')));
    const state = { casting: s, castStart: 1, effectAt: 1 + s.windup, poseUntil: 281, castUntil: 278 };
    for (const t of [state.effectAt, state.effectAt + s.interval]) {
      state.skillShot = t;
      assert.equal(combatPose(state, t).clip, s.clip);
      assert.equal(combatPose(state, t + s.cycle).clip, s.idle);
    }
  }
});

test('全池移动骨骼、29 名干员独立行军和三名原生 Run_Loop', () => {
  assert.equal(units.filter((u) => u.eligible && u.charId).length, 29);
  const missing = [], runners = [];
  for (const d of units.filter((u) => u.eligible)) {
    const clips = readSkeleton(d.move || d.skel).animations.filter((a) => a.duration > 0);
    if (d.charId) {
      assert.ok(d.move.endsWith('/spine/move/' + d.charId + '/build_' + d.charId + '.skel'), d.id);
      assert.equal(d.moveClip, 'Move');
      assert.ok(clips.some((a) => a.name === 'Move'));
      assert.equal(d.moveOverlay, undefined);
      for (const count of [1, 201]) {
        const b = bridge(d);
        b.frame++;
        assert.ok(b.draw(1, d, { ...d, moving: true }, 128, 256, 80, false, 1 / 24, count));
        const sprite = count === 1 ? b.actors.get(1).sprite : b.renderer.raster;
        assert.equal(sprite.state.getCurrent(0).animation.name, d.id === 'rb_op_kalts2' ? 'Idle' : 'Move', d.id);
        assert.ok(!sprite.state.tracks[1]);
      }
      continue;
    }
    if (clips.some((a) => /move|walk/i.test(a.name))) continue;
    if (clips.some((a) => a.name === 'Run_Loop')) runners.push(d.id);
    else missing.push(d.id);
  }
  assert.deepEqual(missing.sort(), ['enemy_2145_cadejo']);
  assert.deepEqual(runners.sort(), ['enemy_1043_zomsbr', 'enemy_1165_duhond', 'enemy_1165_duhond_2']);
  assert.ok(!unit('rb_op_kalts2').adapted?.raid);
  for (const id of runners) {
    const d = unit(id), b = bridge(d);
    draw(b, d, 1, { moving: true });
    assert.equal(b.actors.get(1).clip, 'Run_Loop');
  }
});

test('最后的骑士上马后前进、停步、攻击与再次移动都保留坐骑骨骼', () => {
  const d = unit('enemy_2038_sydonq'), b = bridge(d);
  const w = new RbWorld(c, [d]);
  w.all = [];
  w.spawn({ side: 'BLUE', ownerId: 1, buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
    spawns: [{ unitId: d.id, x: 0, y: 0 }] });
  const u = w.all[0];
  u.hp = 0;
  for (let i = 0; i < 25; i++) w.stepTick();
  assert.ok(u.moving && !combatPose(u, w.tick));
  const check = (sprite) => {
    const base = sprite.state.getCurrent(0);
    assert.equal(base.animation.name, 'Move_2');
    assert.ok(sprite.skeleton.findSlot('C_Body').getAttachment());
    const strike = sprite.state.getCurrent(1);
    assert.equal(!!strike, !!u.shot && !u.moving);
    if (strike) {
      assert.equal(strike.animation.name, 'mountedStrike');
      assert.ok(strike.animation.timelines.length > 0);
    }
    assert.equal(base.timeScale, u.moving ? 1 : 0.2);
  };
  const render = b.renderer.render;
  b.renderer.render = function (sprite, opts) {
    check(sprite);
    render.call(this, sprite, opts);
  };
  for (const count of [1, 180, 201, 1]) {
    for (const [moving, attack] of [[true, false], [false, false], [false, true], [true, false]]) {
      b.tick = w.tick;
      b.frame++;
      Object.assign(u, { moving, shot: attack ? w.tick - 2 : null, cd: attack ? 10 : 0 });
      assert.ok(b.draw(u.id, d, u, 128, 256, 80, false, 0.1, count));
      if (count === 1) check(b.actors.get(u.id).sprite);
    }
  }
});

test('卡德霍闪现拖影沿原作 blink 连接起落点，兼容官方层且不透露迷雾中的起点', () => {
  const trails = [];
  const fx = Object.assign(Object.create(RbAttackFx.prototype), {
    claim: () => true, _viewOf: () => null, _groundZ: () => 0,
    ctx: { cam: () => ({ project: (x, y) => ({ x, y, s: 1 }) }) },
    smoke() {}, burst() {}, particle() {}, streak: (...args) => trails.push(args),
  });
  for (const travel of [false, true]) for (const active of [false, true]) {
    const state = { views: new Map([[1, { unit: unit('enemy_2145_cadejo') }]]), fx,
      official: { system: { active }, wiring: Object.create(RbWiring.prototype) } };
    for (const seen of [true, false]) {
      const x = travel ? 9 : 4.5;
      state.native = [['blink', { id: 1, travel, fx: 0, fy: 2, x, y: 2 }, 1]];
      BattleFx.prototype.nativeEffects.call(state, { point: (x) => seen || x > 0 });
      assert.deepEqual(trails.splice(0), seen ? [[0, -2, x, -2, 0.5, 0xb36bff, 0.3]] : []);
    }
  }
});

test('朔壳与身形的召唤、出场和待机动作在实战中均有可见骨骼', () => {
  const d = unit('enemy_2126_dycyue'), w = new RbWorld(c, units, 1);
  w.all = [];
  for (const [side, unitId, x] of [['BLUE', d.id, 0], ['RED', 'enemy_1003_ncbow', 3]]) {
    w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId, x, y: 0 }],
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 } });
  }
  const [parent, foe] = w.all;
  Object.assign(foe, { hp: 1e5, maxHp: 1e5, speed: 0, cd: 1000 });
  w.stepTick();
  w.tick = 199;
  w.stepTick();
  const child = w.all.find((v) => v.id === parent.body);
  const fog = new FogOfWar('BLUE', c.map);
  for (const [u, clip, tick] of [[parent, 'Skill_2', 201], [child, 'Start', 205], [child, 'Idle', 238]]) {
    while (w.tick < tick) w.stepTick();
    fog.update(w);
    assert.equal(fog.units.get(u.id), u);
    const b = bridge(u);
    b.fog = fog;
    assert.ok(b.draw(u.id, u, { ...u, tick }, 128, 256, 80, false, 0.1, 1, combatPose(u, tick)));
    const sprite = b.actors.get(u.id).sprite;
    assert.equal(sprite.state.getCurrent(0).animation.name, clip);
    assert.ok(sprite.skeleton.slots.some((s) => s.getAttachment() && s.color.a > 0));
  }
});

test('真言 S3 双方镜像朝向随目标切换，揭隐视野仅在技能期间扩展到七格', () => {
  const d = unit('rb_op_mantra'), b = bridge(d);
  const fog = new FogOfWar('BLUE', c.map);
  const u = { ...d, id: 1, side: 'BLUE', x: 0, y: 0, castStart: 1, castUntil: 405, effectAt: 5, poseUntil: 409 };
  const v = { id: 2, side: 'RED', x: 7, y: 0, visible: true, hp: 1 };
  for (const [tick, x] of [[5, 7], [21, -7]]) {
    u.skillShot = tick;
    u.facing = Math.sign(x);
    v.x = x;
    fog.update({ all: [u, v], tick });
    assert.ok(fog.units.has(v.id));
    b.frame++;
    assert.ok(b.draw(1, d, { ...u, tick }, 128, 256, 80, u.facing < 0, 0.1, 1, combatPose(u, tick)));
    const sprite = b.actors.get(1).sprite;
    assert.equal(sprite.state.getCurrent(0).animation.name, 'Skill_3_Loop');
    assert.equal(Math.sign(sprite.scale.x), u.facing);
  }
  fog.update({ all: [u, v], tick: u.castUntil });
  assert.ok(!fog.units.has(v.id));
});

test('烛骑士换目标后预警圈跟随落点，神经爆条同一步停止预警和蓄力动作', () => {
  const old = globalThis.document;
  try {
    globalThis.document = { getElementById() {} };
    const w = new RbWorld(c, units, 1);
    w.all = [];
    for (const [side, unitId, x] of [['BLUE', 'enemy_1184_cadkgt_3', 0], ['RED', 'enemy_1003_ncbow', 3]]) {
      w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId, x, y: 0 }],
        buffs: { hpMult: 10, atkMult: 1, defMult: 1, resFlatBonus: 0 } });
      Object.assign(w.all.at(-1), { cd: 999, speed: 0 });
    }
    const [u, v] = w.all;
    w.stepTick();
    w.tick = u.adapted.skills.ChargeAttack.first - 1;
    const poses = [], rings = [];
    const scene = plotScene(layoutPlots(c.map.plot), 0, (id, ...args) => {
      if (id === u.id) poses.push(args[8]?.clip);
      return true;
    });
    scene.batch = (...args) => { if (args[6] === 0xff3b30 && args[3] === 5) rings.push(args[1]); };
    const g = { world: w, self: { side: 'BLUE', plotUnits: [], pylons: [] }, players: [], speed: 1 };
    scene.look(0, 0, 11);
    w.stepTick();
    scene.draw(g, 100);
    v.x = -2;
    w.stepTick();
    scene.draw(g, 200);
    applyElement(w, u, 'neural', c.sim.elementGaugeMax, v);
    scene.draw(g, 250);
    assert.deepEqual(poses, ['Skill_Loop', 'Skill_Loop', undefined]);
    assert.deepEqual(rings, [3, 3, -2]);
  } finally {
    globalThis.document = old;
  }
});

test('汉科完整烟雾无圈，降级后保留范围，照明与到期清除，奎隆火种无光圈', () => {
  const saved = settingsStore.get();
  const before = globalThis.document;
  try {
    globalThis.document = { getElementById() {} };
    const scene = plotScene(layoutPlots(c.map.plot), 0, () => true);
    scene.look(0, 0, 12);
    const u = { ...unit('enemy_2089_skzjkl'), id: 1, x: 0, y: 0, side: 'BLUE', invulnerable: true,
      fires: [{ x: 1, y: 1 }] };
    const smoke = { kind: 'smoke', x: 1, y: 0, r: 2, start: 0, end: 100 };
    const world = { all: [u], tick: 1, warnings: [], defs: {}, fields: [smoke],
      kitFx: [{ from: 1, x: 0, y: 0, r: 6, side: 'BLUE' }] };
    const g = { world, self: { side: 'BLUE', plotUnits: [], pylons: [] }, players: [], speed: 1 };
    scene.draw(g, 10);
    const clouds = scene.batches.smokefalse;
    assert.ok(clouds.count > 1 && clouds.material.map.isDataTexture);
    assert.equal(clouds.material.map.image.data[3], 0);
    assert.equal(scene.batches.ringfalse?.count ?? 0, 0);
    assert.equal(scene.batches.rangefalse?.count ?? 0, 0);
    for (const settings of [{ rbFxQuality: 'low', rbAutoFx: false }, { skillFx: false, rbFxQuality: 'high' }]) {
      updateSettings(settings);
      scene.draw(g, 50);
      assert.equal(clouds.count, 1);
      assert.equal(scene.batches.ringfalse.count, 1);
    }
    smoke.lit = 5;
    for (const tick of [2, 5, 100]) {
      world.tick = tick;
      scene.draw(g, tick * 100);
      assert.equal(clouds.count > 0, tick === 5);
      assert.equal(scene.batches.ringfalse.count > 0, tick === 5);
    }
    scene.batch('ring', 0, 0, 2, 1, 2, 0xffffff, 0.1, false);
    scene.batch('marker', 0, 0, 2, 1, 2, 0xffffff, 0.1, false);
    assert.equal(scene.batches.ringfalse.material.opacity, 0.36);
    assert.equal(scene.batches.markerfalse.material.opacity, 1);
  } finally {
    updateSettings(saved);
    globalThis.document = before;
  }
});

test('引星棘刺退场后的独立炼金区在视野内绘制，移除区域后停止', () => {
  const old = globalThis.document;
  try {
    globalThis.document = { getElementById() {} };
    const scene = plotScene(layoutPlots(c.map.plot), 0, () => true);
    const ally = { ...unit('enemy_1003_ncbow'), id: 1, side: 'BLUE', x: 0, y: 0 };
    const field = { kind: 'tide', x: 3, y: 0, r: 2, color: 0xe2e66c, sourceId: 99 };
    const world = { all: [ally], tick: 51, defs: {}, warnings: [], fields: [field] };
    const g = { world, self: { side: 'BLUE', plotUnits: [], pylons: [] }, players: [], speed: 1 };
    scene.look(0, 0, 11);
    const draws = [];
    scene.batch = (...args) => { if (args[6] === field.color) draws.push(args); };
    for (const [x, count] of [[3, 11], [6, 11], [15, 0], [null, 0]]) {
      if (x == null) world.fields = [];
      else field.x = x;
      world.tick++;
      scene.draw(g, world.tick * 100);
      assert.equal(draws.length, count);
      if (count) assert.deepEqual(draws[0].slice(0, 6), ['ring', x, 0, 4, 1, 4]);
      draws.length = 0;
    }
  } finally {
    globalThis.document = old;
  }
});

test('卡德霍在密集战场独立播放原生瞬移起手和落地动作', () => {
  const d = unit('enemy_2145_cadejo'), b = bridge(d);
  assert.equal(d.name, '卡德霍，黑流之源');
  const w = new RbWorld(c, units, 1);
  w.all = [];
  for (const [side, unitId, x] of [['BLUE', d.id, 0], ['RED', 'enemy_1003_ncbow', 5]]) {
    w.spawn({ side, ownerId: side === 'BLUE' ? 1 : 4, spawns: [{ unitId, x, y: 0 }],
      buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 } });
  }
  const u = w.all[0];
  for (let i = 1; i <= 8; i++) {
    w.stepTick();
    const pose = combatPose(u, i);
    b.tick = i;
    b.frame++;
    assert.ok(b.draw(1, d, { ...u, pose, tick: i }, 128, 256, 80, false, 0.1, 180));
    const actor = b.actors.get(1);
    assert.equal(actor.shared, false);
    const track = actor.sprite.state.getCurrent(0);
    assert.equal(track.animation.name, i < 3 ? 'Skill_2_Begin' : 'Skill_2_End');
    assert.equal(track.loop, false);
  }
  w.stepTick();
  assert.equal(combatPose(u, w.tick), null);
});

test('我执红血条随致命伤同步，普通与密集绘制都覆盖完整血槽，退场后消失', () => {
  const d = unit('rb_op_hsgma2'), b = bridge(d);
  const w = new RbWorld(c, { 1: [d] });
  w.all = [];
  w.spawn({ side: 'BLUE', ownerId: 1, buffs: { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 },
    spawns: [{ unitId: d.id, x: 0, y: 0 }] });
  const u = w.all[0];
  const bars = [];
  b.side = 'BLUE';
  b.healthRect = (dense, color, alpha, x, y, width) => bars.push({ dense, color, width });
  const render = (count) => {
    b.frame++;
    b.tick = w.tick;
    bars.length = 0;
    assert.ok(b.draw(u.id, d, u, 128, 256, 80, false, 0.1, count));
    return bars.at(-1);
  };
  const normal = render(1);
  assert.equal(normal.color, COLORS.hpAlly);
  damage({ atk: 1e6, traits: [], side: 'RED' }, u, c, 1, 'TRUE');
  assert.deepEqual(render(1), { dense: false, color: COLORS.hpNeg, width: normal.width });
  while (w.tick < 109) w.stepTick();
  assert.equal(u.hp, 1);
  assert.deepEqual(render(201), { dense: true, color: COLORS.hpNeg, width: normal.width });
  w.stepTick();
  assert.ok(u.dead && !w.all.includes(u));
  assert.equal(render(1), undefined);
});

test('RB element bar depletes and refills between full HP and SP', () => {
  const d = unit('rb_op_wisdel'), b = bridge(d);
  const rows = [];
  b.bars.drawRect = function (x, y, width, height) {
    rows.push({ x, y, width, height });
    return this;
  };
  const render = (elem) => {
    rows.length = 0;
    b.frame++;
    assert.ok(b.draw(1, d, { ...d, hp: 2, maxHp: 2, tick: 100, elem }, 128, 256, 80, false, 1 / 24, 1));
    return b.actors.get(1).skill.spFill.y;
  };
  const base = render(null);
  const shifted = render({ type: 'burn', value: c.sim.elementGaugeMax * 0.75, duration: 0, until: 0 });
  const bar = rows.at(-1);
  assert.ok(bar.y > rows[2].y + rows[2].height && bar.y + bar.height < shifted && shifted > base);
  render({ type: 'burn', value: 0, duration: 100, until: 150 });
  near(rows.at(-1).width, 2 * bar.width);
  near(render(null), base);
  assert.equal(rows.length, 3);
});

test('RB uses native HP-relative SP geometry, ready glow, active tint and switchable magazine count', () => {
  const d = unit('rb_op_wisdel'), b = bridge(d);
  // Text rasterization needs a browser canvas. Use Pixi transforms for the label and all real bar sprites.
  b.P = {
    ...P,
    Text: class extends P.Sprite {
      constructor(text, style) {
        super(P.Texture.WHITE);
        this.text = text;
        this.style = style;
      }
    },
  };
  const saved = settingsStore.get();
  const render = (state) => {
    draw(b, d, 119, { hp: 2, maxHp: 2, tick: 100, ...state });
    return b.actors.get(1).skill;
  };
  try {
    updateSettings({ ammoEnergyCount: false });
    const view = render({ castReady: 350 });
    const width = view.spBg.width - 2;
    near(view.spFill.width, width / 2);
    near(view.spFill.height, 6 * 0.6);
    near(view.spBg.height, view.spFill.height + 2);
    near(view.spFill.y, b.bars.top + 6 + 1.5 + view.spFill.height / 2);
    assert.equal(view.spFill.tint, COLORS.sp);
    render({ castReady: 100 });
    assert.equal(view.spFill.tint, COLORS.spReady);
    assert.ok(view.spGlow.visible);
    render({ casting: { active: 100 }, castUntil: 150 });
    assert.equal(view.spFill.tint, COLORS.spActive);
    assert.equal(view.spGlow.visible, false);
    near(view.spFill.width, width / 2);
    const magazine = { castUntil: 500, rounds: 6, ammoMax: 6 };
    render(magazine);
    assert.equal(view.spFill.tint, COLORS.ammo);
    near(view.spFill.height, 6 * 0.85);
    assert.equal(view.ammoCuts.filter((x) => x.visible).length, 5);
    assert.ok(view.ammoCuts.every((x) => x.tint === COLORS.hpBack && x.width === 1));
    assert.ok(!view.ammoText);
    updateSettings({ ammoEnergyCount: true });
    render(magazine);
    assert.equal(view.ammoText.text, '6/6');
    assert.equal(view.ammoText.style.fill, COLORS.ammo);
    assert.ok(view.ammoText.y > view.spFill.y);
    render({ ...magazine, rounds: 3 });
    assert.equal(view.ammoText.text, '3/6');
    near(view.spFill.width, width / 2);
    for (const rounds of [1, 0]) {
      render({ nativeAmmo: { initial: 1, max: 1 }, rounds, ammoMax: 1 });
      assert.equal(view.ammoText.text, rounds + '/1');
      assert.equal(view.spFill.tint, COLORS.ammo);
      assert.ok(view.ammoCuts.every((x) => !x.visible));
    }
    updateSettings({ ammoEnergyCount: false });
    render(magazine);
    assert.equal(view.ammoText.visible, false);
    assert.equal(view.spFill.tint, COLORS.ammo);
    render({ ...magazine, rounds: 15, ammoMax: 60 });
    assert.ok(view.ammoCuts.every((x) => !x.visible));
    near(view.spFill.width, width / 4);
    render({ ...magazine, rounds: 0, castReady: 600 });
    assert.equal(view.spFill.tint, COLORS.sp);
    near(view.spFill.width, 0);
    render({ hp: 0 });
    assert.equal(view.hud.visible, false);
  } finally {
    updateSettings(saved);
  }
});

test('RB prefab factors survive build, rendering, mirroring and plot cap', () => {
  for (const u of units) {
    const original = originals[u.id];
    assert.equal(u.modelScale, original?.modelScale ?? 1, u.id);
    assert.equal(u.modelScaleY, original?.modelScaleY ?? 1, u.id);
    assert.equal(!!u.mirrorX, !!original?.mirrorX);
    assert.ok(u.visualHeight > 0 && u.visualWidth > 0 && Number.isFinite(u.visualBase));
  }
  for (const [id, [sx, sy]] of Object.entries(samples)) {
    const u = unit(id);
    assert.deepEqual([u.modelScale, u.modelScaleY], [sx, sy]);
    assert.equal(measureModel(u).visualHeight, u.visualHeight);
    const [x, y, base] = draw(bridge(u), u, 119);
    near(x, 80 / 320 * sx);
    near(y, x * sy);
    near(base, 256 - 80 * u.visualBase);
  }
  const child = units.find((u) => u.engine?.child?.modelId === 'enemy_1196_msfyin').engine.child;
  assert.equal(child.mirrorX, true);
  assert.ok(modelScale(child, 80).x < 0 && modelScale(child, 80, true).x > 0);
  for (const id of ['enemy_1025_reveng', 'enemy_1005_yokai_3', 'enemy_1112_emppnt'])
    assert.equal(plotScale(unit(id)), 1);
  assert.ok(plotScale(units.find((u) => u.visualHeight > 2)) < 1);
});

test('凯尔希·思衡托 · 移动保持战斗悬浮，普攻和技能动作仍可切换', () => {
  const d = unit('rb_op_kalts2'), b = bridge(d);
  draw(b, d, 119);
  const idle = b.actors.get(1).sprite.state.getCurrent(0);
  draw(b, d, 119, { moving: true });
  const actor = b.actors.get(1);
  assert.equal(actor.skel, d.skel);
  assert.equal(actor.clip, 'Idle');
  assert.equal(actor.sprite.state.getCurrent(0), idle);
  assert.ok(idle.loop);
  draw(b, d, 119, { shot: 10, cd: 10, interval: 20 });
  assert.equal(b.actors.get(1).clip, 'Attack_Loop');
  for (const clip of ['Skill_2_Begin', 'Skill_2_Idle', 'Skill_2_Attack', 'Skill_2_End', 'Die']) {
    draw(b, d, 119, { moving: true, tick: 10, pose: { clip, start: 10 } });
    assert.equal(b.actors.get(1).clip, clip);
  }
  draw(b, d, 121, { moving: true });
  const sharedIdle = b.renderer.raster.state.getCurrent(0);
  assert.equal(sharedIdle.animation.name, 'Idle');
  draw(b, d, 121);
  assert.equal(b.renderer.raster.state.getCurrent(0).animation.name, 'Idle');
});
test('Idle, Move and Attack first share the same scale, feet and head, including separate operator rigs', () => {
  for (const u of [unit('enemy_1025_reveng'), unit('enemy_1112_emppnt'), units.find((d) => d.charId && d.move)]) {
    const idle = draw(bridge(u), u, 119);
    assert.deepEqual(draw(bridge(u), u, 119, { moving: true }), idle);
    assert.deepEqual(draw(bridge(u), u, 119, { shot: 10, cd: 10, interval: 20 }), idle);
    assert.deepEqual(draw(bridge(u), { ...u, radius: 9, bodyRadius: 9 }, 119), idle);
  }
});

test('119 -> 121 -> 119 keeps the transform and fits all eight wide enemies through their clips', () => {
  for (const id of [
    'enemy_1112_emppnt', 'enemy_1112_emppnt_2', 'enemy_1147_dshond', 'enemy_1355_mrfly',
    'enemy_1355_mrfly_2', 'enemy_1072_dlancer', 'enemy_1413_mmstck', 'enemy_1535_wlfmster',
  ]) {
    const u = unit(id), b = bridge(u);
    const direct = draw(b, u, 119, {}, true);
    for (const state of [{}, { moving: true }, { shot: 10, cd: 10, interval: 20 }]) {
      for (let i = 0; i < 48; i++) {
        const shared = draw(b, u, 121, state, true);
        shared.forEach((v, j) => near(v, direct[j]));
      }
    }
    assert.deepEqual(draw(b, u, 119, {}, true), direct);
  }
});

test('Wizard resolves an empty default to visible attachments in both paths', () => {
  const d = unit('enemy_1011_wizard'), b = bridge(d);
  for (const n of [119, 121]) {
    draw(b, d, n);
    const sprite = n === 119 ? b.actors.get(1).sprite : b.renderer.raster;
    assert.equal(sprite.skeleton.skin.name, 'Wizard');
    const bounds = sprite.getLocalBounds();
    assert.ok(bounds.width > 0 && bounds.height > 0);
  }
});

test('模拟宝藏用原始 Spine 尺寸，纯烬 S2 单次动作可加载', () => {
  const box = c.treasure;
  for (const [key, value] of Object.entries(measureModel(box))) assert.equal(box[key], value);
  const b = bridge(box);
  draw(b, box, 119, { side: 'NEUTRAL', kind: 'treasure' });
  assert.ok(b.actors.get(1).sprite.getLocalBounds().height > 0);
  const d = unit('rb_op_agoat2');
  const data = readSkeleton(d.skel);
  assert.equal(d.casting.clip, 'Skill_2');
  assert.ok(data.findAnimation(d.casting.clip)?.duration > 0);
});
test('both defenders use their original Spine scale and attack clips', () => {
  for (const u of [c.structuresBlue.statue, c.patrol]) {
    assert.equal(u.skel, `/assets/spine/enemy/${u.modelId}/${u.modelId}.skel`);
    for (const [key, value] of Object.entries(measureModel(u))) assert.equal(u[key], value);
    const b = bridge(u);
    const idle = draw(b, u, 119);
    assert.deepEqual(draw(b, u, 119, { shot: 10, cd: 10, interval: 16 }), idle);
    assert.equal(b.actors.get(1).clip, 'Attack');
    b.fog = new FogOfWar('BLUE', c.map);
    assert.equal(b.draw(2, u, { maxHp: 10 }, 1, 1, 1), false);
  }
});

test('两阶帝国炮火先兆者 · 落点预警和爆炸按实战半径绘制，发射者阵亡后仍显示爆炸', () => {
  const rings = [];
  const fx = {
    claim: () => true, simFx: RbAttackFx.prototype.simFx,
    ctx: { cam: () => ({ project: () => ({ s: 1 }) }), timeScale: () => 1 },
    _point: (x, y) => ({ x, y, z: 0 }), _viewOf: () => null,
    _touchLocks() {}, _landed() {},
    mortar: (_, x, y, r, t) => rings.push([x, y, r, t]),
    explosion: (x, y, z, r) => rings.push([x, y, r]),
  };
  for (const d of [unit('enemy_1112_emppnt'), unit('enemy_1112_emppnt_2')]) for (const active of [false, true]) {
    const p = { scaledShell: true, x: 4, y: 2, r: d.native.shellRadius };
    const state = { views: new Map([[1, { unit: d }]]), fx, official: { system: { active } } };
    state.native = [['bombardShell', { ...p, id: 1, t: 3 }, 1]];
    BattleFx.prototype.nativeEffects.call(state, { point: () => true });
    state.views.clear();
    state.native = [['bombard', { ...p, kind: 'emppnt' }, 1]];
    BattleFx.prototype.nativeEffects.call(state, { point: () => true });
    assert.deepEqual(rings.splice(0), [[4, -2, 1.9, 3], [4, -2, 1.9]]);
  }
});
test('暴虐兵长的首击爆炸圈以命中点为中心，使用战斗事件的半径', () => {
  const rings = [];
  BattleFx.prototype.nativeEffects.call({
    views: new Map([[1, { unit: unit('enemy_1320_wdrrl_2') }]]),
    native: [['explode', { kind: 'aoeAttack', x: 4, y: 2, r: 3 }, 1]],
    official: { system: { active: true } },
    fx: { claim: () => true, explosion: (x, y, z, r) => rings.push([x, y, r]) },
  }, { point: () => true });
  assert.deepEqual(rings, [[4, -2, 3]]);
});

test('RB 全部入池攻击与干员技能有有效映射，新增角色不退回光球，地狱变相骨骼和预制体可用', () => {
  const idx = require('../public/assets/local/fx/index.json');
  for (const d of units.filter((u) => u.eligible)) {
    assert.ok(hasAttackFx(d.fxKind), d.id);
    if (d.adapted && PROJECTILES[d.fxKind]) assert.ok(PROJECTILES[d.fxKind].spec.shape, d.id);
    if (!d.charId) continue;
    const info = attackInfo(d);
    assert.ok(idx.units[info.defId] && idx.skills[info.record.skill.skillId], d.id);
    assert.ok(hasAttackFx(attackKind(d, 'skill')), d.id);
  }
  const d = unit('rb_op_hsgma2'), s = d.casting;
  assert.equal(attackInfo(d).skillIndex, 2);
  const clips = readSkeleton(d.skel).animations.filter((a) => a.duration > 0).map((a) => a.name);
  for (const key of [s.begin, s.idle, s.clip, s.alternate, s.lastStand, s.end]) assert.ok(clips.includes(key), key);
  assert.equal(attackKind(d, 'skill'), 'oniSlash');
  assert.equal(attackKind({ ...d, skillShot: 10, lockUntil: 110 }, 'skill'), 'oniFlurry');
  const launches = [];
  const wiring = Object.assign(Object.create(RbWiring.prototype), {
    idx, ofx: { active: true, time: 0 }, flights: new Map(),
    _fly(projectile) { launches.push(projectile); },
    playOn(key) { launches.push(key); },
  });
  for (const kind of ['oniSlash', 'oniFlurry']) wiring.launch({ unit: d }, {}, { kind, event: 'skill' });
  wiring.launch({ unit: unit('rb_op_mantra') }, {}, { kind: 'lightning', event: 'skill', type: 'ELEMENT' }, { id: 3 });
  assert.deepEqual(launches, ['hsgma2_skill_03_hit_01', 'hsgma2_skill_03_hit_02', idx.projectiles.projectile_chr_mantra_s3_2]);
  assert.equal(unit('enemy_2038_sydonq').chargeFx, 'charge');
  assert.ok(hasAttackFx('charge'));
  for (const key of [...idx.skills[s.skillId].effects, 'hsgma2_skill_03_hit_01', 'hsgma2_skill_03_hit_02',
    'hsgma2_skill_03_buff_03', idx.generic.status.cold, idx.generic.status.freeze]) {
    assert.ok(require('../public/assets/local/fx/' + idx.prefabs[key].file), key);
  }
});

test('BattleFx 寒冷切换冻结和二阶段锁血互不覆盖，离屏和到期释放，关闭官方层仍有冲锋与冻结表现', () => {
  const keys = [], rings = [];
  const wiring = Object.assign(Object.create(RbWiring.prototype), {
    ofx: { active: true }, idx: require('../public/assets/local/fx/index.json'),
    loops: new Map(), skills: { status() {} },
    playOn(key) {
      keys.push(key);
      return { alive: true, stop() { keys.push('-' + key); } };
    },
  });
  const state = {
    fx: { glowFx: true, skillFx: true, claim: () => true, ring: (...args) => rings.push(args) },
    official: { system: wiring.ofx, wiring },
  };
  const v = { id: 1, shown: true, x: 0, y: 0, z: 0, unit: { id: 1, cold: 10 } };
  const run = (tick) => BattleFx.prototype.statusEffects.call(state, v, tick);
  run(1);
  run(2);
  v.unit.engineFrozen = true;
  v.unit.lockUntil = 5;
  run(3);
  assert.deepEqual(keys, ['buff_cold', '-buff_cold', 'buff_autochess_frozen', 'hsgma2_skill_03_buff_03']);
  run(5);
  assert.equal(wiring.loops.size, 1);
  v.shown = false;
  run(6);
  assert.equal(wiring.loops.size, 0);
  wiring.ofx.active = false;
  v.shown = true;
  Object.assign(v.unit, { chargeReady: true, chargeLeft: 4, moving: true, prevX: 1, prevY: 2 });
  run(7);
  assert.equal(rings.length, 2);
  assert.deepEqual(rings[1].slice(0, 2), [1, -2]);
});

test('BattleFx uses the same head as the health bar and drops fogged views without death or projectile FX', () => {
  const u = { ...unit('enemy_1112_emppnt'), id: 1, x: 0, y: 1, air: true, hp: 1, maxHp: 2 };
  const b = bridge(u);
  draw(b, u, 121);
  u.side = 'BLUE';
  const foe = { ...u, side: 'RED', id: 2, x: 1 };
  const world = { c, tick: 1, all: [u, foe], warnings: [] };
  const fog = new FogOfWar('BLUE', c.map);
  fog.update(world);
  const fx = Object.assign(Object.create(BattleFx.prototype), {
    views: new Map(), cam: {}, settings: {}, shots: [], native: [], world, tick: 0, hits: new Map(),
    fx: { update() {}, configure() {}, sample() { return false; } },
    official: { wiring: { release() {} }, system: { active: false }, configure() {}, update() {} },
    clip() {},
  });
  const run = () => fx.update({ c, fog, px: 80, camera: { fov: 26 } }, world, () => [128, 256], 640, 480, 0, () => 80);
  run();
  near(256 - 4 - (b.bars.top + 3), fx.views.get(1)._headTiles * 80);
  assert.ok(fx.views.has(2));
  foe.x = 30;
  world.tick++;
  fog.update(world);
  fx.shots.push({ t: 2, a: 2, b: 1, kind: 'arrow' });
  fx.native.push(['explode', { x: 0, y: 1, r: 2 }, 2]);
  run();
  assert.ok(!fx.views.has(2));
});

test('safe radii follow the reference body, and large neighbours cannot overlap or cross edges', () => {
  for (const d of units) assert.ok(d.bodyRadius >= 0.25 && d.bodyRadius <= 0.68);
  const soldier = units.find((d) => d.family === '1002').bodyRadius;
  assert.ok(Math.abs(soldier - 0.39) < 0.03);
  for (const id of ['enemy_1305_mhslim_2', 'enemy_10018_sgrobh', 'enemy_1005_yokai_3'])
    assert.ok(unit(id).bodyRadius < soldier);
  assert.ok(unit('enemy_1050_lslime').bodyRadius > soldier);
  for (const radius of [0.68, 1]) {
    for (const [x, y, dx, dy] of [[-0.01, 0, 1.6 * radius, 0], [0, -0.01, 0, 1.6 * radius], [47, 6, 1, 1]]) {
      const a = { id: 1, x, y, radius, fresh: true };
      const v = { id: 2, x: x + dx, y: y + dy, radius, fresh: true };
      separate({ c, all: [a, v], tick: 1 });
      assert.ok(!v.waiting && Math.hypot(v.x - a.x, v.y - a.y) >= 2 * radius - 1e-9);
      assert.ok(Math.abs(v.x) <= 48 - radius && Math.abs(v.y) <= 7 - radius);
    }
  }
});

const facilitySample = {
  positions: [0, 0, 0, 2, 0, 0, 0, 1, 0], indices: [0, 1, 2], uv: [0, 0, 1, 0, 0, 1],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], _MainTex: 'converter639_MainTex.png',
};

test('RB facility geometry keeps authored normals, a level base and cardinal axes after reflection', () => {
  assert.equal(facilities.ghostAcademy.file, 'ghostAcademy609');
  assert.equal(facilities.converter.file, 'converter639');
  assert.equal(facilities.converter.turns, -1);
  assert.equal(facilities.converter.size, 1.82);
  const coil = facilities.converter.fallback();
  near(coil.boundingBox.min.y, 0);
  near(coil.boundingBox.max.x - coil.boundingBox.min.x, facilities.converter.size);
  assert.ok(coil.boundingBox.max.y < 2);
  assert.equal(coil.attributes.color.count, coil.attributes.position.count);
  assert.ok(coil.attributes.normal.array.every(Number.isFinite));
  coil.dispose();
  const scene = new T.Scene();
  lightDeck(scene);
  assert.equal(scene.children.filter((l) => l.isDirectionalLight).length, 2);
  assert.ok(scene.children.some((l) => l.isHemisphereLight));
  for (const [key, def] of Object.entries(facilities)) {
    const geo = facilityGeometry(key, facilitySample);
    const size = geo.boundingBox.getSize(new T.Vector3());
    near(Math.max(size.x, size.z), def.size);
    near(Math.min(size.x, size.z), 0);
    near(geo.boundingBox.min.y, 0);
    const [a, b, d] = Array.from(geo.index.array, (i) => new T.Vector3().fromBufferAttribute(geo.attributes.position, i));
    const n = new T.Vector3().fromBufferAttribute(geo.attributes.normal, 0);
    near(b.sub(a).cross(d.sub(a)).normalize().dot(n), 1);
    geo.dispose();
  }
});

function facilityScene() {
  return Object.assign(Object.create(RbScene3D.prototype), {
    c, scene: new T.Scene(), facilities: {}, facilityIcon() {}, facilityErrors: new Set(),
    bridge: { failed: new Set() },
  });
}

test('RB converter loads the original mesh and shares its sRGB main texture for emission', async t => {
  const scene = facilityScene();
  const map = new T.Texture();
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(facilitySample));
  const load = t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => map);
  await scene.loadFacility('converter');
  assert.deepEqual(request.mock.calls.map(call => call.arguments[0]), ['/assets/local/rb/converter639.json']);
  assert.deepEqual(load.mock.calls.map(call => call.arguments[0]), ['/assets/local/rb/converter639_MainTex.png']);
  const { geometry, material } = scene.facilities.converter;
  assert.equal(geometry.attributes.position.count, 3);
  assert.equal(material.map, map);
  assert.equal(material.emissiveMap, map);
  assert.equal(material.alphaTest, 0.2);
  assert.equal(material.transparent, false);
  assert.equal(material.depthWrite, true);
  assert.equal(map.colorSpace, T.SRGBColorSpace);
  assert.deepEqual([material.roughness, material.metalness, material.emissive.getHex(), material.emissiveIntensity],
    [0.44, 0.28, 0xfff4ea, 0.36]);
});

test('RB missing converter JSON or textures use the coil without degrading the scene', async t => {
  const emission = 'converter639_EmissionMap.png';
  let failure;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...facilitySample, _EmissionMap: emission },
    { status: failure === 'json' ? 404 : 200 }));
  const map = new T.Texture();
  const dispose = t.mock.method(map, 'dispose');
  const load = t.mock.method(T.TextureLoader.prototype, 'loadAsync', async url => {
    if (url.endsWith(failure)) throw Error('missing texture');
    return map;
  });
  for (failure of ['json', facilitySample._MainTex, emission]) {
    const scene = facilityScene();
    await scene.prepareFacility('converter');
    assert.equal(scene.degraded, false);
    const { geometry, material } = scene.facilities.converter;
    assert.ok(geometry.attributes.color);
    assert.equal(material.vertexColors, true);
    assert.equal(material.map, null);
    assert.equal(scene.scene.children.length, 1);
    if (failure === 'json') {
      assert.equal(load.mock.callCount(), 0);
      await assert.rejects(scene.loadFacility('pylon'), /404/);
    }
  }
  assert.equal(dispose.mock.callCount(), 1);
});

test('RB retiring a scene during facility texture loads frees pending resources without installing a coil', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...facilitySample, _EmissionMap: 'glow.png' }));
  const geometry = t.mock.method(T.BufferGeometry.prototype, 'dispose');
  const textures = t.mock.method(T.Texture.prototype, 'dispose');
  let scene, stop;
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async url => {
    if (url.endsWith(stop)) scene.disposed = true;
    return new T.Texture();
  });
  for (stop of [facilitySample._MainTex, 'glow.png']) {
    scene = facilityScene();
    await scene.loadFacility('converter');
    assert.equal(scene.scene.children.length, 0);
  }
  assert.equal(geometry.mock.callCount(), 2);
  assert.equal(textures.mock.callCount(), 3);
  assert.equal(new Set(textures.mock.calls.map(call => call.this)).size, 3);
});

function plotScene(plots, slot, draw) {
  const fog = new FogOfWar(plots[slot].flip ? 'RED' : 'BLUE', c.map);
  if (globalThis.document && !document.createElement) document.createElement = () => ({
    getContext: () => ({
      save() {}, restore() {}, scale() {}, fillRect() {},
      createRadialGradient: () => ({ addColorStop() {} }),
    }),
  });
  return Object.assign(Object.create(RbScene3D.prototype), {
    adaptiveFx: new AdaptiveFx(),
    c, plots, slot, scene: new T.Scene(), parent: {
      clientWidth: 1200, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 720 }),
    },
    ray: new T.Raycaster(), plane: new T.Plane(new T.Vector3(0, 1, 0)),
    bridge: { begin() {}, end() {}, draw },
    fog, drawFog() {}, alliedPlots: plots.filter((p) => fog.islands[p.slot].allied),
    camera: new T.PerspectiveCamera(26, 1, 0.1, 1400), temp: new T.Object3D(), tint: new T.Color(),
    batches: {}, facilities: {}, fixed: {}, visualMs: 0, when: 0,
    renderer: { domElement: {}, setSize() {}, render() {}, getContext: () => ({ isContextLost: () => false }) },
  });
}

test('核弹拖动预览实测 Three.js 双圈半径 3、5.5，走廊边缘保留完整网格', () => {
  const scene = plotScene(layoutPlots(c.map.plot), 0, () => true);
  const g = { world: { all: [], tick: 1200, defs: {}, warnings: [] },
    self: { plotUnits: [], pylons: [] }, players: [], speed: 1,
    action: 'N', valid: true, hover: { x: 2, y: 6 } };
  scene.look(0, 0, 16);
  scene.draw(g, 10);
  const { strikefalse: rings, blastfalse: fills } = scene.batches;
  assert.ok(rings.isInstancedMesh && rings.geometry.type === 'RingGeometry');
  assert.ok(rings.material.opacity >= 0.9 && rings.renderOrder > fills.renderOrder);
  for (const mesh of [rings, fills]) {
    assert.equal(mesh.count, 2);
    assert.ok(!mesh.material.clippingPlanes?.length && !mesh.material.depthTest);
    const radii = [];
    for (let i = 0; i < mesh.count; i++) {
      const matrix = new T.Matrix4(), v = new T.Vector3();
      mesh.getMatrixAt(i, matrix);
      const pos = mesh.geometry.attributes.position, bounds = new T.Box3();
      let radius = 0;
      for (let j = 0; j < pos.count; j++) {
        v.fromBufferAttribute(pos, j).applyMatrix4(matrix);
        bounds.expandByPoint(v);
        radius = Math.max(radius, Math.hypot(v.x - g.hover.x, v.z - g.hover.y));
      }
      for (const corner of [bounds.min, bounds.max]) {
        near(Math.abs(corner.x - g.hover.x), radius);
        near(Math.abs(corner.z - g.hover.y), radius);
      }
      radii.push(radius);
    }
    radii.sort((a, b) => a - b);
    near(radii[0], 3);
    near(radii[1], 5.5);
  }
  g.valid = false;
  scene.draw(g, 20);
  assert.deepEqual([rings.count, fills.count], [0, 0]);
});

test('手机横屏、1080p、2K、4K、21:9 的边界按实际 HUD 和缩放逆投影', () => {
  const plots = layoutPlots(c.map.plot);
  for (const [w, h, top, bottom, side] of [
    [844, 390, 100, 140, 128], [1920, 1080, 131, 181, 188], [2560, 1440, 166, 233, 246],
    [3840, 2160, 236, 336, 360], [3360, 1440, 166, 233, 246],
  ]) {
    const scene = plotScene(plots, 0, () => true);
    scene.cameraInsets = () => ({ top, bottom, side });
    scene.parent.getBoundingClientRect = () => ({ left: 0, top: 0, width: w, height: h });
    const project = (x, z) => {
      const v = new T.Vector3(x, 0, z).project(scene.camera);
      return [(1 + v.x) * w / 2, (1 - v.y) * h / 2];
    };
    const pan = (sign, z, zoom) => {
      scene.look(1000 * sign, z, zoom);
      scene.projectCamera(w, h);
    };
    for (const sign of [-1, 1]) {
      pan(sign, 1000, Infinity);
      const cap = scene.viewHeight, west = Math.abs(scene.x), south = scene.z;
      const start = scene.pick(0, h).x, end = scene.pick(w, h).x;
      assert.ok(Math.floor(end) - Math.ceil(start) >= 24);
      for (const x of [34, 46]) for (const z of [11, 19]) {
        const [px, py] = project(sign * x, z);
        assert.ok(px >= side && px <= w - side && py >= top && py <= h - bottom, [w, px, py].join());
      }
      for (const zoom of [Infinity, 11, 6]) {
        pan(sign, 1000, zoom);
        const [, py] = project(sign * 46, 19);
        assert.ok(h - bottom - py > 0 && h - bottom - py < scene.px);
        if (zoom === 6) assert.ok(Math.abs(scene.x) > west && scene.z > south);
        pan(sign, -1000, zoom);
        const [px, edge] = project(sign * 48, -7);
        assert.ok(px >= side && px <= w - side && edge > top && edge < top + scene.px);
      }
      scene.projectCamera(w, h);
      assert.ok(scene.viewHeight <= cap + 1e-6);
    }
    scene.home();
    scene.projectCamera(w, h);
    assert.ok(project(-46, 11)[1] >= top && project(-46, 19)[1] <= h - bottom);
  }
});

test('全屏 1080p、2K、4K 逐格投影拾取和核弹拖动坐标一致', () => {
  const plots = layoutPlots(c.map.plot);
  for (const width of [1920, 2560, 3840]) for (const p of plots) {
    const height = width * 9 / 16;
    const scene = plotScene(plots, p.slot, () => true);
    scene.parent = { clientWidth: width, clientHeight: height,
      getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) };
    scene.recruitView();
    for (let i = 0; i < p.cols; i++) for (let row = 0; row < p.rows; row++) {
      const v = new T.Vector3(p.originX + i + 0.5, 0, p.originY + row + 0.5).project(scene.camera);
      const x = (1 + v.x) * width / 2, y = (1 - v.y) * height / 2;
      assert.ok(x > 0 && x < width && y > height * 82 / 1080 && y < height * (1 - 174 / 1080));
      const hit = scene.pick(x, y);
      assert.deepEqual([hit.inside, hit.col, hit.row], [true, p.flip ? p.cols - 1 - i : i, row]);
    }
    for (const fraction of [0.1, 0.35, 0.5, 0.65, 0.9]) {
      const x = width * fraction, y = height * (0.3 + fraction * 0.4);
      scene.look(8, 1, 12);
      scene.projectCamera(width, height);
      const hit = scene.pick(x, y);
      const v = new T.Vector3(hit.x, 0, hit.y).project(scene.camera);
      near((1 + v.x) * width / 2, x);
      near((1 - v.y) * height / 2, y);
    }
  }
});

test('3D 真机位在捏合、瞄准连续帧、松手及招募聚焦时各自遵守上限', () => {
  const before = globalThis.document;
  try {
    globalThis.document = { getElementById() {} };
    const scene = plotScene(layoutPlots(c.map.plot), 0, () => true);
    const g = { world: { all: [], tick: 1, defs: {}, warnings: [] },
      self: { plotUnits: [], pylons: [] }, players: [], speed: 1 };
    scene.home();
    scene.draw(g, 10);
    scene.panZoom({ distance: 300, x: 600, y: 360, span: scene.span, px: scene.px, cx: scene.x, cz: scene.z },
      { distance: 10, x: 600, y: 360 });
    scene.draw(g, 20);
    const normal = scene.camera.position.y;
    const cap = cameraFrame(c.map, 1200, 720, 0, 0, Infinity).height;
    near(scene.viewHeight, cap);
    g.action = 'N';
    const beforeAim = scene.camera.position.clone();
    scene.draw(g, 30);
    assert.deepEqual(scene.camera.position, beforeAim);
    near(scene.viewHeight, cap);
    scene.look(8, 1, 12);
    scene.draw(g, 35);
    const moved = scene.camera.position.clone();
    assert.notDeepEqual(moved, beforeAim);
    g.action = '';
    scene.draw(g, 40);
    assert.deepEqual(scene.camera.position, moved);
    g.action = 'Q';
    scene.recruitView();
    scene.draw(g, 50);
    assert.ok(scene.viewHeight < 11 && scene.camera.position.y < normal);
    assert.ok(scene.pick(600, 360).inside);
  } finally {
    globalThis.document = before;
  }
});

test('RB deploy overlay leaves occupied tiles and seams clear, culls offscreen models and preserves picks', () => {
  const before = globalThis.document;
  const plots = layoutPlots(c.map.plot);
  const d = unit('enemy_1025_reveng');
  try {
    globalThis.document = { getElementById() {} };
    for (const slot of [0, 3]) {
      const p = plots[slot];
      const self = { plotUnits: [{ id: 1, unitId: d.id, row: 0, col: 0 }], pylons: [{ row: 0, col: -1 }] };
      const world = { all: [], tick: 1, defs: { [d.id]: d }, warnings: [] };
      const g = { world, self, players: [], action: 'Q', valid: true, hover: { inside: true, row: 0, col: 2 }, speed: 1 };
      let draws = 0;
      const scene = plotScene(plots, slot, () => { draws++; return true; });
      scene.home();
      scene.draw(g, 10);
      assert.equal(draws, 1);
      const { deployfalse: deploy, focusfalse: focus } = scene.batches;
      assert.equal(deploy.count, p.cols * p.rows - 1);
      assert.equal(focus.count, 1);
      for (const mesh of [deploy, focus]) {
        assert.ok(mesh.material.transparent && !mesh.material.depthWrite);
        const color = new T.Color();
        mesh.getColorAt(0, color);
        assert.ok(color.g > color.b && color.g > color.r);
        const matrix = new T.Matrix4();
        mesh.getMatrixAt(0, matrix);
        assert.ok(matrix.elements[0] < 1 && matrix.elements[10] < 1);
        const point = new T.Vector3().setFromMatrixPosition(matrix).project(scene.camera);
        const pick = scene.pick((1 + point.x) * 600, (1 - point.y) * 360);
        assert.deepEqual([pick.row, pick.col], [0, mesh === deploy ? 1 : 2]);
      }
      assert.ok(deploy.material.opacity < focus.material.opacity && focus.material.opacity < 0.5);
      const shadow = scene.batches.shadowfalse;
      assert.ok(shadow.isInstancedMesh && shadow.material.map.isCanvasTexture && !shadow.material.depthWrite);
      assert.equal(shadow.count, 1);
      g.action = null;
      scene.look(0, 0, 11);
      scene.draw(g, 20);
      assert.equal(draws, 1);
      assert.equal(shadow.count, 0);
      g.action = 'Q';
        scene.home();
        let locks = 0;
        scene.bridge.drawLock = () => { locks++; };
        world.defs[d.id] = { ...d, tier: 1, mergeable: true };
        self.plotUnits = [0, 1, 2].map((col) => ({ id: col + 1, unitId: d.id, row: 0, col, locked: col === 2 }));
        scene.draw(g, 30);
        const rings = scene.batches.mergefalse;
        assert.equal(locks, 1);
        assert.equal(rings.count, 2);
        assert.equal(shadow.count, 3);
        try {
          updateSettings({ rbUnitShadows: false });
          scene.draw(g, 31);
          assert.equal(shadow.count, 0);
        } finally {
          updateSettings({ rbUnitShadows: true });
        }
        for (const tier of [1, 2, 0]) {
          g.highlightTier = tier;
          scene.draw(g, 40 + tier);
          assert.equal(shadow.count, 3);
          assert.equal(scene.batches.tierfalse.count, tier === 1 ? 3 : 0);
          assert.equal(rings.count, 2);
        }
        const { innerRadius, outerRadius, thetaSegments } = rings.geometry.parameters;
        assert.deepEqual([innerRadius, outerRadius, thetaSegments], [0.44, 0.5, 48]);
    }
  } finally {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
  }
});

test('RB workshop preview is aligned to the left on both sides, green on free cells and red on overlaps', () => {
  const plots = layoutPlots(c.map.plot);
  for (const slot of [0, 3]) {
    const p = plots[slot], scene = plotScene(plots, slot, () => true);
    const self = { plotUnits: [], pylons: [{ col: -1, row: 1 }] };
    const world = { all: [], tick: 1, defs: {}, warnings: [] };
    const g = { world, self, players: [], action: 'engineeringBay', valid: true, speed: 1,
      hover: { workshop: true, col: -2, row: 2 } };
    scene.home();
    for (const [key, col, row, valid, size, count] of [
      ['engineeringBay', -2, 2, true, 2, 12],
      ['ghostAcademy', -2, 0, false, 2, 12],
      ['S', -1, 1, false, 1, 15],
      ['S', -1, 0, true, 1, 15],
    ]) {
      Object.assign(g, { action: key, valid, hover: { workshop: true, col, row } });
      scene.draw(g, ++world.tick * 16);
      const { deployfalse: tiles, footprintfalse: hover } = scene.batches;
      assert.equal(tiles.count, count);
      const m = new T.Matrix4(), color = new T.Color();
      for (let i = 0; i < tiles.count; i++) {
        tiles.getMatrixAt(i, m);
        assert.ok(m.elements[12] > p.left && m.elements[12] < p.originX);
      }
      assert.equal(hover.count, 1);
      assert.ok(hover.material.transparent && !hover.material.depthWrite && !hover.material.depthTest);
      hover.getMatrixAt(0, m);
      hover.getColorAt(0, color);
      assert.equal(color.g > color.r, valid);
      near(m.elements[12], p.originX + col + size / 2);
      near(m.elements[14], p.originY + row + size / 2);
      near(m.elements[0], size - 0.09);
      near(m.elements[10], size - 0.09);
    }
  }
});

test('批 C · 红蓝高台与待命棋子同格，预览不占建筑实例，非法格变红', (t) => {
  const before = globalThis.document;
  globalThis.document = { getElementById() {} };
  t.after(() => { globalThis.document = before; });
  const plots = layoutPlots(c.map.plot);
  for (const slot of [0, 3]) {
    const p = plots[slot], d = unit('rb_op_shu');
    let foot;
    const scene = plotScene(plots, slot, (id, def, u, x, y) => {
      foot = [x, y];
      return true;
    });
    const model = new T.InstancedMesh(benchGeometry(), new T.MeshBasicMaterial(), 16);
    scene.facilities.bench = model;
    const site = { col: -1, row: 4 };
    const self = { plotUnits: [{ ...site, id: 1, unitId: d.id }], pylons: [], benches: [site] };
    const world = { all: [], tick: 1, defs: { [d.id]: d }, warnings: [] };
    const g = { world, self, players: [], action: 'bench', valid: true, speed: 1,
      hover: { workshop: true, col: -2, row: 4 } };
    scene.home();
    scene.draw(g, 5);
    assert.equal(model.count, 1);
    assert.equal(scene.batches.deployfalse.count, 15);
    const m = new T.Matrix4();
    model.getMatrixAt(0, m);
    near(m.elements[12], p.originX - 0.5);
    near(m.elements[14], p.originY + 4.5);
    const v = new T.Vector3(0, BENCH_TOP, 0).applyMatrix4(m).project(scene.camera);
    near(foot[0], (1 + v.x) * 600);
    near(foot[1], (1 - v.y) * 360);
    scene.batches.shadowfalse.getMatrixAt(0, m);
    near(m.elements[13], 0.04 + BENCH_TOP + 0.026);
    assert.ok(scene.ghost.visible && scene.ghost.material.color.g > scene.ghost.material.color.r);
    g.valid = false;
    g.hover.col = -1;
    scene.draw(g, 10);
    assert.ok(scene.ghost.material.color.r > scene.ghost.material.color.g);
    g.action = '';
    scene.draw(g, 15);
    assert.equal(scene.ghost.visible, false);
  }
});

test('RB both teams render and pick only allied facilities and units, including mirrored plots', () => {
  const before = globalThis.document;
  const plots = layoutPlots(c.map.plot);
  const d = unit('enemy_1025_reveng');
  try {
    globalThis.document = { getElementById() {} };
    for (const slot of [0, 3]) {
      const ally = plots[slot + 1], enemy = plots[slot ? 0 : 3];
      const scene = plotScene(plots, slot, () => true);
      for (const key of Object.keys(facilities))
        scene.facilities[key] = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 6);
      const players = plots.map((p) => ({
        slot: p.slot, side: p.flip ? 'RED' : 'BLUE', engineeringBay: { col: -2, row: 0 }, ghostAcademy: { col: -2, row: 2 },
        casual: true, converter: { col: -2, row: 6 },
        plotUnits: [{ id: 100 + p.slot, unitId: d.id, col: 3, row: 4 }], pylons: [{ col: -1, row: 4 }],
      }));
      const world = { all: [], tick: 1, defs: { [d.id]: d }, warnings: [] };
      const g = { slot, players, self: players[slot], world, speed: 1 };
      const click = (x, z, height) => {
        const point = new T.Vector3(x, height, z).project(scene.camera);
        const pick = scene.pick((1 + point.x) * 600, (1 - point.y) * 360);
        assert.ok(!pick.inside && !pick.facility);
        return inspectPlot(g, scene.alliedPlots, pick);
      };
      scene.home();
      g.panel = 'engineeringBay';
      scene.draw(g, 5);
      const home = plots[slot];
      const anchor = new T.Vector3(home.left + 1, 1, home.originY + 1).project(scene.camera);
      near(scene.detailAnchor.x, (1 + anchor.x) * 600);
      near(scene.detailAnchor.y, (1 - anchor.y) * 360);
      g.panel = '';
      scene.look(ally.cx, ally.cz, 11);
      scene.draw(g, 10);
      assert.equal(scene.batches.ringfalse?.count ?? 0, 0);
      for (const mesh of Object.values(scene.facilities)) assert.equal(mesh.count, 3);
      const dir = ally.flip ? 1 : -1;
      for (const [key, x, z, h] of [
        ['unit', ally.cx + 1 + dir * 1.5, ally.cz + 0.5, 0.4],
        ['pylon', ally.left + 1.5, ally.cz + 0.5, 0.3],
        ['engineeringBay', ally.left + 1, ally.originY + 1, 1],
        ['ghostAcademy', ally.left + 1, ally.originY + 3, 0.6],
        ['converter', ally.left + 1, ally.originY + 7, 0.6],
      ]) {
        g.plotInfo = click(x, z, h);
        assert.equal(g.plotInfo?.key, key);
        assert.equal(g.plotInfo.slot, ally.slot);
        scene.draw(g, 20);
        assert.ok(scene.detailAnchor?.gap > 0);
        if (key === 'engineeringBay' || key === 'ghostAcademy') assert.equal(scene.batches.ringfalse?.count ?? 0, 0);
      }
      for (const [key, dz] of [['engineeringBay', 1], ['ghostAcademy', 3]]) {
        const mat = new T.Matrix4();
        scene.facilities[key].getMatrixAt(1, mat);
        near(mat.elements[12], ally.left + 1);
        near(mat.elements[14], ally.originY + dz);
        for (const dx of [0.5, 1.5]) for (const dy of [-0.5, 0.5])
          assert.equal(click(ally.left + dx, ally.originY + dz + dy, 0)?.key, key);
      }
      players[ally.slot].ghostAcademy = null;
      scene.draw(g, 30);
      assert.equal(scene.facilities.ghostAcademy.count, 2);
      players[ally.slot] = null;
      scene.draw(g, 40);
      assert.equal(scene.detailAnchor, null);
      assert.equal(scene.facilities.pylon.count, 2);
      scene.look(enemy.cx, enemy.cz, 11);
      scene.draw(g, 50);
      for (const dx of [0.5, 1.5]) for (let j = 0; j < 8; j++)
        assert.equal(click(enemy.left + dx, enemy.originY + j + 0.5, 0), null);
      assert.equal(inspectPlot(g, plots, { x: enemy.cx, y: enemy.cz }), null);
    }
  } finally {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
  }
});

test('RB cosmetic fog skips tiny motions, keeps feathering, updates visibility and picks every tick', () => {
  const before = globalThis.document;
  const scene = new T.Scene();
  let pixels;
  const ctx = {
    setTransform() {}, fillRect() {}, createLinearGradient: () => ({ addColorStop() {} }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { pixels = image.data; },
  };
  const canvas = { getContext: () => ctx };
  const fog = new FogOfWar('BLUE', c.map);
  const ally = { x: 0, y: 0, side: 'BLUE', id: 1, hp: 1, radius: 0.5 };
  const enemy = { ...ally, side: 'RED', id: 2, x: 5.01 };
  const w = { tick: 1, all: [ally, enemy] };
  let paint;
  try {
    globalThis.document = { createElement: () => canvas };
    paint = fogOverlay(T, scene, fog, c.map);
  } finally {
    if (before === undefined) delete globalThis.document;
    else globalThis.document = before;
  }
  const tex = scene.children[0].material.alphaMap;
  const step = () => { fog.update(w); paint(); w.tick++; };
  step();
  const version = tex.version;
  const overlay = scene.children[0];
  const shader = { uniforms: {}, fragmentShader: '#include <alphamap_fragment>' };
  overlay.material.onBeforeCompile(shader);
  assert.deepEqual(shader.uniforms.deckRow.value.toArray(), [-40, -8, 16, 15]);
  assert.deepEqual(shader.uniforms.mapRect.value.toArray(), [-50, 21, 100, -42]);
  assert.deepEqual(shader.uniforms.deckHalf.value.toArray(), [6, 4]);
  assert.deepEqual(shader.uniforms.laneHalf.value.toArray(), [48, 7]);
  assert.ok(overlay.geometry.parameters.width >= 200 && overlay.geometry.parameters.height >= 90);
  assert.equal(canvas.width, 1600);
  assert.equal(tex.magFilter, T.LinearFilter);
  const gray = (x) => pixels[4 * (-16 * c.map.yBounds[0] * canvas.width + 16 * (x - c.map.xBounds[0]))];
  assert.equal(gray(0), 0);
  assert.ok(gray(5) > 0 && gray(5) < 255);
  assert.equal(gray(7), 255);
  // Both rendering backends must read this exact texture, not a second
  // binary mask at r. Reprojected UVs follow the two canvas conventions.
  const mat = new T.MeshBasicMaterial();
  fadeGroundFx(mat, fog.surface);
  const program = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
  mat.onBeforeCompile(program);
  assert.equal(program.uniforms.rbSight.value, tex);
  assert.equal(mat.depthWrite, false);
  assert.match(program.fragmentShader, /diffuseColor.a \*= 1.0 - texture2D/);
  const mask = fxFogFilter({
    Texture: { from: (image) => ({ image, update() {} }) },
    Filter: class {
      constructor(vertex, fragment, uniforms) {
        this.fragment = fragment;
        this.uniforms = uniforms;
      }
    },
  }, fog);
  assert.equal(mask.filter.uniforms.sight.image, canvas);
  assert.match(mask.filter.fragment, /1.0 - texture2D\(sight/);
  const ramp = Array.from({ length: 34 }, (_, i) => 255 - gray(4.375 + i / 16));
  assert.ok(ramp.every((v, i) => !i || (v <= ramp[i - 1] && ramp[i - 1] - v < 14)));
  assert.ok(new Set(ramp).size > 28);
  assert.equal(fog.pick(enemy), undefined);
  ally.x = 0.02;
  step();
  assert.equal(tex.version, version);
  assert.equal(fog.pick(enemy), 2);
  ally.x = 0.04;
  step();
  assert.equal(tex.version, version + 1);
  ally.hp = 0;
  step();
  assert.equal(tex.version, version + 2);
  assert.equal(fog.pick(enemy), undefined);
  // Compare the optimized spans with the unskipped scalar blend at both
  // clipped edges and overlapping, non-integral circles.
  w.all = [-49, -47.4, 0.02, 2, 49].map((x, i) => ({
    ...ally, x, y: i % 2 ? 6.25 : -6, id: i + 1, hp: 1, range: 5 + i * 0.5,
  }));
  step();
  const ref = new Uint32Array(canvas.width * canvas.height).fill(0xffffffff);
  for (const { x, y, r } of fog.circles) {
    const cx = Math.round((x - c.map.xBounds[0]) * 16), cy = Math.round((y - c.map.yBounds[0]) * 16);
    const outer = r * 16 + 24;
    for (let j = Math.max(0, cy - outer); j < Math.min(canvas.height, cy + outer); j++) {
      for (let i = Math.max(0, cx - outer); i < Math.min(canvas.width, cx + outer); i++) {
        const d = Math.hypot(i - cx + 0.5, j - cy + 0.5);
        const t = Math.max(0, Math.min(1, (d - outer + 34) / 34));
        const k = j * canvas.width + i;
        const value = Math.floor((ref[k] & 255) * Math.round(255 * t * t * (3 - 2 * t)) / 255);
        ref[k] = 0xff000000 + 0x010101 * value;
      }
    }
  }
  const newPixels = new Uint32Array(pixels.buffer);
  assert.equal(ref.findIndex((n, i) => n !== newPixels[i]), -1);
});

test('同相位远景干员共享施法画面，每帧更新，错开起手或拉近后独立播放', () => {
  const d = units.find(u => u.casting?.type === 'dawn'), b = bridge(d);
  const a = { ...d, id: 1, enginePose: { start: 9, clip: d.casting.clip, loop: true } };
  const other = { ...a, id: 2 };
  const fog = { world: { all: Array(201) }, units: new Map([[1, a], [2, other]]), tick: 10 };
  b.bars.clear = () => {};
  Object.assign(b.renderer, { width: 640, height: 480 });
  function paint(px) {
    b.tick = fog.tick++;
    b.begin(640, 480, fog);
    for (const u of fog.units.values())
      assert.ok(b.draw(u.id, d, u, 128, 256, px, u === other, 1 / 60, 201, u.enginePose));
  }
  paint(34);
  const rig = b.renderer.raster;
  assert.ok(rig && b.actors.get(1).shared);
  assert.equal(b.actors.get(1).sprite.texture, b.actors.get(2).sprite.texture);
  const track = rig.state.getCurrent(0), time = track.trackTime;
  paint(34);
  near(track.trackTime - time, 1 / 60);
  other.enginePose = { ...a.enginePose, start: 10 };
  paint(34);
  assert.ok(!b.actors.get(1).shared && !b.actors.get(2).shared);
  other.enginePose = a.enginePose;
  paint(80);
  assert.ok(!b.actors.get(1).shared && !b.actors.get(2).shared);
});

test('RB dense shared attack frames reuse texture across shot ticks and reuse health quads', () => {
  const d = unit('enemy_1025_reveng'), b = bridge(d);
  const shoot = (tick, count = 480) => {
    b.frame++;
    b.barCount = 0;
    b.tick = tick;
    const actor = { hp: 1, maxHp: 2, shot: tick, cd: 1, interval: 10 };
    assert.ok(b.draw(1, d, actor, 100, 120, 35, false, 0.05, count));
    return b.actors.get(1).sprite.texture;
  };
  const texture = shoot(10), first = b.barLayer.children[0];
  assert.equal(shoot(20), texture);
  assert.equal(shoot(21, 190), texture);
  assert.equal(b.barLayer.children[0], first);
  assert.equal(b.poses.size, 1);
  const rig = b.renderer.raster;
  b.alpha = 0.9;
  assert.notEqual(shoot(30), texture);
  assert.equal(b.renderer.raster, rig);
  assert.equal(b.bakers.size, 1);
  b.barCount = 0;
  b.renderer = { render() {}, view: { dataset: {} } };
  b.end();
  assert.ok(b.barLayer.children.every((v) => !v.visible));
  b.frame += 91;
  b.end();
  assert.equal(b.bakers.size, 0);
  assert.equal(b.poses.size, 0);
});

test('小额净回血一秒内按对象累计显示，不伪造溢出量或跨对象相加', () => {
  const a = {}, b = {};
  assert.equal(healLabel(a, 9, 1), 0);
  assert.equal(healLabel(b, 89, 2), 0);
  assert.equal(healLabel(a, 27, 3), 0);
  assert.equal(healLabel(a, 89, 11), 125);
  assert.equal(healLabel(b, 110, 13), 110);
  assert.equal(healLabel(a, 164, 14), 164);
});

test('RB 480 simultaneous hits keep all health changes but bound labels and sparks', () => {
  const old = settingsStore.get();
  updateSettings({ damageNumbers: true, glowFx: true });
  try {
    const d = unit('enemy_1025_reveng');
    const all = Array.from({ length: 480 }, (_, i) => ({
      ...d, x: 0, y: 0, side: 'BLUE', id: i + 1, hp: 2, maxHp: 2, tier: i < 460 ? 1 : 6,
    }));
    const world = { c, tick: 1, all, warnings: [] };
    const fog = new FogOfWar('BLUE', c.map);
    let labels = 0, sparks = 0, hits = 0;
    const fx = Object.assign(Object.create(BattleFx.prototype), {
      views: new Map(), cam: {}, settings: {}, shots: [], native: [], world, tick: 0, hits: new Map(),
      fx: { update() {}, configure() {}, sample() { return true; },
        damage(v, diff, type, src, extra, opts) {
          hits++;
          if (fx.settings.damageNumbers) labels++;
          if (!opts.noSpark) sparks++;
        } },
      official: { wiring: {}, system: { active: false }, configure() {}, update() {} },
      clip() {},
    });
    for (let tick = 1; tick <= 2; tick++) {
      world.tick = tick;
      for (const u of all) u.hp = 3 - tick;
      fog.update(world);
      fx.update({ c, fog, px: 80, camera: { fov: 26 } }, world, () => [128, 256], 640, 480, 0, () => 80);
    }
    assert.deepEqual([hits, labels, sparks], [480, 24, 16]);
  } finally {
    updateSettings(old);
  }
});
﻿
test('多遥密集破泡同格同一步合并，单步至多八个，浮空回退环不随绘制帧重复', () => {
  const w = { tick: 12 };
  const fx = Object.assign(Object.create(BattleFx.prototype), { native: [], shots: [], hits: new Map() });
  fx.listen(w);
  for (let i = 0; i < 120; i++)
    w.onNativeFx('operator', { x: Math.floor(i / 4), y: 0, key: 'haruka_talent_01_buff_hit' }, i);
  assert.equal(fx.native.length, 8);
  assert.equal(fx.native[1][1].x, 1);
  w.tick++;
  w.onNativeFx('operator', { x: 0, y: 0, key: 'haruka_talent_01_buff_hit' }, 3);
  assert.equal(fx.native.length, 9);
  let rings = 0;
  const v = { unit: { id: 6, lift: {} }, shown: true };
  fx.official = { system: { active: false }, wiring: {} };
  fx.fx = { glowFx: true, skillFx: true, claim: () => true, ring: () => rings++ };
  for (let frame = 0; frame < 60; frame++) fx.statusEffects(v, 12);
  assert.equal(rings, 1);
});

test('批 E · 全池骨骼可匹配死亡片段，学徒在独立和共享姿态均完整掉罐并淡出', () => {
  const names = ['A_Die_End', 'A_Die_Loop', 'A_Die_Begin'];
  assert.deepEqual(deathClips(names.map((name) => ({ name }))), [...names].reverse());
  assert.deepEqual(deathClips([{ name: 'Die_End' }, { name: 'Die_Begin' }]), ['Die_Begin', 'Die_End']);
  assert.deepEqual(deathClips([{ name: 'Die' }, { name: 'A_Die' }], 'A_Die'), ['A_Die']);
  const { BLUE, RED } = require('../data/rb_units_report.json').structureSkins;
  for (const d of [...units, c.outpost, c.structuresBlue.statue, c.patrol, BLUE, RED]) {
    const animations = readSkeleton(d.skel).animations;
    const clips = deathClips(animations, d.dieClip, d.idleClip);
    assert.ok(clips.length, d.id ?? d.modelId);
    if (d.dieClip) assert.equal(clips[0], d.dieClip);
  }
  for (const count of [1, 121]) {
    const d = unit('enemy_10156_mncrer'), b = bridge(d);
    draw(b, d, count, { x: 2, y: 3, side: 'BLUE' });
    const a = b.actors.get(1);
    a.unit.dead = true;
    b.fog = { side: 'BLUE' };
    b.frame++;
    let shadow;
    const run = (now) => b.drawDeaths((x, y) => [x * 10, y * 10], () => 80, (_, alpha) => { shadow = alpha; }, now);
    run(0);
    const corpse = b.corpses[0], s = corpse.sprite;
    assert.equal(b.actors.size, 0);
    assert.equal(s.state.getCurrent(0).animation.name, 'Die');
    assert.ok(corpse.fade > 1100);
    run(600);
    near(s.state.getCurrent(0).trackTime, 0.6);
    assert.equal(s.x, 20);
    run(corpse.fade + 275);
    near(s.alpha, 0.5);
    near(shadow, s.alpha);
    run(corpse.fade + 551);
    assert.ok(s.destroyed && !b.corpses.length);
  }
});

test('批 E · 大批死亡淘汰最老姿态，离开视野不触发死亡', () => {
  const d = unit('enemy_10156_mncrer'), b = bridge(d);
  for (let i = 0; i < DEATH_CAP + 10; i++) {
    const u = { ...d, x: i, y: 0, maxHp: 1, hp: 1, side: 'BLUE' };
    b.draw(i, d, u, 50, 100, 60, false, 0, 1);
    u.dead = i !== 0;
  }
  b.fog = { side: 'BLUE' };
  b.frame++;
  const run = (ms) => b.drawDeaths(() => [0, 0], () => 60, null, ms);
  run(0);
  assert.equal(b.corpses.length, DEATH_CAP + 6);
  run(121);
  assert.equal(b.corpses.length, DEATH_CAP);
  assert.equal(b.corpses[0].x, 10);
  run(9000);
  assert.equal(b.corpses.length, 0);
});

test('批 E · 观战席读条在头顶按剩余比例描弧，归零隐藏', () => {
  const b = bridge(unit('rb_op_closur')), arcs = [];
  b.bars = new Proxy({}, { get: (_, key) => (...args) => {
    if (key === 'arc') arcs.push(args);
    return b.bars;
  } });
  const label = new P.Container();
  b.timers = [label];
  b.renderer.resize = () => {};
  b.begin(800, 600);
  b.drawCooldown(300, 250, 80, 899, 1800, 10);
  assert.equal(label.text, '90');
  assert.ok(label.visible && label.y + 26 < 250);
  near(arcs[0][4] - arcs[0][3], Math.PI * 899 / 900);
  b.begin(800, 600);
  b.drawCooldown(300, 250, 80, 0, 1800, 10);
  assert.ok(!label.visible && arcs.length === 1);
});

test('F1 · 原生盾跟随计次和质量切换，破盾立即释放，火墙纵向展开并裁剪迷雾', () => {
  const idx = require('../public/assets/local/fx/index.json');
  const wiring = Object.assign(Object.create(RbWiring.prototype), {
    idx, loops: new Map(),
    playOn(key) {
      assert.ok(require('../public/assets/local/fx/' + idx.prefabs[key].file));
      return { key, alive: true, kill() { this.alive = false; } };
    },
  });
  const v = { id: 7, unit: { ...unit('rb_op_nearl2'), hitShield: 4 } };
  const key = shieldPrefab(v.unit, 1);
  for (const [quality, count, n] of [['low', 1, 14], ['medium', 2, 22], ['high', 4, 32]]) {
    wiring.ward(v, key, quality);
    assert.equal(wiring.loops.size, count);
    const calls = [];
    const system = {
      active: true, time: 1,
      lib: { def: (k) => require('../public/assets/local/fx/' + idx.prefabs[k].file) },
      spawn(k, { pos }, opts) {
        assert.ok(idx.prefabs[k]);
        calls.push({ k, pos, opts });
        return { alive: true, effect: {}, kill() { calls.pop(); } };
      },
    };
    const lines = [];
    const scene = { bridge: { fx: { official: { system }, fx: { skillFx: true } } },
      batch: (...args) => lines.push(args), fxQuality: 'high' };
    const w = { tick: 3, c, firewalls: [{ start: 1, end: 151, x: 2, y: 0, dir: -1, half: 4.0625 }] };
    drawFirewalls(scene, w);
    assert.equal(calls.length, 20);
    assert.ok(calls.some((a) => a.k.endsWith('_l_u_end')));
    const offsets = calls.map(({ pos }) => pos[1] + 9);
    assert.deepEqual([Math.min(...offsets), Math.max(...offsets)], [-4.0625, 4.0625]);
    assert.equal(lines.length, 0);
    scene.fxQuality = quality;
    system.lite = quality === 'medium';
    if (quality === 'high') system.spawn = () => null;
    w.firewalls[0].y = 1;
    scene.bridge.fx.fx.skillFx = false;
    drawFirewalls(scene, w);
    assert.equal(calls.length, 0);
    scene.bridge.fx.fx.skillFx = true;
    drawFirewalls(scene, w);
    assert.equal(lines.length, 2);
    for (const [shape, x, y, , , length] of lines)
      assert.deepEqual([shape, x, y, length], ['wallHint', 2, 1, 8.125]);
    w.tick = 151;
    drawFirewalls(scene, w);
    assert.equal(lines.length, 2);
    assert.equal(scene.wallHandles.size, 0);
  }
  const previous = v.ward.slice();
  v.unit.hitShield = 1;
  wiring.ward(v, key, 'high');
  assert.ok(previous[0].alive && previous.slice(1).every((h) => !h.alive));
  v.unit.hitShield = 0;
  wiring.ward(v, shieldPrefab(v.unit, 1), 'high');
  assert.ok(!previous[0].alive && !wiring.loops.size);
  for (const family of ['1101', '1169', '1172', '1249', '1292', '1377', '1509', '1511',
    '1517', '1528', '2008', '2082', '8010', '10127', '10210', '10097']) {
    const id = shieldPrefab({ family, hp: 1, armorEnd: 2, frontGuard: true }, 1);
    assert.ok(idx.prefabs[id], id);
    if (family === '1101') assert.equal(id, idx.generic.status.shield);
  }
});

test('F1 · 炎佑原生 Move，三位干员切换基建行军骨骼，耀骑士召唤物起止片段存在', () => {
  const yan = unit('enemy_9012_acloon');
  const idx = require('../public/assets/local/fx/index.json');
  assert.equal(idx.units[yan.id].modes[0].attack.projectileKey, 'projectile_enemy_acloon');
  const lines = [];
  const wiring = Object.assign(Object.create(RbWiring.prototype), {
    idx, loops: new Map(), unitOf: (v) => idx.units[v.unit.id],
    ofx: { spawn(key, { pos }, { track }) {
      assert.equal(key, 'enemy_acloon_skill_loop_2_line');
      track({ anchor: pos, linkLines: (a, b) => lines.push([a, b]) });
      return { alive: true, kill() { this.alive = false; } };
    } },
  });
  const src = { id: 5, unit: yan, x: 1, y: 3, z: 1 }, dst = { id: 6, unit: yan, x: 4, y: 5, z: 0 };
  wiring.flameLine(src, dst);
  wiring.flameLine(src, dst);
  assert.equal(lines.length, 1);
  assert.ok(lines.flat(2).every(Number.isFinite));
  wiring.flameLine(src, null);
  assert.equal(wiring.loops.size, 0);
  assert.ok(readSkeleton(yan.skel).animations.some((a) => a.name === 'Move'));
  for (const id of ['rb_op_nearl2', 'rb_op_yu', 'rb_op_blaze2']) {
    const d = unit(id), b = bridge(d);
    assert.ok(!b.data.get(d.skel).animations.some((a) => /move|walk|run/i.test(a.name)));
    draw(b, d, 1, { moving: true });
    assert.equal(b.actors.get(1).clip, 'Move');
    draw(b, d, 1);
    assert.ok(!b.actors.get(1).sprite.state.tracks[1]);
  }
  const token = readSkeleton('/assets/spine/token/token_10019_nearl2_sword/token_10019_nearl2_sword_epoque_17.skel');
  for (const name of ['Start', 'Idle', 'End']) assert.ok(token.animations.some((a) => a.name === name));
});

test('批 E · 呼啸骑士首次接敌光盾完整持续，吸收盾、计次盾与法术屏障破裂即撤', () => {
  const saved = settingsStore.get(), old = globalThis.document;
  const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
  try {
    globalThis.document = { getElementById() {} };
    for (const d of units.filter((d) => d.family === '1101')) {
      const w = new RbWorld(c, units, 1);
      w.all = [];
      w.spawn({ side: 'BLUE', ownerId: 1, buffs, spawns: [{ unitId: d.id, x: 0, y: 0 }] });
      const u = w.all[0];
      u.speed = 0;
      for (let i = 0; i < 250; i++) w.stepTick();
      assert.equal(shieldTint(u, w.tick), 0);
      w.spawn({ side: 'RED', ownerId: 4, buffs, spawns: [{ unitId: 'enemy_1002_nsabr', x: 2, y: 0 }] });
      w.stepTick();
      const until = w.tick + d.adapted.armor.ticks;
      assert.equal(u.armorEnd, until);
      w.all.pop();
      const scene = plotScene(layoutPlots(c.map.plot), 0, () => true);
      scene.look(0, 0, 10);
      const g = { world: w, self: { side: 'BLUE', plotUnits: [], pylons: [] }, players: [], speed: 1 };
      for (const rbFxQuality of ['low', 'medium', 'high']) {
        updateSettings({ rbFxQuality, rbAutoFx: false, glowFx: true });
        scene.draw(g, w.tick * 100);
        assert.equal(scene.batches.wardfalse.count, 1);
      }
      while (w.tick < until - 1) w.stepTick();
      assert.ok(shieldTint(u, w.tick));
      w.stepTick();
      assert.equal(shieldTint(u, w.tick), 0);
      scene.draw(g, w.tick * 100);
      assert.equal(scene.batches.wardfalse.count, 0);
    }
    const mirror = units.find((d) => d.family === '1329');
    assert.ok(shieldTint(mirror, 1));
    assert.equal(shieldTint({ ...mirror, decay: mirror.native.talent['def_reduce.max_stack_cnt'] }, 1), 0);
    const manfred = units.find((d) => d.leader === '1528');
    assert.ok(shieldTint(manfred, 1));
    assert.equal(shieldTint({ ...manfred, unshielded: 5 }, 1), 0);
    for (const [family, key] of [['1249', 'hitShield'], ['2008', 'barrier'], ['1509', 'artsBarrier'], ['10127', 'engineShield']]) {
      const w = new RbWorld(c, units, 1);
      w.all = [];
      const d = units.find((d) => d.family === family);
      w.spawn({ side: 'BLUE', ownerId: 1, buffs, spawns: [{ unitId: d.id, x: 0, y: 0 }] });
      w.spawn({ side: 'RED', ownerId: 4, buffs, spawns: [{ unitId: 'enemy_1002_nsabr', x: 0.9, y: 0 }] });
      const [u, v] = w.all;
      v.cd = 200;
      w.stepTick();
      assert.ok(u[key] > 0 && shieldTint(u, w.tick), key);
      u.hp = u.maxHp = 100000;
      v.atk = 10000;
      damage(v, u, c, 1, 'ARTS');
      assert.equal(u[key], 0, key);
      assert.equal(shieldTint(u, w.tick), 0, key);
    }
  } finally {
    globalThis.document = old;
    updateSettings(saved);
  }
});

test('批 E · 死亡施术者离开视图后仍在可见落点显示治疗波纹，迷雾外不播放', () => {
  const calls = [];
  const fx = Object.assign(Object.create(BattleFx.prototype), {
    views: new Map(), official: {}, native: [],
    fx: { glowFx: true, claim: () => true, zone: (...p) => calls.push(p), ring: (...p) => calls.push(p) },
  });
  for (const x of [1, 2]) fx.native.push(['explode', { x, y: 3, r: 1.2, kind: 'heal' }, 9]);
  fx.nativeEffects({ point: (x) => x === 1 });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, 4), [1, -3, 0, 1.2]);
  assert.deepEqual(calls[1].slice(0, 5), [1, -3, 0.08, 0.1, 1.2]);
});

test('咸鳞汁推荐者首击播完才切换空桶攻击，行军和死亡不再携桶', () => {
  for (const d of units.filter((u) => u.family === '10044')) {
    const b = bridge(d);
    const state = { shot: 10, cd: 15, interval: 30, spentShot: 10,
      attackClip: 'B_Attack', idleClip: 'B_Idle', moveClip: 'B_Move' };
    for (const [tick, clip] of [[14, 'Attack'], [25, 'B_Idle'], [40, 'B_Attack'], [60, 'B_Move']]) {
      if (tick === 40) state.shot = tick;
      draw(b, d, 1, { ...state, tick, moving: tick === 60 });
      assert.equal(b.actors.get(1).clip, clip);
    }
    assert.deepEqual(deathClips(b.data.get(d.skel).animations, d.dieClip, state.idleClip), ['B_Die']);
  }
});

test('虚幻投弹动作播完后只使用空载动作，阵亡按形态选择', () => {
  const d = unit('enemy_1070_iced'), b = bridge(d);
  const animations = b.data.get(d.skel).animations;
  const state = { shot: 10, cd: 10, interval: 10 };
  const clip = (tick) => {
    draw(b, d, 1, { ...state, tick });
    return b.actors.get(1).clip;
  };
  assert.deepEqual(deathClips(animations, d.dieClip, d.idleClip), ['Die']);
  assert.equal(clip(10), 'Attack');
  const track = b.actors.get(1).sprite.state.tracks[0];
  Object.assign(state, { bombed: true, bombShot: 10, idleClip: 'Idle_2', attackClip: 'Idle_2', moveClip: 'Move_Loop_2' });
  assert.equal(clip(19), 'Attack');
  assert.equal(b.actors.get(1).sprite.state.tracks[0], track);
  assert.deepEqual(deathClips(animations, d.dieClip, state.idleClip), ['Die_2']);
  for (state.shot = 20; state.shot <= 180; state.shot += 10) assert.equal(clip(state.shot), 'Idle_2');
  state.moving = true;
  assert.equal(clip(190), 'Move_Loop_2');
});

test('常规基地与决战退场将主体单独放在虚化层上方，缩放复用同一滤镜', (t) => {
  t.mock.method(P.settings.ADAPTER, 'createCanvas', () => ({ getContext: () => null }));
  for (const d of [require('../data/rb_units_report.json').structureSkins.RED, unit('enemy_10156_mncrer')]) {
    const b = bridge(d);
    Object.assign(b.renderer, { width: 1920, height: 1080, screen: new P.Rectangle(0, 0, 1920, 1080) });
    const actor = new P.Container(), other = new P.Container();
    b.root.addChild(actor, other);
    b.focusEnding(actor, 0.5);
    assert.deepEqual(b.endStage.children, [b.root, b.backdrop, actor]);
    assert.equal(other.parent, b.root);
    assert.equal(b.root.filterArea, b.renderer.screen);
    assert.ok(!actor.filters?.length);
    const filter = b.root.filters[0], halfway = filter.blur;
    b.renderer.height = 1440;
    b.focusEnding(actor, 1);
    assert.equal(b.root.filters[0], filter);
    assert.ok(filter.blur > halfway);
    assert.equal(b.backdrop.height, 1440);
    filter.destroy();
    b.endStage.destroy({ children: true });
  }
});
