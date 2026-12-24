import { html, useModalFocus } from '/js/ui/components.js';
import { useRef, useLayoutEffect } from '/vendor/hooks.module.js';
import { t } from '/shared/i18n.js';

// Capture before cover can make the opener inert. A table row delegates
// focus to its details button, including pointer clicks outside the button.
export function rememberDrawer(node, scroll, slot) {
  const target = node.matches('button') ? node : node.querySelector('button');
  const { scrollTop, scrollLeft } = scroll;
  return { slot, restore() {
    scroll.scrollTo(scrollLeft, scrollTop);
    const el = target?.isConnected && !target.disabled && target.getClientRects().length
      ? target : document.querySelector('.settle-head h1, .rb-hub h1');
    el?.focus({ preventScroll: true });
  } };
}

// The shell never unmounts during a reversal. CSS delays visibility only,
// so there is no stale transitionend or timeout that can tear it down.
export function RightDrawer({ open, close, origin, guide, title, children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (!open) return;
    const veil = ref.current.parentElement;
    const held = [...veil.parentElement.children].filter(el =>
      el !== veil && el instanceof HTMLElement && !el.inert && !el.matches('.modal'));
    for (const el of held) el.inert = true;
    return () => { for (const el of held) el.inert = false; };
  }, [open]);
  useModalFocus(open, close, ref, { restore: origin?.restore });
  return html`<div class=${guide ? 'modal rb-slide rb-drawer' : 'settle-overlay rb-drawer'}
    inert=${!open} aria-hidden=${!open} data-open=${!!open}
    onClick=${e => { if (open && e.target === e.currentTarget) close(); }}>
    <aside ref=${ref} class=${guide ? 'modal__box brackets modal__box--mint has-x rb-glass-modal rb-guide' : ''}
      role="dialog" aria-label=${title} aria-modal=${!!open} tabIndex="-1">
      ${guide && html`<button type="button" class="modal__x" onClick=${close} aria-label=${t('关闭')}>×</button>`}
      <div class=${guide ? 'modal__head' : 'settle-line'}>
        <b>${guide ? 'FIELD GUIDE' : 'COMBAT ANALYSIS'}　//　${title}</b>
        ${!guide && html`<button type="button" onClick=${close} aria-label=${t('关闭')}>×</button>`}
      </div>
      ${children}
    </aside>
  </div>`;
}
