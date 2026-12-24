import { WebSocketServer } from 'ws';
import { createRbGateway } from '../match_rb/WaveSyncHost.js';

export function attachWebSocket(server, recorder) {
  const rb = createRbGateway(server, recorder);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  wss.on('connection', rb);
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (req.url !== '/ws?mode=rb' && req.url !== '/ws') {
      return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    }
    if (wss.clients.size >= 1200) return socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  return wss;
}
