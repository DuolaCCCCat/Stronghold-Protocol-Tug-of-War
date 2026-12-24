// Node 24. Real RB ticks, camera, Spine/Pixi CPU geometry and optional Skia fog.
// No browser, GL driver, pixel readback over PCIe, or wall-clock FPS claims.
import { createRequire, registerHooks } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { runInNewContext } from 'node:vm';
import * as T from 'three';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { readSkeleton } from './rb-geometry.mjs';
import { FogOfWar, fogOverlay } from '../public/rb/fogOfWar.js';
import { AdaptiveFx } from '../public/rb/fxLod.js';
import { layoutPlots } from '../public/rb/plotLayout.js';
import * as rules from '../shared/rb_rules.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { N_, t } from '../shared/i18n.js';
const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');
const arg = (name) => process.argv.find((v) => v.startsWith('--' + name + '='))?.split('=')[1];
const frames = Number(arg('frames') || 180);
const slots = Number(arg('per-seat') || 80);
const fullView = process.argv.includes('--full-view');
const workshops = process.argv.includes('--workshops');
assert.ok(Number.isInteger(slots) && slots >= 34 && slots <= 80 && Number.isInteger(frames) && frames >= 60);
const host = new WaveSyncHost(c, units, 506);
const logs = [];
for (let i = 0; i < 6; i++) host.seats[i] = { ws: { readyState: 1, send(s) { if (!i) logs.push(s); } } };
host.start(0);
const defs = Object.values(host.pool).flat().filter((u) => !u.leader && !u.casting && !u.charId && !u.move && u.tier <= 3);
const roster = defs.slice(0, 22);
for (const p of host.players) {
  if (workshops) {
    p.funds = 1000;
    for (const [key, row] of [['engineeringBay', 0], ['ghostAcademy', 2]])
      host.act(p, { type: M.C2S_BUILD_TECH, key, col: -2, row });
    for (let i = 0; i < c.economy.pylon.baseMaxCount; i++) {
      // Only skip waiting for construction during fixture setup.
      p.cooldowns.tower = 0;
      host.act(p, { type: M.C2S_BUILD_PYLON, col: -2 + i % 2, row: 7 - Math.floor(i / 2) });
    }
  }
  for (let i = 0; i < slots; i++) p.plotUnits.push({
    id: 100 * p.id + i, ownerId: p.id, col: i % 10, row: Math.floor(i / 10),
    unitId: roster[(i * 7 + p.id) % roster.length].id,
  });
}
const now = () => performance.now();
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const p95 = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length * 0.95)];
function bench(f, count) {
  const times = [];
  for (let i = 0; i < count; i++) {
    const start = now();
    f();
    times.push(now() - start);
  }
  return times;
}
host.tick = host.finalTick - 1;
host.step();
const packet = host.history.at(-1);
const encoded = JSON.stringify(packet);
assert.ok(logs.includes(encoded));
const wireBytes = Buffer.byteLength(encoded);
const stringify6 = mean(bench(() => host.broadcast(packet), 50));
const parse = mean(bench(() => JSON.parse(encoded), 100));
const serialization = mean(bench(() => JSON.stringify(packet), 100));
logs.length = 0;
const warm = 48;
bench(() => host.step(), warm - 1);
const samples = bench(() => host.step(), Math.ceil(frames / 6));
const hash = host.finalWorld.computeHash();
const w = new RbWorld(c, host.pool, 1);
w.tick = host.finalTick - 1;
w.enqueue(JSON.parse(encoded));
for (let i = 0; i < warm; i++) w.stepTick();

const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === './Sound.js')
      return { shortCircuit: true, url: 'data:text/javascript,export const audio={battle(){}},sound=()=>{}' };
    if (id === '/vendor/three.module.js') return next('three', context);
    if (id.startsWith('/js/') || id.startsWith('/shared/'))
      return next(new URL('..' + (id.startsWith('/js/') ? '/public' : '') + id, import.meta.url).href, context);
    return next(id, context);
  },
});
const { Spine3DBridge } = await import('../public/rb/Spine3DBridge.js');
const { RbScene3D } = await import('../public/rb/RbScene3D.js');
const { buildTerrain } = await import('../public/rb/RbTerrain.js');
const { facilities, facilityGeometry } = await import('../public/rb/facilityModel.js');
const { BattleFx } = await import('../public/rb/BattleFx.js');
const { settingsStore } = await import('../public/js/ui/settingsStore.js');
hooks.deregister();
const P = { ...require('pixi.js'), spine: require('@pixi-spine/runtime-3.8') };
const core = require('@pixi/core');
Object.defineProperty(P.Texture, 'WHITE', { value: P.Texture.EMPTY, configurable: true });
Object.defineProperty(core.Texture, 'WHITE', { value: core.Texture.EMPTY, configurable: true });
core.settings.ADAPTER.createCanvas = () => ({ getContext: () => null });
let createCanvas;
try { ({ createCanvas } = require('@napi-rs/canvas')); } catch { /* counter-only mode */ }
const gradient = { addColorStop() {} };
const mock = { createImageData: (x, y) => ({ data: new Uint8ClampedArray(x * y * 4) }), putImageData() {}, setTransform() {}, fillRect() {}, drawImage() {}, createLinearGradient: () => gradient,
  save() {}, scale() {}, restore() {}, createRadialGradient: () => gradient };
const field = { clientWidth: 1920, clientHeight: 720, addEventListener() {} };
globalThis.document = {
  body: { dataset: {} }, getElementById() {}, querySelector: () => field,
  createElement: () => createCanvas ? createCanvas(1, 1) : { getContext: () => mock },
};
const data = new Map();
for (const u of roster) for (const path of [u.skel, u.move, u.engine?.child?.skel])
  if (path && !data.has(path)) data.set(path, readSkeleton(path));
let totals;
function reset() {
  totals = { bakes: 0, pixels: 0, updates: 0, spineMs: 0, boundsMs: 0, bridgeMs: 0,
    fogMs: 0, fogUploads: 0, fogBytes: 0, clipMs: 0, polygons: 0, barRects: 0, actors: 0, onScreen: 0, bufferBytes: 0 };
}
reset();
function timed(obj, method, stat, counter) {
  const run = obj[method];
  obj[method] = function (...args) {
    const start = now();
    const result = run.apply(this, args);
    totals[stat] += now() - start;
    if (counter) totals[counter]++;
    return result;
  };
}
timed(P.spine.Spine.prototype, 'update', 'spineMs', 'updates');
timed(P.spine.Spine.prototype, 'getLocalBounds', 'boundsMs');
const bars = new P.Graphics();
const bridge = Object.assign(Object.create(Spine3DBridge.prototype), {
  P, data, actors: new Map(), poses: new Map(), root: new P.Container(), frame: 0, bars,
  side: 'BLUE', elementGaugeMax: c.sim.elementGaugeMax, glow: P.Texture.WHITE,
  renderer: {
    width: 1920, height: 720, view: { dataset: {} },
    render(sprite, opts) {
      if (opts?.renderTexture) {
        totals.bakes++;
        totals.pixels += opts.renderTexture.width * opts.renderTexture.height;
        sprite.getBounds();
      } else {
        totals.barRects += bars.geometry.graphicsData.length + (bridge.barCount || 0);
        bars.geometry.updateBatches();
      }
    },
  },
});
timed(bridge, 'draw', 'bridgeMs');
timed(bridge, 'end', 'bridgeMs');
const fog = new FogOfWar('BLUE', c.map);
// Optional offline upper bound: include both armies in the sprite pass.
// Keep the normal blue terrain mask and never change the simulation.
if (fullView) fog.canSee = (u) => u.hp > 0 && !u.dead && !u.waiting && !u.hidden;
const scene = new T.Scene();
const paint = fogOverlay(T, scene, fog, c.map);
const tex = scene.children[0].material.alphaMap;
const fx = Object.assign(Object.create(BattleFx.prototype), { mask: new P.Graphics(), world: w });
const plots = layoutPlots(c.map.plot);
const view = Object.assign(Object.create(RbScene3D.prototype), {
  adaptiveFx: new AdaptiveFx(),
  c, scene, bridge, parent: field, slot: 0, fog, plots, alliedPlots: plots.slice(0, 3), enemyPlots: plots.slice(3),
  camera: new T.PerspectiveCamera(26, 1, 0.1, 1400), temp: new T.Object3D(), tint: new T.Color(),
  batches: {}, facilities: {}, fixed: {}, visualMs: 0, when: 0,
  renderer: { domElement: { width: 1920, height: 720 }, setSize() {}, render() { scene.updateMatrixWorld(); } },
  drawFog() {
    const start = now(), version = tex.version;
    paint();
    if (tex.version !== version) {
      totals.fogUploads++;
      totals.fogBytes += tex.image.width * tex.image.height * 4;
      // Force deferred Skia commands to run without copying the entire mask back.
      tex.image.getContext('2d').getImageData?.(0, 0, 1, 1);
    }
    totals.fogMs += now() - start;
  },
});
view.build();
// Exercise real geometry and visibility without a DOM image decoder or a GPU.
const terrainStart = scene.children.length, buildStart = now();
const loadTexture = T.TextureLoader.prototype.loadAsync;
try {
  T.TextureLoader.prototype.loadAsync = async () => new T.Texture();
  view.updateTerrain = await buildTerrain(scene, view.alliedPlots, view.enemyPlots);
} finally {
  T.TextureLoader.prototype.loadAsync = loadTexture;
}
const terrainBuildMs = now() - buildStart;
const terrain = scene.children.slice(terrainStart);
if (workshops) {
  for (const [key, { file }] of Object.entries(facilities)) {
    const geometry = facilityGeometry(key, require('../public/assets/local/rb/' + file + '.json'));
    const mesh = new T.InstancedMesh(geometry, new T.MeshStandardMaterial(), 6 * c.economy.pylon.baseMaxCount);
    view.facilities[key] = mesh;
    scene.add(mesh);
  }
}
function geometryStats(meshes, key) {
  let batches = 0, triangles = 0;
  for (const mesh of meshes) {
    if (!mesh.isMesh || !mesh.visible || mesh.count === 0) continue;
    const g = mesh.geometry;
    const n = Math.min(g.index?.count ?? g.attributes.position.count, g.drawRange.count);
    if (!n) continue;
    batches += Array.isArray(mesh.material) ? g.groups.length : 1;
    triangles += n / 3 * (mesh.isInstancedMesh ? mesh.count : 1);
  }
  return { [key + 'Batches']: batches, [key + 'Triangles']: triangles };
}
view.fixed = Object.fromEntries(Object.entries(view.batches).map(([k, b]) => [k, b.count]));
view.look(fullView ? 0 : -5, 0, 26);
bridge.fx = {
  update(camera, world, screen, width, height) {
    const start = now(), key = fx.clipKey;
    fx.clip(camera, screen, width, height);
    if (key !== fx.clipKey) {
      totals.polygons += fx.mask.geometry.graphicsData.length;
      fx.mask.geometry.updateBatches();
    }
    totals.clipMs += now() - start;
  },
};
const g = { world: w, c, self: host.players[0], players: host.players, slot: 0, speed: 1,
  activeBlue: host.activeBlue, activeRed: host.activeRed, lastStep: 0, mode: 'game' };
// Run the actual HUD template without the browser mount or WebSocket side effects.
const app = readFileSync('public/rb/RbApp.js', 'utf8');
const sandbox = { ...rules, M, h: require('preact').h, htm: require('htm'), document: globalThis.document, location: { hash: '#PERF' },
  localStorage: {}, window: { addEventListener() {} }, performance, t, N_, settingsStore, game: g, view,
  Icon() {}, TeamCards() {} };
runInNewContext(app.slice(app.indexOf('const html ='), app.indexOf('await initLang()')) +
  '\ng = game; scene = view;', sandbox);
function draw(frame) {
  view.draw(g, (frame + 1) * 1000 / 60);
  totals.actors += bridge.actors.size;
  for (const [id, a] of bridge.actors) {
    if (typeof id === 'number' && a.sprite.x >= 0 && a.sprite.x <= 1920 && a.sprite.y >= 0 && a.sprite.y <= 720)
      totals.onScreen++;
  }
  for (const mesh of Object.values(view.batches)) for (const a of [mesh.instanceMatrix, mesh.instanceColor]) {
    if (!a || a.version === a.measured) continue;
    a.measured = a.version;
    totals.bufferBytes += a.updateRanges.length ? a.updateRanges.reduce((n, v) => n + 4 * v.count, 0) : a.array.byteLength;
    a.clearUpdateRanges();
  }
}
for (let i = 0; i < 12; i++) draw(i);
const facilityVersions = Object.values(view.facilities).map((mesh) => mesh.instanceMatrix.version);
const hudMs = mean(bench(() => sandbox.hud(), 100));
reset();
const times = [], steps = [], combined = [];
for (let i = 0; i < frames; i++) {
  const frameStart = now();
  if (i % 6 === 0) {
    w.stepTick();
    steps.push(now() - frameStart);
    g.lastStep = (i + 12) * 1000 / 60;
  }
  const start = now();
  draw(i + 12);
  times.push(now() - start);
  combined.push(now() - frameStart);
}
assert.equal(w.computeHash(), hash, 'client simulation diverged');
const facilityInstances = Object.values(view.facilities).reduce((n, mesh) => n + mesh.count, 0);
if (workshops) {
  assert.equal(facilityInstances, c.rules.teamSize * (2 + c.economy.pylon.baseMaxCount));
  assert.deepEqual(Object.values(view.facilities).map((mesh) => mesh.instanceMatrix.version), facilityVersions,
    'unchanged facilities re-uploaded');
}
const report = { frames, units: slots * 6, types: roster.length, hash, skia: !!createCanvas, fullView, wireBytes,
  workshops, facilityInstances,
  terrainBuildMs, ...geometryStats(terrain, 'terrain'), ...geometryStats(scene.children, 'scene'),
  stringifyMs: serialization, broadcast6Ms: stringify6, parseMs: parse, serverTickMs: mean(samples), serverP95: p95(samples),
  clientTickMs: mean(steps), combinedMs: mean(combined), combinedP95: p95(combined),
  hudMs, drawMs: mean(times), drawP95: p95(times), meanOnScreen: totals.onScreen / frames, ...totals };
for (const key in report) if (typeof report[key] === 'number') report[key] = +report[key].toFixed(4);
console.log(JSON.stringify(report, null, 2));
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(report, null, 2) + '\n');
if (arg('compare')) {
  const base = JSON.parse(readFileSync(arg('compare'), 'utf8'));
  assert.equal(fullView, base.fullView ?? false, 'fullView');
  assert.equal(workshops, base.workshops ?? false, 'workshops');
  if (base.terrainBatches) assert.ok(report.terrainBatches <= base.terrainBatches, 'extra terrain batches');
  for (const k of ['frames', 'units', 'types', 'hash', 'wireBytes', 'skia']) assert.equal(report[k], base[k], k);
  for (const k of Object.keys(report)) if (typeof report[k] === 'number' && base[k] > 0)
    console.log(k, base[k], '->', report[k], ((report[k] / base[k] - 1) * 100).toFixed(1) + '%');
}
