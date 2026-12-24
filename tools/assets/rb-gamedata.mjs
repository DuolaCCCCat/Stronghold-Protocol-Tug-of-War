import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ROOT, linked } from '../deploy-paths.mjs';
import { cachedJson } from './cache.mjs';
import { restartForEnvProxy } from './env-proxy.mjs';
import { MirrorPolicy } from './network.mjs';
import { RAW } from './sources.mjs';

export const TABLES = [
  'excel/character_table.json',
  'excel/skill_table.json',
  'excel/enemy_handbook_table.json',
  'levels/enemydata/enemy_database.json',
];
const cache = '.cache/gamedata/';

function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('需要 JSON 数据表');
}

export function missingTables(root = ROOT) {
  return TABLES.filter(file => {
    try {
      validate(JSON.parse(readFileSync(join(root, cache, file), 'utf8')));
      return false;
    } catch {
      return true;
    }
  });
}

export async function ensureTables({ root = ROOT, check = false, source = process.env.SP_ASSET_SOURCE || 'direct',
  proxyPrefix = process.env.SP_GITHUB_PROXY, fetchImpl, log = console.log } = {}) {
  const missing = missingTables(root);
  log('RB 数据表 ' + (TABLES.length - missing.length) + '/' + TABLES.length);
  if (!missing.length || check) return missing;
  const mirrorPolicy = new MirrorPolicy({ source, proxyPrefix, log });
  const failed = [];
  for (const file of missing) {
    try {
      if (linked(root, cache + file)) throw Error('只读目录联接，跳过下载');
      await cachedJson({ cacheFile: join(root, cache, file), url: RAW.gamedata + file,
        mirrorPolicy, fetchImpl, log, validate, maxBytes: 128 * 1024 * 1024 });
    } catch (error) {
      log(file + ' ' + error.message);
      failed.push(file);
    }
  }
  return failed;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, 'asset-source': { type: 'string' } } });
  if (values.check || !missingTables().length || !restartForEnvProxy()) {
    const missing = await ensureTables({ check: values.check, source: values['asset-source'] });
    if (missing.length) {
      console.error('缺失或损坏：' + missing.join(', '));
      process.exitCode = 1;
    }
  }
}
