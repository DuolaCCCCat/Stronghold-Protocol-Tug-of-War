import { Worker } from 'node:worker_threads';
import { balanceRoot, revision } from '../match_rb/balance.js';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { promisify } from 'node:util';
import { library } from '../match_rb/library.js';
import { createDuel } from '../sim_rb/workbench.js';
import { check, panel, shape, validateOverrides, validateSelection } from '../../shared/rb_balance.js';
import { originalPicks } from '../../shared/rb_roster.js';
import { canonicalRole } from '../../shared/rb_roles.js';
import { airAuraText } from '../../shared/rb_airAuras.js';
import { sendJson } from './common.js';
import { defaultMap, mapGrid, palette, validateMap } from '../../shared/rb_map.js';

const routes = new Map([
  ['rankings', ['POST']], ['overview', ['GET']], ['units', ['GET']], ['catalog', ['GET']],
  ['selection', ['GET', 'PUT']], ['overrides', ['GET', 'PUT']],
  ['rebuild', ['POST']], ['workbench/simulate', ['POST']],
  ['map', ['GET', 'PUT']], ['map/reset', ['POST']],
]);
const files = { selection: 'rb_enemy_selection', overrides: 'rb_balance_overrides' };
const maxBody = 512 * 1024;

export function localWriter({ socket, headers }) {
  const { host, origin } = headers;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress) &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) &&
    !Object.keys(headers).some((k) => /^(?:forwarded$|x-forwarded-|x-real-ip$|cf-connecting-ip$)/i.test(k)) &&
    (!headers['sec-fetch-site'] || headers['sec-fetch-site'] === 'same-origin') &&
    (origin === undefined || origin === (socket.encrypted ? 'https://' : 'http://') + host);
}

function fail(status, message) {
  throw Object.assign(Error(message), { status });
}
async function jsonBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
    fail(415, 'Expected application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) fail(413, 'Body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function atomic(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, bytes, { flag: 'wx' });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function build(root) {
  const logs = [];
  const env = { ...process.env };
  delete env.RB_ENEMY_SELECTION;
  for (const args of [['tools/build-data.mjs', '--rb-economy'], ['tools/build-rb-units.mjs'], ['tools/rb-catalog.mjs']]) {
    logs.push('node ' + args.join(' '));
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, args,
        { cwd: root, env, windowsHide: true, timeout: 120000, maxBuffer: 2 ** 21 });
      logs.push(stdout, stderr);
    } catch (err) {
      fail(500, [...logs, err.stdout, err.stderr, err.message].join('\n').slice(-16000));
    }
  }
  return logs.join('\n').slice(-16000);
}

function summary(u, report) {
  return {
    unitId: u.id, name: u.name, modelId: u.modelId, operator: !!u.charId,
    base: report.basePanels?.[u.id] ?? panel(u), current: panel(u),
    basis: report.calibration?.byId[u.id]?.basis, taunt: u.taunt ?? 0,
    skillId: u.casting?.skillId,
    recruit: u.recruit ? u.casting.type : undefined,
    veil: u.casting?.type === 'veil' ? u.casting : undefined,
    overrides: report.overrides?.[u.id] ?? {}, melee: u.melee, damageType: u.damageType,
    targetMask: u.targetMask, fxKind: u.fxKind, traits: u.traits, roleGroup: u.roleGroup,
    splash: u.tileSplash ?? u.native?.shellRadius ?? (u.traits.includes('splash') ? 1.8 : null),
    skillRadius: u.casting?.radius, skill: airAuraText(u) || u.abilityText ||
      [u.casting?.name, u.casting?.hint].filter(Boolean).join(' · '),
  };
}

export function createAdmin(db, run = build) {
  let simulating = false, cached;
  const catalogFile = join(db.root, '.cache/rb-catalog.js');
  function catalog(active) {
    if (cached?.active === active) return cached.rows;
    const text = readFileSync(catalogFile, 'utf8').trim();
    const data = JSON.parse(text.slice('globalThis.rbCatalog='.length, -1));
    const rows = data.filter((r) => r.state !== '排除').map(({ id, name, role, tier, icon, abilities, state }) => ({
      id, name, role: canonicalRole(role), tier, icon, abilities, state,
      reviewed: !!active.report.basePanels?.[id], retained: !!active.report.basePanels?.[id] && !originalPicks.has(id),
    }));
    cached = { active, rows };
    return rows;
  }
  function read(key) {
    if (key === 'overrides' && !existsSync(db.file(files[key]))) return { version: 1, units: {} };
    const data = db.read(files[key]);
    return key === 'selection' ? validateSelection(data) : validateOverrides(data);
  }
  let rankingBusy = false;
  async function handle(req, key) {
    const methods = routes.get(key);
    if (!methods) fail(404, 'Unknown endpoint');
    if (!methods.includes(req.method)) fail(405, 'Method not allowed');
    if (req.method !== 'GET' && !localWriter(req)) fail(403, 'Local access only');
    const empty = (key === 'rebuild' || key === 'map/reset') &&
      !req.headers['transfer-encoding'] && !Number(req.headers['content-length']);
    const body = req.method === 'GET' ? null : empty ? {} : await jsonBody(req);
    if (key === 'rankings') {
      shape(body, ['ai', 'replay', 'version']);
      const { ai, replay, version } = body;
      if (!['all', 'human', 'bot', 'pvp', 'simulation'].includes(ai) || typeof replay !== 'boolean' ||
        typeof version !== 'string' || (version && !/^[a-zA-Z0-9.]+\/[0-9a-f]{16}$/.test(version)))
        fail(400, 'Invalid ranking filter');
      if (rankingBusy || db.building) fail(409, 'Busy');
      rankingBusy = true;
      try {
        const current = revision(db.get());
        const [release, build] = version ? version.split('/') : [current.release, current.build];
        if (replay && (build !== current.build || release !== current.release)) fail(400, 'Current build only');
        const root = ai === 'simulation' ? join(balanceRoot, 'ai') : balanceRoot;
        const options = { ai: ai === 'simulation' ? 'bot' : ai, replay, release, build, dashboard: true };
        return await new Promise((resolve, reject) => {
          const worker = new Worker(new URL('./rankingWorker.js', import.meta.url), {
            workerData: { root, options }, execArgv: [],
          });
          worker.once('message', resolve);
          worker.once('error', reject);
          worker.once('exit', () => reject(Error('Ranking worker stopped')));
        });
      } finally {
        rankingBusy = false;
      }
    }
    if (key === 'map' || key === 'map/reset') {
      const grid = mapGrid(db.get().c);
      const file = db.file('rb_map_layout');
      if (req.method === 'GET') {
        const layout = existsSync(file) ? validateMap(db.read('rb_map_layout'), grid) : defaultMap(grid);
        return { layout, palette, grid };
      }
      if (key === 'map/reset') shape(body, []);
      const layout = key === 'map/reset' ? defaultMap(grid) : validateMap(body, grid);
      atomic(file, JSON.stringify(layout) + '\n');
      return { ok: true, layout };
    }
    if (db.building && req.method !== 'GET') fail(409, 'Build already running');
    const active = db.get();
    const { c, units, report, builtAt } = active;
    const pool = units.filter((u) => u.eligible);
    if (key === 'overview') {
      const operators = pool.filter((u) => u.charId).length;
      const { units: saved, branches, falloff, healerAtkByTier, healingCurve } = read('overrides');
      return { ok: true, uptimeSec: Math.floor(process.uptime()), building: db.building, builtAt,
        total: pool.length, enemies: pool.length - operators, operators, tiers: report.tiers,
        overrides: Object.keys(report.overrides ?? {}).length,
        pending: JSON.stringify(read('selection')) !== JSON.stringify(report.selection) ||
          JSON.stringify(saved) !== JSON.stringify(report.savedOverrides ?? {}) ||
          JSON.stringify({ branches, falloff, healerAtkByTier, healingCurve }) !== JSON.stringify(report.globals ?? {}) };
    }
    if (key === 'units') return pool.map((u) => summary(u, report));
    if (key === 'catalog') return catalog(active);
    if (key === 'selection' || key === 'overrides') {
      if (req.method === 'GET') return read(key);
      if (key === 'selection') {
        const names = new Map(catalog(active).map((u) => [u.id, u.name]));
        validateSelection(body, names);
        for (const u of body.enemies) check(names.get(u.id) === u.name, 'Name mismatch ' + u.id);
      } else validateOverrides(body, new Set(Object.keys(report.basePanels)));
      atomic(db.file(files[key]), JSON.stringify(body, null, 2) + '\n');
      return { ok: true };
    }
    if (key === 'rebuild') {
      shape(body, []);
      const outputs = ['rb_config', 'rb_units_all', 'rb_units_report'].map(db.file).concat(catalogFile);
      const backup = outputs.filter(existsSync).map((path) => [path, readFileSync(path)]);
      try {
        const log = await db.rebuild(run);
        return { ok: true, builtAt: db.get().builtAt, log };
      } catch (err) {
        for (const [path, bytes] of backup) atomic(path, bytes);
        throw err;
      }
    }
    if (simulating) fail(409, 'Simulation busy');
    const duel = createDuel(c, pool, body);
    simulating = true;
    try {
      while (!duel.done) {
        duel.advance();
        if (duel.world.tick % 20 === 0) await setImmediate();
      }
      return duel.result();
    } finally {
      simulating = false;
    }
  }
  return async (req, res, key) => {
    try {
      sendJson(req, res, 200, await handle(req, key));
    } catch (err) {
      const status = err.status ?? (err instanceof TypeError || err instanceof SyntaxError ? 400 : 500);
      sendJson(req, res, status, { error: err.status || status === 400 ? err.message : 'RB operation failed' });
    }
  };
}
export const rbAdmin = createAdmin(library);
