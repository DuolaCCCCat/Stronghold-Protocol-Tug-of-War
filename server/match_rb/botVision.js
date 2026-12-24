// Read-only observer. Run one public packet stream per bot room, never one per
// seat. It cannot vote, settle a game, read hands, or change simulation RNG.
import { RbWorld } from '../sim_rb/RbWorld.js';
import { fighter } from '../sim_rb/commanderEffects.js';
import { FogOfWar } from '../../public/rb/fogOfWar.js';
import { withinOrder } from '../../shared/rb_commanders.js';
import { canAimAt } from '../../shared/rb_tactical.js';

const dist = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;
const ready = u => !u.kind && !u.dead && u.hp > 0 && !u.waiting && !u.hidden &&
  !u.engineHidden && !u.engineImmune && !u.invulnerable && !u.decoy && !u.sword;
const healing = u => u.role === '治疗' || u.healOnly || u.regenRatio || u.selfRegen;
export class BotVision {
  constructor(c, pool) {
    this.world = new RbWorld(c, pool);
    this.fog = Object.fromEntries(['BLUE','RED'].map(side => [side,new FogOfWar(side,c.map)]));
    this.views = new Map();
    this.previous = new Map();
    this.reserved = [];
  }
  step() {
    const w = this.world;
    w.stepTick();
    w.events.length = 0;
    // Bots act on the preceding frame, with half a second of public movement.
    if (w.tick % 10 === 4) {
      this.previous.clear();
      for (const u of w.all) if (ready(u)) this.previous.set(u.id, {x:u.x,y:u.y,hp:u.hp});
    }
    this.views.clear();
  }
  view(side) {
    if (this.views.has(side)) return this.views.get(side);
    const w = this.world, fog = this.fog[side];
    fog.update(w);
    const all = [...fog.units.values()].filter(w.c.casual ? ready : fighter);
    const mine = all.filter(u => u.side === side), enemies = all.filter(u => u.side !== side);
    const view = { mine, enemies, healing: enemies.some(healing) };
    this.views.set(side, view);
    return view;
  }
  reserve(side, key, at, ticks) {
    this.reserved.push({side,key,...at,until:this.world.tick + ticks});
  }
  // [ASSUMED] Predict marches, but don't lead through the opposing screen.
  // Targets already exchanging blows usually stay within one body radius.
  predict(u, other, delay) {
    const last = this.previous.get(u.id);
    if (!last || u.stun || u.frozen || u.rooted || dist(u,last) > 2.25 ||
        other.some(v => dist(u,v) <= (Math.max(1,u.range || 0)+.4)**2)) return u;
    const k = Math.min(delay + 1, this.world.c.casual ? 24 : 36) / 5;
    return { x:u.x+(u.x-last.x)*k, y:u.y+(u.y-last.y)*k };
  }
  aim(side,key,r,delay) {
    const w = this.world, {mine,enemies,healing:hasMedics} = this.view(side);
    const ally = key === 'rally' || key === 'relay';
    if (!enemies.length || (key === 'suppress' && !hasMedics)) return;
    this.reserved = this.reserved.filter(z => z.until > w.tick);
    const used = this.reserved.filter(z => z.side === side && z.key === key);
    const actors = ally ? mine : enemies, other = ally ? enemies : mine;
    const weight = u => {
      if (key === 'mine' && u.air || key === 'relay' && (u.extra || u.engineRoot || u.engineFixed) ||
          key === 'pulse' && (u.immuneDebuffs || u.immunities?.stun || u.stun > delay)) return 0;
      if (key === 'relay' && (u.hp > .6*u.maxHp || u.melee)) return 0;
      const power = 1 + (u.tier || 1)*.18;
      if (key === 'pulse' || key === 'arrow') return power*(u.role === '输出' ? 2 : 1);
      if (key === 'suppress') return power*(1.15-u.hp/u.maxHp);
      return power;
    };
    const pts = actors.map(u => {
      const point = this.predict(u, other, delay);
      const engaged = other.some(v => dist(u,v) <= 25);
      const last = this.previous.get(u.id);
      const stable = last && dist(last,u) < .01;
      // A long wind-up is better spent on a healthy back line or a stationary
      // fight. Two public samples also flag frontliners about to die.
      const dying = last && last.hp - u.hp > u.hp * .5;
      const precise = ['arrow','focus','spear'].includes(key);
      const confidence = precise ? (stable ? 2 : 1) * (dying ? .2 : 1) : 1;
      return { x:point.x, y:point.y, stable, engaged, score:weight(u)*confidence*(engaged ? 1.5 : 1) };
    }).filter(v => v.score > 0);
    const radius = key === 'deploy' ? 1.8 : r;
    let best, high = 0;
    for (const a of pts) {
      if (!a.engaged && (ally || key === 'suppress')) continue;
      if (used.some(z => dist(z,a) <= r*r)) continue;
      if (w.c.casual ? !canAimAt(w.c,side,key,a.x,a.y) : !withinOrder(w.c,key,a,side)) continue;
      let score = 0, count = 0;
      for (const b of pts) {
        const d = dist(a,b)/(radius*radius);
        if (d > 1) continue;
        score += b.score*(1 - .3*d);
        count++;
      }
      if (key === 'suppress' && (count < 4 || score < 3)) continue;
      if (key === 'nuke' && count < 7) continue;
      if (['arrow','focus'].includes(key) && count === 1 && !a.stable) continue;
      if (['freeze','maelstrom','bomb','rally'].includes(key) && count < 2) continue;
      if (key === 'denial') for (const v of mine)
        if (v.hp < v.maxHp && dist(a,v) <= radius*radius) score += 1;
      if (score > high) {
        high = score;
        best = { x:a.x, y:a.y };
      }
    }
    return best;
  }
}
