import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { APP_VERSION } from '../shared/constants.js';
import { RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';
import { botOperators, unitFace } from '../shared/rb_profile.js';
import { lobbyArt } from '../public/rb/profile.js';
import { buildPlan } from '../tools/assets/plan.mjs';
import { indexAudio } from '../tools/assets/audio.mjs';
import { ensureTables, TABLES } from '../tools/assets/rb-gamedata.mjs';
import { versionAssetJobs } from '../tools/assets/versions.mjs';
import { ROOT, linked } from '../tools/deploy-paths.mjs';
import { deploymentDirs, facilities, inspect } from '../tools/deploy-status.mjs';
import { findClient } from '../tools/local-extract/setup.mjs';
import { compatible, launch, parseArgs } from '../scripts/launch.mjs';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'rb-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function cli(cwd, script, args = [], code = 0, flags = [], env = process.env) {
  const result = spawnSync(process.execPath, [...flags, script, ...args], { cwd, env, encoding: 'utf8', timeout: 30000 });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, code, result.error?.message || output);
  return output;
}

test('发布版本、锁文件和客户端常量同步', () => {
  const pkg = json('package.json'), lock = json('package-lock.json');
  for (const version of [pkg.version, lock.version, lock.packages[''].version, APP_VERSION]) assert.equal(version, '0.1.0');
  assert.equal(pkg.scripts.postinstall, pkg.scripts.vendor);
  assert.equal(pkg.scripts.assets, 'node tools/vendor.mjs && node tools/fetch-assets.mjs');
});

test('大厅状态栏显示共享版本号和当前模式', () => {
  const lobby = readFileSync('public/rb/Alliance.js', 'utf8');
  assert.match(lobby, /import \{ APP_VERSION \} from '\/shared\/constants\.js'/);
  assert.ok(lobby.includes('<div class="rb-status">STRONGHOLD PROTOCOL · V${APP_VERSION} // ${modeSummary}</div>'));
});

test('当前工作区只读诊断和部署检查', () => {
  const doctor = cli(ROOT, 'tools/doctor.mjs');
  assert.match(doctor, /3225[\s\S]+3226[\s\S]+局域网/);
  const missing = inspect().base;
  // The read-only legacy installation has seat art for both Amiyas, but lacks their flat pictures.
  for (const file of missing) {
    assert.ok(linked(ROOT, 'public/assets'));
    assert.match(file, /^public\/assets\/char\/(avatar|portrait)\/char_(002_amiya|1001_amiya2)(_1)?\.png$/);
  }
  for (const text of [doctor, cli(ROOT, 'tools/setup.mjs', ['--check'], missing.length ? 1 : 0)]) {
    for (const file of missing) assert.ok(text.includes(file));
    assert.match(text, /4\/4 就绪/);
    assert.match(text, /RB 单位库与图鉴 就绪/);
    for (const path of deploymentDirs.filter(dir => linked(ROOT, dir))) {
      assert.ok(text.split('\n').some(line => line.includes('只读目录联接') && line.includes(path)));
    }
  }
});

function checkout(t) {
  const root = temporary(t);
  for (const file of ['package.json', 'shared', 'scripts', 'data/rb_operator_overrides.json', 'data/rb_enemy_selection.json',
    'tools/assets', 'tools/deploy-paths.mjs', 'tools/deploy-status.mjs', 'tools/bootstrap.mjs', 'tools/setup.mjs',
    'tools/vendor.mjs', 'tools/local-extract/setup.mjs', 'tools/local-extract/client-candidates.json',
    'tools/doctor.mjs', 'tools/fetch-assets.mjs']) {
    cpSync(file, join(root, file), { recursive: true });
  }
  return root;
}

test('设施检查支持普通克隆和逐项缓存补齐，空文件与目录不算就绪', t => {
  const root = checkout(t);
  const model = 'public/assets/local/rb/converter639.json';
  const cache = join(root, '.cache/rb-facilities/converter639.json');
  assert.equal(facilities.length, 4);
  assert.ok(facilities.includes(model));
  for (const file of facilities) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), '{}');
  }
  const missing = () => inspect(root).local.filter(file => facilities.includes(file));
  assert.deepEqual(missing(), []);
  rmSync(join(root, model));
  mkdirSync(cache, { recursive: true });
  assert.deepEqual(missing(), [model]);
  rmSync(cache, { recursive: true });
  writeFileSync(cache, '');
  assert.deepEqual(missing(), [model]);
  writeFileSync(cache, '{}');
  assert.deepEqual(missing(), []);
  for (const script of ['tools/setup.mjs', 'tools/doctor.mjs']) {
    // This checkout lacks dependencies and data, but all four facilities are ready.
    const output = cli(root, script, ['--check'], 1);
    assert.match(output, /本地客户端素材/);
    assert.doesNotMatch(output, /converter639/);
  }
  assert.equal(existsSync(join(root, model)), false);
});

test('零依赖引导与四个只读联接，包括不完整的 node_modules', t => {
  const root = checkout(t);
  assert.match(cli(root, 'scripts/launch.mjs', ['--help']), /--no-setup/);
  assert.match(cli(root, 'tools/setup.mjs', ['--check'], 1), /0\/4/);
  assert.equal(existsSync(join(root, '.cache')), false);
  // Simulate the lstat result in an isolated checkout. No junction privileges
  // are needed and even a broken guard cannot touch the real asset folders.
  writeFileSync(join(root, 'links.mjs'), `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { resolve } from 'node:path';
    import { fileURLToPath } from 'node:url';
    const stat = fs.lstatSync;
    fs.lstatSync = (path, ...args) => {
      const absolute = path instanceof URL ? fileURLToPath(path) : resolve(path);
      if (fs.existsSync(absolute + '.linked')) return { isSymbolicLink: () => true };
      return stat(path, ...args);
    };
    syncBuiltinESMExports();
  `);
  for (const dir of deploymentDirs) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir + '.linked'), '');
  }
  const flags = ['--import', './links.mjs'];
  assert.match(cli(root, 'tools/vendor.mjs', [], 0, flags), /跳过只读目录联接/);
  assert.match(cli(root, 'tools/fetch-assets.mjs', ['--offline'], 1, flags), /Refusing to write through a directory link.*assets/);
  assert.match(cli(root, 'tools/setup.mjs', ['--offline', '--local', '-y'], 1, flags), /node_modules 是只读目录联接/);
  rmSync(join(root, 'public/assets.linked'));
  assert.match(cli(root, 'tools/fetch-assets.mjs', ['--offline'], 1, flags), /Refusing to write through a directory link.*fonts/);
  for (const dir of deploymentDirs) assert.deepEqual(readdirSync(join(root, dir)), []);
  assert.equal(existsSync(join(root, '.cache')), false);
});

test('独立克隆按顺序回退安装、复制 vendor、尝试完整下载并构建，重复执行无需重装', t => {
  const root = checkout(t);
  // Replace only the external commands in this disposable clone. No registry
  // or game server is contacted. A failed optional download must not stop build.
  writeFileSync(join(root, 'npm-cli.js'), `
    import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    import { dirname } from 'node:path';
    import { VENDOR_FILES } from './tools/vendor.mjs';
    const args = process.argv.slice(2);
    appendFileSync('calls', args.join(' ') + '\\n');
    function file(name) {
      mkdirSync(dirname(name), { recursive: true });
      writeFileSync(name, '{}');
    }
    if (args[0] === 'ci') process.exitCode = 1;
    if (args[0] === 'install') {
      for (const name of Object.keys(JSON.parse(readFileSync('package.json')).dependencies)) file('node_modules/' + name + '/package.json');
      for (const [src] of VENDOR_FILES) file(src);
    }
    if (args[1] === 'build:rb') {
      for (const name of ['data/rb_units_all.json', 'data/rb_units_report.json', '.cache/rb-catalog.js']) file(name);
    }
  `);
  writeFileSync(join(root, 'tools/fetch-assets.mjs'), `
    import { appendFileSync, existsSync } from 'node:fs';
    if (!existsSync('public/vendor/hooks.module.js')) throw Error('vendor 缺失');
    appendFileSync('calls', 'assets ' + process.argv.slice(2).join(' ') + '\\n');
    process.exitCode = 1;
  `);
  for (const name of TABLES) {
    const file = join(root, '.cache/gamedata', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '{}');
  }
  const env = { ...process.env, npm_execpath: join(root, 'npm-cli.js'), npm_config_offline: 'true' };
  const run = args => cli(root, 'tools/setup.mjs', ['--no-local', ...args], 0, [], env);
  assert.match(run(['--asset-source=mirror']), /下载未完成/);
  run(['--offline']);
  assert.deepEqual(readFileSync(join(root, 'calls'), 'utf8').trim().split('\n'), [
    'ci --no-audit --no-fund', 'install --no-audit --no-fund', 'assets --asset-source=mirror', 'run build:rb',
  ]);
});

test('基础下载与本地补缺均包含 29 名干员，头像路径兼容 unitFace', t => {
  const { mobileOperators } = json('data/rb_operator_overrides.json');
  assert.equal(new Set(mobileOperators.map(op => op.charId)).size, 29);
  const plan = buildPlan({ assets07: json('docs/research/07-assets.json'), ops03: json('docs/research/03-operators.json'),
    audio: indexAudio({}), modelsData: {} });
  const root = temporary(t);
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data/assets.json'), '{"chars":{}}');
  const local = versionAssetJobs(root);
  const characters = json('.cache/gamedata/excel/character_table.json');
  const skills = json('.cache/gamedata/excel/skill_table.json');
  const required = inspect(root, []).base;
  for (const id of Object.keys(botOperators)) {
    const char = plan.template.chars[id];
    assert.equal(char.avatar.alts[0].rel, 'char/avatar/' + id + '.png');
    assert.equal(char.portrait.alts[0].rel, 'char/portrait/' + id + '_1.png');
    assert.ok(local.operators.includes(id));
    for (const leaf of [char.avatar, char.portrait]) assert.ok(inspect(root, []).base.includes('public/assets/' + leaf.alts[0].rel));
  }
  for (const op of mobileOperators) {
    const { skillId } = characters[op.charId].skills[op.slot - 1];
    const icon = skills[skillId].iconId || skillId;
    const rel = 'skill/' + skillId + '.png';
    assert.equal(plan.template.skillsById[skillId], icon, op.name);
    assert.ok(plan.template.skills[icon].alts.some(a => a.rel === rel && a.urls.length), rel);
    assert.ok(local.sprites.some(s => s.path === rel), rel);
    assert.ok(required.includes('public/assets/' + rel), rel);
    const char = plan.template.chars[op.charId];
    assert.equal('/assets/' + char.avatar.alts[0].rel, unitFace(op));
    assert.ok(char.portrait.alts[0].urls.length);
    assert.ok(plan.models.has('op:' + op.charId + ':front'));
    assert.ok(local.operators.includes(op.charId));
  }
});

test('从零部署无需 seat-portrait，索引仅收录已安装的默认、精二和皮肤立绘', t => {
  const root = checkout(t);
  cpSync('tools/rb-cosmetics.mjs', join(root, 'tools/rb-cosmetics.mjs'));
  const id = 'char_003_kalts', skin = id + '_sale_14';
  const picture = key => '/assets/char/portrait/' + key + '.png';
  const chars = { [id]: { portrait: picture(id + '_1'), portraitE2: picture(id + '_2'),
    skins: { [skin]: { name: 'skin', portrait: picture(skin) }, missing: { portrait: picture(id + '_missing') } } } };
  writeFileSync(join(root, 'data/assets.json'), JSON.stringify({ chars }));
  for (const file of ['avatar/' + id, 'skin_avatar/' + skin, ...[id + '_1', id + '_2', skin].map(key => 'portrait/' + key)]) {
    const dest = join(root, 'public/assets/char', file + '.png');
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, 'picture');
  }
  cli(root, 'tools/rb-cosmetics.mjs');
  const catalog = json(join(root, 'public/assets/rb-cosmetics.json'));
  assert.deepEqual(catalog.avatars.map(a => a.id), [id, 'skin:' + skin]);
  assert.deepEqual(catalog.illustrations.map(a => a.id), [id + '_1', id + '_2', skin]);
  for (const item of catalog.illustrations) assert.ok(existsSync(join(root, 'public', item.portrait)));
  const select = (enabled, illustration) => lobbyArt({ getItem: () => enabled }, catalog, { illustration });
  assert.equal(select(null, skin), undefined);
  assert.equal(select('1', 'unknown'), undefined);
  assert.equal(select('1', skin).skin, 'skin');
});

test('四表只读核查、代理和 jsDelivr 回退、修复损坏 JSON 与断点复用', async t => {
  const root = temporary(t);
  const requests = [];
  const opts = { root, source: 'mirror', proxyPrefix: 'https://mirror.invalid/', log() {},
    fetchImpl: async url => {
      requests.push(url);
      return url.startsWith('https://cdn.jsdelivr.net/') ? Response.json({ ok: true }) : new Response(null, { status: 404 });
    } };
  assert.deepEqual(await ensureTables({ ...opts, check: true }), TABLES);
  assert.deepEqual(readdirSync(root), []);
  assert.equal(requests.length, 0);
  const paths = TABLES.map(name => join(root, '.cache/gamedata', name));
  mkdirSync(dirname(paths[0]), { recursive: true });
  writeFileSync(paths[0], '{"keep":true}');
  writeFileSync(paths[1], '{');
  assert.deepEqual(await ensureTables(opts), []);
  assert.equal(requests.length, 9);
  assert.match(requests[0], /^https:\/\/mirror\.invalid\/https:\/\/raw\.githubusercontent\.com/);
  assert.match(requests[1], /Kengxxiao\/ArknightsGameData\/master\/zh_CN\/gamedata\/excel\/skill_table.json$/);
  assert.deepEqual(json(paths[0]), { keep: true });
  assert.deepEqual(json(paths[1]), { ok: true });
  assert.deepEqual(await ensureTables(opts), []);
  assert.equal(requests.length, 9);
});

test('启动参数、客户端目录与只读选项', t => {
  const game = temporary(t);
  const ab = join(game, 'Arknights_Data/StreamingAssets/AB/Windows');
  for (const name of ['chararts', 'refs', 'spritepack']) mkdirSync(join(ab, name), { recursive: true });
  assert.equal(findClient(game), ab);
  assert.equal(findClient(ab), ab);
  const opts = parseArgs(['--port', '4001', '--host=0.0.0.0', '--no-open', '--no-setup', '--asset-source=mirror',
    '--game', game, '--no-local', '--offline', '--quiet', '--check', '--no-assets', '-y']);
  assert.deepEqual([opts.port, opts.host, opts.open, opts.setup], [4001, '0.0.0.0', false, false]);
  assert.equal(opts.options.source, 'mirror');
  assert.equal(opts.options.game, game);
  for (const name of ['no-local', 'offline', 'quiet', 'check', 'no-assets', 'yes']) assert.equal(opts.options[name], true);
  assert.equal(parseArgs([], {}).port, 3225);
  for (const args of [['--port'], ['--port=0'], ['--port=65536'], ['--host'], ['--asset-source=bad']]) {
    assert.throws(() => parseArgs(args));
  }
});

test('只复用项目名、协议和管理端均匹配的服务，冲突回退 3226', async () => {
  const project = json('package.json').name;
  const check = (name, version, status = 200) => compatible('http://localhost/', async url =>
    url.endsWith('healthz') ? Response.json({ project: name, rbProtocol: version }) : new Response(null, { status }));
  assert.equal(await check(project, RB_PROTOCOL_VERSION), true);
  assert.equal(await check('other', RB_PROTOCOL_VERSION), false);
  assert.equal(await check(project, RB_PROTOCOL_VERSION - 1), false);
  assert.equal(await check(project, RB_PROTOCOL_VERSION, 404), false);
  const occupied = async () => { throw Object.assign(Error('busy'), { code: 'EADDRINUSE' }); };
  const result = await launch(parseArgs([], {}), occupied, url => url.includes(':3226/'));
  assert.deepEqual(result, { url: 'http://127.0.0.1:3226/', port: 3226, reused: true });
  await assert.rejects(launch(parseArgs(['--port=4012']), occupied, () => false), /端口/);
});
