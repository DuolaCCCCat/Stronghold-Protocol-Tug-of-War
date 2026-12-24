// Run with RB_PLAYWRIGHT and RB_BROWSER as in verify-standard-room.mjs.
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
process.env.RB_BALANCE = '0';

// Test server only. Stage a lethal first wave at the red base. Combat,
// milestone reporting, the server verdict and all presentation use live code.
const record = WaveSyncHost.prototype.record;
WaveSyncHost.prototype.record = function (packet) {
  if (packet.blueWave && packet.wave === 0) {
    const [x, y] = this.c.structuresBlue.boss.position;
    packet.blueWave.spawns = Object.values(this.pool).flat()
      .filter(u => u.role === '突击' && u.atk > 100 && u.tier <= 2).slice(0, 3)
      .map((u, i) => ({ unitId: u.id, x: -x - 3, y: y + i - 1 }));
    assert.ok(packet.blueWave.spawns.length);
    Object.assign(packet.blueWave.buffs, { atkMult: 100000, hpMult: 100 });
  }
  return record.call(this, packet);
};

async function sampleLobby(page, reduced) {
  const data = await page.evaluate(async () => {
    const hero = document.querySelector('.rb-hero');
    const art = hero.querySelector('.rb-geometry');
    const angles = () => [...hero.querySelectorAll('.rb-orbits g')].map(el => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return Math.atan2(m.b, m.a) * 180 / Math.PI;
    });
    const start = angles();
    const samples = [];
    let events = 0;
    const since = performance.now();
    const timer = setInterval(() => {
      events++;
      window.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: 'mouse', clientX: 100 + events * 9, clientY: 50 + events * 5,
      }));
    }, 8);
    do {
      await new Promise(requestAnimationFrame);
      const css = getComputedStyle(hero);
      samples.push([+css.getPropertyValue('--mx'), +css.getPropertyValue('--my'), getComputedStyle(art).transform]);
    } while (performance.now() - since < 990);
    clearInterval(timer);
    const elapsed = performance.now() - since;
    const delta = angles().map((angle, i) => (angle - start[i] + 540) % 360 - 180);
    return { elapsed, delta, events, changes: [0, 1, 2].map(i => new Set(samples.map(s => s[i])).size - 1),
      first: samples[0], last: samples.at(-1), breathe: getComputedStyle(art).animationName,
      system: matchMedia('(prefers-reduced-motion: reduce)').matches,
      fine: matchMedia('(pointer: fine)').matches, reduced: document.documentElement.classList.contains('rb-reduce-motion') };
  });
  console.log('Lobby', data);
  assert.equal(data.system, true);
  assert.equal(data.reduced, reduced);
  assert.equal(data.breathe, reduced ? 'none' : 'rb-breathe');
  if (reduced) {
    assert.deepEqual(data.delta, [0, 0]);
    assert.deepEqual(data.changes, [0, 0, 0]);
    assert.deepEqual(data.last, [0, 0, 'none']);
  } else {
    assert.ok(data.delta[0] > 5 && data.delta[1] < -7);
    assert.ok(data.changes.every(n => n > 5));
  }
}

async function checkGuide(page) {
  const opener = page.getByRole('button', { name: '作战图鉴' });
  const close = page.locator('.rb-guide > .modal__x');
  await opener.click();
  await close.waitFor();
  assert.equal(await close.innerText(), '×');
  await close.click();
  await page.locator('.rb-drawer[data-open=false] .rb-guide').waitFor({ state: 'hidden' });
  assert.ok(await opener.evaluate(el => el === document.activeElement));
  const box = await close.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  assert.ok(box.every(n => n >= 44));
  console.log('Guide close', box, 'focus restored');
}

async function toggle(page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('[data-settings-tab=graphics]').click();
  await page.getByRole('switch', { name: '减少界面动效' }).click();
  await page.keyboard.press('Escape');
  await page.locator('.settings-modal').waitFor({ state: 'hidden' });
}

async function checkEnding(page, reduced) {
  let kill, verdict;
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      const m = JSON.parse(payload);
      if (m.type === M.C2S_BATTLE_MILESTONE && m.event === 'BOSS_DESTROYED') kill = m.tick;
    });
    socket.on('framereceived', ({ payload }) => {
      const m = JSON.parse(payload);
      if (m.type === M.S2C_MATCH_END && m.winner === 'BLUE' && !m.finalStats) verdict = m.tick;
    });
  });
  await page.locator('[data-mode=casual]').click();
  await page.getByTestId('alliance-create').click();
  await page.locator('.rb-room').waitFor();
  await checkGuide(page);
  await page.locator('.rb-fill').click();
  await page.locator('.rb-room-foot .rb-btn-primary:enabled').click();
  await page.locator('.hud').waitFor({ timeout: 60000 });
  await page.evaluate(() => {
    const log = window.motionLog = { opacity: [] };
    function frame(now) {
      const shade = document.querySelector('.end-film .end-shade');
      if (shade) {
        log.film ??= now;
        const animation = shade.getAnimations()[0];
        if (animation) {
          log.fade ??= now;
          log.duration = animation.effect.getTiming().duration;
          log.opacity.push(+getComputedStyle(shade).opacity);
        }
      }
      if (document.querySelector('.settlement.personal')) log.report = now;
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await page.waitForFunction(() => window.motionLog.report, null, { timeout: 45000 });
  const log = await page.evaluate(() => window.motionLog);
  console.log('Ending', { reduced, kill, verdict, ...log });
  assert.ok(kill > 0);
  assert.equal(verdict, kill);
  if (reduced) assert.equal(log.film, undefined);
  else {
    assert.ok(log.fade > log.film + 1000 && log.report > log.fade);
    assert.equal(log.duration, 680);
    assert.ok(log.opacity.some(value => value > 0 && value < 1));
  }
}

const browser = await chromium.launch({ executablePath: process.env.RB_BROWSER, args: ['--enable-unsafe-swiftshader'] });
const server = await startServer({ port: 0 });
try {
  console.log('Chromium', browser.version());
  const url = 'http://127.0.0.1:' + server.port + '/';
  const errors = [];
  for (const reduced of [false, true]) {
    const page = await browser.newPage({
      locale: 'zh-CN', reducedMotion: 'reduce', hasTouch: true, viewport: { width: 1366, height: 768 },
    });
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    await page.addInitScript(() => {
      localStorage.rbProfileInitialized = '1';
      localStorage.rbName = 'Motion';
    });
    await page.goto(url);
    if (reduced) {
      await toggle(page);
      await page.reload();
    }
    await page.locator('.rb-geometry').waitFor();
    await sampleLobby(page, reduced);
    await checkGuide(page);
    await checkEnding(page, reduced);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
