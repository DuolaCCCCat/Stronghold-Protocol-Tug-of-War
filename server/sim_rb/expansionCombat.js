import { BOMB_RELOAD_TICKS } from '../../shared/rb_rules.js';
import { firstDue } from './firstContact.js';
import { rollKey } from './standardOrder.js';
import { releaseSixth, landSixth } from './sixth.js';
import { applyElement } from './element.js';
import { damage, dist2, groundContact, local } from './traits.js';
import { area, chill, direction, healBy, live, poison, stun, summon } from './expansionEffects.js';

// Mutable counters belong to each spawn, never the shared skill blackboards.
export function initExpansion(w, u) {
  const f = u.family, b = u.adapted.b;
  u.entry = w.tick;
  u.phase = 1;
  u.origin = { atk: u.atk, def: u.def, res: u.res, speed: u.speed, range: u.range };
  u.turns = u.layers = u.thresholds = 0;
  u.clocks = {};
  u.dodgeSeed = (rollKey(u) * 2654435761) >>> 0;
  if (f === '10044') u.speed *= 1.6;
  if (f === '2141') {
    u.atk = Math.round(u.atk * (1 + b['Advance.atk']));
    u.immunities = { ...u.immunities, stun: true, frozen: true, fear: true };
  }
  if (f === '7070') {
    u.def += Math.round(u.def * 0.45);
    u.res += b['CatchRes.res_cnt'] * b['CatchRes.magic_resistance'];
  }
  if (f === '2080') u.chargesHeld = 2;
}

// [ASSUMED] A unit-local replayable stream, as for the existing shield leaders.
function avoid(u, probability) {
  u.dodgeSeed = (Math.imul(u.dodgeSeed ?? u.id, 1664525) + 1013904223) >>> 0;
  return u.dodgeSeed / 4294967296 < probability;
}
export function mitigation(v, source, type) {
  const f = v.family, t = v.operatorTick || 0;
  if (type !== 'PHYSICAL' && type !== 'ARTS') return 1;
  if (type === 'PHYSICAL' && (t < v.evadeEnd || (v.rum && avoid(v, 0.8)))) return null;
  const contact = source && groundContact(v, source);
  const b = v.adapted?.b;
  if (b && !contact && (f === '2126' || f === '10161') && avoid(v, b['MasterBlcok.prob'] ?? 0.5)) return null;
  let k = v.exposure || 1;
  if (v.markedBy === source?.id && t < v.markEnd) k *= 2;
  if (v.coreGuard) k *= 0.35;
  if (v.rebornGuard) k *= 1 - v.rebornGuard;
  if (v.dogModule && !v.stun && !v.advanced) k *= 1 - (v.stress || 0) * 0.05;
  if (!b) return k;
  if (v.sixth && !v.inContact && (f === '1409' || f === '7023')) k *= f === '1409' ? 0.6 : 0.5;
  if ((f === '1307' || f === '6032') && source && (source.x - v.x) * (v.shieldFacing || v.facing || direction(v)) >= 0)
    k *= 1 - (b['Weakness.damage_resistance'] ?? b['DirShield.damage_resistance']);
  if (f === '7012' && v.phase === 1 && !v.inContact) k *= 1 - b['SDamageScale.damage_resistance'];
  if (f === '10103' && !v.awake) k *= 1 - b['Sleep2Wake.damage_resistance'];
  if (f === '7054' && t < v.bloomEnd) k *= 1 - b['Blooming.damage_resistance'];
  if (f === '1547' && v.phase === 2) k *= 0.6;
  // [ASSUMED] Mounted only. True and elemental damage bypass mitigation above.
  if (f === '2038' && v.mounted) k *= 0.75;
  if (f === '1571' && v.furious) k *= v.phase === 1 ? 0.5 : 0.4;
  if (f === '1557') k *= 1 - b['Strong.damage_resistance_max'] * 0.5 * v.hp / v.maxHp;
  if (f === '2080') k *= 1 - Math.min(0.45, v.chargesHeld * b['Resistance.damage_resistance']);
  if (v.partnerGuard) k *= 1 - v.partnerGuard;
  return k;
}

export function takeBarrier(v, amount, type) {
  if (!(v.barrier > 0) || type === 'TRUE' || type === 'ELEMENT') return amount;
  const lost = Math.min(amount, v.barrier);
  v.barrier -= lost;
  if (v.family === '10210' && amount >= v.adapted.b['Shiled.max_damage'] * v.maxHp / v.adapted.rawHp) v.barrier = 0;
  return amount - lost;
}

// Reactions that can themselves cause damage are queued, avoiding reflection recursion.
export function hurtExpansion(v, source, amount, type) {
  const f = v.family, t = v.operatorTick || 0, b = v.adapted.b;
  if (v.sixth && amount > 0) {
    if (f === '2032' || f === '2125') v.received = (v.received || 0) + 1;
    if (f === '1075') v.awake = true;
    if (f === '1363' && source && !source.kind && source.hp > 0 && !source.immuneDebuffs && dist2(v, source) <= 36) {
      source.slowAttackUntil = t + 50;
      source.raidAttackSpeed = -40;
    }
  }
  if (f === '1259' && !v.evadeEnd && v.hp < v.maxHp * b['Evade.hp_ratio']) v.evadeEnd = t + 10 * b['Evade.duration'];
  if (f === '1264' && !v.rageEnd) v.rageEnd = t + 10 * b['Rage.duration'];
  if (f === '1332') {
    const n = Math.min(++v.layers, b['passive.max_stack_cnt']);
    v.def = Math.round(v.origin.def * (1 - n / b['passive.max_stack_cnt']));
    v.res = Math.max(0, v.origin.res - n);
  }
  if (f === '2043' && !(t < v.dashReady)) {
    v.dashEnd = t + b['SpeedUp.duration'] * 10;
    v.dashReady = t + b['SpeedUp.cooldown'] * 10;
  }
  if (f === '10103') v.layers++;
  if (f === '10185' && ['ARTS', 'ELEMENT'].includes(type) && !(v.stun > 0)) {
    v.weakness = (v.weakness || 0) + amount;
    if (v.weakness >= b['TotalAttack.weak_max'] * v.maxHp / v.adapted.rawHp) {
      stun(v, b['TotalAttack.fall_duration'] * 10);
      v.weakness = 0;
    }
  }
  if (f === '2141' && !v.air && !(t < v.landReady)) {
    v.flyEnd = t + b['Down.duration'] * 10;
    v.landReady = v.flyEnd + 50;
  }
  if (f === '2134' && !(t < v.warpReady)) {
    const skill = v.adapted.skills.Blink;
    v.warp = { x: v.x - direction(v) * skill.dist, y: v.y };
    v.warpReady = t + skill.cd;
  }
  if (f === '1157' && amount > 0 && !(t < v.rainReady)) {
    v.rainEnd = t + 10 * b['poison.duration'];
    v.rainReady = v.rainEnd + v.rain.rest;
  }
  if (!source?.id || source.kind || source.side === v.side || !local(v, source)) return;
  if (f === '2038') chill(source, v.hp * 2 < v.maxHp ? 4 : 2);
  if (f === '7002' && source.family !== '7002') (v.retaliate ??= []).push(source.id);
  if (f === '1571' && !v.adapted.skills.ThrowStone.range) {
    v.attackers ??= {};
    v.attackers[source.id] = (v.attackers[source.id] || 0) + amount;
  }
  if (['1588', '10193', '7005', '7015', '1571'].includes(f)) {
    v.alertTarget = source.id;
    v.alertUntil = t + (b['TraceTime.duration'] || 5) * 10;
  }
  if (f === '6032' && (source.x - v.x) * (v.shieldFacing || direction(v)) >= 0) v.layers++;
}

export function releaseExpansion(w, a, u, v) {
  const f = u.family, p = a.payload, t = w.tick;
  p.family = f;
  p.sourceId = u.id;
  if (u.supplyTick === t) p.element = ['apoptosis', 0.1];
  if (u.minion) {
    if (u.dogModule) {
      if (u.advanced) {
        a.scale += u.runBonus || 0;
        u.runBonus = 0;
      } else {
        p.element = ['erosion', u.dogModule['water.attack@ep_damage_ratio']];
        u.focusHits = u.focusTarget === v.id && t < u.focusEnd
          ? Math.min(u.dogModule['focus.attack@max_stack_cnt'], u.focusHits + 1) : 1;
        u.focusEnd = t + u.dogModule['focus.attack@duration'] * 10;
        u.focusTarget = v.id;
      }
    }
    if (f === '2033' && ++u.turns % 3 === 0) {
      const parent = w.all.find((actor) => actor.id === u.parentId && live(actor) && local(actor, u));
      if (parent) summon(w, parent, 0, u);
    }
    if (f === '1160' && ++u.turns % 4 === 0) p.stun = 70;
    if (f === '1581') p.splash = 0.3;
    if (f === '1360') p.drain = 2.2;
    if (f === '2024') p.element = ['erosion', 0.6];
    if (f === '2137') p.element = ['rampage', 0.3];
    return;
  }
  const { b, skills: s } = u.adapted;
  // A single attack can release multiple payloads. Only its first consumes the opener.
  const newShot = !a.followup && u.countedShot !== u.shot;
  const opening = newShot && u.turns === 0;
  if (newShot) {
    u.countedShot = u.shot;
    u.turns++;
  }
  if ((f === '1066' || f === '1193') && (v.frozen || v.engineFrozen))
    a.scale *= b['atkup.atk_scale'] ?? b['atkup.enemy_krgbsk_t[frozen].atk_scale'];
  if (f === '1143' && !u.spentLauncher) {
    u.spentLauncher = true;
    a.kind = 'bomb';
    a.area = true;
    a.fxKind = 'grenade';
    a.scale *= b['Combat.attack@atk_scale'];
    Object.assign(u, { speed: u.origin.speed * (1 + b['MoveSpeedUp.move_speed']), range: 0.8,
      attackClip: 'Attack_B', idleClip: 'Idle_B', moveClip: 'Move_B', attackSeconds: 1, melee: true, fxKind: 'smash' });
  }
  if (u.sixth) releaseSixth(w, a, u, v, opening);
  if (b['yinyang.dynamic'] && u.polarity && v.polarity) {
    const same = u.polarity === v.polarity;
    a.scale *= b[same ? 'yinyang.buff_yinyang[same].atk_scale' : 'yinyang.buff_yinyang[diff].atk_scale'];
    if (!same && f === '1129') a.scale *= b['atkup.atk_scale'];
  }
  if (f === '1114') p.drain = b['vampire.heal_scale'];
  if (f === '2141' && u.air) {
    a.area = true;
    a.scale *= s.Boom.atk_scale;
  }
  if (f === '1192' && u.turns % (s.coldattack.cost + 1) === 0) p.chill = s.coldattack.freeze;
  if (f === '2007') p.chill = b['attackfreeze.freeze'];
  if (f === '2014' || (f === '2015' && u.inherited)) p.chill = b['combat.attack@freeze'];
  if ((f === '2015' || (f === '2014' && u.inherited)) && (v.frozen || v.engineFrozen)) a.scale *= b['damagescaletofrozen.atk_scale'];
  if (f === '2038' && (v.frozen || v.engineFrozen)) a.scale *= b['DamageScaleToFrozen.atk_scale'];
  if (f === '1216' && u.rounds > 0) {
    u.rounds--;
    a.scale *= b['shotbuff.attack@headshot_atk_scale'];
    a.area = true;
  }
  if (f === '1216' && a.kind !== 'none' && !a.area) a.cancel = true;
  if (f === '1217' && groundContact(u, v, false)) a.scale *= b['shotbuff.attack@combat_atk_scale'];
  if ((f === '2026' || f === '10088') && !u.rounds) a.cancel = true;
  if (f === '2026' && u.rounds > 0) {
    u.rounds--;
    a.scale *= s.Fire.atk_scale;
  }
  if (f === '10088' && u.rounds > 0) u.rounds--;
  if (f === '1278' && u.reckoningEnd > t) {
    p.damageType = 'ARTS';
    a.fxKind = 'runeArrow';
  }
  if (f === '1309') {
    a.scale += u.chargeSpeed || 0;
    u.chargeSpeed = 0;
  }
  if (f === '1349' && opening) {
    summon(w, u, 0, v);
    a.scale *= s.SummonAttack.atk_scale;
  }
  if (f === '1144' && opening) summon(w, u);
  if (f === '10044' && !u.spent) {
    u.spent = true;
    u.spentShot = u.shot;
    u.speed = u.origin.speed;
    a.scale *= s.BlockedBoom.blockee_atk_scale;
    area(w, u, 'rum', v, 1.6, s.BlockedBoom.fixed_duration * 10);
    u.attackClip = 'B_Attack';
    u.moveClip = 'B_Move';
    u.idleClip = 'B_Idle';
  }
  if (f === '1070' && !u.bombed) {
    a.fxKind = 'droneBomb';
    Object.assign(u, { bombed: true, bombShot: u.shot, form: 'bombed', bombReadyAt: t + BOMB_RELOAD_TICKS,
      idleClip: 'Idle_2', moveClip: 'Move_Loop_2', attackClip: 'Idle_2' });
    p.coldBomb = s.bomb.freeze;
  }
  if ((f === '1508' || f === '2006') && t >= (u.criticalAt ?? firstDue(u, s.CriticalHit.first))) {
    u.criticalAt = t + s.CriticalHit.cd;
    a.scale *= s.CriticalHit.atk_scale;
    if (f === '2006') p.damageType = 'ARTS';
    a.fxKind = f === '2006' ? 'runeArrow' : 'charged';
  }
  if (f === '1154') p.element = ['neural', b['epdamage.attack@ep_damage_ratio']];
  if (f === '1233') p.element = ['neural', b['EpDamage.ep_damage_ratio']];
  if (f === '10103') p.element = ['neural', b['Wake2Sleep.attack@ep_damage_ratio']];
  if (f === '2037') {
    // [ASSUMED] All five projectiles can converge on one target.
    a.scale *= 0.5;
    p.element = ['erosion', b['Attack.attack@ep_damage_ratio']];
  }
  if (f === '2071') p.element = ['apoptosis', b['1.attack@ep_damage_ratio']];
  if (f === '2080' && u.phase > 1) p.element = ['apoptosis', b['M2ChargeAttack.attack@ep_damage_ratio']];
  if (f === '2075') {
    p.element = ['apoptosis', b['EpDamage.attack@ep_damage_ratio']];
    if (u.turns >= s.PowerAttack.cost + 1) {
      u.turns = 0;
      a.scale *= s.PowerAttack.atk_scale;
      a.fxKind = 'smash';
      p.refresh = true;
    }
  }
  if (f === '2134') p.element = ['rampage', b['epAttack.attack@ep_damage_ratio']];
  if (f === '1557' && u.phase === 3) a.scale *= b['P3Passive.attack@atk_scale'];
  if (f === '1557' && u.phase === 1 && u.turns % (s.PowerAttack.cost + 1) === 0) {
    a.scale *= s.PowerAttack.atk_scale;
    p.strip = true;
  }
  if (f === '1547' && u.phase === 2) {
    p.badBlood = true;
    p.drain = 0.25;
  }
  if (f === '1580') {
    if (u.phase > 1) p.splash = b['MoveCheck.attack@atk_scale_splash'];
    else if (!a.followup) u.layers = 0;
  }
  if (f === '18005' && u.turns % (s.StunCombat.cost + 1) === 0) p.stun = s.StunCombat.stun * 10;
}

export function landExpansion(w, a, v, source, lost) {
  const p = a.payload, f = p.family, t = w.tick;
  if (p.sixth) landSixth(w, p, v);
  if (p.drain && source?.hp > 0 && lost > 0) {
    healBy(w, source, source, lost * p.drain);
  }
  if (p.element) applyElement(w, v, p.element[0], p.atk * p.element[1], p);
  if (p.chill) chill(v, p.chill);
  if (p.stun) stun(v, p.stun);
  if (p.coldBomb) {
    chill(v, p.coldBomb);
    for (const other of w.all) if (other !== v && live(other) && other.side !== p.side && dist2(v, other) <= 2.25) {
      damage(p, other, w.c, 1);
      chill(other, p.coldBomb);
    }
  }
  if (p.splash) for (const other of w.all)
    if (other !== v && live(other) && other.side !== p.side && dist2(v, other) <= 1.44)
      damage(p, other, w.c, p.splash);
  if (f === '10122') area(w, p, 'fire', v, 1, 30, 0.35);
  if (f === '2023' && source && lost > 0) summon(w, source, 0, v);
  if (f === '1145') for (const other of w.all) {
    if (!live(other) || other.immuneDebuffs || other.side === p.side || dist2(v, other) > 1.44) continue;
    other.defCut = Math.max(other.defDown ? other.defCut : 0, 0.5);
    other.defDown = Math.max(other.defDown || 0, 50);
  }
  if (p.refresh && v.hp <= 0 && source?.hp > 0) {
    const skill = source.adapted.skills.PowerAttack;
    source.turns = skill.cost;
    if (skill.refreshAttack) source.cd = 0;
  }
  if (v.kind || v.immuneDebuffs) return;
  if (p.badBlood && source) poison(w, source, v, 'blood', p.atk * 0.25, 50);
  if (f === '1546' || p.strip || f === '2150') {
    v.defCut = Math.min(0.8, (v.defDown ? v.defCut : 0) + (f === '2150' ? 0.1 : 0.15));
    v.defDown = 60;
  }
  if (f === '1571') {
    v.markedBy = a.source;
    v.markEnd = t + 200;
  }
}
