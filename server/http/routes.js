import { join } from 'node:path';
import { repo } from '../match_rb/library.js';
import { scanPacks } from '../packs.js';
import { RB_PROTOCOL_VERSION } from '../../shared/rb_protocol.js';
import { setSecurityHeaders, sendError, sendJson, splitUrl } from './common.js';
import { createStaticHandler } from './static.js';
import { rbAdmin } from './rbAdmin.js';

export function createRequestHandler({ log = console } = {}) {
  const serveStatic = createStaticHandler(log);
  const { index } = scanPacks({ publicDir: join(repo, 'public') });
  return async (req, res) => {
    setSecurityHeaders(res);
    try {
      const parts = splitUrl(req.url);
      if (!parts?.rawPath.startsWith('/')) return sendError(req, res, 400, 'Bad Request');
      const { rawPath } = parts;
      if (rawPath === '/rb-admin') {
        res.writeHead(302, { Location: '/rb/admin.html' });
        return res.end();
      }
      const prefix = '/api/rb-admin/';
      if (rawPath.startsWith(prefix)) return await rbAdmin(req, res, rawPath.slice(prefix.length));
      if (!['GET', 'HEAD'].includes(req.method)) return sendError(req, res, 405, 'Method Not Allowed');
      if (rawPath === '/healthz') return sendJson(req, res, 200, {
        ok: true, project: 'stronghold-protocol-tug-of-war', rbProtocol: RB_PROTOCOL_VERSION,
      });
      if (rawPath === '/packs/index.json') return sendJson(req, res, 200, index);
      return await serveStatic(req, res, parts);
    } catch (error) {
      log.error(error);
      sendError(req, res, 500, 'Internal Server Error');
    }
  };
}
