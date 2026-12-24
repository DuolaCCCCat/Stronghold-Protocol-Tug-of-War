// One live anchor and one timer for both HUD clusters.
export function cardTooltip(root, blocked) {
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const tip = document.createElement('div');
  tip.id = 'rb-card-help';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  const group = '.cards, .rb-command-pod';
  const closest = (node, selector) => node?.closest?.(selector);
  const slot = node => closest(node, '.cardSlot[data-tip]');
  let anchor, pending, timer, described;
  function clear() {
    clearTimeout(timer);
    pending = null;
  }
  function hide() {
    clear();
    described?.removeAttribute('aria-describedby');
    described = anchor = null;
    tip.hidden = true;
  }
  function show(card, instant) {
    clear();
    if (!card.isConnected || blocked() || card.closest('[inert]')) return hide();
    described?.removeAttribute('aria-describedby');
    anchor = card;
    described = card.querySelector('button:enabled, [tabindex="0"]') || card;
    described.setAttribute('aria-describedby', tip.id);
    const rect = card.getBoundingClientRect();
    tip.dataset.instant = instant || !tip.hidden;
    tip.textContent = card.dataset.tip;
    tip.style.left = Math.max(8, Math.min(innerWidth - 8 - Math.min(360, innerWidth - 16), rect.left)) + 'px';
    tip.style.bottom = Math.max(8, innerHeight - rect.top + 8) + 'px';
    tip.hidden = false;
  }
  root.addEventListener('pointerover', e => {
    const card = slot(e.target);
    if (card && card === anchor) clear();
    if (!fine.matches || e.pointerType === 'touch' || e.buttons || !card || blocked() ||
        card === pending || card === anchor) return;
    clear();
    if (anchor) return show(card, true);
    pending = card;
    timer = setTimeout(() => show(card, false), 200);
  });
  root.addEventListener('pointerout', e => {
    if (e.pointerType === 'touch') return;
    if (slot(e.target) !== slot(e.relatedTarget)) clear();
    if (closest(e.target, group) && !closest(e.relatedTarget, group)) {
      if (anchor && e.relatedTarget && !e.buttons) {
        // The two independent clusters have a small transparent gutter.
        const a = root.querySelector('.cards')?.getBoundingClientRect();
        const b = root.querySelector('.rb-command-pod')?.getBoundingClientRect();
        if (a && b && e.clientX >= a.right && e.clientX <= b.left &&
            e.clientY >= Math.max(a.top, b.top) && e.clientY <= Math.min(a.bottom, b.bottom)) {
          timer = setTimeout(hide, 90);
          return;
        }
      }
      hide();
    }
  });
  root.addEventListener('focusin', e => {
    const card = slot(e.target);
    if (card) show(card, true);
  });
  root.addEventListener('focusout', hide);
  root.addEventListener('pointerdown', e => {
    const card = slot(e.target);
    // A dedicated touch target never enters pointer capture or starts a cast.
    if (card && closest(e.target, '.card-help')) {
      e.stopPropagation();
      e.preventDefault();
      if (anchor === card) hide();
      else show(card, true);
    } else hide();
  }, true);
  window.addEventListener('pointerdown', e => { if (!root.contains(e.target)) hide(); }, true);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, true);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);
  fine.addEventListener('change', hide);
  return () => {
    const current = anchor || pending;
    if (!current) return;
    if (blocked() || !current.isConnected || current.closest('[inert]')) hide();
    else if (anchor && tip.textContent !== anchor.dataset.tip) tip.textContent = anchor.dataset.tip;
  };
}
