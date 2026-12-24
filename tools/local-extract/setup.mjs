import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { ROOT, linked, present } from '../deploy-paths.mjs';
import { facilities } from '../deploy-status.mjs';
import { run } from '../bootstrap.mjs';

export function findClient(game) {
  const spec = JSON.parse(readFileSync(join(ROOT, 'tools/local-extract/client-candidates.json'), 'utf8'));
  const roots = [];
  if (game) {
    const dir = resolve(game);
    roots.push(dir, join(dir, ...spec.abTail), ...spec.gameFolders.map(f => join(dir, f, ...spec.abTail)));
  } else if (process.platform === 'win32') {
    for (const drive of spec.windowsDrives) for (const base of spec.windowsBases) {
      for (const folder of spec.gameFolders) roots.push(join(drive + ':/', ...base, folder, ...spec.abTail));
    }
  }
  return roots.find(dir => ['chararts', 'refs', 'spritepack'].every(name =>
    statSync(join(dir, name), { throwIfNoEntry: false })?.isDirectory()));
}

async function consent(game, opts) {
  if (opts.local || opts.yes || opts.game) return true;
  if (opts.quiet || !process.stdin.isTTY || !process.stdout.isTTY) return false;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^(y|yes|是)$/i.test((await prompt.question('从 ' + game + ' 提取自用素材并安装 Python 依赖？[y/N] ')).trim());
  } finally {
    prompt.close();
  }
}

function pythonEnv(opts) {
  const win = process.platform === 'win32';
  const venv = '.venv-extract';
  const python = join(ROOT, venv, win ? 'Scripts/python.exe' : 'bin/python');
  if (linked(ROOT, venv)) throw Error('跳过只读联接 ' + venv);
  const check = ['-c', 'import UnityPy, lz4, PIL'];
  if (existsSync(python) && run(python, check, true)) return python;
  if (opts.offline) throw Error('离线模式需要已安装 Python 依赖的 ' + venv);
  if (!existsSync(python)) {
    const candidates = win ? [['py', '-3'], ['python']] : [['python3'], ['python']];
    if (!candidates.some(([cmd, ...args]) => run(cmd, [...args, '-m', 'venv', venv], opts.quiet))) {
      throw Error('创建 .venv-extract 失败，建议安装 Python 3.12+');
    }
  }
  if (!run(python, ['-m', 'pip', 'install', '-r', 'tools/local-extract/requirements.txt'], opts.quiet)) {
    throw Error('Python 依赖安装失败');
  }
  return python;
}

// The roster-specific FX pass reads rb_units_all.json, so defer it until
// the first successful build. Portrait crops and city meshes need extra inputs.
export async function extractLocal(opts, status) {
  if (opts['no-local'] || (!status.local.length && !opts.local && !status.library.length)) return;
  if (['public/assets', 'public/fonts', '.cache', 'data'].some(dir => linked(ROOT, dir))) {
    console.warn('只读目录联接，跳过本地提取');
    return;
  }
  const game = findClient(opts.game);
  if (!game) {
    if (opts.game || opts.local) console.warn('找不到客户端，请用 --game 指定含 chararts、refs、spritepack 的 AB/Windows 目录');
    return;
  }
  if (!await consent(game, opts)) return;
  const python = pythonEnv(opts);
  const extract = (file, ...args) => {
    if (!run(python, ['-X', 'utf8', 'tools/' + file, ...args], opts.quiet)) console.warn('未完成 ' + file);
  };
  const needed = file => opts.local || !present(ROOT, file);
  if (needed('data/local-assets.json') || status.library.length) extract('local-extract/extract.py', '--game', game);
  if (needed('data/local-fx.json') || needed('public/assets/local/fx/index.json')) {
    extract('local-extract/extract.py', '--game', game, '--only', 'fx', '--fx-set', 'used');
  }
  if (opts.local || status.library.length) {
    extract('extract-rb.py', game);
    extract('extract-rb.py', game, '--outpost');
  }
  if (needed('public/assets/local/rb/faces/enemy_1002_nsabr.png') || status.library.length) extract('extract-rb-icons.py', game);
  if (opts.local || facilities.some(file => status.local.includes(file))) extract('extract-rb-facilities.py', game);
  for (const id of ['faust', 'frost', 'patriot']) {
    const input = '.cache/commander-raw/' + id + '.png';
    if (needed('.cache/commander-avatars/' + id + '.png') && present(ROOT, input)) {
      extract('extract-commander-avatars.py', id, input);
    }
  }
  if (needed('.cache/commander-avatars/doctor.png') || needed('.cache/doctor/enemy_5076_izdoc.skel')) {
    extract('local-extract/doctor.py', game);
  }
  if (needed('.cache/chernobog/parts.json') && present(ROOT, '.cache/three-lane-art/swatch.js')) {
    if (!run(process.execPath, ['tools/prepare-lane-city.mjs'], opts.quiet)) console.warn('切城素材未就绪');
  }
  return () => extract('extract-rb-fx.py', '--game', game);
}
