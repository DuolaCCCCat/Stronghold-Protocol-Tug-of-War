// Local timing probe. Record cumulative core damage in a single simulation.
// Usage: node tools/probe-lane-core-time.mjs 2 77,78 live [coreHp]
// Red policy: live, empty, or the second its bot starts spending its funds.
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE, FRONTLINE } from '../shared/rb_threeLane.js';

const [sizeText='2', seeds='77', red='live', hpText] = process.argv.slice(2);
const size = Number(sizeText);
const start = red === 'empty' ? Infinity : red === 'live' ? 0 : Number(red);
assert.ok([1, 2].includes(size) && start >= 0);
const slots = size === 1 ? [0, 3] : [0, 1, 3, 4];
const { c, units } = library.get();
for (const seed of seeds.split(',').map(Number)) {
  const h = new WaveSyncHost(c, units, seed);
  h.teamLimit = size;
  h.variant = process.argv.includes('--front') ? FRONTLINE : THREE_LANE;
  for (const slot of slots) h.seats[slot] = { ws: { readyState: 1, send() {} } };
  h.start(0);
  if (hpText && hpText !== '--front') h.c.structuresBlue.boss.hp = Number(hpText);
  const w = new RbWorld(h.c, h.pool);
  const cores = w.all.filter(u => u.kind === 'boss');
  let peak = 0;
  const marks = {}, hp = cores[0].maxHp;
  const wave = h.laneWave.bind(h);
  h.laneWave = t => {
    if (t % 10 === 0) for (const slot of slots)
      if (slot < 3 || t >= start * 10) h.bot(h.players[slot]);
    wave(t);
  };
  let i = 0, j = 0;
  while (!h.winner && h.tick < h.c.lanes.limit) {
    h.step();
    while (i < h.history.length) w.enqueue(h.history[i++]);
    w.stepTick();
    peak = Math.max(peak, w.all.length);
    const loss = hp - Math.max(0, Math.min(...cores.map(u => u.hp)));
    for (const value of [1, 400000, 500000, 600000, 700000, 800000, 1000000, hp])
      if (loss >= value) marks[value] ??= w.tick / 10;
    while (j < w.events.length) {
      const e = w.events[j++];
      if (e.event === 'LANE_INTERVAL') for (const slot of slots)
        h.report(slot, { type: M.C2S_BATTLE_MILESTONE, matchId: h.matchId, ...e });
    }
  }
  assert.equal(h.tick, h.ledger.through);
  console.log(JSON.stringify({ size, seed, red, hp, marks, winner:h.winner, end:w.tick/10, peak,
    loss:cores.map(u => hp - Math.max(0,u.hp)), sieges:w.lanes.siege.length }));
}
