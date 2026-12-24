import { detectContact, startContact } from './firstContact.js';
import { trackFlame } from './acloon.js';
import { approachByBlink } from './cadejo.js';
import { inheritCredit } from './combatStats.js';
import { hardControlled, live, nearest, stopChannel, stun } from './expansionEffects.js';
import { stepExpansion } from './expansionSkills.js';
import { oniHealth, triggerPalsy } from './operatorSkills.js';
import { advanceElement, healElement } from './element.js';
import { advanceElevation } from './levitate.js';
import { advanceRecruitEffects, checkBubble, refreshSlow, recruitReach, recruitSpeed, startRecruit } from './recruits.js';
import { dropBomb, reloadBomb, stepKits, stepShots } from './stronghold.js';
import { leaderTick, moveToken, engage } from './leaders.js';
import { advanceNative, nativeEvent, actionInterval } from './nativeEnemy.js';
import { hypot } from '../sim/detmath.js';
import { blinkBeside } from './cadejo.js';
import { march, canEngage } from './laneMarch.js';
import { directed, HALF_BAND, preferredRow } from '../../shared/rb_standardFormation.js';
import { advanceStandard, chooseRear, closeMelee, inField, rear, rotate } from './standardField.js';
import { occupiesSpace, separate } from './collision.js';
import { attack, flyOver, resolveAttacks, flushImmediate } from './attacks.js';
import { threat } from '../../shared/rb_branches.js';
import { prepareCalcification, prepareSkills, forcedMove, locked, ready, begin, skillHit } from './skills.js';
import {
  applyChefAura, applyPhysicalAura, prepareHealing, untargetable, updateProtection, updateVisibility, groundContact,
  canReceiveHealing, has, dist2, local, square, support, heal, restore, damage, deaths,
} from './traits.js';
import { aimBonus, attackRangeLimit, basicHealRange, calibrationBonus, MAX_UNIT_RANGE, RAID_RADIUS } from '../../shared/rb_rules.js';

function releaseSeeds(spawn, u) {
  const hp = Math.ceil(u.maxHp * 0.12);
  for (let i = -1; i <= 1; i++)
    spawn.push(inheritCredit({
      ...u.brood,
      abilityText: '由枯朽萃聚使徒召唤，进入 2 格范围后冲击单个敌人并消失。',
      role: '召唤物',
      unitId: u.brood.modelId,
      ownerId: u.ownerId,
      side: u.side,
      x: u.x,
      y: u.y + i * 0.6,
      tier: u.tier,
      radius: u.brood.bodyRadius,
      air: true,
      fresh: true,
      minion: true,
      seed: true,
      roleGroup: 'AIR',
      atk: Math.round(u.atk * 0.6),
      hp,
      maxHp: hp,
      def: 0,
      res: 0,
      damageType: 'PHYSICAL',
      targetMask: 'ALL',
      range: 2,
      traits: [],
      speed: 2,
      bat: 1,
      interval: 10,
      cd: 0,
      windupTicks: 0,
    }, u));
}
// [ASSUMED] One mounted charge after revival. Use regular ground collision and
// stop at the first reachable enemy. Never chase a retreating target across the map.
function knightCharge(world, u, near) {
  if (u.bound > world.tick || u.tow?.until > world.tick || u.engineDisarmed) return false;
  const target = near.filter((v) => live(v) && v.side !== u.side && !v.air && v.visible &&
    !v.invulnerable && !v.engineImmune && local(u, v) &&
    (u.family !== '10163' || (dist2(u, v) <= 25 && (v.x - u.x) * (u.side === 'BLUE' ? 1 : -1) > 0))).sort(nearest(u))[0];
  if (!target) {
    if (u.chargeLeft != null) u.chargeReady = false;
    return false;
  }
  turn(u, target.x);
  const dx = target.x - u.x, dy = target.y - u.y;
  const distance = hypot(dx, dy);
  const gap = distance - u.radius - target.radius;
  u.chargeLeft ??= 5;
  if (gap > 0.15 && u.chargeLeft > 0) {
    const step = Math.min(0.5, gap, u.chargeLeft);
    u.dx = dx * step / distance;
    u.dy = dy * step / distance;
    u.moving = true;
    u.chargeLeft -= step;
    return true;
  }
  u.chargeReady = false;
  if (gap > 0.15) return false;
  u.leaderPose = { clip: u.family === '10163' ? 'Skill' : 'Move_2', start: world.tick, until: world.tick + 6, loop: true };
  u.cd = actionInterval(u);
  if (damage(u, target, world.c, u.family === '10163' ? 2 : 1.5, 'PHYSICAL') !== 0 && u.family !== '10163') stun(target, 10);
  world.onLaunch?.(u, target, 'charge', { fxKind: u.chargeFx, type: 'PHYSICAL' });
  return true;
}

// Use the intended target, never sideways collision corrections, to determine orientation.
// The first damaging source owns this shot, even when a higher-taunt
// defender stands closer. Resolve the landing in the shared occupancy pass.
function huntStep(w, u, blinks) {
  const t = w.tick;
  const v = w.all.find(v => v.id === u.huntTarget);
  if (!live(v) || !v.visible || untargetable(v) || v.engineImmune || v.invulnerable ||
      (w.lanes && !canEngage(u, v)) || dist2(u, v) > u.hunt.radius ** 2 ||
      u.engineSilent || u.engineDisarmed || u.engineFixed || u.bound > t) {
    u.enginePose = null;
    u.huntTarget = null;
    return false;
  }
  turn(u, v.x);
  if (!u.enginePose) {
    u.targetId = v.id;
    u.epoch = (u.epoch || 0) + 1;
    u.enginePose = { clip: 'Skill_Begin', start: t, until: t + u.hunt.windup, loop: false };
  }
  if (t < u.enginePose.until) return true;
  if (u.enginePose.clip === 'Skill_Begin') {
    blinks.push({ u, hunt: v });
    return true;
  }
  u.enginePose = null;
  u.huntTarget = null;
  if (dist2(u, v) > targetReach(u, u.range, v) ** 2) return false;
  u.cd = actionInterval(u);
  u.shot = t;
  u.extraTargets = [];
  attack(w, u, v, u.hunt.scale, false);
  return true;
}

function turn(u, x) {
  const dx = x - u.x;
  if (Math.abs(dx) > 0.06) u.facing = dx < 0 ? -1 : 1;
}
function patrol(u) {
  const p = u.patrol;
  const step = walkStep(u);
  // [ASSUMED] Return to the centre line after avoiding traffic. Turn around
  // at an endpoint even if another unit occupies the exact destination.
  if (Math.abs(p.goal - u.x) < 0.001 || u.blocked >= 10) {
    p.goal = p.goal === p.minX ? p.maxX : p.minX;
    u.blocked = 0;
  }
  turn(u, p.goal);
  const dx = p.goal - u.x, dy = p.y - u.y;
  const scale = Math.min(1, step / hypot(dx, dy));
  u.dx = dx * scale;
  u.dy = dy * scale;
  u.moving = true;
}
// [ASSUMED] The mark changes only ordinary, legal target selection. No
// modification to the target's shared threat or already launched attacks.
const responds = u => !u.kind && !u.minion && !u.golem && (u.role === '输出' || u.role === '突击');
export const followsFocus = (u, v, tick) => v.focusUntil > tick && v.visible && responds(u);
function withinReach(u, v, reach, d, standard) {
  return d <= square(targetReach(u, reach, v)) &&
    (!u.recruit || d <= square(reach + (reach === u.range ? calibrationBonus(u, v) : 0)) ||
      // A large body can make centre-only melee reach impossible.
      // Allow actual contact on the same elevation, with collision's rounding tolerance.
      (standard && u.melee && reach === u.range && !!u.air === !!v.air &&
        d <= square(u.radius + v.radius) + 1e-9 && occupiesSpace(v)));
}

// Show ordinary attack coverage at aim time. No retargeting, turning or state
// changes happen until the order resolves.
export function focusResponders(units, target, strip) {
  return units.filter(u => {
    if (u.side === target.side || !responds(u) || !live(u) || u.waiting ||
        (target.air && u.targetMask === 'GROUND') || !canEngage(u, target)) return false;
    const d = dist2(u, target);
    return withinReach(u, target, u.range, d, true) &&
      (!strip || !directed(u) || inField(u, target, d));
  });
}
function walkStep(u) {
  const rate = u.denialUntil > u.operatorTick ? 0.02 : u.vortexSlow > u.operatorTick ? 0.03 : u.slow ? 0.05 : 0.1;
  const step = u.speed * recruitSpeed(u) * (u.engineSpeed ?? 1) *
    (u.calcifySlow ? Math.min(rate, (1 - u.calcifySlow) * 0.1) : rate);
  return u.commandSlowUntil > u.operatorTick ? Math.min(step, u.speed * 0.07) : step;
}
function targetReach(u, reach, v) {
  const extra = reach === u.range ? calibrationBonus(u, v) : 0;
  if (u.standard && u.kind === 'statue') return Math.min(reach, 6);
  if (u.standard && directed(u)) return extra + Math.min(attackRangeLimit(u), reach, v.kind === 'statue' ? 6 : Infinity);
  if (u.standard && !u.kind && v.kind === 'statue') return Math.min(attackRangeLimit(u), reach + v.radius, 6);
  // Jazz's melee attack requires the contact that reveals him in stepKits.
  if (u.family === '10034' && !v.kind) return u.radius + v.radius + 0.32 + aimBonus(u);
  const distance = reach + (u.patrol || u.kind === 'outpost' ? 0 : v.radius || 0);
  return u.kind ? distance : extra + Math.min(attackRangeLimit(u), distance);
}
function approach(u, goal, all, spread = false, reach) {
  if (u.standard) return advanceStandard(u, goal, all, walkStep(u), reach);
  if (u.route) return march(u, goal, all, walkStep(u));
  if (u.adapted?.raid?.travelTicks) return approachByBlink(u, goal, u.operatorTick);
  const dir = u.side === 'BLUE' ? 1 : -1;
  turn(u, goal?.x ?? u.x + dir);
  let dx = goal ? goal.x - u.x : dir * 10,
    dy = goal ? goal.y - u.y : 0;
  if (!goal && u.marchY != null) {
    // Reach the flank gradually, at normal speed. Collision still owns the step.
    dx = dir * 1.9;
    // Don't undo a successful detour to correct a fraction of a tile.
    const gap = u.marchY - u.y;
    dy = Math.abs(gap) < 0.08 ? 0 : Math.max(-1.6, Math.min(1.6, gap));
  }
  if (spread && goal) {
    // Fan out into firing positions on the near arc instead of aiming for its centre.
    const reach = Math.min(attackRangeLimit(u), goal.radius + u.range) - 0.12;
    const flank = Math.max(-0.94, Math.min(0.94, (u.y - goal.y) / reach + ((u.id % 7) - 3) * 0.085));
    const sign = Math.sign(dx) || dir;
    const front = reach * Math.sqrt(1 - flank * flank);
    if (Math.abs(dx) > front) {
      dx -= sign * front;
      dy += flank * reach;
    }
  }
  const length = hypot(dx, dy) || 1;
  const step = walkStep(u) * (u.watchAura && u.alertUntil > u.operatorTick ? 1 + u.watchAura.speed : 1);
  // [ASSUMED] Let collision steering choose a forward detour once. Adding
  // look-ahead rotation as well can keep the back ranks circling a wall.
  let offset = 0;
  if (goal && dx * dir <= 0)
    for (const v of all) {
      if (
        v === u ||
        !!v.air !== !!u.air ||
        v.side !== u.side ||
        !occupiesSpace(v) ||
        v.waiting ||
        v.moving ||
        dist2(u, v) > 2.56
      )
        continue;
      const ax = v.x - u.x,
        ay = v.y - u.y;
      if (ax * dx + ay * dy <= 0) continue;
      const lateral = (ax * dy - ay * dx) / length;
      if (Math.abs(lateral) < u.radius + v.radius)
        offset += Math.sign(lateral) || u.steer || dir * (u.y > 0 ? 1 : -1);
    }
  const drift = Math.sign(offset) * 0.82;
  const factor = step / (length * hypot(1, drift));
  u.dx = (dx - dy * drift) * factor;
  u.dy = (dy + dx * drift) * factor;
  u.moving = true;
}
function positionSupport(u, all) {
  if (u.route) return approach(u, null, all);
  const dir = u.side === 'BLUE' ? 1 : -1;
  const healer = has(u, 'heal');
  let anchor,
    injured,
    nearest = Infinity;
  for (const v of all) {
    if (
      v.side !== u.side ||
      v === u ||
      v.kind ||
      v.hp <= 0 ||
      v.waiting ||
      v.healOnly ||
      v.supportOnly ||
      !v.atk
    )
      continue;
    const d = dist2(u, v);
    if (d < 144 && (!anchor || (v.x - anchor.x) * dir > 0)) anchor = v;
    if (healer && d < nearest && d < 100 && v.hp < v.maxHp && canReceiveHealing(v, u.operatorTick)) {
      injured = v;
      nearest = d;
    }
  }
  u.retreating = !injured;
  if (injured) {
    if (nearest > basicHealRange(u) ** 2) approach(u, injured, all);
    return;
  }
  const home = all.find((v) => v.kind === 'boss' && v.side === u.side);
  const behind = u.hostileAura
    ? 0.25
    : u.auraRange
      ? u.auraRange * 0.65
      : has(u, 'armorAura') || u.casting?.aura
        ? 2
        : 3.5;
  const x = anchor ? anchor.x - dir * behind : (home?.x ?? -34.5 * dir) - dir * 2;
  const y = anchor ? anchor.y : (u.id % 9) - 4;
  if (Math.abs(x - u.x) > 0.6 || Math.abs(y - u.y) > 1.5) approach(u, { x, y }, all);
}
// Store zone data only, so repeated waves and late joins need no scheduled callbacks.
function advancePollution(world) {
  const { tick, all, c } = world;
  if (!world.pollution?.length) return;
  world.pollution = world.pollution.filter((p) => tick - p.start <= p.ticks);
  for (const p of world.pollution) {
    if ((tick - p.start) % 10) continue;
    for (const v of all) {
      if (
        v.kind ||
        v.immuneDebuffs ||
        v.hp <= 0 ||
        v.waiting ||
        v.hidden ||
        v.side === p.side ||
        tick < v.pollutedUntil ||
        dist2(v, p) > square(p.radius)
      )
        continue;
      v.pollutedUntil = tick + 10;
      damage({ atk: v.air ? p.air : p.ground, traits: [], range: 0 }, v, c, 1, 'TRUE', false, null, p);
    }
  }
}
export function combat(world) {
  const standard = world.c.lanes?.standard === true;
  const towers = standard && world.all.filter((u) => u.kind === 'statue' && u.hp > 0);
  for (const u of world.all) {
    if (standard) u.standard = true;
    if (u.air && u.inSky == null) u.inSky = true;
    u.operatorTick = world.tick;
    if (u.calcifyArts) u.calcifyArts = u.calcifySlow = 0;
    if (u.qedUntil <= world.tick) refreshSlow(u, world.tick);
    if (u.safeEntry && world.tick >= u.safeEntry) {
      u.safeEntry = 0;
      u.invulnerable = false;
      if (u.family === '1157') u.immuneDebuffs = false;
    }
    if (u.lift || u.groundedUntil) advanceElevation(world, u);
    // Expire before any attacks or healing. The shared death pass handles removal.
    if (u.lockUntil != null && world.tick >= u.lockUntil) u.hp = 0;
    else if (u.oniBonus && world.tick >= u.castUntil) oniHealth(u, false);
  }
  prepareHealing(world.all, world.c.sim.healingCurve, !!world.finale);
  advancePollution(world);
  const { all, tick, c } = world,
    spawn = [];
  // Preserve entity order inside every neighbourhood. No mobile effect extends
  // past 12 tiles. Include structures everywhere for home and reveal queries.
  const bins = Array.from({ length: 24 }, () => []);
  // Sides and positions stay fixed until separate(). Keep the very same
  // membership and order as bins, including neutral treasures on both sides.
  // Health, visibility, statuses and threat must still be read live.
  const targets = Array.from({ length: 24 }, () => ({ BLUE: [], RED: [] }));
  const cell = (u) => Math.min(23, Math.max(0, Math.floor((u.x + 48) / 4)));
  for (const v of all) {
    // Blood amber is a timed effect, not a patient, obstacle or pursuit target.
    if (v.waiting || v.family === '1367') continue;
    const j = cell(v);
    const point = { v, x: v.x, y: v.y, boss: v.kind === 'boss' };
    for (let k = v.kind ? 0 : Math.max(j - 3, 0); k <= (v.kind ? 23 : Math.min(j + 3, 23)); k++) {
      bins[k].push(v);
      if (v.side !== 'BLUE') targets[k].BLUE.push(point);
      if (v.side !== 'RED') targets[k].RED.push(point);
    }
  }
  for (const u of all) {
    u.prevX = u.x;
    u.prevY = u.y;
    u.armor = 0;
    u.physicalDR = 0;
    u.harvest = 0;
    u.haste = 0;
    if (u.elementReduction) u.elementReduction = 0;
    if (u.ashRate) u.ashRate = 0;
    if (u.chefHaste || u.chefRes || u.watchDR) u.chefHaste = u.chefRes = u.watchDR = 0;
    u.command = null;
    u.regenBonus = 0;
    updateVisibility(u, bins[cell(u)], c, tick);
  }
  for (const u of all) {
    if (u.hp <= 0 || u.waiting) continue;
    if (u.contactTick === null) {
      const group = targets[cell(u)][u.side];
      detectContact(u, world.lanes ? group.filter(({ v }) => canEngage(u, v)) : group, tick, c);
    }
    if (u.fragility) for (const v of bins[cell(u)]) {
      if (v.side === u.side || v.kind || dist2(u, v) > 1.5 ** 2) continue;
      v.fragileUntil = tick + 4;
      v.flameMultiplier = u.fragility;
    }
    if (u.physicalAura) applyPhysicalAura(u, bins[cell(u)]);
    if (u.chefAura) applyChefAura(u, bins[cell(u)]);
    if (u.elementAura) {
      const radius = c.sim.auraRadius;
      for (const v of bins[cell(u)]) {
        if (v.kind || v.waiting || v.hp <= 0 || v.side !== u.side || v.engineHits ||
            dist2(u, v) > radius ** 2) continue;
        v.elementReduction = Math.max(v.elementReduction || 0, u.elementAura);
        v.ashRate = Math.max(v.ashRate || 0, u.hpAura);
      }
    }
  }
  // Clear expired locks before either team's native channels or attacks run.
  for (const u of all) {
    if (u.hp <= 0) continue;
    // [ASSUMED] Strongest ash aura wins. Preserve HP fraction on entry and exit.
    if (u.ashRate || u.ashBonus) {
      const base = u.maxHp - (u.ashBonus || 0);
      u.ashBonus = Math.round(base * u.ashRate);
      const hp = base + u.ashBonus;
      if (hp !== u.maxHp) {
        u.hp = u.lockUntil > tick ? 1 : Math.max(1, Math.round(u.hp * hp / u.maxHp));
        u.maxHp = hp;
      }
    }
    if (u.tilePulse && tick >= u.tilePulse) {
      u.tilePulse = tick + c.sim.tickRateHz;
      if (u.tactical === 'medical') restore(u, Math.round(u.maxHp * 0.03), tick, false, null);
      // HP loss bypasses shields. The usual death pass handles rescue and revival.
      if (u.tactical === 'originium' && !(u.lockUntil > tick)) {
        u.hp -= u.maxHp * 0.015;
        if (u.hp <= 0) continue;
      }
    }
    // [ASSUMED] Count deployed ticks, including stuns. Lose HP directly,
    // bypassing shields and damage attribution. Fifths preserve small hit bars.
    if (u.animatedLoss && u.countHp > 0 && !u.waiting) {
      u.lossTicks = (u.lossTicks || 0) + 1;
      if (u.lossTicks === c.sim.tickRateHz) {
        u.lossTicks = 0;
        u.hp = Math.max(0, (Math.round(u.hp * 5) - u.maxHp) / 5);
        if (!u.hp) continue;
      }
    }
    if (u.elem?.until) advanceElement(world, u);
    if (u.elementRegenTicks?.length && !(u.lockUntil > tick)) {
      for (const effect of u.elementRegenTicks) {
        if (tick !== effect.next) continue;
        healElement(u, effect.amount * effect.stacks);
        restore(u, Math.round(effect.heal * effect.stacks), tick, false, effect);
        effect.next += 10;
      }
      u.elementRegenTicks = u.elementRegenTicks.filter((effect) => effect.end > tick);
    }
  }
  for (const u of all) if (u.casting?.type === 'calcification') prepareCalcification(u, bins[cell(u)], tick);
  let byId;
  for (const u of all) if (u.bubble) {
    byId ??= new Map(all.map((v) => [v.id, v]));
    checkBubble(world, u, byId);
  }
  advanceRecruitEffects(world, (p) => bins[cell(p)]);
  for (const u of all) {
    if (u.bombReadyAt != null && tick >= u.bombReadyAt && u.hp > 0) reloadBomb(world, u);
  }
  stepKits(world);
  stepExpansion(world, (u) => bins[cell(u)]);
  for (const u of all) {
    if (u.hp <= 0 || u.waiting || u.kind) continue;
    const near = bins[cell(u)];
    advanceNative(world, u, near);
    if (u.commandAura || u.regenAura)
      for (const v of near) {
        if (v.kind || v.side !== u.side || v.waiting || v.hp <= 0 || dist2(u, v) > square(c.sim.auraRadius))
          continue;
        if (u.commandAura && (u.leader !== '1506' || v !== u)) v.command = u.commandAura;
        if (u.regenAura) v.regenBonus = u.regenAura;
      }
  }
  for (const u of all)
    if (u.hp > 0 && !u.waiting)
      support(u, bins[cell(u)], tick, spawn, c.sim.auraRadius);
  updateProtection(all);
  for (const u of all) if (!u.waiting && u.hp > 0 && (u.leader || u.dragon || u.duel)) leaderTick(world, u);
  prepareSkills(world, all, tick, c, (u) => bins[cell(u)]);
  stepShots(world);
  resolveAttacks(world);
  // [ASSUMED] Check a sidestep against this tick's actual target and reach,
  // including recovery ticks. Never store target references on hashed units.
  const aims = new Map();
  const pursuits = standard && new Map();
  const blinks = [];
  // Global pursuit also sees tokens created later by leaderTick.
  const enemies = world.finale && { BLUE: [], RED: [] };
  if (enemies) for (const v of all) {
    if (v.family !== '1367' && (v.side === 'RED' || v.side === 'BLUE'))
      enemies[v.side === 'RED' ? 'BLUE' : 'RED'].push({ v, x: v.x, y: v.y });
  }
  for (const u of all) {
    if (u.hp <= 0 || (u.kind && !u.atk) || u.hidden || u.waiting) continue;
    if (u.sword || u.decoy) continue;
    // [ASSUMED] Release the row once clear of home, including passive marchers.
    if (u.marchY != null && (u.side === 'BLUE' ? u.x : -u.x) > c.structuresBlue.boss.position[0] + 5)
      u.marchY = null;
    u.rooted = locked(u, tick);
    if (!u.lift && u.cd > 0) u.cd--;
    if (u.family === '10054' || u.family === '1234') u.slow = 0;
    else if (u.slow > 0) u.slow--;
    const stunned = u.stun > 0;
    // A projectile can land after stepExpansion. Consume even a one-step
    // interruption before decrementing stun or entering the pose hold.
    if (u.lift || u.barrageUntil > tick) {
      u.rooted = true;
      u.moving = false;
      if (stunned) u.stun--;
      continue;
    }
    if (u.family === '9012') {
      u.moving = false;
      const goal = trackFlame(world, u);
      if (goal && !hardControlled(u)) {
        const reach = u.flameLock ? u.casting.lockRange || u.range : u.range;
        if (dist2(u, goal) <= reach ** 2) turn(u, goal.x);
        else if (!u.rooted && !u.engineRoot) approach(u, goal, bins[cell(u)]);
      }
      if (stunned) u.stun--;
      continue;
    }
    if (u.channel && hardControlled(u)) stopChannel(u, tick);
    if (stunned) u.stun--;
    if (u.leaderPose && !u.leader) {
      u.moving = false;
      if (tick < u.leaderPose.until) continue;
      u.leaderPose = null;
      if (u.brood && !stunned && !u.frozen) {
        world.onNativeFx?.('summon', { id: u.id, x: u.x, y: u.y });
        releaseSeeds(spawn, u);
      }
    }
    if (u.engineStun || u.engineRoot || u.engineFrozen || stunned || u.frozen) {
      u.rooted = true;
      u.moving = false;
      continue;
    }
    u.moving = false;
    if (u.engineFear && u.fearMove && !(standard && u.golem)) {
      Object.assign(u, u.fearMove);
      u.moving = true;
      continue;
    }
    if (u.huntTarget != null && huntStep(world, u, blinks)) continue;
    if (u.heavySwing && u.cd > 1 && u.shot != null && tick - u.shot < u.windupTicks) continue;
    // 惘核 has no attack, but unlike a stationary support summon it flies
    // forward for its lifetime. Respect roots, stuns and air collision.
    if (u.family === '2125' || (u.family === '10262' && u.minion)) {
      if (!u.rooted) approach(u, null, bins[cell(u)]);
      continue;
    }
    if (u.recoverEnd > tick || u.reloadEnd > tick || (u.family === '2150' && u.air) ||
        (u.parentId && u.supportOnly)) continue;
    if (u.chargeReady && knightCharge(world, u, bins[cell(u)])) continue;
    if (['7005', '7015'].includes(u.family) && !(tick < u.alertUntil)) {
      // [ASSUMED] Escort the wave while passive. Retaliation still requires a hit.
      if (u.passiveMarch && !u.rooted) approach(u, null, bins[cell(u)]);
      continue;
    }
    if (u.flyPulse) {
      flyOver(world, u, bins[cell(u)]);
      approach(u, null, bins[cell(u)]);
      continue;
    }
    if (tick < u.spinEnd) {
      // [ASSUMED] Keep a forward strike corridor and finish the spin beside
      // the nearest exposed ranged unit rather than overshooting the back line.
      u.targetId = null;
      const dir = u.side === 'BLUE' ? 1 : -1;
      let rear, gap = 36;
      for (const v of bins[cell(u)]) {
        if (v.side === u.side || v.side === 'NEUTRAL' || v.kind || v.golem || v.air || v.melee ||
            v.hp <= 0 || v.waiting || v.hidden || !v.visible || untargetable(v) ||
            (v.x - u.x) * dir < 0 || Math.abs(v.y - u.y) > HALF_BAND) continue;
        const d = dist2(u, v);
        if (d < gap) { rear = v; gap = d; }
      }
      const remaining = u.speed * (u.spinEnd - u.spinStart) / 10 - (u.x - u.spinOrigin) * dir;
      if (remaining > 0.001 && (!rear || gap > u.adapted.b['WindDamage.range_radius'] ** 2)) {
        approach(u, rear, bins[cell(u)]);
        if (u.moving && u.dx * dir > remaining) u.dx = dir * remaining;
      } else if (rear) turn(u, rear.x);
      continue;
    }
    if (u.bombReadyAt != null) {
      u.targetId = null;
      approach(u, null, bins[cell(u)]);
      continue;
    }
    if (u.runner || u.form === 'husk') {
      const dir = u.side === 'BLUE' ? 1 : -1;
      const goal = all.find((v) => v.kind === 'boss' && v.side !== u.side);
      if (goal && dir * (goal.x - u.x) < 0.55) {
        if (u.runner) {
          u.dead = true;
          u.hp = 0;
        }
      } else approach(u, null, bins[cell(u)], false);
      continue;
    }
    if (u.token) {
      moveToken(world, u);
      continue;
    }
    if (
      u.leader &&
      (u.recover || u.leaderPose || u.lotus || (u.leader === '2089' && u.entered && u.stage === 1))
    ) {
      u.rooted = true;
      continue;
    }
    const area = u.kind ? all : bins[cell(u)];
    const nearby = world.lanes ? area.filter((v) => canEngage(u, v)) : area;
    if (u.casting?.type === 'nearl2' && tick >= (u.nextBlink || 0) && !u.engineSilent &&
        !u.engineDisarmed && !(u.bound > tick) && !u.engineFixed) {
      const s = u.casting;
      const group = nearby.filter((v) => v.side !== u.side && v.side !== 'NEUTRAL' && v.visible &&
        !v.hidden && !v.waiting && !v.air && !v.invulnerable && !v.engineImmune && !v.recover && !v.lotus &&
        !(v.recoverEnd > tick) && v.hp > 0 && !untargetable(v) && dist2(u, v) <= s.outer ** 2);
      if (group.length && !group.some((v) => dist2(u, v) <= s.inner ** 2)) {
        blinks.push({ u, candidates: group, drop: true });
        continue;
      }
      if (group.length && u.castStart == null) {
        begin(u, tick, group[0]);
        startRecruit(world, u, group[0], group);
        continue;
      }
    }
    if (u.rooted && (u.casting.aura || tick < u.effectAt || tick >= u.castUntil)) continue;
    if (u.recruit && tick < u.poseUntil && (tick < u.effectAt || tick >= u.castUntil ||
        ['yato2', 'phenxi'].includes(u.casting.type))) continue;
    if (!u.cd && heal(u, nearby, tick)) {
      u.cd = actionInterval(u, u.casting?.type === 'haruka' && tick < u.castUntil ? u.casting.interval : u.interval);
      if (world.onLaunch)
        for (const id of u.healTargets) world.onLaunch(u, nearby.find((v) => v.id === id), 'heal');
      const patient = nearby.find((v) => v.id === u.healTargets?.[0]);
      if (patient) turn(u, patient.x);
      u.retreating = false;
      continue;
    }
    if (u.brood) {
      if (u.brood.first === 0 && u.broodAt == null) {
        releaseSeeds(spawn, u);
        u.broodAt = tick + u.brood.interval - u.brood.windup;
      } else if (tick >= u.broodAt) {
        u.leaderPose = { clip: 'Skill', start: tick, until: tick + u.brood.windup, loop: false };
        u.broodAt = tick + u.brood.interval;
        continue;
      }
    }
    if (u.frontGuard) {
      const face = u.facing;
      if (
        !nearby.some(
          (v) =>
            v.kind !== 'boss' &&
            !v.waiting &&
            !!v.air === !!u.air &&
            v.side !== u.side &&
            v.hp > 0 &&
            dist2(u, v) < square(u.radius + v.radius + 0.45),
        )
      ) {
        const dir = u.side === 'BLUE' ? 1 : -1;
        let anchor;
        for (const v of nearby) {
          if (v.side !== u.side || v.kind || v.waiting || !(v.atk > 0 && v.hp > 0)) continue;
          if (!anchor || (v.x - anchor.x) * dir > 0) anchor = v;
        }
        if (anchor) approach(u, { x: anchor.x + (u.side === 'BLUE' ? 1 : -1) * 1.4, y: anchor.y }, nearby);
        else positionSupport(u, nearby);
      }
      u.facing = face;
      continue;
    }
    if (u.family === '1367') continue;
    if (u.healOnly || u.supportOnly || !u.atk) {
      positionSupport(u, nearby);
      continue;
    }
    let first,
      blocker,
      score = Infinity,
      goal,
      near = Infinity;
    const sweep = standard && u.kind === 'statue' && c.lanes.sweep === true;
    const candidates =
      sweep || u.casting || u.pulse || u.salvo || u.drumEvery || has(u, 'multiTarget') ? [] : null;
    const strip = standard && c.lanes.strip !== false && !u.kind && !u.golem && !u.patrol;
    const straight = strip && directed(u);
    const sign = u.side === 'BLUE' ? 1 : -1;
    let behind, flank, structure, held = false, distanceToFlank = 36;
    const type = u.casting?.type;
    const empowered = u.castUntil > tick;
    const canCast = u.recruit && ready(u, tick);
    const reach = u.recruit ? recruitReach(u, canCast) : u.dormant
      ? 0.8
      : type === 'front' && ready(u, tick)
        ? 4.8
        : type === 'surge' && empowered
          ? 4.2
          : type === 'palsy' && (empowered || ready(u, tick))
            ? u.casting.radius
            : type === 'vortex' && (ready(u, tick) || empowered)
              ? 6
              : u.range + (empowered && ['logos', 'oni'].includes(type) ? 1 : 0);
    const opponents = !u.kind && targets[cell(u)][u.side];
    const x = u.x, y = u.y;
    // Structures and Jazz have special reach rules. Other units can
    // neither acquire nor pursue a non-base outside this bound.
    const limit = u.kind || u.family === '10034' ? Infinity :
      square(Math.max(6, RAID_RADIUS, attackRangeLimit(u) + calibrationBonus(u)));
    const list = opponents || nearby;
    for (let j = 0; j < list.length; j++) {
      const p = list[j];
      const dx = x - p.x, dy = y - p.y;
      const d = dx * dx + dy * dy;
      if (d > limit && !p.boss) continue;
      const v = opponents ? p.v : p;
      if (world.lanes && !canEngage(u, v)) continue;
      if (!opponents && v.side === u.side) continue;
      if (
        v.hp <= 0 ||
        v.waiting ||
        (!v.visible && u.family !== '2139' && !(type === 'palsy' && empowered) && !(['front', 'palsy'].includes(type) && ready(u, tick))) ||
        untargetable(v) ||
        v.recoverEnd > tick ||
        v.recover ||
        v.lotus ||
        v.hidden ||
        (v.air && u.targetMask === 'GROUND' && !(type === 'front' && ready(u, tick)) &&
          !(type === 'yato2' && canCast))
      )
        continue;
      const inRange = withinReach(u, v, reach, d, standard);
      if (v.nonBlocking && !inRange) continue;
      if (standard && !u.kind && v.kind) {
        if (v.kind === 'boss' && towers.some((t) => t.side === v.side && t.hp > 0)) continue;
        if (!structure || v.kind === 'statue') structure = v;
        // Only close from the wings after crossing the enemy edge of the hub.
        if (!inRange || (straight && !inField(u, v, d))) continue;
      } else if (strip) {
        if (!preferredRow(u, v) && !((straight || u.melee) && inRange)) {
          if ((x * sign >= 0 || (straight && dx * sign <= 0)) && d < distanceToFlank && -dx * sign >= -1.5) {
            flank = v;
            distanceToFlank = d;
          }
          continue;
        }
        if (straight && rear(u, v, d)) {
          if (inRange) behind = chooseRear(u, behind, v, tick, d);
          continue;
        }
        if (!inRange && dx * sign > 0) continue;
        if (inRange && u.fieldTurn?.target === v.id) held = true;
      }
      if (!u.golem && v.id === u.alertTarget && u.alertUntil > tick && d <= RAID_RADIUS ** 2) {
        near = -1;
        goal = v;
      }
      if (d < near && (v.kind === 'boss' || d < 36)) {
        near = d;
        goal = v;
      }
      if (!inRange) continue;
      if (u.family === '1500' &&
          groundContact(u, v) && (!blocker || d < dist2(u, blocker))) blocker = v;
      if (candidates) candidates.push(v);
      // [ASSUMED] Prefer a forward row over a closer flank at equal threat.
      // Smaller than taunt and kit priorities, larger than ordinary range².
      const rank =
        (straight && !v.kind && !preferredRow(u, v) ? 100 : 0) +
        (u.finisher && !v.kind ? (100 * v.hp) / v.maxHp + d * 0.01 : d) -
        (u.family === '1059' && v.kind ? 1000000 : 0) -
        (u.family === '1240' && v.role === '坦克' ? 1000 : 0) -
        (u.targetMask === 'AIR_FIRST' && v.air ? 10000 : 0) -
        (type === 'ela' && empowered && v.mineUntil > tick ? 1000000 : 0) -
        ((u.family === '2145' || u.family === '2146') && v.role === '坦克' ? 1000 : 0) -
        (v.id === u.alertTarget && tick < u.alertUntil ? 1000 : 0) -
        (followsFocus(u, v, tick) ? 4000000 : 0) -
        (v.decoy ? 20000 : 0) -
        threat(v) * 100000;
      // A negative taunt is a last resort even against special target preferences.
      const fallback = threat(v) < 0 && !followsFocus(u, v, tick);
      const preferTroops = standard && !u.golem && !u.kind && u.family !== '1059' && first && !!first.kind !== !!v.kind;
      if (!first || (preferTroops ? !v.kind : fallback !== (threat(first) < 0 && !followsFocus(u, first, tick)) ? !fallback : rank < score)) {
        first = v;
        score = rank;
      }
    }
    if (straight && rotate(u, first, behind, held, tick)) {
      first = behind.target;
      near = Infinity;
      goal = null;
      if (candidates) {
        candidates.length = 0;
        candidates.push(first);
      }
    }
    if (standard && !u.kind && !u.golem && !first) {
      if (behind && !u.rooted && !goal) {
        // Wait for the turn decision instead of walking out of counter range.
        u.targetId = null;
        continue;
      }
      if (!goal && flank) {
        near = distanceToFlank;
        goal = flank;
      }
      if (!goal && structure && x * sign >= c.lanes.radius) {
        near = 0;
        goal = structure;
      }
    }
    if (u.golem && !first) {
      u.targetId = null;
      if (!u.rooted) {
        const objective = ['outpost', 'statue', 'boss'].map(kind =>
          all.find(v => v.side !== u.side && v.kind === kind && v.hp > 0 && canEngage(u, v))).find(Boolean);
        if (objective) approach(u, objective, nearby);
      }
      continue;
    }
    if (blocker) first = blocker;
    if (canCast && type === 'monstr') first = candidates.filter((v) => !v.kind).sort(nearest(u))[0] ?? first;
    if (type === 'vortex' && ready(u, tick) && first) {
      const remote = candidates
        .filter((v) => !v.kind && !v.air && threat(v) === threat(first))
        .sort((a, b) => dist2(b, u) - dist2(a, u) || a.id - b.id);
      first = remote[0] || first;
    }
    // Once engaged, Harvest can self-heal even if the attacker has moved away.
    if (!first && u.contactTick !== null && type === 'harvest' && u.hp < u.maxHp && ready(u, tick) && canReceiveHealing(u, tick))
      begin(u, tick);
    if (!u.patrol && near === -1 && !(first && followsFocus(u, first, tick)) && goal && !u.rooted && (!first || threat(goal) >= 0 || threat(first) < 0)) {
      if (dist2(u, goal) > square(targetReach(u, reach, goal))) {
        // A distant attacker behind the frontline must not suppress a legal melee strike.
        if (!first || !u.preferReachable) {
          approach(u, goal, nearby, true);
          continue;
        }
      } else first = goal;
    }
    if (!first) {
      u.targetId = null;
      if (type === 'palsy' && tick < u.effectAt) continue;
      if (u.patrol) {
        patrol(u);
      } else if (!u.kind && !u.rooted) {
        // Without bases, pursue stragglers even when they have crossed the
        // centre line. This changes only movement, never cast or hit range.
        if (world.finale && !goal) {
          const pursuit = enemies[u.side];
          for (let j = 0; j < pursuit.length; j++) {
            const p = pursuit[j];
            const dx = x - p.x, dy = y - p.y;
            const d = dx * dx + dy * dy;
            if (d >= near) continue;
            const v = p.v;
            if (v.hp <= 0 || v.waiting || v.hidden || untargetable(v) ||
                (v.air && u.targetMask === 'GROUND')) continue;
            if (d < near) {
              near = d;
              goal = v;
            }
          }
        }
        let pursuit = world.finale || near < 100 ? goal : null;
        if (pursuit && u.marchY != null) {
          // Don't cut diagonally through the vanguard to reach an inside target.
          // Turn in once alongside it. Never defer an attack already in range.
          const ahead = (pursuit.x - x) * (u.side === 'BLUE' ? 1 : -1);
          const inward = (u.marchY - pursuit.y) * Math.sign(u.marchY);
          if (ahead > 1.4 && inward > 1.5) pursuit = null;
          else u.marchY = null;
        }
        approach(u, pursuit, nearby, !u.dormant, straight && pursuit ? targetReach(u, reach, pursuit) : undefined);
        if (standard && u.moving && u.melee && pursuit && !!u.air === !!pursuit.air && occupiesSpace(pursuit))
          pursuits.set(u, pursuit);
      }
      continue;
    }
    if (u.marchY != null) u.marchY = null;
    if (u.contactTick === null) startContact(u, tick);
    if (!u.kind) aims.set(u, { target: first, reach: targetReach(u, reach, first) });
    if (type === 'calcification' && tick < u.poseUntil) {
      turn(u, first.x);
      continue;
    }
    if (u.family === '1040' && u.pulseOnly) {
      turn(u, first.x);
      dropBomb(u);
      continue;
    }
    if (u.dormant || u.spinning || u.engineSilent || u.engineDisarmed) continue;
    if (u.pulseOnly) {
      if (u.family === '1439' && !first.kind && !u.cd) {
        turn(u, first.x);
        u.cd = 20;
        u.leaderPose = { clip: 'Skill_Attack', start: tick, until: tick + 18, loop: false };
        world.onLaunch?.(u, first, 'contact');
        damage(u, first, c, 1.5, 'PHYSICAL');
        u.hp -= u.maxHp * u.native.talent['3.hp_ratio'];
      }
      continue;
    }
    if (u.seed) {
      u.cd = 1;
      attack(world, u, first, 1, false);
      u.hp = 0;
      continue;
    }
    // Standard: a fast source can refill palsy before a slow enemy is ready.
    // Reserve its next attack even if the enemy moves or changes target.
    if (!u.cd && u.palsy > 0 && !u.kind && !(u.castUntil > tick) && !(standard && u.palsyRecovery)) {
      u.cd = actionInterval(u);
      if (standard) u.palsyRecovery = true;
      triggerPalsy(world, u);
      continue;
    }
    if (ready(u, tick) && !u.casting.aura) {
      if (type === 'yato2') {
        // Commit only against the final occupied positions. If surrounded,
        // retry next step without consuming S3 or starting its guard.
        blinks.push({ u, candidates });
        continue;
      }
      turn(u, first.x);
      begin(u, tick, first);
      if (u.recruit) {
        startRecruit(world, u, first, candidates);
        u.targetId = first.id;
        continue;
      }
    }
    const casting = tick < u.castUntil;
    if (u.casting?.reactive && tick < u.poseUntil) continue;
    if (casting && (type === 'palsy' || u.casting?.holdRange)) {
      // Re-aim during the intro as well as each volley. Keep the ranged firing position.
      u.targetId = first.id;
      if (first.x !== u.x) u.facing = first.x < u.x ? -1 : 1;
    } else if (casting && !u.recruit && u.casting.mobile && dist2(u, first) > square(3 + first.radius))
      approach(u, first, nearby);
    if (tick < u.effectAt) continue;
    if (casting && u.focus) {
      const focus = candidates.find((v) => v.id === u.focus.id);
      if (!focus && ['bind', 'punch'].includes(u.casting.type)) {
        u.castUntil = tick;
        u.poseUntil = tick + u.casting.tail;
        continue;
      }
      if (focus) {
        first = focus;
        if (aims.has(u)) aims.set(u, { target: first, reach: targetReach(u, reach, first) });
      }
    }
    // Face a new in-range target even during recovery, but keep the current wind-up facing its mark.
    if (u.cd) {
      if (tick - u.shot >= (u.windupTicks ?? 1) && !u.rooted) turn(u, first.x);
      continue;
    }
    if (!casting && (type === 'leizi2' || (tick < u.trembleUntil && nearby.some((v) => groundContact(u, v))))) continue;
    if (u.palsyRecovery) u.palsyRecovery = false;
    turn(u, first.x);
    if (u.kind && u.atkIntervalSec) {
      // Carry fractional ticks across shots: the turret needs 32 ticks per three intervals.
      const ticks = u.atkIntervalSec * c.sim.tickRateHz + (u.attackRemainder || 0);
      const base = Math.round(ticks);
      u.attackRemainder = ticks - base;
      u.cd = actionInterval(u, base);
    } else u.cd = actionInterval(u);
    if (has(u, 'berserk') && u.hp * 2 < u.maxHp) u.cd = Math.ceil(u.cd / 2);
    const extras = u.native ? nativeEvent(world, u, 'before', first, nearby) : null;
    if (straight && u.fieldTurn) u.fieldTurn.shots++;
    if (u.family === '2080') {
      u.volley = Math.max(1, u.chargesHeld);
      u.chargesHeld = 0;
    }
    if (u.nthClip && (u.kitState[0].n + 1) % u.onNth.n === 0) u.nativeCast = tick;
    if (u.procEvery) u.strikes = (u.strikes || 0) + 1;
    if (followsFocus(u, first, tick)) world.onFocusShot?.(first.focusOrder, u.ownerId);
    u.shot = tick;
    // Both release clips carry the hit event. The generic Attack_Loop has none.
    if (u.family === '2075' && u.adapted) {
      const heavy = u.turns >= u.adapted.skills.PowerAttack.cost;
      u.attackClip = heavy ? 'Skill_End' : 'Attack_End';
      u.attackSeconds = heavy ? 1.6 : 2.17;
    }
    u.targetId = first.id;
    u.healTargets = null;
    u.extraTargets = [];
    if (u.salvo) {
      const targets = [
        first,
        ...candidates.filter((x) => x !== first).sort((a, b) => dist2(u, a) - dist2(u, b) || a.id - b.id),
      ];
      const cast = tick >= u.salvoReady;
      if (cast) u.salvoReady = tick + u.salvo.cd;
      u.attackClip = cast ? 'F_Skill' : 'F_Attack';
      const n = cast ? u.salvo.count : Math.min(u.normalCount, targets.length);
      for (let i = 0; i < n; i++) {
        const v = targets[i % targets.length];
        attack(
          world,
          u,
          v,
          cast ? u.salvo.scale : 1,
          false,
          cast ? { missile: u.salvo.radius, delay: i * 2 } : null,
        );
        if (i) u.extraTargets.push(v.id);
      }
      continue;
    }
    if (u.drumEvery) {
      u.beats = (u.beats || 0) + 1;
      const multi = u.beats % u.drumEvery === 0;
      // Extend the drum pulse, never the melee acquisition distance.
      const pulse = u.drumEvery && u.laneEffect && multi
        ? nearby.filter((v) => v.side !== u.side && v.side !== 'NEUTRAL' && !v.air && v.visible &&
          v.hp > 0 && !v.waiting && !untargetable(v) && dist2(u, v) <= 2.6 ** 2) : candidates;
      for (const v of multi ? pulse : [first]) {
        attack(world, u, v, 1, false, { pulse: true, secondary: v !== first });
        if (v !== first) u.extraTargets.push(v.id);
      }
      continue;
    }
    if (u.startingRound && u.family === '1213') u.attackClip = u.rounds > 0 ? 'Attack_2' : 'Attack';
    if (u.leader) {
      engage(world, u, first);
      continue;
    }
    if (casting) {
      skillHit(u, first, candidates, nearby, tick, c, world);
      continue;
    }
    if (u.casting?.attackCost && !u.noSp)
      u.shieldSp = Math.min(u.casting.attackCost, (u.shieldSp || 0) + 1);
    const burst = u.burst && tick >= (u.burstReady || 0);
    if (burst) u.burstReady = tick + u.burst.cooldown;
    const scale = (burst ? u.burst.scale : 1) * (u.nativeScale ?? 1);
    if (sweep) {
      u.sweepCount = (u.sweepCount ?? 0) + 1;
      if (u.sweepCount % 3 === 0) {
        const targets = candidates.filter((v) => !v.kind && !v.golem && v !== first && dist2(first, v) <= 1.6 ** 2)
          .sort((a,b) => dist2(first, a) - dist2(first, b) || a.id - b.id);
        for (const v of targets.slice(0,2)) {
          attack(world, u, v, 0.5, false);
          u.extraTargets.push(v.id);
        }
      }
    }
    if (u.kind && !u.guard) {
      world.onLaunch?.(u, first, 'base');
      damage(u, first, c, scale);
    } else if (u.golem && first.kind) {
      for (let j = 0; j < 4; j++) attack(world, u, first, scale / 4, false, { delay: 2 * j });
    } else attack(world, u, first, scale, has(u, 'splash'));
    if (extras)
      for (const v of extras) {
        if (straight && !inField(u, v, dist2(u, v))) continue;
        if (standard && v.kind === 'statue' && dist2(u, v) > 36) continue;
        if (dist2(u, v) > square(MAX_UNIT_RANGE + aimBonus(u) + calibrationBonus(u, v))) continue;
        attack(world, u, v, scale, false);
        u.extraTargets.push(v.id);
        if (world.metrics) world.metrics.splashHits++;
      }
    if (u.pulse && tick >= (u.pulseReady || u.pulse.cooldownTicks)) {
      const nearby = candidates.filter((v) => v !== first && dist2(first, v) <= square(u.pulse.radius));
      if (nearby.length) {
        u.pulseReady = tick + u.pulse.cooldownTicks;
        u.pulseTick = tick;
        for (const v of nearby.slice(0, u.pulse.extraTargets)) {
          world.onImpact?.(u.id, v, u.damageType);
          damage(u, v, c, u.pulse.damageRatio);
          u.extraTargets.push(v.id);
        }
      }
    }
    if (u.kind) continue;
    if (!u.engine && has(u, 'multiTarget')) {
      const others = candidates
        .filter((v) => v !== first)
        .sort((a, b) => threat(b) - threat(a) ||
          (straight && Number(preferredRow(u,b)) - Number(preferredRow(u,a))) || dist2(u, a) - dist2(u, b));
      for (const other of others.slice(0, (u.maxTargets || 2) - 1)) {
        attack(world, u, other, u.nativeMode || u.adapted ? scale : 0.7, false);
        u.extraTargets.push(other.id);
      }
      if (u.family === '2037') for (let n = others.length + 1; n < u.maxTargets; n++)
        attack(world, u, first, scale, false, { delay: 2 * n });
    }
  }
  if (standard) {
    closeMelee(pursuits);
    flushImmediate(world);
  }
  for (const u of all) if (!u.engineFixed && !u.kind && !u.rooted && !u.waiting) forcedMove(u, tick);
  deaths(all, world);
  if (world.pendingChildren?.length) all.push(...world.pendingChildren.splice(0));
  for (const u of spawn) all.push(inheritCredit({ ...u, id: ++world.serial }, u));
  if (separate(world, aims, (space) => {
    for (const { u, candidates, drop, hunt } of blinks) {
      if (hunt) {
        if (live(u) && live(hunt) && !hardControlled(u) && !u.engineFixed && !(u.bound > tick) &&
            blinkBeside(world, u, space, hunt, u.hunt.radius)) {
          turn(u, hunt.x);
          u.enginePose = { clip: 'Skill_End', start: tick, until: tick + u.hunt.recovery, loop: false };
        } else {
          u.enginePose = null;
          u.huntTarget = null;
        }
        continue;
      }
      if (u.hp <= 0 || u.dead || u.waiting || u.engineFixed || u.bound > tick || (!drop && !ready(u, tick))) continue;
      const reach = drop ? u.casting.outer : recruitReach(u, true);
      const byDistance = nearest(u);
      const ordered = candidates.filter((v) => v.hp > 0 && !v.dead && !v.waiting && v.visible && !v.hidden &&
        !v.invulnerable && !v.engineImmune && !untargetable(v) && dist2(u, v) <= reach ** 2)
        .sort((a, b) => Number(followsFocus(u, b, tick)) - Number(followsFocus(u, a, tick)) ||
          threat(b) - threat(a) || byDistance(a, b));
      if (drop && ordered.some((v) => dist2(u, v) <= u.casting.inner ** 2)) continue;
      const target = ordered.find((v) => blinkBeside(world, u, space, v, reach));
      if (!target) continue;
      begin(u, tick, target);
      startRecruit(world, u, target, bins[cell(u)]);
      u.targetId = target.id;
    }
  })) {
    deaths(all, world);
    if (world.pendingChildren?.length) all.push(...world.pendingChildren.splice(0));
  }
  // Movement can bring either endpoint into range after target selection.
  for (const u of all) if (u.family === '1040' && u.pulseOnly && !u.waiting && u.hp > 0) dropBomb(u);
}
