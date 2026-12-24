import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import * as T from '../public/vendor/three.module.js';
import c from '../data/rb_config.json' with { type: 'json' };
import { assets, defaultMap, footprint, mapGrid, mirrored, palette, validateMap } from '../shared/rb_map.js';
import { MapDraft, line } from '../public/rb/mapTools.js';
import { layoutPlots } from '../public/rb/plotLayout.js';
import { SURFACES, surfaceUV } from '../public/js/render/board3d/atlas.js';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('/shared/')) return next(new URL('..' + specifier, import.meta.url).href, context);
    if (/^\/(js|vendor)\//.test(specifier)) return next(new URL('../public' + specifier, import.meta.url).href, context);
    return next(specifier, context);
  },
});
const { buildTerrain, loadMap } = await import('../public/rb/RbTerrain.js');
const { MapCanvas } = await import('../public/rb/mapCanvas.js');
const { createMapEditor } = await import('../public/rb/mapEditor.js');
hooks.deregister();
const grid = mapGrid(c);
const plots = layoutPlots(c.map.plot);
const empty = { version: 1, tiles: [], props: [] };

test('classic floor is independent of saved decorations, with the two left workshops kept on either team', () => {
  assert.deepEqual(defaultMap(), empty);
  assert.equal(assets.size, 85);
  const draft = new MapDraft(defaultMap(), grid);
  const tile = (x, z) => draft.at('tiles', { x, z });
  for (const { left, originY } of plots) {
    for (let row = 0; row < 8; row++) {
      const z = originY + row;
      assert.equal(tile(left, z).id, 'steel');
      assert.equal(tile(left + 1, z).id, 'steel');
      const edge = row === 0 || row === 7;
      for (const i of [2, 11]) {
        assert.equal(tile(left + i, z).id, edge ? 'concreteStripe' : 'concreteRailL');
        assert.equal(tile(left + i, z).rotation, i === 2 ? 0 : 180);
      }
      assert.equal(tile(left + 3, z).id, edge ? 'concreteRailT' : 'concrete');
    }
  }
  for (const x of [-48, 38]) for (let z = -4; z < 4; z++) {
    assert.equal(tile(x, z).id, 'plateL');
    assert.equal(tile(x + 1, z).id, 'plateM');
    assert.equal(tile(x + 9, z).id, 'plateR');
  }
  for (const z of [-5, 4]) {
    for (const x of [-5, -4, 3, 4]) {
      assert.equal(tile(x, z).id, 'concreteArrow');
      assert.equal(tile(x, z).rotation, x < 0 ? 90 : 270);
    }
  }
  for (const z of [-6, 5]) for (let x = -48; x < 48; x += 12) assert.equal(tile(x, z).id, 'hatch');
  assert.equal(tile(0, -7).rotation, 0);
  assert.equal(tile(0, 6).rotation, 180);
  assert.equal(draft.dirty, false);
  assert.equal(draft.clearProps(), false);
});

test('team trim and desert stay separate from flipX overrides', async (t) => {
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async (url) => Object.assign(new T.Texture(), { name: url }));
  const build = async (layout) => {
    const scene = new T.Scene();
    await buildTerrain(scene, [], plots, layout);
    return ['atlas', 'trim', 'gobi', 'glow'].map((name) => scene.getObjectByName(name))
      .concat(scene.children.find((m) => m.material.map?.name === '/assets/local/' + assets.get('barren').source));
  };
  // Identify a top face by centre and height, independent of the order of other batches.
  function quad(mesh, x, y, z) {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 4) {
      if (Math.abs(p.getY(i) - y) > 0.0001 || p.getY(i + 2) !== p.getY(i)) continue;
      if (Math.abs(p.getX(i) + p.getX(i + 2) - x * 2) < 0.0001 &&
          Math.abs(p.getZ(i) + p.getZ(i + 2) - z * 2) < 0.0001) return i;
    }
    return -1;
  }
  function color(mesh, i) {
    assert.ok(i >= 0);
    return new T.Color().fromBufferAttribute(mesh.geometry.attributes.color, i).getHex();
  }
  const [base, trim, ground, glow] = await build();
  const dashes = new Map();
  const pos = trim.geometry.attributes.position;
  for (let i = 0; i < pos.count; i += 4) {
    if (Math.abs(pos.getY(i) - 0.011) > 1e-6) continue;
    const x = (pos.getX(i) + pos.getX(i + 2)) / 2, z = (pos.getZ(i) + pos.getZ(i + 2)) / 2;
    const w = pos.getX(i + 2) - pos.getX(i), h = pos.getZ(i) - pos.getZ(i + 2);
    assert.equal(color(trim, i), x < 0 ? 0x44ceff : 0xff685b);
    assert.ok(Math.abs(Math.max(w, h) - 0.56) < 1e-5);
    assert.ok(Math.abs(Math.min(w, h) - 0.04) < 1e-5);
    dashes.set([x.toFixed(2), z.toFixed(2)].join(), w > h);
  }
  assert.equal(dashes.size, 2 * (96 + 14 + 6 * (12 + 8)));
  assert.equal(glow.material.blending, T.AdditiveBlending);
  assert.equal(glow.geometry.index.count, dashes.size * 24);
  const halo = glow.geometry.attributes.position;
  assert.ok(Math.abs(halo.getX(0) - halo.getX(1) - 0.04) < 1e-5);
  assert.ok(Math.abs(glow.geometry.attributes.color.getW(0) - 0.38) < 1e-5);
  for (const p of plots) {
    assert.ok(quad(trim, p.left + 2, 0.009, p.cz) >= 0);
    for (let j = 1; j < p.rows; j++) assert.equal(quad(trim, p.left + 1, 0.009, p.originY + j), -1);
  }
  for (const p of [grid.lane, ...grid.islands]) {
    for (const z of [p.z + 0.04, p.z + p.height - 0.04])
      for (let x = p.x + 0.5; x < p.x + p.width; x++) assert.equal(dashes.get(x.toFixed(2) + ',' + z.toFixed(2)), true);
    for (const x of [p.x + 0.04, p.x + p.width - 0.04])
      for (let z = p.z + 0.5; z < p.z + p.height; z++) assert.equal(dashes.get(x.toFixed(2) + ',' + z.toFixed(2)), false);
  }
  assert.equal(ground.material.map.name, 'sand');
  assert.equal(ground.position.y, -2.2);
  assert.equal(ground.geometry.parameters.width, 320);
  assert.equal(ground.geometry.parameters.height, 200);
  assert.equal(ground.material.map.wrapS, T.RepeatWrapping);
  assert.equal(ground.material.map.wrapT, T.RepeatWrapping);
  assert.equal(ground.geometry.index.count, 128 * 80 * 6);
  assert.notEqual(color(base, quad(base, 1.5, 0.005, 0.5)), color(base, quad(base, 2.5, 0.005, 0.5)));
  const [atlas, custom, , , bg] = await build({
    version: 1, props: [{ id: 'crate', rotation: 0, x: 0, z: 9, flipX: true }],
    tiles: [{ id: 'concreteArrow', rotation: 90, x: 0, z: 4, flipX: true },
      { id: 'barren', rotation: 0, x: 0, z: -9 }],
  });
  assert.equal(quad(custom, 0, -1.6, 9), -1);
  assert.equal(quad(custom, 0, -1.6, -9), -1);
  assert.equal(quad(custom, 3, -1.6, 9), -1);
  const uv = (mesh, i) => Array.from(mesh.geometry.attributes.uv.array.slice(i * 2, i * 2 + 8));
  const tiles = plots.slice(0, 3).flatMap((p) => {
    const tile = { id: 'concreteArrow', rotation: 90, x: p.left, z: p.originY };
    return [tile, mirrored(tile)];
  });
  const [decks] = await build(validateMap({ version: 1, tiles, props: [] }, grid));
  for (const tile of tiles) {
    const i = quad(decks, tile.x + 0.5, 0.007, tile.z + 0.5);
    assert.ok(i >= 0 && decks.geometry.index.array.includes(i));
    assert.deepEqual(uv(decks, i), surfaceUV({ ...SURFACES.concreteArrow, rot: tile.rotation, flipX: tile.flipX }));
  }
  assert.deepEqual(uv(atlas, quad(atlas, 0.5, 0.007, 4.5)),
    surfaceUV({ ...SURFACES.concreteArrow, rot: 90, flipX: true }));
  assert.deepEqual(uv(bg, quad(bg, 0.5, -1.09, -8.5)), surfaceUV({ src: 'D', rect: [0, 0, 2048, 2048] }));
});

test('aisle and outer tiles, assembled props and instanced models share the same ground plane', async (t) => {
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => new T.Texture());
  t.mock.method(globalThis, 'fetch', async (url) => new Response(readFileSync(new URL('../public' + url, import.meta.url))));
  const scene = new T.Scene();
  const tiles = [-34, 32].flatMap((x) => [11, 18, 19, 20].map((z) => ({ id: 'concrete', x, z, rotation: 0 })));
  const props = [
    { id: 'platform', x: -34, z: 11, rotation: 90 },
    { id: 'crate', x: 32, z: 18, rotation: 0 },
  ];
  await buildTerrain(scene, plots.slice(0, 3), plots.slice(3), validateMap({ version: 1, tiles, props }, grid));
  const pos = scene.children.find((m) => m.material.isMeshStandardMaterial && !m.isInstancedMesh).geometry.attributes.position;
  const ground = new Set();
  for (let i = 0; i < pos.count; i += 4) {
    if (Math.abs(pos.getY(i) + 1.09) > 1e-6) continue;
    ground.add(pos.getX(i) + ',' + (pos.getZ(i) - 1));
  }
  for (const tile of tiles) assert.ok(ground.has(tile.x + ',' + tile.z));
  const matrix = new T.Matrix4();
  scene.getObjectByName('platform').getMatrixAt(0, matrix);
  assert.ok(Math.abs(matrix.elements[13] + 1.09) < 1e-6);
  const crate = scene.getObjectByName('propAtlas').geometry.attributes.position;
  assert.ok(crate.array.some((x, i) => i % 3 === 0 && Math.abs(x - 32.065) < 1e-5 &&
    Math.abs(crate.array[i + 1] + 1.09) < 1e-6 && Math.abs(crate.array[i + 2] - 18.935) < 1e-5));
});

test('map coordinates match game decks and projected cells at cursor zoom', () => {
  assert.equal(grid.markers.length, c.treasure.positions.length + 4);
  assert.deepEqual(grid.lane, { x: -48, z: -7, width: 96, height: 14 });
  assert.equal(grid.islands.length, 6);
  for (const p of plots) {
    const a = grid.islands[p.slot];
    assert.deepEqual([a.x, a.z, a.height, a.width, a.workshop], [p.left, p.originY, 8, 12, 2]);
  }
  const view = new MapCanvas(() => {});
  view.unit = 10;
  const event = { clientX: 153, clientY: 325,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 420 }) } };
  const point = { x: -35, z: 11 };
  assert.deepEqual(view.point(event), point);
  view.scale(2, -347, 115);
  view.unit *= 2;
  assert.deepEqual(view.point(event), point);
});

test('one drag is one undo step, with separate layers and full-footprint symmetry', () => {
  const draft = new MapDraft(empty, grid);
  assert.equal(draft.at('tiles', { x: -46, z: 12 }).id, 'steel');
  draft.begin();
  for (const p of line({ x: 2, z: -15 }, { x: 10, z: -15 })) draft.paint(p, 'rail', 0, true, false);
  draft.end();
  assert.equal(draft.layout.props.length, 8);
  assert.equal(draft.undo.length, 1);
  const point = { x: 4, z: -15 };
  const item = draft.at('props', point);
  assert.deepEqual(item, { x: 3, z: -15, id: 'rail', rotation: 0 });
  assert.deepEqual(draft.at('props', { x: -5, z: -15 }), mirrored(item));
  assert.equal(mirrored({ ...item, rotation: 90 }).rotation, 270);
  draft.begin();
  draft.paint(point, 'steel', 90, true, false);
  draft.paint(point, 'rail', 0, true, true);
  assert.equal(draft.paint({ x: -1, z: -8 }, 'rail', 90, true, false), false);
  draft.end();
  assert.equal(draft.layout.props.length, 6);
  assert.equal(draft.layout.tiles.length, 2);
  const after = draft.layout;
  draft.step(false);
  draft.step(false);
  assert.equal(draft.dirty, false);
  draft.step(true);
  draft.step(true);
  assert.equal(draft.layout, after);
  assert.throws(() => draft.replace({ version: 1 }));
  assert.equal(draft.layout, after);
  validateMap(JSON.parse(JSON.stringify(after)), grid);
});

test('editor controls filter assets, switch layers, import, save, reset and undo', async (t) => {
  const keys = {};
  const globals = {
    window: { addEventListener: (name, fn) => { keys[name] = fn; } },
    Image: class {}, requestAnimationFrame: () => 1, confirm: () => true,
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
    globalThis[name] = value;
  }
  const writes = [];
  const api = async (path, method, layout) => {
    if (method) writes.push({ path, method, layout });
    return { layout: defaultMap(grid), grid, palette };
  };
  const editor = createMapEditor(api, true, () => {}, () => true);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  editor.load();
  await tick();
  function nodes(el) {
    if (Array.isArray(el)) return el.flatMap(nodes);
    return el?.props ? [el.props, ...nodes(el.props.children)] : [];
  }
  const get = (key, value) => nodes(editor.view()).find((p) => p[key] === value);
  const click = (text) => get('children', text).onClick();
  assert.ok(get('class', 'map-board'));
  assert.ok(get('title', 'concrete'));
  click('摆件与墙体');
  assert.equal(get('title', 'concrete'), undefined);
  get('type', 'search').onInput({ target: { value: 'platform' } });
  assert.ok(get('title', 'platform'));
  assert.equal(get('title', 'lamp'), undefined);
  const key = (key, ctrlKey = false) => keys.keydown({ key, ctrlKey, target: { closest: () => null }, preventDefault() {} });
  key('r');
  assert.ok(nodes(editor.view()).some((p) => Array.isArray(p.children) && p.children.includes(90)));
  get('type', 'file').onChange({ target: { files: [new Blob([JSON.stringify(empty)])] } });
  await tick();
  assert.ok(editor.dirty());
  click('保存地图');
  await tick();
  assert.deepEqual(writes[0], { path: 'map', method: 'PUT', layout: empty });
  assert.equal(editor.dirty(), false);
  click('恢复默认地图');
  await tick();
  assert.equal(writes[1].path, 'map/reset');
  key('z', true);
  assert.ok(editor.dirty());
  key('y', true);
  assert.equal(editor.dirty(), false);
});

test('pattern flipX mirrors textures/props and smart erase deletes props from any layer', () => {
  const seeded = { ...empty, props: [{ id: 'rail', x: 4, z: -15, rotation: 0 }, { id: 'crate', x: 8, z: -15, rotation: 0 }] };
  const draft = new MapDraft(seeded, grid);
  const propCount = draft.layout.props.length;
  // Erasing while on tiles layer ('concrete') still deletes an existing prop hit on any cell.
  const target = seeded.props[0];
  draft.begin();
  assert.equal(draft.paint({ x: target.x + 1, z: target.z }, 'concrete', 0, false, true), true);
  draft.end();
  assert.equal(draft.layout.props.length, propCount - 1);
  // Pattern flipX + mirror symmetry toggles flipX cleanly and passes validation.
  draft.begin();
  assert.equal(draft.paint({ x: 2, z: -15 }, 'concreteStripe', 90, true, false, true), true);
  draft.end();
  const placed = draft.at('tiles', { x: 2, z: -15 });
  const twin = draft.at('tiles', { x: -3, z: -15 });
  assert.deepEqual(placed, { x: 2, z: -15, id: 'concreteStripe', rotation: 90, flipX: true });
  assert.deepEqual(twin, { x: -3, z: -15, id: 'concreteStripe', rotation: 270 });
  validateMap(draft.layout, grid);
  assert.throws(() => validateMap({ ...empty, tiles: [{ id: 'concrete', x: 0, z: 0, rotation: 0, flipX: 'yes' }] }, grid));
  // Clear all props works and is undoable.
  assert.equal(draft.clearProps(), true);
  assert.equal(draft.layout.props.length, 0);
  draft.step(false);
  assert.equal(draft.layout.props.length, propCount - 1);
});

test('game loads saved overrides without caching and falls back on invalid data', async (t) => {
  const layout = { ...empty, tiles: [{ id: 'slats', x: 2, z: 1, rotation: 180 }] };
  let value = layout;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ layout: value }));
  assert.deepEqual(await loadMap(c), layout);
  assert.deepEqual(fetch.mock.calls[0].arguments, ['/api/rb-admin/map', { cache: 'no-store' }]);
  value = { version: 42 };
  t.mock.method(console, 'warn', () => {});
  assert.deepEqual(await loadMap(c), defaultMap(grid));
});

test('every palette entry resolves local mesh and texture files, grouped by surface or model', async (t) => {
  const read = (url) => readFileSync(new URL('../public' + url, import.meta.url));
  t.mock.method(globalThis, 'fetch', async (url) => new Response(read(url)));
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async (url) => {
    const bytes = read(url);
    assert.ok(bytes.length > 100);
    assert.equal(url.endsWith('.webp') ? bytes.toString('ascii', 8, 12) : bytes.toString('ascii', 1, 4),
      url.endsWith('.webp') ? 'WEBP' : 'PNG', url);
    return Object.assign(new T.Texture(), { name: url });
  });
  const scene = new T.Scene();
  const layout = { version: 1, tiles: [], props: [] };
  assert.equal(assets.size, palette.length);
  assert.equal(assets.get('generator').source, 'ghostAcademy609');
  for (const id of Object.keys(SURFACES)) assert.ok(assets.has(id), id);
  const models = palette.filter((a) => ['obj', 'sandbox'].includes(a.render));
  for (const a of palette) {
    const items = layout[a.layer];
    const i = items.length;
    assert.match(a.color, /^#[0-9a-f]{6}$/);
    items.push({ id: a.id, x: (i % 45) * 2 - 45, z: -20 + Math.floor(i / 45) * 2, rotation: 90 });
  }
  layout.props.push({ id: 'platform', x: 39, z: -18, rotation: 0 });
  layout.tiles.push({ id: 'metro1', x: -46, z: 11, rotation: 180 });
  await buildTerrain(scene, plots.slice(0, 3), plots.slice(3), validateMap(layout, grid));
  const extra = new Set(palette.filter((a) => a.render === 'surface').map((a) => a.source));
  assert.equal(scene.children.length, models.length + extra.size + 14);
  for (const mesh of scene.children) {
    const geo = mesh.geometry;
    assert.ok(geo.index.array.every((n) => n < geo.attributes.position.count));
    for (const a of Object.values(geo.attributes)) assert.ok(a.array.every(Number.isFinite));
    if (['deckShadows', 'lenses', 'stencils'].includes(mesh.name)) assert.ok(mesh.isInstancedMesh);
    else if (mesh.isInstancedMesh || geo.attributes.uv) {
      assert.ok(mesh.material.map?.isTexture, mesh.name);
      assert.equal(geo.attributes.uv.count, geo.attributes.position.count);
    }
  }
  for (const a of models) {
    const mesh = scene.getObjectByName(a.id);
    assert.equal(mesh.count, a.id === 'platform' ? 2 : 1);
    const p = layout.props.find((item) => item.id === a.id);
    const { width, height } = footprint(p);
    const box = new T.Box3().setFromBufferAttribute(mesh.geometry.attributes.position);
    const matrix = new T.Matrix4();
    mesh.getMatrixAt(0, matrix);
    box.applyMatrix4(matrix);
    assert.ok(box.min.x >= p.x && box.max.x <= p.x + width && box.min.z >= p.z && box.max.z <= p.z + height);
    assert.ok(Math.abs(box.min.y + 1.09) < 1e-5);
    if (a.id === 'platform') assert.ok(box.max.y - box.min.y < 1);
  }
  const metro = scene.children.find((m) => m.material.map?.name.endsWith(assets.get('metro1').source));
  const pos = metro.geometry.attributes.position;
  assert.ok(metro.geometry.index.array.some((v) => pos.getX(v) === -46 && pos.getZ(v) === 12 &&
    Math.abs(pos.getY(v) - 0.007) < 1e-6));
});

test('missing local art leaves colored terrain and visible model placeholders', async (t) => {
  t.mock.method(T.TextureLoader.prototype, 'loadAsync', async () => { throw Error('missing'); });
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  t.mock.method(console, 'warn', () => {});
  const scene = new T.Scene();
  await buildTerrain(scene, [], plots, {
    version: 1, tiles: [{ id: 'sand', x: 0, z: 0, rotation: 0 }],
    props: [{ id: 'command', x: 0, z: -20, rotation: 0 }],
  });
  assert.equal(scene.getObjectByName('command').material.color.getHexString(), assets.get('command').color.slice(1));
  for (const m of scene.children.filter((m) => !m.isInstancedMesh)) {
    if (m.name === 'gobi') {
      assert.equal(m.material.map.name, 'sand');
      continue;
    }
    const color = m.geometry.attributes.color;
    assert.ok(color.array.every((n, i) => i % color.itemSize === 3 ? n >= 0 : n > 0));
  }
});
