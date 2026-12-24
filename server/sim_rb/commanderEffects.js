import { canReceiveHealing, controlTicks, damage, restore, untargetable, updateVisibility } from './traits.js';
import { BOMB_RADIUS, FOCUS_TICKS, MAELSTROM_TICKS, denialHealing, relayLanding } from '../../shared/rb_commanders.js';
import { hypot } from '../sim/detmath.js';
import { commandPositions, deployPosition } from './collision.js';
import { stun } from './expansionEffects.js';

// [ASSUMED] Positions are sampled at resolution. Commands store only numbers,
// IDs and points, never workers, combat actors or local animation state.
const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export const fighter = u => u.cardId != null && !u.kind && !u.minion && !u.token && !u.golem &&
  !u.dead && !u.waiting && u.hp > 0 && !u.hidden && !u.engineHidden && !u.engineImmune &&
  !u.invulnerable && !(u.recoverEnd > u.operatorTick) && !untargetable(u);
const nearby = (actors, p, radius = p.r) => actors.filter(u => distance2(u, p) <= radius ** 2)
  .sort((a, b) => distance2(a, p) - distance2(b, p) || a.id - b.id);

export function focusTarget(units, side, point) {
  return nearby(units.filter(u => u.side !== side && u.visible && fighter(u)), point)[0];
}

function freeze(u, ticks) {
  if (u.immuneDebuffs || u.immunities?.frozen) return false;
  const duration = controlTicks(u, ticks);
  // Native timers decrement before movement, stun is sampled before decrement.
  u.frozen = Math.max(u.frozen || 0, duration + 1);
  u.stun = Math.max(u.stun || 0, duration);
  u.moving = false;
  return true;
}

function blizzard(w, p, enemies) {
  const age = w.tick - p.triggerTick;
  p.frozenIds ??= [];
  for (const u of nearby(enemies, p)) {
    if (u.immuneDebuffs) continue;
    if (age < 60 && !u.immunities?.slow && u.family !== '10054' && u.family !== '1234')
      u.commandSlowUntil = w.tick + 1;
    if (!age || age % 20 || p.frozenIds.includes(u.id) || u.immunities?.cold) continue;
    // Isolate this field's 4 s chill from native chill()'s 4 s freeze duration.
    if (w.tick < u.commandColdUntil && freeze(u, 20)) {
      p.frozenIds.push(u.id);
      u.commandColdUntil = 0;
    } else u.commandColdUntil = w.tick + controlTicks(u, 40);
  }
  if (age >= 60) p.doneTick = w.tick;
}

function nova(w, p, enemies) {
  const s = w.lanes.storm;
  if (p.x ** 2 + p.y ** 2 <= p.r ** 2 && !s.active && s.ready != null &&
      s.ready <= w.tick && w.tick < w.c.lanes.stop && !(w.tick < s.iceUntil))
    s.iceUntil = w.tick + 60;
  p.actualHits = nearby(enemies, p).slice(0, 8).filter(u => freeze(u, 40)).map(u => u.id);
}

function strike(w, p, hits, stunTicks = 0, power = p.power, type = 'PHYSICAL') {
  p.actualHits = [];
  for (const { unit, origin = p, overlap } of hits) {
    // A temporary damage source is never added to the battlefield. Preserve
    // armour, immunity, charges, shields, death phases and seat attribution.
    const actor = { side: p.side, ownerId: p.ownerId, kind: 'commander', orderId: p.orderId, traits: [],
      x: origin.x, y: origin.y, atk: power, maxHp: 1, hp: 1, operatorTick: w.tick,
      secondBlast: overlap ? Math.round(p.power / 2) : 0 };
    if (damage(actor, unit, w.c, 1, type) === 0) continue;
    p.actualHits.push(unit.id);
    if (stunTicks && unit.hp > 0) stun(unit, stunTicks);
  }
  p.doneTick = w.tick;
}

function explode(w, p, enemies) {
  // Snapshot all carriers before damage. A carrier killed by the first blast
  // on this tick still explodes, but one lost earlier does not.
  p.bombs = enemies.filter(u => p.carriers.includes(u.id)).map(({ x, y }) => ({ x, y }));
  const hits = [];
  for (const unit of enemies) {
    const sources = p.bombs.filter(b => distance2(b, unit) <= BOMB_RADIUS ** 2);
    if (sources.length) hits.push({ unit, origin: sources[0], overlap: sources.length > 1 });
  }
  strike(w, p, hits, 25);
}

function detonate(w, p, enemies) {
  if (w.tick >= p.triggerTick + 350 || w.commands.some(q => q.action === 'mine' &&
      q.ownerId === p.ownerId && q.triggerTick > p.triggerTick && q.triggerTick <= w.tick)) {
    p.doneTick = w.tick;
    p.expired = true;
    return;
  }
  if (enemies.some(u => !u.air && distance2(u, p) <= 0.7 ** 2))
    strike(w, p, nearby(enemies, p).slice(0, 4).map(unit => ({ unit })), 35);
}

function denial(w, p, actors, enemies) {
  const friends = nearby(actors.filter(u => u.side === p.side && u.hp < u.maxHp &&
    canReceiveHealing(u, w.tick)), p);
  const healing = denialHealing(p.tick);
  p.healed = [];
  for (const u of friends) {
    const gain = restore(u, healing, w.tick, false, p);
    if (gain) p.healed.push({ id:u.id, gain });
  }
  const targets = nearby(enemies, p);
  strike(w, p, targets.map(unit => ({ unit })), 0, p.power, 'TRUE');
  for (const u of targets) {
    if (u.hp <= 0 || u.immuneDebuffs || u.immunities?.slow || u.family === '10054' || u.family === '1234') continue;
    u.denialUntil = Math.max(u.denialUntil || 0, w.tick + controlTicks(u, 25));
  }
}

// [ASSUMED] The reserve draws real attacks, but has no collision, objective
// weight, healing or death procs. Reuse the local heavy defender's rig only.
function deploy(w, p) {
  p.doneTick = w.tick;
  p.actualHits = [];
  const u = {
    unitId:'rb_doctor_guard', decoy:true, side:p.side, ownerId:p.ownerId, orderId:p.orderId,
    x:p.x, y:p.y, born:w.tick, retireAt:w.tick + 80, standard:true, taunt:1, branchTaunt:0,
    operatorTick:w.tick, deployGuardUntil:w.tick + 10,
    minion:true, supportOnly:true, engineFixed:true, rooted:true, hp:p.power, maxHp:p.power,
    def:120, res:5, range:0, atk:0, speed:0, radius:.38, traits:[], role:'坦克', tier:2,
    modelId:'enemy_1006_shield_3', skel:'/assets/spine/enemy/enemy_1006_shield_3/enemy_1006_shield_3.skel',
    visualHeight:1.53668, visualWidth:1.31817,
  };
  const pos = deployPosition(w, u);
  if (!pos) return;
  Object.assign(u, pos, { id:++w.serial });
  w.all.push(u);
  w.stats.observe(u);
  p.landing = pos;
  p.actualHits.push(u.id);
}

function canRelay(u, side, tick) {
  if (u.side !== side || u.extra || u.lift || u.warp || u.barrageUntil > tick) return false;
  // Friendly relocation ignores hostile control immunity. Stationary and
  // scripted movement cannot be interrupted, including a channelled barrage.
  return !u.engineRoot && (!u.engineFixed || (u.air && u.family === '2025'));
}

export function relayCandidates(w, player, point, r) {
  return nearby(w.all.filter(u => fighter(u) && canRelay(u, player.side, w.tick)), point, r)
    .slice(0, 3).map(u => u.id);
}

// One source of truth for selection, occupancy and the projected footprints.
// Preview uses copies so it cannot move an actor or release a hub holder.
export function relayMoves(w, p, preview = false) {
  const ids = relayCandidates(w, p, p, p.r);
  if (!ids.length || !p.to) return [];
  const all = preview ? w.all.map(u => ({ ...u })) : w.all;
  const move = commandPositions({ c:w.c, all, commands:w.commands });
  const dx = p.to.x - p.x, dy = p.to.y - p.y;
  return ids.map(id => {
    const u = all.find(v => v.id === id);
    const { x:fromX, y:fromY } = u;
    const dest = relayLanding(w.c, p.side, u, { x:fromX + dx, y:fromY + dy });
    const holding = u.standard && u.hold;
    if (holding) u.hold = false;
    const moved = !!dest && move(u, dest.x - u.x, dest.y - u.y, true);
    if (holding && !moved) u.hold = true;
    return { id, ownerId:u.ownerId, fromX, fromY, x:u.x, y:u.y, moved };
  });
}

function relay(w, p) {
  p.doneTick = w.tick;
  p.landings = relayMoves(w, p);
  p.actualHits = p.landings.filter(v => v.moved).map(v => v.id);
}

// [ASSUMED] Mass 0–2 takes the full pull. Each point above 2 reduces
// displacement, without affecting Arts damage or granting extra crowd control.
// Unlike levitation, a pull can move leaders and stun-immune fighters.
const movable = u => !u.kind && !u.golem && !u.engineFixed && !u.engineRoot &&
  !u.immuneDebuffs && !u.engineImmune && !u.invulnerable && !u.immuneControl && !u.superArmor &&
  !(u.family === '1274' && u.raging) && !u.lift && !u.warp && !u.recover && !u.lotus && !u.raid &&
  !u.immunities?.shift && !u.immunities?.pull && !u.shiftImmune;
function pull(w, p, enemies) {
  const hook = p.action === 'hook';
  const age = w.tick - p.impact;
  if (!hook && age % 10 !== 0) return;
  const group = nearby(enemies, p);
  if (!hook) {
    // Preserve the 72:25 split and give the final hit any rounding remainder.
    const pulses = MAELSTROM_TICKS / 10;
    const pulse = Math.round(p.power * 72 / (97 * pulses));
    const last = age >= MAELSTROM_TICKS;
    // Only the damage is capped. All movable enemies in this pulse can be pulled.
    strike(w, p, group.slice(0, 6).map(unit => ({ unit })), 0, last ? p.power - pulses * pulse : pulse, 'ARTS');
    if (last) return;
    delete p.doneTick;
  } else {
    p.doneTick = w.tick;
    p.actualHits = [];
  }
  if (!group.length) return;
  const move = commandPositions(w);
  const dest = hook ? { x: (p.side === 'BLUE' ? -1 : 1) * w.c.lanes.core, y: 0 } : p;
  // Move the front of the group first so the back can follow through vacated space.
  if (hook) group.sort((a, b) => distance2(a, dest) - distance2(b, dest) || a.id - b.id);
  for (const u of group) {
    if (!movable(u) || u.hp <= 0) continue;
    const dx = dest.x - u.x, dy = dest.y - u.y;
    const length = hypot(dx, dy);
    if (length < 1e-6) continue;
    const strength = Math.min(1, 2 / Math.max(1, u.mass || 1));
    const f = Math.min(1, (hook ? 2.25 : .75) * strength / length);
    if (move(u, dx * f, dy * f) && hook) p.actualHits.push(u.id);
  }
}

const protection = a => a.action === 'denial' || a.action === 'rally';

export function tickCommands(w) {
  const t = w.tick;
  // Resolve protection first. Sorting by server order keeps replay and live
  // delivery equivalent even when packets for the same tick arrive reversed.
  w.commands = w.commands.filter(p => p.action === 'barrier' ? t < p.triggerTick + 60 :
    p.doneTick == null || t < p.doneTick + 5).sort((a, b) =>
    Number(protection(b)) - Number(protection(a)) ||
    a.triggerTick - b.triggerTick || (a.orderId ?? a.slot) - (b.orderId ?? b.slot));
  let actors;
  for (const p of w.commands) {
    if (p.doneTick != null || t < p.triggerTick || p.action === 'barrier') continue;
    if (t < p.impact && !(p.action === 'bomb' && t === p.triggerTick)) continue;
    if (p.action === 'maelstrom' && (t - p.impact) % 10) continue;
    if (!actors) {
      actors = w.all.filter(fighter);
      // beforeCombat has set circle detection, combat has not refreshed sight yet.
      for (const u of actors) updateVisibility(u, w.all, w.c, t);
    }
    if (p.action === 'deploy') {
      deploy(w, p);
      continue;
    }
    if (p.action === 'relay') {
      relay(w, p);
      continue;
    }
    if (p.action === 'rally') {
      const group = nearby(actors.filter(u => u.side === p.side), p).slice(0, 6);
      for (const u of group) u.commandRallyUntil = t + 60;
      p.actualHits = group.map(u => u.id);
      p.doneTick = t;
      continue;
    }
    const enemies = actors.filter(u => u.side !== p.side && u.visible && u.hp > 0);
    if (p.action === 'denial') denial(w, p, actors, enemies);
    else if (p.action === 'focus') {
      const target = focusTarget(enemies, p.side, p);
      if (target) {
        target.focusUntil = t + FOCUS_TICKS;
        target.focusOrder = p.orderId;
      }
      p.actualHits = target ? [target.id] : [];
      p.doneTick = t;
    } else if (p.action === 'hook' || p.action === 'maelstrom') pull(w, p, enemies);
    else if (p.action === 'bomb') {
      if (t === p.triggerTick) p.carriers = nearby(enemies, p).slice(0, 3).map(u => u.id);
      if (t >= p.impact) explode(w, p, enemies);
    } else if (p.action === 'mine') detonate(w, p, enemies);
    else if (p.action === 'cold') blizzard(w, p, enemies);
    else if (p.action === 'freeze') {
      nova(w, p, enemies);
      p.doneTick = t;
    } else if (p.action === 'arrow' || p.action === 'spear') {
      const arrow = p.action === 'arrow';
      const hits = nearby(enemies, p).slice(0, arrow ? 1 : 5).map(unit => ({ unit }));
      strike(w, p, hits, 25);
    }
  }
}
