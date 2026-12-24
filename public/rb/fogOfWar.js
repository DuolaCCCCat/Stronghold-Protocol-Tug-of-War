import { linked, MINES, mineY } from '../../shared/rb_threeLane.js';
// Client-only. Never annotate simulation objects (including during replay).
export function sightRadius(u, tick = u.operatorTick) {
  if (u.casting?.type === 'palsy' && tick < u.castUntil) return u.casting.radius;
  // [ASSUMED] Even a non-attacking ally reveals five tiles.
  return Math.max(5, u.range || 0);
}

const bin = (x) => Math.floor(x / 4);
const live = (u) => u.hp > 0 && !u.dead && !u.waiting;

export class FogOfWar {
  constructor(side, map) {
    this.side = side;
    this.circles = [];
    this.columns = new Map();
    this.units = new Map();
    const { plot } = map;
    this.street = plot.standard && map.corridor;
    this.islandTop = plot.front || plot.postCount ? map.yBounds[1] + 2 : plot.bluePlots[0].originY - plot.borderPaddingTiles;
    // [ASSUMED] Each island owns the strip up to the halfway point in
    // each gap, including the left workshop and the railings.
    this.islands = [...plot.bluePlots, ...plot.redPlots].map((p) => ({
      slot: p.slot, inactive: p.inactive,
      allied: (p.slot < plot.bluePlots.length) === (side === 'BLUE'),
      x: p.originX + (plot.cols + (plot.standard && p.slot >= plot.bluePlots.length ? 1 : -1) * plot.facilityCols +
        (plot.postCount ? 2 : 0)) / 2, y: p.originY + plot.rows / 2,
      halfWidth: plot.standard ? (plot.cols + plot.facilityCols) / 2 + plot.borderPaddingTiles : plot.islandSpacing / 2,
      halfHeight: plot.rows / 2 + plot.borderPaddingTiles,
    }));
  }
  update(world) {
    if (world === this.world && world.tick === this.tick) return false;
    this.world = world;
    this.tick = world.tick;
    let count = 0;
    this.units.clear();
    for (const list of this.columns.values()) list.length = 0;
    // The street is public. Opposing boards and stealth still use their
    // normal visibility checks, including on inspection and projected VFX.
    const sources = world.c?.lanes?.front ? [{ x: 0, y: 0, hp: 1, side: this.side,
      vision: this.street ? Math.hypot(this.street.walkableXBounds[1], this.street.walkableYBounds[1]) + 1 : 26 }] : world.lanes ? [...world.all,
      ...world.lanes.scans.map((s) => ({ ...s, hp: 1, range: 5 })),
      ...MINES.filter((l) => world.lanes[l].owner).map((l) =>
        ({ side: world.lanes[l].owner, x: 0, y: mineY(l), hp: 1, vision: 3.8 }))] : world.all;
    for (const u of sources) {
      if (!live(u) || u.side !== this.side) continue;
      const r = u.vision ?? sightRadius(u, world.tick);
      const circle = this.circles[count++] ??= {};
      circle.x = u.x;
      circle.y = u.y;
      circle.r = r;
      for (let i = bin(u.x - r); i <= bin(u.x + r); i++) {
        if (!this.columns.has(i)) this.columns.set(i, []);
        this.columns.get(i).push(circle);
      }
    }
    this.circles.length = count;
    for (const u of world.all) if (this.canSee(u)) this.units.set(u.id, u);
    return true;
  }
  // Cull only when the entire effect is beyond every outer feather.
  intersects(x, y, radius) {
    return this.circles.some((c) => (x - c.x) ** 2 + (y - c.y) ** 2 <= (radius + c.r + 1.5) ** 2);
  }
  point(x, y) {
    for (const p of this.islands) {
      if (!p.inactive && Math.abs(y - p.y) <= p.halfHeight && Math.abs(x - p.x) < p.halfWidth) return p.allied;
    }
    // The widened street has no disconnected 3-lane bridge mouths. Keep
    // the outer two ranks visible without exposing either enemy board.
    if (this.street) return Math.abs(x) <= this.street.walkableXBounds[1] && Math.abs(y) <= this.street.walkableYBounds[1];
    const list = this.columns.get(bin(x));
    if (list) for (const c of list) {
      if ((!this.world?.lanes || linked({ x, y }, c)) && (x - c.x) ** 2 + (y - c.y) ** 2 <= c.r ** 2) return true;
    }
    return false;
  }
  canSee(u) {
    if (!live(u) || u.hidden) return false;
    if (u.side === this.side) return true;
    return !u.engineHidden && u.visible !== false && this.point(u.x, u.y);
  }
  pick({ x, y }) {
    if (!this.point(x, y)) return;
    for (const u of this.units.values()) {
      if ((x - u.x) ** 2 + (y - u.y) ** 2 < Math.max(u.radius, 0.68) ** 2) return u.id;
    }
  }
}

// [ASSUMED] The mask only controls terrain shading. Unit visibility and
// picking always use the exact sight circles and island ownership above.
export function fogOverlay(T, scene, fog, map) {
  // At least 33 texels across even the smallest feather. Render sight at
  // simulation precision above, downsample only the cosmetic ground mask.
  const scale = 16;
  const [west, east] = map.xBounds, [north, south] = map.yBounds;
  const width = east - west, height = south - north;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const mask = canvas.getContext('2d', { alpha: false });
  const texture = new T.CanvasTexture(canvas);
  fog.surface = { canvas, texture, west, north, width, height, islandTop: fog.islandTop };
  texture.generateMipmaps = false;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  // Grayscale alphaMap: white is full fog, black is clear. The material
  // supplies the same sRGB tint and opacity everywhere, including the islands.
  // Extend beyond the full 80-tile frustum. UVs stay in map coordinates.
  const padding = 56, vertical = 32;
  texture.repeat.set(1 + 2 * padding / width, 1 + 2 * vertical / height);
  texture.offset.set(-padding / width, -vertical / height);
  const mesh = new T.Mesh(new T.PlaneGeometry(width + 2 * padding, height + 2 * vertical), new T.MeshBasicMaterial({
    alphaMap: texture, fog: false, color: map.plot.postCount ? 0x1b1b23 : 0x18212c, opacity: map.plot.postCount ? 0.32 : 0.55, transparent: true,
    depthWrite: false, depthTest: false, toneMapped: false,
  }));
  // Compose the lane and the nearest allied deck in world units. Outside
  // their feather bands the opacity is constant, even beyond the UV clamp.
  const allied = fog.islands.filter((p) => p.allied && (!map.plot.standard || !p.inactive));
  const centres = allied.map((p) => p.x);
  const { plot, corridor } = map;
  const params = {
    mapRect: new T.Vector4(west, south, width, -height),
    laneHalf: new T.Vector2(corridor.walkableXBounds[1], corridor.walkableYBounds[1]),
    flank: new T.Vector2(plot.postCount ? 1 : 0, !plot.standard && (plot.front || plot.postCount === 2) ? 1 : 0),
    deckHalf: new T.Vector2((plot.cols + plot.facilityCols + (plot.postCount ? 2 : 0)) / 2,
      plot.rows / 2),
    deckRow: new T.Vector4(Math.min(...centres), Math.max(...centres), plot.islandSpacing, allied[0].y),
  };
  mesh.material.onBeforeCompile = (shader) => {
    for (const [name, value] of Object.entries(params)) shader.uniforms[name] = { value };
    shader.fragmentShader = `uniform vec4 mapRect, deckRow;
      uniform vec2 laneHalf, deckHalf, flank;
    ` + shader.fragmentShader.replace('#include <alphamap_fragment>', `
      vec2 ground = mapRect.xy + vAlphaMapUv * mapRect.zw;
      float cx = deckRow.x + floor((ground.x - deckRow.x) / deckRow.z + 0.5) * deckRow.z;
      vec2 deck = vec2(clamp(cx, deckRow.x, deckRow.y), deckRow.w);
      if (flank.y > 0.5 && ground.y > 0.0) deck.y = -deck.y;
      float islandDist = length(max(abs(ground - deck) - deckHalf, 0.0));
      float laneDist = length(max(abs(ground) - laneHalf, 0.0));
      float sight = texture2D(alphaMap, vAlphaMapUv).g;
      float laneFog = mix(sight, 1.0, smoothstep(0.2, 3.0, laneDist));
      diffuseColor.a *= laneFog * smoothstep(0.25, mix(2.7, 0.85, flank.x), islandDist);
    `);
  };
  mesh.position.set((west + east) / 2, 0, (north + south) / 2);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 100;
  scene.add(mesh);
  let world, tick, painted = -Infinity;
  const previous = [];
  // Preserve the product of overlapping gradients, including integer rounding.
  const image = mask.createImageData(canvas.width, canvas.height);
  const pixels = new Uint32Array(image.data.buffer);
  const stamps = new Map();
  function stamp(radius) {
    const r = Math.round(radius * scale);
    if (stamps.has(r)) return stamps.get(r);
    // Keep the actual sight radius bright and feather smoothly across its rim
    // so adjacent sight circles fuse cleanly without a dark seam between them.
    const out = Math.round(1.5 * scale);
    const outer = r + out;
    const inner = Math.max(0, r - Math.round(0.6 * scale));
    const feather = Math.max(1, outer - inner);
    const size = 2 * outer;
    const tile = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x + 0.5 - outer, y + 0.5 - outer);
      const t = Math.min(1, Math.max(0, (dist - inner) / feather));
      tile[y * size + x] = Math.round(255 * t * t * (3 - 2 * t));
    }
    // A row is symmetric. Outside is identity, inside is absorbing black.
    // Only the two feather bands require a per-pixel multiply.
    const edge = new Uint16Array(size), core = new Uint16Array(size);
    for (let row = 0; row < size; row++) {
      const start = row * size;
      let x = 0;
      while (x < outer && tile[start + x] === 255) x++;
      edge[row] = x;
      while (x < outer && tile[start + x] !== 0) x++;
      core[row] = x;
    }
    const entry = { tile, outer, size, edge, core };
    if (stamps.size >= 32) stamps.delete(stamps.keys().next().value);
    stamps.set(r, entry);
    return entry;
  }
  function blend(tile, offset, start, end) {
    for (let dst = start; dst < end; dst++) {
      const cur = pixels[dst] & 0xff;
      if (cur === 0) continue;
      const next = (cur * tile[dst + offset]) / 255 | 0;
      pixels[dst] = 0xff000000 + 0x010101 * next;
    }
  }
  return () => {
    if (world === fog.world && tick === fog.tick) return;
    const reset = world !== fog.world || fog.tick < tick;
    world = fog.world;
    tick = fog.tick;
    const circles = fog.circles;
    // Compare against the last upload, not the preceding simulation step.
    // Teleports, births, deaths and radius changes bypass the crowd throttle.
    if (!reset && previous.length === circles.length * 3) {
      const limit = circles.length > 100 && tick - painted < 2 ? 0.2 : 0.5 / scale;
      let changed = false;
      for (let i = 0; i < circles.length; i++) {
        const { x, y, r } = circles[i];
        const j = 3 * i;
        if (r !== previous[j + 2] || (x - previous[j]) ** 2 + (y - previous[j + 1]) ** 2 > limit * limit) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
    }
    painted = tick;
    previous.length = 0;
    pixels.fill(0xffffffff);
    const stride = canvas.width;
    for (const { x, y, r } of circles) {
      previous.push(x, y, r);
      const { tile, outer, size, edge, core } = stamp(r);
      const left = Math.round((x - west) * scale) - outer;
      const top = Math.round((y - north) * scale) - outer;
      const right = Math.min(stride, left + size);
      const bottom = Math.min(canvas.height, top + size);
      const first = Math.max(0, left);
      for (let row = Math.max(0, top); row < bottom; row++) {
        const y = row - top, start = row * stride;
        const offset = y * size - left - start;
        const lo = Math.max(first, left + edge[y]), hi = Math.min(right, left + size - edge[y]);
        if (lo >= hi) continue;
        const a = Math.max(lo, Math.min(hi, left + core[y]));
        const b = Math.min(hi, Math.max(lo, left + size - core[y]));
        blend(tile, offset, start + lo, start + a);
        if (b > a) pixels.fill(0xff000000, start + a, start + b);
        blend(tile, offset, start + b, start + hi);
      }
    }
    mask.putImageData(image, 0, 0);
    texture.needsUpdate = true;
  };
}

// Project each Pixi fragment back onto the same plane sampled by Three.
// The grayscale canvas already includes all overlapping smoothstep stamps.
export function fxFogFilter(P, fog) {
  const { canvas, west, north, width, height } = fog.surface;
  const sight = P.Texture.from(canvas);
  const filter = new P.Filter(undefined, `
    precision highp float;
    varying vec2 vTextureCoord;
    uniform sampler2D uSampler, sight;
    uniform vec4 inputSize, outputFrame, ground, view;
    uniform vec2 center;
    uniform float island;
    void main() {
      vec2 delta = vTextureCoord * inputSize.xy + outputFrame.xy - center;
      float dz = delta.y * view.w / (view.z * view.w * 0.82904 + delta.y * 0.55947);
      vec2 p = view.xy + vec2(delta.x * (1.0 - dz * 0.55947 / view.w) / view.z, dz);
      vec2 uv = (p - ground.xy) / ground.zw;
      float visible = (1.0 - texture2D(sight, uv).g) * (1.0 - smoothstep(island - 1.0, island, p.y));
      gl_FragColor = texture2D(uSampler, vTextureCoord) * visible;
    }
  `, { sight, ground: [west, north, width, height], view: new Float32Array(4),
    center: new Float32Array(2), island: fog.islandTop });
  let version;
  return {
    filter,
    update(cam) {
      if (version !== fog.surface.texture.version) {
        version = fog.surface.texture.version;
        sight.update();
      }
      filter.uniforms.view.set([cam.tx, -cam.ty, cam.scale, cam.dist]);
      filter.uniforms.center.set([cam.cx, cam.cy]);
    },
    destroy() { filter.destroy(); sight.destroy(true); },
  };
}

// Three canvas textures are vertically flipped relative to Pixi's sampler.
export function fadeGroundFx(material, surface) {
  if (!surface) return;
  const { texture, west, north, width, height } = surface;
  Object.assign(material, { transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rbSight = { value: texture };
    shader.uniforms.rbIsland = { value: surface.islandTop };
    shader.uniforms.rbMap = { value: [west, north, width, height] };
    shader.vertexShader = 'varying vec2 rbGround;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n rbGround = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = 'uniform sampler2D rbSight; uniform float rbIsland; uniform vec4 rbMap; varying vec2 rbGround;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 uvFog = (rbGround - rbMap.xy) / rbMap.zw;
        if (rbGround.y < rbIsland) {
          diffuseColor.a *= 1.0 - texture2D(rbSight, vec2(uvFog.x, 1.0 - uvFog.y)).g;
          diffuseColor.a *= 1.0 - smoothstep(rbIsland - 1.0, rbIsland, rbGround.y);
        }`);
  };
}
