import { cappedRange, MAX_UNIT_RANGE } from '../../shared/rb_rules.js';
import { canReceiveHealing, controlTicks, dist2, square, damage, restore, untargetable } from './traits.js';
import { chill, throwTide } from './expansionEffects.js';
import { operatorTick, operatorShot, oniHealth } from './operatorSkills.js';
import { actionInterval } from './nativeEnemy.js';
import { startRecruit, stepRecruit, recruitShot } from './recruits.js';
import { healElement } from './element.js';
import { hypot } from '../sim/detmath.js';

const live = (v) => !v.engineHidden && !v.kind && !v.waiting && v.hp > 0;
const nearest = (list, p) => list.sort((a, b) => dist2(p, a) - dist2(p, b) || a.id - b.id);
const active = (u, t) => t >= u.effectAt && t < u.castUntil;
export function locked(u, t) {
  // Keep the launch point fixed until liftOff applies its displacement.
  if (u.casting?.type === 'aglna2' && t < u.effectAt) return true;
  if (u.casting?.ammo && active(u, t) && !(t - u.skillShot < u.casting.cycle)) return false;
  return t < u.poseUntil && !u.casting.mobile;
}
export function ready(u, t) {
  const cost = u.casting?.attackCost;
  const opening = u.casting?.type === 'phenxi' && u.castStart == null;
  return (
    !u.lift && !u.engineStun &&
    !u.engineDisarmed &&
    !u.noSp &&
    u.casting &&
    !u.casting.reactive && !u.casting.channelled && u.casting.type !== 'nearl2' &&
    // SP bonuses may bring the timer forward after this unit's recharge
    // step. A timestamp alone never grants a charge that hasn't arrived.
    (!u.casting.charges || (u.charges ?? u.casting.charges) > 0) &&
    t >= (u.poseUntil || 0) &&
    (opening ? u.contactTick != null && t >= u.contactTick + 30 : cost ? (u.shieldSp || 0) >= cost : t >= (u.castReady || 0)) &&
    // Auras prepare before the normal attack or heal decrements cd.
    (opening || !u.cd || u.casting.type === 'calcification' || (u.casting.aura && u.cd === 1))
  );
}
export function begin(u, t, first) {
  const s = u.casting;
  u.castStart = t;
  u.effectAt = t + (s.windup || 0);
  u.castUntil = s.permanent ? Number.MAX_SAFE_INTEGER : u.effectAt + s.active;
  u.poseUntil = u.castUntil + (s.tail || 0);
  u.castReady = t + s.cooldown;
  if (s.type === 'oni') oniHealth(u, true);
  if (s.type === 'oni' || s.type === 'calcification') u.castReady = u.castUntil + s.cooldown;
  if (s.attackCost) u.shieldSp = 0;
  u.rooted = locked(u, t);
  u.cd = 0;
  if (s.charges) {
    u.charges ??= s.charges;
    u.charges--;
    u.nextCharge ??= t + s.cooldown;
    u.castReady = u.charges > 0 ? t : u.nextCharge;
  }
  if (s.type === 'palsy') {
    u.activations = [];
    u.jumps = [];
  }
  if (s.type === 'harvest') {
    u.patient = null;
    u.nextHarvest = u.effectAt;
  }
  if (s.type === 'surge') {
    const dir = u.facing || (u.side === 'BLUE' ? 1 : -1);
    u.cabin = { x: u.x, y: u.y, origin: u.x, dir, start: u.effectAt, weight: 0, ids: [] };
  }
  if (s.ammo) {
    u.rounds = u.ammoMax = s.ammo;
    u.lastShotUntil = 0;
    u.poseUntil = u.castUntil = Number.MAX_SAFE_INTEGER;
  }
  if (s.type === 'punch') u.focus = { id: first.id, x: first.x, y: first.y };
  if (s.type === 'vortex' || s.type === 'bind') {
    u.focus = { x: first.x, y: first.y, id: first.id };
    if (!first.immuneDebuffs) first.bound = u.castUntil;
  }
  if (s.type === 'dawn') u.shadows = Math.min(3, (u.shadows || 0) + s.bb.max_cnt);
}
function alliesOf(u, list, r, tick) {
  return list.filter((v) => v.side === u.side && canReceiveHealing(v, tick) && dist2(v, u) <= square(r));
}
function prepareAura(u, near, t, c, world) {
  const s = u.casting;
  if (s.type === 'veil') {
    if (!ready(u, t) || u.engineSilent || u.engineFrozen || u.frozen) return;
    const allies = alliesOf(u, near, u.range, t).filter((v) => !v.hidden && !v.recover);
    if (!allies.some((v) => v.hp < v.maxHp || v.elem?.value > 0)) return;
    begin(u, t);
    u.shot = u.skillShot = t;
    u.cd = u.interval;
    u.healTargets = [];
    u.veil = { pool: u.atk * s.veilScale, until: t + s.veilTicks };
    world.onLaunch?.(u, u, 'skill');
    for (const v of allies) {
      if (v.hp < v.maxHp || v.elem?.value > 0) u.healTargets.push(v.id);
      restore(v, Math.round(u.atk), t, true, u);
      healElement(v, u.atk * u.elementHeal);
      world.onNativeFx?.('operator', { key: 'agoat2_skill_02_hit_01', target: v.id, x: v.x, y: v.y, r: 0.6 }, u.id);
    }
    return;
  }
  if (s.type === 'haruka') {
    if (ready(u, t) && alliesOf(u, near, s.radius, t).some((v) => !v.hidden && !v.recover &&
        (v.hp < v.maxHp || (u.elementHeal && v.elem?.value > 0)))) {
      begin(u, t);
      startRecruit(world, u, u, []);
    }
    return;
  }
  const radius = s.radius ?? c.sim.auraRadius;
  const calcify = s.type === 'calcification';
  if (calcify && (!active(u, t) || (t - u.effectAt) % s.interval)) return;
  if (!calcify && s.type !== 'medicine') return;
  const list = alliesOf(u, near, radius, t);
  if (!calcify) { // Pre-S3 room snapshots.
    if (ready(u, t) && list.some((v) => v.hp < v.maxHp)) begin(u, t);
    if (t !== u.effectAt) return;
  }
  u.shot = t;
  u.healTargets = [];
  for (const v of list) {
    const hp = v.hp;
    restore(v, Math.round(u.atk * s.scale), t, true, u);
    if (v.hp <= hp) continue;
    u.healTargets.push(v.id);
    if (u.healTargets.length === 1) world.onLaunch?.(u, u, 'skill');
    if (v === u || v.lift || !v.charId || v.poseUntil > t || v.noSp) continue;
    if (v.casting?.attackCost) v.shieldSp = Math.min(v.casting.attackCost, (v.shieldSp || 0) + 1);
    else for (const key of ['castReady', 'nextCharge']) if (v[key] > t) v[key] = Math.max(t, v[key] - 10);
  }
  u.flash = { x: u.x, y: u.y, r: radius, at: t };
}
// [ASSUMED] A moving three-tile circle. Resolve before both enemy and operator skill hits.
export function prepareCalcification(u, near, t) {
  if (!live(u) || u.lift || u.stun || u.contactTick === null) return;
  const s = u.casting;
  if (!u.engineSilent && !u.frozen && !u.engineFrozen && ready(u, t) && near.some(v =>
    v.side !== u.side && v.side !== 'NEUTRAL' && !v.waiting && !v.hidden && v.hp > 0 &&
    v.visible && !untargetable(v) && dist2(u, v) <= square(s.radius))) begin(u, t);
  if (!active(u, t)) return;
  for (const v of near) {
    if (v.side === u.side || v.side === 'NEUTRAL' || !live(v) || v.immuneDebuffs || dist2(u, v) > square(s.radius)) continue;
    v.calcifyArts = Math.max(v.calcifyArts || 1, s.arts);
    v.calcifySlow = Math.max(v.calcifySlow || 0, s.slow);
  }
}
export function prepareSkills(world, all, t, c, around) {
  for (const v of all) if (v.sunder) v.sunder--;
  for (const u of all) {
    if (!live(u) || !u.casting) continue;
    const s = u.casting,
      near = around(u);
    if (s.regenRatio && t % 10 === 0) restore(u, Math.round(u.maxHp * s.regenRatio), t, false, u);
    // Snow is already on the ground and has its own lifetime.
    if (u.lift) {
      if (u.zone) zone(u, near, t, c);
      continue;
    }
    if (!u.noSp && s.charges && t >= u.nextCharge) {
      u.charges = Math.min(s.charges, Math.max(0, u.charges) + 1);
      u.nextCharge = u.charges < s.charges ? t + s.cooldown : undefined;
      u.castReady = t;
    }
    if (s.aura && u.contactTick !== null && !u.stun && !u.lift) prepareAura(u, near, t, c, world);
    if (s.type === 'huang' && u.contactTick === null && u.castReady > t - 1) u.castReady++;
    // Yu may first engage by taking a ranged hit. His wall must be up
    // before melee range, without changing his attack reach.
    if (s.type === 'yu' && u.castStart == null && u.contactTick != null && !u.stun && !u.frozen &&
        !u.engineFrozen && !u.engineSilent && ready(u, t)) {
      begin(u, t);
      startRecruit(world, u, u, []);
    }
    if (s.type === 'huang' && u.contactTick !== null && !u.stun && !u.frozen && !u.engineFrozen && ready(u, t)) {
      begin(u, t);
      startRecruit(world, u, u, []);
    }
    if (s.recruit) stepRecruit(world, u, near);
    operatorTick(world, u, near);
    if (s.type === 'logos' && u.castUntil === t) {
      world.attacks = world.attacks.filter((a) => a.stasis !== u.id || a.slowAt !== t - 1);
    }
    if (s.type === 'logos' && active(u, t)) {
      for (const a of world.attacks)
        if (a.payload && a.payload.side !== u.side) {
          const target = a.drop ? a.payload : near.find((v) => v.id === a.target);
          if (!target) continue;
          const p = 1 - a.flight / (a.fullFlight || a.flight);
          const point = {
            x: a.payload.x + (target.x - a.payload.x) * p,
            y: a.payload.y + (target.y - a.payload.y) * p,
          };
          if (dist2(u, point) <= cappedRange(u.range + 1) ** 2) {
            a.stasis = u.id;
            a.slowAt = t;
          }
        }
    }
    if (u.shadows && t % 25 === 0) {
      const enemies = nearest(
        near.filter((v) => live(v) && v.visible && v.side !== u.side && !untargetable(v) && dist2(u, v) <= 36),
        u,
      );
      u.shadowTargets = enemies.slice(0, u.shadows).map((v) => {
        world.onLaunch?.(u, v, 'shadow');
        damage(u, v, c, 0.25, 'ARTS');
        return v.id;
      });
    }
    if (u.zone) zone(u, near, t, c);
  }
}
function zone(u, near, t, c) {
  const z = u.zone;
  if (t >= z.end) {
    u.zone = null;
    return;
  }
  for (const v of near) {
    if (!live(v) || v.air || v.side === u.side || v.immuneDebuffs || dist2(z, v) > square(z.r)) continue;
    v.slow = Math.max(v.slow || 0, 50);
    if (z.layers >= 5 && v.frozenBy !== z.start && !v.immunities?.frozen) {
      v.stun = Math.max(v.stun || 0, controlTicks(v, 12));
      v.frozen = Math.max(v.frozen || 0, controlTicks(v, 12));
      v.frozenBy = z.start;
    }
    if ((t - z.start) % 10 === 0) damage(u, v, c, 0.3, 'ARTS');
  }
}
export function forcedMove(u, t) {
  if (u.tow?.until > t && !(u.standard && u.golem)) {
    const dx = u.tow.x - u.x,
      dy = u.tow.y - u.y,
      d = hypot(dx, dy) || 1;
    const k = Math.min(1, 0.19 / d);
    u.dx = dx * k;
    u.dy = dy * k;
    u.moving = true;
  } else if (u.bound > t) u.moving = false;
}
export function skillHit(u, first, candidates, near, t, c, world) {
  const s = u.casting,
    k = s.type;
  if (s.ammo && !(u.rounds > 0)) return;
  u.skillShot = t;
  // [ASSUMED] Attack replacements follow ASPD. Fixed channels and scripted
  // pulses keep their authored cadence, as do skill durations and SP costs.
  u.cd = s.mobile || s.ammo ? actionInterval(u, s.interval) : s.interval;
  if (s.ammo) {
    u.rooted = true;
    if (!--u.rounds) {
      u.lastShotUntil = t + s.cycle;
      u.castUntil = s.type === 'dawn' ? t : u.lastShotUntil;
      u.poseUntil = u.lastShotUntil + s.tail;
      // Dawn starts its SP recovery at the final attack. Keep the last clip and tail independent.
      u.castReady = s.type === 'dawn' ? t + s.cooldown : u.poseUntil + s.cooldown - (s.recruit ? 0 : s.active);
    }
  }
  if (s.recruit) return recruitShot(world, u, first, candidates, near);
  if (operatorShot(u, first, candidates, near, t, c, world)) return;
  const target = k === 'vortex' ? u.focus : first;
  const dawn = k === 'dawn';
  const radius = dawn ? s.radius : k === 'vortex' ? 2.6 : 2;
  // [ASSUMED] Dawn's range limits the aim point only. A blast can extend past the shooter's search bins.
  // Include centres on the exact boundary after world-coordinate subtraction (e.g. 8.4 - 6).
  const radius2 = square(radius) + (dawn ? 1e-9 : 0);
  const enemies = (dawn ? world?.all ?? near : near).filter((v) => {
    if (v === first || v.side === u.side || untargetable(v) || dist2(v, target) > radius2) return false;
    if (dawn)
      return v.side !== 'NEUTRAL' && v.hp > 0 && !v.waiting && !v.hidden && !v.engineHidden && !v.recover && !v.lotus;
    return live(v) && v.visible && dist2(v, u) <= square(MAX_UNIT_RANGE) && (!v.air || u.targetMask !== 'GROUND');
  });
  let targets = [first, ...nearest(enemies, target)];
  if (!dawn && s.targets != null) targets.length = Math.min(targets.length, s.targets);
  const independent = !k || k === 'logos' || k === 'burn';
  if (independent)
    targets = [
      first,
      ...nearest(
        candidates.filter((v) => v !== first),
        u,
      ),
    ].slice(0, s.targets);
  if (k === 'vortex')
    targets = nearest(
      near.filter((v) => live(v) && v.side !== u.side && !v.air && !untargetable(v) &&
        dist2(v, u) <= square(MAX_UNIT_RANGE) && dist2(v, target) <= square(radius)),
      target,
    ).slice(0, s.targets);
  u.flash = { x: target.x, y: target.y, r: radius, at: t };
  // A ground-locked vortex still fires at its focus if the original victim has moved.
  const type = k === 'refusal' ? 'TRUE' : k === 'vortex' ? 'ARTS' : u.damageType;
  if (!independent) world?.onLaunch?.(u, k === 'vortex' ? { x: target.x, y: target.y } : first, 'skill');
  for (const v of targets) {
    if (independent) world?.onLaunch?.(u, v, 'skill');
    else if (v !== first) world?.onImpact?.(u.id, v, type);
    if (v !== first) u.extraTargets.push(v.id);
    const factor = v === first || dawn || independent || k === 'vortex' || k === 'refusal' ? 1 : 0.5;
    const structure = dawn && (v.kind === 'boss' || v.kind === 'statue') ? s.structureScale ?? 1 : 1;
    if (k !== 'tide' || v.kind) damage(u, v, c, s.scale * factor * structure, type);
    if (k === 'mind' && v === first) damage(u, v, c, 1.8, 'ARTS');
    if (v.kind || v.immuneDebuffs) continue;
    if (k === 'punch' && !v.immunities?.stun) v.stun = Math.max(controlTicks(v, 10), v.stun || 0);
    if (k === 'ignite') v.sunder = 60;
    if (k === 'frost') chill(v, 5);
    if (k === 'snow' && !v.air) chill(v, s.bb['talent@cold']);
    if (k === 'hammer' && !v.immunities?.stun)
      v.stun = Math.max(v.stun || 0, controlTicks(v, 12));
    if (k === 'refusal') v.slow = 25;
    if (k === 'vortex') {
      const point = t + s.interval >= u.castUntil ? u : target;
      v.tow = { x: point.x, y: point.y, until: t + 8 };
      v.slow = 16;
    }
  }
  if (k === 'refusal') {
    for (const v of near)
      if (v.side === u.side && canReceiveHealing(v, t) && dist2(v, first) <= (s.healRadius ?? 2) ** 2) {
        restore(v, Math.round(u.atk * (s.healScale ?? 0.5)), t, true, u);
      }
  }
  if (k === 'tide') throwTide(world, u, first, t);
  if (k === 'snow') {
    const old = u.zone;
    const layers = old && dist2(first, old) <= 4 ? Math.min(6, old.layers + 1) : 1;
    u.zone = { type: k, x: first.x, y: first.y, start: t, end: t + 80, layers, r: Math.min(s.snowRadius ?? 3, 1 + layers * 0.34) };
    zone(u, near, t, c);
  }
}
