import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import c from '../data/rb_config.json' with { type: 'json' };
import units from '../data/rb_units_all.json' with { type: 'json' };
import { settingsStore, updateSettings } from '../public/js/ui/settingsStore.js';
import { AdaptiveFx, fxLod } from '../public/rb/fxLod.js';
import { attackKind, hasAttackFx, RbAttackFx } from '../public/rb/attackFx.js';
import { attackInfo, overrideKey, RbOfficialFx, RbWiring, skillShots } from '../public/rb/officialAttackFx.js';
import { compileEffect } from '../public/js/render/vfx/effect.js';
import { recruitShot } from '../server/sim_rb/recruits.js';
import { cameraFrame, layoutPlots, recruitFrame } from '../public/rb/plotLayout.js';

test('特效品质逐档降级，连续流畅后逐档恢复，休眠不计入卡顿且不覆盖设置', () => {
  const original = settingsStore.get();
  const previous = globalThis.localStorage;
  const writes = [];
  globalThis.localStorage = { setItem(key, value) { writes.push([key, JSON.parse(value)]); } };
  try {
    updateSettings({ rbFxQuality: 'high', rbUnitShadows: false });
    assert.equal(writes.at(-1)[0], 'sp.pref.settings');
    assert.equal(writes.at(-1)[1].rbFxQuality, 'high');
    writes.length = 0;
    assert.equal(settingsStore.get().rbUnitShadows, false);
    const fx = new AdaptiveFx();
    let now = 0;
    const frame = (dt) => fx.sample(now += dt, settingsStore.get().rbFxQuality);
    const run = (count, dt) => Array.from({ length: count }, () => frame(dt)).at(-1);
    assert.equal(frame(16), 'high');
    assert.equal(frame(2000), 'high');
    assert.equal(run(10, 50), 'high');
    assert.equal(run(18, 50), 'medium');
    assert.equal(run(20, 50), 'low');
    assert.equal(settingsStore.get().rbFxQuality, 'high');
    assert.equal(run(290, 16), 'low');
    assert.equal(run(100, 16), 'medium');
    assert.equal(run(320, 16), 'high');
    assert.deepEqual(writes, []);
    updateSettings({ rbFxQuality: 'medium' });
    assert.equal(run(400, 16), 'medium');
    updateSettings({ rbFxQuality: 'low' });
    assert.equal(run(400, 16), 'low');
    updateSettings({ rbFxQuality: 'bad', rbUnitShadows: true });
    assert.equal(settingsStore.get().rbFxQuality, 'high');
    assert.equal(settingsStore.get().rbUnitShadows, true);
    updateSettings({ rbAutoFx: false });
    assert.equal(writes.at(-1)[1].rbAutoFx, false);
    for (const quality of ['high', 'medium', 'low']) {
      for (let i = 0; i < 80; i++) assert.equal(fx.sample(now += 70, quality, false), quality);
      assert.equal(fxLod(480, quality, false), fxLod(0, quality));
    }
    assert.equal(fx.sample(now += 50, 'high', true), 'high');
    const base = ['high', 'medium', 'low'].map((value) => fxLod(30, value));
    for (const k of ['particles', 'official', 'spawn', 'skill', 'aura', 'ring'])
      assert.ok(base[0][k] > base[1][k] && base[1][k] > base[2][k], k);
    assert.deepEqual(base.map((b) => b.stride), [1, 2, 3]);
    for (const count of [81, 141, 201, 480]) {
      const [high, medium, low] = ['high', 'medium', 'low'].map(q => fxLod(count, q));
      for (const k of ['particles', 'official', 'spawn', 'skill', 'aura', 'ring', 'burst'])
        assert.ok(high[k] > medium[k] && medium[k] > low[k], k);
    }
  } finally {
    updateSettings(original);
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('招募聚焦双方各席的士兵格，近边格角均可落位', () => {
  for (const plot of layoutPlots(c.map.plot)) for (const aspect of [1, 1.4, 1.78, 2.4]) {
    const a = cameraFrame(c.map, aspect * 900, 900, ...recruitFrame(plot, aspect));
    assert.ok(a.height < 11 * Math.max(1, 1.62 / aspect));
    assert.ok(a.z + 0.52 * a.height > plot.originY + 8);
    assert.ok(a.z - 0.71 * a.height < plot.originY);
    for (const x of [plot.originX, plot.originX + 10])
      assert.ok(Math.abs(a.x - x) < 0.433 * a.height * aspect);
  }
});

const local = (file) => new URL('../' + file, import.meta.url);
const load = (file) => JSON.parse(readFileSync(local(file)));
const index = existsSync(local('public/assets/local/fx/index.json')) ? load('public/assets/local/fx/index.json') : null;
const layer = (idx) => {
  const events = [];
  const system = {
    active: true, started: 0, time: 0, ctx: {}, lib: { has: (key) => !!idx?.prefabs?.[key], def: () => null },
    spawn(key, place, opts) {
      const handle = { alive: true, stop() { this.alive = false; } };
      this.started++;
      events.push({ key, place, opts, handle });
      return handle;
    },
  };
  const wiring = new RbWiring(system, { record: (info) => info?.record, view: () => null });
  wiring.idx = idx;
  return { wiring, events };
};
const view = (unit, id = 1) => ({
  x: 0, y: 0, z: 0, id, info: { ...attackInfo(unit), id }, unit, alive: true, shown: true, facing: 1,
});
const actor = (cast) => view(units.find((u) => u.casting?.type === cast));
const target = { ...view(units[1], 2), x: 4, isEnemy: true };

test('真实索引逐个释放与命中，缺失单位和召唤物保留可见程序化表现', { skip: !index }, (t) => {
  const children = units.flatMap((u) =>
    [u.brood, u.engine?.child, u.bossData?.token, ...(u.reinforcements ?? [])].filter(Boolean));
  const missing = new Set();
  let shots = 0, arrivals = 0;
  for (const u of [...units, ...children]) {
    for (const event of u.casting ? ['attack', 'skill'] : ['attack']) {
      const { wiring, events } = layer(index);
      const src = view(u), kind = attackKind(u, event);
      const native = wiring.launch(src, target, { event, kind, duration: 0.3, type: u.damageType });
      if (events.length || wiring.flights.size) assert.equal(native, true, u.id + '/' + event);
      shots++;
      for (const e of events.slice()) {
        if (!e.opts?.track) continue;
        e.opts.track({ anchor: [0, 0, 0], time: 4, linkLines() {}, stop() {} });
        arrivals++;
      }
      wiring.damage(target, u.damageType ?? 'PHYSICAL', src, 0.3);
      if (!wiring.unitOf(src)) missing.add(u.modelId);
      const draws = [];
      const fx = Object.assign(Object.create(RbAttackFx.prototype), {
        _bodyPt: (v) => ({ x: v.x, y: v.y, s: 48 }),
        burst() {}, particle: (key) => draws.push(key), ring: () => draws.push('ring'),
        _beam: () => draws.push('beam'), attack: (a, b, base, { spec }) => draws.push(spec.shape || base),
      });
      fx.play(src, target, kind, u.damageType, event === 'skill', 0.3, native);
      if (native) assert.equal(draws.length, 0, u.modelId + ' ' + kind);
      else assert.ok(draws.length && draws.every(Boolean), u.modelId + ' ' + kind);
    }
  }
  assert.ok(arrivals > 0);
  t.diagnostic(JSON.stringify({ shots, arrivals, missing: [...missing] }));
});

test('特效入口容忍空来源、空目标和未就绪的本地索引', () => {
  const { wiring } = layer(null);
  assert.equal(attackInfo(null), null);
  for (const [a, b] of [[null, target], [actor('dawn'), null], [{}, target], [actor('palsy'), target]])
    assert.equal(wiring.launch(a, b, { event: 'skill' }), false);
});

test('全池普通攻击、技能与嵌套单位都有合法表现，原生资源缺口逐项列出', (t) => {
  const children = units.flatMap((u) =>
    [u.brood, u.engine?.child, u.bossData?.token, ...(u.reinforcements ?? [])].filter(Boolean));
  for (const u of [...units, ...children]) {
    assert.ok(hasAttackFx(u.fxKind), u.id);
    assert.ok(hasAttackFx(attackKind(u)), u.id);
    if (u.casting) assert.ok(hasAttackFx(attackKind(u, 'skill')), u.id);
  }
  if (!index) return t.diagnostic('No local client FX installed. Checked procedural routes only.');
  const { wiring } = layer(index);
  const missing = (list) => list.filter((u) => !wiring.unitOf(view(u, u.id ?? u.modelId)));
  t.diagnostic('Roster without native entry: ' + missing(units).map((u) => u.name).join(', '));
  t.diagnostic('Summons without native entry: ' + missing(children).map((u) => u.modelId).join(', '));
  const manifest = load('data/local-fx.json').groups['fx/prefabs'];
  for (const [key, meta] of Object.entries(index.prefabs)) {
    assert.equal(manifest[key]?.path, '/assets/local/fx/' + meta.file, key);
    assert.ok(existsSync(local('public/assets/local/fx/' + meta.file)), key);
  }
  for (const u of units.filter((u) => u.charId)) {
    assert.ok(wiring.unitOf(view(u, u.id)), u.id);
    if (u.casting?.skillId) assert.ok(index.skills[u.casting.skillId], u.name);
  }
  for (const [cast, key] of Object.entries(skillShots)) {
    assert.equal(overrideKey(actor(cast), '', 'skill'), key);
    assert.ok(index.projectiles[key], key);
  }
  for (const [family, kind, event] of [['10123', 'missile'], ['1213', 'charged'], ['1273', '', 'barrage'], ['10027', '', 'barrage']])
    assert.ok(index.projectiles[overrideKey({ unit: { family } }, kind, event)], family);
});

test('本地特效实走克莱门莎舱体和范围、维什戴尔炮击、真言弹跳、纯烬治疗', { skip: !index }, () => {
  const { wiring, events } = layer(index);
  const keys = () => events.map((e) => e.key);
  const fire = (cast, type, origin) => {
    const src = actor(cast);
    const shot = { event: 'skill', kind: attackKind(src.unit, 'skill'), type };
    wiring.launch(src, target, shot, origin);
  };
  const arrive = (key) => {
    const handle = events.find((e) => e.key === key);
    assert.ok(handle, key);
    handle.opts.track({ anchor: [0, 0, 0], time: 4, linkLines() {}, stop() {} });
  };
  fire('dawn');
  arrive('wisdel_skill_03_trail');
  assert.ok(keys().includes('wisdel_skill_03_hit'));
  fire('palsy', 'ARTS');
  arrive('mantra_skill_03_trail_01');
  assert.ok(keys().includes('mantra_skill_03_hit_01'));
  fire('palsy', 'ELEMENT', view(units[2], 3));
  arrive('mantra_bounce_trail_01');
  assert.ok(keys().includes('mantra_bounce_hit_01'));
  fire('veil');
  assert.ok(keys().includes('agoat2_skill_02_start_01') && keys().includes('agoat2_skill_02_range_start_01'));
  const v = actor('surge');
  v.unit = { ...v.unit, cabin: { origin: 0, x: 0, y: 0, start: 10, dir: 1 } };
  wiring.cabin(v, 10);
  wiring.cabin(v, 11);
  assert.equal(keys().filter((k) => k === 'clemnt_skill_02_bullet_01').length, 1);
  wiring.cabin(v, 25);
  const loop = events.find((e) => e.key === 'clemnt_skill_02_bullet_range_01');
  assert.ok(loop.handle.alive);
  v.unit.cabin = null;
  wiring.cabin(v, 27);
  assert.ok(!loop.handle.alive);
  fire('surge');
  assert.ok(keys().includes('clemnt_skill_02_hit_01'));
  fire('monstr');
  assert.ok(!keys().includes('monstr_skill_03_heal'));
});

test('莫斯提马每次冲击只记录一次主目标方位，三层原生波在两阵营各象限均沿攻击矢量', { skip: !index }, () => {
  for (const side of ['BLUE', 'RED']) for (const dx of [-3, 0, 3]) for (const dy of [-2, 0, 2]) {
    if (!dx && !dy) continue;
    const { wiring, events } = layer(index);
    const src = actor('mostma');
    const u = src.unit = { ...src.unit, id: 1, side, x: 4, y: 1, hp: 1000, operation: { shots: 0 },
      facing: side === 'BLUE' ? 1 : -1 };
    const foe = { id: 2, side: side === 'BLUE' ? 'RED' : 'BLUE', x: u.x + dx, y: u.y + dy,
      hp: 10000, maxHp: 10000, def: 0, res: 0, traits: [], immuneDebuffs: true };
    const native = [], launches = [], other = { ...foe, id: 3, x: u.x - dx };
    const w = { c, tick: 40, onLaunch: (_, v) => launches.push(v.id),
      onNativeFx: (kind, p, id) => native.push([kind, p, id, 40]) };
    recruitShot(w, u, foe, [other, foe], [u, foe, other]);
    assert.deepEqual(launches, [2]);
    assert.equal(native.length, 3);
    assert.deepEqual([native[0][1].target, native[0][1].tx, native[0][1].ty], [2, foe.x, foe.y]);
    if (dx) assert.equal(u.facing, Math.sign(dx));
    const p = native[0][1];
    const defs = new Map();
    wiring.ofx.lib.def = key => {
      if (!defs.has(key)) defs.set(key, compileEffect(load('public/assets/local/fx/' + index.prefabs[key].file)));
      return defs.get(key);
    };
    assert.ok(wiring.wave({ ...src, x: p.x, y: -p.y, facing: p.facing }, { x: p.tx, y: -p.ty }));
    assert.deepEqual(events.slice(0, 3).map(e => e.key), ['mostma_skill_03_range',
      'mostma_skill_03_start_02', 'mostma_skill_03_start']);
    for (const { place } of events.slice(0, 3)) {
      assert.ok(Math.abs(Math.cos(place.yaw) - dx / Math.hypot(dx, dy)) < 1e-9);
      assert.ok(Math.abs(Math.sin(place.yaw) + dy / Math.hypot(dx, dy)) < 1e-9);
      assert.ok(!place.flipY && !place.mirror);
    }
  }
});

test('可露希尔 S3 原生与降级点射均无飞行体，缺失资源时允许降级', { skip: !index }, () => {
  const src = actor('closur'), kind = attackKind(src.unit, 'skill');
  assert.equal(kind, 'droneBurst');
  const { wiring, events } = layer(index);
  assert.equal(wiring.launch(src, target, { kind, event: 'skill' }), true);
  assert.deepEqual(events.map(e => e.key), ['closur_skill_03_start_01', 'closur_skill_03_hit_01']);
  assert.equal(wiring.flights.size, 0);
  wiring.ofx.lib.has = () => false;
  assert.equal(wiring.launch(src, target, { kind, event: 'skill' }), false);
  const draws = [];
  const fx = Object.assign(Object.create(RbAttackFx.prototype), {
    _bodyPt: v => ({ x: v.x, y: v.y, s: 60 }), particle: key => draws.push(key), burst: () => draws.push('flash'),
    attack: () => assert.fail('flight'), _beam: () => assert.fail('beam'),
  });
  for (const native of [true, false]) fx.play(src, target, kind, 'PHYSICAL', true, 0, native);
  assert.deepEqual(draws, ['tracer', 'flash']);
});

test('奎隆只移除复起时的大范围旋涡与蓝色遮罩，保留闪电、粒子和近身光效', () => {
  const key = 'enemy_skzjkl_b_revive_end_02';
  const glow = startSize => ({ name: 'glow_ab', particleSystem: { InitialModule: { startSize } } });
  const nodes = [{ ...glow(11.25), name: 'ray5' }, glow(8), glow(1.1),
    { name: 'liz' }, { ...glow(6), name: 'ray5 (1)' }];
  const system = { tier: 'full', effects: [] };
  const hidden = [];
  const add = def => RbOfficialFx.prototype._add.call(system, { def, hideNode: i => hidden.push(i) });
  add({ key, nodes });
  add({ key: 'enemy_skzjkl_a_skill_01', nodes });
  add({ key, nodes: [glow(1.35)] });
  assert.deepEqual(hidden, [0, 1]);
  assert.equal(system.effects.length, 3);
  if (index?.prefabs[key]) {
    const def = compileEffect(load('public/assets/local/fx/' + index.prefabs[key].file));
    add(def);
    assert.equal(hidden.length, 4);
    const [, , vortex, mask] = hidden;
    assert.equal(def.desc.materials[def.psr[vortex].mats[0]].name, 'skzjkl_27');
    assert.equal(def.desc.materials[def.psr[mask].mats[0]].name, 'skzjkl_03');
    assert.equal(def.activeBase[mask], 1);
    assert.ok(def.nodes.some(n => n.name === 'ray5 (1)'));
  }
});
