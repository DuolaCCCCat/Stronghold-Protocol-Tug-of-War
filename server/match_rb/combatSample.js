import { summonCredit } from '../sim_rb/combatStats.js';
import { RbWorld } from '../sim_rb/RbWorld.js';

export function observeCombat(world) {
  const extra = new Map();
  function counters(u) {
    const owner = u?.minion ? summonCredit(u) : u;
    if (!owner?.ownerId || !owner.unitId) return;
    const key = owner.ownerId + '/' + owner.unitId;
    if (!extra.has(key)) extra.set(key, {
      taken: 0, aliveTicks: 0, summonTaken: 0, summonHits: 0, summonPressure: 0, summonTicks: 0,
    });
    return extra.get(key);
  }
  const damage = world.stats.damage.bind(world.stats);
  world.stats.damage = (source, amount, type, kind, target, hitPower) => {
    damage(source, amount, type, kind);
    const data = counters(target);
    if (!data) return;
    if (target.minion) {
      data.summonTaken += amount;
      data.summonHits++;
      // Keep hit-count pressure separate from real HP loss and the tiebreak.
      data.summonPressure += target.engineHits ? hitPower ?? amount : amount;
    } else data.taken += amount;
  };
  function step() {
    world.stepTick();
    for (const u of world.all) {
      if (u.hp <= 0 || u.dead) continue;
      const data = counters(u);
      if (!data) continue;
      if (u.minion) data.summonTicks++;
      else data.aliveTicks++;
    }
  }
  function snapshot() {
    const stats = world.stats.snapshot();
    for (const player of stats) for (const unit of player.units) {
      const data = extra.get(player.ownerId + '/' + unit.unitId);
      unit.taken = data?.taken ?? 0;
      unit.summonTaken = data?.summonTaken ?? 0;
      unit.summonHits = data?.summonHits ?? 0;
      unit.summonPressure = data?.summonPressure ?? 0;
      unit.summonSeconds = (data?.summonTicks ?? 0) / world.c.sim.tickRateHz;
      unit.aliveSeconds = (data?.aliveTicks ?? 0) / world.c.sim.tickRateHz;
    }
    return stats;
  }
  return { step, snapshot };
}

export function simulate(sample, orders = null) {
  const world = new RbWorld(sample.c, sample.pool);
  for (const packet of sample.history) world.enqueue(packet);
  const tracker = observeCombat(world);
  const observeOrders = orders && trackCommands(world, orders);
  const deployed = new Map();
  let confirmed = 0;
  if (world.lanes) {
    // Planned guard slots include living garrisons. Count only landed copies.
    const spawn = world.spawn.bind(world);
    world.spawn = (seat) => {
      for (const { unitId } of seat.spawns) {
        const key = seat.ownerId + '/' + unitId;
        deployed.set(key, (deployed.get(key) || 0) + 1);
      }
      spawn(seat);
    };
  }
  for (let i = 0; i < sample.endTick; i++) {
    tracker.step();
    observeOrders?.();
    if (world.lanes) for (const e of world.events) {
      if (e.event !== 'LANE_INTERVAL') continue;
      const interval = sample.intervals?.[confirmed++];
      if (interval?.tick !== e.tick || interval.frames !== e.frames || interval.winner !== e.winner)
        throw Error('Lane interval mismatch at tick ' + e.tick);
    }
    world.events.length = 0;
  }
  if (sample.finalStats && (world.tick !== sample.endTick || world.finale?.winner !== sample.winner))
    throw Error('Finale mismatch');
  const stats = tracker.snapshot();
  if (world.lanes) {
    if (world.tick !== sample.endTick || world.lanes.winner !== sample.winner || confirmed !== sample.intervals?.length)
      throw Error('Lane settlement mismatch');
    for (const player of stats) for (const u of player.units)
      u.landed = deployed.get(player.ownerId + '/' + u.unitId) || 0;
  }
  return stats;
}

// Observe the verified replay in the worker only. Never trust a client's
// claimed hit list. A cast may hit over several ticks or never resolve.
function trackCommands(world, orders) {
  const log = new Map();
  for (const o of orders) {
    if (o.orderId == null) continue;
    log.set(o.orderId, o);
    Object.assign(o, { recipients:0, damage:0, healing:0, resolved:false });
  }
  const unique = new Map();
  const mark = (o, ids) => {
    if (!unique.has(o)) unique.set(o, new Set());
    const seen = unique.get(o);
    for (const id of ids) seen.add(id);
    o.recipients = seen.size;
  };
  const { stats } = world;
  const damage = stats.damage.bind(stats), receive = stats.receive.bind(stats);
  stats.damage = (u, amount, ...args) => {
    damage(u, amount, ...args);
    if (u.kind === 'commander' && log.has(u.orderId)) log.get(u.orderId).damage += amount;
  };
  stats.receive = (v, amount, ...args) => {
    receive(v, amount, ...args);
    if (v.decoy && log.has(v.orderId)) {
      const o = log.get(v.orderId);
      o.absorbed = (o.absorbed ?? 0) + amount;
    }
  };
  world.onFocusShot = (id, owner) => {
    const o = log.get(id);
    if (!o) return;
    o.focusShots = (o.focusShots ?? 0) + 1;
    if (owner !== o.ownerId) o.partnerShots = (o.partnerShots ?? 0) + 1;
  };
  // Only count complete observation windows. A match ending or cutting over
  // to the finale before 3 seconds is not a death for every deployed unit.
  const follow = [];
  return () => {
    if (world.finale) return;
    while (follow.length && follow[0].until <= world.tick) {
      const { order, ids } = follow.shift();
      order.checked3s = ids.length;
      order.alive3s = world.all.filter(u => ids.includes(u.id) && !u.dead && u.hp > 0).length;
    }
    for (const p of world.commands ?? []) {
      const o = log.get(p.orderId);
      if (!o || o.resolved) continue;
      mark(o, p.actualHits ?? p.frozenIds ?? []);
      if (p.doneTick == null) continue;
      o.resolved = true;
      if (p.action === 'denial') {
        o.damaged = p.actualHits.length;
        o.healed = p.healed.length;
        mark(o, p.healed.map(u => u.id));
        o.healing = p.healed.reduce((sum, u) => sum + u.gain, 0);
      }
      if (p.action === 'relay') {
        o.candidates = p.landings.length;
        o.forward = p.side === 'BLUE' ? p.to.x > p.x : p.to.x < p.x;
        const arrivals = p.landings.filter(v => v.moved);
        o.teammates = arrivals.filter(v => v.ownerId !== p.ownerId).length;
        o.distance = arrivals.reduce((n, v) => n + Math.hypot(v.x - v.fromX, v.y - v.fromY), 0);
        o.landings = p.landings;
        if (arrivals.length) follow.push({ order:o, ids:p.actualHits, until:world.tick + 3 * world.c.sim.tickRateHz });
      }
    }
  };
}

