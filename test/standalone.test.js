import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { startServer } from '../server/index.js';
import { createStaticHandler } from '../server/http/static.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';

test('玩家大厅、房间、图鉴、设置与对局均不提供管理或编选入口', () => {
  for (const path of ['index.html', 'rb/index.html', 'rb/Alliance.js', 'rb/WaitingRoom.js', 'rb/Commander.js',
    'rb/RbSettings.js', 'rb/Illustration.js', 'rb/RbApp.js', 'rb/BattlePanels.js']) {
    const ui = readFileSync('public/' + path, 'utf8');
    assert.doesNotMatch(ui, /\/rb-admin|\/rb\/(?:admin|enemies)\.html|敌人(?:选编|编选)|管理后台|服务端管理/, path);
  }
  assert.match(readFileSync('public/rb/admin.js', 'utf8'), /敌人编选/);
});

test('RB facility overrides serve only named cache files and fall back per file', async t => {
  const repo = mkdtempSync(join(tmpdir(), 'rb-facilities-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const cache = join(repo, '.cache/rb-facilities');
  const assets = join(repo, 'public/assets/local/rb');
  for (const dir of [cache, assets]) mkdirSync(dir, { recursive: true });
  const serve = createStaticHandler({}, repo);
  async function get(name, status = 200) {
    const res = new PassThrough();
    res.writeHead = code => { res.statusCode = code; };
    await serve({ method: 'GET', headers: {} }, res, { rawPath: '/assets/local/rb/' + name, query: '' });
    assert.equal(res.statusCode, status, name);
    return text(res);
  }
  for (const id of ['engineeringBay', 'pylon', 'ghostAcademy609', 'converter639']) {
    const file = id + '.json';
    writeFileSync(join(assets, file), 'default');
    assert.equal(await get(file), 'default');
    writeFileSync(join(cache, file), 'cached');
    assert.equal(await get(file), 'cached');
  }
  writeFileSync(join(assets, 'converter639_MainTex.png'), 'base texture');
  mkdirSync(join(cache, 'converter639_MainTex.png'));
  assert.equal(await get('converter639_MainTex.png'), 'base texture');
  for (const name of ['pylon_EmissionMap.png', 'engineeringBay_MainTex.png']) {
    writeFileSync(join(cache, name), 'texture');
    assert.equal(await get(name), 'texture');
  }
  for (const name of ['converter639.png', 'converter639.json.bak', 'converter639_extra.json', 'private.json']) {
    writeFileSync(join(cache, name), 'private');
    await get(name, 404);
  }
});

test('Standalone lobby, battle, admin, linked resources and live room', { timeout: 30000 }, async t => {
  const app = await startServer({ port: 0 });
  const root = 'http://127.0.0.1:' + app.port;
  t.diagnostic(root);
  try {
    for (const path of ['/', '/rb/', '/rb/admin.html', '/rb/admin.html?catalog', '/rb/Alliance.js',
      '/rb/styles/rb_theme.css', '/rb/lobby.css', '/rb/room.css', '/rb/records.js', '/rb/WaitingRoom.js',
      '/rb/Illustration.js', '/rb/Commander.js', '/rb/style.css', '/css/screens/room.css', '/js/screens/room.js', '/sim_rb/RbWorld.js',
      '/sim/detmath.js', '/shared/rb_protocol.js', '/vendor/preact.module.js', '/vendor/three.module.js',
      '/vendor/pixi-spine.js', '/fonts/fonts.css', '/assets/local/rb/catalog.js',
      '/assets/local/scene/tug_sandbox/pack.json', '/assets/local/fx/index.json', '/data/local-assets.json', '/data/local-fx.json',
      '/data/rb_units_all.json', '/data/rb_units_report.json', '/api/rb-admin/overview', '/api/rb-admin/map']) {
      const res = await fetch(root + path, { redirect: 'manual' });
      assert.equal(res.status, 200, path);
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.ok(bytes.length > 0, path);
      if (path.endsWith('?catalog')) assert.match(bytes.toString(), /id="save"/);
      if (path.endsWith('.js')) assert.match(res.headers.get('content-type'), /javascript/, path);
      if (path === '/' || path === '/rb/') assert.match(bytes.toString(), /卫戍协议：拉锯战/);
      if (path === '/assets/local/rb/catalog.js') assert.deepEqual(bytes, readFileSync('.cache/rb-catalog.js'));
    }
    const city = root + '/assets/local/scene/chernobog/';
    const local = '.cache/chernobog/';
    const mesh = await fetch(city + 'parts.json');
    assert.equal(mesh.status, 200);
    const parts = await mesh.json();
    if (existsSync(local + 'parts.json')) {
      assert.deepEqual([695,494,158,19].map(id => parts[id].id),
        ['07-16-0695','07-14-0494','14-16-0158','14-16-0019']);
    } else assert.deepEqual(parts, {});
    for (const file of ['atlas.png','common.png','emission.png','plant.png']) {
      const res = await fetch(city + file);
      if (existsSync(local + file)) assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(local + file));
      else assert.equal(res.status, 404);
    }
    for (const file of ['selected.json','swatch.js','preview/atlas.png'])
      assert.equal((await fetch(city + file)).status, 404);
    mkdirSync('.cache/spine/move', { recursive: true });
    const dir = mkdtempSync('.cache/spine/move/char_probe_');
    try {
      const url = root + '/assets/local/spine/move/' + dir.split(/[\\/]/).at(-1) + '/';
      for (const ext of ['skel', 'atlas', 'png']) {
        writeFileSync(dir + '/probe.' + ext, 'local-' + ext);
        assert.equal(await (await fetch(url + 'probe.' + ext)).text(), 'local-' + ext);
      }
      writeFileSync(dir + '/private.txt', 'private');
      assert.equal((await fetch(url + 'private.txt')).status, 404);
    } finally {
      rmSync(dir, { recursive: true });
    }
    const model = JSON.parse(readFileSync('data/rb_units_all.json')).find(u => u.eligible && u.skel);
    const skeleton = await fetch(root + model.skel);
    assert.equal(skeleton.status, 200);
    assert.deepEqual(Buffer.from(await skeleton.arrayBuffer()), readFileSync('public' + model.skel));
    const packs = (await (await fetch(root + '/packs/index.json')).json()).packs;
    assert.deepEqual(packs.map(p => p.lang).sort(), ['en', 'ja', 'ko', 'zh-TW']);
    for (const pack of packs) assert.ok((await (await fetch(root + pack.files.ui)).json())['卫戍协议：拉锯战']);
    for (const path of ['/rb/enemies.html', '/js/screens/lobby.js', '/sim/ai.js', '/server/index.js', '/data/waves.json', '/.cache/', '/.cache/balance/matches.sqlite', '/.cache/balance/reports/balance.json', '/studio/']) {
      assert.equal((await fetch(root + path)).status, 404, path);
    }
    const rankings = await fetch(root + '/api/rb-admin/rankings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai: 'all', replay: false, version: '' }),
    });
    assert.equal(rankings.status, 200);
    const summary = await rankings.json();
    assert.equal(summary.build, summary.current.build);
    assert.ok(Array.isArray(summary.units) && !('samples' in summary));
    const ws = new WebSocket(root.replace('http:', 'ws:') + '/ws?mode=rb');
    await once(ws, 'open');
    const state = once(ws, 'message');
    ws.send(JSON.stringify({ type: M.C2S_JOIN_ROOM, room: 'TUG123', name: '博士', intent: 'create' }));
    const msg = JSON.parse((await state)[0]);
    assert.equal(msg.type, M.S2C_ROOM_STATE);
    assert.equal(msg.rbProtocol, RB_PROTOCOL_VERSION);
    assert.equal(msg.players.length, 6);
    const closed = once(ws, 'close');
    ws.close(1000);
    assert.equal((await closed)[0], 1000);
  } finally {
    await app.close();
    assert.equal(app.server.listening, false);
  }
});
