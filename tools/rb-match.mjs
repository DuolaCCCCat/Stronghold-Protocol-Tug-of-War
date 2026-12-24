import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');

for (const seed of process.argv.length > 2 ? process.argv.slice(2).map(Number) : [21, 42, 123]) {
  const host = new WaveSyncHost(c, units, seed);
  const world = new RbWorld(host.c, host.pool);
  for (const p of host.players) host.bots.add(p.slot);
  host.start(0);
  host.quorum = 1;
  let index = 0,
    count = 0,
    peak = 0;
  for (let t = 0; t < 90000 && !host.winner; t++) {
    host.step();
    while (index < host.history.length) world.enqueue(host.history[index++]);
    world.stepTick();
    peak = Math.max(peak, world.all.length);
    if (t % 3000 === 0)
      console.log(
        t,
        world.all.length,
        world.all.filter((u) => u.kind === 'boss').map((u) => u.hp),
      );
    while (count < world.events.length) host.report(0, world.events[count++]);
  }
  const replay = new RbWorld(host.c, host.pool);
  for (const event of host.history) replay.enqueue(event);
  const start = performance.now();
  while (replay.tick < world.tick) replay.stepTick();
  console.log({
    seed,
    tick: world.tick,
    peak,
    events: world.events,
    winner: host.winner,
    replayMs: Math.round(performance.now() - start),
    identical: replay.computeHash() === world.computeHash(),
    levels: host.players.map((p) => p.levels),
  });
}
