// Both armies reserve positions on their own elevation in stable entity order.
// Boss radius is for targeting and hits only. Neither side reserves space for structures.
import { canStand } from './laneMarch.js';
import { withinOrder } from '../../shared/rb_commanders.js';
import { linked } from '../../shared/rb_threeLane.js';
import { dist2 } from './traits.js';
import { hypot } from '../sim/detmath.js';
import { landRaid } from './cadejo.js';

export const occupiesSpace = (u) => !u.nonBlocking && !u.kind && !u.dead && !u.dogModule &&
  !(u.minion && !u.air && (u.family === '1367' || u.speed === 0 || (u.supportOnly && !u.runner)));

// Keep melee frontage even when a skill temporarily extends attack range.
const meleeBody = (u) => u.melee || (u.range ?? 0) < 2;

// [ASSUMED] Only intentional forward movement can enter an allied body.
// Both elevations use the same rule, each in its own occupancy grid.
function advancing(u, tick) {
  if (u.patrol || u.token || u.retreating || u.engineStun || u.engineRoot) return false;
  return !u.rooted && !u.stun && !u.engineFixed && !u.engineFear && !(u.tow?.until > tick) &&
    !(u.bound > tick) && !(u.shot != null && tick - u.shot < Math.max(1, u.windupTicks ?? 1)) &&
    (u.side === 'BLUE' ? u.dx > 0 : u.dx < 0);
}

const directions = [
  [1, 0],
  [0.866, 0.5],
  [0.866, -0.5],
  [0.5, 0.866],
  [0.5, -0.866],
  [0, 1],
  [0, -1],
];
// [ASSUMED] Keep a side around concave fronts. A pair of touching
// bodies can require a short step away from the goal to clear the notch.
const bypass = [
  [0.8660254037844386, 0.5],
  [0.5, 0.8660254037844386],
  [0.08715574274765814, 0.9961946980917455],
  [0, 1],
  [-0.5, 0.8660254037844386],
  [-0.8660254037844386, 0.5],
];

// [ASSUMED] Land in the closest legal sample. Bound the search even in a
// fully packed lane. Never send an existing combatant back to the spawn queue.
const landingOffsets = [];
for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) {
  const d = x * x + y * y;
  if (d && d <= 36) landingOffsets.push({ x, y, d });
}
landingOffsets.sort((a, b) => a.d - b.d || Math.abs(a.x) - Math.abs(b.x));

class Occupancy {
  constructor(c, units, commands) {
    this.barriers = commands?.length ? commands.filter(a => a.action === 'barrier') : null;
    this.lanes = !!c.lanes;
    this.standard = c.lanes?.standard === true;
    this.ground = new Map();
    this.sky = new Map();
    const lane = c.map.corridor;
    this.x = lane.walkableXBounds;
    this.y = lane.walkableYBounds;
    // A 3x3 query covers any pair when cells span the largest live diameter.
    // Keep 1.5 as the normal bucket width (RB mobile diameter <= 1.36).
    this.cellSize = 1.5;
    for (const u of units)
      if (occupiesSpace(u)) this.cellSize = Math.max(this.cellSize, 2 * u.radius);
    this.searchLimit = 6 * 2 * c.sim.collisionRadius;
  }
  key(x, y) {
    const column = this.standard ? Math.sign(x) * Math.round(Math.abs(x) / this.cellSize) : Math.floor(x / this.cellSize);
    return column + Math.floor(y / this.cellSize) * 128;
  }
  free(u, x, y, mode) {
    this.blocker = null;
    // Also applies to pushes, forced moves, crowded spawns and teleports.
    if (this.lanes && !canStand(u, x, y)) return false;
    // A new tactical point cannot eject a defender. Existing occupants
    // may leave radially, but nobody on foot can enter or cross the disk.
    if (this.barriers && !u.air && !u.golem) for (const a of this.barriers) {
      const d = (x - a.x) ** 2 + (y - a.y) ** 2;
      if (d < (a.r + u.radius) ** 2 && d < dist2(a, u) - 1e-9) return false;
    }
    if (u.patrol && (x < u.patrol.minX || x > u.patrol.maxX)) return false;
    if (x < this.x[0] + u.radius || x > this.x[1] - u.radius ||
        y < this.y[0] + u.radius || y > this.y[1] - u.radius) return false;
    const grid = u.air ? this.sky : this.ground;
    const cell = this.key(x, y);
    const sign = this.standard && u.side === 'RED' ? -1 : 1;
    for (let i = -128; i <= 128; i += 128)
      for (let j = -1; j <= 1; j++) {
        const bucket = grid.get(cell + i + sign * j);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const v = bucket[k];
          const r = u.radius + v.radius;
          if (v === u || (this.lanes && !linked(u, v))) continue;
          const dx = v.x - x, dy = v.y - y;
          const d = dx * dx + dy * dy;
          if (d < r * r - 1e-9) {
            if (mode === 'frontage' && (v.side !== u.side || !meleeBody(v))) continue;
            if (mode === 'relay' && !v.golem) continue;
            if (u.side === v.side && !(this.standard && v.golem)) {
              if (u.dogModule) continue;
              // Check every neighbour, even if the first blocker was ranged.
              // [ASSUMED] A ranged reinforcement may cross a packed friendly
              // screen. Two melee bodies must still reserve distinct positions.
              if (mode === 'pass' && (!meleeBody(v) || !meleeBody(u))) continue;
              if (mode === 'spread' && (!meleeBody(v) || d >= dist2(u, v))) {
                this.pressure += (r - Math.sqrt(d)) ** 2;
                continue;
              }
            }
            if (mode === 'exit' && d > dist2(u, v)) continue;
            this.blocker = v;
            return false;
          }
        }
      }
    return true;
  }
  overlap(u, x, y) {
    this.pressure = 0;
    return this.free(u, x, y, 'spread') ? this.pressure : Infinity;
  }
  release(u) {
    const bucket = (u.air ? this.sky : this.ground).get(this.key(u.x, u.y));
    bucket.splice(bucket.indexOf(u), 1);
  }
  // [ASSUMED] Melee opens a lateral lane, ranged closes up the firing line.
  // At most one push per recipient per tick, capped at one normal step.
  pressRanged(u, v, dir, aim, tick) {
    if (v.adapted?.raid?.travelTicks || meleeBody(v) || (v.x - u.x) * dir <= 0 || v.pushed || v.patrol || v.token ||
        v.rooted || v.stun || v.engineFixed || v.engineFear || v.tow?.until > tick || v.bound > tick) return false;
    const melee = meleeBody(u);
    if (!melee && v.moving) return false;
    const step = Math.min(0.125, hypot(u.dx, u.dy));
    const side = Math.sign(v.y - u.y) || (u.id % 2 ? 1 : -1);
    // A slight forward component keeps a sidestep within range at max reach.
    const probes = melee ? [[0, side], [0.6, 0.8 * side], [0, -side], [0.6, -0.8 * side]] : [[1, 0], [0.5, 0]];
    for (const [dx, dy] of probes) {
      const x = v.x + dir * dx * step, y = v.y + dy * step;
      if (dist2(u, { x, y }) <= dist2(u, v)) continue;
      if (aim && dist2({ x, y }, aim.target) > aim.reach * aim.reach) continue;
      if (!this.free(v, x, y, 'exit')) continue;
      this.release(v);
      this.reserve(v, x, y);
      v.pushed = true;
      return true;
    }
    return false;
  }
  // A nearby ally yields sideways, unless rooted by a cast, stunned or boxed in.
  push(u, v, x, y) {
    if (this.standard && v?.golem) return false;
    if (!v || v.adapted?.raid?.travelTicks || !!v.air !== !!u.air || v.side !== u.side || v.engineFixed || v.rooted || v.stun || v.pushed)
      return false;
    const r = u.radius + v.radius;
    const dx = v.x - x,
      dy = v.y - y,
      d = hypot(dx, dy) || 1;
    const step = Math.min(0.15, (r - d + 0.01) * 1.2);
    const sign = (dy < 0 ? -1 : 1) * (this.standard && u.side === 'RED' ? -1 : 1);
    for (const s of [sign, -sign]) {
      const vx = v.x + ((dx * 0.88 - dy * s * 0.46) / d) * step;
      const vy = v.y + ((dy * 0.88 + dx * s * 0.46) / d) * step;
      if (!this.free(v, vx, vy) || dist2({ x, y }, { x: vx, y: vy }) < r * r) continue;
      const oldX = v.x, oldY = v.y;
      this.release(v);
      this.reserve(v, vx, vy);
      if (this.free(u, x, y)) {
        v.pushed = true;
        return true;
      }
      // [ASSUMED] A second blocker can veto the move. Roll back the first
      // push so the blocked fighter still fits at its original position.
      this.release(v);
      this.reserve(v, oldX, oldY);
    }
    return false;
  }
  reserve(u, x, y) {
    u.x = x;
    u.y = y;
    if (this.standard && u.golem) this.siege = u;
    const k = this.key(x, y);
    const grid = u.air ? this.sky : this.ground;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(u);
  }
  place(u, landing = false) {
    // The rear spawn column is half a tile from the rail. Extra copies can
    // start even closer. Centre the landing search inside the legal bounds.
    u.x = Math.max(this.x[0] + u.radius, Math.min(this.x[1] - u.radius, u.x));
    u.y = Math.max(this.y[0] + u.radius, Math.min(this.y[1] - u.radius, u.y));
    if (this.free(u, u.x, u.y)) return this.reserve(u, u.x, u.y);
    // Square shells also separate simultaneous clones on the same tile.
    // [ASSUMED] Probe by this unit's diameter without expanding the old
    // maximum landing distance for large bodies or skipping gaps for small ones.
    const spacing = Math.max(0.5, 2 * u.radius);
    const sign = this.standard && u.side === 'RED' ? -1 : 1;
    if (landing) {
      const stride = Math.min(spacing, this.searchLimit / 6);
      for (const p of landingOffsets) {
        const x = u.x + sign * stride * p.x, y = u.y + stride * p.y;
        if (this.free(u, x, y)) return this.reserve(u, x, y);
      }
      u.squeezing = true;
      return this.reserve(u, u.x, u.y);
    }
    for (let k = 1; k * spacing <= this.searchLimit; k++)
      for (let j = -k; j <= k; j++) {
        for (const [dx, dy] of [
          [j, -k],
          [j, k],
          [k, j],
          [-k, j],
        ]) {
          const x = u.x + sign * spacing * dx,
            y = u.y + spacing * dy;
          if (this.free(u, x, y)) return this.reserve(u, x, y);
        }
      }
    // A saturated landing area must never teleport arrivals past the front.
    u.waiting = true;
  }
}
// [ASSUMED] A siege and the ranks it pushes aside can form a concave
// wall. Aiming straight through it makes a follower alternate between
// the two notches. Look for the end of the connected rank on our flank
// and approach it from behind. Only steer; walk still checks every step.
function skirtSiege(space, u, dx, dy) {
  const siege = space.siege;
  const dir = u.side === 'BLUE' ? 1 : -1;
  const gap = (siege.x - u.x) * dir;
  const radius = siege.radius + u.radius;
  if (gap <= 0 || gap > radius + 1.6) return;
  function flank(side) {
    let edge = radius + .04, depth = radius;
    // Each iteration clears at least one more body. A rail, barrier or
    // enemy closes this flank. Never treat it as a friendly passage.
    while (!space.free(u, siege.x, side * edge)) {
      const v = space.blocker;
      if (!v || v.side !== u.side) return;
      edge = side * v.y + v.radius + u.radius + .04;
      depth = Math.max(depth, (siege.x - v.x) * dir + v.radius + u.radius);
    }
    return { side, edge, depth };
  }
  const preferred = Math.sign(u.y) || (u.id % 2 ? 1 : -1);
  let route = flank(preferred);
  if (Math.abs(u.y) < radius && gap >= radius) {
    const other = flank(-preferred);
    if (!route || other && other.edge + 2 * Math.abs(u.y) < route.edge) route = other;
  }
  // A solitary siege is convex: the ordinary walk can already round it.
  if (!route || route.edge === radius + .04 && route.side === preferred) return;
  const { side, edge, depth } = route;
  const out = edge - side * u.y;
  if (out <= 0 && out <= side * dy) return;
  const step = hypot(dx, dy);
  if (out <= .02) return { dx:dir * step, dy:0 };
  const x = dir * (gap - (siege.moving ? 0 : depth));
  const scale = Math.min(1, step / hypot(x, out));
  return { dx:x * scale, dy:side * out * scale };
}

// [ASSUMED] Prefer a full-radius detour with at least half the intended
// forward progress. Once inside a line, keep course until fully clear.
function walk(space, u, aims, tick) {
  const forward = advancing(u, tick) && !aims.has(u);
  const flank = forward && !u.air && space.siege?.side === u.side
    ? skirtSiege(space, u, u.dx, u.dy) : null;
  const { dx, dy } = flank ?? u;
  // Slide along the rail when the desired firing arc extends outside it.
  const clampY = (y) => Math.max(space.y[0] + u.radius, Math.min(space.y[1] - u.radius, y));
  const x = u.x + dx, y = forward ? clampY(u.y + dy) : u.y + dy;
  if (space.free(u, x, y)) {
    u.steer = 0;
    return { x, y };
  }
  const v = space.blocker;
  // [ASSUMED] During WindMove, vault a screen only if there is a legal
  // landing on its far side. Charge distance is bounded by the original
  // duration × speed. The vault never reserves a contested body position.
  if (v && tick < u.spinEnd && !v.golem) {
    const sign = u.side === 'BLUE' ? 1 : -1;
    const speed = hypot(dx, dy);
    const remaining = u.speed * (u.spinEnd - u.spinStart) / 10 - (u.x - u.spinOrigin) * sign;
    if (sign * dx > 0 && speed > 0) {
      for (let d = speed; d <= Math.min(remaining, 3.5); d += 0.1) {
        const nx = u.x + dx * d / speed, ny = clampY(u.y + dy * d / speed);
        if (space.free(u, nx, ny)) return { x: nx, y: ny };
        // Only bodies can be vaulted. A missing blocker means a solid
        // boundary, including Closure's temporary tactical point.
        if (!space.blocker || space.blocker.golem) break;
      }
    }
  }
  // Recover even if neither body has a squeeze flag. Every remaining
  // overlap must shrink, including hostile bodies. Do not enter a new one.
  if (v && dist2(u, v) < (u.radius + v.radius) ** 2 - 1e-9 &&
      (!u.squeezing || v.side !== u.side) && space.free(u, x, y, 'exit'))
    return { x, y, squeeze: true };
  const friendly = v && v.side === u.side;
  const dir = u.side === 'BLUE' ? 1 : -1;
  const lateral = v ? Math.sign((v.x - u.x) * dy - (v.y - u.y) * dx) : 0;
  const mirror = space.standard ? dir : 1;
  const side = u.steer || lateral || mirror * (u.y > 0 ? 1 : u.y < 0 ? -1 : u.id % 2 ? 1 : -1);
  const pass = friendly && forward && (!meleeBody(v) || !meleeBody(u));
  if (pass && space.pressRanged(u, v, dir, aims.get(v), tick) && space.free(u, x, y)) {
    u.steer = 0;
    return { x, y };
  }
  if (friendly && !forward && !aims.has(v) && (meleeBody(u) || u.blocked > 3) && space.push(u, v, x, y)) {
    u.steer = 0;
    return { x, y };
  }
  function detour(sign, cos, sin) {
    const nx = u.x + dx * cos - dy * sin * sign;
    const ny = u.y + dy * cos + dx * sin * sign;
    if (space.free(u, nx, ny)) {
      u.steer = sign;
      return { x: nx, y: ny };
    }
  }
  if (pass && !u.squeezing) {
    for (const [cos, sin] of bypass) {
      if (cos < 0.5) break;
      for (const sign of [side, -side]) {
        if ((dx * cos - dy * sin * sign) * dir < Math.abs(dx) * 0.5) continue;
        const move = detour(sign, cos, sin);
        if (move) return move;
      }
    }
  }
  if (pass) {
    // [ASSUMED] A small, stable per-unit angle spreads coincident tracks.
    // Normalise to the original step. Probe both sides, then straight at a rail.
    const lean = mirror * (u.id % 2 ? 1 : -1) * (0.08 + (u.id % 7) * 0.015);
    for (const bias of [lean, -lean, 0]) {
      const scale = 1 / Math.sqrt(1 + bias * bias);
      const nx = u.x + (dx - dy * bias) * scale;
      const ny = clampY(u.y + (dy + dx * bias) * scale);
      if ((nx - u.x) * dir <= 0 || !space.free(u, nx, ny, 'pass')) continue;
      return { x: nx, y: ny, squeeze: true };
    }
  }
  // Finish rounding one side before trying the other. Alternating 90°
  // steps between two bodies never increments the stationary counter.
  for (const sign of [side, -side]) {
    for (const [cos, sin] of bypass) {
      if (cos < 0 && (!forward || !v)) break;
      const move = detour(sign, cos, sin);
      if (move) return move;
    }
  }
  if (!space.free(u, u.x, u.y) && space.blocker) {
    for (const [cos, sin] of [[1, 0], [0, side], [0, -side], [-1, 0]]) {
      const nx = u.x + dx * cos - dy * sin, ny = u.y + dy * cos + dx * sin;
      if (space.free(u, nx, ny, 'exit')) return { x: nx, y: ny, squeeze: true };
    }
    u.squeezing = true;
  }
  if ((u.blocked || 0) % 5 === 4) u.steer = -side;
  return { x: u.x, y: u.y, squeeze: u.squeezing };
}

// [ASSUMED] A fighter can acquire a target halfway through the line. Release
// residual overlap a little at a time without entering any new body or
// changing the attack state. Every existing overlap must strictly decrease.
function settle(space, u, aim, tick) {
  if (space.free(u, u.x, u.y)) {
    u.squeezing = false;
    return;
  }
  // Passing allies must clear a stationary blinker themselves.
  if (space.standard && u.adapted?.raid?.travelTicks) return;
  if (u.engineFixed || u.rooted || u.stun || u.bound > tick || u.pushed || u.tow?.until > tick ||
      u.engineRoot || u.engineStun || u.lift || u.barrageUntil > tick) return;
  // [ASSUMED] Ease out by up to 0.06 tiles per tick, preferring lateral
  // separation on the firing line. Never step out of the current attack arc.
  const step = 0.06;
  const side = Math.sign(u.y - space.blocker?.y) || (u.id % 2 ? 1 : -1);
  // [ASSUMED] A packed firing line can have neighbours on every side.
  // Minimise total squared overlap instead of requiring every gap to grow.
  if (aim && !meleeBody(u)) {
    let best = space.overlap(u, u.x, u.y), bx = u.x, by = u.y;
    if (Number.isFinite(best)) {
      const dir = u.side === 'BLUE' ? 1 : -1;
      for (const [dx, dy] of directions) {
        const x = u.x + dx * dir * step, y = u.y + dy * side * step;
        if (dist2({ x, y }, aim.target) > aim.reach * aim.reach) continue;
        const next = space.overlap(u, x, y);
        if (next < best - 1e-6) {
          best = next;
          bx = x;
          by = y;
        }
      }
      if (bx !== u.x || by !== u.y) {
        space.release(u);
        space.reserve(u, bx, by);
      }
      return;
    }
  }
  for (const [dx, dy] of [[0, side], [0, -side], [1, 0], [-1, 0]]) {
    const x = u.x + (space.standard && u.side === 'RED' ? -dx : dx) * step, y = u.y + dy * step;
    if (aim && dist2({ x, y }, aim.target) > aim.reach * aim.reach) continue;
    if (!space.free(u, x, y, 'exit')) continue;
    space.release(u);
    space.reserve(u, x, y);
    break;
  }
}

// Resolve commander displacements against the same occupancy rules as walking.
// A pull sweeps the segment. Relay crosses soldiers on either team, but
// checks hard obstacles en route and both armies at the landing.
export function commandPositions(world) {
  const space = new Occupancy(world.c, world.all, world.commands);
  const bodies = world.all.filter(u => occupiesSpace(u) && !u.waiting && u.hp > 0);
  const buildings = world.all.filter(u => u.kind && u.hp > 0);
  for (const u of bodies) space.reserve(u, u.x, u.y);
  return (u, dx, dy, relay = false) => {
    if (!bodies.includes(u)) return false;
    const steps = Math.max(1, Math.ceil(hypot(dx, dy) / .08));
    let last = 0;
    for (let i = 1; i <= steps; i++) {
      const x = u.x + dx * i / steps, y = u.y + dy * i / steps;
      if ((relay || !u.air) && buildings.some(v => {
        const d = (x - v.x) ** 2 + (y - v.y) ** 2;
        return d < (u.radius + v.radius) ** 2 && d < dist2(v, u);
      })) break;
      if (!space.free(u, x, y, relay ? 'relay' : 'exit')) break;
      if (!relay || space.free(u, x, y)) last = i;
    }
    if (!last || (relay && last < steps && hypot(dx, dy) * last / steps < .1)) return false;
    space.release(u);
    space.reserve(u, u.x + dx * last / steps, u.y + dy * last / steps);
    return true;
  };
}

// [ASSUMED] A non-blocking decoy still needs a clear, legal landing.
export function deployPosition(world, u) {
  const space = new Occupancy(world.c, world.all, world.commands);
  const buildings = world.all.filter(v => v.kind && v.hp > 0);
  for (const v of world.all)
    if (occupiesSpace(v) && !v.waiting && v.hp > 0) space.reserve(v, v.x, v.y);
  const sign = u.side === 'BLUE' ? 1 : -1;
  for (const step of [{ x:0, y:0 }, ...landingOffsets]) {
    const pos = { x:u.x + sign * step.x / 4, y:u.y + step.y / 4 };
    if (withinOrder(world.c, 'deploy', pos, u.side) && space.free(u, pos.x, pos.y) &&
        !buildings.some(v => dist2(pos, v) < (v.radius + u.radius) ** 2)) return pos;
  }
  return null;
}

export function placeFormation(world, first) {
  const space = new Occupancy(world.c, world.all, world.commands);
  for (let i = 0; i < world.all.length; i++) {
    const u = world.all[i];
    if (!occupiesSpace(u) || u.waiting) continue;
    if (i < first) space.reserve(u, u.x, u.y);
    else if (space.standard && u.golem) clearSiegePath(space, u, u.x);
    else {
      space.place(u);
      u.fresh = false;
    }
  }
}

// [ASSUMED] Resolve the standard siege step before either army reserves its
// moves. Slide obstructing bodies outwards at their current depth. Pass the
// pressure to adjacent ranks, including enemies and units mid-attack.
function clearSiegePath(space, siege, x) {
  siege.fresh = siege.waiting = siege.squeezing = false;
  siege.steer = siege.blocked = 0;
  siege.warp = null;
  const blockers = [];
  while (!space.free(siege, x, 0) && space.blocker) {
    blockers.push(space.blocker);
    space.release(space.blocker);
  }
  space.reserve(siege, x, 0);

  function slide(u, source, side) {
    const dx = u.x - source.x, r = u.radius + source.radius;
    const y = source.y + side * Math.sqrt(Math.max(0, r * r - dx * dx));
    while (!space.free(u, u.x, y)) {
      const v = space.blocker;
      // Strictly outward recursion. A wall or a body behind this one
      // requires a different gap, never a move back through the siege.
      if (!v || v === siege || (v.y - u.y) * side <= 0) return false;
      space.release(v);
      if (!slide(v, { x: u.x, y, radius: u.radius }, side)) {
        space.reserve(v, v.x, v.y);
        return false;
      }
    }
    space.reserve(u, u.x, y);
    u.pushed = true;
    return true;
  }
  // Seat outer ranks first so a body originally on the centreline can
  // displace its neighbours without flipping their relative order.
  blockers.sort((a, b) => Math.abs(b.y) - Math.abs(a.y));
  for (const u of blockers) {
    const side = Math.sign(u.y) || (u.id % 2 ? 1 : -1);
    if (slide(u, siege, side)) continue;
    // A packed rank touches the rail. Search both flanks in increasing
    // distance order. A live unit must never return to the spawn queue.
    const sign = siege.side === 'BLUE' ? 1 : -1;
    const step = Math.max(0.25, u.radius);
    let placed = false;
    for (let k = 1; k * step <= space.x[1] - space.x[0] && !placed; k++) {
      for (let j = -k; j <= k && !placed; j++) {
        for (const [a, b] of [[j, k], [j, -k], [-k, j], [k, j]]) {
          const px = u.x + sign * a * step, py = u.y + side * b * step;
          if (!space.free(u, px, py)) continue;
          space.reserve(u, px, py);
          u.pushed = placed = true;
          break;
        }
      }
    }
    if (!placed) space.place(u, true);
  }
}

// [ASSUMED] Plan each team's movement against the same starting positions.
// Keep allied yielding in the team's local grid. An opponent moving first
// must never give its partner a different obstacle or a different firing arc.
function planMovement(world, aims) {
  const blue = new Occupancy(world.c, world.all, world.commands), red = new Occupancy(world.c, world.all, world.commands);
  const starts = new Map();
  for (const u of world.all) {
    if (!occupiesSpace(u) || u.waiting) continue;
    const { side, x, y, air, radius } = u;
    const p = { side, x, y, air, radius, golem: u.golem, standard: true, blocked: u.blocked };
    starts.set(u, p);
    blue.reserve(side === 'BLUE' ? u : p, x, y);
    red.reserve(side === 'RED' ? u : p, x, y);
  }
  const frozen = new Map();
  for (const [u, aim] of aims) {
    const target = starts.get(aim.target);
    frozen.set(u, target ? { ...aim, target } : aim);
  }
  return { blue, red, starts, frozen };
}

// Each destination already cleared the opponent's original position. If
// both claimed the same gap, reject both moves. Propagate that veto only
// to allies moving into newly occupied space. Never erase a pre-existing
// squeeze by teleporting one of the bodies to a different row.
function commitMovement(space, starts) {
  const rejected = new Set();
  space.ground.clear();
  space.sky.clear();
  for (const u of starts.keys()) {
    const grid = u.air ? space.sky : space.ground;
    const cell = space.key(u.x, u.y);
    for (let i = -128; i <= 128; i += 128) for (let j = -1; j <= 1; j++) {
      const bucket = grid.get(cell + i + j);
      if (!bucket) continue;
      for (const v of bucket) {
        if (v.side === u.side || dist2(u, v) >= (u.radius + v.radius) ** 2 - 1e-9) continue;
        if (dist2(u, v) >= dist2(starts.get(u), starts.get(v))) continue;
        rejected.add(v);
        rejected.add(u);
      }
    }
    space.reserve(u, u.x, u.y);
  }
  // Set iteration includes new entries. Each body can be reverted only once.
  for (const u of rejected) {
    const p = starts.get(u);
    space.release(u);
    space.reserve(u, p.x, p.y);
    if (u.moving) {
      u.moving = false;
      u.blocked = (p.blocked || 0) + 1;
    }
    for (const [v, q] of starts) {
      if (v.side !== u.side || !!u.air !== !!v.air || rejected.has(v)) continue;
      if (dist2(p, v) < (u.radius + v.radius) ** 2 - 1e-9 && dist2(p, v) < dist2(p, q))
        rejected.add(v);
    }
  }
}

export function separate(world, aims = new Map(), afterMove) {
  const space = new Occupancy(world.c, world.all, world.commands);
  const landing = new Set();
  const siege = space.standard && world.all.find((u) => u.golem && u.hp > 0 && !u.dead);
  for (const u of world.all) {
    if (u === siege) continue;
    if (!occupiesSpace(u)) {
      if (u.dogModule) continue;
      if (u.minion && !u.dead && !u.kind) {
        // Keep the summoned body visually separate from its victim on the
        // first frame. It never reserves ground during the movement pass.
        if (u.family === '2128' && u.fresh) {
          space.place(u);
          if (!u.waiting) space.release(u);
        }
        // Stationary effects never queue for a spawn slot, steer or push.
        u.fresh = u.waiting = u.moving = false;
        u.prevX = u.x;
        u.prevY = u.y;
      }
      continue;
    }
    const air = !!u.air;
    if (u.inSky != null && air !== u.inSky) {
      if (!air) landing.add(u);
      // A form change can put a unit directly above an occupied cell.
      u.fresh = true;
      u.waiting = false;
      u.blocked = u.steer = 0;
      u.squeezing = false;
      u.moving = false;
    }
    u.inSky = air;
    u.pushed = false;
    if (u.fresh || u.waiting) continue;
    // Existing overlaps can survive a change to melee even when both
    // fighters have stopped. Re-seat the later body before walking.
    if (meleeBody(u) && !space.free(u, u.prevX, u.prevY, 'frontage') && space.blocker) {
      u.fresh = true;
      u.squeezing = false;
    } else {
      if (!u.moving && !u.squeezing && !space.free(u, u.prevX, u.prevY) && space.blocker)
        u.squeezing = true;
      space.reserve(u, u.prevX, u.prevY);
    }
  }
  if (siege) clearSiegePath(space, siege, siege.prevX + (siege.moving ? siege.dx : 0));
  for (const u of world.all) {
    if (!occupiesSpace(u)) continue;
    if (u.fresh || u.waiting) {
      if (u.waiting && (world.tick + u.id) % 10) continue;
      u.waiting = false;
      u.fresh = false;
      space.place(u, landing.has(u));
      u.prevX = u.x;
      u.prevY = u.y;
    }
  }
  for (const u of world.all) {
    if (u.engineFixed || u.lift || u.barrageUntil > world.tick) u.warp = null;
    if (!u.warp || !occupiesSpace(u) || u.waiting) continue;
    const { x, y, origin, limit } = u.warp;
    u.warp = null;
    space.release(u);
    let moved = false;
    for (const r of [0, 0.55, 1.1, 1.65])
      for (const [dx, dy] of directions) {
        const a = x + dx * r * (u.side === 'BLUE' ? -1 : 1),
          b = y + dy * r;
        if (origin && dist2(origin, { x: a, y: b }) > limit * limit + 1e-8) continue;
        if (!moved && space.free(u, a, b)) {
          space.reserve(u, a, b);
          u.prevX = a;
          u.prevY = b;
          u.moving = false;
          moved = true;
        }
      }
    if (!moved) space.reserve(u, u.x, u.y);
  }
  const plan = space.standard && planMovement(world, aims);
  if (plan) aims = plan.frozen;
  const final = space;
  for (const u of world.all) {
    const space = plan ? (u.side === 'BLUE' ? plan.blue : plan.red) : final;
    // The mechanical dog can walk but never reserves a cell or pushes allies.
    if (u.dogModule && !u.dead && u.hp > 0) {
      u.fresh = u.waiting = false;
      if (u.moving) {
        const { x, y } = walk(space, u, aims, world.tick);
        u.moving = hypot(x - u.x, y - u.y) > 0.001;
        u.x = x;
        u.y = y;
      }
      continue;
    }
    if (u === siege || !occupiesSpace(u) || u.waiting) continue;
    if (!u.moving) {
      if (u.squeezing || (aims.has(u) && !meleeBody(u))) settle(space, u, aims.get(u), world.tick);
      continue;
    }
    space.release(u);
    const { x, y, squeeze } = walk(space, u, aims, world.tick);
    if (squeeze || u.squeezing) u.squeezing = !!squeeze;
    u.moving = hypot(x - u.x, y - u.y) > 0.001;
    u.blocked = u.moving ? 0 : (u.blocked || 0) + 1;
    space.reserve(u, x, y);
  }
  if (plan) commitMovement(space, plan.starts);
  let landed = false;
  for (const u of world.all)
    if (!u.lift && u.raid && u.raid.at <= world.tick && !u.waiting && u.hp > 0 && landRaid(world, u, space)) landed = true;
  afterMove?.(space);
  return landed;
}
