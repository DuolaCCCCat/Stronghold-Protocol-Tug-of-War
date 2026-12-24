// Import a user-created texture and modular geometry pack, never through a junction.
import { lstatSync, readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modules, textures, validParts } from '../../public/rb/desertPack.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const source = process.argv[2];
if (!source) throw Error('Usage: node tools/local-extract/tug-sandbox.mjs <art-directory>');
const pack = {};
const files = new Map();
for (const name of modules) {
  const path = resolve(source, name + '.json');
  if (!existsSync(path)) continue;
  const parts = JSON.parse(readFileSync(path, 'utf8'));
  if (!validParts(parts)) throw Error('Invalid kit: ' + name);
  pack[name] = parts;
}
for (const name of textures) {
  const path = resolve(source, name + '.png');
  if (!existsSync(path)) continue;
  const bytes = readFileSync(path);
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw Error('Invalid PNG: ' + name);
  pack[name] = true;
  files.set(name + '.png', bytes);
}
if (!Object.keys(pack).length) throw Error('No supported parts or textures');
files.set('pack.json', JSON.stringify(pack));

function directory(parts) {
  let dir = root;
  for (const part of parts) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) return null;
    if (!stat) mkdirSync(dir);
    else if (!stat.isDirectory()) throw Error(dir);
  }
  return dir;
}
const dir = directory(['public', 'assets', 'local', 'scene']) || directory(['.cache']);
if (!dir) throw Error('No unlinked destination');
const dest = join(dir, 'tug_sandbox');
mkdirSync(dest); // Refuse even a partial previous installation or a dangling link.
for (const [file, bytes] of files) writeFileSync(join(dest, file), bytes, { flag: 'wx' });
console.log(dest, Object.keys(pack));
