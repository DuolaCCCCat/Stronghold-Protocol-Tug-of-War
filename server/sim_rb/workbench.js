import { shape, check, applyPatch, validateGlobals } from '../../shared/rb_balance.js';
import { RbWorld } from './RbWorld.js';

export const teamLimit = 12;
export const tickLimit = 1800;
const buffs = { hpMult: 1, atkMult: 1, defMult: 1, resFlatBonus: 0 };

// Both the server and the local WebGL viewer run this exact scenario. Each
// placement has its own owner so simultaneous copies can be credited separately.
export function createDuel(c, units, request) {
  shape(request, ['blue', 'red', 'ticks', 'branches', 'falloff']);
  validateGlobals(request);
  const { ticks = 600 } = request;
  check(Number.isInteger(ticks) && ticks > 0 && ticks <= tickLimit, 'Invalid ticks');
  const defs = new Map(units.filter((u) => u.eligible).map((u) => [u.id, u]));
  const sim = { ...c.sim, branches: request.branches ?? c.sim.branches, falloff: request.falloff ?? c.sim.falloff };
  const world = new RbWorld({ ...c, sim }, {});
  world.all = [];
  const rows = new Map();
  const casts = new Set();
  const count = (u) => {
    const row = rows.get(u?.ownerId);
    if (row && !casts.has(u.id)) {
      row.casts++;
      casts.add(u.id);
    }
  };
  world.onNativeFx = (type, event) => {
    if (type === 'cast') count(world.all.find((u) => u.id === event.id));
  };
  const record = world.stats.damage.bind(world.stats);
  world.stats.damage = (credit, amount, type, kind, target) => {
    record(credit, amount, type, kind, target);
    const source = rows.get(credit.ownerId), victim = rows.get(target.ownerId);
    if (source) source.damage += amount;
    if (victim) victim.taken += amount;
  };
  world.stats.heal = (credit, amount) => {
    const row = rows.get(credit.ownerId);
    if (row) row.healing += amount;
  };
  for (const side of ['BLUE', 'RED']) {
    const team = request[side.toLowerCase()];
    check(Array.isArray(team) && team.length && team.length <= teamLimit, 'Invalid ' + side);
    const lineup = [];
    for (const entry of team) {
      shape(entry, ['unitId', 'count', 'overrides']);
      const { unitId, count = 1, overrides = {} } = entry;
      check(defs.has(unitId), 'Unavailable unit ' + unitId);
      check(Number.isInteger(count) && count > 0 && count + lineup.length <= teamLimit, 'Invalid count');
      const def = applyPatch(structuredClone(defs.get(unitId)), overrides);
      for (let i = 0; i < count; i++) lineup.push(def);
    }
    lineup.forEach((def, i) => {
      const ownerId = rows.size + 1, unitId = def.id;
      const x = (side === 'BLUE' ? -1 : 1) * (2 + Math.floor(i / 4) * 1.6);
      const y = (i % 4 - (Math.min(4, lineup.length - i + i % 4) - 1) / 2) * 1.6;
      rows.set(ownerId, { side, ownerId, unitId, name: def.name, damage: 0, taken: 0, healing: 0, casts: 0 });
      world.defs[unitId] = def;
      world.spawn({ side, ownerId, buffs, spawns: [{ unitId, x, y }] });
      rows.get(ownerId).id = world.all.at(-1).id;
    });
  }

  let winner;
  function advance() {
    if (winner) return;
    casts.clear();
    const before = world.all;
    const clocks = before.map((u) => u.clocks && { ...u.clocks });
    world.stepTick();
    before.forEach((u, i) => {
      const pose = u.leaderPose;
      if (u.castStart === world.tick || u.nativeCast === world.tick ||
        (pose?.start === world.tick && (/skill/i.test(pose.clip) || u.raid)) ||
        (u.clocks && Object.keys(u.clocks).some((k) => clocks[i]?.[k] !== u.clocks[k]))) count(u);
    });
    const sides = new Set(world.all.map((u) => u.side));
    if (sides.size < 2) winner = sides.values().next().value ?? 'DRAW';
    else if (world.tick >= ticks) winner = 'DRAW';
  }
  function result() {
    const seconds = world.tick / 10;
    const survivors = world.all.map(({ id, ownerId, side, unitId, name, hp, maxHp }) =>
      ({ id, ownerId, side, unitId, name, hp: Math.max(0, hp), maxHp }));
    return { ticks: world.tick, seconds, winner, survivors, damageBySide: { ...world.stats.damageBySide },
      stats: [...rows.values()].map((row) => ({ ...row, damageDealt: row.damage, dps: +(row.damage / seconds).toFixed(2) })) };
  }
  return { world, advance, result, get done() { return !!winner; } };
}
