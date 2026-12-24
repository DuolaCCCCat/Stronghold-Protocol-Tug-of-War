// Run only trusted release archives. Validate their layout before extracting or executing anything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { linked } from './deploy-paths.mjs';

export const FOLDER = 'Stronghold-Protocol-Tug-of-War';
const windows = process.platform === 'win32';
const archive = windows ? 'tar.exe' : 'unzip';

export function checkEntries(names) {
  const seen = new Set();
  for (const name of names) {
    const key = name.replace(/\/$/, '');
    const parts = key.split('/');
    if (parts[0] !== FOLDER || (parts.length === 1 && !name.endsWith('/')) ||
        parts.some(p => !p || /[\\:\x00-\x1f<>|"?*]|[. ]$/.test(p) ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))) {
      throw Error('Invalid release path ' + name);
    }
    if (seen.has(key.toLowerCase())) throw Error('Duplicate release path ' + name);
    seen.add(key.toLowerCase());
  }
  for (const file of ['package.json', 'server/index.js', 'MANIFEST.json']) {
    if (!seen.has((FOLDER + '/' + file).toLowerCase())) throw Error('Missing ' + file);
  }
}

export function extractRelease(zip, temp) {
  zip = path.resolve(zip);
  if (fs.readdirSync(temp).length) throw Error('Expected empty extraction directory');
  const run = (...args) => execFileSync(archive, args, {
    cwd: temp, encoding: 'utf8', windowsHide: true, maxBuffer: 128 * 1024 * 1024,
  });
  const names = run(windows ? '-tf' : '-Z1', zip).replace(/\r?\n$/, '').split(/\r?\n/);
  checkEntries(names);
  // A link can redirect an otherwise valid later entry out of the temporary tree.
  const info = run(windows ? '-tvf' : '-Z', ...(windows ? [] : ['-l']), zip).trimEnd().split(/\r?\n/);
  const rows = windows ? info : info.slice(2, -1);
  if (rows.length !== names.length || rows.some(row => !/^[-d]/.test(row))) {
    throw Error('Archive contains links, special files or ambiguous names');
  }
  run(...(windows ? ['-xf', zip] : ['-qq', zip]));
  if (fs.readdirSync(temp).join() !== FOLDER) throw Error('Unexpected release root');
  return path.join(temp, FOLDER);
}

export function cleanEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SystemRoot|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG)$/i.test(key)));
  return { ...env, HOST: '127.0.0.1', PORT: '0', RB_BALANCE: '0' };
}

const routes = ['/healthz', '/', '/rb/', '/vendor/pixi.min.js', '/api/rb-admin/map', '/assets/local/rb/catalog.js'];
const fullRoutes = ['/assets/local/rb/converter639.json',
  '/assets/local/scene/chernobog/parts.json', '/assets/local/rb/commanders/faust.png',
  '/assets/local/rb/doctor/available.json', '/assets/char/avatar/char_003_kalts.png'];

export async function checkRoute(route, response) {
  if (response.status !== 200) throw Error('HTTP ' + response.status);
  const body = Buffer.from(await response.arrayBuffer());
  if (!body.length) throw Error('Empty response');
  if (route === '/healthz') {
    const health = JSON.parse(body);
    if (!health.ok || health.project !== 'stronghold-protocol-tug-of-war') throw Error('Unexpected project');
  } else if (route.endsWith('/') && !/<html[\s>]/i.test(body)) throw Error('Missing game page');
  else if (route.endsWith('/pixi.min.js') && !body.includes('PIXI')) throw Error('Missing Pixi');
  else if (route === '/api/rb-admin/map' && !JSON.parse(body).layout) throw Error('Missing map');
  else if (route.endsWith('/parts.json') && !Object.keys(JSON.parse(body)).length) throw Error('Missing city');
  else if (route.endsWith('/available.json')) {
    const { rig, star } = JSON.parse(body);
    if (!rig || !star) throw Error('Missing doctor assets');
  }
}

export async function smokePackage(zip, { timeoutMs = 30000 } = {}) {
  zip = path.resolve(zip);
  const log = zip + '.smoke.log';
  const { root } = path.parse(log);
  if (linked(root, log.slice(root.length).split(path.sep).join('/'))) throw Error('Linked log');
  fs.writeFileSync(log, 'ZIP ' + path.basename(zip) + '\n');
  const record = line => fs.appendFileSync(log, line);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-tug-smoke-'));
  let child, closed, exited = false, spawnError, output = '', step = 'extract';
  try {
    const root = extractRelease(zip, temp);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'MANIFEST.json'), 'utf8'));
    if (typeof manifest.lite !== 'boolean' || manifest.lite !== zip.endsWith('-lite.zip')) {
      throw Error('Release flavor mismatch');
    }
    const env = cleanEnv();
    step = 'server start';
    child = spawn(process.execPath, ['server/index.js'], {
      cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    closed = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
    child.on('error', error => { spawnError = error; });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => {
      record(data);
      output = (output + data.toString()).slice(-65536);
    });
    const deadline = Date.now() + timeoutMs;
    let origin;
    while (!origin && !exited && Date.now() < deadline) {
      origin = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\/)/)?.[0];
      if (!origin) await delay(50);
    }
    if (spawnError) throw spawnError;
    if (!origin || exited) throw Error(exited ? 'Server exited early' : 'Server timeout');
    for (const route of manifest.lite ? routes : [...routes, ...fullRoutes]) {
      step = route;
      await checkRoute(route, await fetch(origin + route, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }));
      record('200 ' + route + '\n');
    }
    if (!manifest.lite) {
      step = 'setup --check';
      const result = spawnSync(process.execPath, ['tools/setup.mjs', '--check'], {
        cwd: root, env, windowsHide: true, timeout: timeoutMs, encoding: 'utf8',
      });
      record(result.stdout + result.stderr);
      if (result.error || result.status !== 0) throw result.error || Error('exit ' + result.status);
    }
    if (exited) throw Error('Server exited during checks');
    record('PASS\n');
    console.log('Smoke PASS', log);
  } catch (error) {
    record(`FAIL ${step} — ${error.cause?.code || error.message}\n`);
    throw Error(`Smoke failed at ${step} — ${error.cause?.code || error.message} (${log})`, { cause: error });
  } finally {
    if (child && !exited) {
      child.kill();
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      await closed;
      clearTimeout(timer);
    }
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node tools/package-smoke.mjs <release.zip>');
    await smokePackage(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
