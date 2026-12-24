import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { seatProfile, botOperators } from '../../shared/rb_profile.js';
import { t } from '../../shared/i18n.js';

// Derive identity from the installed cosmetics, never from a host-supplied nickname or URL.
let catalog;
function loadBotCatalog() {
  const profiles = new Map();
  for (const [avatarId, name] of Object.entries(botOperators))
    profiles.set(avatarId + '_1', { avatarId, name });
  try {
    const { illustrations, avatars } = JSON.parse(readFileSync(
      new URL('../../public/assets/rb-cosmetics.json', import.meta.url), 'utf8'));
    const ids = new Set(avatars.map((a) => a.id));
    for (const { id, name, portrait } of illustrations) {
      const base = id.split('_').slice(0, 3).join('_');
      const avatarId = ['skin:' + id, id, base, base + '_2'].find((key) => ids.has(key));
      const seat = portrait === '/assets/seat-portrait/' + id + '.png';
      profiles.set(id, { name: botOperators[base] || name, avatarId: avatarId || (seat ? base : undefined), portrait: !avatarId && seat });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const chess = JSON.parse(readFileSync(new URL('../../data/chess.json', import.meta.url), 'utf8'));
    for (const { charId, name } of Object.values(chess))
      if (charId && name) profiles.set(charId, { avatarId: charId, name });
  }
  return profiles;
}

export function botProfile(illustration, live = false) {
  if (typeof illustration !== 'string' || !/^char_[a-zA-Z0-9_]{1,96}$/.test(illustration)) return null;
  catalog ??= loadBotCatalog();
  const base = illustration.split('_').slice(0, 3).join('_');
  const key = !catalog.has(illustration) && Object.hasOwn(botOperators, base) ? base + '_1' : illustration;
  const item = catalog.get(key) || catalog.get(base);
  if (!item) return null;
  const operatorName = botOperators[base] || item.name;
  const profile = seatProfile({ name: t('{name}（AI）', { name: operatorName }), avatarId: item.avatarId, illustration: key, live });
  return { ...profile, operatorName, portrait: !!item.portrait };
}

// Choose the operator first so owning more outfits does not increase its odds.
export function randomBotProfile(current) {
  catalog ??= loadBotCatalog();
  const pool = ['char_1020_reed2', 'char_113_cqbw', 'char_197_poca', 'char_010_chen', 'char_362_saga'];
  const used = new Set([...current].map((p) => p.operatorName));
  const unused = pool.filter((id) => !used.has(botOperators[id]));
  const choices = unused.length ? unused : pool;
  const base = choices[randomInt(choices.length)];
  const outfits = [...catalog.keys()].filter((id) => id.startsWith(base + '_'));
  return botProfile(outfits[randomInt(outfits.length)]);
}
