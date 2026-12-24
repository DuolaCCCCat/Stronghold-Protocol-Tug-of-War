// node tools/check-rb-attack-fx.mjs — no server or browser required.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { attackKind, hasAttackFx, RbAttackFx } from '../public/rb/attackFx.js';
import { attackInfo, overrideKey, officialAttacks } from '../public/rb/officialAttackFx.js';
import { structures, summonPatrol } from '../server/sim_rb/structures.js';
import { attack, resolveAttacks } from '../server/sim_rb/attacks.js';
import { skillHit } from '../server/sim_rb/skills.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { assignAttackFx } from './rb-attack-fx.mjs';

const read = (file) => JSON.parse(fs.readFileSync(new URL('../' + file, import.meta.url)));
const units = read('data/rb_units_all.json');
const c = read('data/rb_config.json');
const [base, gun, mech] = structures(c);
const fin = summonPatrol(c, gun, 5);
const post = structures(c).find((u) => u.kind === 'outpost');
const roster = [...units, gun, fin, base, mech, post];
const children = units.flatMap((u) =>
  [u.brood, u.engine?.child, u.bossData?.token, ...(u.reinforcements ?? [])].filter(Boolean));

// Compare the old static basic-attack selector, not combat frequencies. Skills,
// overrides from native callbacks and the extra shots of a volley aren't counted.
function previous(u) {
  if (u.supportOnly) return 'support';
  if (u.kind === 'boss') return 'beam';
  if (u.healOnly) return 'orb';
  if (u.range < 2) return 'none';
  if (u.tileSplash || u.deferHit || u.family === '1500' || u.traits.includes('splash')) return 'bomb';
  if (u.roleGroup === 'AIR') return 'drone';
  return u.damageType === 'ARTS' ? 'bolt' : 'arrow';
}

// Exercise the renderer's dispatch without allocating textures or a GL context.
let draws = 0;
const fx = Object.create(RbAttackFx.prototype);
fx._bodyPt = () => ({ x: 0, y: 0, s: 40 });
fx.particle = fx.ring = fx.burst = fx._beam = () => draws++;
fx.attack = (_u, _v, _base, { spec }) => {
  assert.ok(spec.look && spec.hit && spec.speed > 0 && spec.glow > 0);
  draws++;
};
function check(u, event, action) {
  const kind = attackKind(u, event, action);
  assert.ok(hasAttackFx(kind), [u.name, u.id, event, kind].join('/'));
  const before = draws;
  fx.play({ unit: u }, {}, kind, u.damageType, event === 'skill', 0.3, true);
  assert.equal(draws, before, 'native overlap: ' + u.id + '/' + kind);
  fx.play({ unit: u }, {}, kind, u.damageType, event === 'skill');
  assert.ok(draws > before, kind);
  return kind;
}
for (const u of units) {
  const copy = structuredClone(u);
  assignAttackFx(copy);
  assert.deepEqual(copy, u, 'Regenerate data for ' + u.id);
  if (u.casting) check(u, 'skill');
  if (u.salvo) assert.equal(check(u, 'bomb', { missile: u.salvo.radius }), 'missile');
  if (u.healOnly) assert.equal(check(u, 'heal'), 'healWave');
  if (u.supportOnly) assert.ok(['shield', 'frostAura'].includes(u.fxKind));
}
for (const u of children) check(u);
assert.deepEqual([gun, fin, base, mech, post].map((u) => check(u)), ['charged', 'waterSlash', 'base', 'mech', 'crossbow']);
for (const [id, expected] of Object.entries({
  enemy_1003_ncbow: 'crossbow', enemy_10162_mnctpt: 'lob', enemy_1040_bombd: 'droneBomb',
  enemy_1112_emppnt: 'mortar', enemy_1508_faust: 'crossbow', enemy_1510_frstar2: 'frost',
  enemy_1513_dekght: 'smash', enemy_1513_dekght_2: 'runeArrow',
  rb_op_thorn2: 'lob', rb_op_wisdel: 'bomb', rb_op_glady: 'harpoon', rb_op_demkni: 'punch',
})) assert.equal(check(units.find((u) => u.id === id)), expected);

// Actual releases and impacts for melee, a delayed three-shot volley and the
// defensive turret. Merely observing events must leave the battle hash intact.
function releases(observe) {
  const w = new RbWorld(c, {});
  const launches = [], hits = [];
  const target = w.all[2];
  target.x = gun.x + 1;
  target.visible = true;
  const squad = [units.find((u) => u.id === 'enemy_1057_gansho'), units.find((u) => u.family === '1000'), gun];
  for (const [i, def] of squad.entries()) {
    const u = { ...def, id: 10 + i, x: gun.x, y: 0, side: 'BLUE', cd: 12, radius: 0.3 };
    w.all.push(u);
    if (observe) {
      w.onLaunch = (s, v, event, a) => launches.push([w.tick, check(s, event, a)]);
      w.onImpact = (id) => hits.push(id);
    }
    attack(w, u, target, 1, false);
  }
  for (w.tick = 1; w.tick <= 15; w.tick++) resolveAttacks(w);
  if (observe) {
    assert.deepEqual(launches.filter(([, k]) => k === 'arrow').map(([t]) => t), [4, 6, 8]);
    assert.ok(launches.some(([, k]) => k === 'bite') && launches.some(([, k]) => k === 'charged'));
    assert.equal(hits.length, 5);
  }
  return w.computeHash();
}
assert.equal(releases(true), releases(false));

// Include old enemy casts and upgraded target caps without changing the live roster.
for (const type of ['refusal', 'dawn', 'ignite', 'mind', 'tide', 'frost', 'snow', 'vortex',
  'punch', 'hammer', 'blaze2', 'surge', 'front', 'mostma', 'logos', 'aglna2', 'closur']) {
  const def = units.find(d => d.casting?.type === type) ?? units.find(d => d.casting?.type === 'punch');
  const u = { ...def, id: 1, x: 0, y: 0, hp: 5000, maxHp: 5000, side: 'BLUE', facing: 1,
    extraTargets: [], rounds: 5, castUntil: 300, operation: { shots: 18 },
    casting: { ...def.casting, type } };
  if (['snow', 'punch', 'hammer', 'frost'].includes(type)) u.casting.targets = 3;
  const enemies = [2, 3, 4].map((id, i) => ({ id, x: 2, y: i * 0.45, traits: [], def: 0, res: 0,
    hp: 10000, maxHp: 10000, visible: true, side: 'RED', radius: 0.25 }));
  const allies = [5, 6].map(id => ({ ...enemies[0], id, hp: 5000, side: 'BLUE' }));
  const launches = [], impacts = [];
  const w = { c, tick: 10, attacks: [], all: [u, ...enemies, ...allies],
    onLaunch: (a, b, event) => launches.push([event, b.x, b.y]),
    onImpact: (id, target) => impacts.push(target.id) };
  u.focus = enemies[0];
  skillHit(u, enemies[0], enemies, w.all, w.tick, c, w);
  const independent = ['logos', 'aglna2', 'closur'].includes(type);
  assert.equal(launches.length, independent ? 3 : 1, type);
  assert.deepEqual(launches[0], ['skill', 2, 0], type);
  if (!independent) assert.deepEqual(impacts, [3, 4], type);
  if (type === 'refusal') {
    for (const v of enemies) assert.deepEqual([10000 - v.hp, v.slow], [Math.round(u.atk * 1.22), 25]);
    for (const v of allies) assert.equal(v.hp, 5000 + Math.round(u.atk * 1.7));
    assert.equal(u.rounds, 4);
  }
}
console.log('AoE and independent target release checks passed');

const count = (select) => Object.fromEntries(Object.entries(Object.groupBy(roster, select)).map(([k, list]) => [k, list.length]));
const old = count(previous), current = count((u) => check(u));
console.table(Object.keys({ ...old, ...current }).sort().map((kind) => ({
  kind, before: old[kind] || 0, after: current[kind] || 0,
})));
console.log('Resolved', roster.length, '/', roster.length, 'including', units.filter((u) => u.eligible).length,
  'eligible units and 5 defenses. Nested definitions:', children.length);
const index = 'public/assets/local/fx/index.json';
if (fs.existsSync(new URL('../' + index, import.meta.url))) {
  const layer = { addChild() {} };
  const { wiring } = officialAttacks({ Container: class {} }, {}, { groundFx: layer, fxAdd: layer }, {}, new Map());
  wiring.idx = read(index);
  const iced = units.find((u) => u.id === 'enemy_1070_iced');
  const key = overrideKey({ unit: iced }, check(iced));
  assert.equal(key, wiring.idx.units[iced.id].skills.bomb.projectiles[0]);
  assert.ok(wiring.idx.projectiles[key]);
  assert.equal(check({ ...iced, fxKind: 'drone' }, 'drone'), 'drone');
  for (const core of [base, mech]) {
    const entry = wiring.unitOf({ id: core.id, info: attackInfo(core) });
    const key = entry.modes[0].attack.projectileKey;
    assert.equal(key, 'projectile_enemy_' + core.modelId.split('_')[2]);
    assert.ok(wiring.idx.projectiles[key]);
    check(core, 'basePulse');
  }
  const matched = roster.filter((u) => wiring.unitOf({ id: u.id, info: attackInfo(u) }));
  console.log('Local FX index unit matches (not guaranteed projectile matches):', matched.length);
}
