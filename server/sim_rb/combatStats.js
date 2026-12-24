// Side tables keep local observations and attribution out of simulation snapshots and hashes.
const observers = new WeakMap();
const credits = new WeakMap();
// Kit adapters may pass either an engine view or the underlying RB actor.
// Delayed projectiles and summons carry their owner's snapshot in credits.
export function damageSource(credit, source, caster) {
  for (const value of [credit, source, caster]) {
    const actor = value?.unit ?? value;
    if (credits.has(actor) || actor?.ownerId) return actor;
  }
  return source?.unit ?? source ?? caster;
}

export function inheritCredit(effect, source) {
  const credit = credits.get(source) || source;
  if (credit?.ownerId) {
    const { ownerId, side, unitId, outputLedger } = credit;
    credits.set(effect, { ownerId, side, unitId, outputLedger });
  }
  const observer = observers.get(source);
  if (observer) observers.set(effect, observer);
  return effect;
}

// Resolve even after a death summon has outlived its parent. Unowned guards
// and tactical objects have no inherited unit credit.
export function summonCredit(unit) {
  return unit.minion ? credits.get(unit) : undefined;
}

export function recordLoss(target, before, source, type, hitPower) {
  const credit = credits.get(source) || source;
  const lost = Math.max(0, before - Math.max(0, target.hp));
  if (!lost || !credit || target.side === credit.side) return;
  // A projectile or summon can outlive its owner. Attribute only HP actually lost.
  if (target.golem && target.siegeStats) {
    const key = credit.ownerId || credit.kind || credit.structureKind || 'other';
    const { taken } = target.siegeStats;
    taken[key] = (taken[key] || 0) + lost;
  }
  // Per-copy simulation counter. Delayed hits share the original actor's counter.
  if (credit.outputLedger && target.side !== 'NEUTRAL') credit.outputLedger.damage += lost;
  // Record only the lethal hit, including projectiles that outlive their source.
  if (target.kind === 'treasure' && target.hp <= 0 && (credit.side === 'BLUE' || credit.side === 'RED'))
    target.destroyedBy = credit.side;
  const stats = observers.get(target);
  // A hostile structure can damage a player unit without owning a seat.
  if (stats && !target.kind && (credit.side === 'BLUE' || credit.side === 'RED'))
    stats.receive(target, lost, type);
  if (credit.ownerId) stats?.damage(credit, lost, type, target.kind, target, hitPower);
}

// Audit only. Delayed hits and summoned effects inherit the same statistics owner.
export function recordElement(target, source, type, amount, burst) {
  const credit = credits.get(source) || source;
  if (credit?.ownerId && credit.side !== target.side)
    observers.get(target)?.element?.(credit, type, amount, burst);
}

export function recordHeal(target, gain, source) {
  const credit = credits.get(source) || source;
  if (gain > 0 && credit?.side === target.side) observers.get(target)?.heal(credit, gain, target);
}

function row(unitId) {
  const types = { PHYSICAL: 0, ARTS: 0, TRUE: 0, ELEMENT: 0 };
  return { unitId, damage: 0, healing: 0, element: 0, bossDamage: 0, types,
    taken: 0, summonTaken: 0, takenTypes: { ...types } };
}

function receive(r, amount, type, minion) {
  r.taken += amount;
  if (minion) r.summonTaken += amount;
  r.takenTypes[Object.hasOwn(r.takenTypes, type) ? type : 'PHYSICAL'] += amount;
}

function add(r, metric, amount, type, kind) {
  r[metric] += amount;
  if (metric !== 'damage') return;
  r.types[Object.hasOwn(r.types, type) ? type : 'PHYSICAL'] += amount;
  if (kind === 'boss') r.bossDamage += amount;
}

function account(scope, ownerId, side, unitId) {
  let player = scope.get(ownerId);
  if (!player) {
    player = { ...row(), ownerId, side, units: new Map() };
    scope.set(ownerId, player);
  }
  if (unitId && !player.units.has(unitId)) player.units.set(unitId, row(unitId));
  return player;
}

export class CombatStats {
  constructor(selfId) {
    this.selfId = selfId;
    this.structures = new Map();
    this.owners = new Map();
    this.waveOwners = new Map();
    this.match = new Map();
    this.wave = new Map();
    this.waveStart = 1;
    this.damageBySide = { BLUE: 0, RED: 0 };
    this.waveDamageBySide = { BLUE: 0, RED: 0 };
  }
  observe(unit) {
    observers.set(unit, this);
    if (unit.ownerId && unit.unitId && !unit.minion)
      account(this.owners, unit.ownerId, unit.side, unit.unitId);
    if (!unit.minion && unit.ownerId === this.selfId && unit.unitId) this.register(unit.unitId);
  }
  register(unitId, current = true) {
    if (!this.selfId) return;
    if (!this.match.has(unitId)) this.match.set(unitId, row(unitId));
    if (current && !this.wave.has(unitId)) this.wave.set(unitId, row(unitId));
  }
  beginWave(tick) {
    this.waveStart = tick;
    this.wave.clear();
    this.waveOwners.clear();
    this.waveDamageBySide = { BLUE: 0, RED: 0 };
  }
  // Seat totals are reconstructed on every client from the shared waves.
  // Keep gauge buildup separate from effective HP loss and finale tiebreaks.
  credit(ownerId, side, unitId, metric, amount, type, kind) {
    if (!ownerId || !(amount > 0)) return;
    for (const scope of [this.owners, this.waveOwners]) {
      const player = account(scope, ownerId, side, unitId);
      add(player, metric, amount, type, kind);
      if (unitId) add(player.units.get(unitId), metric, amount, type, kind);
    }
  }
  // JSON-safe at the two boundaries only. Copy nested counters so prediction
  // beyond a boss kill cannot inflate the confirmed report.
  snapshot(current = false) {
    const copy = (r) => ({ ...r, types: { ...r.types }, takenTypes: { ...r.takenTypes } });
    return Array.from((current ? this.waveOwners : this.owners).values(), (p) => ({
      ...copy(p), units: Array.from(p.units.values(), copy),
    }));
  }
  element({ ownerId, side, unitId }, type, amount) {
    this.credit(ownerId, side, unitId, 'element', amount);
  }
  outputPercent(ownerId, slots) {
    const player = this.owners.get(ownerId);
    if (!player || !slots.includes(ownerId - 1)) return 0;
    let total = 0;
    for (const slot of slots) {
      const ally = this.owners.get(slot + 1);
      if (ally?.side === player.side) total += ally.damage + ally.element;
    }
    return total ? Math.round((player.damage + player.element) * 100 / total) : 0;
  }
  healingSummary(tick, slots, current = false) {
    const scope = current ? this.waveOwners : this.owners;
    const seconds = Math.max(1, current ? tick - this.waveStart + 1 : tick) / 10;
    const players = [], units = [];
    let total = 0;
    for (const slot of slots) {
      const player = scope.get(slot + 1);
      const healing = player?.healing || 0;
      players.push({ slot, healing });
      total += healing;
      if (player) for (const u of player.units.values()) {
        if (u.healing) units.push({ slot, unitId: u.unitId, healing: u.healing });
      }
    }
    for (const rows of [players, units]) {
      rows.sort((a, b) => b.healing - a.healing);
      for (const r of rows) {
        r.percent = total ? r.healing * 100 / total : 0;
        r.hps = r.healing / seconds;
      }
    }
    return { total, players, units };
  }
  receive(target, amount, type) {
    const owner = target.minion ? summonCredit(target) : target;
    if (!owner?.unitId || !owner.ownerId) return;
    const { ownerId, side, unitId } = owner;
    for (const scope of [this.owners, this.waveOwners]) {
      const player = account(scope, ownerId, side, unitId);
      receive(player, amount, type, target.minion);
      receive(player.units.get(unitId), amount, type, target.minion);
    }
    if (ownerId !== this.selfId) return;
    this.register(unitId);
    receive(this.match.get(unitId), amount, type, target.minion);
    receive(this.wave.get(unitId), amount, type, target.minion);
  }
  damage({ ownerId, side, unitId }, amount, type, kind) {
    this.credit(ownerId, side, unitId || 'commander', 'damage', amount, type, kind);
    // All seats contribute to the tiebreak even when no local player is observing.
    if (side === 'BLUE' || side === 'RED') {
      this.damageBySide[side] += amount;
      this.waveDamageBySide[side] += amount;
      if (this.finalDamage) this.finalDamage[side] += amount;
    }
    if (kind && kind !== 'treasure') {
      const entry = this.structures.get(ownerId) || { side, damage: 0 };
      entry.damage += amount;
      this.structures.set(ownerId, entry);
    }
    // [ASSUMED] Commander actions (e.g. a nuke) have a seat but no unit.
    if (!unitId || ownerId !== this.selfId) return;
    this.register(unitId);
    for (const r of [this.match.get(unitId), this.wave.get(unitId)]) {
      add(r, 'damage', amount, type, kind);
    }
  }
  heal({ ownerId, side, unitId }, amount) {
    this.credit(ownerId, side, unitId, 'healing', amount);
    if (!unitId || !ownerId || ownerId !== this.selfId) return;
    this.register(unitId);
    this.match.get(unitId).healing += amount;
    this.wave.get(unitId).healing += amount;
  }
  structurePercent(ownerId, slots) {
    const entry = this.structures.get(ownerId);
    if (!entry || (slots && !slots.includes(ownerId - 1))) return 0;
    let total = 0;
    for (const [id, other] of this.structures) {
      if (entry.side === other.side && (!slots || slots.includes(id - 1))) total += other.damage;
    }
    return total > 0 ? Math.round(entry.damage / total * 100) : 0;
  }
  summary(tick, current = false, metric = 'damage') {
    // [ASSUMED] Rates include preparation and start over on the actual spawn tick.
    const seconds = Math.max(1, current ? tick - this.waveStart + 1 : tick) / 10;
    const list = [...(current ? this.wave : this.match).values()];
    const incoming = metric === 'taken';
    list.sort((a, b) => incoming ? b.taken - a.taken : b.damage - a.damage);
    const damage = list.reduce((sum, r) => sum + r.damage, 0);
    const healing = list.reduce((sum, r) => sum + r.healing, 0);
    const taken = list.reduce((sum, r) => sum + r.taken, 0);
    const total = incoming ? taken : damage;
    const rows = list.filter(r => !incoming || r.taken > 0).map((r) => ({
      ...r, damageDealt: r.damage, percent: total ? (incoming ? r.taken : r.damage) / total * 100 : 0,
      dps: r.damage / seconds, hps: r.healing / seconds, dtps: r.taken / seconds,
    }));
    // damage and damageDealt expose the same effective HP loss. Gauge
    // accumulation itself never adds HP damage.
    const damageBySide = { ...(current ? this.waveDamageBySide : this.damageBySide) };
    return { damage, damageDealt: damage, damageBySide, healing, taken, rows };
  }
}
﻿
// IndexedDB structured cloning preserves object identity, but not WeakMaps.
// Save only reachable credits, including launched shots whose owner died.
export function captureCredits(state) {
  const seen = new Set(), links = [];
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (observers.has(value) || credits.has(value)) links.push([value, credits.get(value)]);
    for (const child of Object.values(value)) visit(child);
  }
  visit(state);
  return links;
}
export function restoreCredits(stats, links) {
  for (const [value, credit] of links) {
    observers.set(value, stats);
    if (credit) credits.set(value, credit);
  }
}
