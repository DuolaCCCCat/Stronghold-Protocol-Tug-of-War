import { useEffect, useState } from '../../vendor/hooks.module.js';
import { DEFAULT_LANG, normalizeLang, getLang, setLang, onLangChange, addMessages, t, registerLangs, getLangs, langInfo, langChain, onLangsChange, setI18nWarn, checkTranslation } from '../../../shared/i18n.js';
import { canonicalLang, computeChain, scriptOf } from '../../../shared/i18nPacks.js';
import { PACKS_URL, PACK_INDEX_FILE, readPackIndex, langMetaOf } from '../../../shared/packs.js';
import { DEV_BUILD } from '../../../shared/constants.js';
import { loadPref, savePref } from '../store.js';
import { html } from './components.js';
import { ComboBox } from './comboBox.js';

const SWITCH_LABEL = 'Language / 语言';

const PREF_KEY = 'lang';

const BOOT_WAIT_MS = 2500;

export const SEGMENTED_MAX = 5;

const uiLoads = new Map();

let indexLoad = null;

let indexOk = false;

let langRequest = 0;

const INDEX_URL = `${PACKS_URL}${PACK_INDEX_FILE}`;

const defaultFetch = (...a) => globalThis.fetch(...a);

export function loadLangIndex(doFetch = defaultFetch) {
  if (indexLoad) return indexLoad;
  indexLoad = (async () => {
    try {
      const res = await doFetch(INDEX_URL, { cache: 'no-cache' });
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '???'}`);
      registerLangs(readPackIndex(await res.json(), 'lang').map(langMetaOf));
      indexOk = true;
      return true;
    } catch (err) {
      console.warn(`[i18n] ${INDEX_URL} unavailable (${err?.message || err}); the menu offers Chinese and the stored language`);
      return false;
    }
  })();
  return indexLoad;
}

export function loadUiMessages(lang, doFetch = defaultFetch) {
  if (lang === DEFAULT_LANG) return Promise.resolve(true);
  if (uiLoads.has(lang)) return uiLoads.get(lang);
  const url = langInfo(lang)?.ui || `/i18n/${lang}.json`;
  const p = (async () => {
    try {
      const res = await doFetch(url, { cache: 'no-cache' });
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '???'}`);
      addMessages(lang, await res.json());
      const overlay = langInfo(lang)?.uiOverlay;
      if (overlay) {
        try {
          const extra = await doFetch(overlay, { cache: 'no-cache' });
          if (!extra?.ok) throw new Error('language overlay unavailable');
          // [ASSUMED] Invalid overlay strings retain the built-in translation, including placeholder failures.
          const strings = Object.fromEntries(Object.entries(await extra.json()).filter(([k, v]) =>
            !k.startsWith('_') && typeof v === 'string' && v && checkTranslation(k.includes('::') ? k.slice(k.indexOf('::') + 2) : k, v).ok));
          addMessages(lang, strings);
        } catch (err) { console.warn(`[i18n] ${overlay} unavailable (${err?.message || err}); using built-in strings`); }
      }
      return true;
    } catch (err) {
      console.warn(`[i18n] ${url} unavailable (${err?.message || err}); the interface stays as it is`);
      uiLoads.delete(lang);
      return false;
    }
  })();
  uiLoads.set(lang, p);
  return p;
}

export async function loadLangChain(lang, doFetch = defaultFetch) {
  if (lang === DEFAULT_LANG) return true;
  if (!(await loadUiMessages(lang, doFetch))) return false;
  // without the index, the chain's codes are not registered yet: try them by the pack's own `_meta`
  const chain = indexOk ? langChain(lang) : computeChain(lang, (c) => langInfo(c), () => true);
  await Promise.all(chain.filter((c) => c !== lang).map((c) => loadUiMessages(c, doFetch)));
  return true;
}

export function initialLang(search = globalThis.location?.search || '', load = loadPref, { tentative = false } = {}) {
  const pick = (v) => normalizeLang(v) || (tentative ? canonicalLang(v) : null);
  let fromUrl = null;
  try { fromUrl = pick(new URLSearchParams(search).get('lang')); } catch { /* ignore */ }
  if (fromUrl) return { lang: fromUrl, fromUrl: true };
  let stored = null;
  try { stored = pick(load(PREF_KEY, null)); } catch { /* ignore */ }
  return { lang: stored || DEFAULT_LANG, fromUrl: false };
}

function stripLangParam() {
  try {
    const url = new URL(globalThis.location.href);
    if (!url.searchParams.has('lang')) return;
    url.searchParams.delete('lang');
    globalThis.history?.replaceState(globalThis.history.state, '', url.pathname + (url.search || '') + url.hash);
  } catch { /* ignore */ }
}

export const htmlLang = (code) => (code === DEFAULT_LANG ? 'zh-CN' : code);

function applyDocument(lang) {
  const doc = globalThis.document;
  if (!doc) return;
  doc.documentElement.lang = htmlLang(lang);
  doc.documentElement.dataset.lang = lang;
  doc.documentElement.dataset.script = scriptOf(t('卫戍协议：拉锯战'));
  doc.title = t('卫戍协议：拉锯战');

}

function isDevPage() {
  if (DEV_BUILD) return true;
  try {
    const h = String(globalThis.location?.hostname || '');
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
  } catch { return false; }
}

let wired = false;

function wire() {
  if (wired) return;
  wired = true;
  onLangChange((lang) => { applyDocument(lang); });
  if (isDevPage()) {
    setI18nWarn(({ lang, key, problems }) => console.warn(`[i18n] ${lang}: the translation of "${key}" is skipped (${problems.join('; ')}); the next language of the chain shows`));
  }
}

function applyLang(lang) {
  setLang(lang);

}

export async function initLang() {
  const request = ++langRequest;
  wire();
  applyDocument(getLang());
  const TIMEOUT = Symbol('timeout');
  const boot = (async () => {
    const listed = await loadLangIndex();
    const { lang, fromUrl } = initialLang(undefined, undefined, { tentative: !listed });
    if (fromUrl) stripLangParam();
    if (request !== langRequest) return null;
    if (fromUrl) savePref(PREF_KEY, lang);
    if (lang === DEFAULT_LANG) return null;
    return (await loadLangChain(lang)) ? lang : null;
  })();
  const got = await Promise.race([boot, new Promise((r) => setTimeout(() => r(TIMEOUT), BOOT_WAIT_MS))]);
  if (got === TIMEOUT) {
    boot.then((lang) => { if (request === langRequest && lang && normalizeLang(loadPref(PREF_KEY, null)) === lang) applyLang(lang); });
  } else if (request === langRequest && got) applyLang(got);
  return getLang();
}

export async function switchLang(lang) {
  const request = ++langRequest;
  wire();
  const want = normalizeLang(lang) || DEFAULT_LANG;
  savePref(PREF_KEY, want);
  if (want !== DEFAULT_LANG && !(await loadLangChain(want))) return getLang();
  if (request !== langRequest) return getLang();
  applyLang(want);
  return getLang();
}

export function useLang() {
  const [lang, setState] = useState(getLang);
  useEffect(() => {
    setState(getLang());
    return onLangChange((l) => setState(l));
  }, []);
  return lang;
}

export function useLangs() {
  const [list, setList] = useState(getLangs);
  useEffect(() => {
    setList(getLangs());
    return onLangsChange(() => setList(getLangs()));
  }, []);
  return list;
}

export function langMenuModel(langs, current) {
  const items = (Array.isArray(langs) ? langs : []).filter(Boolean).map((m) => ({
    code: m.code,
    label: m.name || m.code,
    title: m.englishName && m.englishName !== m.name ? m.englishName : '',
    htmlLang: htmlLang(m.code),
    on: m.code === current,
  }));
  return { kind: items.length > SEGMENTED_MAX ? 'select' : 'buttons', items };
}

export function LangToggle({ class: cls }) {
  const lang = useLang();
  const menu = langMenuModel(useLangs(), lang);
  const pick = async (code, select = null) => {
    if (!code) return;
    const switched = switchLang(code);
    const request = langRequest;
    await switched;
    // A failed current request keeps the displayed language; stale requests must not reset a newer pending pick.
    if (select && request === langRequest) select.value = getLang();
  };
  if (menu.kind === 'select') {
    // Controlled by the applied language. A pack that fails to load never moves `lang`, so the
    // shown value snaps back without writing a native select (the old select.value reset).
    return html`<${ComboBox} class=${`lang-toggle lang-select${cls ? ` ${cls}` : ''}`} testId="lang-toggle" label=${SWITCH_LABEL} value=${lang}
      options=${menu.items.map((it) => ({ value: it.code, label: it.label, lang: it.htmlLang, title: it.title, dataLang: it.code }))}
      onChange=${(e) => pick(e.currentTarget.value)} />`;
  }
  return html`<div class=${`set-seg lang-toggle${cls ? ` ${cls}` : ''}`} role="radiogroup" aria-label=${SWITCH_LABEL} data-testid="lang-toggle">
    ${menu.items.map((it) => html`<button key=${it.code} type="button" role="radio" lang=${it.htmlLang} aria-checked=${it.on ? 'true' : 'false'}
      class=${it.on ? 'is-on' : ''} data-lang=${it.code} title=${it.title || undefined} onClick=${() => pick(it.code)}>${it.label}</button>`)}
  </div>`;
}
