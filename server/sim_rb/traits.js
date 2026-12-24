import { crossFirewall } from './firewall.js';
import { startContact } from './firstContact.js';
import { inField, reportRearHit } from './standardField.js';
import { preferredRow } from '../../shared/rb_standardFormation.js';
import { chill } from './expansionEffects.js';
import { witness } from './sixth.js';
import { inheritCredit, recordHeal, recordLoss } from './combatStats.js';
import { hitCore } from './structures.js';
import { distanceReduction, legacyHealingBonus } from '../../shared/rb_branches.js';
import { FOCUS_VULNERABILITY, focusVulnerable } from '../../shared/rb_commanders.js';
import { basicHealRange, LOCAL_SKILL_RADIUS, shieldDamage } from '../../shared/rb_rules.js';
import { mitigation, takeBarrier, hurtExpansion } from './expansionCombat.js';
import { changePhase, leaveExpansion } from './expansionPhases.js';
import { modifyIncoming, absorb, hurtKit, intercept, deathKit } from './stronghold.js';
import { guardHit, oniRescue } from './operatorSkills.js';
import { endMelt } from './recruits.js';
import { incoming, revive } from './leaders.js';
import { nativeEvent, applyElement } from './nativeEnemy.js';
import { FRONT, linked } from '../../shared/rb_threeLane.js';
import { effectiveAtk, healElement } from './element.js';
// Rebuilt from positions every tick. Unit snapshots never contain cyclic links.
const protectors = new WeakMap();
export function updateProtection(all) {
  const cups = all.filter((u) => u.chalice && !u.waiting && u.hp > 0);
  for (const u of all) {
    protectors.delete(u);
    if (!cups.length || u.air || u.kind || u.waiting || u.hp <= 0) continue;
    const group = cups.filter((v) => v.side === u.side && dist2(u, v) <= v.chalice.radius ** 2);
    if (group.length) protectors.set(u, group);
  }
}
export const has = (u, t) => u.traits.includes(t);
// Status duration for legacy 2v2 callers. BattleStatus scales its own durations.
export const controlTicks = (u, n) =>
  u.controlResist ? Math.max(1, Math.round(n * (1 - u.controlResist))) : n;
export const square = (x) => x * x;
export const dist2 = (a, b) => (a.onRoad || b.onRoad) && !linked(a, b) ? Infinity : square(a.x - b.x) + square(a.y - b.y);
export const local = (a, b) => dist2(a, b) <= LOCAL_SKILL_RADIUS ** 2;

// [ASSUMED] RB has no block slots. Use the existing ground contact margin
// and the opponent's melee classification, never the movement stall counter.
export function groundContact(u, v, meleeOnly = true) {
  return !u.air && !v.air && !v.nonBlocking && !u.nonBlocking && !v.kind && !v.hidden && !v.engineHidden && !v.waiting &&
    !v.dead && v.hp > 0 && v.side !== u.side &&
    (!meleeOnly || (!v.supportOnly && !v.healOnly && (v.melee ?? v.range < 2))) &&
    dist2(u, v) <= square(u.radius + v.radius + 0.32);
}

// Zaaro stays visible after revival while his second immunity is active.
export function untargetable(v) {
  return (v.casting?.type === 'nearl2' && v.operatorTick < v.effectAt) ||
    (v.casting?.type === 'yato2' && v.operatorTick < v.castUntil) ||
    v.family === '1367' || v.engineHidden || (v.family === '1535' && (v.engineImmune || v.invulnerable || v.form === 'reborn')) ||
    ((v.family === '2126' || v.leader === '2089') && v.invulnerable);
}

export function updateVisibility(u, near, c, tick) {
  u.visible = !u.engineHidden;
  if (u.spotted || !u.visible || !(u.engineStealth || u.hideDelay != null || has(u, 'stealth'))) return;
  const revealed = near.some(
    (v) =>
      v.side !== u.side && v.hp > 0 && !v.waiting && !v.hidden && !v.engineHidden &&
      ((v.trueSight && dist2(u, v) <= square(v.trueSightRadiusTiles || 8)) ||
        (!v.kind && !!v.air === !!u.air && !v.fresh && !u.fresh &&
          dist2(u, v) <= square(u.radius + v.radius + c.sim.contactRevealMargin))),
  );
  if (revealed) {
    const delay = u.hideDelay ?? (u.engineStealth ? (u.engineRestore ?? 3) * 10 : 0);
    u.revealUntil = Math.max(u.revealUntil || 0, tick + delay);
  }
  u.visible = revealed || tick < (u.revealUntil ?? 0);
}

// Snapshot before any native or queued attacks. Overlapping 御4 never multiply.
export function applyPhysicalAura(u, near) {
  for (const v of near) {
    if (v === u || v.kind || v.side !== u.side || v.waiting || v.hp <= 0) continue;
    if (dist2(u, v) <= square(u.auraRange)) v.physicalDR = Math.max(v.physicalDR || 0, u.physicalAura);
  }
}

// Snapshot alongside 御4. Native area damage can resolve before support().
export function applyChefAura(u, near) {
  const { radius, haste, res } = u.chefAura;
  for (const v of near) {
    if (v.kind || v.air || v.waiting || v.hp <= 0 || v.side !== u.side || dist2(u, v) > square(radius)) continue;
    v.chefHaste = Math.max(v.chefHaste || 0, haste);
    v.chefRes = Math.max(v.chefRes || 0, res);
  }
}

// [ASSUMED] Snapshot both teams before skills and attacks. Derived per tick,
// like protection auras, so deaths in a tick cannot favor the later side.
const healing = new WeakMap();
export function prepareHealing(all, curve, finale = false) {
  if (!curve) return; // pre-curve replay
  const teams = { BLUE: { count: 0, members: 0 }, RED: { count: 0, members: 0 } };
  for (const u of all) {
    if (u.kind || u.waiting || u.dead || u.hp <= 0) continue;
    const team = teams[u.side];
    if (!team) continue;
    healing.set(u, team);
    if (u.minion || u.token || u.parentId) continue;
    team.members++;
    if (u.role === '治疗') team.count++;
  }
  for (const team of Object.values(teams)) {
    team.floor = curve.floor;
    team.factor = healingFactor(team.count, curve);
    // [ASSUMED] A last surviving medic in the finale has nobody left to
    // support. Remove just the solo bonus on self-heals, retaining base heals.
    team.lastMedic = finale && team.members === 1 && team.count === 1 && curve.floor > 0;
  }
}

// [ASSUMED] A small-team bonus fades before the fourth-power falloff.
export function healingFactor(count, {
  soloMultiplier = legacyHealingBonus.soloMultiplier, bonusDecay = legacyHealingBonus.bonusDecay, teamScale, floor = 0,
}) {
  if (!count) return 1;
  const extra = count - 1;
  const bonus = (soloMultiplier - 1) / (1 + bonusDecay * extra * extra);
  const raw = (1 + bonus) / Math.sqrt(Math.sqrt(1 + (extra / teamScale) ** 4));
  // [ASSUMED] Join with a continuous slope below the default three-medic value.
  // At raw=0 this tends to floor. Snapshots without floor retain the old curve.
  return raw + floor * Math.max(0, 1 - raw / 1.35) ** 2;
}

// Same gate for patient selection, native healing, regeneration and drain.
export function canReceiveHealing(v, tick) {
  return !v.decoy && !v.golem && v.family !== '1367' && !(v.lockUntil > tick) && !v.engineHits && !v.engineHidden && v.hp > 0 && !v.kind && !v.waiting;
}
export function restore(v, amount, tick, direct = false, source = v) {
  // 我执 rejects passive recovery and drain as well as direct heals.
  if (!canReceiveHealing(v, tick)) return 0;
  if (source?.role === '治疗') {
    const team = healing.get(v);
    const factor = team?.factor ?? 1;
    amount = Math.round(amount * (team?.lastMedic && source === v ? Math.min(1, factor) : factor));
    // Apply the direct-heal floor before anti-heal and missing HP.
    if (direct && amount > 0 && source.tier >= 5 && team?.floor)
      amount = Math.max(amount, 100);
  }
  if (v.suppressedAt != null && v.suppressedAt === tick) amount = Math.round(amount * 0.2);
  else if (tick < v.antiHealUntil) amount = Math.round(amount * 0.5);
  const gain = Math.min(v.maxHp - v.hp, amount);
  v.hp += gain;
  recordHeal(v, gain, source);
  if (gain > 0 && direct) v.bleed = null;
  return gain;
}
export function support(u, all, tick, spawn, radius) {
  if (u.regenRatio && tick % 10 === 0)
    restore(u, Math.round(u.maxHp * u.regenRatio * (1 + u.regenBonus)), tick);
  if (u.selfRegen && tick % 10 === 0) restore(u, Math.round(u.maxHp * 0.02), tick);
  if (u.watchAura) {
    for (const v of all) {
      if (v === u || v.kind || v.waiting || v.hp <= 0 || v.side !== u.side || dist2(u, v) > square(radius)) continue;
      v.watchDR = Math.max(v.watchDR || 0, u.watchAura.reduce);
    }
  }
  if (has(u, 'armorAura') || u.regen) {
    for (const v of all) {
      if (v.kind || v.hp <= 0 || v.waiting || v.side !== u.side || dist2(u, v) > square(radius)) continue;
      if (has(u, 'armorAura')) v.armor = 0.25;
      if (u.regen && tick % 10 === 0 && v.hp < v.maxHp)
        restore(v, Math.round(u.atk * 0.08), tick, false, u);
    }
  }
  if (!u.lift && has(u, 'summonMinion') && tick >= u.summonAt && !u.summoned) {
    u.summoned = true;
    spawn.push(inheritCredit({
      ...u,
      tactical: undefined, tilePulse: undefined,
      hp: Math.ceil(u.maxHp / 4),
      maxHp: Math.ceil(u.maxHp / 4),
      atk: Math.ceil(u.atk / 3),
      traits: [],
      minion: true,
      fresh: true,
      healOnly: false,
      moving: false,
      casting: null,
      regen: false,
      radius: u.bodyRadius ?? 0.32,
    }, u));
  }
}
export function heal(u, all, tick) {
  if (!has(u, 'heal')) return false;
  const haruka = u.casting?.type === 'haruka';
  const active = haruka && tick >= u.effectAt && tick < u.castUntil;
  if (haruka && !active) return false;
  const radius = active ? u.casting.radius : basicHealRange(u);
  const wounded = all
    .filter(
      (v) =>
        v.side === u.side && canReceiveHealing(v, tick) && dist2(u, v) <= radius ** 2 &&
        (v.hp < v.maxHp || (u.elementHeal && v.elem?.value > 0)),
    )
    .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id);
  if (!wounded.length) return false;
  u.healTargets = wounded.slice(0, u.healCount || 1).map((v) => {
    const scale = active ? u.casting.scale :
      u.healCount > 1 && !u.nativeMode && !haruka ? 0.65 : 1;
    restore(v, Math.round(u.atk * scale), tick, true, u);
    if (u.elementHeal) {
      healElement(v, u.atk * u.elementHeal);
      const b = u.elementRegen;
      if (b) {
        const effects = (v.elementRegenTicks ??= []);
        let effect = effects.find((e) => e.source === u.id);
        if (!effect) {
          effect = inheritCredit({ source: u.id, role: u.role, stacks: 0, next: tick + 10 }, u);
          effects.push(effect);
        }
        effect.stacks = Math.min(b.max_stack_cnt, effect.stacks + 1);
        effect.end = tick + b.duration * 10;
        effect.heal = u.atk * b.heal_scale;
        effect.amount = effect.heal * u.elementHeal;
      }
    }
    return v.id;
  });
  u.shot = tick;
  if (active) u.skillShot = tick;
  u.targetId = null;
  return true;
}
// Emergency Defibrillator uses its own timer. Oni's lock kills on expiry.
export function blazeRescue(v, tick) {
  if (v.casting?.type !== 'huang' || !v.casting.lockTicks) return;
  const floor = Math.ceil(v.maxHp / 2);
  if (v.blazeUntil == null && v.hp * 4 <= v.maxHp) {
    v.blazeUntil = tick + v.casting.lockTicks;
    v.hp = Math.max(1, v.hp) + floor;
  }
  if (tick < v.blazeUntil) v.hp = Math.max(floor, v.hp);
}
function applyHitTraits(u, v) {
  if (v.kind || v.immuneDebuffs) return;
  if (has(u, 'slowOnHit')) v.slow = 20;
  if (has(u, 'stunOnHit')) v.stun = Math.max(v.stun || 0, controlTicks(v, 4));
}
// A dodge returns 0 so attacks can skip on-hit effects without suppressing splash.
// A shielded hit still lands and retains the usual undefined result.
export function damage(u, v, c, scale = 1, type = u.damageType, elemental = false, source = u, credit = source ?? u, attackTick) {
  if (u.golem && !v.kind) return 0;
  if (source?.family === '1571' && source.side === v.side) return 0;
  if (v.family === '1204' && v.engineHits && type === 'PHYSICAL') return 0;
  if (v.contactTick === null && v.hp > 0 && !v.engineHidden && !v.engineImmune) {
    const side = source?.side ?? credit?.side;
    if (side && side !== 'NEUTRAL' && side !== v.side) startContact(v, v.operatorTick ?? v.entry ?? 0);
  }
  const directElement = type === 'ELEMENT';
  if (!directElement && has(u, 'trueDamage')) type = 'TRUE';
  if (v.hp <= 0 || v.engineImmune || v.engineHidden || (v.immuneDebuffs && (elemental || directElement))) return;
  const factor = directElement ? (v.invulnerable ? 0 : Math.max(0.05, 1 - (v.epDamageResistance || 0) / 100))
    : incoming(u, v, type, source);
  if (factor === null) return 0;
  if (!factor) return;
  const mod = v.adapted || v.rebornGuard || v.dogModule || v.rum || v.exposure || v.markEnd ? mitigation(v, source, type) : 1;
  if (mod === null) return 0;
  const guarded = v.casting?.type === 'reprisal' ? guardHit(v, source, type) : 1;
  if (v.hitShield > 0 && !directElement && type !== 'TRUE') {
    applyHitTraits(u, v);
    v.hitShield--;
    if (v.family === '8010' && !v.hitShield) v.linkBroken = true;
    if (v.family === '1377' && source?.id) (v.reflect ??= []).push(source.id);
    return;
  }
  let amount = (u.kind === 'boss' && v.tier >= 4 ? u.bonusAtkVsEliteOrBoss : effectiveAtk(u)) * scale;
  if (directElement && v.fragileUntil > v.operatorTick) amount *= v.flameMultiplier;
  amount *= factor * mod * (u.engineOut ?? 1);
  if (type === 'ARTS' && v.calcifyArts) amount *= v.calcifyArts;
  if (
    v.casting?.type === 'surge' &&
    source &&
    (source.x - v.x) * (v.facing || (v.side === 'BLUE' ? 1 : -1)) > 0 &&
    type !== 'TRUE' && !directElement
  )
    amount *= 0.7;
  if (u.frostBonus && (v.slow || (!v.kind && !v.immuneDebuffs && has(u, 'slowOnHit')))) amount *= 1.55;
  // [ASSUMED] Late pressure applies only to soldiers damaging defences.
  if (c.casual && !u.kind && !u.structureKind && v.operatorTick > 16200 &&
      ['outpost','statue','boss'].includes(v.kind))
    amount *= 1 + Math.min(1.5, (v.operatorTick - 16200) / 6000);
  if (c.lanes && v.kind) {
    if (v.kind === 'boss' && v.protectedByStatue && u.lane && u.lane !== 'mid') return 0;
    amount *= u.siegeFactor || 1;
    if (c.lanes.standard === true) {
      // [ASSUMED] 18:00 grants the first +5%. Patriot already has a growth curve.
      if (!u.golem && !u.kind && !u.structureKind && v.operatorTick >= 10800 &&
          (v.kind === 'statue' || v.kind === 'boss'))
        amount *= 1 + 0.05 * Math.min(10, 1 + Math.floor((v.operatorTick - 10800) / 300));
    } else {
      const start = c.lanes.front ? FRONT.overtime : 13200;
      if (v.operatorTick >= start) amount *= 1 + (c.lanes.front ? 0.25 : 0.15) * (1 + Math.floor((v.operatorTick - start) / 1200));
    }
  }
  if (v.kind && u.siegeTag) amount *= c.tierValuation.tierStatTargets[u.tier].siegeMultiplierOnSiegeTag || 1;
  const rally = !v.kind && !v.golem && !directElement &&
    (u.rallyShot || u.commandRallyUntil > u.operatorTick);
  amount *=
    (1 + (u.inspire || 0) + (u.harvest || 0) + Math.max(u.command?.atk || 0, rally ? 0.15 : 0)) *
    (directElement ? 1 : (v.timed?.['ab:exposed']?.m.dmgTakenMul ?? 1));
  if (v.engine && !directElement) {
    amount = modifyIncoming(v, source, amount, type);
    if (amount <= 0) return;
  }
  if (v.watchDR && !directElement && type !== 'TRUE') amount *= 1 - v.watchDR;
  const category = elemental ? 'ELEMENT' : type;
  const protector = protectors.get(v)?.find((o) => o.hp > 0 && dist2(o, v) <= o.chalice.radius ** 2);
  const transferred = protector ? amount - amount * protector.chalice.share : 0;
  if (protector) amount *= protector.chalice.share;
  // Orders resolve before combat updates the target's clock on this tick.
  const hitTick = u.kind === 'commander' ? u.operatorTick : v.operatorTick;
  const rallyGuard = v.commandRallyUntil > hitTick;
  const def =
    Math.max(
      0,
      v.def * (v.breakUntil > v.operatorTick ? 0.7 : 1) - (v.ripped || 0) -
        (v.eroded || 0) +
        (v.timed?.['ab:phalanx']?.m.defFlat || 0) +
        Math.max(v.command?.def || 0, rallyGuard ? 40 : 0),
    ) * (v.defDown ? 1 - v.defCut : 1) * (1 - (v.armorPenalty || 0));
  const res = Math.max(
    0,
    v.res -
      (v.burnRes || 0) +
      (v.chefRes || 0) + (rallyGuard ? 10 : 0) +
      (v.timed?.['ab:mrfly']?.m.resFlat || 0) +
      (v.refraction || 0) -
      (v.frozen || v.engineFrozen ? 15 : 0),
  );
  if (!directElement && type !== 'TRUE') {
    const formula = c.sim.damageFormula;
    // D12 rolls dodge and consumes a shield once per victim, but each
    // explosion must still pay the armour cost independently.
    const second = u.secondBlast ? amount * u.secondBlast / u.atk : 0;
    amount =
      type === 'ARTS'
        ? amount * (1 - Math.min(formula.maxMagicResPct, res * (v.sunder ? 0.75 : 1) * (1 - (u.ignoreResPct || 0))) / 100)
        : Math.max(
            amount * formula.physicalMinRatio,
            amount - def * (1 + (v.armor || 0)) * (1 - (u.ignoreDefPct || 0)),
          );
    if (second) amount += Math.max(second * formula.physicalMinRatio, second - def * (1 + (v.armor || 0)));
  }
  // [ASSUMED] Reduce the post-armour hit. Applying directional guard first
  // effectively multiplied armour and also cut the physical damage floor.
  if (v.frontGuard && source && !directElement && type !== 'TRUE') {
    const hit = { type: type === 'ARTS' ? 'arts' : 'phys', mul: 1 };
    nativeEvent(null, v, 'hitIn', source, null, hit);
    amount *= hit.mul;
  }
  // [ASSUMED] Hostile physical/arts hits only. Use the live source at impact,
  // or the launch snapshot if it died. True damage and elemental bursts bypass.
  if ((type === 'PHYSICAL' || type === 'ARTS') && !elemental && source && v.role &&
      source.side !== v.side && Number.isFinite(source.x) && Number.isFinite(source.y)) {
    const distance = Math.sqrt(dist2(source, v));
    amount *= 1 - distanceReduction(v, distance, c.sim.falloff);
    if (v.melt && distance > 2) amount *= 1 - v.casting.rangedGuard;
  }
  if (!directElement && type !== 'TRUE') {
    if (v.mineUntil > v.operatorTick) amount *= 1 + v.fragile;
    if (v.bubble && v.bubble.attacker == null && source && source.side !== v.side) amount *= 1 - v.bubble.guard;
  }
  if (type === 'PHYSICAL' && v.physicalDR) amount *= 1 - v.physicalDR;
  if (type !== 'TRUE' && !directElement) {
    amount *= Math.min(guarded, v.harvestGuardUntil > v.operatorTick ? 0.95 : 1);
    if (v.frontGuardRate) amount *= 1 - v.frontGuardRate;
    if (v.secondGuard && (v.stage === 2 || v.phase === 2)) amount *= 1 - v.secondGuard;
    if (v.operatorTick < v.raidGuardUntil) amount *= 0.6;
  }
  // [ASSUMED] One second of landing protection, including the deployment tick.
  if (v.decoy && v.deployGuardUntil > hitTick) amount *= .4;
  // [ASSUMED] Focus amplifies hostile hits after mitigation, before barriers.
  // The targeting role filter does not restrict which teammates benefit.
  if (!directElement && !elemental && focusVulnerable(v, hitTick)) {
    const side = source?.side ?? credit?.side ?? u.side;
    if (side && side !== 'NEUTRAL' && side !== v.side) amount *= 1 + FOCUS_VULNERABILITY;
  }
  amount = absorb(v, Math.max(1, Math.round(shieldDamage(v, amount))), type);
  if (amount === null) return 0;
  if (v.barrier) amount = takeBarrier(v, amount, type);
  if (protector) {
    const before = protector.hp;
    protector.hp -= Math.round(shieldDamage(protector, transferred));
    recordLoss(protector, before, credit, category);
  }
  applyHitTraits(u, v);
  if (!(amount > 0)) return;
  // Observe post-mitigation power before hit-count targets convert it to 1.
  const hitPower = Math.max(1, Math.round(amount));
  amount = v.engineHits ? 1 : hitPower;
  const before = v.hp;
  if (v.kind === 'boss') hitCore(v, amount, c);
  else v.hp -= amount;
  if (c.lanes && u.golem && v.kind)
    u.siegeStats.buildings += Math.max(0, before - Math.max(0, v.hp));
  if (v.bubble && source?.id != null && source.side !== v.side && !directElement)
    v.bubble.attacker ??= source.id;
  blazeRescue(v, v.operatorTick ?? v.entry ?? 0);
  if (v.hp <= 0 && v.melt) endMelt(v, v.operatorTick);
  if (v.hp <= 0) oniRescue(v);
  recordLoss(v, before, credit, category, hitPower);
  if (v.dogModule && !v.advanced && !v.stun) {
    v.stress = Math.min(v.dogModule['takeDamage.max_stack_cnt'], (v.stress || 0) + 1);
    v.stressEnd = v.operatorTick + 30;
  }
  if (v.adapted) hurtExpansion(v, source, before - Math.max(0, v.hp), type);
  if (!v.kind && !v.immuneDebuffs && amount > 0 && u.leader === '2082') v.duel = 60;
  if (v.hp > 0 && v.engine) hurtKit(v, source, amount, type);
  if (v.hp > 0 && v.native && amount > 0) nativeEvent(null, v, 'taken', source);
  const lost = Math.max(0, before - Math.max(0, v.hp));
  // Only a living, addressable enemy can arm the hunter's one counterattack.
  if (lost && v.hp > 0 && v.hunt && !v.huntSpent && source?.id != null && source.unitId &&
      !source.kind && !source.golem && source.side !== v.side && source.side !== 'NEUTRAL' &&
      !source.waiting && source.hp > 0 && !source.dead && dist2(v, source) <= v.hunt.radius ** 2) {
    v.huntSpent = true;
    v.huntTarget = source.id;
  }
  if (lost && attackTick != null && c.lanes?.standard === true && c.lanes.strip !== false)
    reportRearHit(v, source, attackTick, lost);
  if (lost && !elemental && source && v.hp > 0) crossFirewall(source, v);
  if (lost && v.casting?.type === 'snow') {
    // Pending shots, buildings and commander damage can have credit but no living combatant.
    if (!elemental && !directElement && source?.id != null && source.unitId && !source.kind &&
        source.side !== v.side && source.side !== 'NEUTRAL' && source.hp > 0 && !source.dead &&
        !source.waiting && !source.golem) chill(source, 2);
    if (v.hp <= 0) snowRescue(v);
  }
  return lost;
}

// 圣山的祝福 (chess_char_6_02). Preserve the lethal hit's damage credit,
// then restore immediately, so further hits in the batch can still kill her.
function snowRescue(u) {
  if (u.dead || u.blessing) return;
  u.blessing = 'pending';
  u.hp = u.maxHp;
  freeze(u, 20);
}
function freeze(u, ticks) {
  u.frozen = Math.max(u.frozen || 0, ticks);
  u.stun = Math.max(u.stun || 0, u.frozen);
  u.moving = false;
}
function snowBlessing(u, all, world) {
  // Direct HP losses (including chained explosions) may bypass damage().
  if (u.hp <= 0) snowRescue(u);
  if (u.blessing !== 'pending') return;
  u.blessing = 'spent';
  // [ASSUMED] Resolve area control at the common end-of-tick death pass.
  // Keep the directional freeze at its original width, independent of shot priority.
  const strip = u.standard && world?.c.lanes?.strip !== false;
  for (const v of all) {
    if (v.side === u.side || v.side === 'NEUTRAL' || v.kind || v.golem || v.hp <= 0 || v.dead ||
        v.waiting || v.hidden || v.visible === false || untargetable(v) || v.invulnerable ||
        v.engineImmune || v.immuneDebuffs || v.immunities?.frozen || v.recover || v.lotus) continue;
    const d = dist2(u, v);
    if (d <= square(u.range) && (!strip || (preferredRow(u, v) && inField(u, v, d)))) freeze(v, controlTicks(v, 40));
  }
}

// Resolve every crossed threshold, including one-hit kills and retaliation chains.
// Advance the counter before dispatch to keep the death pass idempotent.
function stab(u, w) {
  let fired = false;
  while ((u.stabCount + 1) * u.stabStep <= 1 - Math.max(0, u.hp) / u.maxHp + 1e-9) {
    u.stabCount++;
    fired = true;
    for (const v of w.all) {
      if (v.waiting || v.kind || v.hidden || v.hp <= 0 || v.side === u.side || dist2(u, v) > 1.8 ** 2)
        continue;
      damage(u, v, w.c, 1, 'ARTS');
      applyElement(w, v, 'neural', u.atk, u);
    }
  }
  if (fired) w.onNativeFx?.('explode', { x: u.x, y: u.y, r: 1.8, element: 'neural' }, u.id);
  return fired;
}
export function deaths(all, world) {
  // Resolve chained explosions in stable entity order.
  let repeat;
  do {
    repeat = false;
    for (const u of all) {
      if (world && !u.dead && u.stabStep > 0 && stab(u, world)) repeat = true;
      if (u.hp <= 0 && u.melt) endMelt(u, world?.tick ?? u.operatorTick);
      if (u.casting?.type === 'snow') snowBlessing(u, all, world);
      if (u.hp > 0 || u.dead || oniRescue(u, world?.tick)) continue;
      if (world && u.adapted && changePhase(world, u)) continue;
      if (u.engine && intercept(u)) continue;
      if (world && u.leader && revive(world, u)) continue;
      if (has(u, 'hasPhase2') && !u.revived) {
        u.revived = true;
        u.hp = Math.ceil(u.maxHp / 2);
      } else {
        u.dead = true;
        if (u.decoy) continue;
        if (world && !u.kind) for (const v of all)
          if (v.sixth && (v.family === '1103' || v.family === '1603')) witness(world, v, u);
        if (world && (u.adapted || u.parentId)) {
          leaveExpansion(world, u);
          repeat = true;
        }
        if (world && !u.kind && !u.minion) for (const v of all)
          if (v.family === '2080' && v.side !== u.side && v.hp > 0 && !v.waiting && local(u, v))
            // [ASSUMED] The third bar can recover up to 10% extra HP.
            v.coffins = Math.min(4, (v.coffins || 0) + 1);
        if (world) deathKit(world, u);
        if (u.engine) repeat = true;
        if (world && u.pollution) {
          (world.pollution ??= []).push(inheritCredit({ ...u.pollution, side: u.side, x: u.x, y: u.y, start: world.tick }, u));
        }
        if (world && u.native) {
          nativeEvent(world, u, 'death');
          repeat = true;
        } else if (has(u, 'deathBoom')) {
          for (const v of all)
            if (!v.waiting && u.side !== v.side && dist2(u, v) < 6.25) {
              const before = v.hp;
              if (world && v.kind === 'boss') hitCore(v, u.atk * 2, world.c, world.tick);
              else {
                v.hp -= v.tactical === 'shield' ? Math.round(shieldDamage(v, u.atk * 2)) : u.atk * 2;
                blazeRescue(v, world?.tick ?? v.operatorTick);
                if (v.hp <= 0) oniRescue(v, world?.tick);
              }
              recordLoss(v, before, u, u.damageType);
              if (u.chillOnDeath && !v.kind && !v.immuneDebuffs) v.slow = 20;
            }
          repeat = true;
        }
      }
    }
  } while (repeat);
}
