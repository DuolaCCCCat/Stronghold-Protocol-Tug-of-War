import { surface } from './rb_threeLane.js';
import { inLane } from './rb_rules.js';

// Durations in lockstep ticks. The wave snapshot selects the next cycle,
// never changes an in-flight cycle and never depends on a client clock.
export const tactics = {
  suppress: { building: 'engineeringBay', period: 900, warning: 6, radius: 4.5, duration: 80 },
  pulse: { building: 'converter', period: 900, warning: 6, radius: 2, duration: 30 },
  nearl2: { period: 1200, warning: 20, radius: 3.4 * 2 / 3 * 1.25, landingTicks: 5 },
  yu: { period: 1200, warning: 20, radius: 8.125 / 2 },
  shu: { period: 750, warning: 40, radius: 1.6 },
};
// [ASSUMED] Keep the landing in front of the enemy core and the effect off its spawn board.
export function canAimAt(c, side, key, x, y) {
  if (key === 'scan') return !!c.lanes && !!surface(x, y);
  const n = c.tech.ghostAcademy.nuke;
  if ((c.lanes && !surface(x, y)) || !inLane(n, x, y)) return false;
  const radius = key === 'nuke' ? n.outerRadiusTiles : tactics[key]?.radius;
  if (!Number.isFinite(radius)) return false;
  const board = c.map.spawnBoard;
  const origin = side === 'BLUE' ? board.redOrigin : board.blueOrigin;
  const dx = Math.max(0, origin.x - x, x - origin.x - board.cols);
  const dy = Math.max(0, origin.y - y, y - origin.y - board.rows);
  const forward = side === 'BLUE' ? x : -x;
  return forward < Math.abs(c.structuresBlue.boss.position[0]) && dx * dx + dy * dy > radius * radius;
}

// Do not spend a charge on a landing that would be erased by final deployment.
export function tacticAvailable(key, c, tick, finale) {
  if (tactics[key]?.building) return !!c.casual && !finale &&
    tick + c.network.tacticalLeadTicks + tactics[key].warning < c.finale.startSec * c.sim.tickRateHz;
  if (key !== 'nearl2') return true;
  const { warning, landingTicks } = tactics.nearl2;
  return !finale && tick + c.network.tacticalLeadTicks + warning + landingTicks < c.finale.startSec * c.sim.tickRateHz;
}
export const maxCharges = 2;
export const swordSkel = '/assets/spine/token/token_10019_nearl2_sword/token_10019_nearl2_sword_epoque_17.skel';
export const heldSkills = (p) => Object.keys(tactics).filter((key) =>
  tactics[key].building ? p.casual && p[tactics[key].building] : p.plotUnits.some((u) => u.unitId === 'rb_op_' + key));
export function projectedSkill(p, key, tick) {
  const state = p.skills?.[key];
  if (tactics[key].building) {
    const next = state?.until || 0;
    return { until: next, next, charges: +(next <= tick), period: tactics[key].period, usePeriod: tactics[key].period };
  }
  const period = tactics[key].period * (state?.bench ? 2 : 1);
  const s = state ? { ...state } : { charges: 1, period, next: tick + period, until: 0 };
  while (s.next && tick >= s.next) {
    s.period = period;
    s.next = ++s.charges === maxCharges ? 0 : s.next + period;
  }
  return s;
}
export function skillWait(p, s, tick) {
  return Math.max(0, s.until - tick, (p.sharedUntil || 0) - tick, s.charges ? 0 : s.next - tick);
}
export function updateSkills(p, tick, wave = false) {
  const keys = heldSkills(p);
  for (const key of keys) {
    if (tactics[key].building) {
      p.skills[key] = projectedSkill(p, key, tick);
      continue;
    }
    const unit = p.plotUnits.find((u) => u.unitId === 'rb_op_' + key);
    const prev = p.skills[key];
    if (!prev || wave || (prev.next && tick >= prev.next)) {
      const state = projectedSkill(p, key, tick);
      if (!prev || wave) {
        state.bench = unit.col < 0;
        if (!prev && state.bench) {
          state.period *= 2;
          state.next = tick + state.period;
        }
      }
      p.skills[key] = state;
    }
  }
  return keys;
}
export function spendSkill(p, key, tick) {
  const keys = updateSkills(p, tick);
  if (!keys.includes(key)) return false;
  const s = p.skills[key];
  if (skillWait(p, s, tick)) return false;
  if (tactics[key].building) {
    s.next = s.until = tick + s.period;
    s.charges = 0;
    return true;
  }
  const period = tactics[key].period * (s.bench ? 2 : 1);
  if (!s.next) {
    s.period = period;
    s.next = tick + period;
  }
  s.usePeriod = period / 2;
  if (--s.charges) s.until = tick + period / 2;
  if (!p.casual && keys.length > 1) p.sharedUntil = tick + 600;
  return true;
}
