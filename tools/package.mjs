import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { ROOT, linked, present } from './deploy-paths.mjs';
import { inspect, missingDeps, missingVendor } from './deploy-status.mjs';
import { TABLES } from './assets/rb-gamedata.mjs';
import { FOLDER, smokePackage } from './package-smoke.mjs';

const rootFiles = ['package.json', 'package-lock.json', 'start.cmd', 'LICENSE', 'NOTICE.md',
  'THIRD-PARTY-NOTICES.md', 'README.md', 'DESIGN.md'];
const scripts = ['start', 'dev', 'setup', 'doctor', 'launch', 'postinstall', 'vendor', 'assets', 'build:rb'];
const docs = ['HANDOFF.md', 'RULES.md', 'DESERT_ARENA.md', 'ENEMY_CATALOG.md', 'UPSTREAM_REUSE.md',
  'research/03-operators.json', 'research/05-enemies.json', 'research/05-maps.json', 'research/07-assets.json'];
const tools = ['setup.mjs', 'doctor.mjs', 'bootstrap.mjs', 'vendor.mjs', 'deploy-paths.mjs', 'deploy-status.mjs',
  'asset_paths.py', 'fetch-assets.mjs', 'build-data.mjs', 'build-rb-units.mjs', 'rb-catalog.mjs', 'rb-cosmetics.mjs',
  'extract-rb.py', 'extract-rb-icons.py', 'extract-rb-facilities.py', 'extract-rb-fx.py',
  'extract-commander-avatars.py', 'prepare-lane-city.mjs',
  // Imports of build:rb and the rankings worker.
  'rb-season.mjs', 'rb-expansion.mjs', 'rb-attack-fx.mjs', 'rb-native.mjs', 'rb-calibration.mjs',
  'rb-paired-tuning.mjs', 'rb-assignment.mjs', 'rb-geometry.mjs', 'rb-selection.mjs', 'rb-recruits.mjs',
  'rb-sources.mjs', 'rb-samples.mjs', 'rb-wave-tuning.mjs', 'rb-fifty-tuning.mjs', 'rb-hundred-tuning.mjs'];
const cacheGroups = {
  chernobog: ['parts.json', 'atlas.png', 'common.png', 'emission.png', 'plant.png'],
  'commander-avatars': ['faust.png', 'frost.png', 'patriot.png', 'doctor.png'],
  doctor: ['enemy_5076_izdoc.skel', 'enemy_5076_izdoc.atlas', 'enemy_5076_izdoc.png', 'star.png'],
  gamedata: TABLES,
};
const windows = process.platform === 'win32';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const runtime = file => !/^(?:public\/(?:assets|fonts)\/|data\/(?:assets|local-assets|local-fx)\.json$|\.cache\/(?!rb-catalog\.js$))/.test(file);
const flag = { type: 'boolean' }, dir = { type: 'string' };

export function options(args) {
  const { values: o } = parseArgs({ args, options: {
    lite: flag, out: dir, 'assets-root': dir, 'cache-root': dir, 'dry-run': flag,
    force: flag, 'no-smoke': flag, 'allow-dirty': flag,
  } });
  for (const key of ['out', 'assets-root', 'cache-root']) {
    if (o[key] === '') throw Error('--' + key + ' needs a directory');
  }
  const assets = path.resolve(o['assets-root'] || ROOT);
  const cache = path.resolve(o['cache-root'] || assets);
  const out = path.resolve(o.out || path.join(os.tmpdir(), 'stronghold-protocol-tug-of-war-release'));
  for (const root of [ROOT, assets, cache]) {
    const rel = path.relative(root, out);
    if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) {
      throw Error('Output must be outside the repository and input trees');
    }
  }
  if (linked(path.parse(out).root, out.slice(path.parse(out).root.length).split(path.sep).join('/'))) {
    throw Error('Refusing linked output directory');
  }
  return { ...o, lite: !!o.lite, out, assets, cache };
}

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  });
}

function* walk(root, dir = '', skip = () => false) {
  for (const item of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir ? dir + '/' + item.name : item.name;
    if (skip(file, item.name)) continue;
    if (item.isDirectory()) yield* walk(root, file, skip);
    else if (item.isFile()) yield file;
    else throw Error('Unexpected link or special file ' + file);
  }
}

function addArt(files, { assets, cache }) {
  const refs = new Set();
  function collect(value) {
    if (typeof value === 'string' && /^\/assets\/(?:dynamic|terminal-themes|seat-portrait)\//.test(value)) {
      refs.add('public' + value);
    } else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) collect(child);
    }
  }
  for (const file of ['data/assets.json', 'data/local-assets.json', 'data/local-fx.json']) {
    const source = path.join(assets, file);
    files.set(file, source);
    collect(json(source));
  }
  const cosmetics = 'public/assets/rb-cosmetics.json';
  if (present(assets, cosmetics)) collect(json(path.join(assets, cosmetics)));
  const optional = ['dynamic', 'terminal-themes', 'seat-portrait'].map(name => 'public/assets/' + name);
  const wanted = new Set([...refs].map(name => name.split('/').slice(0, 3).join('/')));
  const skip = (file, name) => name.startsWith('.') || /^public\/assets\/local\/fonts$/i.test(file) ||
    optional.some(dir => dir === file.toLowerCase() && !wanted.has(dir));
  for (const file of walk(assets, 'public/assets', skip)) {
    if (optional.some(dir => file.toLowerCase().startsWith(dir + '/')) && !refs.has(file)) continue;
    if (/\.(?:png|webp|gif|jpg|jpeg|svg|json|atlas|skel|mp3|ogg|wav|obj|bin|css)$/i.test(file)) {
      files.set(file, path.join(assets, file));
    }
  }
  for (const file of walk(assets, 'public/fonts', skip)) {
    if (/\.(?:css|woff2?|otf|ttf)$/i.test(file)) files.set(file, path.join(assets, file));
  }
  const caches = [path.join(assets, '.cache'), path.basename(cache) === '.cache' ? cache : path.join(cache, '.cache')];
  function fromCache(file) {
    const source = caches.find(root => present(root, file));
    if (!source) throw Error('Missing cache input .cache/' + file);
    return path.join(source, file);
  }
  for (const [dir, names] of Object.entries(cacheGroups)) {
    for (const name of names) files.set(`.cache/${dir}/${name}`, fromCache(dir + '/' + name));
  }
  for (const name of ['converter639.json', 'converter639_MainTex.png']) {
    const dest = 'public/assets/local/rb/' + name;
    if (!present(assets, dest)) files.set(dest, fromCache('rb-facilities/' + name));
  }
  const { base, local } = inspect(assets, []);
  const missing = [...base, ...local].filter(file => !files.has(file) || !fs.statSync(files.get(file)).size);
  if (missing.length) throw Error('Missing release assets ' + missing.join(', '));
}

export function plan(o) {
  if (!o['allow-dirty'] && git('status', '--porcelain').trim()) throw Error('Dirty checkout (use --allow-dirty for a test build)');
  const pkg = json(path.join(ROOT, 'package.json'));
  if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(pkg.version)) throw Error('Invalid release version');
  pkg.scripts = Object.fromEntries(scripts.map(key => [key, pkg.scripts[key]]));
  const tracked = git('-c', 'safe.directory=' + path.resolve(ROOT).replaceAll('\\', '/'),
    'ls-files', '-z', '--', 'server', 'shared', 'public', 'scripts', 'data', 'tools/assets', 'tools/local-extract')
    .split('\0').filter(file => file && !/^public\/(?:dev|assets|fonts|vendor)\//.test(file));
  const files = new Map();
  for (const file of [...rootFiles, ...tools.map(name => 'tools/' + name), ...docs.map(name => 'docs/' + name), ...tracked]) {
    if (linked(ROOT, file) || !stat(path.join(ROOT, file))?.isFile()) throw Error('Missing or linked source ' + file);
    files.set(file, path.join(ROOT, file));
  }
  // Both packages need all three files so setup skips rebuilding from local client assets.
  const snapshots = o.lite ? ROOT : o.assets;
  const library = ['data/rb_units_all.json', 'data/rb_units_report.json', '.cache/rb-catalog.js'];
  for (const file of library) {
    if (!present(snapshots, file)) throw Error('Missing ' + file + ' (run npm run build:rb first)');
    files.set(file, path.join(snapshots, file));
  }
  if (!o.lite) addArt(files, o);
  const name = `${FOLDER}-v${pkg.version}${o.lite ? '-lite' : ''}.zip`;
  return { files, pkg, zip: path.join(o.out, name) };
}

function account() {
  try { return os.userInfo().username; }
  catch { return process.env.USERNAME || process.env.USER; }
}

export function scanText(file, text, user = account()) {
  if (/(?:[a-z]:[\\/]+users[\\/]+|\/(?:users|home)\/)[^/\\\s"']+/i.test(text)) throw Error('Personal path in ' + file);
  if (process.env.SP_PACKAGE_SCAN_USER !== '0' && user && !/^(root|user|admin|runner|administrator)$/i.test(user)) {
    const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?<![\\w])${escaped}(?![\\w])`, 'i').test(text)) throw Error('Local username in ' + file);
  }
}

function manifest(stage, pkg, lite) {
  const files = {};
  const user = account();
  for (const file of [...walk(stage)].sort()) {
    const scan = !file.startsWith('node_modules/') && !/\.(?:png|jpe?g|gif|mp3|ogg|wav|webp|bin|skel|woff2?|ttf|otf)$/i.test(file);
    if (!scan && !runtime(file)) continue;
    const bytes = fs.readFileSync(path.join(stage, file));
    if (scan) scanText(file, bytes.toString('utf8'), user);
    if (runtime(file)) files[file] = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  fs.writeFileSync(path.join(stage, 'MANIFEST.json'), JSON.stringify({ app: pkg.version, lite, files }, null, 2) + '\n');
}

function install(stage) {
  const args = ['ci', '--omit=dev', '--no-audit', '--no-fund'];
  const cli = process.env.npm_execpath;
  const run = cli?.endsWith('npm-cli.js') ? [process.execPath, [cli, ...args]]
    : windows ? [process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...args]] : ['npm', args];
  execFileSync(...run, { cwd: stage, stdio: 'inherit', windowsHide: true });
  const missing = [...missingVendor(stage), ...missingDeps(stage)];
  if (missing.length) throw Error('Incomplete production install ' + missing.join(', '));
  // Unix npm creates symlinks here. The server never invokes dependency CLIs.
  fs.rmSync(path.join(stage, 'node_modules/.bin'), { recursive: true, force: true });
}

export function build(o, { files, pkg, zip }) {
  const existing = stat(zip);
  if (existing && (!o.force || !existing.isFile())) throw Error('Output exists (use --force for a regular file) ' + zip);
  fs.mkdirSync(o.out, { recursive: true });
  const work = fs.mkdtempSync(path.join(o.out, '.stage-'));
  const stage = path.join(work, FOLDER);
  try {
    for (const [file, src] of files) {
      const dest = path.join(stage, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (file === 'package.json') fs.writeFileSync(dest, JSON.stringify(pkg, null, 2) + '\n');
      else fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    }
    install(stage);
    if (!o.lite) {
      if (!present(stage, 'public/assets/rb-cosmetics.json')) {
        execFileSync(process.execPath, ['tools/rb-cosmetics.mjs'], { cwd: stage, stdio: 'inherit', windowsHide: true });
      }
      const { tables, base, local, library } = inspect(stage);
      const missing = [...tables, ...base, ...local, ...library];
      if (missing.length) throw Error('Incomplete release ' + missing.join(', '));
    }
    manifest(stage, pkg, o.lite);
    const archive = path.join(work, 'release.zip');
    const args = windows ? ['-a', '-cf', archive, FOLDER] : ['-q', '-r', '-X', archive, FOLDER];
    execFileSync(windows ? 'tar.exe' : 'zip', args, { cwd: work, stdio: 'inherit', windowsHide: true });
    if (!o.force && stat(zip)) throw Error('Output appeared during build ' + zip);
    fs.renameSync(archive, zip);
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const o = options(process.argv.slice(2));
    const p = plan(o);
    console.log(o.lite ? 'lite' : 'full', p.zip, p.files.size, 'source files');
    if (!o['dry-run']) {
      build(o, p);
      if (!o['no-smoke']) await smokePackage(p.zip);
    }
  } catch (error) {
    console.error('package:', error.message);
    process.exitCode = 1;
  }
}
