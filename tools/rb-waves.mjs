// Offline only. Both sides travel from the actual spawn boards. No teleports,
// health resets, or inter-wave cleanup. All projectiles and summons stay live.
import { batch } from './rb-batch.mjs';
import { parentPort, workerData } from 'node:worker_threads';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { buildWaveSpawnSnapshot } from '../server/sim_rb/spawnWave.js';
import { rankGroup } from './rb-high.mjs';

// [ASSUMED] Two common boards per stage. The first five columns below are
// interchangeable test positions. The remaining five are fixed complements.
// I/II and IV have no medics. IV and VI have no supports. Borrow only non-tested roles.
const boards = {
  1: [
    '1015_litamr 1010_demon 1011_wizard 1080_sotidp 10089_hlsprt 1169_duphlx 1043_zomsbr 1305_mhslim_2 1003_ncbow 1018_aoemag',
    '1033_handax 1046_agent 1003_ncbow 1020_obsv 10089_hlsprt 1006_shield 1030_wteeth 1011_wizard 1057_gansho 1376_ltndru',
  ],
  2: [
    '1006_shield 1166_dusbr 1022_dmage 1068_snmage 10089_hlsprt 1015_litamr 1046_agent 1234_dsubrl 1024_mortar 1003_ncbow',
    '1170_dushld 1030_wteeth_2 1057_gansho_2 1291_dusrch_2 10089_hlsprt 1061_zomshd 1299_ymkilr 1022_dmage_2 1018_aoemag_2 1168_dumage_2',
  ],
  3: [
    '10124_uashld_2 1175_dushdo_2 10123_uareap_2 1017_defdrn 10089_hlsprt 1006_shield 1166_dusbr 1069_icebrk_2 1022_dmage 1024_mortar',
    '1170_dushld_2 10067_ftsjc 1022_dmage_2 1355_mrfly_2 10089_hlsprt 1174_duholy_2 1299_ymkilr_2 1161_tidmag 1182_flasrt_3 1018_aoemag_2',
  ],
  4: [
    '1174_duholy_2 1309_mhboar_2 1508_faust 1017_defdrn 10089_hlsprt 10124_uashld_2 1175_dushdo_2 1069_icebrk_2 10123_uareap_2 1022_dmage_2',
    '2003_rockman 10229_agactr_2 1112_emppnt_2 1355_mrfly_2 1507_mephi 1170_dushld_2 10067_ftsjc 1161_tidmag_2 1024_mortar_2 1504_cqbw',
  ],
  5: [
    '2082_skzdd 1506_patrt 2008_flking 1017_defdrn 1507_mephi 1174_duholy_2 1175_dushdo_2 1069_icebrk_2 1508_faust 1022_dmage_2',
    '2038_sydonq rb_op_yato2 1603_hlystp2 1355_mrfly_2 1514_smephi 2003_rockman 2110_dyyrzf 10123_uareap_2 1112_emppnt_2 1504_cqbw',
  ],
  6: [
    'rb_op_hsgma2 2110_dyyrzf rb_op_thorn2 1017_defdrn rb_op_haruka 1174_duholy_2 1506_patrt 1069_icebrk_2 1508_faust 1022_dmage_2',
    'rb_op_shu 7012_wilder 2039_syskad 1355_mrfly_2 rb_op_haruka 2003_rockman 10229_agactr_2 10123_uareap_2 1112_emppnt_2 1504_cqbw',
  ],
};
const roles = ['坦克', '突击', '输出', '辅助', '治疗'];
const variants = ['compact', 'wide'];
const columns = [9, 9, 8, 7, 6, 9, 9, 8, 8, 7];
const rows = [[3, 4, 3, 4, 3, 5, 2, 2, 5, 2], [2, 5, 2, 4, 3, 6, 1, 5, 1, 6]];
const idOf = (key) => key.startsWith('rb_') ? key : 'enemy_' + key;
const live = (u) => !u.dead && u.hp > 0 && !u.waiting;
const mean = (a, k) => a.reduce((s, r) => s + r[k], 0) / a.length;

export function waveBoard(c, tier, variant, index, side, candidate, testRole = candidate?.role ?? '输出') {
  const keys = boards[tier][variant].split(' ');
  if (tier === 4 && testRole === '辅助') keys[3] = 'rb_op_ela';
  if (tier === 5 && testRole === '辅助') {
    keys[3] = 'rb_op_mostma';
    keys[1] = '2110_dyyrzf';
  }
  // Each wave comes from one player's plot. Keep the VI slot for the tested
  // role on both sides, filling the other two positions from the V board.
  if (tier === 6) {
    if (testRole === '突击') keys[1] = 'rb_op_nearl2';
    const lower = boards[5][variant].split(' ');
    for (const i of [0, 2, 4]) if (roles[i] !== testRole) keys[i] = lower[i];
  }
  if (tier <= 2 && !index) keys[4] = '1028_mocock';
  const plotUnits = keys.map((key, i) => ({
    unitId: candidate && roles[i] === candidate.role ? candidate.id : idOf(key),
    col: columns[i], row: rows[variant][i],
  }));
  return buildWaveSpawnSnapshot({ side, plotUnits, id: (side === 'BLUE' ? 1 : 4) + index }, c);
}

function battle(c, units, tier, variant, side, candidate) {
  const w = new RbWorld(c, [units]);
  w.all = [];
  const hz = c.sim.tickRateHz, gap = c.spawning.turnIntervalSec * hz;
  const first = c.spawning.firstWaveDelaySec * hz;
  // [ASSUMED] Give the third wave 60s to reach the line and contribute.
  const end = first + 2 * gap + 60 * hz;
  const slot = roles.indexOf(candidate?.role);
  const focus = [], allies = [];
  let team = 0, incoming = 0, damage = 0, healing = 0, taken = 0;
  let opening = 0, openingTeam = 0, friendTicks = 0, exposure = 0, life = 0;
  let peak = 0, contact = 0, overlap = 0;
  const marker = 7;
  let applications = 0, buildup = 0, bursts = 0;
  w.stats.element = (credit, type, amount, burst) => {
    if (credit.ownerId !== marker) return;
    applications++;
    buildup += amount;
    if (burst) bursts++;
  };
  w.stats.damage = (credit, amount, type, kind, victim) => {
    contact ||= w.tick;
    const early = w.tick < contact + gap;
    if (credit.side === side) {
      team += amount;
      if (early) openingTeam += amount;
      if (credit.ownerId === marker) {
        damage += amount;
        if (early) opening += amount;
      }
    } else if (victim.side === side) {
      incoming += amount;
      if (focus.includes(victim)) taken += amount;
    }
  };
  w.stats.heal = (credit, amount) => {
    if (credit.ownerId === marker) healing += amount;
  };
  // Split only the statistics owner, keeping board order and unit IDs intact.
  // Spawn on the same tick as RbWorld.enqueue, before combat, for both sides.
  const spawn = w.spawn.bind(w);
  w.spawn = (wave) => {
    const ours = wave.side === side;
    wave.spawns.forEach((s, i) => {
      const test = ours && i === slot;
      spawn({ ...wave, ownerId: test ? marker : wave.ownerId, spawns: [s] });
      const u = w.all.at(-1);
      if (test) focus.push(u);
      else if (ours) allies.push(u);
    });
  };
  for (let i = 0; i < 3; i++) {
    const wave = (color) => waveBoard(c, tier, variant, i, color, color === side ? candidate : null, candidate.role);
    w.enqueue({ spawnTick: first + i * gap, blueWave: wave('BLUE'), redWave: wave('RED') });
  }
  w.tick = first - 1;
  while (w.tick < end) {
    w.stepTick();
    peak = Math.max(peak, w.all.length);
    if (!contact) continue;
    let waves = 0;
    for (let i = 0; i < allies.length; i++) {
      const u = allies[i];
      if (!live(u)) continue;
      friendTicks++;
      // Count different waves together at the front, excluding marching reserves.
      if (Math.abs(u.x) <= 10) waves |= 1 << (u.ownerId - 1);
    }
    if (waves & (waves - 1)) overlap++;
    exposure += allies.length;
    for (const u of focus) if (live(u)) life++;
  }
  if (!contact || !team || !incoming) throw Error('No contact: ' + candidate?.id);
  const seconds = (end - contact + 1) / hz;
  const win = +(!w.all.some((u) => u.side !== side) && w.all.some((u) => u.side === side));
  return { applications, buildup, bursts, triggered: +(bursts > 0), dps: damage / seconds, share: damage / team, taken: taken / 3, life: life / (3 * hz),
    alive: focus.filter(live).length / 3, hps: healing / seconds, friends: friendTicks / exposure,
    teamDps: team / seconds, incoming: incoming / seconds, win, peak, overlap: overlap / hz,
    firstHit: contact / hz, openingDps: opening / (gap / hz),
    lateDps: (damage - opening) / (seconds - gap / hz), openingShare: opening / (openingTeam || 1) };
}

function run(c, units, candidate, controls) {
  const { id, tier, role, name } = candidate;
  const slot = roles.indexOf(role);
  const sizes = {};
  for (const [i, key] of variants.entries()) {
    const pair = ['BLUE', 'RED'].map((side) => {
      const ref = idOf(boards[tier][i].split(' ')[slot]);
      const base = controls[tier + '/' + i + '/' + side + '/' + slot];
      const r = ref === id ? base : battle(c, units, tier, i, side, candidate);
      return { ...r, lift: r.teamDps / base.teamDps - 1, mitigation: 1 - r.incoming / base.incoming,
        survival: r.friends - base.friends };
    });
    sizes[key] = Object.fromEntries(Object.keys(pair[0]).map((k) => [k, mean(pair, k)]));
  }
  return { id, tier, role, name, sizes };
}

if (workerData?.waveJob) {
  const { c, units, controls } = workerData;
  parentPort.on('message', (job) => {
    if (controls) parentPort.postMessage(run(c, units, job, controls));
    else parentPort.postMessage(battle(c, units, job.tier, job.i, job.side, job.candidate));
  });
}

export async function waveAudit(c, units, candidates = units.filter((u) => u.eligible)) {
  const data = { c, units, waveJob: true }, jobs = new Map();
  for (const { tier, role } of candidates) {
    const slot = roles.indexOf(role);
    for (const i of [0, 1]) for (const side of ['BLUE', 'RED']) {
      const id = idOf(boards[tier][i].split(' ')[slot]);
      const candidate = units.find((u) => u.id === id && u.eligible);
      if (candidate?.role !== role || candidate.tier !== tier) throw Error('Invalid fixture ' + id + ' ' + tier + role);
      jobs.set(tier + '/' + i + '/' + side + '/' + slot, { tier, i, side, candidate });
    }
  }
  const bases = await batch(import.meta.url, data, [...jobs.values()]);
  const controls = Object.fromEntries([...jobs.keys()].map((key, i) => [key, bases[i]]));
  const result = await batch(import.meta.url, { ...data, controls }, candidates);
  for (const group of Object.values(Object.groupBy(result, (r) => r.tier + r.role)))
    for (const key of variants) rankGroup(group, key);
  return result;
}
