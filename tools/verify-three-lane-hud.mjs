// Local UI fixture. The real host processes synthetic ballots while the browser
// simulates an empty field, so local ownership cannot accidentally pass the test.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server/index.js';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { THREE_LANE } from '../shared/rb_threeLane.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
const dir = '.cache/three-lane-compact';
mkdirSync(dir, { recursive: true });
process.env.RB_BALANCE = '0';
const { c, units, report } = library.get();
const room = new WaveSyncHost({ ...c, structureSkins: report.structureSkins }, units, 88);
room.variant = THREE_LANE;
room.teamLimit = 2;
for (const slot of [0, 1, 3, 4]) room.seats[slot] = { name: 'P' + slot, ready: true, ws: { readyState: 1, send() {} } };
room.owner = room.seats[0];
room.start(0);
room.act(room.players[0], { type: M.C2S_LANE_ORDER, lane: 'south', action: 'select' });
function interval(code) {
  for (let i = 0; i < 10; i++) room.step();
  for (const slot of [0, 1, 3]) room.report(slot, { type: M.C2S_BATTLE_MILESTONE, event: 'LANE_INTERVAL',
    matchId: room.matchId, tick: room.tick, frames: code.repeat(10), winner: '' });
}
while (room.tick < 880) interval('000');
interval('220');
room.lastOrders = [{ side: 'RED', lane: 'north' }, { side: 'RED', lane: 'south' }];
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] });
const server = await startServer({ port: 0 });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [], commands = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
  await page.routeWebSocket('**/ws?mode=rb', (ws) => {
    room.seats[0].ws.send = (msg) => ws.send(msg);
    ws.onMessage((data) => {
      const m = JSON.parse(data);
      if (m.type === M.C2S_JOIN_ROOM) room.sync(0);
      if ([M.C2S_BUILD_TECH, M.C2S_DEMOLISH_TECH, M.C2S_START_UPGRADE, M.C2S_BUILD_PYLON, M.C2S_BUILD_BENCH].includes(m.type)) {
        commands.push(m);
        room.act(room.players[0], m);
        const { pendingMergeByTier, recruitPairMisses, ...self } = room.players[0];
        ws.send(JSON.stringify({ type: M.S2C_SYNC_STATE, self, tick: room.tick }));
      }
    });
  });
  await page.goto('http://127.0.0.1:' + server.port + '/rb/?lang=zh#R3HUD');
  await page.locator('.laneIntel').waitFor();
  await page.locator('#reconnect').waitFor({ state: 'hidden' });
  async function capture(name) {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const panel = page.locator('.laneIntel');
    await page.screenshot({ animations: 'disabled', path: dir + '/' + page.viewportSize().width + '-field-' + name + '.png' });
    await panel.screenshot({ path: dir + '/' + page.viewportSize().width + '-' + name + '.png' });
    assert.ok(await panel.evaluate((el) => {
      const wave = document.querySelector('.wave small').getBoundingClientRect();
      const line = el.querySelector('.laneLine').getBoundingClientRect();
      return wave.bottom <= el.getBoundingClientRect().top &&
        [...document.querySelectorAll('.rb-player')].every((card) => {
          const r = card.getBoundingClientRect();
          return r.right <= line.left || r.left >= line.right || r.top >= line.bottom;
        }) &&
        [...document.querySelectorAll('.laneControls button, .laneLine > span')].every((node) => {
          const r = node.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
            node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
    }), name);
  }
  async function check(name, rate, total = 4.5) {
    await page.waitForFunction(([rate, total, funds]) =>
      (document.querySelector('.laneMineAlert')?.textContent ?? '') === (rate ? '敌双矿 · 每人 +' + rate + '/秒' : '') &&
      document.querySelector('.money small')?.textContent === '+' + total + '/1s' &&
      document.querySelector('.money span')?.textContent === String(funds), [rate, total, room.players[0].funds]);
    for (const [width, height] of [[1366, 768], [640, 360]]) {
      await page.setViewportSize({ width, height });
      await capture(name);
      if (name === 'locked' && width === 640) {
        const north = page.locator('[data-objective=north] button').first();
        assert.ok((await north.boundingBox()).y > await page.locator('.laneMineAlert')
          .evaluate(el => el.getBoundingClientRect().bottom));
      }
      assert.equal((await page.locator('[data-route=north] button').first().innerText()).includes('◆'), room.ledger.through >= 900);
    }
    console.log(name, room.tick, await page.locator('.money').getAttribute('title'), room.players[0].funds);
  }
  await check('normal', 1);
  interval('220');
  await check('rich', 1.5);
  room.ledger.status(room, 901);
  await page.locator('.laneCheck').waitFor();
  assert.equal(await page.locator('.laneMineAlert').count(), 0);
  room.ledger.status(room, null);
  await page.locator('.laneCheck').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.laneMineAlert').count(), 0);
  interval('240');
  await check('paused', 0);
  interval('110');
  await check('ours', 0, 6);
  while (room.tick < 1090) interval('220');
  await check('locked', 1.5);
  for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
    assert.equal(await page.evaluate(async (lang) => (await import('/js/ui/lang.js')).switchLang(lang), lang), lang);
    await capture(lang);
    const alert = await page.locator('.laneMineAlert').innerText();
    assert.ok(alert.includes('1.5') && !alert.includes('敌双矿'));
    console.log(lang, alert);
  }
  await page.evaluate(async () => {
    await (await import('/js/ui/lang.js')).switchLang('zh');
    // Read the actual projection so the test clicks the same plot at any scale.
    const { RbScene3D } = await import('/rb/RbScene3D.js');
    const home = RbScene3D.prototype.home;
    RbScene3D.prototype.home = function () {
      window.testPick = this.pick.bind(this);
      window.testMap = this;
      return home.call(this);
    };
  });
  page.setDefaultTimeout(7000);
  const dock = page.locator('.laneCards');
  const build = dock.locator('[data-command=S]');
  const bay = page.locator('[data-build=engineeringBay]');
  const remove = page.locator('[data-demolish=engineeringBay]');
  const upgrade = page.locator('[data-research=F]');
  const cancel = page.locator('.strikeCancel');
  const shot = async (name) => {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.move(6, 6);
    await page.screenshot({ animations: 'disabled', path: dir + '/' + page.viewportSize().width + '-' + name + '.png' });
  };
  const plot = (row) => page.evaluate((row) => {
    const points = [];
    for (let x = 4; x < innerWidth; x += 6) {
      for (let y = 4; y < innerHeight; y += 6) {
        const cell = window.testPick(x, y);
        if (cell.workshop && cell.col === -2 && cell.row === row &&
            document.elementFromPoint(x, y)?.closest('#field')) points.push([x, y]);
      }
    }
    return points[Math.floor(points.length / 2)];
  }, row);
  assert.equal(await dock.locator('button').count(), 5);
  assert.equal(await dock.locator('[data-command=engineeringBay]').count(), 0);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('.laneHome').click();
  await page.evaluate(() => window.testMap.look(0, 0, Infinity));
  await page.waitForFunction(() => window.testMap.scene.getObjectByName('city-deck')?.geometry.attributes.position.count > 1000);
  await shot('overview');
  const hide = await page.addStyleTag({ content:
    'body * { visibility: hidden !important } #field, #field * { visibility: visible !important }' });
  await shot('map');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(() => window.testMap.look(0,0,Infinity));
  await shot('map');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => window.testMap.look(-24, -10, 15));
  await shot('bridge');
  await page.evaluate(() => window.testMap.look(0, -7, 21));
  await shot('junction');
  assert.ok(await page.evaluate(() => {
    const scene = window.testMap;
    const grounded = (z) => {
      scene.batch('shadow', 0, z, 1, 1, .6, 0xffffff, .026, false);
      const mesh = scene.batches.shadowfalse, i = 16 * (mesh.count - 1);
      const m = mesh.instanceMatrix.array;
      mesh.count--;
      return Math.abs(m[i+13]-.026)<.00001 && m[i+9] === 0;
    };
    return scene.scene.getObjectByName('city-deck').parent.userData.localCity &&
      [7,-7,0,13,-13].every(grounded);
  }), 'The surveyed kit is installed and all five areas share a flat contact plane');
  // Keep the installed artwork physically outside the playable deck.
  // A single wreck clipping through the bend is obvious at deployment zoom.
  const auditCity = async (tab, mapKey) => tab.evaluate(async (mapKey) => {
    const { surface } = await import('/shared/rb_threeLane.js');
    const map = window[mapKey], terrain = map.scene.getObjectByName('city-deck').parent;
    const plates = terrain.getObjectByName('workshop-plates').geometry;
    const expected = map.plots.filter((p) => p.slot === map.slot);
    if (plates.attributes.position.count !== expected.length*16) throw Error('Incorrect number of workshop signs');
    const { plotX } = await import('/rb/plotLayout.js');
    for (const [i,p] of expected.entries()) {
      const centers = [p.cx,plotX(p,-2,2),plotX(p,6,2),p.postCount === 3 ? plotX(p,7) : plotX(p,6,2)];
      for (const [j,cx] of centers.entries()) {
        const k = i*16+j*4, attr = plates.attributes.position;
        const z = (attr.getZ(k)+attr.getZ(k+2))/2;
        const row = j !== 3 ? -1 : p.postCount === 3 ? 3 : 1;
        if (Math.abs((attr.getX(k)+attr.getX(k+2))/2-cx) > .001 ||
            Math.floor(z-p.originY) !== row) throw Error('Plate does not match socket');
      }
    }
    if (terrain.children.length > 7) throw Error('Static city exceeds seven batches');
    const intrusions = [], bounds = {};
    for (const mesh of terrain.children) {
      if (mesh.name === 'overhead-cast') continue;
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), h = pos.getY(i), z = pos.getZ(i);
        if (!Number.isFinite(x+h+z)) throw Error('Invalid vertex on ' + mesh.name);
        if (h < .035 || !surface(x,z,.02)) continue;
        const key = [mesh.name,Math.round(x),Math.round(z)].join('/');
        if (!bounds[key]) intrusions.push([key, x.toFixed(2),h.toFixed(2),z.toFixed(2)]);
        bounds[key] = true;
      }
    }
    return intrusions.slice(0,12);
  }, mapKey);
  assert.deepEqual(await auditCity(page,'testMap'), [], 'Raised prop inside a 2v2 lane');
  for (const [name,x,z,span] of [['city-hub',0,0,15], ['north-mine',0,-13,12],
    ['north-entry',-27,-5,10], ['south-board',-12.5,7.3,13], ['city-yard',-20,5.4,13], ['repair',-21,-6,10], ['depot',-15,0,21]]) {
    await page.evaluate(([x,z,span]) => window.testMap.look(x,z,span),[x,z,span]);
    await shot(name);
  }
  await page.evaluate(() => window.testMap.look(0, 0, Infinity));
  await hide.evaluate((el) => el.remove());
  await page.waitForFunction(() => Number.isFinite(window.testMap.span));
  const pose = () => page.evaluate(() => {
    const { x, z, span } = window.testMap;
    return [x, z, span];
  });
  const beforeRecruit = await pose();
  await page.keyboard.press('q');
  await shot('recruit');
  assert.deepEqual(await pose(), beforeRecruit);
  await page.keyboard.press('Escape');
  assert.equal(await dock.locator('[data-command=Z]').isEnabled(), true);
  assert.equal(await page.locator('[data-auto=B]').getAttribute('aria-pressed'), 'false');
  await page.locator('.laneHome').click();
  await build.click();
  await bay.click();
  await cancel.waitFor();
  await shot('placement');
  const pos = await plot(1);
  assert.ok(pos, 'Visible building cell');
  const beforeBuild = room.players[0].funds;
  await page.mouse.click(...pos);
  await cancel.waitFor({ state: 'hidden' });
  await page.waitForFunction((funds) => Number(document.querySelector('.money span')?.textContent) === funds,
    beforeBuild - room.c.tech.engineeringBay.buildCost);
  await page.mouse.click(...pos);
  await upgrade.waitFor();
  assert.equal(await page.locator('[data-research=B]').count(), 0);
  await upgrade.click();
  await build.locator('.researching').waitFor();
  for (let i = 0; i < 10; i++) interval('220');
  await page.waitForFunction(() => parseFloat(document.querySelector('.laneCards .researching i')?.style.width) > 0);
  await page.keyboard.press('a');
  await upgrade.waitFor({ state: 'hidden' });
  for (const [width, height] of [[1366, 768], [640, 360]]) {
    await page.setViewportSize({ width, height });
    await build.click();
    await bay.locator('.researching').waitFor();
    await shot('build');
    assert.ok(await page.locator('.laneBuild').evaluate((el) =>
      el.clientHeight >= el.scrollHeight - 1 && [...el.querySelectorAll('button')].every((b) => {
        const rect = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      })), 'All building actions accessible without scrolling');
    await remove.click();
    assert.equal(await remove.getAttribute('aria-pressed'), 'true');
    await bay.click();
    await upgrade.waitFor();
    assert.equal(commands.length, 2);
    await page.keyboard.press('a');
    await upgrade.waitFor({ state: 'hidden' });
    await page.keyboard.press('s');
    assert.notEqual(await remove.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('s');
    await page.keyboard.press('a');
    await upgrade.waitFor();
    await page.keyboard.press('a');
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await build.click();
  await remove.click();
  await remove.click();
  await page.waitForFunction(() => !document.querySelector('.laneBuild'));
  await page.keyboard.press('a');
  await cancel.waitFor();
  await page.keyboard.press('Escape');
  await cancel.waitFor({ state: 'hidden' });
  await build.click();
  await bay.hover();
  await page.mouse.down();
  await page.mouse.move(...pos, { steps: 5 });
  await cancel.waitFor();
  await page.mouse.up();
  await build.click();
  await remove.waitFor();
  assert.deepEqual(commands.map(m => m.type), [M.C2S_BUILD_TECH, M.C2S_START_UPGRADE,
    M.C2S_DEMOLISH_TECH, M.C2S_BUILD_TECH]);
  // Removing the separate A card must not interfere with G placement or N aiming.
  await remove.click();
  await remove.click();
  await page.keyboard.press('g');
  await cancel.waitFor();
  await page.mouse.click(...pos);
  await dock.locator('[data-command=N]').waitFor();
  await page.keyboard.press('n');
  await page.locator('[data-skill=nuke]').waitFor();
  assert.deepEqual(commands.slice(4).map(m => m.key), ['engineeringBay', 'ghostAcademy']);
  assert.equal(await dock.locator('button').count(), 5);
  console.log('Building menu, plot click, A/S/G/N, green timers, demolition and drag passed', commands);
  assert.deepEqual(errors, []);

  // Exercise the red perspective against the same host with actual pointer input.
  const red = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const redActions = [];
  let raidPacket;
  red.setDefaultTimeout(7000);
  red.on('pageerror', (e) => errors.push(e.message));
  await red.routeWebSocket('**/ws?mode=rb', (ws) => {
    room.seats[3].ws.send = (msg) => ws.send(msg);
    ws.onMessage((data) => {
      const m = JSON.parse(data);
      if (m.type === M.C2S_JOIN_ROOM) room.sync(3);
      if ([M.C2S_DRAW_UNIT, M.C2S_MOVE_PLOT_UNIT, M.C2S_ASSIGN_RANDOM_SPAWN, M.C2S_BUILD_TECH, M.C2S_LANE_ORDER].includes(m.type)) {
        const packet = room.act(room.players[3], m);
        if (m.action === 'raid') raidPacket = packet;
        if (m.action === 'recall') ws.send(JSON.stringify({ type: M.S2C_TEAMMATE_PLOT_SYNC, slot: 3,
          recalls: room.players[3].recalls, lockedRecalls: room.players[3].lockedRecalls }));
        redActions.push(m);
        ws.send(JSON.stringify({ type: M.S2C_SYNC_STATE, self: room.players[3], tick: room.tick }));
      }
    });
  });
  await red.goto('http://127.0.0.1:' + server.port + '/rb/?lang=zh#R3RED');
  await red.locator('.laneIntel').waitFor();
  await red.locator('#reconnect').waitFor({ state: 'hidden' });
  await red.evaluate(async () => {
    const { RbScene3D } = await import('/rb/RbScene3D.js');
    const home = RbScene3D.prototype.home;
    RbScene3D.prototype.home = function () {
      window.redMap = this;
      home.call(this);
    };
  });
  await red.locator('.laneHome').click();
  const frame = () => red.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await frame();
  const cell = (col, row) => red.evaluate(([col, row]) => {
    const scene = window.redMap, board = scene.plots[scene.slot];
    const r = scene.parent.getBoundingClientRect();
    const v = scene.camera.position.clone().set(board.originX + board.cols - 0.5 - col, 0,
      board.originY + row + 0.5).project(scene.camera);
    const x = r.left + r.width * (1 + v.x) / 2, y = r.top + r.height * (1 - v.y) / 2;
    const hit = scene.pick(x, y);
    if (hit.col !== col || hit.row !== row || !document.elementFromPoint(x, y)?.closest('#field'))
      throw Error('Red board hit test failed ' + JSON.stringify({ col, row, x, y, hit }));
    return [x, y];
  }, [col, row]);
  const card = (key) => red.locator('.laneCards [data-command=' + key + ']');
  const dragTo = async (from, to) => {
    await red.mouse.move(...from);
    await red.mouse.down();
    await red.mouse.move(...to, { steps: 6 });
    await red.mouse.up();
    await frame();
  };
  const q = await card('Q').boundingBox();
  const first = await cell(4, 0);
  const north = await cell(6, 0), south = await cell(6, 2), workshop = await cell(-2, 0);
  assert.ok(north[1] < south[1] && north[0] < first[0] && workshop[0] > first[0]);
  await dragTo([q.x + q.width / 2, q.y + q.height / 2], first);
  assert.deepEqual(await cell(4, 0), first);
  await card('Z').click();
  await red.mouse.click(...first);
  await frame();
  await dragTo(first, north);
  await dragTo(north, south);
  await red.keyboard.press('a');
  await red.locator('.strikeCancel').waitFor();
  assert.equal(await red.locator('.mapOrder').count(), 0);
  await red.mouse.click(...workshop);
  await frame();
  assert.deepEqual(redActions.map((a) => a.type), [M.C2S_DRAW_UNIT, M.C2S_ASSIGN_RANDOM_SPAWN,
    M.C2S_MOVE_PLOT_UNIT, M.C2S_MOVE_PLOT_UNIT, M.C2S_BUILD_TECH]);
  assert.deepEqual(redActions.filter((a) => a.type === M.C2S_MOVE_PLOT_UNIT).map((a) => [a.col, a.row]),
    [[6, 0], [6, 2]]);
  assert.deepEqual(await auditCity(red,'redMap'), []);
  await red.screenshot({ path: dir + '/1366-red.png' });
  await red.mouse.click(...workshop);
  await red.locator('[data-research=D]').waitFor();
  await red.keyboard.press('a');
  // Controlled, non-zero progress to verify both signed directions on the same gauge.
  for (const [value, side] of [[-628, 'BLUE'], [524, 'RED']]) {
    await red.evaluate((value) => {
      const map = window.redMap;
      map.look(0, 0, Infinity);
      map.fog.world.lanes.storm.points = value;
      map.fog.world.lanes.counts.mid = [1, 1];
    }, value);
    await red.locator('[data-route=mid] .laneZoom').click();
    await red.locator('.laneLine .stormGauge i.' + side).waitFor();
    const width = await red.locator('.laneLine .stormGauge i').evaluate((el) => parseFloat(el.style.width));
    assert.equal(width, Math.abs(value) / 20);
    await frame();
    const arc = await red.evaluate(() => {
      const mesh = window.redMap.scene.getObjectByName('capture-mid');
      return [mesh.visible,mesh.scale.x,mesh.material.color.getHex(),mesh.geometry.drawRange.count];
    });
    assert.deepEqual(arc, [true,side === 'BLUE' ? 1 : -1,side === 'BLUE' ? 0x49dfff : 0xff6253,
      Math.ceil(192*Math.abs(value)/1000)*6]);
    if (side === 'RED') await red.screenshot({ path: dir + '/1366-contested.png' });
  }
  // The local world is frozen. Project taps through the camera, route
  // actual input to room.act and apply its scheduled order explicitly.
  const pin = (lane, action = 'select') =>
    red.locator('[data-objective=' + lane + '] [data-order=' + action + ']');
  const camera = () => red.evaluate(() => window.redMap.camera.position.toArray());
  const initialCamera = await camera();
  await pin('north').click();
  await red.waitForSelector('[data-objective=north] [aria-pressed=true]');
  const disc = await red.evaluate(() => {
    const map = window.redMap, box = map.parent.getBoundingClientRect();
    const p = map.camera.position.clone().set(0,0,13).project(map.camera);
    return [box.left + (1+p.x)*box.width/2, box.top + (1-p.y)*box.height/2];
  });
  await red.mouse.click(...disc);
  await red.waitForSelector('[data-objective=south] [aria-pressed=true]');
  assert.deepEqual(await camera(), initialCamera);
  const center = await red.evaluate(async (card) => {
    const { settleLanes } = await import('/sim_rb/laneObjectives.js');
    const map = window.redMap, w = map.fog.world;
    w.spawn({ ownerId: card.ownerId, side: 'RED', buffs: { hpMult:1, atkMult:1, defMult:1, resFlatBonus:0 },
      spawns: [{ unitId:card.unitId, cardId:card.id, assignment:card.assignment || 0, slot:3,
        sourceKey:'3/' + card.id, task:'guard', lane:'south', stationed:true, x:0, y:13 }] });
    const holder = { id:1000, hp:1, x:0, y:0, side:'RED', visible:true, lane:'mid',
      task:'main', cardId:1, eligibleTicks:15 };
    w.all.push(holder);
    w.lanes.storm.points = 998;
    settleLanes(w);
    w.all = w.all.filter(u => u !== holder);
    map.fog.tick = -1;
    map.fog.update(w);
    const box = map.parent.getBoundingClientRect();
    const p = map.camera.position.clone().set(0,0,0).project(map.camera);
    return [box.left + (1+p.x)*box.width/2, box.top + (1-p.y)*box.height/2];
  }, room.players[3].plotUnits.find((card) => card.col === 6));
  await red.mouse.click(...center);
  await red.locator('.detail .ability').filter({ hasText: '无法接受治疗' }).waitFor();
  assert.equal(await pin('south').getAttribute('aria-pressed'), 'true');
  await red.mouse.move(1095, 537);
  await red.screenshot({ path: dir + '/1366-siege.png', animations:'disabled' });
  await pin('mid').click();
  await red.locator('.readout').waitFor({ state:'hidden' });
  await red.mouse.move(1095, 537);
  await pin('south','raid').waitFor();
  const title = red.locator('.stormTitle strong');
  assert.match(await title.textContent(), /红方 爱国者攻城中$/);
  await red.screenshot({ path: dir + '/1366-orders.png', animations:'disabled' });
  await pin('south','raid').click();
  await frame();
  assert.equal(raidPacket?.type, M.S2C_LANE_ORDER);
  await red.evaluate(async (order) => {
    const w = window.redMap.fog.world;
    const { executeOrder } = await import('/sim_rb/laneMarch.js');
    executeOrder(w,order);
    w.all = w.all.filter(u => !u.golem);
    window.redMap.fog.tick = -1;
    const { settleLanes } = await import('/sim_rb/laneObjectives.js');
    settleLanes(w);
  }, raidPacket);
  await pin('south','recall').waitFor();
  assert.match(await title.textContent(), /恢复中 80s$/);
  await red.evaluate(() => {
    const w = window.redMap.fog.world;
    w.lanes.storm.ready = w.tick;
    w.lanes.counts.mid = [1,0];
  });
  await pin('south','recall').click();
  await red.waitForSelector('[data-objective=south] [data-order=recall]:disabled');
  assert.match(await title.textContent(), /蓝方 占领中 50s$/);
  assert.deepEqual(redActions.slice(5).map(({action,lane}) => [action,lane]), [
    ['select','north'], ['select','south'], ['select','mid'], ['raid','south'], ['recall','south'],
  ]);
  assert.deepEqual(await camera(), initialCamera);
  assert.deepEqual(errors, []);
  console.log('Map taps, raid, recall and siege timers passed');
  console.log('Red Q/Z, mirrored north/south drag, facility, blue and red capture progress passed');
  const pick = new WaveSyncHost({ ...c, structureSkins: report.structureSkins }, units, 88);
  pick.variant = THREE_LANE;
  pick.teamLimit = 1;
  pick.owner = pick.seats[0] = { name: 'P0', token: 'fixture', ready: true, ws: { readyState: 1, send() {} } };
  pick.setBot(3, true);
  pick.start(performance.now(), true);
  const draft = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  draft.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
  await draft.routeWebSocket('**/ws?mode=rb', (ws) => {
    pick.seats[0].ws.send = (msg) => ws.send(msg);
    ws.onMessage((data) => {
      const m = JSON.parse(data);
      if (m.type === M.C2S_JOIN_ROOM) pick.sync(0);
      if (m.type === M.C2S_LANE_DRAFT) pick.selectDeck(0, m);
    });
  });
  await draft.goto('http://127.0.0.1:' + server.port + '/rb/?lang=zh#R3DECK');
  await draft.locator('.ldConfirm').waitFor();
  const card4 = draft.locator('[data-tier="4"] .ldReserves button').first();
  const name4 = await card4.getAttribute('aria-label');
  await card4.dragTo(draft.locator('[data-tier="4"] .ldCard').first());
  await draft.waitForFunction((name) => [...document.querySelectorAll('[data-tier="4"] .ldCard')]
    .some((el) => el.ariaLabel === name && !el.closest('.ldReserves')), name4);
  await draft.locator('.laneDraft footer button').first().click();
  assert.equal(await card4.getAttribute('aria-label'), name4);
  const reserve = draft.locator('[data-tier="5"] .ldReserves button').first();
  const name = await reserve.getAttribute('aria-label');
  await reserve.click();
  await draft.locator('[data-tier="5"] .partner').first().click();
  await draft.waitForFunction((name) => [...document.querySelectorAll('[data-tier="5"] .ldCard')]
    .some((el) => el.ariaLabel === name && !el.closest('.ldReserves')), name);
  await draft.mouse.move(1, 1);
  await draft.waitForFunction(() => [...document.images].every((el) => el.complete));
  assert.equal(await draft.locator('.ldCard img').count(), 34);
  assert.deepEqual(await draft.evaluate(() => [...document.images].filter((el) => !el.naturalWidth).map((el) => el.src)), []);
  await draft.screenshot({ path: dir + '/1366-draft.png' });
  await draft.setViewportSize({ width: 640, height: 360 });
  await draft.screenshot({ path: dir + '/640-draft.png' });
  const chosen = pick.draft.rows[4][3].id;
  await draft.locator('.ldConfirm').click();
  await draft.locator('.laneIntel').waitFor();
  assert.ok(pick.personalPools[0][5].some((d) => d.id === chosen));
  await draft.setViewportSize({ width: 1366, height: 768 });
  await draft.evaluate(async () => {
    const { RbScene3D } = await import('/rb/RbScene3D.js');
    const home = RbScene3D.prototype.home;
    RbScene3D.prototype.home = function () {
      window.soloMap = this;
      return home.call(this);
    };
  });
  await draft.locator('.laneHome').click();
  await draft.waitForFunction(() => window.soloMap?.scene.getObjectByName('city-deck'));
  assert.deepEqual(await auditCity(draft,'soloMap'), [], 'Raised prop inside a 1v1 lane');
  await draft.mouse.move(2, 2);
  await draft.screenshot({ path:dir + '/1366-solo.png' });
  assert.deepEqual(errors, []);
  console.log('Draft swap and direct entry passed');
  // Exercise the real version gate before a legacy room can show any prices.
  const legacy = await browser.newPage();
  const origin = 'http://127.0.0.1:' + server.port;
  await legacy.route(origin + '/', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await legacy.routeWebSocket('**/ws?mode=rb', (ws) => {
    ws.onMessage(() => ws.send(JSON.stringify({ type: M.S2C_ROOM_STATE, rbProtocol: 26 })));
  });
  await legacy.goto(origin + '/rb/?lang=zh#R3OLD');
  await legacy.waitForURL(origin + '/');
  assert.match(await legacy.evaluate(() => sessionStorage.rbJoinError), /版本不匹配/);
  console.log('Rejected protocol 26');
} finally {
  await browser.close();
  await server.close();
}
