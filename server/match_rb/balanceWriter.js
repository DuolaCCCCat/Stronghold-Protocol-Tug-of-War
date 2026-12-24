import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';

const { root, sample } = workerData;
const { matchId, release, build, endedAt, endTick, history, c, pool, seats, finalStats } = sample;
const day = new Date(endedAt).toISOString().slice(0, 10);
const replay = 'replays/' + day + '/' + matchId + '.json.gz';
mkdirSync(join(root, 'replays', day), { recursive: true });
const db = new DatabaseSync(join(root, 'matches.sqlite'));
try {
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY, release TEXT, build TEXT, endedAt INTEGER,
      mode TEXT, winner TEXT, bots INTEGER, finale INTEGER, mismatch INTEGER,
      replay TEXT, summary TEXT, combat TEXT
    );
    CREATE INDEX IF NOT EXISTS by_build ON matches(release, build, endedAt);`);
  const deployments = {};
  let waves = 0;
  for (const packet of history) {
    if (!packet.spawnTick || packet.spawnTick > endTick) continue;
    if (!packet.waves) waves++;
    for (const wave of packet.waves ?? packet.seats ?? [packet.blueWave, packet.redWave]) {
      if (!wave) continue;
      const counts = deployments[wave.ownerId] ??= {};
      for (const { unitId } of wave.spawns) counts[unitId] = (counts[unitId] || 0) + 1;
    }
  }
  const units = Object.values(pool).flat().map(({ id, name, tier, role }) => ({ id, name, tier, role }));
  const summary = { schema: sample.schema, protocol: sample.protocol, seconds: endTick / c.sim.tickRateHz,
    waves, seats, units, deployments, finalStats, commandLog:sample.commandLog };
  const file = join(root, replay);
  const compressed = gzipSync(JSON.stringify(sample));
  // Reserve the match ID before publishing the replay. A second finish or
  // retried write must never replace a previously accepted battle package.
  db.exec('BEGIN IMMEDIATE');
  const inserted = db.prepare('INSERT OR IGNORE INTO matches VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
    matchId, release, build, endedAt, c.rules.variant ? c.rules.variant + '/' + c.rules.mode : c.rules.mode, sample.winner, seats.filter(s => s.isBot).length,
    Number(!!finalStats), Number(sample.mismatch), replay, JSON.stringify(summary), workerData.combat ? JSON.stringify(workerData.combat) : null);
  if (inserted.changes) {
    writeFileSync(file + '.tmp', compressed);
    renameSync(file + '.tmp', file);
  }
  db.exec('COMMIT');
  // Persist first, then enrich. A crash or an invalid replay cannot erase
  // the raw result. Older builds remain readable without any migration.
  if (inserted.changes && sample.commandLog && !workerData.combat && !sample.mismatch &&
      sample.winner !== 'INVALID' && seats.every(s => s.hand)) {
    const { simulate } = await import('./combatSample.js');
    const combat = simulate(sample, summary.commandLog);
    summary.commandsMeasured = true;
    db.prepare('UPDATE matches SET combat=?, summary=? WHERE id=?').run(
      JSON.stringify(combat), JSON.stringify(summary), matchId);
  }
} finally {
  db.close();
}
