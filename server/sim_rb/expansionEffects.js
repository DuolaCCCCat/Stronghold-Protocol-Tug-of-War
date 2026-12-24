import { applyZone } from './sixth.js';
import { MAX_UNIT_RANGE } from '../../shared/rb_rules.js';
import { hypot } from '../sim/detmath.js';
import { inheritCredit } from './combatStats.js';
import { controlTicks, damage, dist2, local, restore } from './traits.js';
import { applyElement, effectiveAtk } from './element.js';

export const live = (v) => v && !v.kind && !v.waiting && !v.dead && v.hp > 0 && !v.hidden && !v.engineHidden;
export const direction = (u) => u.side === 'BLUE' ? 1 : -1;
export const hardControlled = (u) => u.lift || u.stun || u.frozen || u.engineStun || u.engineFrozen;
export const disabled = (u) => hardControlled(u) || u.engineSilent || u.engineDisarmed;
export function stopChannel(u, tick) {
  if (u.family === '1184') u.revealUntil = tick;
  u.channel = u.leaderPose = null;
}
export const nearest = (u) => (a, b) => dist2(u, a) - dist2(u, b) || a.id - b.id;
export const hurt = (w, u, v, scale, type = u.damageType) => damage(u, v, w.c, scale, type);
export function healBy(w, u, v, amount) {
  restore(v, Math.round(amount), w.tick, true, u);
  w.onLaunch?.(u, v, 'heal');
}
export function stun(v, ticks) {
  if (!v.kind && !v.immuneDebuffs && !v.immunities?.stun)
    v.stun = Math.max(v.stun || 0, controlTicks(v, ticks));
}
export function chill(v, seconds) {
  if (v.kind || v.immuneDebuffs || v.immunities?.cold || v.hp <= 0 || !(seconds > 0)) return false;
  // Match BattleStatus: consume a pair, keep the longer post-resistance duration.
  const ticks = Math.max(v.cold || 0, controlTicks(v, Math.max(1, Math.round(seconds * 10))));
  if (v.cold && !v.immunities?.frozen) {
    v.cold = 0;
    v.frozen = Math.max(v.frozen || 0, ticks);
    v.stun = Math.max(v.stun || 0, v.frozen);
    v.moving = false;
  } else v.cold = ticks;
  return true;
}
export function blast(w, u, spot, r, scale, type = 'PHYSICAL', effect, both = false) {
  w.onNativeFx?.(type === 'ARTS' ? 'scorchBurst' : 'explode', { x: spot.x, y: spot.y, r }, u.id);
  for (const v of w.all) {
    if (!live(v) || (!both && v.side === u.side) || dist2(v, spot) > r * r) continue;
    if (hurt(w, u, v, scale, type) !== 0) {
      w.onImpact?.(u.id, v, type);
      effect?.(v);
    }
  }
}

// [ASSUMED] Bound a summoner's active children in a continuous lane. Use real
// spawn collision resolution, never insert a live reference into simulation state.
export function summon(w, u, index = 0, spot = u) {
  const d = u.reinforcements?.[index];
  if (!d || u.minion || dist2(u, spot) > MAX_UNIT_RANGE ** 2) return;
  const pending = w.pendingChildren ??= [];
  if (w.all.filter((v) => v.parentId === u.id && live(v)).length +
      pending.filter((v) => v.parentId === u.id).length >= 6) return;
  const hp = d.countHp ?? Math.max(1, Math.round(u.maxHp * d.life));
  const token = inheritCredit({
    ...d, id: ++w.serial, side: u.side, ownerId: u.ownerId, parentId: u.id, born: w.tick,
    x: spot.x, y: spot.y, hp, maxHp: hp, atk: Math.round(u.atk * d.power),
    def: Math.round(u.def * 0.5), res: Math.round(u.res * 0.5), radius: d.bodyRadius,
    interval: Math.round(d.bat * 10), cd: 1, fresh: true, visible: true, turns: 0,
  }, u);
  if (d.air) token.flightSpeed = d.speed;
  if (d.family === '2128') {
    token.facing = spot.x < u.x ? -1 : 1;
    token.leaderPose = { clip: 'Start', start: w.tick, until: w.tick + d.startTicks, loop: false };
  }
  pending.push(token);
  w.onNativeFx?.('summon', { x: spot.x, y: spot.y }, u.id);
  return token.id;
}

export function area(w, u, kind, spot, radius, ticks, scale = 0) {
  const a = inheritCredit({
    kind, side: u.side, x: spot.x, y: spot.y, r: radius, start: w.tick, end: w.tick + ticks,
    atk: u.atk, traits: [], scale, sourceId: u.id ?? u.sourceId,
  }, u);
  (w.fields ??= []).push(a);
  // 国度 has its own persistent square effect. A circular explosion would
  // suggest a second hit and misrepresent the corners of its footprint.
  if (kind !== 'domain') w.onNativeFx?.('explode', { x: a.x, y: a.y, r: radius }, a.sourceId);
}
// Like thorn2's alchemy units, each throw owns its clock, position and attack.
// Keep the credit without retaining a dead unit or relying on its search bins.
export function throwTide(w, u, target, t) {
  const { bb, color } = u.casting;
  const dx = target.x - u.x, dy = target.y - u.y;
  const step = bb.projectile_move_speed / (10 * (hypot(dx, dy) || 1));
  const field = inheritCredit({
    kind: 'tide', side: u.side, sourceId: u.id, traits: [], atk: effectiveAtk(u), scale: bb.atk_scale,
    ...(u.casting.maxRadius != null && { maxRadius:u.casting.maxRadius }),
    inspire: (u.inspire || 0) + (u.harvest || 0) + (u.command?.atk || 0), engineOut: u.engineOut,
    healing: Math.round(u.atk * bb.hp_recovery_per_sec_ratio_chr), color,
    x: target.x, y: target.y, dx: dx * step, dy: dy * step, baseRadius: bb.projectile_range,
    start: t, end: t + bb.remaining_time * 10,
  }, u);
  (w.fields ??= []).push(field);
  pulseTide(w, field, t);
}
function pulseTide(w, a, t) {
  a.x += a.dx;
  a.y += a.dy;
  a.r = a.baseRadius + (t - a.start) / 100;
  if (a.maxRadius != null) a.r = Math.min(a.maxRadius, a.r);
  const pulse = (t - a.start) % 10 === 0;
  const source = pulse ? w.all.find((u) => u.id === a.sourceId && live(u)) : null;
  for (const v of w.all) {
    if (!live(v) || v.air || dist2(a, v) > a.r ** 2) continue;
    if (v.side === a.side) {
      if (pulse) restore(v, a.healing, t, false, a);
    } else if (!v.immuneDebuffs) {
      v.antiHealUntil = Math.max(v.antiHealUntil ?? 0, Math.min(a.end, t + 2));
      if (pulse) damage(a, v, w.c, a.scale, 'ARTS', false, source ?? null, a);
    }
  }
}
export function advanceAreas(w) {
  if (!w.fields?.length) return;
  const t = w.tick;
  w.fields = w.fields.filter((a) => ['tide', 'domain', 'smoke'].includes(a.kind) ? t < a.end : t <= a.end);
  for (const a of w.fields) {
    if (a.kind === 'domain' || a.kind === 'smoke') {
      applyZone(w, a);
      continue;
    }
    if (a.kind === 'shell') {
      if (t === a.end) blast(w, a, a, a.r, a.scale);
      continue;
    }
    if (a.kind === 'tide') {
      pulseTide(w, a, t);
      continue;
    }
    const age = t - a.start;
    const pulse = age > 0 && age % 10 === 0;
    if (a.kind === 'steam' || !pulse && !['rum', 'seed', 'fog'].includes(a.kind)) continue;
    const radius2 = a.r ** 2;
    for (const v of w.all) {
      if (dist2(a, v) > radius2 || !live(v)) continue;
      if (a.kind === 'rum' || a.kind === 'seed') {
        if (a.side !== v.side) continue;
        v.fieldHaste = Math.max(v.fieldHaste || 0, a.kind === 'seed' ? 40 : 100);
        if (a.kind === 'rum') v.rum = true;
      } else if (a.side !== v.side) {
        if (a.kind === 'fog') v.fieldSlow = Math.max(40, v.fieldSlow || 0);
        if (pulse) {
          const scale = a.kind === 'fog' ? a.scale * (1 + age * 0.03) : a.scale;
          damage(a, v, w.c, scale, 'ARTS', false, null, a);
        }
      }
    }
  }
}

export function poison(w, u, v, kind, power, duration) {
  const list = v.afflictions ??= [];
  let dot = list.find((d) => d.kind === kind && d.sourceId === u.id);
  if (!dot) {
    dot = inheritCredit({ kind, side: u.side, traits: [], sourceId: u.id, next: w.tick + 10, stacks: 0 }, u);
    list.push(dot);
  }
  dot.stacks = Math.min(dot.stacks + 1, kind === 'dust' ? 5 : 1);
  dot.end = w.tick + duration;
  dot.atk = power;
}

export function advanceDots(w, u) {
  if (!u.afflictions?.length) return;
  u.afflictions = u.afflictions.filter((d) => d.end >= w.tick);
  for (const d of u.afflictions) {
    if (w.tick < d.next) continue;
    d.next += 10;
    damage(d, u, w.c, d.stacks, d.kind === 'blood' ? 'ARTS' : 'TRUE', false, null, d);
    if (d.kind === 'blood') d.atk *= 1.15;
  }
}

export function childTick(w, u, near) {
  const t = w.tick - u.born;
  if (u.dogModule) {
    if (u.advanced) {
      if (u.moving && t % 4 === 0) u.runBonus = Math.min(2, (u.runBonus || 0) + 0.25);
      u.speed = 1.6 + (u.runBonus || 0);
    } else {
      if (u.stun) u.stress = 0;
      if (u.stress && w.tick >= u.stressEnd) u.stress--;
      if (w.tick < u.focusEnd && u.targetId === u.focusTarget)
        u.haste += u.focusHits * u.dogModule['focus.attack@attack_speed'];
    }
  }
  if (u.family === '1138') for (const v of near)
    if (live(v) && !v.air && !v.immuneDebuffs && v.side !== u.side && dist2(u, v) <= 1)
      v.fieldSlow = Math.max(v.fieldSlow || 0, 80);
  if ((u.family === '10262' && t >= 140) || (u.family === '2033' && t >= 150)) u.hp = 0;
  if (u.family === '1145' && t >= 400) u.hp = 0;
  if (u.family === '1333') u.engineStealth = t < 50;
  if (u.family === '2024' && t % 10 === 0) u.hp -= Math.ceil(u.maxHp / 24);
  if (u.family === '1146') {
    if (t >= 400) u.hp = 0;
    for (const v of near) if (live(v) && v.side === u.side && dist2(u, v) <= 9) {
      v.armor = Math.max(v.armor, 0.3);
      if (t % 10 === 0) healBy(w, u, v, v.maxHp * 0.025);
    }
  }
  if (u.family === '1218' && (t > 80 || near.some((v) => live(v) && !v.air && v.side !== u.side && dist2(v, u) < 1.44))) {
    blast(w, u, u, 1.5, 1.5, 'ARTS', (v) => applyElement(w, v, 'burn', 250, u));
    u.hp = 0;
  }
  if (u.family === '1367' && t >= 30) {
    const parent = w.all.find((v) => v.id === u.parentId && live(v) && local(v, u));
    if (parent) summon(w, parent, 1, u);
    u.hp = 0;
  }
  if (u.family === '2073' && t % 10 === 0)
    for (const v of near) if (live(v) && v.side !== u.side && dist2(u, v) <= 4)
      applyElement(w, v, 'apoptosis', 100, u);
  if (u.family === '2146' && t % 100 === 0) blast(w, u, u, 3, 0.8);
  if (t >= 300 && ['2024', '2073', '2128', '2146'].includes(u.family)) u.hp = 0;
}
