// Run after the three RB builders. Optional snapshot is { c: rb_config, units: rb_units_all }.
import { readFileSync, writeFileSync } from 'node:fs';
import { fifty, fiftyHealing } from './rb-fifty.mjs';
import { hundred, hundredHealing } from './rb-hundred.mjs';
import { backgrounds, baseline, evaluate, selectUnits } from './rb-evaluate.mjs';
import { highBattles, healingProbe, healingBattles, stressBattles } from './rb-high.mjs';

const read = (file) => {
  const bytes = readFileSync(file);
  // Windows PowerShell redirects command output to UTF-16LE by default.
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8';
  return JSON.parse(bytes.toString(encoding).replace(/^\uFEFF/, ''));
};
const [mode = '--high', file] = process.argv.slice(2);
function pairedCandidates() {
  const units = read('data/rb_units_all.json').filter((d) => d.eligible);
  const filter = process.argv[4];
  return filter === undefined ? units.filter((d) => d.tier >= 4) : selectUnits(units, filter);
}
// Keep the original paired layouts and seeds. Refresh only tier V following
// the first-contact migration, independently of any new candidate's results.
const vFile = 'docs/research/rb-paired-v.json';
const modes = {
  // Re-run the exact six frozen opponents on the current simulator. Historical
  // tier percentiles remain a fixed benchmark across tuning iterations.
  '--refresh-controls': async () => {
    const path = 'docs/research/rb-paired-reference.json';
    const ref = read(path);
    const { single, fourth } = backgrounds(ref);
    const { snowball } = await import('./rb-snowball.mjs');
    const hundredControls = (await hundred(single.c, single.units, [])).controls;
    const snowballControls = (await snowball(fourth.c, fourth.units, [])).controls;
    const controls = { hundredControls, snowballControls };
    writeFileSync(path, JSON.stringify({ ...ref, ...controls }) + '\n');
    writeFileSync(vFile, JSON.stringify({ ...read(vFile), ...controls }, null, 2) + '\n');
    return controls;
  },
  '--calibrate-v': async (c, units) => {
    const ref = read('docs/research/rb-paired-reference.json');
    const { single, fourth } = backgrounds(ref);
    const ids = read('docs/research/rb-paired-bands.json').rows.filter((r) => r.tier === 5).map((r) => r.id);
    const peers = selectUnits(units, ids.join(','));
    const { snowball, quadrants } = await import('./rb-snowball.mjs');
    const h = await hundred(single.c, single.units, peers);
    const l = await snowball(fourth.c, fourth.units, peers);
    const rows = quadrants(h, l).rows.map(({ id, tier, single, fourth }) => ({ id, tier, single, fourth }));
    writeFileSync(vFile, JSON.stringify({ sourceVersion: ref.version, version: 2, rows,
      hundredControls: h.controls, snowballControls: l.controls }, null, 2) + '\n');
    return baseline(rows);
  },
  '--evaluate': (c, units) => {
    const ref = read('docs/research/rb-paired-reference.json');
    const bands = read('docs/research/rb-paired-bands.json');
    if (bands.version !== ref.version) throw Error('RB reference version mismatch');
    if (selectUnits(units, file).every((d) => d.tier === 5)) {
      const { sourceVersion, rows, ...controls } = read(vFile);
      if (sourceVersion !== ref.version) throw Error('RB tier V reference version mismatch');
      return evaluate(c, units, file, { ...ref, ...controls }, baseline(rows));
    }
    return evaluate(c, units, file, ref, baseline(bands.rows));
  },
  '--snowball': async (c, units) => {
    const { snowball } = await import('./rb-snowball.mjs');
    return snowball(c, units);
  },
  '--snowball-paired': async (c, units) => {
    if (!file) throw Error('Expected reference snapshot { c, units }');
    const { snowball } = await import('./rb-snowball.mjs');
    return snowball(c, units, pairedCandidates());
  },
  '--quadrants': async () => {
    const { quadrants } = await import('./rb-snowball.mjs');
    if (!file || !process.argv[4]) throw Error('Expected hundred.json snowball.json');
    return quadrants(read(file), read(process.argv[4]));
  },
  '--50v50': fifty, '--50v50-healing': fiftyHealing,
  '--100v100-paired': (c, units) => {
    if (!file) throw Error('Expected reference snapshot { c, units }');
    return hundred(c, units, pairedCandidates());
  },
  '--100v100': hundred, '--100v100-healing': hundredHealing,
  '--elements': async (c, units) => {
    const { waveAudit } = await import('./rb-waves.mjs');
    const { elementSources } = await import('./rb-element-sources.mjs');
    const types = new Map(Object.entries(elementSources).flatMap(([type, ids]) => ids.map((id) => [id, type])));
    const rows = await waveAudit(c, units, units.filter((u) => u.eligible && types.has(u.id)));
    return rows.map(({ id, name, sizes }) => {
      const sum = (key) => 2 * (sizes.compact[key] + sizes.wide[key]);
      return { id, name, type: types.get(id), battles: 4, triggered: sum('triggered'),
        bursts: sum('bursts'), applications: sum('applications'), buildup: sum('buildup') };
    });
  },
  '--waves': async (c, units) => {
    const { waveAudit } = await import('./rb-waves.mjs');
    return waveAudit(c, units);
  },
  '--high': highBattles, '--healing': healingProbe, '--medics': healingBattles,
  '--stress': stressBattles,
  '--stress-450': (c, units) => stressBattles({ ...c, sim: { ...c.sim, healingCapPerSecond: 0.1,
    healingCurve: { rate: 0.1, kneeHp: 3000, limitHp: 4500, teamScale: 3 } } }, units),
  '--stress-legacy': (c, units) => stressBattles({ ...c, sim: { ...c.sim, healingCurve: null, healingCapPerSecond: 0.1 } }, units),
  '--support': (c, units) => highBattles(c, units, units.filter((u) => u.eligible && u.role === '辅助')),
  '--all': (c, units) => highBattles(c, units, units.filter((u) => u.eligible)) };
if (!Object.hasOwn(modes, mode)) throw Error('Expected ' + Object.keys(modes).join(' | ') + ' [snapshot.json]');
const { c, units } = mode === '--quadrants' ? {} : file && mode !== '--evaluate' ? read(file) :
  { c: read('data/rb_config.json'), units: read('data/rb_units_all.json') };
console.log(JSON.stringify(await modes[mode](c, units), null, 2));
