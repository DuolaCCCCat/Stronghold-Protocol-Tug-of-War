import { aimBonus, basicHealRange, markedCard, canMerge, facilityAt, tacticalAt } from '../../shared/rb_rules.js';
import { directed, HALF_BAND } from '../../shared/rb_standardFormation.js';

// In three lanes the whole red board mirrors the blue board. Classic mode
// mirrors only the soldiers. Network columns and north/south never change.
export function plotX(plot, col, size = 1) {
  const reverse = plot.flip && (plot.standard || plot.postCount || (col >= 0 && col < plot.cols));
  return plot.originX + (reverse ? plot.cols - col - size : col) + size / 2;
}

export function layoutPlots({ bluePlots, redPlots, cols, rows, facilityCols, postCount }) {
  return [...bluePlots, ...redPlots].map((plot) => {
    const flip = plot.slot >= bluePlots.length;
    const left = plot.originX - (plot.standard && flip ? 0 : facilityCols);
    const width = cols + facilityCols + (postCount ? 2 : 0);
    const cx = left + width / 2, cz = plot.originY + rows / 2;
    return { ...plot, ...(postCount && { postCount }), cols, rows, cx, cz, flip, left, width, facilityCols };
  });
}

// Standard 2v2. The A seats face each other on the northern pair.
export function commanderSeats(plots) {
  return plots.filter(p => p.standard && !p.inactive).map(p => ({
    slot: p.slot, flip: p.flip, x: p.flip ? 1.39 : -1.39,
    z: p.cz + (p.slot % 3 ? 1.63 : -1.63), level: .34,
  }));
}

export function plotCell(plot, x, z) {
  const i = Math.floor(x - plot.originX), row = Math.floor(z - plot.originY);
  const validRow = row >= 0 && row < plot.rows;
  const col = plot.flip && (plot.standard || plot.postCount || (i >= 0 && i < plot.cols)) ? plot.cols - 1 - i : i;
  const inside = validRow && col >= 0 && col < plot.cols;
  const workshop = validRow && col >= -plot.facilityCols && col < 0 &&
    (!plot.standard || (row > 0 && row < plot.rows - 1));
  if (plot.postCount && validRow && col >= plot.cols && col < plot.cols + 2 &&
      row % 2 * 2 + col - plot.cols < plot.postCount)
    return { col, row, inside: true, workshop: false, post: true };
  return { col, row, inside, workshop };
}

// Anchor to the card or its tentative destination on the player's board.
export function standardForecast(g, plot) {
  const { hover, movingId, self, world } = g;
  if (!g.c.lanes?.standard || world.finale || (g.action && g.action !== 'move')) return null;
  const drag = g.action === 'move';
  const moving = self.plotUnits.find((u) => u.id === (drag ? movingId : g.selected));
  if (!moving || (drag && (!hover?.inside || (!g.valid && hover.unit?.id !== movingId) ||
      (hover.unit && canMerge(self, world.defs, movingId, hover.unit.id))))) return null;
  const { col, row } = drag ? hover : moving;
  if (col < 0) return null;
  const d = world.defs[moving.unitId];
  if (!d) return null;
  const base = d.healOnly ? basicHealRange(d) : d.supportOnly ? d.auraRange : d.range;
  if (!(base > 0)) return null;
  const tile = d.supportOnly || (d.healOnly && d.casting?.type !== 'veil') ? 0 :
    aimBonus({ tier: d.tier, tactical: tacticalAt(self, col, row) });
  const range = base + (markedCard(self, moving) ? .5 : 0) + tile;
  const sign = self.side === 'BLUE' ? 1 : -1;
  plot ??= layoutPlots(g.c.map.plot)[g.slot ?? self.slot];
  return {
    x: plotX(plot, col), y: plot.originY + row + .5, sign, range,
    band: g.c.lanes.strip !== false && directed(d) ? HALF_BAND : 0,
  };
}

// A stable ID follows a moving unit. A new occupant must not inherit its card.
export function inspectPlot(g, alliedPlots, { x, y }) {
  if (g.world.finale) return null;
  for (const plot of alliedPlots) {
    const { slot } = plot;
    const mine = slot === g.slot;
    const p = mine ? g.self : g.players[slot];
    if (!p || p.side !== g.self.side) continue;
    const { col, row, inside, workshop } = plotCell(plot, x, y);
    if (p.wildcard && col === p.wildcard.col && row === p.wildcard.row)
      return { slot, key: 'wildcard', id: p.wildcard.id };
    if (workshop) {
      const key = facilityAt(p, col, row);
      if (key === 'bench') {
        const unit = p.plotUnits.find((u) => u.col === col && u.row === row);
        if (unit) return mine ? null : { slot, key: 'unit', id: unit.id };
        return { slot, key, col, row };
      }
      if (key === 'pylon') return { slot, key, col, row };
      if (key && !mine) return { slot, key };
    }
    if (!inside) continue;
    const unit = p.plotUnits.find((u) => u.col === col && u.row === row);
    if (unit) return mine ? null : { slot, key: 'unit', id: unit.id };
    if (tacticalAt(p, col, row)) return { slot, key: 'tile', col, row };
  }
  return null;
}

// Fit the soldier grid at the narrower near edge of the perspective view.
// Compensate for the normal portrait scale before cameraFrame applies it.
export function recruitFrame(plot, aspect) {
  const scale = Math.max(1, Math.min(2.4, 1.62 / aspect));
  // Leave the near row above the floating dock on a full-height canvas.
  const height = Math.max(plot.rows + 1.75, (plot.cols + 1.6) / aspect);
  return [plot.originX + plot.cols / 2, plot.cz + 0.55, height / scale];
}

export const AIM_SPAN = 17;
export const FIELD_FOV = 26;
export const TILT_Y = 0.82904, TILT_Z = 0.55947;
export const portrait = (w, h) => w < h;
export const ZOOM_STEP = 1.14;

export function openingView(plot) {
  if (plot.front) return [0, 0, Infinity];
  if (plot.postCount) return [plot.cx * 0.57, plot.cz * 0.44, 23];
  // Keep the centre line and island centre in view at the new cap.
  return [plot.cx, plot.cz - 5, Infinity];
}

// Coordinates relative to the HUD's safe rectangle inside the field.
export function detailPosition(x, y, gap, width, height, cardWidth, cardHeight, forward = 0) {
  const right = width - x, below = height - y;
  let left = x - cardWidth / 2, top = y - cardHeight / 2;
  const leftGap = forward < 0 ? Math.max(gap, -forward + 8) : gap;
  const rightGap = forward > 0 ? Math.max(gap, forward + 8) : gap;
  if (forward > 0 && x >= cardWidth + leftGap) left = x - leftGap - cardWidth;
  else if (right >= cardWidth + rightGap) left = x + rightGap;
  else if (x >= cardWidth + leftGap) left = x - leftGap - cardWidth;
  else if (below >= cardHeight + gap) top = y + gap;
  else if (y >= cardHeight + gap) top = y - gap - cardHeight;
  else if (Math.max(right, x) - cardWidth > Math.max(below, y) - cardHeight)
    left = right > x ? width - cardWidth : 0;
  else top = below > y ? height - cardHeight : 0;
  return [Math.max(0, Math.min(left, width - cardWidth)), Math.max(0, Math.min(top, height - cardHeight))];
}

// CSS pixel clearances. The live scene measures the HUD, while previews
// without a HUD use the desktop proportions.
export function cameraFrame(map, w, h, x, z, span, aiming = false, fov = FIELD_FOV,
  insets = { top: h * 0.12, bottom: h * 0.17, side: w * 0.1 }, focusDeck = false) {
  const aspect = w / h;
  const scale = Math.max(1, Math.min(2.4, 1.62 / aspect));
  const slope = Math.tan(fov * Math.PI / 360) * TILT_Z / TILT_Y;
  // Intersect each safe-screen edge with the tilted ground. Positive v
  // points south. At the near edge the same pixel spans less ground.
  const top = Math.max(-0.9, 2 * insets.top / h - 1);
  const bottom = Math.min(0.9, 1 - 2 * insets.bottom / h);
  const depth = (v) => v / (2 * TILT_Y * (1 + slope * v));
  const near = depth(bottom), far = depth(top);
  const required = 25 * (1 + slope) / aspect;
  // [ASSUMED] Half a tile around the board for rails and selection outlines.
  const margin = 0.5;
  const fit = (map.plot.rows + 2 * margin) / Math.max(0.25, near - far);
  if (map.plot.front) {
    // Centre the two cores between the player cards and leave enough
    // space for the whole formation on either side of the street.
    const safe = Math.max(.36, 1 - 2 * insets.side / w);
    // The standard board has a raised header behind the first row. Include
    // its full projected silhouette and both loading bays at maximum zoom.
    const depth = map.plot.standard ? map.heightTiles : 21.6;
    const width = map.plot.standard ? map.widthTiles : 52;
    const full = Math.max(depth / Math.max(.25, near - far), 44 / (aspect * safe), width / aspect);
    if (focusDeck && map.plot.standard) {
      // Space frames both friendly boards and the middle circle, including
      // on narrow displays. A and B see the same frame on each team.
      const low = -4.1, high = map.yBounds[1] - .45;
      const outer = Math.abs(map.plot.bluePlots[0].originX - map.plot.facilityCols) + .6;
      const half = (outer + 3.35)/2;
      const height = Math.min(full, Math.max((high-low) / Math.max(.25, near-far),
        2*half * (1 + slope * bottom) / (aspect * safe)));
      return { x: Math.sign(x) * (outer - half), z: (low + high - (near + far) * height) / 2, height,
        span: height/scale, maxSpan: full/scale };
    }
    const height = insets.overview ? full : Math.min(full, Math.max(span * scale, focusDeck ? fit : 8));
    const clamp = (v, extent) => Math.max(-extent, Math.min(extent, v));
    const deckEdge = map.plot.standard ? -map.plot.bluePlots[0].originX + map.plot.facilityCols + .5 : 0;
    const dx = Math.max(0, (full-height)*aspect*safe/2,
      deckEdge - height*aspect*safe/(2*(1+slope*bottom)));
    const dz = Math.max(0, (full-height)*(near-far)/2);
    if (map.plot.standard) {
      const mid = (map.yBounds[0]+map.yBounds[1] - (near+far)*height)/2;
      return { x: clamp(x,dx), z: mid + clamp(z-mid,dz), height, span: height/scale, maxSpan: full/scale };
    }
    return { x: clamp(x, dx), z: clamp(z, dz) - (near + far) * height / 2,
      span: height/scale, maxSpan: full/scale, height };
  }
  const normal = Math.max(map.plot.postCount ? 39 : 0, AIM_SPAN / ZOOM_STEP, required, fit);
  // Allow both mines and the outer road to fit between score and command dock.
  const fullMap = Math.min(72, Math.max(46, 36 / Math.max(0.25, near - far), 68 / aspect));
  const aim = map.plot.postCount ? fullMap * ZOOM_STEP / scale :
    Math.min(normal * ZOOM_STEP, 80 / aspect, portrait(w, h) ? 26 : Infinity) / scale;
  const safeAspect = Math.max(0.2, 0.5 - insets.side / w) * aspect;
  const fitWidth = (map.plot.cols + map.plot.facilityCols + (map.plot.postCount ? 2 : 0) + 2 * margin) * (1 + slope * bottom) / (2 * safeAspect);
  const overview = insets.overview && map.plot.postCount && !aiming;
  const request = overview ? Math.max(25, 18 / Math.max(0.15, near - far), fitWidth * 2.4) / scale :
    focusDeck ? Math.max(span, fit / scale, fitWidth / scale) : span;
  const zoom = aiming ? aim : Math.min(request, aim / ZOOM_STEP);
  const height = zoom * scale;
  const [west, east] = map.corridor.walkableXBounds;
  const north = map.corridor.walkableYBounds[0] - (map.plot.postCount ? 4 : 0) - margin - far * height;
  const south = (map.plot.postCount ? map.yBounds[1] + 3 :
    map.plot.bluePlots[0].originY + map.plot.rows) + margin - near * height;
  const clamp = (value, lo, hi) => lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value));
  const centre = aiming ? 0 : focusDeck && map.plot.postCount ? z - (near + far) * height / 2 : clamp(focusDeck && !map.plot.postCount ? south : z, north, south);
  // The lane extends farther west/east than the decks, but when looking
  // south it is farther from the camera. Solve the two widths separately.
  const deckHalf = height * safeAspect / (1 + slope * bottom);
  const laneEnd = Math.min(map.corridor.walkableYBounds[1], centre + near * height);
  const laneHalf = (height - 2 * slope * TILT_Y * (laneEnd - centre)) * safeAspect;
  const left = map.plot.bluePlots[0].originX - map.plot.facilityCols;
  const right = map.plot.redPlots[0].originX + map.plot.cols;
  const minX = Math.min(west + laneHalf, left + deckHalf) - margin;
  const maxX = Math.max(east - laneHalf, right - deckHalf) + margin;
  return {
    x: overview ? x : clamp(x, minX, maxX),
    z: overview ? z - (near + far) * height / 2 :
      map.plot.postCount && !aiming && height >= fullMap - 0.001 ? -(near + far) * height / 2 : centre,
    span: zoom,
    maxSpan: aim / ZOOM_STEP,
    height,
  };
}
