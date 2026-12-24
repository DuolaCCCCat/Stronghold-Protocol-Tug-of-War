export function rankUnits(units, { tier, role, metric, minimum, query }, name) {
  const text = query.trim().toLowerCase();
  return units.filter(u => (!tier || u.tier === tier) && (!role || u.role === role) &&
    u.heldSeats >= minimum && (name(u) + ' ' + u.id).toLowerCase().includes(text))
    .sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1) ||
      b.heldSeats - a.heldSeats || b.spawns - a.spawns || a.id.localeCompare(b.id));
}
