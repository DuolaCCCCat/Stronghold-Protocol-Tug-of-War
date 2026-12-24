import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { options, plan, scanText } from '../tools/package.mjs';
import { FOLDER, checkEntries, extractRelease, cleanEnv, checkRoute } from '../tools/package-smoke.mjs';
import { ROOT } from '../tools/deploy-paths.mjs';
import { inspect } from '../tools/deploy-status.mjs';
import { TABLES } from '../tools/assets/rb-gamedata.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tug-release-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}
function put(root, file, text = '{}') {
  const dest = path.join(root, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
  return dest;
}

function cli(args, env = process.env, cwd = ROOT) {
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 45000 });
  assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr);
  return result.stdout;
}

test('Windows extraction fallback, cleanup and pre-3.12 reparse points', t => {
  for (const [bin, ...args] of [[process.env.PYTHON], ['python3'], ['python'], ['py', '-3']]) {
    if (!bin || spawnSync(bin, [...args, '-c', 'import sys; sys.exit(sys.version_info < (3, 10))']).status !== 0) continue;
    const result = spawnSync(bin, [...args, '-B', 'test/test_local_extract.py'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return;
  }
  t.skip('Requires Python 3.10+');
});

test('release paths, text scan and smoke checks reject unsafe or incomplete inputs', async () => {
  for (const dir of ['.', 'public/assets/output', 'node_modules/out']) {
    assert.throws(() => options(['--out', dir, '--force']), /outside/);
  }
  for (const value of ['C:\\Users\\somebody\\game', 'C:\\\\Users\\\\me', '/Users/name', '/home/me']) {
    assert.throws(() => scanText('x', value), /Personal/);
  }
  if (process.env.SP_PACKAGE_SCAN_USER !== '0') assert.throws(() => scanText('x', 'by exampleUser', 'exampleUser'), /username/);
  const entries = ['package.json', 'server/index.js', 'MANIFEST.json'].map(name => FOLDER + '/' + name);
  checkEntries(entries);
  for (const name of ['../escape', 'C:/temp', 'x\\..\\y', 'con.txt', 'server//a', 'p:stream', 'PACKAGE.JSON']) {
    assert.throws(() => checkEntries([...entries, FOLDER + '/' + name]));
  }
  assert.throws(() => checkEntries([...entries, 'other/root']));
  const env = cleanEnv();
  assert.deepEqual([env.NODE_PATH, env.NODE_OPTIONS, env.PORT, env.HOST, env.RB_BALANCE], [undefined, undefined, '0', '127.0.0.1', '0']);
  await assert.rejects(checkRoute('/healthz', Response.json({ ok: true, project: 'other' })));
  await assert.rejects(checkRoute('/city/parts.json', Response.json({})));
  await assert.rejects(checkRoute('/doctor/available.json', Response.json({ rig: false, star: true })));
});

test('release plans, isolated npm staging, ZIP extraction and full setup --check', t => {
  const root = temporary(t);
  // git archive has no index. Keep the fixture's metadata outside the player's
  // checkout and index only runtime sources, never the installed asset trees.
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    if (spawnSync('git', ['--version']).error?.code === 'ENOENT') {
      t.diagnostic('Release plans require Git. Archive safety checks ran separately.');
      return;
    }
    const fixture = path.join(root, 'source-index');
    execFileSync('git', ['init', '-q', fixture]);
    const vars = { GIT_DIR: path.join(fixture, '.git'), GIT_WORK_TREE: ROOT,
      GIT_INDEX_FILE: path.join(fixture, '.git', 'index') };
    for (const [name, value] of Object.entries(vars)) {
      const previous = process.env[name];
      t.after(() => {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      });
      process.env[name] = value;
    }
    execFileSync('git', ['add', '--intent-to-add', '--', 'server', 'shared', 'scripts', 'data',
      'public/index.html', 'public/css', 'public/i18n', 'public/js', 'public/rb',
      'tools/assets', 'tools/local-extract'], { cwd: ROOT });
  }
  const assets = path.join(root, 'assets source'), cache = path.join(root, 'cache'), out = path.join(root, 'release');
  const status = inspect(assets);
  const model = 'public/assets/local/rb/converter639';
  for (const file of [...status.base, ...status.library, ...status.local, 'data/assets.json']) {
    if (!file.startsWith(model)) put(assets, file);
  }
  for (const file of TABLES) put(assets, '.cache/gamedata/' + file);
  for (const file of ['parts.json', 'atlas.png', 'common.png', 'emission.png', 'plant.png']) put(cache, '.cache/chernobog/' + file);
  for (const file of ['faust', 'frost', 'patriot', 'doctor']) put(cache, '.cache/commander-avatars/' + file + '.png');
  for (const ext of ['.png', '.skel', '.atlas']) put(assets, '.cache/doctor/enemy_5076_izdoc' + ext);
  put(assets, '.cache/doctor/star.png');
  for (const ext of ['.json', '_MainTex.png']) put(cache, '.cache/rb-facilities/converter639' + ext, 'model');
  const omit = ['local/fonts/face.woff2', 'local/fonts/test.json', 'dynamic/a.png', 'terminal-themes/x.png',
    'seat-portrait/unused.png', '.env'].map(file => 'public/assets/' + file);
  for (const file of omit) put(assets, file);
  put(cache, '.cache/commander-raw/faust.png');
  const common = ['--allow-dirty', '--out', out, '--assets-root', assets, '--cache-root', cache];
  const release = ['tools/package.mjs', ...common];
  assert.match(cli([...release, '--dry-run']), /full .*Stronghold-Protocol-Tug-of-War-v[\d.]+\.zip/);
  assert.match(cli([...release, '--dry-run', '--lite']), /lite .*Stronghold-Protocol-Tug-of-War-v[\d.]+-lite\.zip/);
  assert.ok(!fs.existsSync(out));
  const lite = plan(options([...common, '--lite']));
  assert.ok(lite.files.has('.cache/rb-catalog.js'));
  assert.ok(![...lite.files.keys()].some(file => /^(public\/(assets|fonts)\/|\.cache\/(?!rb-catalog\.js$))/.test(file)));
  const full = plan(options(common));
  for (const file of [...omit, 'tools/package.mjs', 'test/release.test.js', 'public/dev/rb-perf.html', '.cache/commander-raw/faust.png']) {
    assert.ok(!full.files.has(file), file);
  }
  for (const file of ['tools/rb-native.mjs', 'tools/rb-samples.mjs', 'tools/rb-wave-tuning.mjs',
    'tools/rb-hundred-tuning.mjs', 'tools/rb-fifty-tuning.mjs', 'tools/local-extract/doctor.py', 'data/assets.json',
    'tools/assets/plan.mjs', '.cache/rb-catalog.js', '.cache/chernobog/parts.json']) assert.ok(full.files.has(file), file);
  assert.ok(!full.pkg.scripts.test && !full.pkg.scripts.package && full.pkg.scripts.postinstall);
  // Stub only the registry install. Run the real vendor generator, system archiver and deployment check.
  const npm = put(root, 'npm-cli.js', `
    const fs = require('node:fs'), path = require('node:path');
    if (process.argv.slice(2).join(' ') !== 'ci --omit=dev --no-audit --no-fund') throw Error('npm arguments');
    if (path.basename(process.cwd()) !== '${FOLDER}') throw Error('wrong stage');
    function file(name) {
      fs.mkdirSync(path.dirname(name), {recursive:true});
      fs.writeFileSync(name, '{}');
    }
    for (const name of Object.keys(require(path.resolve('package.json')).dependencies)) file('node_modules/' + name + '/package.json');
    import(require('node:url').pathToFileURL(path.resolve('tools/vendor.mjs'))).then(({vendor, VENDOR_FILES}) => {
      for (const [src] of VENDOR_FILES) file(src);
      vendor();
    });
  `);
  cli([...release, '--no-smoke'], { ...process.env, npm_execpath: npm });
  assert.deepEqual(fs.readdirSync(out), [path.basename(full.zip)]);
  const dest = temporary(t);
  const stage = extractRelease(full.zip, dest);
  const read = name => fs.readFileSync(path.join(stage, name), 'utf8');
  assert.equal(read(model + '.json'), 'model');
  assert.equal(read(model + '_MainTex.png'), 'model');
  assert.ok(!fs.existsSync(path.join(stage, '.cache/rb-facilities')));
  const manifest = JSON.parse(read('MANIFEST.json'));
  assert.equal(manifest.lite, false);
  assert.equal(manifest.files['server/index.js'].sha256, createHash('sha256').update(read('server/index.js')).digest('hex'));
  assert.equal(manifest.files['public/vendor/pixi.min.js'].size, 2);
  assert.ok(!manifest.files[model + '.json']);
  assert.match(cli(['tools/setup.mjs', '--check'], cleanEnv(), stage), /基础素材.*就绪/);
});
