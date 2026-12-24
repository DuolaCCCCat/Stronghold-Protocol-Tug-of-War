// Install the previously surveyed city assets. Read cached JSON only, never execute swatch.js.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { linked } from './deploy-paths.mjs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, '.cache/three-lane-art');
const output = join(root, '.cache/chernobog');
if (linked(root, '.cache/chernobog')) throw Error('Refusing to write city assets through a directory link');
const lines = readFileSync(join(source, 'swatch.js'), 'utf8').split(/\r?\n/);
const meshes = JSON.parse(lines.find((s) => s.startsWith('const modules=')).slice(14, -1));
const selected = {};
const flat = [496, 503, 530, 734];
for (const id of [490, 492, 494, 495, ...flat, 504, 509, 514, 527, 535, 568, 578, 590,
  627, 695, 720, 721, 974, 1, 9, 12, 15, 19, 35, 54, 143, 158]) {
  const m = meshes[id];
  if (!m) throw Error('Missing mesh ' + id + '. Restore the complete .cache/three-lane-art/ survey (swatch.js and preview atlases) before retrying.');
  if (Number(m.id.split('-').at(-1)) !== id || m.tex !== (id < 490 ? 'TX_airship_D' : 'TX_Qcity_core_A') || m.xyz.length * 2 !== m.uv.length * 3 ||
      m.faces.some((v) => !Number.isInteger(v) || v < 0 || v >= m.xyz.length / 3))
    throw Error('Unexpected survey mesh ' + id);
  // Ground details must match the plain slab's footprint, height and top face.
  if (flat.includes(id) && (m.faces.length !== 54 ||
      m.extent.some((v, i) => v !== meshes[695].extent[i]) ||
      m.xyz.filter((v, i) => i % 3 === 1 && v === m.extent[1]).length !== 4))
    throw Error('Expected flush pavement ' + id);
  selected[id] = m;
}
const texture = readFileSync(join(source, 'preview/atlas-qcity_core-TX_Qcity_core_A.png'));
if (texture.readUInt32BE(16) !== 2048 || texture.readUInt32BE(20) !== 2048) throw Error('Unexpected city atlas');
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'atlas.png'), texture);
for (const [file, key] of [['emission', 'qcity_core-TX_Qcity_core_Emi'], ['plant', 'airship-TX_airship_D'],
  ['common', 'qcity_core-TX_Qcity_core_Common_A']])
  writeFileSync(join(output, file + '.png'), readFileSync(join(source, 'preview/atlas-' + key + '.png')));
writeFileSync(join(output, 'parts.json'), JSON.stringify(selected));
console.log('City atlas,', Object.keys(selected).length, 'meshes →', output);
