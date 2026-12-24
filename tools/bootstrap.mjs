import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, linked } from './deploy-paths.mjs';
import { MIN_NODE, missingDeps } from './deploy-status.mjs';

export function run(command, args, quiet = false) {
  const result = spawnSync(command, args, { cwd: ROOT, windowsHide: true,
    stdio: quiet ? ['inherit', 'ignore', 'inherit'] : 'inherit' });
  if (result.error) console.warn(result.error.message);
  if (result.signal) throw Error(command + ' ' + result.signal);
  return result.status === 0;
}

// Only fixed npm commands enter cmd.exe. User paths always use spawn's argv.
export function npm(args, quiet) {
  const cli = process.env.npm_execpath;
  if (cli?.endsWith('npm-cli.js')) return run(process.execPath, [cli, ...args], quiet);
  return process.platform === 'win32'
    ? run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...args], quiet)
    : run('npm', args, quiet);
}

export function ensureDependencies({ offline = false, quiet = false } = {}) {
  if (parseInt(process.versions.node) < MIN_NODE) throw Error('需要 Node.js ≥ ' + MIN_NODE);
  if (!missingDeps().length) return;
  if (linked(ROOT, 'node_modules')) throw Error('node_modules 是只读目录联接，跳过安装。请在独立克隆中安装依赖。');
  if (offline) throw Error('离线模式缺少依赖，请先联网运行 npm run setup');
  const flags = ['--no-audit', '--no-fund'];
  if (!npm(['ci', ...flags], quiet)) {
    console.warn('npm ci 失败，重试 npm install');
    if (linked(ROOT, 'node_modules') || !npm(['install', ...flags], quiet)) throw Error('依赖安装失败');
  }
  if (missingDeps().length) throw Error('安装后仍缺少 ' + missingDeps().join(', '));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (!args.some(a => ['--no-setup', '--check', '-h', '--help'].includes(a))) {
    ensureDependencies({ offline: args.includes('--offline'), quiet: args.includes('--quiet') });
  }
}
