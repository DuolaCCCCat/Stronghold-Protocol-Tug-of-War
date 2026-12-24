import { N_ } from './i18n.js';

// Curated, independently renderable surfaces and models. No file paths from user input.
const categories = [
  N_('战术铺装'),
  N_('高台与面板'),
  N_('地面标记'),
  N_('道路与地表'),
  N_('护墙与照明'),
  N_('街景摆件'),
  N_('卫戍协议模型'),
  N_('生息演算模型'),
  N_('场景铺装'),
];
function asset(id, name, category, render, color, width, height, source) {
  const layer = ['assembly', 'obj', 'sandbox'].includes(render) ? 'props' : 'tiles';
  return { id, name, category, layer, render, color, width, height, source };
}
// Ground triangles from local scene.bin files, grouped by main texture.
// UV bounds are expressed in a common 2048-square space, including the 1K atlas.
function paving(id, name, texture, regions) {
  return regions.map(([x, y, w, h, color], i) => ({
    ...asset(id + (i + 1), name + ' ' + (i + 1), categories[8], 'surface', '#' + color, 1, 1,
      'scene/tex/TX_' + texture + '.webp'),
    rect: [x, y, w, h], series: name, number: i + 1,
  }));
}
export const palette = [
  asset('concrete', N_('混凝土地砖'), categories[0], 'atlas', '#a2adb4', 1, 1),
  asset('concreteRailTL', N_('转角包边'), categories[0], 'atlas', '#919cab', 1, 1),
  asset('concreteRailT', N_('横向包边'), categories[0], 'atlas', '#97a9b2', 1, 1),
  asset('concreteRailL', N_('纵向包边'), categories[0], 'atlas', '#909aa2', 1, 1),
  asset('concreteStripe', N_('黄黑警戒线'), categories[0], 'atlas', '#eaba4c', 1, 1),
  asset('concreteArrow', N_('战术箭头'), categories[0], 'atlas', '#e1a755', 1, 1),
  asset('concreteRed', N_('红色禁行线'), categories[0], 'atlas', '#cd6b58', 1, 1),
  asset('hatch', N_('玻璃舱盖'), categories[0], 'atlas', '#6a8c92', 1, 1),
  asset('lift', N_('升降平台'), categories[0], 'atlas', '#627781', 1, 1),
  asset('ringHatch', N_('环形舱盖'), categories[0], 'atlas', '#d7ad58', 1, 1),
  asset('slats', N_('金属格栅'), categories[0], 'atlas', '#6d7780', 2, 1),
  asset('mech', N_('检修舱门'), categories[0], 'atlas', '#535d6e', 1, 1),
  asset('steel', N_('钢板地面'), categories[0], 'atlas', '#768490', 1, 1),
  asset('plateL', N_('高台左板'), categories[1], 'atlas', '#a08f72', 1, 1),
  asset('plateM', N_('高台中板'), categories[1], 'atlas', '#b6a37e', 1, 1),
  asset('plateR', N_('高台右板'), categories[1], 'atlas', '#ad996e', 1, 1),
  asset('plateS', N_('高台单板'), categories[1], 'atlas', '#dbb966', 1, 1),
  asset('padReinf', N_('增援标识板'), categories[1], 'atlas', '#939148', 2, 2),
  asset('padEquip', N_('装备标识板'), categories[1], 'atlas', '#849989', 2, 2),
  asset('goldSide', N_('金色侧板'), categories[1], 'atlas', '#d99a44', 1, 1),
  asset('graySide', N_('银灰侧板'), categories[1], 'atlas', '#9299a3', 1, 1),
  asset('benchRail', N_('备战席边条'), categories[1], 'atlas', '#898f9b', 2, 1),
  asset('restPanel', N_('休息区标牌'), categories[1], 'atlas', '#abb4ba', 2, 1),
  asset('evacPanel', N_('疏散标牌'), categories[1], 'atlas', '#b8815a', 2, 1),
  asset('pipePanel', N_('管道盖板'), categories[1], 'atlas', '#667785', 2, 1),
  asset('crateSide', N_('箱体侧板'), categories[1], 'atlas', '#b67741', 1, 1),
  asset('crateTop', N_('箱体顶板'), categories[1], 'atlas', '#e69042', 1, 1),
  asset('hazardX', N_('禁行标记'), categories[2], 'decal', '#dc595c', 1, 1),
  asset('heal', N_('医疗标记'), categories[2], 'decal', '#56bc81', 1, 1),
  asset('shield', N_('盾牌标记'), categories[2], 'decal', '#6ab1e7', 1, 1),
  asset('target', N_('瞄准标记'), categories[2], 'decal', '#ee7d64', 1, 1),
  asset('blast', N_('爆破标记'), categories[2], 'decal', '#dd973b', 1, 1),
  asset('enemyMark', N_('敌方标记'), categories[2], 'decal', '#ca5146', 1, 1),
  asset('fast', N_('加速标记'), categories[2], 'decal', '#76c8cb', 1, 1),
  asset('arrowUp', N_('向上箭头'), categories[2], 'decal', '#82bdd7', 1, 1),
  asset('arrowDown', N_('向下箭头'), categories[2], 'decal', '#a2cfeb', 1, 1),
  asset('asphalt', N_('柏油路面'), categories[3], 'color', '#333e47', 1, 1),
  asset('sidewalk', N_('人行步道'), categories[3], 'color', '#808a92', 1, 1),
  // The centre of the sand texture is transparent. Sample the solid northern bank.
  { ...asset('sand', N_('沙土地表'), categories[3], 'surface', '#ceb37e', 1, 1, 'scene/tex/TX_AutochessSand_sand_A.webp'),
    rect: [580, 94, 216, 216] },
  asset('barren', N_('荒土地表'), categories[3], 'surface', '#92705a', 1, 1, 'map/autochess/TX_autochessi_BG.webp'),
  asset('riverbed', N_('水底砾石'), categories[3], 'surface', '#484238', 1, 1, 'scene/tex/TX_AutochessSand_shuidi_A.webp'),
  asset('dunes', N_('荒原底土'), categories[3], 'surface', '#736653', 1, 1, 'scene/tex/TX_AutochessSand_background_A.webp'),
  asset('station', N_('车站步道'), categories[3], 'surface', '#737271', 1, 1, 'scene/tex/TX_Syracuse_metro_floor_D.webp'),
  ...paving('desert', N_('沙漠遗迹'), 'AutochessSand_A', [
    [644, 66, 172, 171, '594d34'], [933, 66, 171, 171, '574c35'], [356, 66, 171, 171, '5a4d34'],
    [357, 1005, 189, 189, '2e2a21'], [356, 800, 190, 191, '332d21'],
  ]),
  ...paving('metro', N_('地铁站台'), 'Syracuse_metro_D', [
    [5, 5, 247, 246, '7b776a'], [261, 5, 247, 246, '817d6f'], [773, 5, 247, 246, '7f7a6d'],
    [1029, 5, 247, 246, '807c6e'], [1284, 5, 247, 246, '7b7576'], [1546, 5, 247, 246, '858071'],
  ]),
  ...paving('city', N_('都市路砖'), 'LMZ_A', [
    [1807, 998, 193, 193, '434a50'], [296, 35, 194, 193, '45494b'], [34, 36, 193, 193, '464646'],
    [1543, 998, 193, 193, '454545'], [1807, 1259, 193, 193, '454545'], [818, 35, 193, 193, '464646'],
    [1542, 1259, 193, 193, '464646'],
  ]),
  ...paving('ice', N_('冰原板块'), 'icewild_A_opaque_rgb', [
    [317, 43, 177, 175, '787878'], [64, 43, 177, 175, '707272'], [560, 43, 177, 175, '7d7d7d'],
    [1071, 55, 156, 154, '474c56'], [1295, 40, 179, 175, '3b3e4b'],
  ]),
  ...paving('tower', N_('钟楼石板'), 'church_tower_D', [
    [209, 209, 197, 196, '3e3a35'], [417, 209, 197, 196, '262630'],
  ]),
  asset('rail', N_('金属护栏'), categories[4], 'assembly', '#9bbfc9', 2, 1),
  asset('beacon', N_('警示灯箱'), categories[4], 'assembly', '#ffcc53', 2, 1),
  asset('wall', N_('斜切高墙'), categories[4], 'assembly', '#8e9ca8', 2, 1),
  asset('post', N_('警示柱'), categories[4], 'assembly', '#f6ac4d', 1, 1),
  asset('lamp', N_('阵营旗灯'), categories[5], 'assembly', '#6bdff6', 1, 1),
  asset('streetlight', N_('街道路灯'), categories[5], 'assembly', '#d7f5ff', 1, 1),
  asset('flag', N_('阵营旗帜'), categories[5], 'assembly', '#5ea8ef', 1, 1),
  asset('planter', N_('街边花坛'), categories[5], 'assembly', '#75af73', 2, 1),
  asset('crate', N_('战术箱'), categories[5], 'assembly', '#d38a50', 1, 1),
  asset('barricade', N_('阻隔工事模型'), categories[6], 'obj', '#b57a51', 1, 1, 'trap_1105_accrate'),
  asset('platform', N_('高台模型'), categories[6], 'obj', '#d1bc8b', 2, 2, 'trap_1106_achplat'),
  asset('blower', N_('风机模型'), categories[6], 'obj', '#8cc2c0', 1, 1, 'S_wild_wind_device'),
  asset('supply', N_('补给箱模型'), categories[6], 'obj', '#eeab5a', 1, 1, 'pCube2'),
  asset('generator', N_('能源塔模型'), categories[7], 'sandbox', '#899fc9', 2, 2, 'ghostAcademy609'),
  asset('amplifier', N_('增幅装置模型'), categories[7], 'sandbox', '#52dee1', 2, 2, 'ghostAcademy609'),
  asset('extractor', N_('采集站模型'), categories[7], 'sandbox', '#99bb75', 1, 1, 'pylon'),
  asset('command', N_('指挥所模型'), categories[7], 'sandbox', '#abc2dc', 2, 2, 'engineeringBay'),
];
export const assets = new Map(palette.map((a) => [a.id, a]));
export function mapGrid(c) {
  const { plot, corridor, xBounds, yBounds } = c.map;
  const [x, right] = corridor.walkableXBounds, [z, bottom] = corridor.walkableYBounds;
  const islands = [...plot.bluePlots, ...plot.redPlots].map((p) => ({
    slot: p.slot, x: p.originX - plot.facilityCols, z: p.originY, width: plot.cols + plot.facilityCols,
    height: plot.rows, workshop: plot.facilityCols, red: p.slot >= plot.bluePlots.length,
  }));
  const markers = c.treasure.positions.map(([x, z]) => ({ x, z, type: 'treasure' }));
  for (const type of ['boss', 'statue']) {
    const { position: [x, z], radiusTiles: radius } = c.structuresBlue[type];
    for (const sign of [1, -1]) markers.push({ type, x: x * sign, z, radius });
  }
  return { xBounds, zBounds: yBounds, islands, markers, lane: { x, z, width: right - x, height: bottom - z } };
}

export function defaultMap() {
  return { version: 1, tiles: [], props: [] };
}

export function footprint(item) {
  const { width, height } = assets.get(item.id);
  return item.rotation % 180 ? { width: height, height: width } : { width, height };
}
export function cells(item) {
  const { width, height } = footprint(item);
  const result = [];
  for (let x = item.x; x < item.x + width; x++)
    for (let z = item.z; z < item.z + height; z++) result.push(x + ',' + z);
  return result;
}
export function mirrored(item) {
  const out = { ...item, x: -item.x - footprint(item).width, rotation: (360 - item.rotation) % 360 };
  if (item.flipX) delete out.flipX;
  else out.flipX = true;
  return out;
}
export function deckAt(grid, x, z) {
  const hit = (r) => x >= r.x && x < r.x + r.width && z >= r.z && z < r.z + r.height;
  return hit(grid.lane) ? grid.lane : grid.islands.find(hit);
}
export function fits(item, grid) {
  const { x, z } = item, { width, height } = footprint(item);
  if (x < grid.xBounds[0] || x + width > grid.xBounds[1] || z < grid.zBounds[0] || z + height > grid.zBounds[1]) return false;
  const deck = deckAt(grid, x, z);
  if (deck && assets.get(item.id).layer === 'props') return false;
  // A multi-cell surface cannot straddle decks at different elevations.
  for (let i = x; i < x + width; i++)
    for (let j = z; j < z + height; j++) if (deckAt(grid, i, j) !== deck) return false;
  return true;
}
function requireMap(ok) {
  if (!ok) throw new TypeError(N_('地图配置无效，请检查素材、占地和旋转角度'));
}
function record(value, keys) {
  requireMap(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)));
}
export function validateMap(layout, grid) {
  record(layout, ['version', 'tiles', 'props']);
  requireMap(layout.version === 1);
  for (const layer of ['tiles', 'props']) {
    const used = new Set();
    requireMap(Array.isArray(layout[layer]) && layout[layer].length <= 4200);
    for (const item of layout[layer]) {
      const keys = item && typeof item === 'object' && !Array.isArray(item) ? Object.keys(item) : [];
      requireMap(keys.length >= 4 && keys.length <= 5 &&
        keys.every((key) => ['id', 'x', 'z', 'rotation', 'flipX'].includes(key)) &&
        ['id', 'x', 'z', 'rotation'].every((key) => Object.hasOwn(item, key)) &&
        (item.flipX === undefined || typeof item.flipX === 'boolean'));
      requireMap(assets.get(item.id)?.layer === layer && Number.isInteger(item.x) && Number.isInteger(item.z) &&
        [0, 90, 180, 270].includes(item.rotation) && fits(item, grid));
      for (const cell of cells(item)) {
        requireMap(!used.has(cell));
        used.add(cell);
      }
    }
  }
  return layout;
}
