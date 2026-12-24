import { startContact } from './firstContact.js';
import { inheritCredit } from './combatStats.js';
import { releaseExpansion, landExpansion } from './expansionCombat.js';
import { attackRangeLimit, calibrationBonus } from '../../shared/rb_rules.js';
import { bindShot, kitStrike, shotLanded, strikeComplete, beforeLanding } from './stronghold.js';
import { nativeEvent, applyElement } from './nativeEnemy.js';
import { effectiveAtk } from './element.js';
import { PROJECTILE_SPEEDS } from '../sim/constants.js';
import { hypot } from '../sim/detmath.js';
import { chill } from './expansionEffects.js';
import { damage, dist2, has, untargetable } from './traits.js';

// This is the settlement speed / contact test, independent of the client's fxKind.
function projectile(u) {
  if (u.family === '1500' && u.kitState?.some((a) => a.splash === false)) return 'none';
  if (u.range < 2) return 'none';
  if (u.tileSplash || u.deferHit || u.family === '1500' || u.casting?.type === 'dawn' || has(u, 'splash')) return 'bomb';
  if (u.air) return 'drone';
  return u.damageType === 'ARTS' ? 'bolt' : 'arrow';
}
// [ASSUMED] Drop a single shell beneath the aircraft. An empty flyover
// cannot spend its cooldown. Victims are selected again at ground impact.
const underBomb = (v, side, p, r) => v.side !== side && v.side !== 'NEUTRAL' && !v.air &&
  v.hp > 0 && !v.waiting && v.visible && !v.hidden && !untargetable(v) && dist2(p, v) <= r * r;
export function flyOver(w, u, near) {
  if (u.engineSilent || u.engineDisarmed || w.tick < u.bombAt) return;
  const { radius, scale, interval } = u.flyPulse;
  if (!near.some((v) => underBomb(v, u.side, u, radius))) return;
  u.bombAt = w.tick + interval;
  attack(w, u, { x: u.x, y: u.y }, scale, false, { pulse: true });
}
// Only the wind-up follows the attacker. In-flight attacks survive the attacker's death.
export function attack(world, u, v, scale, area, extra = null) {
  if (u.family === '1571' && u.side === v.side) return;
  if (u.contactTick === null) startContact(u, world.tick);
  const kind = extra?.missile ? 'bomb' : extra?.pulse ? 'none' : projectile(u);
  const delay = Math.max(
    0,
    Math.min(u.heavySwing ? Infinity : 4, u.cd - 1,
      u.shot === u.nativeCast && u.nthTiming ? u.nthTiming.ticks : (u.windupTicks ?? 1)),
  );
  const action = {
    epoch: u.epoch,
    ...(world.c?.lanes?.standard && { attackTick: world.tick }),
    source: u.id,
    target: v.id,
    kind,
    scale,
    area,
    release: world.tick + delay + (extra?.delay ?? 0),
    missile: extra?.missile,
    pulse: extra?.pulse,
    ...(extra?.secondary && { secondary: true }),
  };
  for (let i = 0; i < (u.volley || 1); i++) {
    // The local skeleton only marks the first shot. Space the two follow-ups inside its recovery.
    const shot = { ...action, release: action.release + 2 * i, followup: i > 0 };
    if (shot.release === world.tick) launch(world, shot, u, v);
    else world.attacks.push(shot);
  }
}
function launch(w, a, u, v) {
  if (u.engine && !a.resolved) {
    const targets = kitStrike(u, v);
    u.extraTargets = targets.slice(1).map((t) => t.id);
    for (const target of targets) launch(w, { ...a, resolved: true, target: target.id }, u, target);
    strikeComplete(u, targets);
    return;
  }
  if (u.deferHit) {
    nativeEvent(w, u, 'attack', v);
    return;
  }
  if (u.rangedScale && dist2(u, v) > (v.radius + 0.8) ** 2) a.scale *= u.rangedScale;
  a.payload = {
    x: u.x,
    y: u.y,
    seed: u.seed,
    engineOut: u.engineOut,
    side: u.side,
    leader: u.leader,
    frostAttack: u.casting?.type === 'frost',
    duel: u.duel,
    command: u.command,
    ...(u.commandRallyUntil > w.tick && { rallyShot: true }),
    tileSplash: u.tileSplash,
    atk: effectiveAtk(u),
    burnRatio: u.burnRatio, burnAtk: u.burnAtk,
    tier: u.tier,
    traits:
      u.procEvery && u.strikes % u.procEvery !== 0
        ? u.traits.filter((t) => !['stunOnHit', 'slowOnHit'].includes(t))
        : u.traits,
    frostBonus: u.frostBonus,
    damageType: u.damageType,
    range: u.range,
    ignoreDefPct: u.ignoreDefPct,
    ignoreResPct: u.ignoreResPct,
    inspire: (u.inspire || 0) + (u.harvest || 0),
    siegeTag: u.siegeTag,
    ...(u.onRoad && u.kind && { structureKind: u.kind }),
    ...(u.onRoad && { lane: u.lane, onRoad: true }),
    ...(u.siegeFactor && { siegeFactor: u.siegeFactor }),
    ...(u.golem && { golem: true, siegeStats: u.siegeStats }),
  };
  inheritCredit(a.payload, u);
  // Keep the last ground coordinate even if the aim target dies in flight.
  // Air targets retain RB's single direct hit. S3 uses skillHit independently.
  if (u.casting?.type === 'dawn' && !v.air) a.bombard = { x: v.x, y: v.y };
  if (u.adapted || u.parentId) releaseExpansion(w, a, u, v);
  if (u.startingRound && u.rounds > 0) {
    u.rounds--;
    a.scale *= u.startingRound.scale;
    a.burn = u.startingRound.burn;
  }
  if (u.engine) bindShot(a, u, v);
  if (a.cancel) return;
  if (u.flyPulse && a.pulse) {
    a.drop = u.flyPulse.radius;
    a.kind = 'droneBomb';
    a.flight = a.fullFlight = 3;
    if (!a.secondary) w.onLaunch?.(u, v, a.kind, a);
    w.attacks.push(a);
    return;
  }
  if (u.native || u.onNth) {
    // Preserve the state at release even if the attacker dies before impact.
    a.caster = {
      id: u.id,
      native: u.native,
      laneEffect: u.laneEffect,
      onNth: u.onNth,
      nthStatus: !!u.onNth || u.family === '1045' || u.family === '1160',
      modelId: u.modelId,
      kitId: u.kitId,
      x: u.x,
      y: u.y,
      side: u.side,
      atk: effectiveAtk(u),
      range: u.range,
      hp: u.hp,
      maxHp: u.maxHp,
      traits: [],
      kitState: u.kitState.map((s) => ({ ...s })),
    };
    inheritCredit(a.caster, u);
    if (a.caster.nthStatus) {
      // Advance the attack counter at release. Apply the saved attack's status at impact.
      nativeEvent(w, u, 'attack');
    } else nativeEvent(w, u, 'attack', v);
  }
  if (a.kind === 'none') {
    if (!a.secondary) w.onLaunch?.(u, v, a.kind, a);
    settleImpact(w, a, v, u);
    return;
  }
  a.flight = Math.max(
    1,
    Math.round((10 * hypot(u.x - v.x, u.y - v.y)) / (u.seed ? 10 : PROJECTILE_SPEEDS[a.kind])),
  );
  a.fullFlight = a.flight;
  if (!a.secondary) w.onLaunch?.(u, v, a.kind, a);
  w.attacks.push(a);
}
// In standard matches, decide all coincident releases before applying their
// impacts. An already released hit survives its source's death in this batch.
// Preserve the action sequence within a volley and the individual on-hit hooks.
function settleImpact(w, a, v, live) {
  if (w.impactQueue) w.impactQueue.push({ a, v, live });
  else impact(w, a, v, live);
}

export function flushImmediate(w) {
  if (!w.impactQueue?.length) return;
  do {
    const hits = w.impactQueue;
    w.impactQueue = [];
    hits.sort((x, y) => x.a.source - y.a.source || x.a.target - y.a.target);
    for (const { a, v, live } of hits) if (v.hp > 0) impact(w, a, v, live);
  } while (w.impactQueue.length);
}

function impact(w, a, v, live) {
  const u = a.payload;
  beforeLanding(a, v);

  const hit = { isAttack: true, amount: u.atk * a.scale, type: u.damageType === 'ARTS' ? 'arts' : 'phys' };
  if (a.caster) nativeEvent(w, a.caster, 'hitOut', v, w.all, hit);
  const lost = damage(
    u,
    v,
    w.c,
    u.atk ? hit.amount / u.atk : 0,
    hit.type === 'arts' ? 'ARTS' : u.damageType,
    false,
    live ?? u,
    live ?? u,
    a.attackTick,
  );
  const landed = lost !== 0;
  if (landed && u.family) landExpansion(w, a, v, live, lost);
  if (landed) w.onImpact?.(a.source, v, hit.type === 'arts' ? 'ARTS' : u.damageType);
  if (landed && a.burn) applyElement(w, v, 'burn', u.atk * a.burn, u);
  if (u.burnAtk && lost > 0) applyElement(w, v, 'burn', u.atk * u.burnAtk, u);
  if (u.burnRatio && hit.type === 'arts' && lost > 0) applyElement(w, v, 'burn', lost * u.burnRatio, u);
  if (a.missile) {
    for (const other of w.all) {
      if (
        other === v ||
        other.waiting ||
        other.kind ||
        other.side === u.side ||
        other.hp <= 0 ||
        dist2(v, other) > a.missile ** 2
      )
        continue;
      if (damage(u, other, w.c, a.scale, u.damageType, false, live ?? u)) w.onImpact?.(a.source, other, u.damageType);
    }
    w.onNativeFx?.('explode', { x: v.x, y: v.y, r: a.missile }, a.source);
  }
  if (a.pulse && live?.extraTargets?.length && live.targetId === v.id)
    w.onNativeFx?.('explode', { x: live.x, y: live.y, r: live.range });
  if (landed && v.hp > 0 && live && !live.kind && live.hp > 0 && live.side !== v.side && !v.engineStun && !v.stun) {
    if (v.watchAura) {
      v.alertUntil = w.tick + 50;
      v.alertTarget = live.id;
    }
  }
  if (landed && a.resolved) shotLanded(a, v);
  // [ASSUMED] Both FrostNova forms use the winter variant's five-second cold.
  if (landed && (u.leader === '1510' || u.frostAttack)) chill(v, 5);
  if (landed && a.caster) {
    nativeEvent(w, ['1072', '1413', '1320'].includes(live?.family) ? live : a.caster, 'dealt', v);
    if (a.caster.nthStatus) nativeEvent(w, a.caster, 'attack', v);
  }
  if (u.tileSplash) {
    for (const other of w.all) {
      if (
        other === v ||
        other.kind ||
        other.waiting ||
        other.side === u.side ||
        other.hp <= 0 ||
        untargetable(other) || !other.visible
      )
        continue;
      const x = Math.abs(Math.round(other.x) - Math.round(v.x)),
        y = Math.abs(Math.round(other.y) - Math.round(v.y));
      if ((u.tileSplash.shape === 'box' ? Math.max(x, y) : x + y) > 1) continue;
      if (w.metrics) w.metrics.splashHits++;
      if (damage(u, other, w.c, u.tileSplash.scale, u.damageType, false, live ?? u)) w.onImpact?.(a.source, other, u.damageType);
    }
    w.onNativeFx?.('explode', { x: v.x, y: v.y, r: 1.4 }, a.source);
  }
  if (u.seed) w.onNativeFx?.('explode', { x: v.x, y: v.y, r: 0.5 }, a.source);
  if (!a.area) return;
  for (const other of w.all) {
    if (other === v || other.waiting || other.side === u.side || other.hp <= 0 || dist2(v, other) >= 3.24)
      continue;
    if (w.metrics) w.metrics.splashHits++;
    if (damage(u, other, w.c, u.family === '1143' ? a.scale : 0.45, u.damageType, false, live ?? u)) w.onImpact?.(a.source, other, u.damageType);
  }
}
// Wis'adel's Bombarder trait (op-wisdel.js). Each wave independently samples
// occupants. The aftershock stays at the impact site, even after source death.
function bombard(w, a, live) {
  const p = a.bombard, r = 0.9;
  w.onNativeFx?.('explode', { x: p.x, y: p.y, r }, a.source);
  for (const v of w.all) {
    if (v.air || v.hp <= 0 || v.waiting || v.hidden || v.recover || v.lotus || untargetable(v) ||
        v.side === a.payload.side || v.side === 'NEUTRAL' || dist2(p, v) > r * r + 1e-9) continue;
    if (w.metrics && v.id !== a.target) w.metrics.splashHits++;
    settleImpact(w, { ...a, area: false, target: v.id }, v, live);
  }
  if (!a.aftershock) w.attacks.push({
    source: a.source, payload: a.payload, bombard: p, aftershock: true,
    release: w.tick + 3, scale: a.scale * 0.5,
  });
}
export function resolveAttacks(w) {
  if (!w.attacks.length) return flushImmediate(w);
  const prior = w.attacks,
    views = new Map(w.all.map((u) => [u.id, u]));
  w.attacks = [];
  for (const a of prior) {
    if (a.aftershock) {
      if (w.tick < a.release) w.attacks.push(a);
      else bombard(w, a, views.get(a.source));
      continue;
    }
    if (a.shell) {
      if (w.tick < a.release) w.attacks.push(a);
      else nativeEvent(w, a.shell, 'attack', a.point, w.all, null, true);
      continue;
    }
    const v = views.get(a.target);
    if (a.bombard && v?.hp > 0) {
      a.bombard.x = v.x;
      a.bombard.y = v.y;
    }
    const attacker = a.payload ?? views.get(a.source);
    if (attacker?.family === '1571' && attacker.side === v?.side) continue;
    if (!a.payload) {
      const u = views.get(a.source);
      if (u?.lift && u.hp > 0 && u.epoch === a.epoch) {
        a.release++;
        w.attacks.push(a);
        continue;
      }
      if (
        !u ||
        u.hp <= 0 ||
        u.stun ||
        u.frozen || u.engineFrozen || u.engineStun ||
        u.engineDisarmed ||
        u.engineSilent ||
        u.epoch !== a.epoch
      ) {
        if (u?.heavySwing && u.epoch === a.epoch) u.cd = Math.min(1, u.cd);
        continue;
      }
      // A target can move past the cap during wind-up. Keep in-flight shots intact.
      if (!v || v.hp <= 0 || (!v.visible && u.family !== '2139') || untargetable(v) || (v.air && u.targetMask === 'GROUND') ||
          (w.c?.lanes?.standard && (u.kind === 'statue' || v.kind === 'statue') && dist2(u, v) > 6 ** 2) ||
          ((!u.kind || u.kind === 'outpost') && dist2(u, v) > (attackRangeLimit(u) + calibrationBonus(u, v)) ** 2)) {
        // No projectile was fired. A failed wind-up must not consume a full attack interval.
        if (!a.followup && !u.extraTargets?.length && (u.retryMelee || u.targetId === a.target))
          u.cd = Math.min(1, u.cd);
        continue;
      }
      if (w.tick < a.release) w.attacks.push(a);
      else if (a.kind !== 'none' || (a.pulse && u.laneEffect && dist2(u, v) <= 2.6 ** 2) || dist2(u, v) < (u.range + calibrationBonus(u, v) + v.radius + 0.35) ** 2) launch(w, a, u, v);
      else if (u.retryMelee && !a.followup && !u.extraTargets?.length) u.cd = 0;
    } else if (!a.drop && !a.bombard && (!v || v.hp <= 0)) continue;
    else if (a.slowAt === w.tick && (a.slowTicks = (a.slowTicks || 0) + 1) % 20) w.attacks.push(a);
    else if (--a.flight > 0) w.attacks.push(a);
    else if (a.bombard) bombard(w, a, views.get(a.source));
    else if (a.drop) {
      const { x, y, side } = a.payload;
      w.onNativeFx?.('explode', { x, y, r: a.drop });
      for (const other of views.values()) {
        if (underBomb(other, side, a.payload, a.drop))
          settleImpact(w, { ...a, target: other.id }, other, views.get(a.source) ?? null);
      }
    } else settleImpact(w, a, v, views.get(a.source) ?? null);
  }
  flushImmediate(w);
}
