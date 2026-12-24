import { startContact } from './firstContact.js';
// DESIGN §5.5. The acting team's Stronghold perspective can change, the
// recipient's entity class cannot. Leaders and troops use the same RB gauge.
import { ELEMENT, ELEMENT_ORDER, PALSY_MAX } from '../sim/constants.js';
import { RB_ELEMENT_GAUGE_MAX } from '../../shared/rb_rules.js';
import { damageSource, inheritCredit, recordElement } from './combatStats.js';
import { interruptKit, kitStunImmune } from './stronghold.js';
import { stopChannel } from './expansionEffects.js';
import { controlTicks, damage, dist2, local } from './traits.js';

const burstCredits = new WeakMap();
const gaugeCredits = new WeakMap();
// [ASSUMED] In a continuous RB lane, rampage disrupts one attack. It shares
// the normal elemental gauge, cleansing, resistances and burst lockout.
const order = [...ELEMENT_ORDER, 'rampage'];
const rampage = { duration: 10, palsy: 1 };
const enemyClass = (u) => !!u.modelId?.startsWith('enemy_');
export const effectiveAtk = (u) =>
  u.atk * (u.operatorTick < u.suppressedUntil ? 0.5 : 1) *
  (u.supplyTick != null && u.operatorTick === u.supplyTick ? 1.1 : 1) * (1 - (u.weaken || 0)) * (u.tomb ? 0.5 : 1) * (u.operatorTick < u.stolenUntil ? 0.9 : 1);

function display(v) {
  let type, value = 0;
  for (const key of order) {
    if (!(v.gauges[key] > value)) continue;
    type = key;
    value = v.gauges[key];
  }
  v.elem = value ? { type, value, until: 0, duration: 0 } : null;
}

export function healElement(v, amount) {
  if (!v.elem?.value || !(amount > 0)) return;
  const credits = gaugeCredits.get(v);
  for (const key of Object.keys(v.gauges)) {
    v.gauges[key] = Math.max(0, v.gauges[key] - amount);
    if (!v.gauges[key] && credits) delete credits[key];
  }
  display(v);
}

function burstHit(w, v, atk, type, credit) {
  // The filler owns statistics, never penetration, damage multipliers or retaliation.
  damage({ atk, traits: [], range: 0 }, v, w.c, 1, type, true, null, credit);
}

function interruptNeural(w, v, spec) {
  if (v.immunities?.stun || (v.engine && kitStunImmune(v))) return;
  interruptAction(w, v, spec);
}

export function interruptAction(w, v, spec = null) {
  const t = w.tick, s = v.casting;
  // [ASSUMED] Enemy neural damage already gives three stacks of Palsy.
  // Interrupt an ongoing action for one step without adding the operator's
  // ten-second stun to the enemy template or delaying an idle Palsy trigger.
  const casting = s && t < v.castUntil && !(v.lockUntil > t) &&
    (t < v.effectAt || ['bind', 'punch', 'vortex', 'yato2'].includes(s.type));
  const acting = (v.shot != null && v.cd > 0) || v.channel || v.leaderPose || v.enginePose ||
    v.dangerAt || v.bossHits?.length || v.spinning || v.engineRoot || casting ||
    w.attacks.some((a) => a.source === v.id && !a.payload && !a.shell);
  if (spec) {
    if (!spec.stun && !acting) return;
    v.stun = Math.max(v.stun || 0, controlTicks(v, spec.stun ? spec.stun * 10 : 1));
  }
  // resolveAttacks may already be iterating its detached queue. Epoch also
  // invalidates those windups if a cleanse happens later in this same tick.
  v.epoch = (v.epoch || 0) + 1;
  w.attacks = w.attacks.filter((a) => a.source !== v.id || a.payload || a.shell);
  v.cd = 0;
  v.moving = false;
  v.shot = v.targetId = v.nativeCast = v.skillShot = null;
  v.extraTargets = [];
  if (v.channel) stopChannel(v, t);
  v.enginePose = v.leaderPose = null;
  if (v.engine) interruptKit(v);
  if (v.leader) {
    v.bossHits = [];
    v.sweepStart = 0;
  }
  if (v.combo || v.breath || v.raid) v.combo = v.breath = v.raid = null;
  if (v.dangerAt) v.dangerAt = 0;
  if (casting) {
    if (v.focus && (s.type === 'bind' || s.type === 'vortex')) {
      const victim = w.all.find((u) => u.id === v.focus.id);
      if (victim?.bound === v.castUntil) victim.bound = 0;
    }
    v.focus = null;
    v.effectAt = v.castUntil = v.poseUntil = t;
    if (s.ammo) v.rounds = 0;
  }
}

export function applyElement(w, v, key, amount, source) {
  const type = key === 'nervous' ? 'neural' : key === 'necrosis' ? 'apoptosis' : key;
  const enemy = enemyClass(v);
  const spec = type === 'rampage' ? rampage : ELEMENT[type]?.[enemy ? 'enemy' : 'ally'];
  if (v.contactTick === null && spec && amount > 0 && Number.isFinite(amount) && !v.engineHidden &&
      source?.side && source.side !== 'NEUTRAL' && source.side !== v.side) startContact(v, w.tick);
  if (v.elementImmune || !spec || !(amount > 0) || !Number.isFinite(amount) || v.hp <= 0 || v.dead || v.kind || v.waiting ||
      v.immuneDebuffs || v.invulnerable || v.engineImmune || v.engineHits || v.engineHidden ||
      v.elem?.until > w.tick) return 0;
  amount *= (1 - (v.elementReduction || 0)) * Math.max(0.05, 1 - (v.epResistance || 0) / 100);
  if (!(amount > 0)) return 0;
  // [ASSUMED] Each medic carries one shared pool. Consume in stable world order after mitigation.
  for (const u of w.all) {
    const veil = u.veil;
    if (!veil || veil.until <= w.tick || veil.pool <= 0 || u.side !== v.side || u.hp <= 0 || u.waiting ||
        dist2(u, v) > u.range ** 2) continue;
    const absorbed = Math.min(veil.pool, amount);
    veil.pool -= absorbed;
    amount -= absorbed;
    if (amount <= 1e-9) return 0;
  }
  v.gauges ??= {};
  const capacity = w.c.sim.elementGaugeMax ?? RB_ELEMENT_GAUGE_MAX;
  const before = v.gauges[type] || 0;
  const value = before + amount;
  source = damageSource(null, source);
  // [ASSUMED] An anonymous final pulse inherits the most recent contributor
  // to this nonempty gauge only. Never carry credit across a cleanse/burst.
  const previous = before > 0 ? gaugeCredits.get(v)?.[type] : undefined;
  const credit = source ?? previous;
  if (value < capacity - 1e-9) {
    if (source) {
      const byType = gaugeCredits.get(v) ?? {};
      byType[type] = inheritCredit({}, source);
      gaugeCredits.set(v, byType);
    }
    recordElement(v, source, type, amount, false);
    v.gauges[type] = value;
    display(v);
    return amount;
  }
  gaugeCredits.delete(v);
  recordElement(v, credit, type, capacity - before, true);
  const duration = spec.duration * 10;
  v.gauges = {};
  v.elem = { type, value: 0, duration, until: w.tick + duration };
  if (spec.defDown) v.eroded = (v.eroded || 0) + spec.defDown;
  if (spec.resDown) v.burnRes = spec.resDown;
  if (type === 'neural') interruptNeural(w, v, spec);
  if (spec.palsy && !v.immunities?.palsy) v.palsy = Math.min(PALSY_MAX, (v.palsy || 0) + spec.palsy);
  if (type === 'apoptosis') {
    v.apoptosisNext = w.tick + 10;
    if (enemy) v.weaken = spec.weaken;
    else v.noSp = true;
    burstCredits.set(v, inheritCredit({}, credit));
  }
  if (type === 'burn') {
    for (const u of w.all) {
      if (u.casting?.type === 'blaze2' && u.side !== v.side && u.hp > 0 && u.rounds > 0 && u.castUntil > w.tick)
        u.rounds = Math.min(u.ammoMax, u.rounds + u.casting.bb.ammo_recover);
      if (!u.footprint || u.side === v.side || u.hp <= 0 || u.waiting || !local(u, v)) continue;
      (u.trails ??= []).push({ id: v.id, until: w.tick + 50, x: v.x, y: v.y });
    }
  }
  // [ASSUMED] Equal raw budgets, retaining each recipient's damage channel and status.
  const amountOnBurst = { neural: 1000, burn: 1200, erosion: 1200 }[type];
  if (spec.elemDamage) burstHit(w, v, amountOnBurst, 'ELEMENT', credit);
  if (spec.damage) burstHit(w, v, amountOnBurst, spec.type === 'phys' ? 'PHYSICAL' : spec.type.toUpperCase(), credit);
  w.onNativeFx?.('burst', { x: v.x, y: v.y, r: 0.7, element: type, id: v.id }, source?.id);
  return capacity - before;
}

// RB stores charge times as absolute ticks. Stop the clock each step. Once
// per second also drain one SP, including the last point of a full charge.
function drainSp(u, t, drain) {
  const s = u.casting;
  if (!s || s.permanent || (u.castUntil > t && !s.reactive)) return;
  if (s.attackCost) {
    if (drain) u.shieldSp = Math.max(0, (u.shieldSp || 0) - drain);
    return;
  }
  const cost = s.cooldown - (s.charges || s.ammo || s.recruit || s.type === 'oni' ? 0 : Math.max(0, (u.castUntil || 0) - (u.castStart || 0)));
  if (!(cost > 0)) return;
  const at = s.charges ? u.nextCharge : u.castReady;
  let left = Math.max(0, (at ?? 0) - t + 1) + drain * 10;
  if (s.charges) {
    u.charges ??= s.charges;
    if (left > cost && u.charges) {
      u.charges--;
      left -= cost;
    } else if (left && u.charges === s.charges) u.charges--;
    if (left) u.nextCharge = t + Math.min(cost, left);
  }
  if (left) u.castReady = u.charges ? t : t + Math.min(cost, left);
}

export function advanceElement(w, v) {
  const { type, until, duration } = v.elem;
  const t = w.tick;
  if (type === 'apoptosis') {
    const tick = t >= v.apoptosisNext;
    if (v.noSp) drainSp(v, t, tick ? ELEMENT.apoptosis.ally.spLossPerSec : 0);
    if (tick) {
      const { ally, enemy } = ELEMENT.apoptosis;
      // Fifteen ticks of 100 damage on either template.
      if (v.noSp) burstHit(w, v, ally.dps, 'ARTS', burstCredits.get(v));
      else {
        v.weaken = enemy.weaken * Math.max(0, until - t) / duration;
        burstHit(w, v, ally.dps, 'ELEMENT', burstCredits.get(v));
      }
      v.apoptosisNext += 10;
    }
  }
  if (t < until) return;
  if (type === 'burn') v.burnRes = 0;
  if (type === 'apoptosis') {
    v.noSp = false;
    v.weaken = v.apoptosisNext = 0;
    burstCredits.delete(v);
  }
  v.elem = null;
}
﻿
export function elementLinks(all) {
  const links = [];
  for (const u of all)
    if (burstCredits.has(u) || gaugeCredits.has(u)) links.push([u, burstCredits.get(u), gaugeCredits.get(u)]);
  return links;
}
export function restoreElements(links) {
  for (const [u, burst, gauges] of links) {
    if (burst) burstCredits.set(u, burst);
    if (gauges) gaugeCredits.set(u, gauges);
  }
}
