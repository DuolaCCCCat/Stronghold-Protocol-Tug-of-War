import { N_, t } from './i18n.js';

export const botOperators = {
  char_1020_reed2: N_('焰影苇草'), char_113_cqbw: N_('W'), char_197_poca: N_('早露'),
  char_010_chen: N_('陈'), char_362_saga: N_('嵯峨'), char_003_kalts: N_('凯尔希'),
  char_002_amiya: N_('阿米娅'), char_1001_amiya2: N_('阿米娅'),
};

export function seatName(p) {
  return p?.isBot && p.operatorName ? t('{name}（AI）', { name: t(p.operatorName) }) : p?.name;
}

export function seatFace(p) {
  if (p.isBot && p.portrait && /^char_[a-zA-Z0-9_]{1,96}$/.test(p.illustration))
    return '/assets/seat-portrait/' + p.illustration + '.png';
  return avatarUrl(p.avatarId);
}

// Only file identifiers travel over the wire. Never accept URLs from a seat.
export function avatarId(id) {
  return typeof id === 'string' && /^(?:skin:)?char_[a-zA-Z0-9_]{1,64}$/.test(id) ? id : 'char_003_kalts';
}
export function seatProfile(raw = {}) {
  const name = typeof raw.name === 'string' && raw.name.trim();
  return {
    name: name ? [...name].slice(0, 16).join('') : '博士',
    avatarId: avatarId(raw.avatarId),
    illustration: typeof raw.illustration === 'string' && /^char_[a-zA-Z0-9_]{1,96}$/.test(raw.illustration)
      ? raw.illustration : 'char_003_kalts_sale_14',
    live: raw.live !== false,
    cups: Number.isSafeInteger(raw.cups) && raw.cups >= 0 ? raw.cups : 0,
  };
}

export function unitFace(d) {
  return d.charId ? '/assets/char/avatar/' + d.charId + '.png'
    : '/assets/local/rb/faces/' + (d.modelId || d.unitId || d.id) + '.png';
}

export function avatarUrl(id) {
  const key = avatarId(id);
  return '/assets/char/' + (key.startsWith('skin:') ? 'skin_avatar/' + key.slice(5) : 'avatar/' + key) + '.png';
}
