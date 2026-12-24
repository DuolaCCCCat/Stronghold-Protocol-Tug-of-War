// Standard late-wave diagnostics, run locally without rebuilding the roster.
// node tools/rb-vi-trace.mjs enemy_2039_syskad 2 0 [--no-palsy] [--full]
// node tools/rb-vi-trace.mjs rb_op_nearl2,rb_op_yu --matrix --vs=rb_op_hsgma2,rb_op_shu
// node tools/rb-vi-trace.mjs all [--full]
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { definitions, fixture, stages } from './rb-standard-stages.mjs';

const { c:base, units } = library.get();
const c = standardConfig(base, 2, 77, units);
const defs = definitions(c, units);
const round = x => +x.toFixed(2);
const live = u => !(u.waiting || u.dead || u.hp <= 0);
const full = process.argv.includes('--full');
const noPalsy = process.argv.includes('--no-palsy');
const matrix = process.argv.includes('--matrix');
const vs = process.argv.find(a => a.startsWith('--vs='))?.slice(5);
const [id = 'enemy_2039_syskad', layout = '2', side = '0'] =
  process.argv.slice(2).filter(a => !a.startsWith('--'));
const ids = id === 'all' ? [...defs.values()].filter(u => u.tier === 6).map(u => u.id) : id.split(',');
const opponents = vs?.split(',') ?? [undefined];
if (![0, 1, 2, 3].includes(+layout) || ![0, 1].includes(+side)) throw Error('Expected layout 0–3, side 0–1');
for (const key of [...ids, ...opponents])
  if (key !== undefined && defs.get(key)?.tier !== 6) throw Error('Expected an eligible tier VI card: ' + key);

function trace(uid, lane, sideId, versus, verbose) {
  // Replace only the opposing A card. Retain the actor's formation on both sides.
  const { control:anchor, seats } = fixture(defs, uid, 'late', lane, sideId, full);
  const control = versus ?? anchor;
  seats[(1 - sideId) * 2].spawns[0].unitId = control;
  const roster = new Set(seats.flatMap(s => s.spawns.map(u => u.unitId)));
  const w = new RbWorld(c, { units:[...roster].map(i => defs.get(i)) });
  const spawnTick = stages.late.tick;
  w.tick = spawnTick - 1;
  for (let i = 0; i < 2; i++)
    w.enqueue({ type:M.S2C_WAVE_SPAWN_PACKET, spawnTick:spawnTick + i * 300, seats, version:c.lanes.version });

  const { ownerId, side:team } = seats[sideId * 2];
  const last = new Map();
  const log = (...vals) => { if (verbose) console.log(w.tick - spawnTick, ...vals); };
  const tested = u => u.ownerId === ownerId && u.unitId === uid && live(u);
  const name = u => (defs.get(u.unitId)?.name || u.unitId || u.kind) + '#' + u.id;
  const distance = (u, v) => Math.hypot(u.x - v.x, u.y - v.y);
  const summary = { id:uid, layout:lane, side:sideId, full, control, noPalsy,
    shots:0, launches:0, healLaunches:0, phaseTwoTicks:0, stunTicks:0, lifeTicks:0, blocked:0, lockShots:0 };
  let margin = 0;
  w.onLaunch = (u, v, type) => {
    if (!tested(u)) return;
    if (type === 'heal') summary.healLaunches++;
    else summary.launches++;
    log('launch', name(u), name(v), type, round(distance(u, v)));
  };
  for (let i = 1; i <= 600; i++) {
    w.stepTick();
    if (w.lanes.winner) throw Error('Unexpected early match end');
    // Same snapshots as duel() in rb-standard-stages.
    if (i >= 500 && i % 50 === 0) {
      for (const u of w.all) if (live(u) && !u.kind && !u.minion && u.cardId != null)
        margin += (u.side === team ? 1 : -1) * u.hp / u.maxHp;
    }
    const active = w.all.filter(tested);
    for (const u of active) {
      const prior = last.get(u.id) ?? {};
      summary.lifeTicks++;
      if (u.stage === 2) summary.phaseTwoTicks++;
      if (u.stun) summary.stunTicks++;
      if (u.shot === w.tick) {
        summary.shots++;
        if (w.all.some(v => v.id === u.targetId && v.lockUntil > w.tick)) summary.lockShots++;
      }
      // Counterfactual on this instance only. Leave the definitions and teammates intact.
      if (noPalsy && !u.immunities?.palsy) u.immunities = { ...u.immunities, palsy:true };
      // Old snapshots lack a recovery marker. Infer a skipped attack from the
      // cooldown restart only when the marker is absent.
      const blocked = u.palsyRecovery == null
        ? prior.palsy && u.cd > prior.cd && u.shot !== w.tick
        : u.palsyRecovery && !prior.recovery;
      if (blocked) {
        summary.blocked++;
        log(name(u), 'palsy interruption', prior.palsy, '→', u.palsy);
      }
      const state = {
        stage:u.stage, charge:u.charge, pose:u.leaderPose?.clip, stun:u.stun || undefined,
        moving:u.moving, shot:u.shot, target:u.targetId, nextBlink:u.nextBlink, shield:u.hitShield, palsy:u.palsy,
      };
      const key = verbose && JSON.stringify(state);
      if (verbose && (key !== prior.key || i % 20 === 0 || u.hp !== prior.hp)) {
        const target = w.all.find(v => v.id === u.targetId);
        const nearest = w.all.filter(v => v.side !== u.side && live(v))
          .sort((a, b) => distance(u, a) - distance(u, b))[0];
        const format = v => v ? name(v) + ' ' + round(distance(u, v)) + ' ' + v.hp + 'hp' : '';
        const card = w.stats.owners.get(ownerId)?.units.get(uid);
        log(name(u), [round(u.x), round(u.y)], 'hp', u.hp, 'cd', u.cd, key,
          'target', format(target), 'nearest', format(nearest), 'damage', card?.damage);
      }
      last.set(u.id, { key, hp:u.hp, palsy:u.palsy, cd:u.cd, recovery:u.palsyRecovery });
    }
    for (const key of last.keys()) if (!active.some(u => u.id === key)) {
      log('left field', key);
      last.delete(key);
    }
  }
  const { damage, taken, healing } = w.stats.owners.get(ownerId).units.get(uid);
  return { ...summary, damage, taken, healing, margin:margin / 3 };
}

for (const uid of ids) for (const ctrl of opponents) {
  if (matrix) {
    if (ctrl === uid) continue;
    const rows = [];
    for (const lane of [0, 1, 2, 3]) for (const sideId of [0, 1]) rows.push(trace(uid, lane, sideId, ctrl, false));
    const fields = ['shots', 'lockShots', 'damage', 'taken', 'healing', 'margin', 'blocked'];
    const means = Object.fromEntries(fields.map(k => [k, round(rows.reduce((s, r) => s + r[k], 0) / rows.length)]));
    console.log(JSON.stringify({ id:uid, control:rows[0].control, full, noPalsy, trials:rows.length, ...means }));
  } else if (id === 'all') {
    for (const lane of [0, 1, 2, 3]) console.log(JSON.stringify(trace(uid, lane, +side, ctrl, false)));
  } else console.log(trace(uid, +layout, +side, ctrl, true));
}
