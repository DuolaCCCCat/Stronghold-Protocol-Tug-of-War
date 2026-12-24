import { firstDue } from './firstContact.js';
import { rollKey } from './standardOrder.js';
import { aimBonus, MAX_UNIT_RANGE } from '../../shared/rb_rules.js';
import { reviveSixth, leaveSixth } from './sixth.js';
import { dist2, local, restore, untargetable } from './traits.js';
import { startRaid } from './cadejo.js';
import { area, blast, direction, disabled, hurt, live, nearest, poison, stun, summon } from './expansionEffects.js';

// [ASSUMED] Condense long map transitions into short recovery windows. Fractional
// life budgets are relative to the calibrated unit, not the raw raid boss.
const revivals = {
  1514: [0.5], 1546: [0.75], 1547: [0.75], 1571: [0.65], 1580: [1.4], 2037: [0.75],
  2038: [0.75], 2080: [0.35, 0.25], 2150: [0.5, 0.65], 7012: [0.8],
};
function form(u, prefix) {
  u.idleClip = prefix + '_Idle';
  u.moveClip = prefix + '_Move';
  u.attackClip = prefix + '_Attack';
}
const opponents = (w, u) => w.all.filter((v) => live(v) && v.side !== u.side && !untargetable(v) && local(u, v));
function dust(w, u) {
  const { b, skills, rawAtk } = u.adapted;
  const step = u.phase === 1 ? b['poison_trigger_giver.hp_ratio'] : b['reborn.smephi_t[poison].hp_ratio'];
  while ((u.thresholds + 1) * step <= 1 - Math.max(0, u.hp) / u.maxHp + 1e-8) {
    u.thresholds++;
    // [ASSUMED] In standard, five stacks together equal the former single
    // layer. A burst through several thresholds must not poison the next wave.
    const power = u.atk * (u.adapted.dustScale ?? 1) * skills.Poison.damage * 2 / rawAtk;
    for (const v of opponents(w, u))
      poison(w, u, v, 'dust', u.standard ? power / 5 : power, u.standard ? 80 : 300);
  }
}

export function changePhase(w, u) {
  const f = u.family, t = w.tick;
  if (f === '1514') dust(w, u);
  if (u.sixth || f === '1104') return reviveSixth(w, u);
  const life = u.phase === 1 && u.reviveRatio != null ? u.reviveRatio : revivals[f]?.[u.phase - 1];
  if (!life) return false;
  u.phase++;
  u.epoch = (u.epoch || 0) + 1;
  u.thresholds = u.stun = u.frozen = u.cd = u.cold = u.bound = 0;
  u.leaderPose = null;
  u.hp = Math.round(u.maxHp * life);
  if (life > 1) u.maxHp = u.hp;
  u.recoverEnd = t + 20;
  u.invulnerable = true;
  if (f === '1514') {
    u.atk = Math.round(u.atk * 1.2);
    u.recoverEnd = t + 26;
    u.leaderPose = { clip: 'Idle_2_loop', start: t, until: u.recoverEnd, loop: true };
  }
  if (f === '1546') {
    u.atk = Math.round(u.atk * 1.2);
    u.def = Math.round(u.def * 1.5);
    u.combo = null;
  }
  if (f === '1547') {
    form(u, 'B');
    const targets = opponents(w, u).sort(nearest(u));
    // [ASSUMED] Split up to four eruptions among local enemies. At most two locks per victim.
    for (let i = 0; i < Math.min(4, 2 * targets.length); i++)
      blast(w, u, targets[i % targets.length], 1.1, 0.55, 'ARTS', (v) => stun(v, 10));
  }
  if (f === '1580') u.twin = summon(w, u);
  if (f === '1571') {
    u.atk = u.origin.atk * 2;
    u.furyEnd = t + 600;
    u.moveClip = 'Move_2';
    u.attackClip = 'Attack_2';
    u.volley = 1;
    u.traits = ['multiTarget'];
    u.maxTargets = 3;
  }
  if (f === '2037') {
    form(u, 'C2');
    u.range = Math.min(MAX_UNIT_RANGE + aimBonus(u), u.range + 1.5);
    u.maxTargets = 5;
  }
  if (f === '2038') {
    // The only loop with the horse attached is Move_2. The bridge layers
    // the rider's strike on it without applying the dismounted slots.
    u.mounted = true;
    u.idleClip = u.moveClip = u.attackClip = 'Move_2';
    u.speed *= 1.5;
    u.chargeReady = true;
    u.leaderPose = { clip: 'Skill_1_Begin', start: t, until: t + 5, rate: 2.1, loop: false };
  }
  if (f === '7012') {
    u.speed *= 2.5;
    u.atk *= 2;
  }
  if (f === '2080') {
    u.chargesHeld = Math.max(u.chargesHeld, 2);
    const targets = opponents(w, u).sort(nearest(u));
    // No redeployment queue in RB. Seal a target for a limited time instead.
    if (u.phase === 2) {
      for (const v of targets) {
        const id = rollKey(v), sign = v.standard ? direction(v) : 1;
        v.warp = { x: v.x + sign * ((id * 7 + t) % 5 - 2), y: v.y + ((id + t) % 3 - 1) };
      }
    } else {
      if (targets.length) stun(targets[0], 40);
      u.hp = Math.round(u.maxHp * (life + (u.coffins || 0) * 0.025));
    }
  }
  if (f === '2150') {
    form(u, u.phase === 2 ? 'B' : 'C');
    u.atk = Math.round(u.origin.atk * (u.phase === 2 ? 1.2 : 1.3));
    u.disaster = opponents(w, u).sort((a, b) => b.hp - a.hp || a.id - b.id)[0]?.id;
    u.recoverEnd = t + 40;
    u.air = false;
    u.clocks.fly = t + 90;
  }
  w.onNativeFx?.('summon', { x: u.x, y: u.y }, u.id);
  return true;
}

export function leaveExpansion(w, u) {
  const f = u.family;
  if (u.minion && u.parentId) {
    const parent = w.all.find((v) => v.id === u.parentId && live(v));
    if (parent && u.dogModule && parent.phase === 1 && !parent.recoverEnd &&
        !parent.replacedDog && dist2(parent, u) <= 6.5 ** 2) {
      // [ASSUMED] Bound mutual repairs. An absent partner cannot rescue the other during downtime.
      parent.dogRepair = w.tick + 50;
      parent.replacedDog = true;
    }
    if (parent && f === '1581' && local(parent, u)) {
      hurt(w, parent, parent, parent.maxHp / Math.max(parent.atk, 1), 'TRUE');
      stun(parent, 100);
    }
    if (parent && f === '2128' && parent.body === u.id) {
      parent.body = null;
      parent.invulnerable = false;
    }
    if (f === '2146') for (const v of w.all) {
      if (v.family !== f || v.parentId !== u.parentId || !live(v) || !local(u, v)) continue;
      v.atk = Math.round(v.atk * 1.3);
      restore(v, Math.round(v.maxHp * 0.15), w.tick, false, u);
      v.warp = { x: v.x + 3 * direction(v), y: v.y };
    }
    if (f === '1344') area(w, u, 'steam', u, 1.6, 120);
    return;
  }
  if (!u.adapted) return;
  if (u.sixth) leaveSixth(w, u);
  if (['1163', '2071'].includes(f)) summon(w, u);
  if (f === '2145') {
    for (let i = 0; i < 3; i++) summon(w, u);
    for (let i = 0; i < 3; i++) summon(w, u, 1);
  }
  if (f === '10026') blast(w, u, u, 1.4, 2, 'PHYSICAL', null, true);
  if (f === '1332') {
    summon(w, u, 0, { x: u.x + direction(u), y: u.y });
    blast(w, u, u, 1.6, u.adapted.b['Boom.atk_scale']);
  }
  if (f === '1344' || f === '1345') area(w, u, 'steam', u, 1.6, 120);
  if (f === '1352') {
    blast(w, u, u, 1.6, u.adapted.b['Boom.atk_scale'], 'ARTS');
    for (const v of w.all) if (live(v) && v.side === u.side && local(u, v)) {
      if (v.casting?.attackCost) v.shieldSp = Math.min(v.casting.attackCost, (v.shieldSp || 0) + 1);
      else for (const key of ['castReady', 'nextCharge'])
        if (v[key] > w.tick) v[key] = Math.max(w.tick, v[key] - 10);
    }
  }
  if (f === '1277' || f === '1279') {
    // Each nearby crossbow keeps its own meter. A separate fight cannot spend it.
    for (const v of w.all) {
      if (v.family !== '1278' || v.side !== u.side || !live(v) || !local(u, v)) continue;
      v.bloodDebt = (v.bloodDebt || 0) + u.adapted.b['DeathRattle.sp'];
      if (v.bloodDebt >= 100) {
        v.bloodDebt -= 100;
        v.reckoningEnd = w.tick + 150;
      }
    }
  }
  if (f === '2014' || f === '2015') for (const v of w.all) {
    if (!live(v) || v.side !== u.side || v.inherited || !local(u, v) ||
        v.family !== (f === '2014' ? '2015' : '2014')) continue;
    v.inherited = true;
    v.speed *= 3;
  }
}

export function phaseTick(w, u, enemies, allies, target, due, pose) {
  const t = w.tick, f = u.family, { b, skills: s } = u.adapted;
  const low = u.hp * 2 < u.maxHp;
  if (u.recoverEnd) {
    // [ASSUMED] Fit the mount sequence into the existing two-second recovery.
    if (f === '2038') {
      const left = u.recoverEnd - t;
      if (left === 15) u.leaderPose = { clip: 'Skill_1_Loop', start: t, until: t + 4, loop: true };
      if (left === 11) u.leaderPose = { clip: 'Skill_1_End', start: t, until: u.recoverEnd, rate: 3.2, loop: false };
    }
    if (f === '1514') restore(u, Math.round(u.maxHp / 60), t);
    if (f === '2150' && (u.recoverEnd - t) % 5 === 0) {
      const anchor = w.all.find((v) => v.id === u.disaster);
      for (const v of opponents(w, u)) {
        const close = anchor && dist2(anchor, v) <= 2.25;
        hurt(w, u, v, close ? s.Fire.atk_scale_pure : s.Fire.atk_scale_magic, close ? 'TRUE' : 'ARTS');
      }
    }
    if (t < u.recoverEnd) return;
    u.invulnerable = false;
    u.recoverEnd = 0;
  }
  if (f === '1514') {
    dust(w, u);
    for (const v of allies) if (v.name?.includes('宿主')) {
      v.haste += u.phase * 10;
      v.harvest = Math.max(v.harvest, u.phase * 0.1);
    }
  }
  if (u.inherited || u.phase === 2 && ['1546', '7012'].includes(f)) u.haste += 100;
  if (f === '1580') {
    u.def = u.origin.def * (u.inContact ? 1 : 3);
    u.res = u.origin.res * (u.inContact ? 1 : 3);
    if (!u.inContact && t % 10 === 0 && u.phase === 1) u.layers = Math.min(10, u.layers + 1);
    u.speed = u.origin.speed * (u.layers === 10 ? 2 : 1);
    u.atk = Math.round(u.origin.atk * (1 + u.layers * b['AttriUp.atk'] / u.adapted.rawAtk));
  }
  if (f === '1557') {
    const phase = u.hp * 3 <= u.maxHp ? 3 : u.hp * 3 <= 2 * u.maxHp ? 2 : 1;
    if (phase > u.phase) {
      u.phase = phase;
      form(u, phase === 2 ? 'M' : 'R');
    }
    if (low) {
      u.stun = u.frozen = u.bound = u.slow = 0;
      u.atk = Math.round(u.origin.atk * 1.5);
      u.speed = u.origin.speed * 2.2;
    }
  }
  if (f === '1571' && (u.phase === 2 || u.contactTick !== null)) {
    u.furious = u.phase === 1 ? !low && t - u.contactTick - (u.skillPause || 0) < b['RunController.run_duration'] * 10 : t < u.furyEnd;
    if (!u.furious && u.phase === 1) {
      changePhase(w, u);
      return;
    }
    if (u.furious && u.phase === 1) u.haste += 200;
    u.speed = u.origin.speed * (u.furious ? 2 : 1);
  }
  if (f === '2141') {
    u.air = t < u.flyEnd;
    u.speed = u.origin.speed * (u.air ? 3 : 1);
    u.range = u.air ? 4 + aimBonus(u) : u.origin.range;
    const suffix = u.air ? '_b' : '_a';
    u.attackClip = 'Attack' + suffix;
    u.moveClip = 'Move' + suffix;
    u.idleClip = 'Idle' + suffix;
  }
  if (f === '2126') {
    // Body protection follows the summoned entity even when the parent is stunned.
    u.invulnerable = !!u.body && w.all.some((v) => v.id === u.body && live(v) && local(u, v));
  }
  if (disabled(u)) {
    u.combo = u.breath = null;
    return;
  }
  if (f === '1546') {
    const skill = s['MarkStunAttack_S' + u.phase];
    if (target && due(w, u, 'hands', skill.first, skill.cd)) {
      u.combo = { id: target.id, next: t, left: u.phase * 3 };
      for (const v of enemies) if (dist2(target, v) <= 1.4 ** 2) stun(v, skill.stun * 10);
      pose(w, u, 'Skill_' + u.phase + '_Loop', u.combo.left * 4);
    }
    if (u.combo && t >= u.combo.next) {
      const v = enemies.find((x) => x.id === u.combo.id);
      if (!v && u.phase === 2) {
        u.clocks.hands = t;
        u.warp = { x: u.x + direction(u) * skill.dist, y: u.y };
      }
      if (v) {
        hurt(w, u, v, 1);
        v.defCut = Math.min(0.8, (v.defDown ? v.defCut : 0) + 0.15);
        v.defDown = 60;
        w.onLaunch?.(u, v, 'skill');
      }
      u.combo.next += 4;
      if (!v || !--u.combo.left) u.combo = null;
    }
  }
  if (f === '1547') {
    if (target && due(w, u, 'fog', s.BloodFog.first, s.BloodFog.cd)) {
      area(w, u, 'fog', target, s.BloodFog.projectile_range, 100, s.BloodFog.baseDamage * 2.5 / u.adapted.rawAtk);
      if (u.phase > 1) summon(w, u);
    }
    if (u.phase > 1 && t % 10 === 0) for (const v of allies)
      if (dist2(u, v) <= 9) restore(v, Math.round(v.maxHp * (u.bloodRecovery ?? 0.045)), t, false, u);
  }
  if (f === '1557' && target) {
    if (u.phase === 2 && due(w, u, 'howl', 0, s.P2Skill.cd))
      for (const v of enemies) if (dist2(u, v) <= s.P2Skill.range_radius ** 2) stun(v, 45);
    if (u.phase === 3 && due(w, u, 'flame', 0, s.P3Skill.cd)) {
      u.breath = { id: target.id, x: target.x, y: target.y, start: t };
      pose(w, u, 'R_Skill_Loop', 80);
    }
  }
  if (u.breath) {
    const v = enemies.find((x) => x.id === u.breath.id);
    const n = t - u.breath.start;
    if (!v) blast(w, u, u.breath, 2.5, 2, 'ARTS');
    else if (n % 5 === 0) blast(w, u, v, 2, Math.min(0.25, 0.025 + n * 0.006), 'ARTS');
    if (!v || n >= 80) u.breath = null;
  }
  if (f === '1571' && u.phase === 2 && !(u.clocks.rock > t)) {
    const rock = s.ThrowStone;
    // Historical boards use the old local retaliation rule.
    const v = rock.range ? w.all.filter((x) => live(x) && x.side !== u.side && x.side !== 'NEUTRAL' &&
      x.visible && !untargetable(x) && !x.recover && !x.lotus && !(x.recoverEnd > t) &&
      !x.invulnerable && !x.engineImmune && !x.immuneDebuffs && !x.immunities?.stun &&
      dist2(u, x) <= rock.range ** 2).sort((a, b) =>
        (b.outputLedger?.damage || 0) - (a.outputLedger?.damage || 0) || nearest(u)(a, b))[0] :
      enemies.filter((x) => local(u, x)).sort((a, b) => (u.attackers?.[b.id] || 0) - (u.attackers?.[a.id] || 0))[0];
    if (v && due(w, u, 'rock', 0, rock.cd)) {
      hurt(w, u, v, rock.atk_scale);
      stun(v, rock.stun * 10);
      w.onLaunch?.(u, v, 'lob');
    }
  }
  if (f === '2080') {
    const ticks = 10 * b[u.phase > 1 ? 'M2ChargeAttack.cooldown' : 'M0ChargeAttack.cooldown'];
    if (due(w, u, 'energy', ticks, ticks)) u.chargesHeld = Math.min(3, u.chargesHeld + 1);
  }
  if (f === '2126') {
    if (due(w, u, 'card', s.SendPunchCard.first, s.SendPunchCard.cd)) {
      u.layers = Math.min(u.layers + 1, s.SendPunchCard.max_cards);
      u.atk = Math.round(u.origin.atk * (1 + u.layers * b['MasterBlcok.base_atk']));
    }
    if (target && dist2(u, target) <= s.Punch.range_radius ** 2 && due(w, u, 'punch', s.Punch.first, s.Punch.cd))
      for (let i = 0; i <= u.layers; i++) blast(w, u, target, 1.2, 0.5);
    const body = s.SummonBody;
    if (target && live(target) && t >= (u.clocks.body ?? firstDue(u, body.first))) {
      const id = summon(w, u, 0, target);
      if (id) {
        u.body = id;
        u.invulnerable = local(u, target);
        u.clocks.body = t + body.cd;
        u.facing = target.x < u.x ? -1 : 1;
        pose(w, u, 'Skill_2', u.adapted.bodyTicks, false);
        stun(target, 20);
      }
    }
  }
  if (f === '2145') {
    if (t - u.entry >= s.Boom.first) {
      u.hp = 0;
      return;
    }
    if (startRaid(w, u, enemies)) return;
    if (enemies.some((v) => local(u, v)) && due(w, u, 'roar', s.Multi.first, s.Multi.cd)) {
      pose(w, u, 'Skill_1', 19, false);
      const group = enemies.filter((v) => dist2(u, v) <= u.range ** 2);
      for (const v of group.length ? group : enemies.filter((v) => local(u, v))) {
        hurt(w, u, v, group.length ? s.Multi.atk_scale_range / group.length : s.Multi.atk_scale);
        if (!group.length) stun(v, s.Multi.stun * 10);
      }
    }
  }
  if (f === '2150' && u.phase >= 2) {
    if (u.phase === 3 && due(w, u, 'fly', 50, 300)) {
      u.air = true;
      u.landAt = t + s.Fly.duration * 10;
      form(u, 'D');
    }
    if (u.air && t >= u.landAt) {
      form(u, 'C');
      u.air = false;
    }
    const fire = u.air ? s.Fireball_Fly : s.Fireball;
    if (target && dist2(u, target) <= fire.range_radius ** 2 && due(w, u, u.air ? 'airFire' : 'fire', fire.first, fire.cd)) {
      hurt(w, u, target, fire.atk_scale_main, 'ARTS');
      area(w, u, 'fire', target, 1.5, 60, fire.atk_scale_dot * 2);
      w.onLaunch?.(u, target, 'skill');
    }
  }
  if (f === '6032') {
    const last = enemies.findLast((v) => local(u, v));
    if (last) u.shieldFacing = last.x < u.x ? -1 : 1;
    if (target && due(w, u, 'assistant', 50, 120)) {
      u.assistant = { x: u.x, y: u.y, start: t };
      w.onNativeFx?.('summon', { x: u.x, y: u.y }, u.id);
    }
    if (target && u.assistant && (t - u.assistant.start) % 20 === 0 && dist2(target, u.assistant) <= 16)
      blast(w, u, target, 1.1, 0.3 + (t - u.assistant.start) / 200);
    if (!u.dangerAt && (u.layers >= 5 || u.hp / u.maxHp <= 0.75 - u.thresholds * 0.25)) {
      u.layers = 0;
      u.thresholds++;
      u.dangerAt = t + s.Skill2.charge_time * 10;
      pose(w, u, 'Skill_2_Loop', 80);
    }
    if (t >= u.dangerAt && u.dangerAt) {
      for (const v of opponents(w, u)) {
        const rear = (v.x - u.x) * u.shieldFacing < 0;
        hurt(w, u, v, rear ? s.Skill2.atk_scale_back : s.Skill2.atk_scale_front);
        if (rear) stun(v, 50);
      }
      u.dangerAt = 0;
    }
  }
  if (f === '7054') {
    if (u.contactTick !== null && u.moving && (t - u.contactTick + 1) % 10 === 0) area(w, u, 'seed', u, 1.4, 60);
    while (u.hp / u.maxHp <= 1 - (u.thresholds + 1) * b['Blooming.hp_ratio']) {
      u.thresholds++;
      blast(w, u, u, b['Blooming.range_radius'], b['Blooming.atk_scale'], 'ARTS');
      u.bloomEnd = t + b['Blooming.resistance_time'] * 10;
    }
    if (target && due(w, u, 'flames', 100, 300))
      for (const v of enemies.slice(0, 2)) blast(w, u, v, 1.2, s.SunshineFlames.atk_scale, 'ARTS');
    if (u.hp / u.maxHp < b['Escape.hp_ratio']) u.runner = true;
  }
}
