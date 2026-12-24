import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPackIndex, normalizeManifest, packIndexEntry } from '../shared/packs.js';
import { countStrings } from '../shared/i18nPacks.js';

export const LANG_DIR = 'i18n';

export function scanPacks({ publicDir }) {
  const packs = [], skipped = [], warnings = [], entries = [];
  for (const file of readdirSync(join(publicDir, LANG_DIR)).sort()) {
    if (!file.endsWith('.json')) continue;
    const lang = file.slice(0, -5);
    const abs = join(publicDir, LANG_DIR, file);
    const where = 'public/i18n/' + file;
    const json = JSON.parse(readFileSync(abs, 'utf8'));
    const result = normalizeManifest(json._meta, { id: lang, lang, type: 'lang', folder: false });
    for (const warning of result.warnings) warnings.push({ where, warning });
    if (!result.manifest) {
      skipped.push({ where, problems: result.problems });
      continue;
    }
    const { manifest } = result;
    packs.push({ type: 'lang', layout: 'file', manifest, files: { ui: { abs } }, where });
    entries.push(packIndexEntry(manifest, { files: { ui: '/i18n/' + file }, strings: countStrings(json) }));
  }
  return { packs, skipped, warnings, index: buildPackIndex(entries) };
}
