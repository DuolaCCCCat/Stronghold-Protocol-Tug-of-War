import { t, onLangChange } from '/shared/i18n.js';
import { portrait } from './plotLayout.js';

const cover = document.createElement('div');
cover.className = 'rb-portrait';
cover.setAttribute('role', 'alert');
const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
icon.setAttribute('viewBox', '0 0 64 64');
icon.innerHTML = '<rect x="19" y="10" width="26" height="44" rx="5" transform="rotate(45 32 32)"/><path d="M6 29A26 26 0 0 1 29 6m-7 8 7-8-9-3M58 35a26 26 0 0 1-23 23m7-8-7 8 9 3"/>';
const copy = document.createElement('strong');
cover.append(icon, copy);
document.body.append(cover);
function update() {
  cover.hidden = !portrait(innerWidth, innerHeight);
  copy.textContent = t('请切换至横屏体验');
}
onLangChange(update);
window.addEventListener('resize', update);
update();
