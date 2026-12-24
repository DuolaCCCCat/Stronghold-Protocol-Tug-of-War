// [ASSUMED] Offline commander timing study. No commands installed in live rooms.
// Use a real opening recruit, the production paths, and an uncontested march.
// No combat effects, hit probabilities or win rates are estimated here.
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { landWave } from '../server/sim_rb/laneMarch.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE, STORM_RADIUS, stormTicksLeft } from '../shared/rb_threeLane.js';

const { c, units } = library.get();
const host = new WaveSyncHost(c, units, 77);
host.teamLimit = 2;
host.variant = THREE_LANE;
for (const slot of [0, 1, 3, 4]) host.seats[slot] = { ws: { readyState: 1, send() {} } };
host.start(0);
const hz = host.c.sim.tickRateHz;
const lead = host.c.network.tacticalLeadTicks;
const charge = 2 * hz, warning = 2 * hz;
const earliest = new RbWorld(host.c, host.pool).lanes.storm.ready + stormTicksLeft(0, 'BLUE') - 1;
const sec = tick => tick / hz;
for (const initial of [0, 10]) {
  const boost = (30 - initial) * charge;
  const suppress = (70 - initial) * charge;
  const both = (30 + 70 - initial) * charge;
  console.log({ initial, boost:sec(boost), suppress:sec(suppress), suppressAfterBoost:sec(both),
    impact:sec(suppress + lead + warning), margin:sec(earliest - suppress - lead - warning) });
}
// One body, unopposed, no speed research. Test the two first-wave spend
// times against the same first-wave packet and a no-spend baseline.
const p = host.players[0];
host.act(p, { type:M.C2S_DRAW_UNIT, col:2, row:0 });
host.act(p, { type:M.C2S_MOVE_PLOT_UNIT, plotUnitId:p.plotUnits[0].id, col:6, row:0 });
const firstWave = host.next;
while (host.tick < firstWave) {
  assert.ok(host.running && !host.draft);
  host.step();
}
const wave = host.history.find(packet => packet.seats);
assert.ok(wave);
function march(speed, cast) {
  const w = new RbWorld(host.c,host.pool);
  w.tick = wave.spawnTick;
  landWave(w, wave);
  const unit = w.all.find(u => u.task === 'guard');
  assert.ok(unit);
  const start = cast * hz + lead;
  let arrival, ready;
  while (w.tick < 180 * hz) {
    const active = !unit.stationed && w.tick >= start && w.tick < start + 10 * hz;
    unit.speed = speed * (active ? 1.35 : 1);
    w.stepTick();
    assert.ok(unit.hp > 0 && !unit.targetId);
    if (unit.stationed) arrival ??= w.tick;
    if (w.lanes.north.owner === 'BLUE') { ready = w.tick; break; }
  }
  assert.ok(ready);
  return { arrival:sec(arrival), owned:sec(ready) };
}
for (const speed of [0.75, 1, 1.25]) {
  const plain = march(speed,Infinity), early = march(speed,40), late = march(speed,60);
  assert.ok(early.owned <= late.owned && late.owned <= plain.owned);
  console.log({ speed, plain, early, late });
}
console.log({ centreRadius:STORM_RADIUS, tacticalLead:sec(lead), warning:sec(warning) });
