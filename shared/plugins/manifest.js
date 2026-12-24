import { APP_VERSION } from '../constants.js';
import { SOURCE_LANG, canonicalLang, isLangCode, languageName, langFields } from '../i18nPacks.js';
import { issueList } from './errors.js';

export const PACK_TYPES = Object.freeze({
  lang: Object.freeze({
    status: 'supported', live: true, summary: 'a language: UI strings and, optionally, game texts', class: 'lang',
    files: Object.freeze({ ui: Object.freeze({ required: true, ext: ['.json'] }), data: Object.freeze({ ext: ['.json'] }) }),
  }),
  assets: Object.freeze({ status: 'planned', summary: 'art, audio and font replacements, client side', class: 'cosmetic' }),
  data: Object.freeze({ status: 'planned', summary: 'data patches the server applies at start', class: 'content' }),
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '');

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const short = (v) => {
  try { return String(JSON.stringify(typeof v === 'string' && v.length > 40 ? v.slice(0, 40) : v)).slice(0, 40); } catch { return Array.isArray(v) ? '[…]' : v && typeof v === 'object' ? '{…}' : typeof v; }
};

export const isPackId = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);

export const isPackPath = (rel) => typeof rel === 'string' && rel.length <= 200 && /^[A-Za-z0-9._ -]+(?:\/[A-Za-z0-9._ -]+)*$/.test(rel)
  && rel.split('/').every((s) => s.trim() === s && s && !s.startsWith('.'));

export const extOf = (rel) => { const m = /\.[A-Za-z0-9]+$/.exec(rel); return m ? m[0].toLowerCase() : ''; };

const versionCore = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function bounds(c) {
  if (c === '*' || c === 'x') return [];
  const m = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(c);
  if (!m) return null;
  const [, op = '', a, b, d] = m;
  const wild = (s) => s === undefined || /^[xX*]$/.test(s);
  const M = Number(a);
  const N = wild(b) ? 0 : Number(b);
  const P = wild(d) ? 0 : Number(d);
  const partial = wild(b) ? 1 : wild(d) ? 2 : 3; // how many parts were given
  const lo = [M, N, P];
  if (op === '^') return [['>=', lo], ['<', M > 0 ? [M + 1, 0, 0] : partial >= 2 ? [0, N + 1, 0] : [1, 0, 0]]];
  if (op === '~') return [['>=', lo], ['<', partial >= 2 ? [M, N + 1, 0] : [M + 1, 0, 0]]];
  if (op === '' || op === '=') {
    if (partial === 3) return [['=', lo]];
    return [['>=', lo], ['<', partial === 2 ? [M, N + 1, 0] : [M + 1, 0, 0]]];
  }
  return [[op, lo]];
}

export function isVersionRange(range) {
  const r = String(range ?? '').trim();
  if (!r) return true;
  return r.split('||').every((alt) => alt.trim().split(/\s+/).every((c) => bounds(c) !== null));
}

export function appVersionMatches(range, version = APP_VERSION) {
  const v = versionCore(version);
  const r = String(range ?? '').trim();
  if (!v || !r || !isVersionRange(r)) return true;
  return r.split('||').some((alt) => alt.trim().split(/\s+/).every((c) => bounds(c).every(([op, b]) => {
    const d = cmp(v, b);
    return op === '>=' ? d >= 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : op === '<' ? d < 0 : d === 0;
  })));
}

export const APP_ALSO_RUNS = Object.freeze({ '0.4': Object.freeze(['0.3.9999']) });

export function appCompatible(range, version = APP_VERSION) {
  if (appVersionMatches(range, version)) return true;
  const line = /^(\d+)\.(\d+)\./.exec(String(version ?? ''));
  const also = line ? APP_ALSO_RUNS[`${line[1]}.${line[2]}`] : null;
  return !!also && also.some((v) => appVersionMatches(range, v));
}

const authorsOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((a) => str(a)).filter(Boolean).slice(0, 32);

function readLangFields(m, fileLang, out, list) {
  const code = fileLang || canonicalLang(m.lang);
  if (fileLang && m.lang !== undefined && canonicalLang(m.lang) !== fileLang) list.warning('PLUGIN_LANG', `"lang": "${m.lang}" is not its file's code ${fileLang}`, { at: ['lang'] });
  if (!code) list.problem('PLUGIN_LANG', m.lang === undefined ? 'no "lang" (the language code)' : `"lang": "${m.lang}" is not a language code`, { at: ['lang'] });
  else if (code === SOURCE_LANG) list.problem('PLUGIN_LANG', '"zh" is the source language (the msgids), never a pack', { at: ['lang'] });
  else {
    if (m.lang !== undefined && !isLangCode(m.lang) && !fileLang) list.warning('PLUGIN_LANG', `"lang": "${m.lang}" read as ${code}`, { at: ['lang'] });
    Object.assign(out, langFields(code, m));
    // anything but true reads as false: say so when another value was meant
    const mt = m.machineTranslated;
    if (mt !== undefined && typeof mt !== 'boolean') list.warning('PLUGIN_LANG', `"machineTranslated": ${short(mt)} is not true or false (read as false)`, { at: ['machineTranslated'] });
    out.name ||= languageName(code);
    out.englishName ||= languageName(code, 'en');
  }
}

function readFileRoles(m, what, folder, out, list, own = false) {
  const roles = PACK_TYPES.lang.files;
  const given = isObj(m.files) ? m.files : {};
  for (const [role, spec] of Object.entries(roles)) {
    const rel = given[role];
    const at = ['files', role];
    if (rel === undefined || rel === null || rel === '') { if (spec.required) list.problem('PLUGIN_LANG_FILES', `no "files.${role}"`, { at }); continue; }
    if (!isPackPath(rel)) list.problem('PLUGIN_LANG_FILES', `"files.${role}": "${rel}" is not a path inside the ${folder} folder`, { at });
    else if (!spec.ext.includes(extOf(rel))) list.problem('PLUGIN_LANG_FILES', `"files.${role}" must be a ${spec.ext.join(' / ')} file`, { at });
    else out.files[role] = rel;
  }
  for (const role of Object.keys(given)) if (own ? !has(roles, role) : !roles[role]) list.warning('PLUGIN_LANG_FILES', `"files.${role}" is not a role of ${what} (ignored)`, { at: ['files', role] });
}

export function readPackManifest(raw, ctx) {
  const list = issueList();
  if (raw !== undefined && !isObj(raw)) list.problem('PLUGIN_MANIFEST_SHAPE', 'the manifest is not a JSON object');
  const m = isObj(raw) ? /** @type {any} */ (raw) : {};
  const type = str(m.type, 20) || ctx.type || '';
  const kind = has(PACK_TYPES, type) ? PACK_TYPES[type] : null;
  if (!type) list.problem('PLUGIN_PACK', 'no "type"', { at: ['type'] });
  else if (!kind) list.problem('PLUGIN_PACK', `unknown type "${type}" (known: ${Object.keys(PACK_TYPES).join(', ')})`, { at: ['type'] });
  if (ctx.type && type !== ctx.type) list.problem('PLUGIN_PACK', `"type": "${type}" where a ${ctx.type} pack belongs`, { at: ['type'] });
  const id = ctx.id;
  if (!isPackId(id)) list.problem('PLUGIN_PACK', `"${id}" is not a pack id (letters, digits, . _ -)`, { id });
  if (m.id !== undefined && m.id !== id) list.warning('PLUGIN_ID_MISMATCH', `"id": "${m.id}" is not "${id}" (the folder or file name decides)`, { at: ['id'], id });
  const range = str(m.app, 60);
  const app = ctx.app ?? APP_VERSION;
  if (range && !isVersionRange(range)) list.warning('PLUGIN_APP', `"app": "${range}" is not a version range (">=0.2.0", "0.2.x" …)`, { at: ['app'], app });
  const compatible = appCompatible(range, app);
  if (!compatible) list.warning('PLUGIN_APP_MISMATCH', `made for app ${range}; this is ${app}`, { at: ['app'], range, app });
  const cls = kind ? kind.class : 'lang';
  /** @type {PluginManifest} */
  const out = {
    manifest: 1, id, class: cls, type, name: str(m.name, 60), englishName: str(m.englishName, 60), version: str(m.version, 40), app: range, compatible,
    authors: authorsOf(m.authors), credits: str(m.credits, 500), license: str(m.license, 100), files: {},
  };
  if (type === 'lang') readLangFields(m, ctx.lang, out, list);
  out.name ||= id;
  out.englishName ||= out.name;
  if (ctx.folder && kind && kind.files) readFileRoles(m, `a ${type} pack`, 'pack', out, list);
  return { manifest: list.problems.length ? null : out, problems: list.problems, warnings: list.warnings, issues: list.issues };
}
