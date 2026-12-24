import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { createRequestHandler } from './http/routes.js';
import { answerClientError } from './http/common.js';
import { attachWebSocket } from './http/websocket.js';
import { balanceRecorder, revision } from './match_rb/balance.js';
import { library } from './match_rb/library.js';

export async function startServer({ host = '127.0.0.1', port = 3225 } = {}) {
  const lib = library.get();
  let recorder;
  if (process.env.RB_BALANCE !== '0' && !process.env.NODE_TEST_CONTEXT) {
    try {
      await import('node:sqlite');
      const { release, build } = revision(lib);
      recorder = balanceRecorder();
      console.log('[balance]', release, build);
    } catch (error) {
      console.warn('[balance] disabled:', error.message);
    }
  }
  const server = createServer(createRequestHandler());
  server.on('clientError', answerClientError);
  server.listen(port, host);
  await once(server, 'listening');
  const wss = attachWebSocket(server, recorder);
  let closing;
  function close() {
    return closing ??= new Promise(resolve => {
      const timeout = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections();
      }, 2000);
      timeout.unref();
      server.close(() => {
        clearTimeout(timeout);
        wss.close(() => resolve(recorder?.flush()));
      });
      for (const ws of wss.clients) ws.close(1001, 'Server closing');
    });
  }
  return { server, port: server.address().port, close };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const host = process.env.HOST || '127.0.0.1';
  const app = await startServer({ host, port: Number(process.env.PORT || 3225) });
  console.log('卫戍协议：拉锯战  http://' + host + ':' + app.port + '/');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, app.close);
}
