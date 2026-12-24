import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { buildWaveSpawnSnapshot } from './spawnWave.js';
import { resetKits } from './stronghold.js';

// Keep every plot and Z copy. Interleave seats from the front of each
// board so that a full first seat cannot monopolise the front line.
export function finalDeployment(players, c, rng) {
  const active = players.filter(Boolean);
  const teams = ['BLUE', 'RED'].map((side) => active.filter((p) => p.side === side));
  const targetWaves = Math.max(...teams.map((team) => team.length));
  // Roll extra spawns separately, then interleave every copy in the same grid.
  const waves = active.map((p) => buildWaveSpawnSnapshot(p, c, rng));
  for (const team of teams) {
    if (!team.length) continue;
    for (let i = team.length; i < targetWaves; i++)
      waves.push(buildWaveSpawnSnapshot(team[i % team.length], c, rng));
  }
  const [low, high] = c.map.corridor.walkableYBounds;
  // 10 rows x 27 columns fit the maximum 3 x (80 + 9) on either side.
  // [ASSUMED] 1.4 covers the largest admitted diameter (1.36).
  const pitch = 1.4;
  const rows = Math.floor((high - low) / pitch);
  for (const side of ['BLUE', 'RED']) {
    const dir = side === 'BLUE' ? 1 : -1;
    const team = waves.filter((w) => w.side === side);
    for (const w of team) w.spawns.sort((a, b) => dir * (b.x - a.x) || a.y - b.y);
    let n = 0;
    for (let i = 0; team.some((w) => i < w.spawns.length); i++) {
      for (const w of team) {
        const s = w.spawns[i];
        if (!s) continue;
        const row = n % rows;
        s.x = -dir * (2 + Math.floor(n / rows) * pitch);
        s.y = (row % 2 ? -1 : 1) * (0.5 + Math.floor(row / 2)) * pitch;
        n++;
      }
    }
  }
  return { waves, tieSide: rng() < 0.5 ? 'BLUE' : 'RED' };
}

export function beginFinale(w, packet) {
  // No deaths, bounties, revivals or delayed callbacks from the old lane.
  resetKits(w);
  w.all = [];
  // Full replays also contain commands sent after the finale began.
  w.queue = w.queue.filter((p) => p.type === M.S2C_TACTICAL_SKILL_SCHEDULED && p.triggerTick >= w.tick && p.skill !== 'nearl2');
  w.pendingChildren = [];
  w.attacks = [];
  w.warnings = (packet.warnings || []).filter((p) => p.skill !== 'nearl2');
  w.pollution = [];
  w.firewalls = [];
  w.fields = [];
  w.recruitEffects = [];
  w.treasureClaims = {};
  w.serial = 1000000; // Separate visual IDs and restart the same sequence on the host.
  if (w.c.lanes?.standard) {
    // Host starts at the cutover, replay clients may have played 50 waves.
    // Use a distinct range for both summons and the final formation IDs.
    w.serial = 500000;
    w.lanes = { frames: '', winner: '', counts: { mid: [0, 0] }, scans: [], siege: [],
      dealt: Array(w.c.rules.slotSpan * 2).fill(10000),
      storm: { active: null, points: 0, ready: w.c.lanes.limit, round: 0, frozen: 0 } };
    w.commands = [];
    w.kitFx = [];
  }
  w.stats.regular = w.stats.snapshot();
  w.stats.beginWave(w.tick);
  const damage = { BLUE: 0, RED: 0 };
  w.stats.finalDamage = damage;
  w.finale = { start: w.tick, damage, tieSide: packet.tieSide, winner: null };
  for (const wave of packet.waves) w.spawn(wave);
}

const countsForVictory = (u) => !u.sword && !u.decoy && u.family !== '1367';

export function settleFinale(w, beforeRemoval = []) {
  const f = w.finale;
  const live = { BLUE: 0, RED: 0 };
  for (const u of w.all) if (countsForVictory(u) && u.hp > 0 && !u.dead) live[u.side]++;
  f.live = live;
  const limit = (w.c.finale.maxDurationSec ?? 300) * w.c.sim.tickRateHz;
  if (live.BLUE && live.RED && w.tick - f.start < limit) return;
  if (!live.BLUE && live.RED) f.winner = 'RED';
  else if (!live.RED && live.BLUE) f.winner = 'BLUE';
  else {
    // [ASSUMED] Mutual wipe or hard stalemate. The seeded draw is locked
    // before combat and only used for exactly equal effective damage.
    const difference = f.damage.BLUE - f.damage.RED;
    f.winner = difference ? (difference > 0 ? 'BLUE' : 'RED') : f.tieSide;
  }
  // A visual snapshot only, outside the combat hash. [ASSUMED] Simultaneous
  // losses use the last eligible casualty in deterministic removal order.
  const side = f.winner === 'BLUE' ? 'RED' : 'BLUE';
  if (live[side]) return;
  const u = beforeRemoval.findLast((v) => v.side === side && countsForVictory(v) && v.dead && v.hp <= 0);
  if (u) {
    const { id, unitId, x, y, air, facing, skel, idleClip, dieClip, modelScale, modelScaleY,
      mirrorX, visualHeight, visualWidth, visualBase } = u;
    w.lastFallen = { id, unitId, side, x, y, air, facing, skel, idleClip, dieClip, modelScale,
      modelScaleY, mirrorX, visualHeight, visualWidth, visualBase };
  }
}
