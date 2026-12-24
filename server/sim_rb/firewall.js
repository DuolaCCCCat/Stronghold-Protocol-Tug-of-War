import { applyElement } from './element.js';
import { inheritCredit } from './combatStats.js';

// Link targets to their own world (several simulations can share a config).
// All replay-relevant state, including attribution, lives on the wall.
const worlds = new WeakMap();

export function createFirewall(w, u, fixed = null) {
  const s = u.casting, dir = u.side === 'BLUE' ? 1 : -1;
  const wall = inheritCredit({
    ownerId: u.ownerId, unitId: u.unitId, side: u.side, dir, follow: fixed ? null : u.id,
    x: fixed?.x ?? u.x + dir * s.offset, y: fixed?.y ?? u.y, offset: s.offset,
    half: s.width / 2, start: w.tick, end: w.tick + (fixed ? s.active / 2 : s.active),
    burn: s.burn,
  }, u);
  (w.firewalls ??= []).push(wall);
  for (const v of w.all) worlds.set(v, w);
  return wall;
}

export function advanceFirewalls(w) {
  if (!w.firewalls?.length) return;
  w.firewalls = w.firewalls.filter((a) => w.tick < a.end);
  for (const v of w.all) worlds.set(v, w);
  for (const a of w.firewalls) {
    if (a.follow == null) continue;
    const u = w.all.find((v) => v.id === a.follow);
    if (u) {
      a.x = u.x + a.dir * a.offset;
      a.y = u.y;
    }
    if (!u || u.hp <= 0 || u.dead) a.follow = null;
  }
}

export function crossFirewall(u, v) {
  const w = worlds.get(v);
  if (!w?.firewalls?.length || u.side === v.side || v.kind) return;
  for (const a of w.firewalls) {
    if (a.side !== u.side || w.tick >= a.end ||
        !(a.dir * (u.x - a.x) <= 0 && a.dir * (v.x - a.x) > 0)) continue;
    // Intersect the actual attack segment with the finite vertical wall.
    const y = u.y + (v.y - u.y) * ((a.x - u.x) / (v.x - u.x));
    if (!(Math.abs(y - a.y) <= a.half)) continue;
    applyElement(w, v, 'burn', a.burn, a);
    return; // One application per damage segment, even through overlapping walls.
  }
}

export function yuHealth(u, active) {
  const base = u.maxHp - (u.yuBonus || 0), def = u.def - (u.yuArmor || 0);
  u.yuBonus = active ? Math.round(base * u.casting.bb.max_hp) : 0;
  u.yuArmor = active ? Math.round(def * u.casting.bb.def) : 0;
  const max = base + u.yuBonus;
  u.hp = Math.max(1, Math.round(u.hp * max / u.maxHp));
  u.maxHp = max;
  u.def = def + u.yuArmor;
}
