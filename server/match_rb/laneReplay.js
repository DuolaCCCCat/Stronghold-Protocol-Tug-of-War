import { parentPort, workerData } from 'node:worker_threads';
import { RbWorld } from '../sim_rb/RbWorld.js';

// A fresh world with no client checkpoint, economy, or voted outcomes.
// The parent verifies the already-paid prefix before applying any suffix.
const { c, pool, history, tick } = workerData;
const world = new RbWorld(c, pool);
for (const packet of history) world.enqueue(packet);
while (world.tick < tick && !world.lanes.winner) world.stepTick();
parentPort.postMessage(world.events.filter((e) => e.event === 'LANE_INTERVAL')
  .map(({ tick, frames, winner }) => ({ tick, frames, winner })));
