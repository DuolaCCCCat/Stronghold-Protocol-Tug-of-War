import { FRONT, STANDARD_RULES, mineY, road, surface, linked, MINE_Y, MINE_RADIUS, HALF_WIDTH, BRIDGE_HALF, STORM_RADIUS } from '../../shared/rb_threeLane.js';
import { hypot } from '../sim/detmath.js';
import { standardRow, standardDepth } from '../../shared/rb_standardFormation.js';
import { retireKit } from './stronghold.js';
import { placeFormation } from './collision.js';

const dir = (u) => u.side === 'BLUE' ? 1 : -1;
const key = (u) => [u.slot, u.cardId, u.assignment].join('/');
export const atMine = (u) => u.x ** 2 + (u.y - mineY(u.lane)) ** 2 <= MINE_RADIUS ** 2;

// A retired guard has no combat, vision, capture or reward rights. Keep its
// exit path in the replayed lane state, separate from the new active revision.
function withdraw(w, u) {
  if (u.waiting || u.dead || u.hp <= 0) return;
  const path = road(u.side, u.postLane || u.lane, 'guard');
  const x = dir(u) * u.x, y = Math.abs(u.y);
  let waypoints;
  if (y <= HALF_WIDTH) waypoints = [path[0]];
  else if (u.task === 'raid' && y < Math.abs(path[4].y) - MINE_RADIUS)
    waypoints = [{ x: 0, y: 0 }, path[0]];
  else if (x < -24) waypoints = y > 10 ? [path[1], path[0]] : [path[0]];
  else if (x < -20) waypoints = [path[1], path[0]];
  else if (x < -6) waypoints = [path[2], path[1], path[0]];
  else waypoints = path.slice().reverse();
  const exit = { id: u.id, unitId: u.unitId, side: u.side, lane: u.lane, ownerId: u.ownerId,
    hp: u.hp, maxHp: u.maxHp, radius: u.radius, speed: Math.max(1.5, u.speed), air: u.air,
    x: u.x, y: u.y, moving: true, facing: -dir(u), task: 'return', waypoints };
  (w.lanes.returning ??= []).push(exit);
}
export function marchHome(w) {
  const exits = w.lanes.returning;
  if (!exits?.length) return;
  w.lanes.returning = exits.filter((u) => {
    const p = u.waypoints[0];
    const dx = p.x - u.x, dy = p.y - u.y;
    const distance = hypot(dx, dy), stride = u.speed / 10;
    const step = distance <= stride ? 1 : stride / distance;
    u.prevX = u.x;
    u.prevY = u.y;
    u.x += dx * step;
    u.y += dy * step;
    if (Math.abs(dx) > 0.02) u.facing = Math.sign(dx);
    if (step === 1) u.waypoints.shift();
    if (u.waypoints.length) return true;
    w.events.push({ event: 'RECALL', tick: w.tick, x: u.x, y: u.y, id: u.id });
    return false;
  });
}

// Divert a live body without a teleport, health reset or a second spawn.
// The same bridge carries flanking columns and released guards. A raid
// keeps its original post key until death or an explicit reassignment.
function enterBridge(u) {
  u.route = road(u.side, u.lane, 'raid');
  u.leg = 1;
  u.crossing = true;
  u.anchor = null;
  u.stationed = false;
  u.supply = false;
  u.eligibleTicks = 0;
  delete u.ramp;
}

export function advanceJunction(u) {
  if (!u.route || u.lane === 'mid' || u.waiting || u.hp <= 0) return;
  if (!u.crossing) {
    if (u.task === 'main' && atMine(u)) enterBridge(u);
    return;
  }
  // Switch lanes only once the body fits on the central street. Until then
  // an off-axis goal must not pull it diagonally into the gap beside the bridge.
  if (Math.abs(u.y) > HALF_WIDTH-u.radius || u.x*u.x+u.y*u.y > STORM_RADIUS**2) return;
  u.crossing = false;
  u.lane = 'mid';
  u.route = road(u.side, 'mid');
  u.leg = 1;
  u.eligibleTicks = 0;
}

function reassignToMain(u, spawn) {
  const wasPosted = u.task === 'guard';
  delete u.sourceKey;
  delete u.postLane;
  delete u.medic;
  delete u.fast;
  u.task = 'main';
  u.assignment = spawn.assignment;
  u.anchor = null;
  u.stationed = false;
  u.eligibleTicks = 0;
  if (wasPosted) {
    u.route = road(u.side, u.lane);
    if (atMine(u)) enterBridge(u);
  }
}

// [ASSUMED] The two boards project into one street. Never give a seat a
// permanent north/south offset. At the same position, advance the melee
// screen first, then alternate seat priority by cell. Keep a displaced
// fighter's assigned row so it can walk back into line once space opens.
function landStandard(w, packet) {
  const live = new Set(), copied = new Set(), groups = new Map();
  const stamp = (u) => u.extra ? u.slot + '/copy/' + (u.reinforcement ?? 0) : u.slot + '/VI';
  // Reassigning the second target to the first mark must not duplicate
  // a surviving copy of the same card, even when the first mark is free.
  const origin = u => u.slot + '/' + u.cardId;
  for (const u of w.all) {
    if (u.slot == null || u.dead || u.hp <= 0 || u.minion || !(u.extra || u.tier === 6)) continue;
    live.add(stamp(u));
    if (u.extra) copied.add(origin(u));
  }
  const plans = packet.seats.map((seat) => {
    const spawns = [];
    for (const s of seat.spawns) {
      const d = w.defs[s.unitId];
      const row = s.row ?? s.offset + 3.5, col = s.col ?? Math.round(s.x * dir(seat) + w.c.lanes.end - .5);
      const lateral = standardRow(row);
      const body = { ...s, slot: seat.slot, deployed: w.tick, standard: true, row, col,
        lateral, x: -dir(seat) * standardDepth(col, w.c.lanes), y: lateral };
      if (s.extra || d.tier === 6) {
        const id = stamp(body);
        if (live.has(id) || (s.extra && copied.has(origin(body)))) continue;
        live.add(id);
        if (s.extra) copied.add(origin(body));
      }
      spawns.push(body);
      const key = seat.side + '/' + (d.roleGroup === 'AIR' || d.casting?.type === 'leizi2');
      if (!groups.has(key)) groups.set(key, []);
      const radius = d.bodyRadius ?? Math.min(0.5, w.c.sim.collisionRadius +
        (d.roleGroup === 'TANK' ? 0.08 : 0) + (d.tier >= 4 ? 0.05 : 0));
      groups.get(key).push({ body, radius, sign: dir(seat),
        priority: (!d.melee ? 4 : 0) + (s.extra ? 2 : 0) + ((row + col + seat.slot % w.c.rules.slotSpan) % 2) });
    }
    return { ...seat, spawns };
  });
  // [ASSUMED] If both players fill the same rank, split only the overflow
  // onto the closest free ranks. Keep lateral so it can reform on the march.
  // Even the largest bodies fit five per rank (40 spaces for <=32 bodies).
  const order = (a, b) => b.body.col - a.body.col || a.priority - b.priority ||
    a.body.row - b.body.row || a.body.cardId - b.body.cardId;
  const rows = [];
  for (const group of groups.values()) {
    const ranks = Array.from({ length: w.c.map.spawnBoard.rows }, () => []);
    const room = ranks.map(() => w.c.lanes.end - w.c.lanes.core + 0.01);
    const overflow = [];
    const put = (u, i) => {
      room[i] -= 2 * u.radius + 0.01;
      ranks[i].push(u);
      u.body.y = standardRow(i);
    };
    for (const u of group.sort(order)) {
      if (room[u.body.row] >= 2 * u.radius + 0.01) put(u, u.body.row);
      else overflow.push(u);
    }
    for (const u of overflow) {
      const r = u.body.row;
      let best = -1;
      for (let i = 0; i < room.length; i++)
        if (room[i] >= 2 * u.radius + 0.01 && (best < 0 || Math.abs(i - r) < Math.abs(best - r))) best = i;
      put(u, best < 0 ? r : best);
    }
    rows.push(...ranks);
  }
  for (const row of rows) {
    row.sort(order);
    let depth = w.c.lanes.core;
    for (const { body, sign, radius } of row) {
      const stacked = row.some(({ body: other }) => other !== body && other.col === body.col);
      const centre = Math.max(depth + radius, -sign * body.x - (stacked ? 0.5 : 0));
      body.x = -sign * centre;
      depth = centre + radius + 0.01;
    }
    depth = w.c.map.corridor.walkableXBounds[1];
    for (let i = row.length - 1; i >= 0; i--) {
      const { body, sign, radius } = row[i];
      const centre = Math.max(w.c.lanes.core + radius, Math.min(depth - radius, -sign * body.x));
      body.x = -sign * centre;
      depth = centre - radius - 0.01;
    }
  }
  const start = w.all.length;
  for (const seat of plans) w.spawn(seat);
  placeFormation(w, start);
}

export function landWave(w, packet) {
  if (w.c.lanes?.standard === true) return landStandard(w, packet);
  const posts = new Map(), main = new Map(), transferred = new Set();
  const teams = new Map();
  for (const seat of packet.seats) {
    const group = seat.side + seat.lane;
    if (!teams.has(group)) teams.set(group, []);
    teams.get(group).push(seat.slot);
    for (const card of seat.spawns) {
      if (card.task === 'guard') posts.set(key(card), seat);
      else if (card.task === 'main' && !card.extra) main.set(card.slot + '/' + card.cardId, card);
    }
  }
  const live = new Set(), retired = new Set();
  w.all = w.all.filter((u) => {
    if (!u.sourceKey) return true;
    const seat = posts.get(u.sourceKey);
    if (!seat) {
      const spawn = main.get(u.slot + '/' + u.cardId);
      if (spawn && spawn.unitId === u.unitId && !transferred.has(spawn) &&
          !u.waiting && !u.dead && u.hp > 0) {
        reassignToMain(u, spawn);
        transferred.add(spawn);
        return true;
      }
      retireKit(u);
      retired.add(u.id);
      withdraw(w, u);
      return false;
    }
    u.medic = seat.medic;
    live.add(u.sourceKey);
    return true;
  });
  if (retired.size) w.attacks = w.attacks.filter((a) => !retired.has(a.source));
  const plans = packet.seats.map((seat) => {
    const slots = teams.get(seat.side + seat.lane);
    const formation = slots.indexOf(seat.slot) - (slots.length - 1) / 2;
    const spawns = seat.spawns.filter((s) => !transferred.has(s) &&
      (s.task !== 'guard' || !live.has(key(s)))).map((s) => {
      const guard = s.task === 'guard';
      const row = guard ? s.post + (seat.slot % w.c.rules.slotSpan) * 2 : 0;
      const sign = dir(seat);
      return { ...s, deployed: w.tick, y: (s.y + (guard ? 0 : formation * 4)) * (guard ? 1 : 0.91),
        route: w.c.lanes.front ? [{ x: -sign * (FRONT.end - 3), y: 0 }, { x: 0, y: 0 }, { x: sign * FRONT.core, y: 0 }]
          : road(seat.side, s.lane, s.task), leg: 1, supply: s.lane !== 'mid',
        lateral: guard ? (row - 1.5) * 0.52 : (s.offset + formation * 4) * (s.lane === 'mid' ? 0.92 : 0.28),
        ...(guard && { sourceKey: key(s), fast: seat.fast, medic: seat.medic,
          anchor: { x: -sign * (1 + Math.floor(row / 2) * 1.25), y: mineY(s.lane) + (row % 2 ? 0.9 : -0.9) } }) };
    });
    return { ...seat, spawns };
  });
  const start = w.all.length;
  for (const seat of plans) w.spawn(seat);
  placeFormation(w, start);
}

export function executeOrder(w, p) {
  if (p.action === 'scan') {
    w.lanes.scans.push({ x: p.x, y: p.y, side: p.side, until: w.tick + w.c.tech.scanner.duration });
    return;
  }
  for (const u of w.all) {
    if (u.ownerId !== p.ownerId || u.lane !== p.lane || u.task !== 'guard' || !atMine(u) ||
        u.waiting || !p.sources.some(([id, rev]) => id === u.cardId && rev === u.assignment)) continue;
    u.task = 'raid';
    u.postLane = u.lane;
    enterBridge(u);
  }
}

export function canStand(u, x, y) {
  // The occupancy grid enforces rectangular bounds. A standard street has
  // no holes or ramps, and only the current holder must stay inside the hub.
  if (u.standard) return !u.hold || x * x + y * y <= STANDARD_RULES.radius ** 2;
  const area = surface(x, y, u.radius);
  if (!area) return false;
  if (u.anchor && u.stationed && (x - u.anchor.x) ** 2 + (y - u.anchor.y) ** 2 > 25) return false;
  if (area === 'outer') return (y < 0 ? 'north' : 'south') === u.lane &&
    (u.task === 'main' || u.task === 'guard') && x * dir(u) < 0;
  if (u.lane === 'mid' && area !== 'mid') return false;
  if (area !== 'mid' && u.lane && area !== u.lane) return false;
  if (u.hold && x * x + y * y > STORM_RADIUS ** 2) return false;
  return true;
}

export function canEngage(u, v) {
  if (!linked(u, v)) return false;
  if (u.golem) return v.side !== u.side &&
    (v.kind === 'outpost' || v.kind === 'statue' || v.kind === 'boss');
  // No backdoor shots from either flank. Mid rules apply after the junction.
  if (v.kind && u.lane && u.lane !== 'mid' && u.side !== v.side) return false;
  return true;
}

// The walkable deck extends far beyond the ramp mouth. A lateral push or
// pursuit can leave a column aiming at the far end through empty space.
// [ASSUMED] Check forward projection every 10 walking ticks. Steer back on
// the deck to the nearest part of the mouth that clears this body's radius.
function rampReturn(u, start, end) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const depth = Math.sign(dy) * u.y, edge = HALF_WIDTH - u.radius;
  if (depth > edge) {
    if (u.ramp) delete u.ramp;
    return null;
  }
  const along = ((u.x - start.x) * dx + u.y * dy) / hypot(dx, dy);
  const state = u.ramp ??= { along, steps: 0, returning: false };
  const centre = start.x + dx * edge / Math.abs(dy);
  const offset = u.x - centre;
  const clearance = (BRIDGE_HALF - u.radius) * hypot(dx, dy) / Math.abs(dy);
  if (++state.steps >= 10) {
    if (along - state.along < 0.15 && Math.abs(offset) > clearance && depth > edge - 1)
      state.returning = true;
    state.steps = 0;
    state.along = along;
  }
  if (offset * Math.sign(dx) > clearance && depth >= edge - 0.25) state.returning = true;
  if (!state.returning) return null;
  const safe = clearance * 0.65;
  if (Math.abs(offset) <= safe + 0.12) {
    delete u.ramp;
    return null;
  }
  return { x: centre + Math.sign(offset) * safe, y: Math.sign(dy) * (edge - 0.2) };
}

// Progress by passing the end section, not by touching a single waypoint.
export function march(u, goal, all, speed) {
  const path = u.route;
  const sign = dir(u);
  const post = u.task === 'guard';
  const crossing = u.crossing;
  const branch = !crossing && (u.task === 'main' || post) && u.lane !== 'mid';
  const onDeck = Math.abs(u.y) <= HALF_WIDTH - u.radius;
  if (branch && onDeck && u.x * sign < 0 && u.leg > 1) {
    u.leg = 1;
    u.supply = true;
  }
  let end = path[u.leg], start = path[u.leg - 1];
  while (!crossing && u.leg < path.length - 1 && !(branch && u.leg === 1 && onDeck) &&
      (u.x - end.x) * (end.x - start.x) + (u.y - end.y - u.lateral) * (end.y - start.y) >= -0.15 * hypot(end.x - start.x, end.y - start.y)) {
    start = end;
    end = path[++u.leg];
  }
  if (u.supply && u.leg >= 4) u.supply = false;
  if (post && atMine(u)) u.stationed = true;
  const follow = !crossing && goal && goal.side && !goal.supply && canEngage(u, goal) &&
    (!branch || u.leg >= 4) && (!post || u.stationed) &&
    (!u.hold || goal.x ** 2 + goal.y ** 2 < STORM_RADIUS ** 2);
  const offset = u.lateral;
  let x = end.x, y = end.y + offset;
  if (follow) {
    x = goal.x;
    y = goal.y;
    if (u.anchor && (x - u.anchor.x) ** 2 + (y - u.anchor.y) ** 2 > 25) {
      x = u.anchor.x;
      y = u.anchor.y;
    }
  } else if (crossing) {
    // Approach the near end of the mouth, never return to the mine centre.
    // Once lined up, walk along the bridge instead of chasing across its rail.
    const clear = (BRIDGE_HALF-u.radius)*.9;
    x = Math.max(-clear*.75, Math.min(clear*.75, offset));
    y = Math.abs(u.x) > clear && Math.abs(u.y) > MINE_Y-MINE_RADIUS ?
      Math.sign(u.y)*(MINE_Y-MINE_RADIUS) : 0;
  } else if (branch && u.leg === 1) {
    const gate = rampReturn(u, start, end);
    if (gate) ({ x, y } = gate);
  } else if (post && u.stationed) {
    x = u.anchor.x;
    y = u.anchor.y;
  } else if (u.hold && u.x * sign > STORM_RADIUS * 0.6) return;
  if (!follow && !post && u.contactTick == null && !u.melee && u.role !== '突击') {
    for (const v of all) {
      if (v.side !== u.side || v.lane !== u.lane || v.task !== u.task || v.roleGroup !== 'TANK' ||
          v.hp <= 0 || v.waiting || v.contactTick != null || v.leg !== u.leg) continue;
      if ((v.x - u.x) * sign < 0.8 && (v.x - u.x) * sign > -2) speed = Math.min(speed, v.speed / 10);
    }
  }
  if (post && u.fast && u.leg <= 2 && u.x * sign < -19) speed *= 1.25;
  const dx = x - u.x, dy = y - u.y, length = hypot(dx, dy);
  if (length < 0.1) return;
  const step = Math.min(1, speed / length);
  u.dx = dx * step;
  u.dy = dy * step;
  u.moving = true;
  if (Math.abs(dx) > 0.1) u.facing = Math.sign(dx);
}
