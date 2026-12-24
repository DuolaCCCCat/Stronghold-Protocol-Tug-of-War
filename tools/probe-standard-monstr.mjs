// Paired, deterministic stress case. This is a skill ceiling check, not a matchmaking win rate.
import { library } from '../server/match_rb/library.js';
import { standardConfig } from '../shared/rb_threeLane.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const { c: base, units } = library.get();
const c = standardConfig(base, 2, 77, units);
const original = units.find(u => u.id === 'rb_op_monstr');
const roles = ['坦克', '突击', '突击', '输出', '输出', '输出'];
const buffs = { hpMult:1, atkMult:1, defMult:1, resFlatBonus:0 };
function fight(m, six, slot) {
  const w = new RbWorld(c, { 1:[m,...six] });
  const waves = [slot, 3 - slot].map((seat, n) => ({
    side: seat ? 'RED' : 'BLUE', slot: seat, ownerId: seat + 1, buffs,
    spawns: (n ? six : [m]).map(({id}, i) => ({
      task:'main', lane:'mid', unitId:id, slot:seat, cardId:i+1,
      x:(seat ? 1 : -1) * (2 + Math.floor(i / 3) * 1.4), y:[0,-1.4,1.4][i % 3],
    })),
  }));
  w.enqueue({type:M.S2C_FINALE, spawnTick:1, tick:1, waves, tieSide:'BLUE'});
  while (!w.finale?.winner && w.tick < 450) w.stepTick();
  return w.finale.live[waves[1].side] === 0 ? 1 : 0;
}
for (const tier of [2,3,4]) {
  const lineups = Array.from({ length:12 }, (_, i) => roles.map((role,j) => {
    const list = units.filter(u => u.tier === tier && u.role === role && u.roleGroup !== 'AIR' && !u.patrol && !u.supportOnly);
    return list[(i * 7 + j * 3) % list.length];
  }));
  for (const initialSp of [11,15]) {
    const results={tier, initialSp};
    for (const [scale,heal] of [[4.3,.5], [3,.5], [3,.25], [2.6,.25]]) {
      const m = structuredClone(original);
      Object.assign(m.casting, { initialSp, scale });
      m.casting.bb['attack@heal_scale'] = heal;
      results[scale+'/'+heal] = lineups.reduce((sum, six) => sum + fight(m, six, 0) + fight(m, six, 3), 0);
    }
    console.log(results);
  }
}
