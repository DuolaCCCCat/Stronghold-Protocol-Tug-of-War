// Standalone browser smoke and accelerated four-client rehearsal. Run with Playwright installed.
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
let host;
const reports = new Map(),
  errors = [];
const step = WaveSyncHost.prototype.step;
const report = WaveSyncHost.prototype.report;
WaveSyncHost.prototype.step = function () {
  host = this;
};
WaveSyncHost.prototype.report = function (slot, msg) {
  if (msg.type === M.C2S_STATE_HASH) {
    const a = reports.get(msg.tick) || {};
    a[slot] = msg.hash;
    reports.set(msg.tick, a);
  }
  return report.call(this, slot, msg);
};
const server = await startServer({ port: 0, host: '127.0.0.1' });
const browser = await chromium.launch({ channel: 'msedge', args: ['--enable-unsafe-swiftshader'] });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition) {
  for (let i = 0; i < 400; i++) {
    if (condition()) return;
    await delay(50);
  }
  throw Error('Timed out at tick ' + host?.tick + ' ' + errors.join());
}
try {
  let room;
  const pages = [];
  for (let i = 0; i < 4; i++) {
    const p = await browser.newPage({ viewport: { width: 1024, height: 700 } });
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text());
    });
    pages.push(p);
    await p.goto('http://127.0.0.1:' + server.port + '/');
    if (i) {
      await p.locator('.ally-key input').fill(room);
      await p.locator('.ally-card__bar--join').click();
    } else {
      await p.locator('.ally-create').click();
    }
    await p.locator('.rs-seats').waitFor();
    room = new URL(p.url()).hash.slice(1);
    if (!i) {
      await p.locator('.rb-sit').last().click();
      await p.locator('.rseat.is-me:nth-child(6).is-host').waitFor();
      await p.locator('.rb-sit').first().click();
      await p.locator('.rseat.is-me:nth-child(1).is-host').waitFor();
      await p.locator('.rseat__add').first().click();
      await p.locator('.rseat.is-bot .rseat__kick').click();
      await p.locator('.rseat--empty:nth-child(2)').waitFor();
    }
    if (i) await p.locator('.rs-go').click();
  }
  await pages[0].locator('.rs-go:enabled').waitFor();
  await delay(700);
  await pages[0].screenshot({ path: '.cache/rb-room.png' });
  await pages[0].locator('.rs-go').click();
  await Promise.all(pages.map((p) => p.locator('.cards').waitFor()));
  await until(() => host?.running);
  for (const p of pages.slice(0, 3)) await p.locator('.rb-speed').click();
  await Promise.all(pages.map((p) => p.locator('.rb-speed.is-on').waitFor()));
  assert.equal(host.speed, 1.5);
  assert.match(await pages[3].locator('.rb-speed').innerText(), /1\.5× 3\/3/);
  await pages[0].locator('.rb-speed:enabled').click();
  await until(() => host.speed === 1);
  const drag = async (page, index, x, y) => {
    const b = await page.locator('.cards button').nth(index).boundingBox();
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
    await delay(150);
  };
  await drag(pages[0], 0, 21, 175);
  assert.equal(host.players[0].funds, 200);
  // Home camera, 11-tile vertical span. Both workshops are on screen-left.
  const site = async (page, row) => {
    const b = await page.locator('#field').boundingBox();
    const dz = row + 0.5 - 4;
    const scale = b.height / (11 - 2 * Math.tan(13 * Math.PI / 180) * dz * 0.55947);
    return [b.x + b.width / 2 - 5.5 * scale, b.y + b.height / 2 + dz * scale * 0.82904];
  };
  const bay = await site(pages[0], 1);
  const academy = await site(pages[0], 4);
  assert.equal(await pages[0].locator('.panel').count(), 0);
  await drag(pages[0], 3, ...bay);
  assert.equal(host.players[0].funds, 150);
  await pages[0].keyboard.press('a');
  await pages[0].locator('.panel').waitFor();
  await pages[0].keyboard.press('Escape');
  await drag(pages[0], 4, ...academy);
  assert.equal(host.players[0].funds, 100);
  await pages[1].keyboard.press('Space');
  await drag(pages[1], 1, ...await site(pages[1], 6));
  assert.equal(host.players[1].pylons.length, 1);
  await pages[0].mouse.click(...bay);
  await pages[0].locator('.panel').waitFor();
  assert.deepEqual(await pages[0].locator('.panel kbd').allTextContents(), ['C', 'U', 'R']);
  await pages[0].keyboard.press('Escape');
  await delay(500);
  await pages[0].screenshot({ path: '.cache/centers.png' });
  await pages[1].screenshot({ path: '.cache/collector.png' });
  await drag(pages[2], 0, 559, 319);
  assert.equal(host.players[2].plotUnits.length, 1);
  await pages[2].locator('.rb-settings').click();
  await pages[2].locator('[data-settings-tab="audio"]').click();
  await pages[2].locator('.set-range').waitFor();
  await pages[2].locator('[data-testid="settings-search"]').fill('ammo');
  const ammo = pages[2].locator('[data-setting-id="ammoEnergyCount"] [role="switch"]');
  await ammo.click();
  assert.equal(await ammo.getAttribute('aria-checked'), 'true');
  await pages[2].keyboard.press('Escape');
  await pages[2].locator('.rb-book').click();
  assert.equal(await pages[2].locator('.rosterList .unitPick').count(), 14);
  await pages[2].waitForFunction(
    () =>
      [...globalThis.document.querySelectorAll('.rosterList .unit-face')].filter((i) => i.naturalWidth > 0)
        .length === 14,
  );
  await pages[2].screenshot({ path: '.cache/rb-avatars.png' });
  await pages[2].keyboard.press('Escape');
  await pages[0].keyboard.press('2');
  await delay(1700);
  await pages[0].screenshot({ path: '.cache/rb-guards.png' });
  await pages[0].keyboard.press('Space');
  console.log('drag checks passed');
  for (let tick = 1; tick <= 15050; tick++) {
    step.call(host);
    if (tick % 100 === 0) {
      for (const p of host.players.slice(1).filter(Boolean)) host.bot(p);
      await delay(20);
    }
    if (tick === 1300) {
      await drag(pages[0], 4, 512, 300);
      assert.equal(host.players[0].nukes.spent.length, 0);
      await pages[0].locator('.strikePrompt .confirmDanger').click();
      await until(() => host.players[0].nukes.spent.length === 1);
      await pages[0].keyboard.press('a');
      await pages[0].locator('.panel').waitFor();
      await pages[0].keyboard.press('c');
      await until(() => host.players[0].queue.C);
      await pages[0].locator('.panel .rb-countdown.researching').waitFor();
      await pages[0].keyboard.press('Escape');
    }
    if (tick === 2300) {
      await drag(pages[0], 0, 559, 319);
      await drag(pages[0], 5, 559, 319);
      assert.equal(host.players[0].randomSpawnTargetPlotUnitId, host.players[0].plotUnits[0].id);
    }
    if (tick === 3100) {
      await pages[0].keyboard.press('a');
      await pages[0].locator('.panel').waitFor();
      await pages[0].keyboard.press('d');
      await until(() => host.players[0].queue.D);
    }
    if (tick === 3370) await pages[0].screenshot({ path: '.cache/rb-research.png' });
    if (tick === 3700) {
      await pages[0].locator('.panel .rb-countdown.cooling').waitFor();
      await pages[0].screenshot({ path: '.cache/rb-cooling.png' });
      await pages[0].keyboard.press('Escape');
    }
    if (tick === 9000) {
      await until(() => Object.keys(reports.get(8850) || {}).length === 4);
      await pages[2].waitForLoadState('networkidle');
      await pages[2].waitForSelector('canvas[data-models]:not([data-models="0"])');
      const start = performance.now();
      await pages[2].reload();
      await pages[2].locator('.cards').waitFor();
      console.log('15 min reload to HUD in ms', Math.round(performance.now() - start));
      await pages[2].waitForSelector('canvas[data-models]:not([data-models="0"])');
      console.log('15 min reload with models in ms', Math.round(performance.now() - start));
    }
    if (tick % 1500 === 0) await until(() => Object.keys(reports.get(tick - 150) || {}).length === 4);
  }
  assert.equal(reports.size, 50);
  for (const [tick, hashes] of reports) {
    assert.equal(Object.keys(hashes).length, 4, 'incomplete reports ' + tick);
    assert.equal(new Set(Object.values(hashes)).size, 1, 'desync ' + tick);
  }
  console.log('4 browsers, 50 waves, all identical', errors.slice(0, 6));
  // Seed an identical pair on an isolated test board after the hash audit.
  const p = host.players[0];
  const unit = p.plotUnits[0];
  p.plotUnits = [
    { ...unit, col: 4, row: 3 },
    { ...unit, id: 999999, col: 5, row: 3 },
  ];
  host.sync(0);
  await pages[0].keyboard.press('Space');
  await delay(900);
  await pages[0].screenshot({ path: '.cache/rb-pair.png' });
  await pages[0].keyboard.press('w');
  assert.equal(p.offer ?? null, null);
  await pages[0].keyboard.press('Escape');
  await drag(pages[0], 2, 534, 284);
  await pages[0].locator('.options').waitFor();
  assert.equal(p.offer.a, 999999);
  await pages[0].keyboard.press('Escape');
  await pages[0].locator('.options').waitFor({ state: 'detached' });
  await pages[0].mouse.move(490, 284);
  await pages[0].mouse.down();
  await pages[0].mouse.move(534, 284, { steps: 5 });
  await pages[0].mouse.up();
  await pages[0].locator('.options').waitFor();
  await pages[0].locator('.options button').first().click();
  await pages[0].locator('.confirmPick').click();
  await until(() => p.plotUnits.length === 1);
  assert.equal(p.randomSpawnTargetPlotUnitId, null);
  console.log('drag to merge passed');
  await pages[0].goto('http://127.0.0.1:' + server.port + '/dev/rb-perf.html?skills');
  await pages[0].waitForFunction(
    () => Number(globalThis.document.querySelector('canvas[data-models]')?.dataset.models) >= 32,
  );
  await pages[0].mouse.click(500, 310);
  await delay(2900);
  await pages[0].screenshot({ path: '.cache/rb-skills.png' });
  await delay(10600);
  const audio = await pages[0].evaluate(async () => {
    const { audio } = await import('/rb/Sound.js');
    const buffers = (await Promise.all([...audio.buffers.values()])).filter((b) => b?.duration > 0);
    return [audio.ctx?.state, buffers.length];
  });
  console.log('battle audio', audio);
  assert.equal(audio[0], 'running');
  assert.ok(audio[1] > 0);
  await pages[0].goto('http://127.0.0.1:' + server.port + '/dev/rb-perf.html?sizes');
  await pages[0].waitForFunction(
    () => Number(globalThis.document.querySelector('canvas[data-models]')?.dataset.models) >= 6,
  );
  await delay(600);
  await pages[0].screenshot({ path: '.cache/rb-sizes.png' });
  console.log('skill scene errors', errors.slice(0, 5));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
