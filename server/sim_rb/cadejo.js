import { RAID_RADIUS } from '../../shared/rb_rules.js';
import { hypot } from '../sim/detmath.js';
import { dist2 } from './traits.js';
import { direction, disabled, hurt, live } from './expansionEffects.js';

const canJump = (u, t) => !disabled(u) && !u.engineFrozen && !u.engineFixed && !u.engineRoot &&
  !u.engineFear && !(u.bound > t) && !(u.tow?.until > t);
function eligible(u, v) {
  return live(v) && v.side !== u.side && !v.air && v.visible && !v.invulnerable &&
    !v.engineImmune && !v.recover && !v.lotus && dist2(u, v) <= RAID_RADIUS ** 2;
}

// Travel only replaces voluntary approach. Forced displacement still applies.
// Time the landing, including the native two-tick windup, from deployment.
export function approachByBlink(u, goal, t) {
  const { begin, windup, travelTicks, travelRange } = u.adapted.raid;
  if (u.raid || !(u.speed > 0) || !canJump(u, t) || t + windup < (u.travelAt ?? u.entry + travelTicks) ||
      (u.shot != null && t - u.shot < u.windupTicks)) return;
  const dx = goal ? goal.x - u.x : direction(u), dy = goal ? goal.y - u.y : 0;
  const length = hypot(dx, dy);
  const reach = goal ? Math.min(travelRange, length - u.radius - goal.radius - 0.08) : travelRange;
  if (reach <= 0 || !length) return;
  u.raid = { travel: true, dx: dx / length, dy: dy / length, reach, at: t + windup };
  u.facing = Math.sign(dx) || direction(u);
  u.leaderPose = { clip: begin, start: t, until: u.raid.at + 1, loop: false };
}

// [ASSUMED] Replace the original route waypoint with a nearby ground unit.
// Enter on first contact, then use Blink's native cooldown, not a map-wide poll.
export function startRaid(w, u, enemies) {
  const t = w.tick;
  // A new raid target can take over an already playing travel windup.
  const travel = !!u.raid?.travel;
  if (!travel && (u.raid || u.leaderPose?.until > t)) return true;
  if (!canJump(u, t) || t < u.raidReady || (u.shot != null && t - u.shot < u.windupTicks)) return travel;
  const target = enemies.filter((v) => eligible(u, v) && dist2(u, v) > (u.radius + v.radius + 0.32) ** 2)
    .sort((a, b) => Number(b.role === '坦克') - Number(a.role === '坦克') ||
      dist2(u, a) - dist2(u, b) || a.id - b.id)[0];
  if (!target) return travel;
  const { begin, windup } = u.adapted.raid;
  u.raid = { target: target.id, at: u.raid?.at ?? t + windup };
  if (!travel) u.leaderPose = { clip: begin, start: t, until: u.raid.at + 1, loop: false };
  u.facing = target.x < u.x ? -1 : 1;
  return true;
}

function relocate(w, u, space, x, y, travel) {
  const fx = u.x, fy = u.y;
  space.release(u);
  space.reserve(u, x, y);
  // No interpolated walk across the intervening tiles.
  u.prevX = x;
  u.prevY = y;
  u.moving = u.squeezing = false;
  if (u.adapted?.raid) u.travelAt = w.tick + u.adapted.raid.travelTicks;
  w.onNativeFx?.('blink', { id: u.id, x, y, fx, fy, travel }, u.id);
}

function landTravel(w, u, space, jump) {
  // [ASSUMED] Shorten a blocked jump in half-tile steps, keeping the
  // actual body inside both rails. Never consume the offensive cooldown.
  u.travelAt = w.tick + u.adapted.raid.travelTicks;
  if (!canJump(u, w.tick)) return;
  const clamp = (n, bounds) => Math.max(bounds[0] + u.radius, Math.min(bounds[1] - u.radius, n));
  for (let r = jump.reach; r > 0; r -= 0.5) {
    const x = clamp(u.x + jump.dx * r, space.x);
    const y = clamp(u.y + jump.dy * r, space.y);
    if ((x - u.x) * jump.dx + (y - u.y) * jump.dy < 0.01) break;
    if (!space.free(u, x, y)) continue;
    relocate(w, u, space, x, y, true);
    break;
  }
}

// Probe the approach side first, then both flanks. Only commit against the
// final occupied lane after walking, pushes and other warps have settled.
const probes = [[1, 0], [0.8, 0.6], [0.8, -0.6], [0, 1], [0, -1], [-0.8, 0.6], [-0.8, -0.6], [-1, 0]];
export function blinkBeside(w, u, space, target, range) {
  const dx = u.x - target.x, dy = u.y - target.y;
  const length = hypot(dx, dy);
  const reach = u.radius + (target.radius || 0) + 0.08;
  if (length <= reach + 0.02) return true;
  const scale = reach / length;
  for (const [c, s] of probes) {
    const x = target.x + (dx * c - dy * s) * scale;
    const y = target.y + (dx * s + dy * c) * scale;
    const distance = (x - u.x) ** 2 + (y - u.y) ** 2;
    if (distance > range ** 2 || distance < 0.01 || !space.free(u, x, y)) continue;
    relocate(w, u, space, x, y, false);
    return true;
  }
  return false;
}
export function landRaid(w, u, space) {
  const t = w.tick, jump = u.raid;
  const { end, recovery } = u.adapted.raid;
  u.raid = null;
  u.leaderPose = { clip: end, start: t, until: t + recovery, loop: false };
  if (jump.travel) {
    landTravel(w, u, space, jump);
    return false; // No hits to settle.
  }
  const target = w.all.find((v) => v.id === jump.target);
  u.raidReady = t + 10;
  if (!canJump(u, t) || !eligible(u, target)) return false;
  const fx = u.x, fy = u.y, dx = fx - target.x, dy = fy - target.y;
  const length = hypot(dx, dy);
  if (length <= u.radius + target.radius + 0.1) return false;
  if (blinkBeside(w, u, space, target, RAID_RADIUS)) {
    const { x, y } = u;
    const distance = (x - fx) ** 2 + (y - fy) ** 2;
    if (u.adapted.raid.guardTicks) u.raidGuardUntil = t + u.adapted.raid.guardTicks;
    u.facing = target.x < x ? -1 : 1;
    const skill = u.adapted.skills.Blink;
    u.raidReady = t + skill.cd;
    for (const v of w.all) {
      if (!live(v) || v.side === u.side || (v.x - fx) ** 2 + (v.y - fy) ** 2 > RAID_RADIUS ** 2) continue;
      const projection = ((v.x - fx) * (x - fx) + (v.y - fy) * (y - fy)) / distance;
      const k = Math.max(0, Math.min(1, projection));
      if ((v.x - fx - k * (x - fx)) ** 2 + (v.y - fy - k * (y - fy)) ** 2 > skill.projectile_range ** 2) continue;
      if (hurt(w, u, v, skill.atk_scale, 'ARTS') !== 0 && !v.immuneDebuffs && !v.invulnerable && !v.engineImmune) {
        v.slowAttackUntil = t + skill.duration * 10;
        v.raidAttackSpeed = skill.attack_speed;
      }
    }
    return true;
  }
  return false;
}
