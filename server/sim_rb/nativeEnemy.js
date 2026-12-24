// Stronghold's enemy side is relative to the acting unit. Only explicitly
// reviewed kits enter this adapter. Never put closures or unit links in a replay.
import { damageSource, inheritCredit } from './combatStats.js';
import { threat } from '../../shared/rb_branches.js';
import { chill } from './expansionEffects.js';
import { initExpansion } from './expansionCombat.js';
import { cappedRange, LOCAL_SKILL_RADIUS } from '../../shared/rb_rules.js';
import { STEALTH_RESTORE } from '../sim/constants.js';
import { KITS, abOf } from '../sim/content/enemies.js';
import { nthAttackStatus } from '../sim/content/enemies/archetypes.js';
import { controlTicks, damage, groundContact, restore, untargetable } from './traits.js';
import { applyElement, effectiveAtk } from './element.js';
export { applyElement };

const cache = new WeakMap();
const ticks = (s) => Math.round(s * 10);
function view(u, side) {
  return {
    unit: u,
    id: u.id,
    defId: u.modelId,
    def: u.native,
    deploySeq: u.id,
    side: side === u.side ? 'enemy' : 'ally',
    kind: u.kind ? 'device' : 'op',
    mem: { ab: { t: u.native?.talent || {} } },
    base: { maxHp: u.maxHp, moveSpeed: u.baseSpeed, bat: u.bat, rangeRadius: u.auraRange },
    profile: {},
    alive: u.hp > 0,
    deployed: !u.waiting,
    hidden: u.hidden,
    isFlying: u.air,
    hpRatio: u.hp / u.maxHp,
    x: u.x,
    y: u.y,
    tileR: Math.round(u.y),
    tileC: Math.round(u.x),
    buffs: u.stun ? [{ status: 'stun' }] : u.bound ? [{ status: 'bind' }] : [],
    s: {
      moveSpeed: u.speed,
      atk: effectiveAtk(u),
      taunt: threat(u),
      flags: { freeze: !!u.frozen, stealth: u.visible === false, stun: !!u.stun },
    },
    findBuff: () => null,
  };
}

function kit(u) {
  const key = u.native || u.onNth;
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);
  const e = view(u, u.side);
  e.mem = {};
  const ab = abOf({}, e);
  const n = u.onNth;
  const list = n ? [nthAttackStatus(n.n, n.status, n.duration)] : KITS[u.kitId || u.modelId](ab, e);
  const events = new Set(list.flatMap((a) => Object.keys(a)));
  const entry = { ab, list, events };
  cache.set(key, entry);
  return entry;
}

function applyBuff({ unit: u }, b) {
  const m = b.mods || {};
  if (b.flags?.stealth) u.hideDelay = ticks(b.data?.stealthRestore ?? STEALTH_RESTORE);
  if (b.key === 'ab:enhance') {
    // ForeverEnhance is already timed and capped by the native kit.
    if (u.nativeAmmo) {
      if (!(u.rounds > 0)) return;
      u.rounds--;
    }
    u.enhancements = Math.min(b.maxStacks, (u.enhancements || 0) + 1);
    u.speed = u.baseSpeed + u.enhancements * m.moveFlat;
    u.atk = Math.round(u.baseAttack * (1 + u.enhancements * m.atkPct));
  }
  if (b.key === 'ab:combat') {
    u.speed = u.baseSpeed * m.moveMul;
    u.awaken = true;
  }
  if (b.key === 'ab:rush') u.speed = u.baseSpeed * Math.min(3, m.moveMul);
  if (m.taunt) u.taunt = 1;
  if (b.shieldHits) u.hitShield = b.shieldHits;
  if (b.key === 'ab:refraction') u.refraction = m.resFlat;
  if (b.key === 'ab:lowhp') u.atk = Math.round(u.baseAttack * (1 + m.atkPct));
  if (b.key === 'ab:defDecay') {
    u.decay = Math.min((u.decay || 0) + 1, b.maxStacks);
    // Preserve the native stack count after rescaling the base armour.
    u.def = Math.round(u.baseDef * (1 - u.decay / b.maxStacks));
    u.res = Math.round(u.baseRes * (1 - u.decay / b.maxStacks));
  }
  if (b.key === 'ab:axeStack') {
    u.axe = Math.min((u.axe || 0) + 1, b.maxStacks);
    u.atk = Math.round(u.baseAttack * (1 + u.axe * m.atkPct));
    u.axeSpeed = m.aspd * u.axe;
  }
  if (b.duration) {
    u.timed ??= {};
    u.timed[b.key] = { left: ticks(b.duration), m };
  }
  return b;
}
function status({ unit: u }, key, { duration, value }) {
  if (u.immuneDebuffs || u.kind || u.hp <= 0 || u.immunities?.[key]) return;
  if (key === 'cold') return chill(u, duration);
  const n = key === 'stun' ? controlTicks(u, ticks(duration)) : ticks(duration);
  if (key === 'stun') u.stun = Math.max(u.stun || 0, n);
  if (key === 'defDown') {
    u.defDown = n;
    u.defCut = value;
  }
}
function context(w, u, e, near, delayed, target) {
  // kitFirstAoe supplies a fixed radius to both calls. Keep its once-only state and damage rules.
  const firstAoe = u.modelId === 'enemy_1320_wdrrl_2' ? w?.c.sim.wdrrlFirstAoeRadius : null;
  // The delayed shell snapshot retains native, including its calibrated radius.
  const shellRadius = u.native?.shellRadius;
  // Native splash routines exclude their primary target by object identity.
  const asView = (v) => (v === u ? e : v === target?.unit ? target : view(v, u.side));
  const radius = (same, x, y, r) =>
    near
      .filter(
        (v) =>
          v.hp > 0 &&
          !v.waiting &&
          !v.kind &&
          (v.side === u.side) === same && (same || !untargetable(v)) &&
          (v.x - x) ** 2 + (v.y - y) ** 2 <= cappedRange(r) ** 2,
      )
      .map(asView);
  let marker;
  return {
    time: (w?.tick || 0) / 10,
    allies: () => radius(false, u.x, u.y, LOCAL_SKILL_RADIUS),
    alliesInRadius: (x, y, r) => radius(false, x, y, firstAoe ?? shellRadius ?? r),
    enemiesInRadius(x, y, r) {
      // The jar is a death pulse, independent of the passive aura cap.
      // Include the exact boundary even when subtracting translated coordinates.
      if (u.family === '10156' && u.dead) return radius(true, x, y, r + 1e-9);
      const limit = u.air && u.supportOnly ? u.auraRange : w.c.sim.auraRadius;
      return radius(true, x, y, Math.min(r, limit));
    },
    grid: {
      tile: () => ({
        terrain: u.laneEffect || w?.pollution?.some((p) => (p.x - u.x) ** 2 + (p.y - u.y) ** 2 <= p.radius ** 2)
          ? 'infection'
          : 'plain',
      }),
    },
    heal(src, t, amount) {
      const source = src?.unit ?? u;
      const gain = restore(t.unit, Math.round(amount), w.tick, true, source);
      if (gain > 0 && source.dead) w.onLaunch?.(source, t.unit, 'heal');
      return gain;
    },
    addBuff(t, b) {
      if (t.unit.immuneDebuffs) return;
      if (b.key === 'ab:bleed') {
        if (!t.unit.kind)
          t.unit.bleed = inheritCredit({
            left: ticks(b.duration),
            next: w.tick + 10,
            amount: u.native.talent['Bleeding.attack@bleeding_damage'],
          }, u);
        return b;
      }
      return applyBuff(t, b);
    },
    applyStatus: status,
    removeBuff(_, key) {
      if (key === 'ab:rush') u.speed = u.baseSpeed;
      if (key === 'ab:axeStack') {
        u.atk = u.baseAttack;
        u.axe = u.axeSpeed = 0;
      }
      if (key === 'ab:refraction') u.refraction = 0;
    },
    dealElementDamage({ source, target, element, amount, credit }) {
      return applyElement(w, target.unit, element, amount, damageSource(credit, source, u));
    },
    dealDamage(src, t, d) {
      if (!d) return this.dealDamage(src.source, src.target, src);
      const { amount, tags, element } = d;
      let { type } = d;
      if (src && u.pulseOnly && (type !== 'element' || u.family !== '10054')) w?.onLaunch?.(u, t.unit, 'pulse');
      if (type === 'element') return applyElement(w, t.unit, element, amount, damageSource(d.credit, src, u));
      if (!src && u.native?.selfDamageRatio) {
        periodic(w, t.unit, u.maxHp * u.native.selfDamageRatio, 'TRUE');
        return;
      }
      if (u.family === '1413' && tags?.includes('rush')) type = 'arts';
      if (tags?.includes('splash') && w.metrics) w.metrics.splashHits++;
      damage(
        { ...u, atk: amount, weaken: 0 },
        t.unit,
        w.c,
        1,
        type === 'arts' ? 'ARTS' : type === 'true' ? 'TRUE' : type === 'elemental' ? 'ELEMENT' : 'PHYSICAL',
        false,
        u,
        type === 'elemental' ? damageSource(d.credit, src, u) : u,
      );
      t.alive = t.unit.hp > 0;
    },
    fx(kind, p) {
      if (firstAoe && p.kind === 'aoeAttack') p = { ...p, r: firstAoe };
      if (shellRadius && (kind === 'bombardShell' || kind === 'bombard'))
        p = { ...p, r: shellRadius, scaledShell: true };
      if (kind === 'bombardShell') {
        marker = p;
        if (delayed) return;
      }
      w?.onNativeFx?.(kind, p, u.id);
    },
    // kitShell locks a ground point. Store its inputs and rebind the original
    // callback on arrival so neither the shooter nor the target must survive.
    after(seconds, fn) {
      if (delayed) {
        fn();
        return;
      }
      w.attacks.push({
        shell: inheritCredit({
          id: u.id,
          side: u.side,
          modelId: u.modelId,
          native: u.native,
          atk: u.atk,
          hp: 1,
          maxHp: 1,
          traits: [],
          range: u.range,
          x: u.x,
          y: u.y,
        }, u),
        point: { x: marker.x, y: marker.y },
        release: w.tick + ticks(seconds),
      });
    },
    _ev() {
      u.nativeCast = w.tick;
    },
  };
}

export function nativeEvent(w, u, event, target = null, near = w?.all, hit = null, delayed = false) {
  const k = kit(u);
  if (!k || (!k.events.has(event) && event !== 'spawn')) return;
  const e = view(u, u.side);
  if (event === 'tick' && u.family === '10097') {
    // Populate only the kit's ephemeral contact target. There is no block capacity in RB.
    let best = Infinity;
    for (const v of near) {
      if (v.side === u.side || v.kind || v.air || v.waiting || v.hp <= 0 || v.hidden || untargetable(v)) continue;
      const gap = (v.x - u.x) ** 2 + (v.y - u.y) ** 2;
      if (gap < best && gap <= (u.radius + v.radius + 0.45) ** 2) {
        best = gap;
        e.blockedBy = view(v, u.side);
      }
    }
  }
  e.mem.ab = k.ab;
  const t = target && view(target, u.side);
  // The native grenade snapshots its mode before the wind-up.
  if (event === 'before' && u.family === '1500' && t && groundContact(u, target)) e.blockedBy = t;
  if (event === 'tick' && (u.family === '1072' || u.family === '1413')) {
    const blocker = near.find((v) => !untargetable(v) && groundContact(u, v));
    if (blocker) e.blockedBy = view(blocker, u.side);
  }
  const b = context(w, u, e, near, delayed, t);
  const c = {
    attacker: e,
    source: event === 'taken' || event === 'hitIn' ? t : e,
    target: t,
    targets: t ? [t] : [],
    reason: 'killed',
    dmg: hit,
  };
  if (!u.kitState) u.kitState = k.list.map(() => ({}));
  for (let i = 0; i < k.list.length; i++) {
    const a = k.list[i],
      state = u.kitState[i];
    if (!a[event]) continue;
    if (event === 'spawn') a.spawn(b, e, state, k.ab);
    else if (event === 'tick') {
      state.elapsed = (state.elapsed || 0) + 1;
      if (a.iv && state.elapsed < ticks(a.iv)) continue;
      state.elapsed = 0;
      a.tick(b, e, state, a.iv || 0.1);
    } else a[event](c, b, e, state, k.ab);
  }
  if (e.profile.maxTargets) u.maxTargets = e.profile.maxTargets;
  if (e.profile.deferHit) u.deferHit = true;
  if (e.profile.canTarget && !e.profile.canTarget({ isFlying: true })) u.targetMask = 'GROUND';
  if (event === 'before') {
    u.nativeScale = e.profile.atkScale ?? 1;
    return [...new Set(c.targets.map((v) => v.unit))].filter((x) => x !== target);
  }
  if (u.frontGuard && (event === 'spawn' || event === 'tick')) {
    // The native guard starts facing left and keeps that facing on ties.
    // Seed both the model and directional damage reduction from the RB side.
    const guard = u.kitState.find(s => s.facing);
    if (guard) {
      if (event === 'spawn') guard.facing = u.side === 'BLUE' ? 1 : -1;
      u.facing = guard.facing;
    }
  }
}
export function initNative(w, u) {
  if (u.adapted) initExpansion(w, u);
  if (u.nativeAmmo) {
    u.ammoMax = u.nativeAmmo.max;
    u.rounds = Math.min(u.nativeAmmo.initial, u.ammoMax);
  }
  if (!u.native && !u.onNth) return;
  u.baseSpeed = u.speed;
  u.baseAttack = u.atk;
  u.baseDef = u.def;
  u.baseRes = u.res;
  if (u.family !== '1249') nativeEvent(w, u, 'spawn');
}

function periodic(w, v, atk, type, source) {
  damage({ atk, traits: [], range: 0 }, v, w.c, 1, type, false, null, source);
}
export function advanceNative(w, u, near) {
  if (!u.lift && u.wakeTicks && (u.awaken || (u.dormant && u.hp < u.maxHp))) {
    if (u.dormant) u.speed *= u.wakeSpeed;
    u.dormant = u.awaken = false;
    u.moveClip = 'Skill_Move';
    u.idleClip = 'Skill_Idle';
    u.leaderPose = { clip: 'Skill_Begin', start: w.tick, until: w.tick + u.wakeTicks, loop: false };
    u.wakeTicks = 0;
  }
  if (u.bleed) {
    if (w.tick >= u.bleed.next) {
      periodic(w, u, u.bleed.amount, 'ARTS', u.bleed);
      u.bleed.next += 10;
    }
    if (--u.bleed.left <= 0) u.bleed = null;
  }
  if (u.hp <= 0) return;
  if (u.timed) for (const [key, b] of Object.entries(u.timed)) if (--b.left <= 0) delete u.timed[key];
  if (u.frozen) u.frozen--;
  if (u.cold) u.cold--;
  if (u.defDown) u.defDown--;
  // Incoming bleeds and existing debuffs keep their own clocks while airborne.
  if (u.lift) return;
  if (['1072', '1413'].includes(u.family) && !u.moving && !u.stun && !u.bound) return;
  if (u.native && !(u.native.selfDamageRatio && u.contactTick === null)) nativeEvent(w, u, 'tick', null, near);
}
export function actionInterval(u, interval = u.interval) {
  const speed =
    100 + (u.tactical === 'originium' ? 15 : 0) +
    (u.fieldHaste || 0) - (u.fieldSlow || 0) + (u.operatorTick < u.slowAttackUntil ? u.raidAttackSpeed : 0) +
    (u.engineHaste || 0) +
    (u.chefHaste || 0) +
    (u.haste || 0) +
    (u.timed?.['ab:frost']?.m.aspd || 0) +
    (u.axeSpeed || 0) +
    (u.timed?.['ab:forceField']?.m.aspd || 0) -
    (u.cold || u.commandColdUntil > u.operatorTick ? 30 : 0);
  const factor = 1 + (u.engineBat || 0) + (u.timed?.['ab:shadowSync']?.m.batPct || 0);
  const rate = u.qedUntil > u.operatorTick ? 1 - u.qedSlow : 1;
  return Math.max(1, Math.round((interval * factor * 100) / (Math.max(10, speed) * rate)));
}
