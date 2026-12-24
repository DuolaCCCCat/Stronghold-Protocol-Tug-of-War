import { threat } from '../../shared/rb_branches.js';
import { actionInterval } from './nativeEnemy.js';
import { hardControlled } from './expansionEffects.js';
import { applyElement } from './element.js';
import { damage, dist2, untargetable } from './traits.js';
import { attack } from './attacks.js';

// The ordinary Yan bond summon uses mode B. Follow the locked unit even if
// it leaves basic attack range. Movement itself still goes through separate().
export function trackFlame(w, u) {
  const t = w.tick, s = u.casting, dir = u.side === 'BLUE' ? 1 : -1;
  const targets = w.all.filter((v) => v.side !== u.side && v.side !== 'NEUTRAL' &&
    v.hp > 0 && v.visible && !v.waiting && !v.hidden && !v.recover && !v.lotus &&
    !v.invulnerable && !untargetable(v) && !(v.recoverEnd > t));
  // [ASSUMED] Corridor progress replaces remaining path. Fixed structures
  // with equal threat are ordered by distance rather than their spawn IDs.
  targets.sort((a, b) => threat(b) - threat(a) || dir * (a.x - b.x) || a.id - b.id);
  let lock = targets.find((v) => v.id === u.flameLock);
  if (u.flameLock && (!lock || t >= u.castUntil || u.engineSilent)) {
    u.castUntil = u.poseUntil = t;
    u.castReady = t + s.cooldown;
    lock = u.flameLock = null;
  }
  if (hardControlled(u) || u.engineDisarmed) return;
  const ready = u.contactTick != null && t >= u.castReady && !u.noSp && !u.engineSilent;
  if (!lock) {
    const reach = ready && s.lockRange || u.range;
    const list = targets.filter((v) => dist2(u, v) <= reach ** 2).slice(0, u.maxTargets);
    const first = list[0];
    if (first && (!u.cd || (ready && s.lockRange))) {
      u.targetId = first.id;
      if (ready) {
        lock = first;
        u.flameLock = first.id;
        u.castStart = u.effectAt = u.nextFlame = t;
        u.castUntil = u.poseUntil = t + s.active;
      } else {
        u.cd = actionInterval(u);
        u.shot = t;
        u.extraTargets = list.slice(1).map((v) => v.id);
        for (const v of list) attack(w, u, v, 1, false);
      }
    }
    if (!lock) return first ?? targets[0];
  }
  if (t >= u.nextFlame) {
    u.nextFlame = t + s.interval;
    w.onNativeFx?.('operator', { key: 'enemy_acloon_skill_hit_range', x: lock.x, y: lock.y, r: s.radius }, u.id);
    for (const v of targets) {
      if (dist2(lock, v) > s.radius ** 2) continue;
      if (damage(u, v, w.c, s.scale, 'ARTS') > 0) applyElement(w, v, 'burn', u.atk * u.burnAtk, u);
    }
  }
  return lock;
}
