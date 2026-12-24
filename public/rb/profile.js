import { avatarId } from '../../shared/rb_profile.js';

export const needsProfile = (storage) => storage.getItem('rbProfileInitialized') !== '1';
export const hasCustomArt = (storage) => storage.getItem('rbCustomArt') === '1';

export function lobbyArt(storage, catalog, profile) {
  if (!hasCustomArt(storage)) return;
  return catalog.illustrations.find(item => item.id === profile.illustration && item.portrait);
}

export function readProfile(storage) {
  return {
    avatarId: avatarId(storage.getItem('rbAvatarId')),
    illustration: storage.getItem('rbIllustration') || 'char_003_kalts_sale_14',
    live: storage.getItem('rbLiveArt') !== '0',
  };
}

export function saveProfile(storage, profile) {
  if (profile.name) {
    storage.setItem('rbName', profile.name);
    storage.setItem('rbProfileInitialized', '1');
  }
  if (typeof profile.customArt === 'boolean') storage.setItem('rbCustomArt', profile.customArt ? '1' : '0');
  storage.setItem('rbAvatarId', avatarId(profile.avatarId));
  storage.setItem('rbIllustration', profile.illustration);
  storage.setItem('rbLiveArt', profile.live ? '1' : '0');
}

export async function loadCatalog() {
  const local = await fetch('/assets/rb-cosmetics.json').catch(() => null);
  if (local?.ok && local.status !== 204) return local.json();
  // Installations without the optional seat-art index still offer their standard outfits.
  const [manifest, chess] = await Promise.all(['assets', 'chess'].map(async (name) =>
    (await fetch('/data/' + name + '.json')).json()));
  const names = new Map(Object.values(chess).map((u) => [u.charId, u.name]));
  const avatars = [], illustrations = [];
  for (const [id, art] of Object.entries(manifest.chars)) {
    const name = names.get(id) || id.split('_').at(-1);
    if (art.avatar) avatars.push({ id, name });
    if (art.avatarE2) avatars.push({ id: id + '_2', name });
    if (art.portrait) illustrations.push({ id: id + '_1', name, portrait: art.portrait });
    if (art.portraitE2) illustrations.push({ id: id + '_2', name, portrait: art.portraitE2 });
    for (const [key, skin] of Object.entries(art.skins || {})) {
      if (skin.portrait) illustrations.push({ ...skin, id: key, name, skin: skin.name });
    }
  }
  return { avatars, illustrations };
}

export function vacantSlots(players, teamLimit) {
  return players.flatMap((seat, i) => !seat && i % 3 < teamLimit ? [i] : []);
}
