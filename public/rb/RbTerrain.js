import * as T from '/vendor/three.module.js';
import { SURFACES, surfaceUV } from '/js/render/board3d/atlas.js';
import { assets, cells, defaultMap, footprint, mapGrid, validateMap } from '/shared/rb_map.js';
import { deckTile } from './deckTile.js';
import { addMapModels } from './mapModels.js';
import { installIndustrial } from './desertKit.js';
import { grain, weatherDeck } from './desertMaterials.js';
import { loadDesertPack } from './desertPack.js';

const OFF_DECK_Y = -1.09;

export const BENCH_TOP = 0.34;
// One vertex-coloured mesh for every platform, its dock icon and its preview.
export function benchGeometry() {
  const points = [], colors = [];
  function tri(a, b, c, tint) {
    points.push(...a, ...b, ...c);
    const rgb = new T.Color(tint).toArray();
    colors.push(...rgb, ...rgb, ...rgb);
  }
  function quad(a, b, c, d, tint) {
    tri(a, b, c, tint);
    tri(c, d, a, tint);
  }
  function rim(r, y) {
    const s = r - 0.075;
    return [[-s, y, r], [s, y, r], [r, y, s], [r, y, -s],
      [s, y, -r], [-s, y, -r], [-r, y, -s], [-r, y, s]];
  }
  let lower = rim(0.48, 0);
  // Footing, sloping apron, inset light strip, bolted lip and recessed deck.
  for (const [r, y, tint] of [
    [0.48, 0.07, 0x333941], [0.414, 0.17, 0x948979], [0.414, 0.21, 0x232d36],
    [0.414, 0.238, 0x71eaff], [0.45, 0.254, 0x253344], [0.45, 0.305, 0x53636c],
    [0.42, BENCH_TOP, 0xebe2cc], [0.355, BENCH_TOP, 0x899597], [0.328, 0.328, 0x1c2934],
  ]) {
    const upper = rim(r, y);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      quad(lower[i], lower[j], upper[j], upper[i], tint);
    }
    lower = upper;
  }
  for (let i = 0; i < 8; i++) tri(lower[i], lower[(i + 1) % 8], [0, 0.328, 0], 0x24313b);
  const plate = (x, z, w, h, tint, y = BENCH_TOP) =>
    quad([x - w, y, z + h], [x + w, y, z + h], [x + w, y, z - h], [x - w, y, z - h], tint);
  for (let i = -4; i <= 4; i++)
    plate(0, i * 0.067, 0.305 - (Math.abs(i) === 4 ? 0.047 : 0), 0.025, i % 2 ? 0x50606b : 0x445460);
  for (const s of [-1, 1]) {
    plate(0, s * 0.385, 0.15, 0.017, 0xa5f8ff, 0.343);
    for (const end of [-1, 1]) {
      plate(s * 0.386, end * 0.27, 0.023, 0.037, 0x26313a, 0.343);
      plate(s * 0.386, end * 0.27, 0.011, 0.011, 0xc7ced2, 0.345);
      for (let i = 0; i < 3; i++) plate(s * 0.38, end * (0.04 + i * 0.064), 0.023, 0.021, 0xffbc43, 0.343);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export async function loadMap(c) {
  const grid = mapGrid(c);
  try {
    const response = await fetch('/api/rb-admin/map', { cache: 'no-store' });
    if (!response.ok) throw Error(String(response.status));
    return validateMap((await response.json()).layout, grid);
  } catch (error) {
    console.warn(error);
    return defaultMap(grid);
  }
}

// Every deck is static scenery, independent of seat occupancy and fog visibility.
export async function buildTerrain(scene, alliedPlots, enemyPlots, layout = defaultMap()) {
  const plots = [...alliedPlots, ...enemyPlots];
  const loader = new T.TextureLoader();
  const load = (url) => loader.loadAsync(url).catch(() => null);
  const decks = [{ cx: 0, cz: 0, width: 96, rows: 14 }, ...plots];
  const [art, map, normalMap, emissiveMap] = await Promise.all([
    loadDesertPack(load),
    ...['D', 'N_rgb', 'E'].map((k) => load('/assets/local/map/autochess/TX_autochessi_' + k + '.webp')),
  ]);
  for (const tex of [art.concrete, art.armor, art.sand]) if (tex) tex.colorSpace = T.SRGBColorSpace;
  const concrete = { pos: [], colors: [], idx: [], uv: [] };
  const buried = { pos: [], colors: [], idx: [], uv: [] };
  if (map) map.colorSpace = T.SRGBColorSpace;
  if (emissiveMap) emissiveMap.colorSpace = T.SRGBColorSpace;
  for (const tex of [map, normalMap, emissiveMap]) if (tex) tex.anisotropy = 4;
  const printed = new Map();
  const atlas = { pos: [], colors: [], idx: [], uv: [] };
  const trim = { pos: [], colors: [], idx: [] };
  const propAtlas = { pos: [], colors: [], idx: [], uv: [] };
  const propTrim = { pos: [], colors: [], idx: [] };
  const glow = { pos: [], colors: [], idx: [] };
  const extra = new Map();
  const addExtra = (src, decal = false) => {
    if (src && !extra.has(src)) {
      const batch = { pos: [], colors: [], idx: [], uv: [], src, decal };
      extra.set(src, batch);
    }
  };
  for (const { id } of layout.tiles) {
    const a = assets.get(id);
    const src = a.render === 'decal' ? 'map/autochess/TX_autochessi_common_D.webp' : a.source;
    addExtra(src, a.render === 'decal');
  }
  await Promise.all([...extra.values()].map(async (batch) => {
    batch.map = await load('/assets/local/' + batch.src);
    if (batch.map) {
      batch.map.colorSpace = T.SRGBColorSpace;
      batch.map.anisotropy = 4;
    }
  }));
  const rgb = new T.Color();
  let transform;
  function face(name, points, rot = 0, col = 0xffffff, flipX = false) {
    if (transform) {
      const { x, z, sin, cos, flipX: mirrorProp } = transform;
      for (let k = 0; k < points.length; k += 3) {
        const a = (mirrorProp ? -1 : 1) * (points[k] - x), b = points[k + 2] - z;
        points[k] = x + a * cos - b * sin;
        points[k + 2] = z + a * sin + b * cos;
      }
    }
    const s = SURFACES[name];
    const src = s?.src === 'common' ? 'map/autochess/TX_autochessi_common_D.webp' : assets.get(name)?.source;
    const custom = name === 'concrete' && art.concrete;
    const inset = name === 'tower2' && points[1] < -2;
    const batch = transform ? (typeof name === 'number' ? propTrim : propAtlas) :
      custom ? concrete : inset ? buried : src ? extra.get(src) : typeof name === 'number' ? trim : atlas;
    const { pos, colors, idx, uv } = batch;
    const i = pos.length / 3;
    if (batch === atlas && (name === 'concreteRed' || name === 'concreteArrow')) printed.set(i, name);
    pos.push(...points);
    if (uv) {
      const surface = custom ? { src: 'D', rect: [0, 0, 2048, 2048] } : s || { src: 'D', rect: assets.get(name).rect || [0, 0, 2048, 2048] };
      const flipped = Boolean(surface.flipX) !== Boolean(flipX);
      uv.push(...surfaceUV(rot || flipped ? { ...surface, rot: (surface.rot || 0) + rot, flipX: flipped } : surface));
      if (!custom && !(src ? extra.get(src).map : map)) {
        const workshop = name === 'concreteRed' && plots.some((p) =>
          points[0] >= p.left && points[0] < p.originX && points[2] > p.originY && points[2] <= p.originY + p.rows);
        col = Number.parseInt(assets.get(workshop ? 'concrete' : name).color.slice(1), 16);
      }
    }
    rgb.setHex(uv ? col : name);
    for (let n = 0; n < 4; n++) {
      colors.push(rgb.r, rgb.g, rgb.b);
      if (batch === buried) {
        // tower2 ends abruptly at the authored rectangle. Blend each
        // shared vertex into the continuous sand under the paving.
        const x = points[n * 3], z = points[n * 3 + 2];
        colors.push(T.MathUtils.smoothstep(Math.min(50 - Math.abs(x), z + 10, 21 - z), 0, 5));
      }
    }
    if (transform?.flipX) idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
    else idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  function floor(name, x, z, w = 1, d = 1, y = 0.005, rot = 0, col, flipX = false) {
    const a = x - w / 2,
      b = x + w / 2,
      c = z - d / 2,
      e = z + d / 2;
    face(name, [a, y, e, b, y, e, b, y, c, a, y, c], rot, col, flipX);
  }
  const amber = 0xffca47, graphite = 0x252c33, silver = 0xccd6db;
  const signal = (x) => x < 0 ? 0x44ceff : 0xff685b;
  // Low tapered plinths, posts, planters and supply cases share five faces.
  function block(x, z, w, d, bottom, y, lid, wall, bevel = 0) {
    const a = x - w / 2, b = x + w / 2, c = z - d / 2, e = z + d / 2;
    const l = a + bevel, r = b - bevel, t = c + bevel, f = e - bevel;
    floor(lid, x, z, r - l, f - t, y);
    face(wall, [a, bottom, e, b, bottom, e, r, y, f, l, y, f]);
    face(wall, [b, bottom, c, a, bottom, c, l, y, t, r, y, t]);
    face(wall, [a, bottom, c, a, bottom, e, l, y, f, l, y, t]);
    face(wall, [b, bottom, e, b, bottom, c, r, y, t, r, y, f]);
  }
  function rail(x, z, sign, tint, light) {
    block(x, z, 1.98, 0.62, OFF_DECK_Y, 0.095, silver, 'graySide', 0.12);
    floor(graphite, x, z, 1.72, 0.23, 0.101);
    floor(tint, x, z, 1.59, 0.12, 0.108);
    const edge = z + sign * 0.17;
    if (light) {
      block(x, edge, 0.72, 0.29, 0.1, 0.39, amber, graphite, 0.06);
      floor(0xfff5bb, x, edge, 0.42, 0.085, 0.4);
    } else {
      // Side profile and cap of a continuous brushed-metal handrail.
      face(0x687581, [x - 1, 0.23, edge, x + 1, 0.23, edge, x + 1, 0.3, edge, x - 1, 0.3, edge]);
      floor(silver, x, edge, 2, 0.075, 0.3);
      face(graphite, [x, 0.09, edge, x + 0.09, 0.09, edge, x + 0.09, 0.28, edge, x, 0.28, edge]);
    }
  }
  function planter(x, z) {
    block(x, z, 1.96, 0.94, OFF_DECK_Y, -0.48, silver, 'graySide', 0.07);
    floor(0x263a36, x, z, 1.71, 0.62, -0.46);
    // Folded crowns, alternating heights and shaded facets. No alpha, wind or RNG.
    for (let n = 0; n < 5; n++) {
      const a = x - 0.66 + n * 0.33, h = n % 3 * 0.12;
      const left = [a - 0.22, -0.15, z], right = [a + 0.22, -0.15, z];
      const tip = [a + 0.08, h, z - 0.03];
      face(n % 2 ? 0x487853 : 0x659158, [a, -0.48, z + 0.35, ...right, ...tip, ...left]);
      face(n % 2 ? 0x82af68 : 0x9cba65, [a, -0.48, z - 0.36, ...left, ...tip, ...right]);
    }
  }
  function bannerLamp(x, z, id) {
    block(x, z, 0.42, 0.46, OFF_DECK_Y, -0.5, silver, graphite, 0.08);
    block(x, z, 0.095, 0.095, -0.5, 1.38, silver, 0x68737b);
    if (id !== 'flag') {
      block(x, z, 0.98, 0.25, 1.31, 1.45, graphite, silver);
      floor(0xe0fbff, x, z, 0.84, 0.11, 1.46);
    }
    if (id === 'streetlight') return;
    // Angle the cloth and split the stripe so both sides remain visible after a quarter turn.
    const band = (color, a, b, c, d) => face(color, [
      x + 0.045, a, z, x + 0.48, b, z + 0.23, x + 0.48, c, z + 0.23, x + 0.045, d, z,
    ]);
    band(signal(x), -0.06, 0.15, 0.8, 0.59);
    band(0xffffff, 0.59, 0.8, 0.93, 0.72);
    band(signal(x), 0.72, 0.93, 1.22, 1.22);
  }
  // One centred dash per cell. All fading skirts share one additive mesh.
  function dash(x, z, vertical) {
    const w = vertical ? 0.04 : 0.56, d = vertical ? 0.56 : 0.04;
    const tint = signal(x);
    floor(tint, x, z, w, d, 0.011);
    const { r, g, b } = rgb.setHex(tint);
    const first = glow.pos.length / 3;
    for (const [dx, dz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      for (const pad of [0, 0.04]) {
        glow.pos.push(x + dx * (w / 2 + pad), 0.011, z + dz * (d / 2 + pad));
        glow.colors.push(r, g, b, pad ? 0 : 0.38);
      }
    }
    for (let i = 0; i < 8; i += 2) {
      const a = first + i, next = first + (i + 2) % 8;
      glow.idx.push(a, a + 1, next, next, a + 1, next + 1);
    }
  }
  function deck(x, z, w, h, workshop = 0) {
    const left = x - w / 2,
      top = z - h / 2;
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) {
        const tile = deckTile(left, top, w, h, workshop, i, j);
        // Share edges exactly so distant tiles never expose the dark backing plate.
        const tint = (i + j) % 2 ? 0xdce0e3 : 0xffffff;
        floor(tile.id, tile.x + 0.5, tile.z + 0.5, 1, 1, 0.005, tile.rotation, tint);
      }
    for (const sign of [-1, 1]) {
      const front = z + (sign * h) / 2;
      const end = x + sign * (w / 2 + 0.01);
      for (let i = 0; i < w; i++) dash(left + i + 0.5, front - sign * 0.04, false);
      for (let j = 0; j < h; j++) dash(end - sign * 0.05, top + j + 0.5, true);
    }
    if (workshop) {
      // Keep the new engineering strip on screen-left for both teams.
      floor(amber, left + workshop, z, 0.055, h - 0.15, 0.009);
    }
  }
  const onDeck = ({ x, z }) => (x >= -48 && x < 48 && z >= -7 && z < 7) ||
    plots.some((p) => x >= p.left && x < p.left + p.width && z >= p.originY && z < p.originY + p.rows);
  function paint() {
    for (const item of layout.tiles) {
      const a = assets.get(item.id);
      const { width, height } = footprint(item);
      const surface = a.render === 'color' ? Number.parseInt(a.color.slice(1), 16) : item.id;
      floor(surface, item.x + width / 2, item.z + height / 2, width, height,
        onDeck(item) ? 0.007 : item.id === 'tower2' ? -2.17 : OFF_DECK_Y, item.rotation, undefined, !!item.flipX);
    }
  }
  for (const p of plots) deck(p.cx, p.cz, p.width, p.rows, p.facilityCols);
  deck(0, 0, 96, 14, false);
  paint();
  for (const item of layout.props) {
    const { id, rotation } = item;
    if (assets.get(id).render !== 'assembly') continue;
    const { width, height } = footprint(item);
    const x = item.x + width / 2, z = item.z + height / 2;
    const angle = rotation * Math.PI / 180;
    const y = OFF_DECK_Y;
    const pole = id === 'lamp' || id === 'flag' || id === 'streetlight';
    transform = { x, z, cos: Math.cos(angle), sin: Math.sin(angle), flipX: !!item.flipX };
    if (id === 'rail' || id === 'beacon') rail(x, z, 1, signal(x), id === 'beacon');
    if (pole) bannerLamp(x, z, id);
    if (id === 'planter') planter(x, z);
    if (id === 'crate') block(x, z, 0.87, 0.87, y, y + 0.85, 'crateTop', 'crateSide');
    if (id === 'wall') block(x, z, 1.98, 0.96, y, y + 1.52, 'steel', 'graySide', 0.13);
    if (id === 'post') {
      block(x, z, 0.45, 0.45, y, y + 1.12, amber, graphite, 0.05);
      block(x, z, 0.36, 0.36, y + 1.12, y + 1.35, silver, amber);
    }
    transform = null;
  }
  await addMapModels(scene, layout.props, loader, OFF_DECK_Y);
  function install({ pos, uv, colors, idx }, material, colorSize = 3) {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, colorSize));
    if (uv) geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    if (material.isMeshStandardMaterial) geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, material);
    scene.add(mesh);
    return mesh;
  }
  const mat = new T.MeshStandardMaterial({
    map,
    color: 0xf3fbff,
    normalMap,
    normalScale: new T.Vector2(0.58, 0.58),
    roughness: 0.82,
    vertexColors: true,
    emissiveMap,
    emissive: 0xffffff,
    emissiveIntensity: emissiveMap ? 0.25 : 0,
    side: T.DoubleSide,
  });
  const dust = grain('dust');
  const floorMesh = install(atlas, mat);
  floorMesh.name = 'atlas';
  weatherDeck(floorMesh, decks, dust, printed);
  const trimMesh = install(trim, new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }));
  trimMesh.name = 'trim';
  weatherDeck(trimMesh, decks, dust);
  for (const [batch, material] of [[propAtlas, mat], [propTrim, trimMesh.material]]) {
    if (!batch.idx.length) continue;
    const mesh = install(batch, material.clone());
    mesh.name = batch === propAtlas ? 'propAtlas' : 'propTrim';
    mesh.castShadow = mesh.receiveShadow = true;
  }
  if (concrete.idx.length) weatherDeck(install(concrete,
    new T.MeshStandardMaterial({ vertexColors: true, map: art.concrete })), decks, dust);
  for (const batch of extra.values()) {
    if (!batch.idx.length) continue;
    weatherDeck(install(batch, new T.MeshStandardMaterial({
      vertexColors: true, map: batch.map, alphaTest: batch.decal ? 0.45 : 0, side: T.DoubleSide,
    })), decks, dust);
  }
  if (buried.idx.length) {
    // The supplied layout fills the entire gap with tower2. Preserve authored
    // orientation and UVs as paving under the windblown sand and deck shadows.
    const map = extra.get(assets.get('tower2').source).map;
    const paving = install(buried, new T.MeshStandardMaterial({
      vertexColors: true, map, transparent: true, opacity: 0.29, depthWrite: false,
    }), 4);
    paving.renderOrder = -2;
    paving.receiveShadow = true;
    paving.name = 'buried';
  }
  install(glow, new T.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false,
  }), 4).name = 'glow';
  const occupied = new Set([...layout.props, ...layout.tiles.filter((t) => t.id !== 'tower2')].flatMap(cells));
  installIndustrial(scene, decks, art, (x, z, w, d) => {
    for (let i = Math.floor(x - w); i < x + w; i++)
      for (let j = Math.floor(z - d); j < z + d; j++) if (occupied.has(i + ',' + j)) return true;
    return false;
  });
}
