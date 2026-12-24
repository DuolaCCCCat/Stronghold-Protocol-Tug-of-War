// Deterministic stress fixtures. Run with node --expose-gc tools/rb-load.mjs [--web].
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import c from '../data/rb_config.json' with { type: 'json' };
import units from '../data/rb_units_all.json' with { type: 'json' };

const tiles = ['medical', 'originium', 'shield', 'speed', 'aim'];
const skills = units.filter(u => u.casting);
const mixed = units.filter(u => u.eligible && u.tier === 4);
const roster = [...skills, ...mixed.slice(0, 15)];
const waves = [1, -1].map(sign => ({
  side: sign === 1 ? 'BLUE' : 'RED', ownerId: sign === 1 ? 1 : 4,
  buffs: { atkMult: 1, hpMult: 12, defMult: 1, resFlatBonus: 0 },
  spawns: Array.from({ length: 100 }, (_, i) => ({
    unitId: roster[i % roster.length].id, x: -sign * (0.9 + Math.floor(i / 10) * 1.15),
    y: (i % 10 - 4.5) * 1.23, tactical: tiles[i % tiles.length],
  })),
}));
function fullRoom() {
  const host = new WaveSyncHost(c, units, 506);
  for (let i = 0; i < 6; i++) host.seats[i] = { ws: { readyState: 1, send() {} } };
  host.start(0);
  const pool = Object.values(host.pool).flat();
  const team = [pool.find(d => d.tier === 6), ...pool.filter(d => d.tier === 5).slice(0, 4),
    ...pool.filter(d => d.tier === 4 || d.tier === 3)];
  for (const p of host.players) for (let i = 0; i < 80; i++) p.plotUnits.push({
    id: 100 * p.id + i, ownerId: p.id, col: i % 10, row: Math.floor(i / 10),
    unitId: team[i < 5 ? i : 5 + (i - 5) % (team.length - 5)].id,
  });
  host.tick = host.finalTick - 1;
  host.step();
  return host;
}
function stats(times) {
  times.sort((a, b) => a - b);
  const q = p => +times[Math.ceil(times.length * p) - 1].toFixed(3);
  return { n: times.length, p50: q(.5), p95: q(.95), max: q(1) };
}
function server(final) {
  const host = final && fullRoom();
  const w = final ? host.finalWorld : new RbWorld(c, units, 1);
  if (!final) {
    w.tick = 135;
    for (const wave of waves) w.spawn(wave);
    for (const u of w.all) if (!u.kind) u.hp = Math.round(.8 * u.maxHp);
  }
  const times = [], hashes = [];
  let peak = 0, allocated = 0, charms = 0;
  for (let i = 0; i < 180; i++) {
    const heap = process.memoryUsage().heapUsed;
    const t = performance.now();
    if (final) host.step();
    else w.stepTick();
    const dt = performance.now() - t;
    const used = process.memoryUsage().heapUsed;
    if (i >= 30) {
      times.push(dt);
      allocated += Math.max(0, used - heap);
      peak = Math.max(peak, used);
    }
    if (i % 30 === 29) hashes.push(w.computeHash());
    charms = Math.max(charms, w.all.filter(u => u.charm).length);
  }
  return { final, ...stats(times), peakMB: +(peak / 1048576).toFixed(1),
    positiveKB: Math.round(allocated / 1024 / times.length), charms, left: w.all.length, hashes };
}
if (process.argv.includes('--web')) {
  const { web } = await import('./rb-load-web.mjs');
  await web({ waves, tiles, finale: fullRoom().history.at(-1) });
} else {
  for (let i = 0; i < 3; i++) for (const final of [false, true]) {
    global.gc?.();
    console.log(JSON.stringify(server(final)));
  }
}
