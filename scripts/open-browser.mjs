import { spawn } from 'node:child_process';
import { join } from 'node:path';

export function openBrowser(url) {
  const cmd = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
    : process.platform === 'darwin' ? 'open'
    : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? 'xdg-open' : null;
  if (!cmd) return;
  const child = spawn(cmd, [url], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', error => console.warn('请手动打开 ' + url, error.message));
  child.unref();
}
