// [ASSUMED] Empty formation squares are positioning choices, not extra population.
import { onBench, pair } from '../../shared/rb_rules.js';
import { frontline } from '../sim_rb/merge.js';

export function standardSeat(p, c) {
  p.standard = true;
  p.capacity = c.lanes.capacity;
  p.benches = Array.from({ length: 6 }, (_, i) => ({ col: -1, row: i + 1 }));
  p.levels.M = 1;
  p.autoMerge = 0;
  p.autoMergeTier = 3;
  p.extraSlot = false;
  p.everThird = false;
}

export function openCell(p, plot) {
  const active = p.plotUnits.filter(u => !onBench(u));
  const clear = ({ col, row }) => !p.plotUnits.some(u => u.col === col && u.row === row);
  if (active.length >= p.capacity) return p.benches.find(clear);
  const order = p.slot % 3 === 0 ? [3,2,4,1,5,0,6,7] : [4,5,3,6,2,7,1,0];
  for (const col of [4,3,5,2,1,0]) for (const row of order) {
    if (col < plot.cols && row < plot.rows && clear({ col, row })) return { col, row };
  }
}

export function updateMarks(p, defs) {
  const options = p.plotUnits.filter(u => !onBench(u) && defs[u.unitId].tier <= 2);
  const legal = id => options.some(u => u.id === id);
  if (!legal(p.secondTarget)) p.secondTarget = null;
  if (!legal(p.randomSpawnTargetPlotUnitId)) {
    const free = options.filter(u => u.id !== p.secondTarget);
    p.randomSpawnTargetPlotUnitId = (free.find(u => frontline(defs[u.unitId])) || free[0])?.id ?? null;
  }
  if (p.extraSlot && !p.secondTarget) {
    const first = options.find(u => u.id === p.randomSpawnTargetPlotUnitId);
    p.secondManual = false;
    p.secondTarget = options.filter(u => u !== first)
      .sort((a,b) => Math.abs(b.row-first.row) - Math.abs(a.row-first.row) || a.id-b.id)[0]?.id ?? null;
  }
}

export function safePair(p, defs, limit, bots = false) {
  const front = p.plotUnits.filter(u => !onBench(u) && frontline(defs[u.unitId]));
  const protectedIds = new Set([p.randomSpawnTargetPlotUnitId]);
  if (front.length === 1) protectedIds.add(front[0].id);
  if (p.secondManual) protectedIds.add(p.secondTarget);
  const options = p.plotUnits.map(u => protectedIds.has(u.id) ? { ...u, locked: true } : u);
  // A bot may queue its VI. Leave manual player's pending materials alone.
  if (bots && !p.reservation) options.sort((a,b) => defs[b.unitId].tier - defs[a.unitId].tier);
  // Automatic merges lead with the deployed material. For a manual drag
  // the player always determines the destination with the first card.
  const next = () => {
    // A human's automation never spends the one-off commander material.
    const ids = pair({ ...p, plotUnits: options, wildcard: bots ? p.wildcard : null }, defs, undefined, limit);
    if (ids && ids[1] !== p.wildcard?.id && onBench(options.find(u => u.id === ids[0])) &&
        !onBench(options.find(u => u.id === ids[1]))) ids.reverse();
    return ids;
  };
  const ids = next();
  // Two usable tanks can otherwise disappear in the same automatic merge.
  if (ids && front.length === 2 && front.every(u => ids.includes(u.id))) {
    const i = options.findIndex(u => u.id === front[0].id);
    options[i] = { ...options[i], locked: true };
    return next();
  }
  return ids;
}
