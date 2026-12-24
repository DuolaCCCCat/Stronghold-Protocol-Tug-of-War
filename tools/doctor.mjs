import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { inspect, printStatus, ready } from './deploy-status.mjs';

export function printLan(port, host, interfaces = networkInterfaces()) {
  const addresses = Object.values(interfaces).flat().filter(a => a?.family === 'IPv4' && !a.internal &&
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(a.address));
  if (!addresses.length) console.log('局域网 未找到可分享的 IPv4 地址');
  for (const { address } of addresses) {
    const listening = host === '0.0.0.0' || host === '::' || host === address;
    console.log('局域网 ' + (listening ? '' : '需以 --host 0.0.0.0 启动 ') + 'http://' + address + ':' + port + '/');
  }
}

// A temporary loopback bind only. Never send requests to an unknown service.
export function probePort(port) {
  return new Promise(resolve => {
    const server = createServer();
    server.once('error', e => resolve(e.code === 'EADDRINUSE' ? '已占用' : '无法检测 ' + e.code));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => server.close(() => resolve('可用')));
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const status = inspect();
  printStatus(status);
  for (const port of [3225, 3226]) console.log('127.0.0.1:' + port, await probePort(port));
  printLan(Number(process.env.PORT) || 3225, process.env.HOST || '127.0.0.1');
  if (!ready(status)) {
    console.error('请运行 node tools/setup.mjs');
    process.exitCode = 1;
  }
}
