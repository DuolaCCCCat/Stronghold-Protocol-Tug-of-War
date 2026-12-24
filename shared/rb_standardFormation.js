// The plot uses one square per cell. Scale by the actual deployment pitch
// to compare a range with each neighbour. Positive y is south.
export const HALF_BAND = 2.25;
export const preferredRow = (u, v) => Math.abs(v.y - u.y) <= HALF_BAND;
export const ROW_PITCH = 1.5;
export const COL_PITCH = 1.12;
export const SELF = 1.5;
export const standardRow = (row) => (row - 3.5) * ROW_PITCH;
export const standardDepth = (col, lanes) => lanes.core + 1.5 + (5 - col) * COL_PITCH;
export const directed = (u) => !u.kind && !u.golem && !u.patrol && !u.healOnly &&
  !u.supportOnly && !u.melee && u.range >= 2;
