// node tools/rb-cosmetics.mjs [path-to-local-art-installation]
// Index locally supplied pictures. Only runtime files go under ignored public/assets/.
import { linked, present } from './deploy-paths.mjs';
import { botOperators } from '../shared/rb_profile.js';
import { existsSync, readFileSync, readdirSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const path of ['public/assets/rb-cosmetics.json', 'public/fonts']) {
  if (linked(root, path)) throw Error('Refusing to write through a directory link: ' + path);
}
const source = resolve(process.argv[2] || root);
const art = join(root, 'public', 'assets');
const json = (path) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
const chars = json(join(source, 'data', 'assets.json')).chars || {};
const seats = json(join(source, 'data', 'seat-art.json')).chars || {};
const names = new Map(Object.values(json(join(root, 'data', 'chess.json'))).map((u) => [u.charId, u.name]));
for (const [id, name] of Object.entries(botOperators)) names.set(id, name);
const portraits = new Map();
const animated = new Map();
// Some alternate forms are indexed under their original operator, and a few
// live skins have no corresponding seat card. Match by the asset identifier.
for (const [operatorId, op] of Object.entries(chars)) {
  for (const art of [op, ...Object.values(op.skins || {})]) {
    for (const live of [art.dynamic, art.dynamicE2]) {
      if (!live?.bounds) continue;
      const id = live.skel.split('/')[3];
      const still = art.illust || live.staticArt?.illustE2 || live.staticArt?.illust;
      const portrait = live.staticArt?.portrait || live.staticArt?.portraitE2 || art.portrait;
      animated.set(id, { live, still, portrait, operatorId, name: art.name });
    }
  }
}
for (const op of Object.values(seats)) {
  names.set(op.charId, op.name);
  for (const choice of op.choices) portraits.set(choice.portrait, choice);
}

function install(url) {
  if (!/^\/assets\/(?:dynamic|char)\/[\w./-]+$/.test(url) || url.includes('..')) return false;
  if (linked(root, 'public' + url)) throw Error('Refusing to write through a directory link: ' + url);
  const dest = join(root, 'public', url);
  const file = join(source, 'public', url);
  if (!existsSync(dest)) {
    if (!existsSync(file)) return false;
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  }
  return present(root, 'public' + url);
}

const catalog = { illustrations: [], avatars: [] };
const files = (dir) => existsSync(join(art, dir))
  ? readdirSync(join(art, dir)).filter(f => /^char_\w+\.png$/.test(f) && present(art, dir + '/' + f)).sort() : [];
const operator = (id) => id.split('_').slice(0, 3).join('_');
const label = (id) => names.get(operator(id)) || operator(id).split('_').at(-1);
const stills = new Map(files('seat-portrait').map(file => [file.slice(0, -4), '/assets/seat-portrait/' + file]));
if (!stills.size) {
  // A fresh installation has the flat character pictures, without the optional seat pack.
  for (const [id, op] of Object.entries(chars)) {
    if (op.name) names.set(id, op.name);
    for (const art of [op, ...Object.values(op.skins || {})]) {
      if (source !== resolve(root)) {
        for (const url of [art.avatar, art.avatarE2]) {
          if (/^\/assets\/char\/(?:skin_)?avatar\/char_\w+\.png$/.test(url)) install(url);
        }
      }
      for (const url of [art.portrait, art.portraitE2]) {
        const key = /^\/assets\/char\/(?:skin_)?portrait\/(char_\w+)\.png$/.exec(url)?.[1];
        if (!key || !install(url)) continue;
        stills.set(key, url);
        if (art !== op) portraits.set(url, art);
      }
    }
  }
  // Local extraction may have filled a mirror miss after assets.json was generated.
  for (const file of files('char/portrait')) {
    const id = file.slice(0, -4);
    if (!stills.has(id)) stills.set(id, '/assets/char/portrait/' + file);
  }
}
for (const id of new Set([...stills.keys(), ...animated.keys()])) {
  const motion = animated.get(id);
  const portrait = stills.get(id) || motion.portrait;
  if (!stills.has(id) && !install(portrait)) continue;
  const choice = portraits.get(portrait);
  const item = { id, name: label(motion?.operatorId || id), skin: choice?.name || motion?.name, portrait };
  const live = motion?.live;
  if (live && [live.skel, live.atlas, ...live.textures].every(install)) {
    const { skel, atlas, textures, bounds, anims, extraTracks } = live;
    item.dynamic = { skel, atlas, textures, bounds, anims, extraTracks };
    if (motion.still && install(motion.still)) item.illust = motion.still;
  }
  catalog.illustrations.push(item);
}
for (const dir of ['avatar', 'skin_avatar']) {
  for (const file of files('char/' + dir)) {
    const id = file.slice(0, -4);
    const skin = portraits.get(stills.get(id))?.name;
    catalog.avatars.push({ id: (dir === 'avatar' ? '' : 'skin:') + id, name: label(id), skin });
  }
}
mkdirSync(art, { recursive: true });
writeFileSync(join(art, 'rb-cosmetics.json'), JSON.stringify(catalog));
console.log(catalog.illustrations.length, 'portraits,', catalog.illustrations.filter((i) => i.dynamic).length,
  'animated,', catalog.avatars.length, 'avatars');
