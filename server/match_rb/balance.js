import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { RB_PROTOCOL_VERSION } from '../../shared/rb_protocol.js';
import { repo } from './library.js';

// Set to V0.1.0 only when the first stable release ships.
export const release = 'beta';
export const balanceRoot = join(repo, '.cache', 'balance');
const builds = new WeakMap();
let sourceHash;

function sources() {
  const hash = createHash('sha256');
  for (const dir of ['server/sim', 'server/sim_rb', 'shared', 'server/match_rb']) {
    const files = readdirSync(join(repo, dir), { recursive: true }).sort();
    for (const file of files) {
      if (!file.endsWith('.js') || (dir === 'shared' && !file.startsWith('rb_'))) continue;
      if (dir === 'server/match_rb' && !['RbRoom.js', 'WaveSyncHost.js', 'laneLedger.js', 'laneStrategy.js', 'commanders.js', 'standardBalance.js', 'standardBoard.js'].includes(file)) continue;
      hash.update(dir + '/' + file.replaceAll('\\', '/') + '\0');
      hash.update(readFileSync(join(repo, dir, file), 'utf8').replaceAll('\r\n', '\n'));
    }
  }
  return hash.digest('hex');
}

// A library reload creates a fresh object. Rooms retain their original fingerprint.
export function revision(lib) {
  if (!builds.has(lib)) {
    sourceHash ??= sources();
    const build = createHash('sha256').update(sourceHash)
      .update(JSON.stringify([lib.c, lib.units])).digest('hex').slice(0, 16);
    builds.set(lib, { release, build, protocol: RB_PROTOCOL_VERSION });
  }
  return builds.get(lib);
}

function capture(room, version) {
  const { matchId, endedAt, endTick, winner, seed, c, pool, history, finalStats } = room;
  const seats = room.participants.flatMap((seat, slot) => {
    if (!seat) return [];
    const { id, side, isBot } = seat;
    const hand = room.players[slot]?.plotUnits.map(({ unitId, col }) => ({ unitId, bench: col < 0 })) ?? null;
    const commander = room.players[slot]?.commander;
    return [{ id, side, isBot, hand, ...(commander && { commander }) }];
  });
  return { schema: 2, ...version, matchId, endedAt, endTick, winner, seed, seats,
    ...(c.lanes?.standard && { commandLog: (room.commandLog ?? []).filter(o => o.tick <= endTick) }),
    mismatch: !!room.hashMismatch, c, pool, history,
    ...(room.ledger && { intervals: room.ledger.log, disputes: room.ledger.disputes, plans: room.planLog }), finalStats };
}

// Compression and SQLite run off the game thread. Workers exit after a single write.
export function balanceRecorder(root = balanceRoot, warn = console.warn) {
  let pending = Promise.resolve();
  return {
    bind(lib) {
      const version = revision(lib);
      return (room, combat) => {
        const sample = capture(room, version);
        pending = pending.then(() => new Promise((resolve, reject) => {
          const worker = new Worker(new URL('./balanceWriter.js', import.meta.url), {
            workerData: { root, sample, combat }, execArgv: [],
          });
          worker.once('error', reject);
          worker.once('exit', code => code ? reject(Error('worker exit ' + code)) : resolve());
        })).catch(error => warn('[balance] ' + error.message));
      };
    },
    flush: () => pending,
  };
}
