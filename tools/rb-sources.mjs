import fs from 'node:fs';
import { KITS, STATS_ONLY } from '../server/sim/content/enemies.js';
import { BOSS_KITS } from '../server/sim/content/bosses.js';
import { REGULATION_KITS } from '../server/sim/content/enemies/regulation.js';
import { REGULATION_BOSS_KITS } from '../server/sim/content/regulation-bosses.js';

// Prefer default records. Historical versions fill gaps without overriding active stats.
export const originals = {};
export const edition = {};
function load(path, version) {
  const records = JSON.parse(fs.readFileSync(path, 'utf8'));
  for (const [id, record] of Object.entries(records)) {
    if (!id.startsWith('enemy_') || originals[id]) continue;
    originals[id] = record;
    edition[id] = version;
  }
}
load('data/enemies.json', '默认');
for (const version of fs.readdirSync('data/versions').sort().reverse()) {
  const path = 'data/versions/' + version + '/enemies.json';
  if (fs.existsSync(path)) load(path, version);
}
export const enemyKits = { ...REGULATION_KITS, ...KITS };
export const bossKits = { ...REGULATION_BOSS_KITS, ...BOSS_KITS };
export function sourceType(id) {
  if (enemyKits[id] || bossKits[id]) return '专属逻辑';
  if (STATS_ONLY[id]) return '基础属性';
  return originals[id] ? '仅登记' : '未登记';
}
