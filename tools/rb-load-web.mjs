// Headless real WebGL. Count API calls in both contexts. draw() measures
// CPU submission (including driver backpressure), not elapsed GPU time.
import { startServer } from '../server/index.js';

export async function web(input) {
  const { chromium } = await import(process.env.RB_PLAYWRIGHT || 'playwright-core');
  const browser = await chromium.launch({ headless: true, channel: 'msedge',
    args: ['--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => {
      if (msg.type() === 'log') console.log(msg.text());
      else if (msg.type() === 'error' && !msg.text().includes('404')) errors.push(msg.text());
    });
    await page.route('**/dev/rb-perf.html', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><style>body{background:#151c25}canvas{position:absolute;inset:0;width:1024px;height:576px}</style><div id="field" style="position:relative;width:1024px;height:576px"></div>',
    }));
    await page.goto('http://127.0.0.1:' + server.port + '/dev/rb-perf.html');
    const cdp = await page.context().newCDPSession(page);
    if (process.env.RB_PROFILE) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
    }
    if (process.env.RB_CAPTURE) await page.exposeFunction('capture', async label => {
      if (!/^[a-z]+$/.test(label)) throw Error('Invalid capture label');
      await page.locator('#field').screenshot({ path: '.cache/rb-check-' + label + '.png' });
    });
    await page.evaluate(run, { ...input, repeat: process.env.RB_REPEAT === '1' });
    if (process.env.RB_PROFILE) {
      const { profile } = await cdp.send('Profiler.stop');
      const { writeFileSync } = await import('node:fs');
      writeFileSync('.cache/rb-web.cpuprofile', JSON.stringify(profile));
    }
    if (errors.length) throw Error(errors.slice(0, 5).join('\n'));
  } finally {
    await browser.close();
    await server.close();
  }
}

async function run({ waves, tiles, finale, repeat }) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const { RbScene3D } = await import('/rb/RbScene3D.js');
  const { RbWorld } = await import('/sim_rb/RbWorld.js');
  const { settingsStore, updateSettings } = await import('/js/ui/settingsStore.js');
  const [c, units] = await Promise.all(['rb_config', 'rb_units_all'].map(name =>
    fetch('/data/' + name + '.json').then(r => r.json())));
  const scene = new RbScene3D(document.querySelector('#field'), c, 0);
  const b = scene.bridge;
  for (let i = 0; i < 300 && !b.fx?.official.wiring.idx; i++) await sleep(100);
  if (!b.fx?.official.wiring.idx) throw Error('Native WebGL2 FX unavailable');
  const sys = b.fx.official.system;
  const self = { side: 'BLUE', plotUnits: [], pylons: [],
    tacticalTiles: tiles.map((type, col) => ({ col, row: 2, type })) };
  let calls, shaders, binds, meshes, fxTime;
  for (const gl of [scene.renderer.getContext(), b.renderer.gl]) {
    for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','useProgram','bindTexture']) {
      const original = gl[name].bind(gl);
      gl[name] = (...args) => {
        if (name === 'useProgram') shaders++;
        else if (name === 'bindTexture') binds++;
        else calls++;
        return original(...args);
      };
    }
  }
  const render = b.fx.update.bind(b.fx);
  b.fx.update = (...args) => {
    const t = performance.now();
    render(...args);
    fxTime = performance.now() - t;
  };
  const info = b.renderer.gl.getExtension('WEBGL_debug_renderer_info');
  console.log('WebGL ' + (info && b.renderer.gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
  let now = 0;
  async function sample(label, quality, final = false, warm = false) {
    const w = new RbWorld(c, units, 1);
    const g = { world: w, self, players: [], speed: 1 };
    if (final) {
      w.tick = finale.spawnTick - 1;
      w.enqueue(finale);
    } else {
      w.tick = 135;
      for (const wave of waves) w.spawn(label === 'full' ? { ...wave, spawns: wave.spawns.slice(0, 25) } : wave);
      for (const u of w.all) if (!u.kind) u.hp = Math.round(.8 * u.maxHp);
    }
    scene.look(0, 0, final ? 25 : 17);
    updateSettings({ muted: true, officialFx: 'full', rbFxQuality: quality });
    now += 1000;
    scene.when = now;
    const rows = [];
    delete scene.adaptiveFx.sample;
    const sampleGrade = scene.adaptiveFx.sample.bind(scene.adaptiveFx);
    let clock = now;
    const grades = [];
    scene.adaptiveFx.sample = (_, pref) => {
      const q = sampleGrade(clock, pref);
      if (q !== grades.at(-1)) grades.push(q);
      return q;
    };
    for (let i = 0; i < 96; i++) {
      now += 100 / 3;
      if (i % 3 === 0) {
        w.stepTick();
        g.lastStep = now;
      }
      // Same game clock for every grade, feed controlled pacing to the real regulator.
      clock += label === 'adaptive' && i < 45 ? 60 : 16;
      if (label === 'adaptive' && i === 74)
        for (let j = 0; j < 700; j++) {
          clock += 16;
          scene.adaptiveFx.sample(null, quality);
        }
      calls = shaders = binds = meshes = fxTime = 0;
      sys.frameStats();
      const before = performance.memory.usedJSHeapSize;
      const start = performance.now();
      scene.draw(g, now);
      const dt = performance.now() - start;
      const heap = performance.memory.usedJSHeapSize - before;
      const s = sys.stats();
      for (const e of sys.effects) if (e.def.mesh.some(Boolean)) meshes++;
      if (i >= 24) rows.push({ dt, calls, shaders, binds, fxTime, meshes, native: s.effects,
        particles: s.particles, fxDraws: s.draws, KB: Math.max(0, heap / 1024), gc: +(heap < 0),
        shadows: scene.batches.shadowfalse?.count || 0, level: b.fx.load,
        casts: [...b.poses.values()].filter(p => p.syncCast).length });
      if (warm && i === 0) await sleep(1500);
      await new Promise(requestAnimationFrame);
    }
    const avg = key => +(rows.reduce((n, row) => n + row[key], 0) / rows.length).toFixed(2);
    const sorted = rows.map(r => r.dt).sort((a, b) => a - b);
    if (!warm && sys.tier === 'off') throw Error('Native layer off');
    if (label === 'adaptive' && grades.join() !== 'high,medium,low,medium,high') throw Error('Adaptive recovery');
    if (label === 'full' && (sys.tier !== 'full' || !avg('fxDraws'))) throw Error('Full FX not rendered');
    if (label === 'lane') await window.capture?.(quality);
    if (label === 'full') await window.capture?.(label);
    console.log(JSON.stringify({ label, quality, grades, tier: sys.tier, hash: w.computeHash(),
      p50: +sorted[35].toFixed(2), p95: +sorted[68].toFixed(2),
      ...Object.fromEntries(Object.keys(rows[0]).map(k => [k, avg(k)])) }));
    if (label === 'adaptive') {
      scene.recruitView();
      scene.draw(g, now + 16);
      const visible = tiles.filter(t => scene.batches['mark:' + t + 'false']?.count);
      if (visible.length !== tiles.length) throw Error('Missing tactical marks ' + visible);
      await window.capture?.('tiles');
      updateSettings({ rbUnitShadows: false });
      scene.look(0, 0, 25);
      scene.draw(g, now + 32);
      if (scene.batches.shadowfalse.count) throw Error('Shadows still visible');
      if (tiles.some(t => scene.batches['mark:' + t + 'false'].count)) throw Error('Offscreen marks');
      updateSettings({ rbUnitShadows: true });
    }
  }
  await sample('warm', 'high', false, true);
  await sample('warm', 'high');
  for (const grade of ['high', 'medium', 'low']) await sample('lane', grade);
  await sample('warm', 'high', true, true);
  await sample('final', 'high', true);
  await sample('final', 'medium', true);
  await sample('final', 'low', true);
  if (settingsStore.get().rbFxQuality !== 'low') throw Error('Preference overwritten');
  await sample('adaptive', 'high', true);
  if (settingsStore.get().rbFxQuality !== 'high') throw Error('Adaptive grade persisted');
  await sample('full', 'high');
  if (repeat) {
    // Rotate the order to expose warm-up and scheduling effects.
    const grades = ['high', 'medium', 'low'];
    for (const final of [false, true]) {
      await sample('warm', 'high', final);
      for (let i = 0; i < 3; i++) {
        for (const grade of grades) await sample(final ? 'repeatFinal' : 'repeatLane', grade, final);
        grades.push(grades.shift());
      }
    }
  }
  scene.dispose();
}
