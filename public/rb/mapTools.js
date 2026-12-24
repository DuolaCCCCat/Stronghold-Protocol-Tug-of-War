import { assets, cells, fits, mirrored, validateMap } from '../../shared/rb_map.js';
import { deckTile } from './deckTile.js';

export function line(a, b) {
  const steps = Math.max(1, Math.abs(a.x - b.x), Math.abs(a.z - b.z));
  return Array.from({ length: steps }, (_, i) => ({
    x: Math.round(a.x + (b.x - a.x) * (i + 1) / steps),
    z: Math.round(a.z + (b.z - a.z) * (i + 1) / steps),
  }));
}

export function brush(item, mirror) {
  if (!mirror) return [item];
  const other = mirrored(item);
  return other.x === item.x ? [item] : [item, other];
}

// Immutable snapshots share all untouched records. One gesture is one undo step.
export class MapDraft {
  constructor(layout, grid) {
    this.grid = grid;
    this.saved = this.layout = validateMap(layout, grid);
    this.base = new Map();
    for (const { x, z, width, height, workshop } of [grid.lane, ...grid.islands]) {
      for (let i = 0; i < width; i++) for (let j = 0; j < height; j++) {
        const tile = deckTile(x, z, width, height, workshop || 0, i, j);
        this.base.set(tile.x + ',' + tile.z, tile);
      }
    }
    this.undo = [];
    this.redo = [];
  }
  get dirty() { return this.saved !== this.layout; }
  begin() {
    this.before = this.layout;
    this.painted = new Set();
  }
  end() {
    if (this.before && this.before !== this.layout) {
      this.undo.push(this.before);
      if (this.undo.length > 60) this.undo.shift();
      this.redo.length = 0;
    }
    this.before = null;
  }
  replace(layout) {
    validateMap(layout, this.grid);
    this.begin();
    this.layout = layout;
    this.end();
  }
  step(forward) {
    const from = forward ? this.redo : this.undo;
    if (!from.length) return;
    (forward ? this.undo : this.redo).push(this.layout);
    this.layout = from.pop();
  }
  at(layer, point) {
    const key = point.x + ',' + point.z;
    return this.layout[layer].find((item) => cells(item).includes(key)) ??
      (layer === 'tiles' ? this.base.get(key) : undefined);
  }
  clearProps() {
    if (!this.layout.props.length) return false;
    this.begin();
    this.layout = { ...this.layout, props: [] };
    this.end();
    return true;
  }
  eraseTarget(point) {
    const key = point.x + ',' + point.z;
    return this.layout.props.find((item) => cells(item).includes(key)) ??
      this.layout.tiles.find((item) => cells(item).includes(key));
  }
  paint(point, id, rotation, mirror, erase, flipX = false) {
    let layer = assets.get(id).layer;
    let items = [];
    const taken = new Set();
    if (erase) {
      taken.add(point.x + ',' + point.z);
      if (mirror) taken.add((-1 - point.x) + ',' + point.z);
      const hasProp = this.layout.props.some((item) => cells(item).some((key) => taken.has(key)));
      const hasTile = this.layout.tiles.some((item) => cells(item).some((key) => taken.has(key)));
      if (hasProp) layer = 'props';
      else if (hasTile) layer = 'tiles';
      else return false;
    } else {
      const baseItem = flipX ? { ...point, id, rotation, flipX: true } : { ...point, id, rotation };
      items = brush(baseItem, mirror);
      if (!items.every((item) => fits(item, this.grid))) return false;
      for (const item of items) for (const key of cells(item)) {
        if (this.painted.has(key) || taken.has(key)) return false;
        taken.add(key);
      }
    }
    const prior = this.layout[layer];
    const next = prior.filter((item) => !cells(item).some((key) => taken.has(key)));
    if (erase && prior.length === next.length) return false;
    for (const key of taken) this.painted.add(key);
    this.layout = { ...this.layout, [layer]: next.concat(items) };
    return true;
  }
}
