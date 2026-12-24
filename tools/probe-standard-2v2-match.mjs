// Local 4-bot replay. Keep the actual host draw, merge and wave paths.
import assert from 'node:assert/strict';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { library } from '../server/match_rb/library.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { STANDARD, standardConfig } from '../shared/rb_threeLane.js';
import { nextStage } from '../server/match_rb/commanders.js';
import { writeStandardReport } from './standard-reports.mjs';

const { c, units } = library.get();
const args = process.argv.slice(2);
const results = [];
const opt = (name, fallback) => args.find(s => s.startsWith('--'+name+'='))?.split('=')[1] ?? fallback;
const wire = value => JSON.parse(JSON.stringify(value));
for (const seed of opt('seeds','77').split(',').map(Number)) {
  const room = new WaveSyncHost(c, units, seed);
  room.variant = STANDARD;
  room.teamLimit = 2;
  for (const slot of [0,1,3,4]) room.setBot(slot, true);
  room.start();
  if (args.includes('--commanders')) {
    room.briefing = { stage:'pick', ends:0 };
    nextStage(room,0);
    nextStage(room,2500);
  }
  const setback = Number(opt('setback',2));
  if (setback !== 2) room.c = standardConfig(room.roomConfig,2,seed,units,setback);
  const rules = room.c.lanes;
  if (args.includes('--plain')) rules.sweep = false;
  if (args.includes('--circle')) rules.strip = false;
  if (args.includes('--double')) rules.doubleMark = true;
  const world = new RbWorld(wire(room.c), wire(room.pool), 1);
  const stop = Math.min(rules.limit, Number(opt('ticks',rules.limit)));
  let index = 0, peak = 0, contact, fallen, breach, firstVI, leftovers = 0;
  const siege = world.lanes.siege;
  const hp = kind => ['BLUE','RED'].map(side =>
    Math.max(0, Math.round(world.all.find(u => u.side === side && u.kind === kind)?.hp || 0)));
  try {
    for (let tick = 1; tick <= stop && !world.lanes.winner; tick++) {
      room.step();
      while (index < room.history.length) world.enqueue(wire(room.history[index++]));
      world.stepTick();
      if (world.finale && (tick === rules.stop || world.finale.winner))
        assert.equal(world.computeHash(), room.finalWorld.computeHash());
      world.events.length = 0;
      const active = world.all.filter(u => !u.kind && u.hp > 0 && !u.dead);
      peak = Math.max(peak,active.length);
      if (contact == null && active.some(u => u.hp < u.maxHp && Math.abs(u.x) < 10)) contact = tick;
      if (firstVI == null && active.some(u => !u.golem && u.tier === 6)) firstVI = tick;
      if (fallen == null && hp('statue').includes(0)) fallen = tick;
      if (breach == null && Math.min(...hp('boss')) < 160000) breach = tick;
      if (tick === rules.stop) leftovers = active.length;
      if (args.includes('--detail') && tick >= rules.stop && tick % 100 === 0)
        console.log(JSON.stringify({ tick, remaining:active.length, moving:active.filter(u=>u.moving).length,
          attacking:active.filter(u=>u.targetId!=null).length, cores:hp('boss') }));
      if (tick % 50 === 0) assert.ok(active.every(u => Number.isFinite(u.x+u.y+u.hp)));
    }
    const hash = world.computeHash();
    if (args.includes('--detail')) {
      console.log(JSON.stringify({ seed, tick:world.tick, queued:world.attacks.length,
        units:world.all.filter(u => !u.kind).slice(0,24).map(u =>
          [u.side,u.unitId,Math.round(u.x),Math.round(u.y),Math.round(u.hp),u.targetId,u.waiting,u.healOnly,u.supportOnly]) }));
    }
    if (args.includes('--replay')) {
      const copy = new RbWorld(wire(room.c),wire(room.pool),1);
      for (const packet of wire(room.history)) copy.enqueue(packet);
      for (let i=0; i<world.tick; i++) copy.stepTick();
      assert.equal(copy.computeHash(),hash);
    }
    const result = JSON.stringify({ seed, sweep:rules.sweep, strip:rules.strip, mark:rules.doubleMark ? 2 : 1,
      tower:rules.tower, packets:index, tick:world.tick, winner:world.lanes.winner, contact, firstVI,
      fallen, breach, towers:hp('statue'), cores:hp('boss'), peak, leftovers,
      ...(args.includes('--commanders') && {
        leaders:room.players.filter(Boolean).map(p=>p.commander),
        commands:room.history.filter(p=>p.action).length, finale:!!world.finale,
      }),
      summons:siege.map(s => [s.tick,s.side,Math.round(s.stats.buildings)]), hash });
    console.log(result);
    if (args.includes('--save')) results.push(result);
  } finally {
    room.ledger.close();
  }
}
if (results.length) writeStandardReport('standard-2v2.jsonl', results.join('\n') + '\n');
