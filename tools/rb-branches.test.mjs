import test from 'node:test';
import assert from 'node:assert/strict';
import { healingProbe, healingBattles } from './rb-high.mjs';
import { createDuel } from '../server/sim_rb/workbench.js';
import { damage, healingFactor, prepareHealing, restore } from '../server/sim_rb/traits.js';
import { attack, resolveAttacks } from '../server/sim_rb/attacks.js';
import { threat, reductionPercent, defaultFalloff, defaultBranches, defaultHealerAtkByTier, branchPanel } from '../shared/rb_branches.js';
import { validateOverrides, validateSelection } from '../shared/rb_balance.js';
import { library } from '../server/match_rb/library.js';

const { c, units, report } = library.get();
const dog = 'enemy_1000_gopro_2';
const bow = 'enemy_1003_ncbow';
const unit = (id) => units.find((d) => d.id === id);
function arena(...roles) {
  const duel = createDuel(c, units, {
    blue: [{ unitId: bow, overrides: { range: 7, atk: 1000 } }],
    red: roles.map((role) => ({ unitId: dog, overrides: { role, speed: 0, def: 0, res: 0, hp: 50000 } })),
  });
  const [a, ...targets] = duel.world.all;
  targets.forEach((v, i) => Object.assign(v, { x: a.x + i + 1, y: a.y, cd: 100, visible: true }));
  return { w: duel.world, a, targets };
}

test('RB five roles prioritize tanks, then neutral roles including healers, then support', () => {
  const { w, a, targets } = arena('辅助', '治疗', '输出', '突击', '坦克', '坦克');
  targets[5].taunt = 1;
  assert.deepEqual(targets.map(threat), [-1, 0, 0, 0, 1, 2]);
  for (const i of [5, 4, 1, 2, 3, 0]) {
    a.cd = 0;
    w.stepTick();
    assert.equal(a.targetId, targets[i].id);
    targets[i].x = 20;
  }
  assert.ok(units.filter((u) => u.eligible && u.role === '治疗').every((u) => u.taunt === 0));
});

test('RB healers use tiered uncapped attack multipliers in the roster and editor', () => {
  const { balance } = c.tierValuation;
  assert.ok(!Object.hasOwn(balance, 'healerAtkCap'));
  assert.ok(!Object.hasOwn(balance, 'healerAtkMultiplier'));
  assert.deepEqual(balance.healerAtkByTier, defaultHealerAtkByTier);
  const healers = units.filter((u) => u.eligible && u.role === '治疗');
  assert.equal(healers.length, 6);
  for (const u of healers) {
    const { basis } = report.calibration.byId[u.id];
    const base = report.basePanels[u.id].atk;
    assert.equal(base, Math.round(basis.atk * defaultBranches.治疗.output * balance.healerAtkByTier[u.tier - 1]));
    assert.equal(branchPanel(basis, '治疗').atk, base);
    assert.equal(u.atk, report.savedOverrides[u.id]?.atk ?? base);
  }
  assert.deepEqual(Object.fromEntries(healers.map((u) => [u.id, report.basePanels[u.id].atk])), {
    enemy_10089_hlsprt: 95, enemy_1507_mephi: 760, enemy_1514_smephi: 860,
    rb_op_kalts2: 333, rb_op_agoat2: 189, rb_op_haruka: 183,
  });
});

test('赞索斯按 IV 阶坦克重算基础面板，保留管理员覆盖', () => {
  const id = 'enemy_1580_mnchrn';
  const { tier, role, hp, atk } = report.basePanels[id];
  assert.deepEqual([tier, role, hp, atk], [4, '坦克', 2548, 335]);
  const roleNow = report.savedOverrides[id]?.role ?? role;
  const active = { tier, role: roleNow, ...branchPanel(report.calibration.byId[id].basis, roleNow), ...report.savedOverrides[id] };
  for (const key of ['tier', 'role', 'hp', 'atk']) assert.equal(unit(id)[key], active[key]);
});

test('RB healing has no recipient cap and snapshots living medics by side', () => {
  const curve = c.sim.healingCurve;
  assert.deepEqual(curve, { teamScale: 1.8, floor: 0.45, soloMultiplier: 1.95, bonusDecay: 0.25 });
  assert.ok(!('healingCapPerSecond' in c.sim));
  for (const u of units.filter((u) => u.eligible))
    assert.doesNotMatch(u.abilityText || '', /每秒治疗上限|受疗额度/);
  const scale = (n) => healingFactor(n, curve);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15, 20, 30].map((n) => Math.round(scale(n) * 1000) / 10),
    [195, 172, 117.8, 84, 69.6, 62.6, 58.6, 56, 54.3, 53, 52.1, 49.8, 48.4, 47.2]);
  for (let n = 2; n <= 30; n++) assert.ok(scale(n) < scale(n - 1));
  const old = { soloMultiplier: 1.27, teamScale: 3 };
  assert.deepEqual([1, 2, 3, 10].map((n) => Math.round(healingFactor(n, old) * 1000)), [1270, 1117, 999, 333]);
  assert.equal(healingFactor(1, { teamScale: 3 }), 1);
  const tank = { side: 'BLUE', hp: 100, maxHp: 18000 };
  const red = { ...tank, side: 'RED' };
  const medic = { role: '治疗', side: 'BLUE', hp: 100 };
  const healers = Array.from({ length: 10 }, () => ({ ...medic }));
  const team = [tank, red, { ...medic, side: 'RED' }, ...healers,
    { ...medic, minion: true }, { ...medic, waiting: true }, { ...medic, hp: 0 }];
  prepareHealing(team, curve);
  restore(tank, 300, 1, true, medic);
  assert.equal(tank.hp, 259);
  restore(red, 300, 1, true, team[2]);
  assert.equal(red.hp, 685);
  restore(tank, 200, 2);
  assert.equal(tank.hp, 459);
  restore(tank, 9999, 10, true, medic);
  assert.equal(tank.hp, 459 + Math.round(9999 * scale(10)));
  for (let i = 9; i >= 1; i--) {
    healers[i].dead = true;
    prepareHealing(team, curve);
    const before = tank.hp;
    restore(tank, 300, (11 - i) * 10, true, medic);
    assert.equal(tank.hp - before, Math.round(300 * scale(i)));
  }
});

test('决战孤身治疗仅自身失去单人加成，有战友、非决战和旧快照不变', () => {
  const curve = c.sim.healingCurve;
  const medic = { side: 'BLUE', hp: 10, maxHp: 5000, role: '治疗', tier: 5 };
  const ally = { side: 'BLUE', hp: 100 };
  const foe = { side: 'RED', hp: 100 };
  for (const [finale, other, expected] of [[false, null, 585], [true, ally, 585], [true, null, 300]]) {
    prepareHealing([medic, foe, { ...ally, minion: true }, other].filter(Boolean), curve, finale);
    assert.equal(restore(medic, 300, 1, true, medic), expected);
  }
  prepareHealing([medic], { ...curve, floor: 0 }, true);
  assert.equal(restore(medic, 300, 1, true, medic), 585);
});

test('高人数仍有倍率地板和高阶直接治疗保底，减疗、缺血与禁疗优先', () => {
  const curve = c.sim.healingCurve;
  for (const count of [10, 16, 24, 30, 100]) {
    assert.ok(healingFactor(count, curve) > curve.floor);
    const medics = Array.from({ length: count }, () => ({ role: '治疗', side: 'RED', hp: 100 }));
    const v = { hp: 1, maxHp: 10000, side: 'RED' };
    prepareHealing([...medics, v], curve);
    for (const d of units.filter((u) => u.role === '治疗' && u.tier >= 5)) {
      assert.ok(restore(v, d.atk, 10, true, d) >= 100, d.id);
    }
    const source = { ...medics[0], tier: 5 };
    assert.equal(restore(v, 66, 10, true, source), 100);
    assert.equal(restore(v, 0, 10, true, source), 0);
    v.antiHealUntil = 20;
    assert.equal(restore(v, 66, 10, true, source), 50);
    v.hp = v.maxHp - 9;
    assert.equal(restore(v, 66, 21, true, source), 9);
    v.lockUntil = 30;
    v.hp--;
    assert.equal(restore(v, 66, 22, true, source), 0);
  }
});

test('RB realized HPS rises by tier without recipient caps in all three formation sizes', () => {
  function ordered(rows, metric) {
    const values = (tier) => rows.filter((r) => unit(r.id).tier === tier).map((r) => r[metric]);
    assert.equal(rows.length, 6);
    assert.ok(Math.min(...values(3)) > 0);
    assert.ok(Math.max(...values(3)) < Math.min(...values(5)), metric);
    assert.equal(values(5).length, 4);
    assert.equal(values(6).length, 1);
    assert.ok(Math.max(...values(5)) < Math.min(...values(6)), metric);
  }
  for (const n of [1, 10, 16, 24, 30]) for (const ticks of [600, 2400]) {
    if (n === 1 && ticks === 2400) continue; // covered below across five HP bands
    const rows = healingProbe(c, units, 6000, ticks, n);
    for (const key of ['single', 'pair', 'triple']) ordered(rows, key);
  }
  for (const hp of [478, 1000, 2000, 3000, 6000]) {
    const rows = healingProbe(c, units, hp);
    for (const key of ['single', 'pair', 'triple']) ordered(rows, key);
    if (hp === 6000) {
      // The 170% hybrid has its own output band. Keep the spread check for the other three.
      const hybrid = rows.find(r => r.id === 'rb_op_kalts2');
      assert.ok(hybrid.single >= 225 && hybrid.single <= 235);
      const v = rows.filter((r) => r.tier === 5 && r !== hybrid).map((r) => r.single);
      assert.equal(v.length, 3);
      assert.ok(Math.max(...v) / Math.min(...v) < 1.4);
    }
  }
  const teams = healingBattles(c, units);
  for (const size of [10, 20, 30]) {
    const rows = teams.map(({ id, sizes }) => ({ id, ...sizes[size] }));
    assert.ok(rows.every((r) => r.n === 4 && Number.isFinite(r.survival)));
    ordered(rows, 'hps');
  }
});

test('RB calibration preserves tier growth and applies variant corrections only once', () => {
  const tiers = Object.values(c.tierValuation.tierStatTargets);
  assert.deepEqual(tiers.map((v) => v.dps), [95, 125, 165, 215, 280, 315]);
  const mean = (tier) => {
    const group = units.filter((u) => u.eligible && u.tier === tier);
    return group.reduce((sum, u) => sum + u.hp, 0) / group.length;
  };
  for (let i = 1; i < tiers.length; i++) {
    assert.ok(mean(i + 1) > mean(i));
    assert.ok(tiers[i].hp / tiers[i - 1].hp > tiers[i].dps / tiers[i - 1].dps);
  }
  assert.deepEqual(units.filter((u) => u.eligible && u.tier === 6).map((u) => u.hp).sort((a, b) => a - b),
    [2855, 2882, 2956, 3100, 3213, 3267, 3693, 4124, 7528, 8730, 10000, 13000]);
  const { byId } = report.calibration;
  assert.equal(byId.enemy_1234_dsubrl.mechanism.atk, 1.25664);
  assert.equal(byId.enemy_1234_dsubrl_2.mechanism.atk, 0.85);
  for (const id of ['enemy_2016_csphtm', 'enemy_1056_ganwar', 'enemy_2124_dyjsfg', 'rb_op_oxi']) {
    const { basis } = byId[id], def = unit(id);
    assert.ok(!basis.fixed);
    assert.equal(branchPanel(basis, def.role).hp, def.hp);
    assert.equal(branchPanel(basis, def.role).atk, def.atk);
  }
});

test('改职按目标分支结算面板、嘲讽与远程减伤，三位塔露拉均为突击', () => {
  for (const [id, role, tier, cap] of [
    ['enemy_1172_dugago', '坦克', 3, 24], ['enemy_1172_dugago_2', '坦克', 4, 30],
    ['enemy_2114_dylbgg', '突击', 3, 15], ['enemy_2115_dylbg2', '突击', 3, 15],
    ['enemy_1539_reid', '突击', 4, 19], ['rb_op_clemnt', '输出', 5, 15],
    ...['enemy_1503_talula', 'enemy_1512_mcmstr', 'enemy_1528_manfri', 'enemy_3002_ftrtal']
      .map((id) => [id, '突击', 4, 19]),
    ['rb_op_glady', '突击', 4, 19],
    ['enemy_2141_shsgz2', '突击', 4, 19], ['rb_op_oxi', '突击', 5, 23],
  ]) {
    const { world } = createDuel(c, units, { blue: [{ unitId: id }], red: [{ unitId: bow }] });
    const u = world.all[0];
    assert.deepEqual([u.role, u.tier, threat(u), reductionPercent(u, c.sim.falloff)],
      [role, tier, +(role === '坦克'), cap]);
    const { hp, atk, def, res } = unit(id);
    const { basis } = report.calibration.byId[id];
    const calibrated = branchPanel(basis, role);
    for (const [key, value] of Object.entries({ hp, atk, def, res })) {
      assert.equal(report.basePanels[id][key], calibrated[key], id);
      assert.equal(value, report.overrides[id]?.[key] ?? calibrated[key], id);
    }
    if (role === '输出') continue;
    assert.ok(hp > branchPanel(basis, '输出').hp);
    assert.ok(atk < branchPanel(basis, '输出').atk);
  }
});

test('RB distance falloff follows actual positions at every tier, regardless of attacker class', () => {
  const { a, targets: [v] } = arena('坦克');
  for (const [role, melee, caps] of [
    ['坦克', false, [12, 18, 24, 30, 36, 42]], ['突击', true, [7, 11, 15, 19, 23, 27]],
    ['输出', true, [4, 6, 9, 12, 15, 18]], ['输出', false], ['辅助', true], ['治疗', false],
  ]) {
    for (let tier = 1; tier <= 6; tier++) {
      const cap = caps?.[tier - 1] ?? 0;
      Object.assign(v, { tier, melee, role });
      for (const [distance, pct] of [[0.8, 0], [1.5, 0], [3.5, cap / 2], [5.5, cap], [7, cap]]) {
        v.x = a.x + distance;
        for (const type of ['PHYSICAL', 'ARTS', 'TRUE', 'ELEMENT']) {
          v.hp = v.maxHp;
          a.melee = type === 'ARTS';
          const expected = type === 'PHYSICAL' || type === 'ARTS' ? 1000 - pct * 10 : 1000;
          assert.equal(damage(a, v, c, 1, type), expected, [role, tier, distance, type].join('/'));
        }
      }
    }
  }
});

test('projectiles use live impact distance or launch position if the attacker has died', () => {
  for (const removed of [true, false]) {
    const { w, a, targets: [v] } = arena('坦克');
    v.tier = 6;
    v.x = a.x + 5.5;
    a.windupTicks = 0;
    attack(w, a, v, 1, false);
    assert.ok(w.attacks.length);
    a.x = v.x - 1;
    if (removed) w.all = [v];
    while (w.attacks.length) resolveAttacks(w);
    assert.equal(v.maxHp - v.hp, removed ? 580 : 1000);
  }
});

test('tier HP curve, calibrated branch changes, multi-life budget and legacy role conversion', () => {
  const { tierStatTargets, balance } = c.tierValuation;
  assert.deepEqual(Object.values(tierStatTargets).map((t) => t.hp), [1150, 1550, 2220, 2980, 4000, 4600]);
  assert.ok(!Object.hasOwn(balance, 'meleeHpByTier'));
  const hp = unit('enemy_2089_skzjkl').hp;
  assert.equal(hp, 1626);
  assert.equal(report.basePanels.enemy_2080_skzlwy.hp, 1579);
  assert.equal(unit('enemy_2080_skzlwy').hp, report.savedOverrides.enemy_2080_skzlwy?.hp ?? 1579);
  const basis = report.calibration.byId[dog].basis;
  const [tank, assault, dps] = ['坦克', '突击', '输出'].map((k) => branchPanel(basis, k));
  assert.ok(tank.hp > assault.hp && assault.hp > dps.hp);
  assert.ok(tank.atk < assault.atk && assault.atk < dps.atk);
  const old = { id: dog, name: unit(dog).name, tier: 1, role: '先锋' };
  assert.equal(validateSelection({ version: 1, enemies: [old] }).enemies[0].role, '突击');
  const { 突击, ...rest } = defaultBranches;
  const saved = validateOverrides({
    version: 1, units: { [dog]: { role: '先锋' } }, branches: { ...rest, 先锋: 突击 }, falloff: defaultFalloff,
  });
  assert.equal(saved.units[dog].role, '突击');
  assert.deepEqual(saved.branches, defaultBranches);
});
