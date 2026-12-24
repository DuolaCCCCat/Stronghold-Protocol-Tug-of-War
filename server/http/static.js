import { realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { repo as defaultRepo } from '../match_rb/library.js';
import { CompressCache, serveFile } from './files.js';
import { sendError, sendJson } from './common.js';

const mounts = new Map([
  ['sim', 'server/sim'], ['sim_rb', 'server/sim_rb'], ['shared', 'shared'], ['data', 'data'],
  ...['assets', 'fonts', 'vendor', 'rb', 'js', 'css', 'i18n', 'dev'].map(dir => [dir, 'public/' + dir]),
]);
const dataFiles = new Set(['rb_config', 'rb_units_all', 'rb_units_report', 'assets', 'chess', 'local-assets', 'local-fx']
  .map(name => name + '.json'));

export function createStaticHandler(log, repo = defaultRepo) {
  const cache = new CompressCache();
  return async function serveStatic(req, res, { rawPath, query }) {
    const missing = () => sendError(req, res, 404, 'Not Found');
    if (rawPath === '/rb') {
      res.writeHead(308, { Location: '/rb/' + (query ? '?' + query : '') });
      return res.end();
    }
    let url;
    try { url = decodeURIComponent(rawPath); } catch { return missing(); }
    if (url === '/' || url === '/rb/') url += 'index.html';
    const [mount, ...parts] = url.slice(1).split('/');
    let root = mounts.get(mount);
    const city = /^\/assets\/local\/scene\/chernobog\/(parts\.json|(?:atlas|common|emission|plant)\.png)$/.exec(url);
    const desert = /^\/assets\/local\/scene\/tug_sandbox\/(pack\.json|(?:sand|armor|concrete)\.png)$/.exec(url);
    const motion = /^\/assets\/local\/spine\/move\/(char_\w+)\/([\w-]+\.(?:skel|atlas|png))$/.exec(url);
    const facility = /^\/assets\/local\/rb\/((?:engineeringBay|pylon|ghostAcademy609|converter639)(?:\.json|_MainTex\.png|_EmissionMap\.png))$/.exec(url);
    const portrait = /^\/assets\/local\/rb\/commanders\/((?:faust|frost|patriot|doctor)\.png)$/.exec(url);
    if (url.startsWith('/assets/local/rb/doctor/')) {
      const file = parts.at(-1);
      const files = ['enemy_5076_izdoc.skel', 'enemy_5076_izdoc.atlas', 'enemy_5076_izdoc.png', 'star.png'];
      if (parts.length !== 4) return missing();
      if (file === 'available.json') {
        const present = await Promise.all(files.map(name =>
          stat(join(repo, '.cache/doctor', name)).then(s => s.isFile(), () => false)));
        return sendJson(req, res, 200, { rig: present.slice(0, 3).every(Boolean), star: present[3] });
      }
      if (!files.includes(file)) return missing();
      root = '.cache/doctor';
      parts.splice(0, parts.length, file);
    } else if (url.startsWith('/assets/local/rb/commanders/')) {
      if (!portrait) return missing();
      root = '.cache/commander-avatars';
      parts.splice(0, parts.length, portrait[1]);
    } else if (url.startsWith('/assets/local/scene/chernobog/')) {
      if (!city) return missing();
      root = '.cache/chernobog';
      parts.splice(0, parts.length, city[1]);
    } else if (facility && (await stat(join(repo, '.cache/rb-facilities', facility[1])).catch(() => null))?.isFile()) {
      root = '.cache/rb-facilities';
      parts.splice(0, parts.length, facility[1]);
    } else if (motion && (await stat(join(repo, '.cache/spine/move', motion[1], motion[2])).catch(() => null))?.isFile()) {
      root = '.cache/spine/move';
      parts.splice(0, parts.length, motion[1], motion[2]);
    } else if (desert && await stat(join(repo, '.cache/tug_sandbox')).catch(() => null)) {
      root = '.cache/tug_sandbox';
      parts.splice(0, parts.length, desert[1]);
    } else if (url === '/rb/admin.html' && query === 'catalog') {
      root = 'server/http';
      parts.splice(0, parts.length, 'adminCatalog.html');
    } else if (url === '/index.html') {
      root = 'public';
      parts.push('index.html');
    } else if (url === '/assets/local/rb/catalog.js') {
      // The catalogue belongs to this checkout even when the art directory is linked.
      root = '.cache';
      parts.splice(0, parts.length, 'rb-catalog.js');
    }
    if (!root || !parts.length || parts.some(p => !p || p.startsWith('.') || /[\\:\x00-\x1f]|[. ]$/.test(p))) return missing();
    if (mount === 'data' && !dataFiles.has(parts.join('/'))) return missing();
    try {
      // Resolve each approved junction as its own root, never the whole source repository.
      const base = await realpath(join(repo, root));
      const path = await realpath(join(base, ...parts));
      const rel = relative(base, path);
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return missing();
      const info = await stat(path);
      if (!info.isFile()) return missing();
      return await serveFile(req, res, path, info, root.startsWith('public/') ? 'public' : mount,
        [mount, ...parts], query, cache, log, root === '.cache' ? { cacheControl: 'no-store' } : {});
    } catch (err) {
      if (url === '/assets/rb-cosmetics.json' && err.code === 'ENOENT') {
        // Lite installs ship the reference manifest but have no pictures until setup.
        if (!await stat(join(repo, 'public/assets/char')).catch(() => null)) {
          return sendJson(req, res, 200, { avatars: [], illustrations: [] });
        }
        res.writeHead(204);
        return res.end();
      }
      if ((city?.[1] === 'parts.json' || desert?.[1] === 'pack.json') && err.code === 'ENOENT') return sendJson(req, res, 200, {});
      if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(err.code)) return missing();
      throw err;
    }
  };
}
