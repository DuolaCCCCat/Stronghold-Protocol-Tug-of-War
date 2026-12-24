// Deterministic strategy samples, separate from the transport / consensus test.
// [ASSUMED] Each seat buys and merges like an AI. Strategy alone overrides orders.
// Use one simulated world and feed its intervals to the test ledger at each second.
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE, postAt } from '../shared/rb_threeLane.js';
const { c, units } = library.get();
const seed = Number(process.argv[2] || 77);
const period = Number(process.argv[3] || 40);
if (![35, 40, 45].includes(period)) throw Error('Expected a period of 35, 40 or 45 seconds.');
const plans = { centre: ['mid', 'mid'], split: ['north', 'south'], flank: ['north', 'north'] };
function run(blue, red) {
  const host = new WaveSyncHost(c, units, seed);
  host.variant = THREE_LANE;
  host.teamLimit = 2;
  const roster = [0, 1, 3, 4];
  for (const slot of roster) host.seats[slot] = { ws: { readyState: 1, send() {} } };
  host.start(0);
  host.c.spawning.turnIntervalSec = period;
  const w = new RbWorld(host.c, host.pool);
  const income = { BLUE: 0, RED: 0 };
  host.botLane = (p) => {
    const lane = plans[p.side === 'BLUE' ? blue : red][p.slot % 3];
    p.lane = lane;
    if (lane === 'mid' || p.plotUnits.length < 2 || p.plotUnits.some((u) => postAt(p, u.col, u.row))) return;
    const card = p.plotUnits.find((u) => host.defs[u.unitId].tier < 5 && host.defs[u.unitId].roleGroup !== 'AIR');
    if (card) host.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: card.id, col: 6, row: lane === 'north' ? 0 : 2 });
  };
  while (!host.winner && host.tick < host.c.lanes.limit) {
    host.step();
    if (host.tick % 10 === 0) for (const slot of roster) host.bot(host.players[slot]);
    if (host.history.at(-1)?.spawnTick === host.tick) w.enqueue(host.history.at(-1));
    w.stepTick();
    const last = w.events.at(-1);
    if (last?.event !== 'LANE_INTERVAL' || last.tick !== w.tick) continue;
    const before = [host.players[0].funds, host.players[3].funds];
    for (const slot of roster) host.report(slot, { type: M.C2S_BATTLE_MILESTONE, matchId: host.matchId, ...last });
    income.BLUE += host.players[0].funds - before[0];
    income.RED += host.players[3].funds - before[1];
  }
  const sides = ['BLUE', 'RED'];
  const perSide = (f) => sides.map(f).join('/');
  console.log(JSON.stringify({ seed, period, blue, red, tick: w.tick, winner: host.winner, hash: w.computeHash(),
    funds: perSide((s) => income[s]), golems: perSide((s) => w.lanes.siege.filter((u) => u.side === s).length),
    core: perSide((s) => w.all.find((u) => u.kind === 'boss' && u.side === s)?.hp || 0),
    statue: perSide((s) => w.all.find((u) => u.kind === 'statue' && u.side === s)?.hp || 0),
    siegeDamage: perSide((s) => w.lanes.siege.filter((u) => u.side === s).reduce((n, u) => n + u.stats.buildings, 0)),
    frozen: w.lanes.storm.frozen, confirmed: host.ledger.through }));
}
const pairs = [['centre', 'split'], ['centre', 'flank'], ['split', 'flank']];
for (const [a, b] of pairs) {
  run(a, b);
  run(b, a);
}
