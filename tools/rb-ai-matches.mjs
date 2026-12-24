import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { balanceRoot, balanceRecorder, revision } from '../server/match_rb/balance.js';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { batch } from './rb-batch.mjs';
import { observeCombat, report } from './rb-samples.mjs';

const root = join(balanceRoot, 'ai');
const matchId = (version, size, seed) => ['ai', version.release, version.build, size, seed].join('-');

export function play(lib, seed, size) {
  const host = new WaveSyncHost({ ...lib.c, structureSkins: lib.report.structureSkins }, lib.units, seed);
  host.teamLimit = size;
  for (const p of host.players) if (host.allowed(p.slot, size)) host.bots.add(p.slot);
  host.start(0);
  host.quorum = 1;
  const world = new RbWorld(host.c, host.pool);
  const tracker = observeCombat(world);
  let index = 0;
  const limit = host.finalTick + host.c.finale.maxDurationSec * host.c.sim.tickRateHz;
  while (!host.winner && host.tick <= limit) {
    host.step();
    while (index < host.history.length) world.enqueue(host.history[index++]);
    tracker.step();
    for (const event of world.events) host.report(0, event);
    world.events.length = 0;
  }
  if (!host.winner || (host.finalWorld && host.winner !== world.finale?.winner)) throw Error('Invalid result ' + seed);
  host.matchId = matchId(revision(lib), size, seed);
  return { host, combat: tracker.snapshot() };
}

if (parentPort && workerData?.aiMatches) {
  const lib = library.get();
  parentPort.on('message', async ({ seed, size }) => {
    const start = performance.now();
    const { host, combat } = play(lib, seed, size);
    let failure;
    const recorder = balanceRecorder(root, error => { failure = error; });
    recorder.bind(lib)(host, combat);
    await recorder.flush();
    if (failure) throw Error(failure);
    console.log(seed, size, host.winner, host.endTick / 10, host.wave, Math.round(performance.now() - start));
    parentPort.postMessage(host.matchId);
  });
} else if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [count = 24, first = 17001] = process.argv.slice(2).map(Number);
  if (![count, first].every(Number.isSafeInteger) || count < 1 || first < 1 || first + count > 2 ** 32) throw Error('Invalid batch');
  const jobs = Array.from({ length: count }, (_, i) => ({ seed: first + i, size: 1 + (first + i - 1) % 3 }));
  const version = revision(library.get());
  const existing = new Set(report(root).samples.map(m => m.id));
  const pending = jobs.filter(({ size, seed }) => !existing.has(matchId(version, size, seed)));
  console.log(version, pending.length, '/', jobs.length);
  await batch(import.meta.url, { aiMatches: true }, pending);
  const data = report(root);
  console.log(data.matches, data.simulated, data.finales);
}
