import { EMOTE_CATALOG } from './constants.js';

const catalog = new Map(EMOTE_CATALOG.map((entry) => [entry.id, entry]));
export const emoteInfo = (id) => catalog.get(id);

export function communication(m) {
  if (emoteInfo(m.emote)) return { emote: m.emote };
  if (typeof m.text === 'string' && m.text.trim()) return { text: [...m.text.trim()].slice(0, 120).join('') };
}
