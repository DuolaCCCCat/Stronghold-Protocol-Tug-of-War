import { RbWorld } from '../server/sim_rb/RbWorld.js';

const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };
// [ASSUMED] Maintain demand without bypassing restore() or skill timers.
export function healingProbe(c, units, hp = 6000, ticks = 2400, medics = 1) {
  const patient = {
    id: 'patient', name: 'patient', traits: [], roleGroup: 'MELEE_DPS', bodyRadius: 0.32,
    hp, atk: 0, def: 60, res: 15, speed: 0, bat: 2, range: 0,
    damageType: 'PHYSICAL', targetMask: 'ALL',
  };
  return units.filter((u) => u.eligible && u.role === '治疗').map((def) => {
    function run(count) {
      const reserve = { ...patient, id: 'reserve', role: '治疗' };
      const w = new RbWorld(c, [[def, patient, reserve]], 1);
      w.all = [];
      function place(unitId, x, y, side, ownerId) {
        w.spawn({ side, ownerId, spawns: [{ unitId, x, y }], buffs });
        return w.all.at(-1);
      }
      const healer = place(def.id, 0, 0, 'BLUE', 1);
      healer.speed = 0;
      // Count living teammates but isolate output from the one active healer.
      for (let i = 1; i < medics; i++) place(reserve.id, -39 + i % 10, Math.floor(i / 10), 'BLUE', 2);
      const foe = place(patient.id, 2.1, 0, 'RED', 4);
      const allies = [0, -0.9, 0.9].slice(0, count).map((y) => place(patient.id, 1.1, y, 'BLUE', 2));
      let total = 0;
      w.stats.heal = (credit, amount) => {
        if (credit.ownerId === 1) total += amount;
      };
      while (w.tick < ticks) {
        foe.hp = foe.maxHp;
        for (const ally of allies) ally.hp = Math.floor(ally.maxHp / 2);
        w.stepTick();
      }
      return total * 10 / ticks;
    }
    const { id, tier, name, atk, bat } = def;
    return { id, tier, name, atk, bat, single: run(1), pair: run(2), triple: run(3) };
  });
}

// [ASSUMED] One central ten-unit cohort plus one or two flanking cohorts.
// Columns are measured back from the front. The first copy of each role is
// the test slot. The same placements and spawn order are used for the control.
const layouts = [
  ['1174_duholy_2', '2110_dyyrzf', '10124_uashld_2', '1175_dushdo_2',
    '1508_faust', '1022_dmage_2', '10123_uareap_2', '1017_defdrn', '1182_flasrt_3', '1507_mephi'],
  ['2003_rockman', '10229_agactr_2', '1170_dushld_2', '10067_ftsjc',
    '1112_emppnt_2', '1161_tidmag_2', '1024_mortar_2', '1402_tgshd_2', '1504_cqbw', '1514_smephi'],
];
const slots = { 坦克: 0, 突击: 1, 输出: 4, 辅助: 7, 治疗: 9 };
const place = (key, x, y) => ({ unitId: key.startsWith('rb_') ? key : 'enemy_' + key, x, y });
function formation(size, variant) {
  const group = [];
  for (let i = 0; i < size / 10; i++) {
    const center = [0, 4.3, -4.3][i];
    layouts[(variant + i) % 2].forEach((key, j) => {
      group.push(place(key, (variant ? 2.45 : 1.25) + 1.1 * Math.floor(j / 4),
        center + [0.5, -0.5, -1.5, 1.5][j % 4]));
    });
  }
  return group;
}
function battle(c, units, home, away, blue, slot, stress = false) {
  const w = new RbWorld(c, [units]);
  w.all = [];
  const side = blue ? 'BLUE' : 'RED';
  const allies = [];
  for (const color of ['BLUE', 'RED']) {
    const ours = side === color;
    (ours ? home : away).forEach(({ unitId, x, y }, i) => {
      w.spawn({ side: color, ownerId: ours ? i + 1 : home.length + i + 1, buffs,
        spawns: [{ unitId, x: color === 'BLUE' ? -x : x, y }] });
      if (ours) allies.push(w.all.at(-1));
    });
  }
  const focus = allies[slot], sources = new Set();
  let damage = 0, taken = 0, healing = 0, received = 0, team = 0, incoming = 0;
  let medicGain = 0, opening = 0;
  w.stats.damage = (credit, amount, type, kind, victim) => {
    if (credit.side === side) team += amount;
    if (victim.side === side) incoming += amount;
    if (credit.ownerId === focus.ownerId) damage += amount;
    if (victim === focus) taken += amount;
  };
  w.stats.heal = (credit, amount, victim) => {
    if (credit.ownerId === focus.ownerId) healing += amount;
    if (victim === focus) {
      received += amount;
      if (allies[credit.ownerId - 1]?.role === '治疗') {
        sources.add(credit.ownerId);
        medicGain += amount;
        if (w.tick <= 100) opening += amount;
      }
    }
  };
  let life = 0, friendTicks = 0, won = false, lost = false;
  while (w.tick < (stress ? 900 : 300)) {
    for (const u of allies) {
      if (u.dead || u.waiting || u.hp <= 0) continue;
      if (u === focus) life++;
      else friendTicks++;
    }
    w.stepTick();
    won = !w.all.some((u) => u.side !== side);
    lost = !w.all.some((u) => u.side === side);
    if (won || lost || (stress && focus.dead)) break;
  }
  const seconds = w.tick / 10;
  return { seconds, taken, life: life / 10, alive: +(!focus.dead && focus.hp > 0 && !focus.waiting),
    dps: damage / seconds, share: team ? damage / team : 0, hps: healing / seconds,
    teamDps: team / seconds, incoming: incoming / seconds, friends: friendTicks / (w.tick * (home.length - 1)),
    win: +(won && !lost), received, medicGain, firstHps: opening / Math.min(seconds, 10),
    sources: sources.size, broken: +!!focus.dead, timeout: +(w.tick === 900 && !focus.dead && !won) };
}

function mean(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map((key) => [key, rows.reduce((s, r) => s + r[key], 0) / rows.length]));
}

// [ASSUMED] Midranks avoid letting units of measurement or a single outlier
// dominate. Keep the raw components so a niche is visible even with a low rank.
const weights = {
  坦克: { taken: 0.5, life: 0.3, alive: 0.2 },
  突击: { dps: 0.5, taken: 0.25, life: 0.15, alive: 0.1 },
  输出: { dps: 0.5, share: 0.5 },
  辅助: { lift: 1 / 3, mitigation: 1 / 3, survival: 1 / 3 },
  治疗: { hps: 0.7, survival: 0.3 },
};
export function rankGroup(group, size) {
  const metrics = Object.entries(weights[group[0].role]);
  const rows = group.map((u) => u.sizes[size]);
  for (const row of rows) {
    row.score = 0;
    for (const [key, weight] of metrics) {
      if (!Number.isFinite(row[key])) throw Error('Invalid ' + key);
      const place = rows.reduce((s, other) => s + Math.sign(row[key] - other[key]), 0);
      row.score += weight * (0.5 + place / (2 * rows.length));
    }
  }
  for (const row of rows) row.rank = 1 + rows.filter((r) => r.score > row.score + 1e-9).length;
}

export function highBattles(c, units, candidates = units.filter((u) => u.eligible && u.tier >= 4)) {
  const controls = new Map();
  const result = candidates.map(({ id, tier, role, name, hp, atk }) => {
    const sizes = {};
    for (const size of [10, 20, 30]) {
      const rows = [];
      for (const variant of [0, 1]) for (const blue of [true, false]) {
        const foe = formation(size, variant), slot = slots[role];
        const home = foe.slice();
        home[slot] = { ...home[slot], unitId: id };
        const key = [size, variant, blue, slot].join('/');
        if (!controls.has(key)) controls.set(key, battle(c, units, foe, foe, blue, slot));
        const base = controls.get(key), r = battle(c, units, home, foe, blue, slot);
        rows.push({ ...r, lift: r.teamDps / base.teamDps - 1, mitigation: 1 - r.incoming / base.incoming,
          survival: r.friends - base.friends });
      }
      sizes[size] = { n: rows.length, ...mean(rows) };
    }
    return { id, tier, role, name, hp, atk, sizes };
  });
  for (const group of Object.values(Object.groupBy(result, (u) => u.tier + u.role)))
    for (const size of [10, 20, 30]) rankGroup(group, size);
  return result;
}

export function healingBattles(c, units) {
  return highBattles(c, units, units.filter((u) => u.eligible && u.role === '治疗'))
    .map((row) => ({ ...row, hps: mean(Object.values(row.sizes)).hps }));
}

// [ASSUMED] Hold the opposing wave and both wings fixed. Replace the reserve
// slots nearest the central tank with actual medics, keeping both sides full.
export function stressBattles(c, units) {
  const result = [];
  for (const size of [20, 30]) for (const count of [1, 2, 3, 4, 6, 8, 10]) {
    for (const tank of ['rb_op_hsgma2', 'rb_op_shu', '2089_skzjkl', '1557_trcerb']) {
      const home = [place(tank, 1, 0)], away = [];
      const medics = ['rb_op_agoat2', 'rb_op_kalts2', '1514_smephi', '1507_mephi'];
      for (let i = 0; i < 10; i++) {
        home.push(place(i < count ? medics[i % 4] : '1161_tidmag', 2.2 + Math.floor(i / 5) * 1.1,
          [0, 1, -1, 2, -2][i % 5]));
        away.push(place(['rb_op_shu', '2003_rockman', '1174_duholy_2', '10124_uashld_2',
          '1022_dmage_2', '1182_flasrt_3', '1161_tidmag_2', '1508_faust', '1507_mephi', 'rb_op_agoat2'][i],
        1 + Math.floor(i / 4) * 1.1, [0.5, -0.5, 1.5, -1.5][i % 4]));
      }
      away.push(place('1508_faust', 3.2, 1.5));
      const wings = formation(size, 0).slice(11).map((p) =>
        /mephi/.test(p.unitId) ? { ...p, unitId: 'enemy_1017_defdrn' } : p);
      const samples = [true, false].map((blue) =>
        battle(c, units, home.concat(wings), away.concat(wings), blue, 0, true));
      result.push({ size, count, tank, ...mean(samples), samples });
    }
  }
  return result;
}
