import { h } from '../../vendor/preact.module.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import htm from '../../vendor/htm.module.js';
import { t } from '../../../shared/i18n.js';
import { openCover, refreshCover } from './cover.js';

export function hFresh(type, props, ...children) {
  if (this && typeof this === 'object') this[0] = 3;
  return h(type, props, ...children);
}

export const html = htm.bind(hFresh);

const cx = (...parts) => parts.flat().filter(Boolean).join(' ');

export const ICONS = {
  check: { d: 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z' },
  close: { d: 'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z' },
  exit: { d: 'M20 3H10v2h8v14h-8v2h10zM8.4 7.4 7 6l-6 6 6 6 1.4-1.4L4.8 13H15v-2H4.8z' },
  crown: { d: 'M3 7l4.6 4.2L12 4l4.4 7.2L21 7l-1.8 10H4.8zM5 19h14v2H5z' },
  robot: { d: 'M11 2h2v3h4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h4zM8.5 9.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zm7 0a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zM9 15v1.6h6V15zM1 10h2v5H1zm20 0h2v5h-2z', eo: true },
  copy: { d: 'M8 3h11v13h-2V5H8zM5 7h10v14H5zm2 2v10h6V9z', eo: true },
  link: { d: 'M9 7H6.5a5 5 0 0 0 0 10H9v-2H6.5a3 3 0 0 1 0-6H9zm6 0h2.5a5 5 0 0 1 0 10H15v-2h2.5a3 3 0 0 0 0-6H15zM8 11h8v2H8z' },
  plus: { d: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z' },
  minus: { d: 'M4 11h16v2H4z' },
  user: { d: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 7 0 0 1 16 0z' },
  users: { d: 'M9 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM2 20a7 6.5 0 0 1 14 0zM16.5 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm.9 8.1A6.5 6 0 0 1 22.5 20H18a8.6 8 0 0 0-2.4-6.1 6 6 0 0 1 1.8-.8z' },
  rook: { d: 'M5 3h3v2h2V3h4v2h2V3h3v5l-2 2v7l2 2v2H5v-2l2-2v-7L5 8z' },
  signal: { d: 'M2 17h3v4H2zm6-4h3v8H8zm6-4h3v12h-3zm6-4h3v16h-3z' },
  // 统计 (the stats page's entry): three columns on a baseline — apart from `signal`, the ping bars
  chart: { d: 'M4 12h4v7H4zm6-6h4v13h-4zm6 3h4v10h-4zM3 20h18v2H3z' },
  refresh: { d: 'M12 4a8 8 0 0 1 7.4 5H17v2h6V5h-2v2.3A10 10 0 0 0 2 12h2a8 8 0 0 1 8-8zm0 16a8 8 0 0 1-7.4-5H7v-2H1v6h2v-2.3A10 10 0 0 0 22 12h-2a8 8 0 0 1-8 8z' },
  snow: { d: 'M11 2h2v4.2l2.3-2.3 1.4 1.4-3.7 3.7v2h2l3.7-3.7 1.4 1.4-2.3 2.3H22v2h-4.2l2.3 2.3-1.4 1.4-3.7-3.7h-2v2l3.7 3.7-1.4 1.4-2.3-2.3V22h-2v-4.2l-2.3 2.3-1.4-1.4 3.7-3.7v-2H9l-3.7 3.7-1.4-1.4L6.2 13H2v-2h4.2L3.9 8.7l1.4-1.4L9 11h2V9L7.3 5.3l1.4-1.4L11 6.2z' },
  chevronRight: { d: 'M8.6 5 7.2 6.4 12.8 12l-5.6 5.6L8.6 19l7-7z' },
  chevronLeft: { d: 'M15.4 5l1.4 1.4-5.6 5.6 5.6 5.6-1.4 1.4-7-7z' },
  lock: { eo: true, d: 'M6 10V7a6 6 0 1 1 12 0v3h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm2 0h8V7a4 4 0 1 0-8 0zm3 6.7V19h2v-2.3a2 2 0 1 0-2 0' },
  chevrons: { d: 'M5.6 5 4.2 6.4 9.8 12l-5.6 5.6L5.6 19l7-7zm7 0-1.4 1.4 5.6 5.6-5.6 5.6 1.4 1.4 7-7z' },
  hourglass: { d: 'M6 2h12v2h-1v3.5L13.5 12l3.5 4.5V20h1v2H6v-2h1v-3.5l3.5-4.5L7 7.5V4H6zm3 2v2.8l3 3.9 3-3.9V4zm0 16h6v-2.8l-3-3.9-3 3.9z', eo: true },
  dots: { d: 'M5 10.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z' },
  key: { d: 'M14.5 3a6.5 6.5 0 1 1-2.6 12.5l-1.1 1.1H9v2H7v2H3v-3.6l5.5-5.5A6.5 6.5 0 0 1 14.5 3zm1.5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', eo: true },
  search: { d: 'M10 3a7 7 0 0 1 5.6 11.2l5.6 5.6-1.4 1.4-5.6-5.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', eo: true },
  info: { d: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1 8v7h2v-7zm0-3v2h2V7z', eo: true },
  warn: { d: 'M12 2 1 21h22zm-1 7v6h2V9zm0 7.5v2h2v-2z', eo: true },
  play: { d: 'M7 4v16l13-8z' },
  mic: { d: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21H8v2h8v-2h-3v-3.1A7 7 0 0 0 19 11z' },
  edit: { d: 'M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7.1a1 1 0 0 0 0-1.4l-2.4-2.4a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z' },
  sword: { d: 'M20 3h1v4L10.4 17.6l1.4 1.4-1.4 1.4-2.1-2.1-3.5 3.5-1.4-1.4 3.5-3.5L4.8 14.8l1.4-1.4 1.4 1.4L18 4z' },
  shield: { d: 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z' },
  wifiOff: { d: 'M2 17h3v4H2zm6-4h3v8H8zm6-4h3v12h-3zm6-4h3v16h-3zM2.4 1 23 21.6 21.6 23 1 2.4z' },
  expand: { d: 'M3 3h7v2H5v5H3zm11 0h7v7h-2V5h-5zM3 14h2v5h5v2H3zm16 0h2v7h-7v-2h5z' },
  collapse: { d: 'M8 3h2v7H3V8h5zm6 0h2v5h5v2h-7zM3 14h7v7H8v-5H3zm11 0h7v2h-5v5h-2z' },
  // 添加到桌面 (add to home screen): a house outline with a + inside
  homePlus: { d: 'M12 2 22 10.5V21H2V10.5zm0 2.6-8 6.8V19h16v-7.6zM11 10h2v2.5h2.5v2H13V17h-2v-2.5H8.5v-2H11z', eo: true },
  rotate: { d: 'M7 2h8a2 2 0 0 1 2 2v7h-2V4H7v16h4v2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm8 12h5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zm0 2v4h5v-4z', eo: true },
  book: { d: 'M2 4h7.5A3.5 3.5 0 0 1 12 5.1 3.5 3.5 0 0 1 14.5 4H22v16h-7.5a1.5 1.5 0 0 0-1.5 1.5h-2A1.5 1.5 0 0 0 9.5 20H2zm2 2v12h5.5c.5 0 1 .1 1.5.3V7.5A1.5 1.5 0 0 0 9.5 6zm10.5 0A1.5 1.5 0 0 0 13 7.5v10.8c.5-.2 1-.3 1.5-.3H20V6z', eo: true },
  // 观战 (spectator seats; the same eye as gameComponents.js GIcon 'eye')
  eye: { d: 'M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z', eo: true },
  // 大厅背景与音乐 (ui/lobbyMedia.js): a framed picture (ridges and a sun) and a beamed pair of notes
  image: { d: 'M3 4h18v16H3zM5 6v9.6l4-4.6 3.5 4 2.5-3 4 4.4V6zM16 7.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z', eo: true },
  music: { d: 'M18 3h2v13h-2zM8 5.4h2V18H8zM8 5.4 20 3v3L8 8.4zM14 16a3 3 0 1 1 6 0 3 3 0 1 1-6 0zM4 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0z' },
};

export function Icon({ name, size, class: cls, title }) {
  const ic = ICONS[name];
  if (!ic) return null;
  return html`<svg class=${cx('icon', cls)} viewBox="0 0 24 24" width=${size || '1em'} height=${size || '1em'}
    aria-hidden=${title ? undefined : 'true'} role=${title ? 'img' : undefined} focusable="false">
    ${title ? html`<title>${title}</title>` : null}
    <path d=${ic.d} fill-rule=${ic.eo ? 'evenodd' : undefined} />
  </svg>`;
}

export function MicroLabel({ children, class: cls, tone }) {
  return html`<span class=${cx('micro', tone && `micro--${tone}`, cls)}>${children}</span>`;
}

export function Button({
  variant = 'secondary', size = 'md', icon, iconRight, loading = false, disabled = false, block = false,
  square = false, active = false, onClick, type = 'button', title, class: cls, children, ...rest
}) {
  const isDisabled = disabled || loading;
  return html`<button type=${type} title=${title}
    class=${cx('btn', `btn--${variant}`, `btn--${size}`, block && 'btn--block', square && 'btn--square',
      active && 'is-active', loading && 'is-loading', cls)}
    disabled=${isDisabled} aria-busy=${loading ? 'true' : undefined} aria-pressed=${active ? 'true' : undefined}
    onClick=${(e) => { if (!isDisabled && onClick) onClick(e); }} ...${rest}>
    ${icon ? html`<${Icon} name=${icon} class="btn__icon" />` : null}
    ${children != null && children !== false ? html`<span class="btn__label">${children}</span>` : null}
    ${iconRight ? html`<${Icon} name=${iconRight} class="btn__icon btn__icon--right" />` : null}
    ${loading ? html`<span class="btn__busy" aria-hidden="true"></span>` : null}
  </button>`;
}

const modalStack = [];

const NOT_TYPED = ['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image', 'hidden'];

export const textEntry = (el) => !!el && /** @type {any} */ (el).readOnly !== true
  && (/** @type {any} */ (el).isContentEditable === true || el.tagName === 'TEXTAREA'
    || (el.tagName === 'INPUT' && !NOT_TYPED.includes(String(el.getAttribute('type') || 'text').toLowerCase())));

export function useModalFocus(open, onClose, boxRef, { cover = 'dim', restore } = {}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    if (!open) return undefined;
    const token = {};
    modalStack.push(token);
    // the focus is read before the overlay covers anything (a covered opener loses it), and given back only after
    // the overlay is gone (a covered opener cannot take it)
    const prevFocus = typeof document !== 'undefined' ? document.activeElement : null;
    const uncover = openCover(cover, boxRef);
    const box = boxRef.current;
    // The independent guide can open above SettingsModal (its z-index is higher than --z-modal).
    const topmost = () => modalStack[modalStack.length - 1] === token && !document.querySelector('.guide');
    const available = (el) => !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0
      && getComputedStyle(el).visibility !== 'hidden';
    const tabbable = () => [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex], summary')]
      .filter((el) => el.tabIndex >= 0 && available(el));
    // a text field never takes the focus by itself: on a phone or tablet that opens the on-screen keyboard over a dialog the
    // player came to read (the owner, 2026-12-03: 「移动端设备进设置会直接弹出输入法往搜索框输入」 — 设置's search box was
    // its first control). The dialog itself takes it then; Tab still reaches the field, and `data-autofocus` marks a field
    // that should take it (TextField `modalFocus`: a dialog whose purpose is typing).
    const focusFirst = () => {
      const el = tabbable()[0];
      (el && !textEntry(el) ? el : box).focus();
    };
    const onKey = (e) => {
      if (!topmost()) return;
      if (e.key === 'Escape' && closeRef.current) {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === 'Tab') {
        const els = tabbable();
        const first = els[0] || box, last = els[els.length - 1] || box;
        if (!els.includes(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    const onFocus = (e) => {
      if (topmost() && !box.contains(e.target)) focusFirst();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('focusin', onFocus);
    const autofocus = box.querySelector('input[data-autofocus]') || box.querySelector('[data-autofocus]');
    if (topmost()) {
      if (autofocus && available(autofocus)) {
        autofocus.focus();
        if (autofocus.hasAttribute('data-select')) autofocus.select();
      }
      else focusFirst();
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('focusin', onFocus);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
      uncover();
      if (restore) restore();
      else prevFocus?.focus?.();
    };
  }, [open]);
  // the overlay's element may be replaced while it is open: the cover follows it
  useLayoutEffect(() => { if (open) refreshCover(); });
}

export function Modal({ open, title, micro, tone = 'mint', onClose, actions, width, closeOnBackdrop = true, closeX = false, closeTestId, class: cls, veilClass, cover = 'dim', children }) {
  const boxRef = useRef(null);
  useModalFocus(open, onClose, boxRef, { cover });
  if (!open) return null;
  // `.modal__x`, the close in the box's top-right corner: shown when `closeX` (the dialog closes there and has no 关闭 in its
  // footer), and in a match whose theme frame draws its own ✕ there, on that ✕ for every closable dialog (ui-theme.css, §37.457)
  return html`<div class=${cx('modal', veilClass)} role="presentation"
      onMouseDown=${(e) => { if (closeOnBackdrop && e.target === e.currentTarget && onClose) onClose(); }}>
    <div ref=${boxRef} class=${cx('modal__box', 'brackets', `modal__box--${tone}`, closeX && onClose && 'has-x', cls)} role="dialog" aria-modal="true" tabindex="-1"
         style=${width ? `width:${width}` : undefined}>
      <div class="modal__stripe" aria-hidden="true"></div>
      ${onClose ? html`<button type="button" class="modal__x" aria-label=${t('关闭')} title=${t('关闭')} data-testid=${closeTestId || undefined}
        data-autofocus=${closeX ? '' : undefined} onClick=${() => onClose()}><${Icon} name="close" /></button>` : null}
      ${title || micro ? html`<header class="modal__head">
        ${micro ? html`<${MicroLabel}>${micro}<//>` : null}
        ${title ? html`<h2 class="modal__title">${title}</h2>` : null}
      </header>` : null}
      <div class="modal__body">${children}</div>
      ${actions ? html`<footer class="modal__actions">${actions}</footer>` : null}
    </div>
  </div>`;
}

export function Spinner({ size = 'md', label, tone = 'mint', class: cls }) {
  return html`<span class=${cx('spinner', `spinner--${size}`, `spinner--${tone}`, cls)} role="status">
    <svg viewBox="0 0 50 50" aria-hidden="true">
      <polygon class="spinner__track" points="25,3 44,14 44,36 25,47 6,36 6,14" />
      <polygon class="spinner__arc" points="25,3 44,14 44,36 25,47 6,36 6,14" />
    </svg>
    ${label ? html`<span class="spinner__label">${label}</span>` : html`<span class="sr-only">${t('加载中')}</span>`}
  </span>`;
}

const SEAT_HUES = [162, 196, 38, 280];

export function AvatarFrame({ name = '', src, size = 'md', seat = 0, host, bot, self, ready, offline, dead, empty, class: cls }) {
  const [badSrc, setBadSrc] = useState(null);
  const imgOk = !!src && badSrc !== src;
  const hue = SEAT_HUES[((seat | 0) % 4 + 4) % 4];
  const glyph = [...(name || '').trim()][0] || '?';
  return html`<div class=${cx('avatar', `avatar--${size}`, 'brackets', host && 'is-host', bot && 'is-bot', self && 'is-self',
      ready && 'is-ready', offline && 'is-offline', dead && 'is-dead', empty && 'is-empty', cls)} style=${`--seat-hue:${hue}`}>
    <div class="avatar__img">
      ${empty ? html`<${Icon} name="plus" class="avatar__empty" />`
        : imgOk ? html`<img src=${src} alt="" draggable=${false} onError=${() => setBadSrc(src)} />`
        : bot ? html`<${Icon} name="robot" class="avatar__bot" />`
        : html`<span class="avatar__glyph">${glyph}</span>`}
    </div>
    ${host ? html`<span class="avatar__badge avatar__badge--host" title=${t('创建者')}><${Icon} name="crown" /></span>` : null}
    ${self ? html`<span class="avatar__badge avatar__badge--self" title=${t('你')}><${Icon} name="user" /></span>` : null}
    ${bot && !empty ? html`<span class="avatar__tag">AI</span>` : null}
  </div>`;
}

export function doctorNo(id) {
  let h = 2166136261;
  for (const ch of String(id ?? '')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return String(h % 10000).padStart(4, '0');
}

let measureCanvas = null;

export function placeholderFits(input, text) {
  try {
    let st = null;
    try { st = getComputedStyle(input, '::placeholder'); } catch { st = null; }
    if (!st?.fontSize) st = getComputedStyle(input);
    measureCanvas ||= document.createElement('canvas');
    const ctx = measureCanvas.getContext('2d');
    if (!ctx) return true;
    ctx.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    const width = ctx.measureText(text).width + (parseFloat(st.letterSpacing) || 0) * [...text].length;
    const cs = getComputedStyle(input);
    return width <= input.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
  } catch { return true; }
}

export function TextField({ label, micro, value, onInput, onEnter, placeholder, placeholderShort, maxLength, transform, autoFocus, disabled, size = 'md', icon, class: cls, inputRef, name, hint, invalid, describedBy, selectOnFocus, ariaLabel, modalFocus = false }) {
  const localRef = useRef(null);
  const ref = inputRef || localRef;
  const composing = useRef(false);
  useEffect(() => {
    if (autoFocus) setTimeout(() => ref.current?.focus(), 60);
  }, []);
  const [phShort, setPhShort] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!placeholderShort || !placeholder || !el) { setPhShort(false); return undefined; }
    let live = true;
    const check = () => { if (live) setPhShort(!placeholderFits(el, placeholder)); };
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    const fonts = globalThis.document?.fonts;
    fonts?.addEventListener?.('loadingdone', check);
    return () => { live = false; ro?.disconnect(); fonts?.removeEventListener?.('loadingdone', check); };
  }, [placeholder, placeholderShort]);
  const handle = (e) => {
    let v = e.currentTarget.value;
    if (!composing.current && transform) {
      const t = transform(v);
      if (t !== v) { v = t; e.currentTarget.value = t; }
    }
    onInput?.(v);
  };
  const id = useMemo(() => `tf-${Math.random().toString(36).slice(2, 8)}`, []);
  return html`<label class=${cx('field', `field--${size}`, disabled && 'is-disabled', invalid && 'is-invalid', cls)} for=${id}>
    ${label || micro ? html`<span class="field__label">${label}${micro ? html`<span class="micro">${micro}</span>` : null}</span>` : null}
    <span class="field__box brackets">
      ${icon ? html`<${Icon} name=${icon} class="field__icon" />` : null}
      <input id=${id} ref=${ref} class="field__input" name=${name} value=${value} placeholder=${phShort && placeholderShort ? placeholderShort : placeholder}
        maxLength=${maxLength} disabled=${disabled} autocomplete="off" spellcheck=${false}
        aria-invalid=${invalid} aria-describedby=${describedBy} data-select=${selectOnFocus ? '' : undefined}
        aria-label=${ariaLabel} data-autofocus=${modalFocus ? '' : undefined}
        onInput=${handle}
        oncompositionstart=${() => { composing.current = true; }}
        oncompositionend=${(e) => { composing.current = false; handle(e); }}
        onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing && !composing.current) onEnter?.(e); }} />
    </span>
    ${hint ? html`<span class="field__hint">${hint}</span>` : null}
  </label>`;
}
