import { controlTicks, damage, dist2, untargetable } from './traits.js';
import { kitStunImmune } from './stronghold.js';
import { inheritCredit } from './combatStats.js';
import { skillReachLimit } from '../../shared/rb_rules.js';

export function canDisplace(v) {
  if (v.standard && v.golem) return false;
  return !v.kind && !v.leader && !v.boss && !v.engineFixed && !v.immuneDebuffs &&
    !v.engineImmune && !v.invulnerable && !v.immuneControl && !v.superArmor &&
    !(v.family === '1274' && v.raging) && !v.immunities?.stun && !kitStunImmune(v);
}

// [ASSUMED] Levitation never extends itself. Preserve released projectiles and areas.
export function levitate(w, source, v, ticks, radius = 5, dot = 0) {
  if (!source || source.side === v.side || !(ticks > 0) || !(radius > 0) ||
      !(dist2(source, v) <= Math.min(radius, skillReachLimit(source)) ** 2) ||
      v.hp <= 0 || v.waiting || v.hidden || v.dead || v.air || v.lift || w.tick < v.liftReady || v.groundedUntil ||
      v.levitateImmune || v.immunities?.levitate || untargetable(v) || !canDisplace(v)) return false;
  const start = w.tick, until = start + controlTicks(v, ticks);
  v.liftReady = start + (source.casting?.type === 'haruka' ? 80 : 100);
  v.lift = { start, until };
  if (dot) v.lift.dot = inheritCredit({
    id: source.id, side: source.side, x: source.x, y: source.y, traits: [], atk: source.atk * dot,
  }, source);
  v.air = true;
  v.rooted = true;
  v.tow = v.warp = null;
  v.moving = false;
  return true;
}

// Absolute action clocks advance together so relative clip time, periodic
// pulses and cooldowns keep their phase. World effects and hostile debuffs
// still use wall time. Permanent/ammo sentinels must stay exact.
const actionKeys = [
  'castStart', 'effectAt', 'castUntil', 'poseUntil', 'castReady', 'nextCharge', 'nextHarvest',
  'nextBubble', 'barrageUntil', 'lockUntil', 'lastShotUntil', 'shot', 'skillShot', 'nativeCast',
  'recoverEnd', 'reloadEnd', 'travelAt', 'raidReady', 'raidGuardUntil', 'quickEnd', 'spinStart', 'spinEnd',
  'holdEnd', 'dashEnd', 'echoStart', 'salvoReady', 'burstReady', 'pulseReady', 'broodAt',
  'dangerAt', 'musicEnd', 'secondShell', 'criticalAt', 'blinkEnd', 'summonAt', 'furyEnd',
];
function shift(obj, keys) {
  if (!obj) return;
  for (const key of keys) {
    const n = obj[key];
    if (typeof n === 'number' && n < Number.MAX_SAFE_INTEGER && (n || key === 'start' || key === 'castStart' || key === 'effectAt'))
      obj[key]++;
  }
}
function suspend(w, u) {
  if (u.focus && (u.casting?.type === 'vortex' || u.casting?.type === 'bind')) {
    const target = w.all.find((v) => v.id === u.focus.id);
    if (target?.bound === u.castUntil && target?.bound) target.bound++;
  }
  shift(u, actionKeys);
  if (u.contactTick !== null) u.skillPause = (u.skillPause || 0) + 1;
  shift(u.combo, ['next']);
  shift(u.breath, ['start']);
  shift(u.focus, ['end']);
  if (u.clocks) shift(u.clocks, Object.keys(u.clocks));
  if (u.channel && u.family === '1184') shift(u, ['revealUntil']);
  shift(u.channel, ['start', 'end']);
  shift(u.enginePose, ['start', 'until']);
  shift(u.leaderPose, ['start', 'until']);
  shift(u.cabin, ['start']);
  shift(u.raid, ['at']);
}
export function advanceElevation(w, v) {
  if (v.groundedUntil && w.tick >= v.groundedUntil) {
    v.air = true;
    v.groundedUntil = 0;
  }
  const lift = v.lift;
  if (!lift) return;
  if (w.tick > lift.start) suspend(w, v);
  if (lift.dot && w.tick > lift.start && (w.tick - lift.start) % 10 === 0 && w.tick <= lift.until)
    damage(lift.dot, v, w.c, 1, 'ARTS');
  if (w.tick >= lift.until) {
    v.inSky = true;
    v.air = false;
    v.lift = null;
  }
}
