import { canonicalRole, roles } from '../../shared/rb_roles.js';
import { onBench, tacticalAt } from '../../shared/rb_rules.js';

const types = ['medical', 'shield', 'aim', 'speed', 'originium'];
function cells({ cols, rows }) {
  return Array.from({ length: rows * cols }, (_, i) => ({ col: i % cols, row: Math.floor(i / cols) }));
}

// Column 9 is the front on both boards. Rendering and spawn mapping mirror red.
export function rollTiles(plot, count, rng) {
  const free = cells(plot);
  return Array.from({ length: count }, () => {
    const type = rng.pick(types);
    const front = type === 'medical' || type === 'shield';
    const tile = rng.pick(front ? free.filter((t) => t.col >= plot.cols / 2) : free);
    free.splice(free.indexOf(tile), 1);
    return { ...tile, type };
  });
}

function available(plot, p, fixed) {
  const occupied = new Set(fixed.filter((u) => !onBench(u) && u.col < plot.cols).map((u) => u.row * plot.cols + u.col));
  return cells(plot).filter(({ col, row }) =>
    !occupied.has(row * plot.cols + col) && !tacticalAt(p, col, row));
}

export function mergeCell(plot, p, materials, tier) {
  const [a] = materials;
  if (tier === 5 && a.col >= plot.cols) {
    return available(plot, p, p.plotUnits.filter((u) => !materials.includes(u)))[0];
  }
  if (tier !== 6 || !tacticalAt(p, a.col, a.row)) return a;
  // [ASSUMED] Manhattan distance, then stable row/column order. All materials vacate.
  const distance = (u) => Math.abs(u.col - a.col) + Math.abs(u.row - a.row);
  return available(plot, p, p.plotUnits.filter((u) => !materials.includes(u)))
    .sort((x, y) => distance(x) - distance(y))[0];
}

export function quickSort(plot, p, defs) {
  const fixed = [], moving = [];
  for (const u of p.plotUnits) {
    if (onBench(u) || u.col >= plot.cols) continue;
    (u.locked || tacticalAt(p, u.col, u.row) ? fixed : moving).push(u);
  }
  const rank = (d) => roles.indexOf(canonicalRole(d.role));
  moving.sort((a, b) => {
    const x = defs[a.unitId], y = defs[b.unitId];
    return rank(x) - rank(y) || y.tier - x.tier || a.id - b.id;
  });
  // [ASSUMED] Fill each rank from its centre outwards.
  const centrality = (u) => Math.abs(2 * u.row + 1 - plot.rows);
  const free = available(plot, p, fixed)
    .sort((a, b) => b.col - a.col || centrality(a) - centrality(b) || a.row - b.row);
  const groups = [];
  for (const u of moving) {
    const role = rank(defs[u.unitId]);
    if (groups.at(-1)?.role !== role) groups.push({ role, units: [] });
    groups.at(-1).units.push(u);
  }
  // At most four boundaries (16 layouts). Prefer the most separate columns,
  // breaking ties from the front. Packing without gaps always fits: every
  // movable piece already occupies one of the available cells.
  let best, most = -1;
  function plan(starts, next, separate) {
    if (next > free.length) return;
    const group = groups[starts.length];
    if (!group) {
      if (separate > most) {
        most = separate;
        best = starts;
      }
      return;
    }
    let fresh = next;
    while (fresh < free.length && next && free[fresh].col === free[next - 1].col) fresh++;
    plan([...starts, fresh], fresh + group.units.length, separate + 1);
    if (fresh !== next) plan([...starts, next], next + group.units.length, separate);
  }
  plan([], 0, 0);
  groups.forEach(({ units }, i) => {
    units.forEach((u, j) => Object.assign(u, free[best[i] + j]));
  });
}
