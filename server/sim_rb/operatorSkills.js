// Local, replayable hooks for abilities that are not a single attack.
// Save coordinates, ticks and IDs only. All distances use the continuous battle map.
import { createRng } from '../sim/rng.js';
import { rollKey } from './standardOrder.js';
import { chill } from './expansionEffects.js';
import { canReceiveHealing, damage, dist2, local, restore, untargetable } from './traits.js';
import { actionInterval, applyElement } from './nativeEnemy.js';
import { begin } from './skills.js';

const live = (v) => !v.engineHidden && v.hp > 0 && !v.waiting && !v.hidden && !v.recover;
const byDistance = (p) => (a, b) => dist2(p, a) - dist2(p, b) || a.id - b.id;
const friends = (u, near, r) =>
  near.filter((v) => !v.kind && live(v) && u.side === v.side && dist2(u, v) <= r * r);
const foes = (u, near, p, r) =>
  near.filter((v) => live(v) && !v.kind && v.side !== u.side && v.visible && !untargetable(v) && dist2(v, p) <= r * r);
const dir = (u) => u.facing || (u.side === 'BLUE' ? 1 : -1);
// A neural burst and Mantra's own S3 both grant palsy. Its trigger checks
// living Mantras at consumption, including after the original applier died.
export function triggerPalsy(w, v) {
  let prob = 0;
  for (const u of w.all) {
    if (!u.palsyTalent || u.side === v.side || !live(u) || !local(u, v) ||
        (!v.visible && !(u.castUntil > w.tick))) continue;
    damage(u, v, w.c, u.palsyTalent.atk_scale, 'ELEMENT', true);
    prob = Math.max(prob, u.palsyTalent.prob);
    if (v.hp <= 0) break;
  }
  if (!prob || !createRng(rollKey(v) ^ Math.imul(w.tick, 0x9e3779b9)).chance(prob)) v.palsy--;
}
const heal = (w, u, value, source = u) => restore(u, Math.round(value), w.tick, true, source);
function strike(w, u, v, scale, type) {
  w.onImpact?.(u.id, v, type);
  const lost = damage(u, v, w.c, scale, type, type === 'ELEMENT') || 0;
  if (type === 'ARTS' && u.burnRatio && lost) applyElement(w, v, 'burn', lost * u.burnRatio, u);
  return lost;
}
export function guardHit(v, source, type) {
  const t = v.operatorTick,
    s = v.casting,
    bb = s.bb;
  if (type === 'TRUE' || !source || source.side === v.side || source.side == null || t == null) return 1;
  if (!v.stun && !v.lift && !v.noSp && !(v.poseUntil > t) && (v.charges ?? 3) > 0 && source.id != null && local(v, source)) {
    v.charges ??= 3;
    begin(v, t, source);
    v.retaliate = { x: source.x, y: source.y, id: source.id, at: t + 3 };
    v.facing = source.x > v.x ? 1 : -1;
  }
  const age = (t - v.castStart) / 10;
  if (!(age < bb.skill_duration)) return 1;
  return (
    1 -
    bb.damage_resistance *
      Math.min(1, (bb.skill_duration - age) / (bb.skill_duration - bb.shelter_hold_duration))
  );
}
// Oxi's second talent follows nearby opposing burn bursts, including those
// triggered by other allies. Keep tile leases and per-victim clocks serializable.
function footprints(w, u) {
  if (!u.trails) return;
  const t = w.tick, bb = u.footprint, interval = Math.round(bb.field_interval * 10);
  const tiles = (u.fireTiles ??= {});
  const hits = (u.fireHits ??= {});
  for (const key of Object.keys(tiles)) if (tiles[key] <= t) delete tiles[key];
  // [ASSUMED] Map the continuous RB position to the nearest tile.
  const tile = (v) => Math.round(v.x) + ',' + Math.round(v.y);
  u.trails = u.trails.filter((trail) => {
    if (trail.until <= t) return false;
    const v = w.all.find((o) => o.id === trail.id && o.hp > 0 && !o.waiting);
    const p = v ?? trail;
    if (!local(u, p)) return false;
    const key = tile(p);
    if ((!tiles[key] && Object.keys(tiles).length < bb.max_count) || (tiles[key] && t >= trail.next)) {
      if (!tiles[key]) w.onNativeFx?.('zone', {
        id: u.id, x: Math.round(p.x), y: Math.round(p.y), r: 0.5, dur: bb.field_duration, skill: 'oxi:footprint',
      });
      tiles[key] = t + bb.field_duration * 10;
      trail.next = t + interval;
    }
    return !!v;
  });
  for (const id of Object.keys(hits)) if (hits[id] + interval <= t) delete hits[id];
  if (!Object.keys(tiles).length) {
    if (!u.trails.length) u.trails = u.fireTiles = u.fireHits = null;
    return;
  }
  for (const v of w.all) {
    if (v.kind || v.air || v.side === u.side || !live(v) || !tiles[tile(v)]) continue;
    hits[v.id] ??= t + interval;
    if (hits[v.id] > t) continue;
    hits[v.id] += interval;
    if (v.visible) strike(w, u, v, bb.field_atk_scale, 'ARTS');
  }
}
function retaliate(w, u, near) {
  footprints(w, u);
  const t = w.tick,
    bb = u.casting.bb,
    d = u.retaliate;
  u.layers = (u.layers || []).filter((end) => end > t);
  if (d && d.at <= t) {
    const p = near.find((v) => v.id === d.id && live(v) && local(u, v)) || d;
    u.retaliate = null;
    const r = bb.ability_range_radius;
    u.flash = { x: p.x, y: p.y, at: t, r };
    w.onLaunch?.(u, p === d ? { x: p.x, y: p.y } : p, 'skill', { type: 'ARTS' });
    let dealt = 0;
    for (const v of near)
      if (live(v) && v.side !== u.side && dist2(v, p) <= r * r) {
        dealt += strike(w, u, v, bb.retaliate_atk_scale, 'ARTS');
      }
    heal(w, u, dealt * bb.heal_ratio);
    const expiry = t + Math.round(bb.stack_duration * 10);
    u.layers.fill(expiry);
    u.layers.push(expiry);
    if (u.layers.length > bb.max_stack_cnt) u.layers.shift();
  }
  u.oxiAtk ??= u.atk;
  u.oxiDef ??= u.def;
  u.atk = Math.round(u.oxiAtk * (1 + u.layers.length * bb.atk));
  u.def = Math.round(u.oxiDef * (1 + u.layers.length * bb.def));
  u.attackClip = u.layers.length ? 'Skill_2_Attack' : 'Attack';
  u.maxTargets = u.layers.length ? 6 : 1;
}
// [ASSUMED] Preserve the health fraction when S3 starts or expires.
// Keep the ash aura separate so either bonus can expire first.
export function oniHealth(u, active) {
  const base = u.maxHp - (u.ashBonus || 0) - (u.oniBonus || 0);
  u.oniBonus = active ? Math.round(base * u.casting.bb.max_hp) : 0;
  const max = base + u.oniBonus + (u.ashBonus || 0);
  if (u.hp > 0) u.hp = Math.max(1, Math.round(u.hp * max / u.maxHp));
  u.maxHp = max;
}

// RB replaces manual cancellation with a single automatic lethal-hit trigger.
// Keep the deadline on the instance after expiry to prevent another rescue.
export function oniRescue(u, t = u.operatorTick ?? 0) {
  if (u.hp > 0 || u.dead || u.casting?.type !== 'oni') return false;
  if (u.lockUntil == null) {
    const s = u.casting;
    oniHealth(u, true);
    u.castStart = t;
    u.effectAt = t + s.windup;
    u.lockUntil = u.castUntil = t + s.lockTicks;
    u.poseUntil = u.castUntil + s.tail;
    u.castReady = u.castUntil + s.cooldown;
    u.cd = 0;
  }
  if (t >= u.lockUntil) return false;
  u.hp = 1;
  return true;
}
function cabin(w, u, near) {
  const z = u.cabin,
    t = w.tick,
    bb = u.casting.bb;
  if (!z) return;
  if (t >= u.castUntil) {
    u.cabin = null;
    return;
  }
  const age = t - z.start;
  if (age < 0) return;
  if (age <= 15) {
    z.x = z.origin + z.dir * age * 0.2;
    for (const v of foes(u, near, z, 0.85).sort(byDistance(z))) {
      if (v.air || v.leader || z.ids.includes(v.id) || z.ids.length >= bb['attack@max_passenger_cnt'])
        continue;
      const mass = v.mass ?? 1;
      if (z.weight + mass > bb['attack@max_passenger_mass']) continue;
      z.ids.push(v.id);
      z.weight += mass;
    }
    for (const v of near) if (z.ids.includes(v.id) && local(z, v)) v.tow = { x: z.x + z.dir * 0.45, y: z.y, until: t + 2 };
  } else
    for (const v of foes(u, near, z, 1.5)) {
      v.vortexSlow = t + 2;
      if ((age - 15) % 10 === 0) {
        strike(w, u, v, bb['attack@physical_atk_scale'], 'PHYSICAL');
        applyElement(w, v, 'erosion', bb['attack@water_element'], u);
      }
    }
}
function harvest(w, u, near) {
  const t = w.tick, s = u.casting, bb = s.bb;
  const radius = s.healRadius ?? w.c.sim.auraRadius;
  const allies = friends(u, near, radius);
  if (t >= u.nextHarvest) {
    const p = allies.filter((v) => canReceiveHealing(v, t)).sort(
      (a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id,
    )[0];
    u.patient = p?.id ?? null;
    if (p) {
      w.onLaunch?.(u, p, 'heal');
      heal(w, p, u.atk * (1 + bb.atk) * s.healingBonus, u);
    }
    u.nextHarvest = t + (s.healTicks ?? u.interval);
  }
  // [ASSUMED] Only the current patient carries the local support effect.
  const patient = allies.find((v) => v.id === u.patient);
  if (!patient) return;
  const buff = near.some((v) => live(v) && !v.kind && !v.air && v.side !== u.side &&
    local(u, v) && dist2(patient, v) <= 1.5 ** 2);
  for (const v of allies) {
    if (!v.air && dist2(patient, v) <= 1.5 ** 2) {
      v.harvestGuardUntil = t + 2;
      if (t % 10 === 0) restore(v, s.regen ?? Math.round(40 * s.healingBonus), t, false, u);
    }
    if (buff) {
      v.harvest = bb.e_atk;
      v.haste = bb.e_attack_speed;
    }
  }
}
function mantraTargets(u, near) {
  return near.filter(
    (v) => live(v) && !untargetable(v) && !v.kind && v.side !== u.side && dist2(v, u) <= u.casting.radius ** 2,
  );
}
function addPalsy(u, v, targets, t) {
  if (v.immunities?.palsy || v.immuneDebuffs || !targets.includes(v)) return;
  // Preserve an existing third stack from neural burst. Excess layers arc as before.
  const count = (v.palsy || 0) + u.casting.bb.per_active;
  v.palsy = Math.max(v.palsy || 0, Math.min(2, count));
  if (count <= v.palsy) return;
  const others = targets.filter((a) => a !== v && dist2(a, v) <= 9)
    .sort(byDistance(v)).slice(0,u.casting.arcTargets ?? 1);
  for (let i = 0; i < count - v.palsy; i++) {
    u.jumps.push({ at: t + i * 3, id: v.id });
    for (const other of others) u.jumps.push({ at: t + i * 3 + 2, id: other.id, from: v.id });
  }
}
function mantra(w, u, near) {
  const targets = mantraTargets(u, near);
  for (const v of targets) v.visible = true;
  for (const ally of friends(u, near, w.c.sim.auraRadius)) {
    if (!ally.charId || !(ally.castStart >= u.castStart)) continue;
    const id = ally.id + '/' + ally.castStart;
    if (u.activations.includes(id)) continue;
    u.activations.push(id);
    for (const v of targets) addPalsy(u, v, targets, w.tick);
  }
}
export function operatorTick(w, u, near) {
  const k = u.casting.type,
    t = w.tick;
  if (k === 'reprisal') retaliate(w, u, near);
  if (k === 'surge') cabin(w, u, near);
  if (k === 'palsy' && u.jumps) {
    u.jumps = u.jumps.filter((j) => {
      if (j.at > t) return true;
      const v = near.find((v) => v.id === j.id && live(v) && !untargetable(v) && dist2(u, v) <= u.casting.radius ** 2);
      if (v) {
        w.onLaunch?.(u, v, 'skill', { type: 'ELEMENT', from: j.from });
        damage(u, v, w.c, u.casting.bb.atk_scale, 'ELEMENT', true);
        u.flash = { x: v.x, y: v.y, r: 0.7, at: t };
      }
      return false;
    });
  }
  if (t < u.effectAt || !(t < u.castUntil) || u.stun) return;
  if (k === 'harvest') harvest(w, u, near);
  if (k === 'palsy') mantra(w, u, near);
}
export function operatorShot(u, first, candidates, near, t, c, world) {
  const s = u.casting,
    k = s.type,
    b = s.bb;
  if (!['front', 'oni', 'harvest', 'surge', 'palsy'].includes(k)) return false;
  const direction = dir(u);
  let list = [first];
  if (k === 'front') {
    list = candidates
      .filter((v) => (v.x - u.x) * direction >= -0.1)
      .sort(byDistance(u))
      .slice(0, b.max_target);
    for (const v of list) {
      damage(u, v, c, b.atk_scale, 'PHYSICAL');
      if (v.kind || v.immuneDebuffs) continue;
      chill(v, b.cold);
      v.revealUntil = Math.max(v.revealUntil || 0, t + 10 * b.cold);
      v.visible = true;
    }
  } else if (k === 'oni') {
    const locked = u.lockUntil > t;
    u.oniClip = locked ? s.lastStand : u.oniClip === s.clip ? s.alternate : s.clip;
    list = [first, ...candidates.filter((v) => v !== first && !v.air).sort(byDistance(u))].slice(0, s.targets);
    for (const v of list)
      for (let i = 0; i < (locked ? 4 : 2) && v.hp > 0; i++) damage(u, v, c, s.scale, 'PHYSICAL');
  } else if (k === 'harvest') {
    damage(u, first, c, 1 + b.atk, 'PHYSICAL');
  } else if (k === 'surge') {
    const others = foes(u, near, first, 1.5)
      .filter((v) => !v.air && v !== first)
      .sort(byDistance(first));
    list = [first, ...others.slice(0, b['attack@max_target'])];
    for (const v of list) damage(u, v, c, b['attack@aoe_atk_scale'], 'PHYSICAL');
  } else {
    list = [first, ...candidates.filter((v) => v !== first).sort(byDistance(u))].slice(
      0,
      b['attack@max_target'],
    );
    const targets = mantraTargets(u, near);
    for (const v of list) {
      damage(u, v, c, 1 + b.atk, 'ARTS');
      if (live(v)) addPalsy(u, v, targets, t);
    }
  }
  for (const v of list) {
    if (v !== first && (k === 'surge' || k === 'front')) world?.onImpact?.(u.id, v, 'PHYSICAL');
    else world?.onLaunch?.(u, v, 'skill');
  }
  u.extraTargets = list.filter((v) => v !== first).map((v) => v.id);
  u.flash = { x: first.x, y: first.y, at: t, r: k === 'surge' ? 1.5 : 0.85 };
  return true;
}
