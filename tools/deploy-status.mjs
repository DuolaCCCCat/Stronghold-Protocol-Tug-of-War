import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT, linked, present } from './deploy-paths.mjs';
import { missingTables, TABLES } from './assets/rb-gamedata.mjs';
import { VENDOR_FILES } from './vendor.mjs';
import { FONTS } from './assets/fonts.mjs';
import { RB_OPERATORS } from './assets/plan.mjs';
import { botOperators } from '../shared/rb_profile.js';

export const MIN_NODE = 22;
export const deploymentDirs = ['node_modules', 'public/vendor', 'public/assets', 'public/fonts'];
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies).map(name => 'node_modules/' + name + '/package.json');
const vendors = VENDOR_FILES.map(([, file]) => 'public/vendor/' + file);
const base = [...Object.keys(botOperators).flatMap(id =>
  [`public/assets/char/avatar/${id}.png`, `public/assets/char/portrait/${id}_1.png`]),
  ...Object.values(RB_OPERATORS).flatMap(op => op.skills.map(s => `public/assets/skill/${s.iconId}.png`)),
  'public/assets/char/portrait/char_1035_wisdel_1.png',
  'public/assets/spine/op/char_1035_wisdel/front/char_1035_wisdel.skel', 'public/fonts/fonts.css',
  ...FONTS.map(font => 'public/fonts/' + font.name + '.' + font.ext)];
export const facilities = ['engineeringBay', 'ghostAcademy609', 'pylon', 'converter639']
  .map(id => 'public/assets/local/rb/' + id + '.json');
const local = ['data/local-assets.json', 'data/local-fx.json', 'public/assets/local/fx/index.json',
  'public/assets/local/rb/faces/enemy_1002_nsabr.png'];
const library = ['data/rb_units_all.json', 'data/rb_units_report.json', '.cache/rb-catalog.js'];

export const missingDeps = (root = ROOT) => deps.filter(file => !present(root, file));
export const missingVendor = (root = ROOT) => vendors.filter(file => !present(root, file));

export function inspect(root = ROOT, tables = missingTables(root)) {
  const missing = files => files.filter(file => !present(root, file));
  return {
    node: Number(process.versions.node.split('.')[0]) >= MIN_NODE,
    links: deploymentDirs.filter(dir => linked(root, dir)),
    deps: missingDeps(root), vendor: missingVendor(root), tables,
    base: missing(base),
    local: [...missing(local), ...missing(facilities).filter(file => !present(root, '.cache/rb-facilities/' + basename(file)))],
    library: missing(library),
  };
}

export function printStatus(status, log = console.log) {
  const show = (label, missing) => log(label + (missing.length ? ' 缺失或损坏 ' + missing.join(', ') : ' 就绪'));
  log('Node.js ' + process.version + (status.node ? ' 就绪' : ' 需要 ≥ ' + MIN_NODE));
  if (status.links.length) log('只读目录联接 (junction/symlink) ' + status.links.join(', '));
  show('node_modules', status.deps);
  show('public/vendor', status.vendor);
  show('RB 数据表 ' + (TABLES.length - status.tables.length) + '/' + TABLES.length, status.tables);
  show('基础素材与字体 public/assets + public/fonts/fonts.css', status.base);
  show('本地客户端素材', status.local);
  show('RB 单位库与图鉴', status.library);
}

export function ready(status) {
  return status.node && !status.deps.length && !status.vendor.length && !status.library.length;
}
