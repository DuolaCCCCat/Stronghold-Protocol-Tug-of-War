import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { parseArgs as parse } from 'node:util';
import { RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';
import { ROOT } from '../tools/deploy-paths.mjs';
import { HELP, setup, setupFlags, parseArgs as setupOptions } from '../tools/setup.mjs';
import { printLan } from '../tools/doctor.mjs';
import { openBrowser } from './open-browser.mjs';

export function parseArgs(args, env = process.env) {
  const { values, tokens } = parse({ args, tokens: true, options: {
    ...setupFlags,
    port: { type: 'string' }, host: { type: 'string' }, 'no-open': { type: 'boolean' },
    'no-setup': { type: 'boolean' },
  } });
  const port = Number(values.port ?? (env.PORT || 3225));
  const host = values.host ?? (env.HOST || '127.0.0.1');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('--port 需要 1–65535');
  if (typeof host !== 'string' || (!isIP(host) && !/^[\w.-]+$/.test(host))) throw Error('--host 需要主机名或 IP 地址');
  const setupArgs = [...args];
  for (const token of tokens.reverse()) {
    if (['port', 'host', 'no-open', 'no-setup'].includes(token.name)) {
      setupArgs.splice(token.index, token.value !== undefined && !token.inlineValue ? 2 : 1);
    }
  }
  const options = setupOptions(setupArgs);
  return { port, host, open: !values['no-open'] && !/^(1|true|yes)$/i.test(env.SP_NO_BROWSER || ''),
    setup: !values['no-setup'], setupArgs, help: !!options.help, options };
}

function localUrl(host, port) {
  const address = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
  return 'http://' + (isIP(address) === 6 ? '[' + address + ']' : address) + ':' + port + '/';
}

export async function compatible(url, request = fetch) {
  const get = path => request(url + path, { redirect: 'error', signal: AbortSignal.timeout(2000) });
  try {
    const response = await get('healthz');
    if (!response.ok) return false;
    const health = await response.json();
    if (health?.project !== 'stronghold-protocol-tug-of-war' || health.rbProtocol !== RB_PROTOCOL_VERSION) return false;
    const overview = await get('api/rb-admin/overview');
    await overview.body?.cancel();
    return overview.ok;
  } catch {
    return false;
  }
}

export async function launch(opts, start, check = compatible) {
  const { host } = opts;
  for (const port of opts.port === 3225 ? [3225, 3226] : [opts.port]) {
    const url = localUrl(host, port);
    try {
      const app = await start({ host, port });
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, app.close);
      return { url, port, reused: false };
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      if (await check(url)) return { url, port, reused: true };
      console.warn('端口 ' + port + ' 已被其他服务或旧协议占用');
    }
  }
  throw Error('没有可用端口，请用 --port 指定其他端口');
}

export async function main(args) {
  const opts = parseArgs(args);
  if (opts.help) {
    console.log('node scripts/launch.mjs [--port 3225] [--host 127.0.0.1] [--no-open] [--no-setup]\n' + HELP);
    return;
  }
  if (opts.setup || opts.options.check) {
    const code = await setup(opts.options);
    if (code || opts.options.check) { process.exitCode = code; return; }
  }
  process.chdir(ROOT);
  const { startServer } = await import('../server/index.js');
  const { url, port, reused } = await launch(opts, startServer);
  console.log('卫戍协议：拉锯战 ' + (reused ? '复用现有服务 ' : '') + url);
  console.log('RB Admin ' + url + 'rb/admin.html');
  printLan(port, reused ? '' : opts.host);
  if (opts.open) openBrowser(url);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    console.error('[launch]', error.message, '诊断命令 node tools/doctor.mjs');
    process.exitCode = 1;
  });
}
