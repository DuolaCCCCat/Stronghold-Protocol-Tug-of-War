import { firstDue } from './firstContact.js';
import { aimBonus } from '../../shared/rb_rules.js';
import { sixthTick } from './sixth.js';
import { applyElement } from './element.js';
import { canReceiveHealing, groundContact, dist2, local, untargetable } from './traits.js';
import {
  advanceAreas, advanceDots, blast, childTick, chill, disabled, healBy, hurt, live,
  hardControlled, stopChannel, stun, summon,
} from './expansionEffects.js';
import { phaseTick } from './expansionPhases.js';

function pose(w, u, clip, duration, loop = true) {
  u.leaderPose = { clip, start: w.tick, until: w.tick + duration, loop };
}
function due(w, u, key, first, cd) {
  if (w.tick < (u.clocks[key] ?? firstDue(u, first))) return false;
  u.clocks[key] = w.tick + cd;
  return true;
}
function aid(w, u, allies) {
  const s = u.adapted.skills.RangeHeal;
  const patients = allies.filter((v) => canReceiveHealing(v, w.tick) && dist2(u, v) <= s.range_radius ** 2 &&
    (v.hp < v.maxHp || (v.nativeAmmo || v.castUntil > w.tick) && v.rounds < v.ammoMax));
  if (!patients.length || !due(w, u, 'aid', s.first, s.cd)) return;
  pose(w, u, 'Skill', 6, false);
  const targets = patients.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id).slice(0, s.max_target);
  const { caretakerAidShare } = w.c.sim;
  // [ASSUMED] Share healing between wounded recipients only. Ammo is per target.
  const wounded = targets.filter((v) => v.hp < v.maxHp).length;
  for (const v of targets) {
    const raw = u.atk * s.heal_scale;
    const share = caretakerAidShare == null ? 1 : caretakerAidShare / Math.max(1, wounded);
    healBy(w, u, v, raw * share);
    if (v.nativeAmmo || v.casting?.ammo && v.castUntil > w.tick && v.rounds > 0)
      v.rounds = Math.min(v.ammoMax, v.rounds + s.sp);
  }
}

function magazines(w, u) {
  const t = w.tick, f = u.family, { skills: s, b } = u.adapted;
  if (f === '1216') {
    u.range = u.rounds ? u.origin.range : 0.9 + aimBonus(u);
    u.targetMask = u.rounds ? 'ALL' : 'GROUND';
    u.attackClip = u.rounds ? 'Attack_A' : 'Attack_B';
    return;
  }
  if (f === '2026' || f === '10088') {
    if (u.rounds) {
      if (u.reloadEnd) u.leaderPose = null;
      u.reloadEnd = 0;
      return;
    }
    if (disabled(u)) {
      if (f === '2026' && u.reloadEnd) stun(u, b['Stun.stun'] * 10);
      if (u.reloadEnd) u.leaderPose = null;
      u.reloadEnd = 0;
      return;
    }
    // [ASSUMED] Carmen's reload is shortened to one RB recovery cycle.
    if (!u.reloadEnd) {
      u.reloadEnd = t + (f === '2026' ? 35 : s.AddBullet.duration * 10);
      pose(w, u, f === '2026' ? 'Skill' : 'Skill_Loop', u.reloadEnd - t);
    }
    if (t >= u.reloadEnd) {
      u.rounds = u.ammoMax;
      u.reloadEnd = u.cd = 0;
    }
  }
  if (disabled(u) || !u.rounds) return;
  if (f === '1217' && due(w, u, 'car', s.BornCar.first, s.BornCar.cd) && summon(w, u)) {
    u.rounds--;
    pose(w, u, 'Skill', 5, false);
  }
  if (f === '10087' && u.layers < b['SkillTrigger.max_stack_cnt'] &&
      due(w, u, 'enhance', 60, b['SkillTrigger.interval'] * 10)) {
    u.rounds--;
    u.layers++;
    u.atk = Math.round(u.origin.atk * (1 + u.layers * s.ForeverEnhance.atk_add));
    u.speed = u.origin.speed + u.layers * s.ForeverEnhance.move_speed_add;
    pose(w, u, 'Skill', 4, false);
  }
}

// Only Viviana can retarget. Keep the original point and clock even if
// there are no valid opponents for several ticks in the middle of a cast.
function channel(w, u, target, enemies) {
  const f = u.family, t = w.tick, { skills, rawAtk } = u.adapted;
  const viviana = u.unitId === 'enemy_1184_cadkgt_3';
  const key = { 1128: 'ChargeAttack', 1184: 'ChargeAttack', 1154: 'Spear', 1300: 'Guide', 1417: 'RockYou', 10210: 'LockDamage' }[f];
  const s = skills[key];
  if (!u.channel && target && !disabled(u) && due(w, u, key, s.first, s.cd)) {
    const ticks = (s.duration && f !== '1300' ? s.duration : s.anim_duration ?? s.hit_duration ?? 6) * 10;
    u.channel = { id: target.id, start: t, end: t + ticks, x: target.x, y: target.y, r: s.range_radius ?? 0.8 };
    pose(w, u, f === '1128' ? 'Skill' : f === '10210' ? 'Skill_2_Loop' : 'Skill_Loop', ticks);
    if (f === '1184') {
      u.revealUntil = t + ticks;
      u.visible = true;
    }
    w.onNativeFx?.('telegraph', { channel: true, x: target.x, y: target.y, r: u.channel.r, dur: ticks / 10 }, u.id);
  }
  const c = u.channel;
  if (!c) return;
  const v = viviana ? target ?? c : enemies.find((x) => x.id === c.id);
  const interrupted = viviana ? hardControlled(u) : disabled(u);
  if (interrupted || (!v && f !== '1154')) {
    stopChannel(u, t);
    return;
  }
  if (viviana) {
    c.id = target?.id ?? null;
    c.aimX = v.x;
    c.aimY = v.y;
    if (v.x !== u.x) u.facing = v.x < u.x ? -1 : 1;
  }
  const age = t - c.start;
  if (f === '1154' && age && age % 5 === 0) {
    const victim = enemies.filter((x) => Math.abs(x.x - c.x) + Math.abs(x.y - c.y) <= 1.55)
      .sort((x, y) => (x.gauges?.neural || 0) - (y.gauges?.neural || 0) || x.id - y.id)[0];
    if (victim) {
      hurt(w, u, victim, s.atk_scale);
      applyElement(w, victim, 'neural', u.atk * s.ep_damage_ratio, u);
      w.onLaunch?.(u, victim, 'skill');
    }
  }
  if (age && age % 10 === 0 && f === '1417') {
    hurt(w, u, v, s.dot_value / rawAtk, 'ARTS');
    applyElement(w, v, 'burn', u.atk * s.dot_ep_value / rawAtk, u);
    w.onLaunch?.(u, v, 'skill');
  }
  if (age && age % 10 === 0 && f === '10210') {
    hurt(w, u, v, s.atk_scale, 'ARTS');
    u.layers = Math.min(u.layers + 1, 10);
    u.atk = Math.round(u.origin.atk * (1 + u.layers * 0.05));
    v.stolenUntil = t + 30;
    w.onLaunch?.(u, v, 'skill');
  }
  if (t < c.end) return;
  u.channel = null;
  if (f === '1184') blast(w, u, v, s.range_radius, s.atk_scale, 'ARTS');
  if (f === '1128' || f === '1300') {
    hurt(w, u, v, s.atk_scale, 'ARTS');
    w.onLaunch?.(u, v, 'skill');
    if (f === '1128') v.polarity = -(v.polarity || 1);
    else u.quickEnd = t + 10 * s.duration;
  }
}

function alliesAndAuras(w, u, allies, enemies) {
  const f = u.family, t = w.tick, { b, skills: s } = u.adapted;
  if (f === '10089' && !disabled(u)) aid(w, u, allies);
  if (f === '2114' || f === '2115') {
    const team = f === '2114' ? ['2110', '2112'] : ['2111', '2113'];
    const group = allies.filter((v) => team.includes(v.family));
    u.partnerGuard = group.length ? b['GlobalDyBuff.damage_resistance'] : 0;
    const patient = [u, ...group].filter((v) => v.hp < v.maxHp || v.stun || v.cold)
      .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id)[0];
    if (patient && !disabled(u) && due(w, u, 'aid', s.FirstAid.first, s.FirstAid.cd)) {
      patient.stun = patient.frozen = patient.cold = patient.slow = patient.bound = patient.defDown = 0;
      healBy(w, u, patient, u.atk * s.FirstAid.heal_scale);
      pose(w, u, 'B_Skill', 6, false);
    }
  }
  if (f === '2037') for (const v of enemies) {
    if (dist2(u, v) <= u.range ** 2) v.fieldSlow = Math.max(v.fieldSlow || 0, u.phase === 1 ? 60 : 80);
  }
  if (f === '2008' || f === '1157') for (const v of enemies) {
    if (f === '2008' ? dist2(u, v) <= 36 : local(u, v)) {
      v.armorPenalty = Math.max(v.armorPenalty || 0, f === '2008' ? 0.5 : 0.2);
      if (f === '2008') v.tomb = true;
      if (f === '1157' && t <= u.rainEnd && u.rainEnd - t < 10 * b['poison.duration'] &&
          (u.rainEnd - t) % 10 === 0 && dist2(u, v) <= u.rain.radius ** 2)
        hurt(w, u, v, b['poison.damage'] / u.adapted.rawAtk, 'TRUE');
    }
  }
  if (f === '1144') for (const v of allies) {
    if (['1145', '1146'].includes(v.family)) v.speed = b['AirSupSpeedUp.move_speed'];
  }
}

function passive(w, u, enemies) {
  const t = w.tick, f = u.family, { b } = u.adapted, base = u.origin;
  const low = u.hp * 2 <= u.maxHp;
  if (f === '1113' && low) u.atk = Math.round(base.atk * (1 + b['atkup.atk']));
  if (f === '1144' && low && !u.defender) u.defender = summon(w, u, 1);
  if (f === '1171' && u.air && (u.stun || u.frozen || u.engineStun)) {
    u.air = false;
    u.moveClip = 'Move02';
    u.idleClip = 'Idle02';
    u.attackClip = 'Attack02';
  }
  if (f === '1264' || f === '1274') {
    const raging = f === '1274' ? low || u.raging : t < u.rageEnd;
    u.raging = !!raging;
    u.speed = base.speed * (raging ? 1 + b['Rage.move_speed'] : 1);
    if (raging) {
      u.haste += b['Rage.attack_speed'];
      if (f === '1274') u.stun = u.frozen = u.bound = u.slow = 0;
    }
  }
  if (f === '2043') u.speed = t < u.dashEnd ? 4 * base.speed : base.speed;
  if (f === '10193')
    u.speed = base.speed * (t < u.alertUntil ? 1 + b['WarningTalent.move_speed'] : 1);
  if (f === '1395') {
    u.engineStealth = !!w.pollution?.some((p) => dist2(u, p) <= p.radius ** 2);
  }
  if (f === '10103') {
    u.awake = u.contactTick !== null && (t - u.contactTick + 1) / 10 + u.layers >= 50;
    if (u.awake) {
      u.moveClip = 'Move_B';
      u.idleClip = 'Idle_B';
      u.speed = base.speed * b['Wake2Sleep.move_speed'];
    }
  }
  if (f === '2022') {
    if (!u.holdEnd && enemies.some((v) => v.visible && dist2(u, v) <= u.range ** 2))
      u.holdEnd = t + b['Attack.duration'] * 10;
    u.speed = t < u.holdEnd ? 0 : base.speed;
    u.def = t < u.holdEnd ? Math.round(base.def * 1.6) : base.def;
  }
  if (f === '10210') {
    u.def = u.barrier ? Math.round(base.def * 1.2) : base.def;
    u.res = u.barrier ? Math.max(0, base.res - 20) : base.res;
  }
  if (f === '7002' && u.retaliate?.length) {
    for (const id of u.retaliate) {
      const v = enemies.find((x) => x.id === id);
      if (v && local(u, v)) hurt(w, u, v, 0.55, 'ARTS');
    }
    u.retaliate.length = 0;
  }
  if (f === '1300' && t < u.quickEnd) u.haste += 100;
  if (['1309', '1163', '2110', '2111', '2112', '18005', '1580', '7012'].includes(f)) {
    const contact = enemies.find((v) => groundContact(u, v, false));
    u.inContact = !!contact;
    if (f === '1309') {
      if (u.moving && t % 4 === 0) u.chargeSpeed = Math.min(2, (u.chargeSpeed || 0) + 0.25);
      u.speed = base.speed + (u.chargeSpeed || 0);
    }
    if (contact && (f === '1163' || f === '1309') && u.crashed !== contact.id) {
      u.crashed = contact.id;
      hurt(w, u, contact, f === '1163' ? b['Crash.atk_scale'] : 0.5 * u.speed);
    }
    if (contact && (f === '2110' || f === '2111')) {
      const scale = b[t <= u.brotherUntil ? '1.lb_damage_scale' : '1.damage_scale'];
      u.exposure = contact.exposure = scale;
    }
    if (f === '2112') {
      const skill = u.adapted.skills.WindMove;
      if (contact?.visible && !disabled(u) && due(w, u, 'spin', skill.first, skill.cd)) {
        u.spinStart = t;
        u.spinEnd = t + (t <= u.brotherUntil ? skill.lb_duration : skill.duration) * 10;
        u.spinOrigin = u.x;
        u.hold = false;
      }
      u.speed = base.speed * (t < u.spinEnd ? 1 + skill.move_speed : 1);
      if (t < u.spinEnd && !disabled(u) && (t - u.spinStart + 1) % (10 * b['WindDamage.interval']) === 0)
        blast(w, u, u, b['WindDamage.range_radius'], b['WindDamage.atk_scale']);
    }
    if (f === '18005') {
      if (t % 10 === 0) u.layers = Math.min(25, Math.max(0, u.layers + (contact ? 1 : -1)));
      u.atk = Math.round(base.atk * (0.75 + u.layers * 0.05));
      u.def = Math.round(base.def * (1.5 - u.layers * 0.04));
      u.res = Math.max(0, base.res + 12 - u.layers);
      u.haste += 10 * u.layers;
    }
  }
}

export function stepExpansion(w, nearby) {
  const t = w.tick;
  for (const u of w.all) {
    if (u.fieldHaste || u.fieldSlow || u.exposure > 1 || u.tomb || u.rum || u.armorPenalty) {
      u.fieldHaste = u.fieldSlow = u.armorPenalty = 0;
      u.tomb = u.rum = false;
      u.exposure = 1;
    }
    if (u.armorEnd && t >= u.armorEnd) {
      u.def -= u.adapted.armor.def;
      u.res -= u.adapted.armor.res;
      u.armorEnd = 0;
    }
    if (u.parentId && (u.family === '1145' || u.family === '1146')) u.speed = u.flightSpeed;
    if (['2110', '2111', '2112'].includes(u.family)) {
      const partner = u.family === '2111' ? '2115' : '2114';
      u.brotherUntil = nearby(u).some((v) => live(v) && v.family === partner && v.side === u.side && local(u, v))
        ? t : 0;
    }
    if (live(u)) advanceDots(w, u);
  }
  advanceAreas(w);
  for (const u of w.all) {
    if (!live(u)) continue;
    if (u.lift) continue;
    if (u.parentId) childTick(w, u, nearby(u));
    if (u.laneEffect && u.contactTick != null) {
      if (u.sprintSpeed != null && t >= u.contactTick + 10) {
        u.speed = u.sprintSpeed;
        delete u.sprintSpeed;
      }
    }
    if (!u.adapted) continue;
    const f = u.family, s = u.adapted.skills;
    const enemies = [], allies = [];
    const aid = ['10089', '2114', '2115', '1144', '1514', '1547'].includes(f);
    let target, best = Infinity;
    for (const v of nearby(u)) {
      if (v.side === u.side) {
        if (aid && local(u, v) && live(v)) allies.push(v);
        continue;
      }
      const d = dist2(u, v);
      if (d > 49 || !live(v) || untargetable(v)) continue;
      enemies.push(v);
      if (d > best || !v.visible || (v.air && u.targetMask === 'GROUND') ||
          (f === '1184' && (v.recoverEnd > t || v.invulnerable || v.engineImmune || v.recover || v.lotus))) continue;
      if (d <= (u.range + (f === '2126' ? v.radius : 0)) ** 2 && (d < best || v.id < target.id)) {
        target = v;
        best = d;
      }
    }
    if (u.sixth || f === '1104') sixthTick(w, u, enemies, due, pose);
    if (u.nativeAmmo) magazines(w, u);
    passive(w, u, enemies);
    alliesAndAuras(w, u, allies, enemies);
    if (['1128', '1184', '1154', '1300', '1417', '10210'].includes(f)) channel(w, u, target, enemies);
    if (f === '10077' && !disabled(u) && due(w, u, 'spawn', s.Spawn.first, s.Spawn.cd) && summon(w, u))
      pose(w, u, 'Skill', 5, false);
    if (f === '2007' && target && !disabled(u) && due(w, u, 'ice', s.IceBurst.first, s.IceBurst.cd)) {
      for (const v of enemies) if (dist2(u, v) <= u.range ** 2) {
        hurt(w, u, v, s.IceBurst.atk_scale * (v.frozen ? 2 : 1), 'ARTS');
        chill(v, s.IceBurst.freeze);
      }
      w.onNativeFx?.('explode', { x: u.x, y: u.y, r: u.range }, u.id);
    }
    if (f === '2008' && due(w, u, 'shield', s.refreshshield.first, s.refreshshield.cd))
      u.barrier = Math.round(u.maxHp * s.refreshshield.hp_ratio);
    if (f === '7070' && !disabled(u)) {
      if (enemies.some((v) => dist2(u, v) <= 6.25) && due(w, u, 'echo', 100, u.hp * 2 <= u.maxHp ? 50 : 100)) {
        u.echoStart = t;
        pose(w, u, 'Skill_1', 8, false);
      }
      if ([0, 3, 6].includes(t - u.echoStart)) blast(w, u, u, s.EchoStrike.range_radius, s.EchoStrike.atk_scale);
    }
    phaseTick(w, u, enemies, allies, target, due, pose);
  }
}
