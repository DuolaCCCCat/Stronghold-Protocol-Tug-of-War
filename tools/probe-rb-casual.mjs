// Offline human-free room. Feed only the ordinary combat milestones back,
// as a client would. Do not write simulated wins to the player database.
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { tactics } from '../shared/rb_tactical.js';
import { STANDARD } from '../shared/rb_threeLane.js';
import { nextStage } from '../server/match_rb/commanders.js';

const {c,units} = library.get();
for (const spec of process.argv.slice(2)) {
  const [size,key,hp] = spec.split(':');
  const standard = size === 'standard';
  const room = new WaveSyncHost(c,units,Number(key));
  room.teamLimit = standard ? 2 : Number(size);
  if (standard) room.variant = STANDARD;
  for (const p of room.players) if (room.allowed(p.slot)) room.bots.add(p.slot);
  room.start(0);
  if (standard) {
    room.briefing = {stage:'pick',ends:0};
    nextStage(room,0);
    nextStage(room,2500);
  }
  const w = room.vision.world;
  if (hp) for (const u of w.all.filter(u=>u.kind==='boss')) u.hp=u.maxHp=Number(hp);
  const hits={}, cores=w.all.filter(u=>u.kind==='boss'), towers=w.all.filter(u=>u.kind==='statue');
  const measure = (key,count) => {
    const s = hits[key] ??= {uses:0,connected:0,total:0};
    s.uses++;
    if (count) s.connected++;
    s.total += count;
  };
  let peak=0,breach,firstTower,firstVI;
  // Count nuclear damage inside detonate. Corpses are already removed by the
  // time stepTick returns. Other area counts are occupancy, not net damage.
  const detonate = w.detonate.bind(w);
  w.detonate = p => {
    const before = w.all.filter(u => !u.kind && u.hp > 0 && u.side !== p.side).map(u => [u,u.hp]);
    detonate(p);
    measure('nuke',before.filter(([u,hp]) => u.hp < hp).length);
  };
  const step = w.stepTick.bind(w);
  room.quorum = standard ? 0 : 1;
  w.stepTick = () => {
    step();
    if (!standard) for (const m of w.events) room.report(0,m);
    if (!firstTower && towers.some(u=>u.hp<=0)) firstTower=w.tick/10;
    if (!breach && cores.some(u=>u.hp<u.maxHp)) breach=w.tick/10;
    if (!firstVI && w.all.some(u=>u.tier===6 && !u.kind && !u.golem)) firstVI=w.tick/10;
    peak=Math.max(peak,w.all.length);
    for (const m of w.warnings) if (m.skill && m.end===w.tick) {
      const r = tactics[m.skill].radius;
      measure(m.skill,w.all.filter(u=>!u.kind && u.side!==m.side &&
        (u.x-m.x)**2+(u.y-m.y)**2 <= r*r).length);
    }
    for (const m of w.commands || []) if (m.doneTick===w.tick && m.actualHits)
      measure(m.action,m.actualHits.length);
  };
  while (!room.winner && room.tick < room.finalTick-1 && !(standard && w.lanes.winner)) room.step();
  const finale = !room.winner && !w.lanes?.winner;
  if (finale) {
    room.quorum=0;
    while(!room.winner && room.tick<=room.finalTick+room.c.finale.maxDurationSec*10) room.step();
  }
  console.log(JSON.stringify({spec,firstVI,firstTower,breach,peak,cores:cores.map(u=>Math.max(0,u.hp)),
    finale,seconds:room.tick/10,winner:room.winner||w.lanes?.winner,hits}));
}
