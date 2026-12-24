import { assets, fits, footprint } from '/shared/rb_map.js';
import { SURFACES } from '/js/render/board3d/atlas.js';
import { brush } from './mapTools.js';

export class MapCanvas {
  constructor(repaint) {
    this.images = {};
    this.repaint = repaint;
    this.reset();
  }
  load(palette) {
    const paths = {
      D: 'map/autochess/TX_autochessi_D.webp',
      common: 'map/autochess/TX_autochessi_common_D.webp',
    };
    for (const a of palette) if (a.render === 'surface') paths[a.source] = a.source;
    for (const [key, path] of Object.entries(paths)) {
      const image = new Image();
      image.onload = this.repaint;
      image.src = '/assets/local/' + path;
      this.images[key] = image;
    }
  }
  reset() {
    this.zoom = 1;
    this.x = this.z = 0;
  }
  // The cursor stays on the same world point while zooming.
  scale(factor, x = 0, y = 0) {
    const old = this.zoom;
    this.zoom = Math.min(12, Math.max(1, old * factor));
    this.x += x / this.unit * (1 - old / this.zoom);
    this.z += y / this.unit * (1 - old / this.zoom);
    if (this.zoom === 1) this.reset();
  }
  point(e) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.floor(this.x + (e.clientX - r.left - r.width / 2) / this.unit),
      z: Math.floor(this.z + (e.clientY - r.top - r.height / 2) / this.unit),
    };
  }
  icon(ctx, a, w, h) {
    const s = SURFACES[a.id], image = this.images[s?.src || a.source];
    ctx.fillStyle = a.color;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    if (image?.naturalWidth) {
      const rect = s?.rect || a.rect?.map((n) => n * image.naturalWidth / 2048)
        || [0, 0, image.naturalWidth, image.naturalHeight];
      ctx.save();
      if (s?.rot) ctx.rotate(s.rot * Math.PI / 180);
      ctx.drawImage(image, ...rect, -w / 2, -h / 2, w, h);
      ctx.restore();
    } else if (a.layer === 'props') {
      ctx.fillStyle = '#122130a8';
      ctx.fillRect(-w * 0.39, -h * 0.36, w * 0.78, h * 0.72);
      ctx.fillStyle = a.color;
      if (a.id === 'planter') {
        for (const dx of [-0.24, 0, 0.24]) {
          ctx.beginPath();
          ctx.arc(dx * w, 0, h * 0.23, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (['flag', 'streetlight', 'lamp'].includes(a.id)) {
        ctx.fillRect(-w * 0.035, -h * 0.28, w * 0.07, h * 0.56);
        if (a.id !== 'flag') ctx.fillRect(-w * 0.29, -h * 0.28, w * 0.58, h * 0.08);
        if (a.id !== 'streetlight') ctx.fillRect(0, -h * 0.14, w * 0.28, h * 0.24);
      } else if (a.id === 'rail' || a.id === 'beacon') {
        ctx.fillRect(-w * 0.36, -h * 0.04, w * 0.72, h * 0.08);
        if (a.id === 'beacon') ctx.fillRect(-w * 0.15, -h * 0.18, w * 0.3, h * 0.36);
      } else {
        ctx.fillRect(-w * 0.29, -h * 0.2, w * 0.58, h * 0.4);
        ctx.fillStyle = '#fff9';
        ctx.fillRect(-w * 0.29, -h * 0.22, w * 0.58, h * 0.1);
      }
    }
  }
  thumbnail(canvas, a) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 40, 32);
    ctx.clearRect(-40, -32, 80, 64);
    this.icon(ctx, a, a.width > a.height ? 76 : 58, a.width > a.height ? 38 : 58);
  }
  draw(canvas, state) {
    const { draft, cursor, mirror, id, rotation, flipX, tool } = state;
    const grid = draft.grid, { lane, islands } = grid;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    const u = this.unit = Math.min((w - 18) / 100, (h - 18) / 42) * this.zoom;
    const clamp = (v, limit) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, limit));
    this.x = clamp(this.x, 50 - w / (2 * u) + 1);
    this.z = clamp(this.z, 21 - h / (2 * u) + 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#080f19';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2 - this.x * u, h / 2 - this.z * u);
    ctx.scale(u, u);
    ctx.fillStyle = '#343f49';
    ctx.fillRect(-50, -21, 100, 42);
    for (const a of [lane, ...islands]) {
      ctx.fillStyle = '#687687';
      ctx.fillRect(a.x, a.z, a.width, a.height);
    }
    const drawItem = (item, opacity = 1) => {
      const { width, height } = footprint(item);
      if (Math.abs(item.x - this.x) > w / (2 * u) + 2 || Math.abs(item.z - this.z) > h / (2 * u) + 2) return;
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.translate(item.x + width / 2, item.z + height / 2);
      ctx.rotate(item.rotation * Math.PI / 180);
      if (item.flipX) ctx.scale(-1, 1);
      const a = assets.get(item.id);
      this.icon(ctx, a, a.width, a.height);
      ctx.restore();
    };
    for (const item of draft.base.values()) drawItem(item, 0.55);
    for (const item of draft.layout.tiles) drawItem(item);
    for (const item of draft.layout.props) drawItem(item);
    const rect = (x, z, width, height, color) => {
      ctx.fillStyle = color + '33';
      ctx.fillRect(x, z, width, height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 / u;
      ctx.strokeRect(x, z, width, height);
    };
    rect(lane.x, lane.z, lane.width, lane.height, '#96c9e8');
    for (const a of islands) {
      rect(a.x, a.z, a.workshop, a.height, '#ffcd60');
      rect(a.x + a.workshop, a.z, a.width - a.workshop, a.height, a.red ? '#ff786a' : '#50bcff');
    }
    ctx.lineWidth = 1 / u;
    for (let i = -50; i <= 50; i++) {
      ctx.strokeStyle = i === 0 ? '#fff9' : i % 5 ? '#06142052' : '#091423ad';
      ctx.beginPath();
      ctx.moveTo(i, -21);
      ctx.lineTo(i, 21);
      if (Math.abs(i) <= 21) {
        ctx.moveTo(-50, i);
        ctx.lineTo(50, i);
      }
      ctx.stroke();
    }
    for (const m of grid.markers) {
      ctx.fillStyle = m.type === 'treasure' ? '#ffdb66' : m.x > 0 ? '#ff7568' : '#54c7ff';
      ctx.strokeStyle = '#111c32';
      ctx.lineWidth = 1.25 / u;
      ctx.beginPath();
      if (m.type === 'boss') ctx.arc(m.x, m.z, m.radius, 0, Math.PI * 2);
      else {
        const r = m.radius || 0.46;
        ctx.rect(m.x - r, m.z - r, 2 * r, 2 * r);
      }
      ctx.fill();
      ctx.stroke();
    }
    if (!cursor || tool === 'pan') return;
    const erasing = tool === 'erase' || state.erasing;
    const found = erasing ? draft.eraseTarget(cursor)
      : tool === 'sample' ? draft.at(assets.get(id).layer, cursor) : null;
    const placing = tool === 'paint' && !state.erasing;
    const base = flipX ? { ...cursor, id: placing ? id : 'concrete', rotation, flipX: true }
      : { ...cursor, id: placing ? id : 'concrete', rotation };
    const p = found || base;
    for (const item of brush(p, tool !== 'sample' && mirror)) {
      const { width, height } = footprint(item);
      if (placing && fits(item, grid)) drawItem(item, 0.7);
      rect(item.x, item.z, width, height, tool === 'sample' ? '#ffffff' :
        state.erasing || tool === 'erase' || !fits(item, grid) ? '#ff7568' : '#72ffbf');
    }
  }
}
