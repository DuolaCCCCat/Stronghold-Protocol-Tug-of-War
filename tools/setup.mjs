import { pathToFileURL } from 'node:url';
import { parseArgs as parse } from 'node:util';
import { ROOT, linked, present } from './deploy-paths.mjs';
import { inspect, printStatus, ready, missingVendor, MIN_NODE } from './deploy-status.mjs';
import { ensureDependencies, npm, run } from './bootstrap.mjs';
import { validateSource } from './assets/network.mjs';
import { extractLocal } from './local-extract/setup.mjs';

export const HELP = `node tools/setup.mjs [选项]
  --check               只检查，不联网、不安装、不写入
  --offline             不联网，仍可使用已安装的依赖和本地缓存
  --no-assets           不下载数据表、素材及字体
  --local | --no-local  主动提取客户端素材或跳过提取
  --game <dir>          指定客户端安装目录或 AB/Windows 并提取
  --asset-source=direct|mirror  GitHub 直连或优先镜像，均支持 jsDelivr 回退
  -y, --yes             找到客户端时自动同意提取
  --quiet               仅显示警告和错误
  -h, --help            显示用法`;

const boolean = { type: 'boolean' };
export const setupFlags = {
  check: boolean, offline: boolean, 'no-assets': boolean, 'no-local': boolean, local: boolean,
  game: { type: 'string' }, 'asset-source': { type: 'string' }, quiet: boolean,
  yes: { ...boolean, short: 'y' }, help: { ...boolean, short: 'h' },
};

export function parseArgs(args) {
  const { values } = parse({ args, options: setupFlags });
  if (values.game === '') throw Error('--game 需要路径');
  values.source = validateSource(values['asset-source'] ?? (process.env.SP_ASSET_SOURCE || 'direct'));
  return values;
}

export async function setup(opts) {
  if (opts.help) { console.log(HELP); return 0; }
  const log = opts.quiet ? () => {} : console.log;
  const status = inspect();
  printStatus(status, log);
  if (!status.node) throw Error('需要 Node.js ≥ ' + MIN_NODE);
  if (opts.check) return ready(status) && !status.tables.length && !status.base.length ? 0 : 1;
  const node = (file, ...args) => run(process.execPath, [file, ...args], opts.quiet);
  const network = !opts.offline && !opts['no-assets'];
  const artLinked = status.links.some(dir => ['public/assets', 'public/fonts'].includes(dir));
  const cacheLinked = linked(ROOT, '.cache');
  const dataLinked = linked(ROOT, 'data');

  // npm ci may have already copied the vendor files via postinstall.
  ensureDependencies(opts);
  if (missingVendor().length && !status.links.includes('public/vendor')) node('tools/vendor.mjs');
  if (missingVendor().length) throw Error('前端依赖不完整 ' + missingVendor().join(', '));

  const source = '--asset-source=' + opts.source;
  if (network && status.tables.length && !cacheLinked) {
    if (!node('tools/assets/rb-gamedata.mjs', source)) console.warn('部分数据表下载失败，请检查网络或使用 --asset-source=mirror');
  }
  if (network && status.base.length && !artLinked && !cacheLinked && !dataLinked) {
    if (!node('tools/fetch-assets.mjs', source)) console.warn('基础素材下载未完成，可用 npm run assets 续传');
  }

  let finishFx;
  try {
    finishFx = await extractLocal(opts, status);
  } catch (error) {
    console.warn('本地提取未完成 ' + error.message);
  }
  const current = inspect(ROOT, status.tables.length && network ? undefined : status.tables);
  if (!current.tables.length && (current.library.length || finishFx)) {
    if (cacheLinked || dataLinked || linked(ROOT, 'docs')) throw Error('构建输出目录为只读联接，无法重建');
    // build-rb-units guards the optional JSON skeleton conversion on linked assets.
    if (!npm(['run', 'build:rb'], opts.quiet)) {
      throw Error('RB 构建失败。请检查敌人头像、召唤物与移动骨骼，运行 npm run setup -- --local --game <目录> 补齐客户端资源。');
    }
  }
  if (finishFx && present(ROOT, 'data/rb_units_all.json')) finishFx();
  if (!artLinked && (!current.base.length || finishFx) &&
      (finishFx || status.base.length || !present(ROOT, 'public/assets/rb-cosmetics.json'))) {
    if (!node('tools/rb-cosmetics.mjs')) console.warn('头像和立绘索引生成失败');
  }
  const result = inspect(ROOT, current.tables);
  if (!ready(result)) {
    printStatus(result, console.error);
    throw Error('开服文件不完整，请补齐四份数据表和本地素材后重新运行 npm run setup');
  }
  log('卫戍协议：拉锯战 开服文件就绪');
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { process.exitCode = await setup(parseArgs(process.argv.slice(2))); }
  catch (error) { console.error('[setup]', error.message); process.exitCode = 1; }
}
