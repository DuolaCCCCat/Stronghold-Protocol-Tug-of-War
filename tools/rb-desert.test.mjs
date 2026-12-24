import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as T from '../public/vendor/three.module.js';
import config from '../data/rb_config.json' with { type: 'json' };
import saved from '../data/rb_map_layout.json' with { type: 'json' };
import { assets, validateMap, mapGrid } from '../shared/rb_map.js';
import { layoutPlots } from '../public/rb/plotLayout.js';
import { loadDesertPack } from '../public/rb/desertPack.js';
import { surfaceUV, SURFACES } from '../public/js/render/board3d/atlas.js';

const hooks = registerHooks({
  resolve(id, ctx, next) {
    if (id.startsWith('/shared/')) return next(new URL('..' + id, import.meta.url).href, ctx);
    if (/^\/(js|vendor)\//.test(id)) return next(new URL('../public' + id, import.meta.url).href, ctx);
    return next(id, ctx);
  },
});
const { settingsStore, updateSettings } = await import('../public/js/ui/settingsStore.js');
const { battleLighting } = await import('../public/rb/battleLighting.js');
const { buildTerrain } = await import('../public/rb/RbTerrain.js');
hooks.deregister();
const plots = layoutPlots(config.map.plot);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' vs ' + b);

test('lighting persists, updates existing objects synchronously and never schedules a second bake on switch', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value),
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  assert.equal(settingsStore.get().rbLighting, 'daylight');
  updateSettings({ rbLighting: 'daylight' });
  const savedDay = await import('../public/js/ui/settingsStore.js?day');
  assert.equal(savedDay.settingsStore.get().rbLighting, 'daylight');
  const scene = new T.Scene(), renderer = { shadowMap: {}, domElement: new EventTarget() };
  const deck = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial());
  deck.userData.deck = true;
  scene.add(deck);
  const rig = battleLighting(scene, renderer);
  const sun = scene.children.find((o) => o.isDirectionalLight);
  const sky = scene.children.find((o) => o.isHemisphereLight);
  assert.equal(sun.castShadow, false);
  rig.ready();
  const map = renderer.shadowMap;
  assert.ok(sun.castShadow && map.enabled && map.needsUpdate && !map.autoUpdate);
  const ray = sun.target.position.clone().sub(sun.position);
  assert.ok(ray.x === ray.z && ray.x > -ray.y);
  assert.equal(sun.color.getHex(), 0xfff1d6);
  const state = [deck.material, sun, sky, scene.fog, ...scene.children];
  map.needsUpdate = false; // Three consumes this flag in WebGLShadowMap.render.
  assert.equal(sun.color.getHex(), 0xfff1d6);
  assert.equal(sky.color.getHex(), 0xdce6f2);
  assert.equal(sky.groundColor.getHex(), 0x4a3b2c);
  assert.equal(deck.material.color.getHex(), 0xfffaf1);
  assert.ok(scene.fog.isFogExp2 && scene.fog.density === 0.0034);
  assert.equal(map.needsUpdate, false);
  updateSettings({ rbLighting: 'dusk' });
  assert.equal(sun.color.getHex(), 0xfff0d5);
  assert.equal(sky.color.getHex(), 0x8fafd0);
  assert.equal(sky.groundColor.getHex(), 0x354b61);
  assert.equal(scene.fog.color.getHex(), 0x324c65);
  assert.equal(scene.fog.density, 0.0052);
  assert.equal(deck.material.color.getHex(), 0xe3f2ff);
  assert.equal(map.needsUpdate, false);
  assert.equal(JSON.parse(storage.get('sp.pref.settings')).rbLighting, 'dusk');
  const fresh = await import('../public/js/ui/settingsStore.js?reload');
  assert.equal(fresh.settingsStore.get().rbLighting, 'dusk');
  updateSettings({ rbLighting: 'invalid' });
  assert.equal(settingsStore.get().rbLighting, 'daylight');
  assert.equal(deck.material.color.getHex(), 0xfffaf1);
  assert.ok(!map.autoUpdate && !map.needsUpdate);
  [deck.material, sun, sky, scene.fog, ...scene.children].forEach((obj, i) => assert.equal(obj, state[i]));
  renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
  assert.ok(map.needsUpdate);
  rig.dispose();
  map.needsUpdate = false;
  renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(map.needsUpdate, false);
});

test('dusk fades in place, reverses mid-frame and cancels queued work on disposal', (t) => {
  updateSettings({ rbLighting: 'daylight' });
  let render;
  globalThis.requestAnimationFrame = (fn) => { render = fn; return 1; };
  globalThis.cancelAnimationFrame = () => { render = null; };
  const scene = new T.Scene(), renderer = { shadowMap: {} };
  const rig = battleLighting(scene, renderer);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    updateSettings({ rbLighting: 'daylight' });
  });
  rig.ready();
  renderer.shadowMap.needsUpdate = false;
  updateSettings({ rbLighting: 'dusk' });
  render(performance.now() + 160);
  const half = scene.fog.density;
  assert.ok(half > 0.0034 && half < 0.0052);
  updateSettings({ rbLighting: 'daylight' });
  assert.equal(scene.fog.density, half);
  render(performance.now() + 330);
  assert.equal(scene.fog.density, 0.0034);
  assert.equal(renderer.shadowMap.needsUpdate, false);
  updateSettings({ rbLighting: 'dusk' });
  rig.dispose();
  assert.equal(render, null);
});

test('seven decks and six rail axes remain visible without local art', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => { throw Error('offline'); });
  const scene = new T.Scene();
  await buildTerrain(scene, plots.slice(0, 3), plots.slice(3), {
    version: 1, props: [{ id: 'rail', x: 0, z: -8, rotation: 0 }],
    tiles: [{ id: 'concreteRed', x: plots[0].left, z: 11, rotation: 90 }],
  });
  const get = (name) => scene.getObjectByName(name);
  assert.ok(scene.children.length <= 5 + 8);
  const shadow = get('deckShadows'), matrix = new T.Matrix4();
  assert.equal(shadow.count, 7);
  for (let i = 0; i < 7; i++) {
    shadow.getMatrixAt(i, matrix);
    near(matrix.elements[13], -2.16);
    near(matrix.elements[0], 4.6 + (i ? 12 : 96));
    near(matrix.elements[10], 4.6 + (i ? 8 : 14));
  }
  const mask = { ...T.ShaderLib.basic };
  shadow.material.onBeforeCompile(mask);
  // Plane vertices all sit at ±0.5. Computing abs before interpolation erases the entire shadow.
  assert.match(mask.fragmentShader, /0\.5 - abs\(rbShadow\.xy\)/);
  const rails = get('bridges'), axes = [];
  for (let i = 0; i < rails.count; i++) {
    rails.getMatrixAt(i, matrix);
    if (Math.abs(matrix.elements[0] - 0.105) < 1e-5) {
      near(matrix.elements[14], 9);
      near(matrix.elements[10], 4);
      axes.push(matrix.elements[12]);
    }
  }
  assert.equal(axes.length, 12);
  plots.forEach(({ originX, cols }, i) => near((axes[2 * i] + axes[2 * i + 1]) / 2, originX + cols / 2));
  const rigs = get('rigs');
  const booms = [], pods = [];
  for (let i = 0; i < rigs.count; i++) {
    rigs.getMatrixAt(i, matrix);
    const m = matrix.elements;
    if (Math.abs(m[13] - 3.96) < 1e-5) booms.push(m[12]);
    if (Math.abs(m[13] + 0.53) < 1e-5) pods.push(m[12]);
    if (Math.abs(m[13] - 0.06) < 1e-5) {
      near(m[13] + m[5] / 2, 0.16);
      near(Math.min(m[0], m[10]), 0.22);
    }
  }
  assert.equal(booms.length, 6);
  assert.equal(pods.length, 28);
  for (let i = 1; i < booms.length; i++) near(booms[i] - booms[i - 1], 16);
  assert.deepEqual(scene.children.filter((o) => o.castShadow).map((o) => o.name).sort(), ['propAtlas', 'propTrim', 'rigs']);
  assert.ok(get('stencils').material.transparent && get('stencils').material.opacity === 0.5);
  assert.equal(get('gobi').material.map.name, 'sand');
  assert.equal(get('chassis').material.map.name, 'steel');
  const atlas = get('atlas');
  assert.equal(get('propAtlas').geometry.index.count, 4 * 6);
  assert.equal(atlas.geometry.attributes.deckInk.array.filter((v) => v === 1).length, 4 * (6 * 16 + 1));
  const shader = { ...T.ShaderLib.standard, uniforms: {} };
  atlas.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /rbXZ \/ 16\.0/);
  assert.match(shader.fragmentShader, /0\.55, min\(edgeDistance/);
  assert.match(shader.fragmentShader, /roughnessFactor = clamp/);
  assert.match(shader.fragmentShader, /mat3\(viewMatrix\)/);
});

test('partial local kit resolves only supported parts and tolerates a missing manifest', async (t) => {
  const pod = [[0, 0, 0, 1, 1, 1, 0xaaaaaa]];
  let pack = { pod, rail: [[1]], sand: true };
  t.mock.method(globalThis, 'fetch', async () => {
    if (!pack) throw Error('offline');
    return Response.json(pack);
  });
  const load = async (url) => url;
  assert.deepEqual(await loadDesertPack(load), { pod, sand: '/assets/local/scene/tug_sandbox/sand.png' });
  pack = null;
  assert.deepEqual(await loadDesertPack(load), {});
});

test('editor save retains its painted atlas UVs and buried paving when offline', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => { throw Error('offline'); });
  const scene = new T.Scene();
  const layout = validateMap(saved, mapGrid(config));
  const before = structuredClone(layout);
  await buildTerrain(scene, plots.slice(0, 3), plots.slice(3), layout);
  assert.deepEqual(layout, before);
  const atlas = scene.getObjectByName('atlas');
  const { position, uv } = atlas.geometry.attributes;
  const deckCells = new Map();
  for (let i = 0; i < position.count; i += 4) {
    if (Math.abs(position.getY(i) - 0.007) < 1e-5) deckCells.set(position.getX(i) + ',' + (position.getZ(i) - 1), i);
  }
  let buried = 0;
  for (const tile of layout.tiles) {
    const id = tile.x + ',' + tile.z;
    const onDeck = (tile.x >= -48 && tile.x < 48 && tile.z >= -7 && tile.z < 7) ||
      plots.some((p) => tile.x >= p.left && tile.x < p.left + p.width && tile.z >= p.originY && tile.z < p.originY + p.rows);
    if (!onDeck && tile.id === 'tower2') buried++;
    if (!onDeck || assets.get(tile.id).render !== 'atlas') continue;
    const index = deckCells.get(id);
    assert.ok(index >= 0);
    const surface = SURFACES[tile.id];
    assert.deepEqual(Array.from(uv.array.slice(index * 2, index * 2 + 8)), surfaceUV({
      ...surface, rot: (surface.rot || 0) + tile.rotation, flipX: !!tile.flipX,
    }));
  }
  assert.equal(scene.getObjectByName('buried')?.geometry.index.count || 0, buried * 6);
});

test('workshop atlas print and custom concrete underlay share the deck shading', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ concrete: true, armor: true, sand: true }));
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async (url) => Object.assign(new T.Texture(), { name: url }));
  const scene = new T.Scene();
  await buildTerrain(scene, [], plots, {
    version: 1, props: [], tiles: [{ id: 'concreteRed', x: plots[0].left, z: 11, rotation: 90 }],
  });
  const attr = scene.getObjectByName('atlas').geometry.attributes;
  assert.deepEqual(Array.from(attr.deckInk.array.slice(-4)), [2, 2, 2, 2]);
  for (const name of ['sand', 'armor', 'concrete']) {
    const mesh = scene.children.find((o) => o.material.map?.name.endsWith('/' + name + '.png'));
    assert.ok(mesh.receiveShadow && mesh.material.isMeshStandardMaterial);
    if (name === 'concrete') assert.ok(mesh.geometry.attributes.deckRect);
  }
});
