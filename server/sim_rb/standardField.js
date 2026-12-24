import { hypot } from '../sim/detmath.js';
import { STANDARD_RULES } from '../../shared/rb_threeLane.js';
import { directed, HALF_BAND, SELF } from '../../shared/rb_standardFormation.js';
import { approachByBlink } from './cadejo.js';

// Measure along the lane, never in a frame rotated towards the candidate.
const SELF2 = SELF ** 2;
const dir = (u) => u.side === 'BLUE' ? 1 : -1;
const heading = (u) => u.fieldTurn?.sign ?? dir(u);
export const rear = (u, v, d2) => d2 > SELF2 && (v.x - u.x) * heading(u) < 0;
// Use this exact test for initial contact as well as the ordinary aim query.
export function inField(u, v, d2) {
  if (v.kind) return (v.x - u.x) * dir(u) >= 0 || d2 <= SELF2;
  return !rear(u, v, d2);
}

// Only a direct, landed attack passes an attack tick. Follow-up projectiles
// from the same volley can contribute damage, never a second direct attack.
export function reportRearHit(u, source, attackTick, lost) {
  if (!directed(u) || !source?.id || source.kind || source.side === u.side ||
      (source.x - u.x) * heading(u) >= 0) return;
  const tick = u.operatorTick;
  const log = (u.rearHits ?? []).filter((hit) => tick - hit.tick <= 50);
  log.push({ id: source.id, tick, attackTick, lost });
  u.rearHits = log;
}

function pressured(u, v, tick) {
  let attack, amount = 0;
  for (const hit of u.rearHits ?? []) {
    if (hit.id !== v.id || tick - hit.tick > 50) continue;
    if (attack != null && attack !== hit.attackTick) return true;
    attack = hit.attackTick;
    if (tick - hit.tick <= 15) amount += hit.lost;
  }
  return amount >= u.maxHp * 0.18;
}

export function chooseRear(u, old, v, tick, d2) {
  const urgent = pressured(u, v, tick);
  if (!old || (urgent !== old.urgent ? urgent : d2 < old.d2))
    return { target: v, d2, urgent };
  return old;
}

// [ASSUMED] A turn to shoot back can interrupt neither a wind-up nor a
// stationary channel. A point-blank strike never starts a turn lock.
export function rotate(u, first, behind, lockedInRange, tick) {
  if (first) u.clearTicks = 0;
  else u.clearTicks = (u.clearTicks || 0) + 1;
  if (u.shot != null && tick - u.shot < Math.max(1, u.windupTicks ?? 1) ||
      u.rooted || tick < u.poseUntil) return false;
  const held = u.fieldTurn;
  if (held && lockedInRange && tick - held.tick < 25 && held.shots < 2) return false;
  if (behind && (behind.urgent || u.clearTicks >= 5)) {
    u.fieldTurn = { sign: -heading(u), target: behind.target.id, tick, shots: 0 };
    u.facing = u.fieldTurn.sign;
    u.clearTicks = 0;
    u.rearHits = [];
    return true;
  }
  if (held && !lockedInRange && !first && !behind) {
    delete u.fieldTurn;
    u.facing = dir(u);
  }
  return false;
}

// [ASSUMED] At half-second samples, compare actual sideways displacement
// with the requested displacement. Never extend attack range to resolve a jam.
function lateralStep(u, goal, all, dx, dy) {
  const tick = u.operatorTick;
  const sign = dir(u);
  if (u.yieldUntil > tick) {
    const back = Math.max(0, 0.6 - (u.yieldX - u.x) * sign);
    if (back > 0.02) return [-sign * back, Math.sign(dy) * back * 0.35];
    u.yieldUntil = 0;
  }
  if (!goal || goal.kind || !goal.id || Math.abs(goal.y - u.y) <= HALF_BAND || !dy) {
    if (u.sideStep) delete u.sideStep;
    return [dx, dy];
  }
  let step = u.sideStep;
  if (!step || step.target !== goal.id || tick > step.last + 1)
    step = u.sideStep = { target: goal.id, sample: tick, y: u.y, stuck: 0 };
  step.last = tick;
  if (tick - step.sample >= 5) {
    step.stuck = Math.abs(u.y - step.y) < 0.2 ? step.stuck + 5 : 0;
    step.y = u.y;
    step.sample = tick;
  }
  if (step.stuck >= 15) {
    const blocker = all.find((v) => v !== u && !v.kind && !v.dead && v.hp > 0 && !v.waiting &&
      !!v.air === !!u.air && (v.y - u.y) * dy > 0 &&
      (v.y - u.y) ** 2 + (v.x - u.x) ** 2 <= (v.radius + u.radius + 0.25) ** 2);
    u.blockedBy = !blocker ? 'wall' : blocker.side === u.side ? 'ally' : 'enemy';
    u.yields = (u.yields || 0) + 1;
    u.yieldUntil = tick + 8;
    u.yieldX = u.x;
    u.steer = 0;
    u.targetId = null;
    delete u.sideStep;
    return [-sign * 0.6, Math.sign(dy) * 0.2];
  }
  if (step.stuck) return [sign * Math.abs(dy) * 0.7, dy];
  return [dx, dy];
}

export function advanceStandard(u, goal, all, speed, reach = u.range) {
  const sign = dir(u);
  if (u.hold && (!goal || goal.x ** 2 + goal.y ** 2 > STANDARD_RULES.radius ** 2)) return;
  if (u.adapted?.raid?.travelTicks) return approachByBlink(u, goal, u.operatorTick);
  u.lateral ??= u.y;
  let dx = goal ? goal.x - u.x : sign * 2;
  let dy = goal ? goal.y - u.y : u.lateral - u.y;
  if (!goal && Math.abs(dy) < 0.08) dy = 0;
  if (goal?.id && directed(u) && dx * sign >= 0) {
    // [ASSUMED] Approach the firing position at the edge of our current
    // row. Never aim the movement vector at the centre of a distant pack.
    const keep = reach * .85;
    if (Math.abs(dy) > keep) {
      dy -= Math.sign(dy) * keep;
      dx = sign * Math.max(0, Math.abs(dx) - Math.sqrt(reach * reach - keep * keep) + .08);
    } else dy = 0;
  } else if (!goal && !directed(u) && u.x * sign >= STANDARD_RULES.radius) dy = -u.y;
  if (!goal && directed(u)) {
    for (const v of all) {
      if (v.side !== u.side || v.roleGroup !== 'TANK' || v.hp <= 0 || v.waiting ||
          Math.abs(v.y - u.y) > HALF_BAND || v.golem) continue;
      const gap = (v.x - u.x) * sign;
      if (gap < 0.8 && gap > -2) speed = Math.min(speed, v.speed / 10);
    }
  }
  [dx, dy] = lateralStep(u, goal, all, dx, dy);
  const distance = hypot(dx, dy);
  if (distance < 0.02 || !speed) return;
  const scale = Math.min(1, speed / distance);
  u.dx = dx * scale;
  u.dy = dy * scale;
  u.moving = true;
  if (Math.abs(dx) > 0.1) u.facing = Math.sign(dx);
}

// [ASSUMED] Two individually legal steps can overlap and both be vetoed
// every tick. Stop at contact, sharing the last step in proportion to the
// intended strides. A lone pursuer can close the entire gap in one step.
export function closeMelee(pursuits) {
  for (const [u, v] of pursuits) {
    const mutual = pursuits.get(v) === u;
    if (mutual && u.id > v.id) continue;
    const gap = hypot(v.x - u.x, v.y - u.y) - (u.radius + v.radius);
    const stride = hypot(u.dx, u.dy) + (mutual ? hypot(v.dx, v.dy) : 0);
    if (gap <= 0 || gap >= stride) continue;
    const fraction = gap / stride;
    u.dx *= fraction;
    u.dy *= fraction;
    if (mutual) {
      v.dx *= fraction;
      v.dy *= fraction;
    }
  }
}
