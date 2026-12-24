import { html } from '/js/ui/components.js';
import { COMMANDERS } from '/shared/rb_commanders.js';
import { t } from '/shared/i18n.js';

const ids = Object.keys(COMMANDERS);
export const strategyCode = spec => 'S' + String(ids.indexOf(spec.id) + 1).padStart(2, '0');

export function commanderAvatar(spec, { compact = false, portraitOnly = false } = {}) {
  const fallback = ({ currentTarget: img }) => {
    if (spec.fallbackFace && img.getAttribute('src') !== spec.fallbackFace) img.src = spec.fallbackFace;
    else {
      img.hidden = true;
      img.parentElement.dataset.missing = strategyCode(spec);
    }
  };
  return html`<span key=${spec.id} data-portrait=${portraitOnly || undefined} class=${compact ? 'commander-avatar compact' : 'commander-avatar'} aria-hidden="true">
    <img src=${spec.face} alt="" draggable="false" onError=${fallback} />
    ${!portraitOnly && html`<span>[${strategyCode(spec)}] ${t('STRATEGY')}</span>`}
    ${!portraitOnly && html`<span>${t('STRONGHOLD PROTOCOL')}</span>`}
  </span>`;
}
