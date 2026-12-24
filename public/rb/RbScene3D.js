import { shadowCanvas } from '../js/render/textures.js';
import { battleLighting } from './battleLighting.js';
import { wornPaint } from './desertMaterials.js';
import { tacticalCanvas } from './tacticalMarks.js';
import { loadCityDeck } from './CityDeck.js';
import { laneMarks, placeLaneOrders, formationBadge } from './LaneTerrain.js';
import { canDeploy, canSwap, markedCard, benchWait, onBench, mergeGroups, buildKey, canBuildFacility, facilitySize, TECH_BUILDINGS } from '/shared/rb_rules.js';
import * as T from '/vendor/three.module.js';
import { shieldTint, drawFirewalls } from './BattleFx.js';
import { timed } from './reconnect.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { prepareCommanders, drawCommanders } from './CommanderSeats.js';
import { drawCommanderFx } from './CommanderFx.js';
import { Spine3DBridge } from './Spine3DBridge.js';
import { combatPose, elevation } from './skillPose.js';
import { headTiles, plotScale } from './modelGeometry.js';
import { BENCH_TOP, benchGeometry, buildTerrain, loadMap } from './RbTerrain.js';
import { facilities, facilityGeometry, lightDeck } from './facilityModel.js';
import { tactics, swordSkel } from '../../shared/rb_tactical.js';
import { FogOfWar, fogOverlay, fadeGroundFx } from './fogOfWar.js';
import { commanderSeats, FIELD_FOV, TILT_Y, TILT_Z, recruitFrame, cameraFrame, layoutPlots, openingView, plotCell, plotX } from './plotLayout.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { AdaptiveFx, sceneBudget } from './fxLod.js';
const terrainScale = { low: 0.6, medium: 0.8, high: 1 };
const foundation = 0.04;
const facilityFinish = {
  ghostAcademy: { roughness: 0.36, metalness: 0.34, emissive: 0x9aeaff, emissiveIntensity: 0.62 },
  converter: { roughness: 0.44, metalness: 0.28, emissive: 0xfff4ea, emissiveIntensity: 0.36, alphaTest: 0.2 },
  default: { roughness: 0.59, metalness: 0.19, emissive: 0xfff7ed, emissiveIntensity: 0.28 },
};
const blue = 0x44ceff,
  red = 0xff685b,
  gold = 0xffce57;
const color = (s) => (s === 'NEUTRAL' ? gold : s === 'BLUE' ? blue : red);
const wildcardModel = {
  skel: '/assets/local/spine/token/token_10066_closur_ourbase/token_10066_closur_ourbase.skel',
  // Keep the floating idle within the clickable socket below the bench sign.
  tier: 1, visualWidth: .63, visualHeight: .64, plotBase: -.23,
};
// Fade both edges of the strip. Vertex alpha keeps all range previews in
// one instanced draw, with no extra texture or per-unit materials.
function rangeRing() {
  const segments = 128, stride = segments + 1;
  const geometry = new T.RingGeometry(0.497, 0.5, segments, 2).rotateX(-Math.PI / 2);
  const rgba = new Float32Array(geometry.attributes.position.count * 4).fill(1);
  for (let i = 0; i < rgba.length / 4; i++) rgba[4 * i + 3] = i >= stride && i < 2 * stride ? 1 : 0;
  geometry.setAttribute('color', new T.BufferAttribute(rgba, 4));
  return geometry;
}
const shapes = {
  box: new T.BoxGeometry(),
  hex: new T.CylinderGeometry(0.5, 0.5, 1, 6),
  gem: new T.OctahedronGeometry(0.6),
  smoke: new T.PlaneGeometry().rotateX(-Math.PI / 2),
  ring: new T.RingGeometry(0.486, 0.5, 96).rotateX(-Math.PI / 2),
  marker: new T.RingGeometry(0.47, 0.5, 64).rotateX(-Math.PI / 2),
  range: rangeRing(),
  // Unit outside radius. Strike markings must never use the clipped, faint aura material.
  strike: new T.RingGeometry(0.982, 1, 192).rotateX(-Math.PI / 2),
  blast: new T.CircleGeometry(1, 192).rotateX(-Math.PI / 2),
  tier: new T.RingGeometry(0.325, 0.405, 48).rotateX(-Math.PI / 2),
  merge: new T.RingGeometry(0.44, 0.5, 48).rotateX(-Math.PI / 2),
  disc: new T.CircleGeometry(0.5, 16).rotateX(-Math.PI / 2),
  shadow: new T.PlaneGeometry().rotateX(-Math.PI / 2),
  deploy: new T.PlaneGeometry().rotateX(-Math.PI / 2),
  footprint: new T.PlaneGeometry().rotateX(-Math.PI / 2),
  focus: new T.PlaneGeometry().rotateX(-Math.PI / 2),
  groundFx: new T.BoxGeometry(),
  wallHint: new T.BoxGeometry(),
  wallPreview: new T.BoxGeometry(),
  wardRay: new T.PlaneGeometry().rotateX(-0.59),
  wardGlow: new T.PlaneGeometry().rotateX(-0.59),
  ward: new T.SphereGeometry(0.5, 24, 16),
  dome: new T.SphereGeometry(0.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
};
// A single soft noise mask shared by every plume. No per-frame texture uploads.
function smokeTexture() {
  const n = 128, bytes = new Uint8Array(n * n * 4);
  const ease = (x) => x * x * (3 - 2 * x);
  const hash = (x, y) => {
    let v = Math.imul(x, 374761393) + Math.imul(y, 668265263);
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y), a = ease(x - i), b = ease(y - j);
    const row = (k) => hash(i, k) * (1 - a) + hash(i + 1, k) * a;
    return row(j) * (1 - b) + row(j + 1) * b;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (x + y * n) * 4, u = (x + 0.5) / n, v = (y + 0.5) / n;
    const d = Math.hypot(u - 0.5, v - 0.5) * 2;
    let cloud = 0;
    for (let f = 4; f <= 64; f *= 2) cloud += noise(u * f, v * f) * 2 / f;
    const feather = ease(Math.max(0, Math.min(1, (0.91 - d + 0.18 * cloud) * 3)));
    bytes[i] = bytes[i + 1] = bytes[i + 2] = 80 + 170 * cloud;
    bytes[i + 3] = 255 * feather * cloud;
  }
  const map = new T.DataTexture(bytes, n, n);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export class RbScene3D {
  constructor(parent, c, slot) {
    this.adaptiveFx = new AdaptiveFx();
    this.parent = parent;
    this.c = c;
    this.slot = slot;
    this.showFootprints = localStorage.getItem('rbShowFootprints') === '1';
    const map = c.map;
    this.plots = layoutPlots(map.plot);
    if (map.plot.standard) {
      this.commandSeats = commanderSeats(this.plots);
      prepareCommanders(this);
    }
    this.renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.localClippingEnabled = true;
    parent.append(this.renderer.domElement);
    this.createBridge();
    this.camera = new T.PerspectiveCamera(FIELD_FOV, 1, 0.1, 1400);
    this.ray = new T.Raycaster();
    this.plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
    this.scene = new T.Scene();
    this.fog = new FogOfWar(this.bridge.side, map);
    this.drawFog = fogOverlay(T, this.scene, this.fog, map);
    this.alliedPlots = this.plots.filter((p) => !p.inactive && this.fog.islands[p.slot].allied);
    this.enemyPlots = this.plots.filter((p) => !p.inactive && !this.fog.islands[p.slot].allied);
    this.lighting = battleLighting(this.scene, this.renderer, !!c.lanes);
    this.temp = new T.Object3D();
    this.tint = new T.Color();
    this.batches = {};
    this.facilities = {};
    const { facilityCols, rows } = c.map.plot;
    this.installFacility('bench', benchGeometry(), new T.MeshStandardMaterial({
      vertexColors: true, metalness: 0.38, roughness: 0.47,
    }), this.alliedPlots.length * facilityCols * rows);
    this.build();
    this.facilityErrors = new Set();
    if (!c.lanes?.front) for (const key of [c.casual ? 'converter' : c.lanes ? 'scanner' : 'pylon', 'engineeringBay', 'ghostAcademy'])
      this.prepareFacility(key);
    this.prepareTerrain();
    this.fixed = Object.fromEntries(Object.entries(this.batches).map(([k, b]) => [k, b.count]));
    // Start with the lane above our island. Building and Space still zoom in.
    this.look(...openingView(this.plots[slot]));
    this.overview = !!c.lanes;
    this.when = performance.now();
    this.visualMs = 0;
  }
  createBridge() {
    const { c, parent, slot } = this;
    this.bridge = new Spine3DBridge(parent, c.sim.elementGaugeMax, c.structureSkins);
    this.bridge.side = slot < (c.rules.slotSpan ?? c.rules.teamSize) ? 'BLUE' : 'RED';
  }
  prepareFacility(key) {
    this.facilityErrors.delete(key);
    return this.loadFacility(key).catch(error => {
      if (this.disposed) return;
      this.facilityErrors.add(key);
      console.warn(key, error);
    });
  }
  async prepareTerrain() {
    const { c } = this;
    const generation = this.terrainGeneration = (this.terrainGeneration || 0) + 1;
    const active = () => !this.disposed && generation === this.terrainGeneration;
    this.terrainError = null;
    const load = async () => {
      if (c.lanes) {
        const boards = this.plots.filter(p => p.slot % c.rules.slotSpan < c.rules.teamSize);
        return loadCityDeck(boards, this.slot, c);
      }
      const layout = await loadMap(c);
      if (!active()) return;
      const terrain = new T.Group();
      await buildTerrain(terrain, this.alliedPlots, this.enemyPlots, layout);
      return terrain;
    };
    try {
      await timed(load().then(terrain => {
        if (!terrain) return;
        if (!active()) return disposeTerrain(terrain);
        this.scene.add(terrain);
        this.lighting.ready();
        this.terrainReady = true;
      }));
    } catch (error) {
      if (!active()) return;
      this.terrainGeneration++;
      this.terrainError = error;
      console.warn('Terrain', error);
    }
  }
  get degraded() {
    return !!(this.commandError || this.doctorError || this.seatFailures?.size || this.terrainError ||
      this.facilityErrors.size || this.bridge.error || this.bridge.failed.size || this.bridge.disposed);
  }
  retryResources() {
    if (this.disposed) return;
    if (this.commandError) prepareCommanders(this);
    if (this.terrainError) this.prepareTerrain();
    for (const key of this.facilityErrors) this.prepareFacility(key);
    if (this.doctorError) {
      this.doctorAttempt = (this.doctorAttempt || 0) + 1;
      this.doctorError = null;
    }
    this.seatFailures?.clear();
    if (this.bridge.disposed) this.createBridge();
    else this.bridge.retry();
  }
  // A broken optional layer must not prevent the Three submission. Retire
  // the failed bridge until explicit retry instead of failing every frame.
  overlay(draw) {
    if (!this.bridge.ready) return;
    try { draw(); } catch (error) {
      console.warn('Spine overlay', error);
      this.bridge.dispose();
    }
  }
  dispose() {
    this.disposed = true;
    this.bridge.dispose();
    this.lighting.dispose();
    disposeTerrain(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
  async loadFacility(key) {
    if (this.disposed) return;
    const spec = facilities[key === 'scanner' ? 'pylon' : key];
    const capacity = 2 * this.c.rules.teamSize * Math.max(1, this.c.economy.pylon.baseMaxCount);
    const base = '/assets/local/rb/';
    let geo, mat;
    if (spec.file) {
      let map, emission;
      try {
        const r = await fetch(base + spec.file + '.json');
        if (!r.ok) throw Error(spec.file + ' HTTP ' + r.status);
        const data = await r.json();
        if (this.disposed) return;
        if (!data._MainTex) throw Error(spec.file + ' missing _MainTex');
        geo = facilityGeometry(key, data);
        const loader = new T.TextureLoader();
        map = await loader.loadAsync(base + data._MainTex);
        if (this.disposed) return;
        map.colorSpace = T.SRGBColorSpace;
        if (data._EmissionMap) {
          emission = await loader.loadAsync(base + data._EmissionMap);
          if (this.disposed) return;
          emission.colorSpace = T.SRGBColorSpace;
        }
        mat = new T.MeshStandardMaterial({
          map, side: T.DoubleSide, emissiveMap: emission ?? map,
          ...(facilityFinish[key] ?? facilityFinish.default),
          ...(emission && { emissive: 0xffbe80, emissiveIntensity: 1.35 }),
        });
      } catch (error) {
        if (this.disposed) return;
        if (!spec.fallback) throw error;
      } finally {
        // Until the material is ready no scene owns these resources.
        if (!mat) {
          geo?.dispose();
          map?.dispose();
          if (emission !== map) emission?.dispose();
        }
      }
    }
    if (!mat) {
      geo = spec.fallback();
      mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: .52, metalness: .22 });
    }
    // Allow the header to clear the roof when placing a structure in row 0.
    // The ghost shares this geometry, and picking still uses the full 2x2 lot.
    if (this.c.lanes) geo.scale(.84,.84,.84);
    this.installFacility(key, geo, mat, capacity);
  }
  installFacility(key, geo, mat, capacity) {
    const mesh = new T.InstancedMesh(geo, mat, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.facilities[key] = mesh;
    this.facilityIcon(key, geo, mat);
  }
  facilityIcon(key, geometry, material) {
    const scene = new T.Scene();
    const model = new T.Mesh(geometry, material);
    const bounds = new T.Box3().setFromObject(model);
    const center = bounds.getCenter(new T.Vector3());
    const size = bounds.getSize(new T.Vector3());
    const r = Math.max(size.x, size.y, size.z) * 0.72;
    const camera = new T.OrthographicCamera(-r, r, r, -r, 0.1, 50);
    camera.position.copy(center).add(new T.Vector3(0, 6, 8));
    camera.lookAt(center);
    scene.add(model);
    lightDeck(scene);
    const old = this.renderer.getSize(new T.Vector2());
    this.renderer.setSize(192, 192, false);
    this.renderer.render(scene, camera);
    document.documentElement.style.setProperty(
      '--' + key,
      'url(' + this.renderer.domElement.toDataURL() + ')',
    );
    this.renderer.setSize(old.x, old.y, false);
  }
  previewBuilding(key, x, z, valid) {
    const model = this.facilities[key];
    if (!model) return;
    if (!this.ghost) {
      this.ghost = new T.Mesh(model.geometry, new T.MeshStandardMaterial({
        transparent: true, opacity: 0.68, depthWrite: false, depthTest: false, emissiveIntensity: 0.26,
      }));
      this.ghost.renderOrder = 6;
      this.scene.add(this.ghost);
    }
    const ghost = this.ghost;
    ghost.geometry = model.geometry;
    ghost.visible = true;
    ghost.position.set(x, foundation, z);
    ghost.material.color.setHex(valid ? 0x2dffcc : 0xff3949);
    ghost.material.emissive.copy(ghost.material.color);
  }
  facility(key, x, z) {
    const mesh = this.facilities[key];
    if (!mesh) return false;
    // Buildings have fixed orientation and only change position on roster edits.
    // Reuse an existing instance on identical snapshots, including after removal.
    const index = mesh.count++, offset = index * 16;
    const matrix = mesh.instanceMatrix;
    if (matrix.array[offset + 12] !== x || matrix.array[offset + 14] !== z) {
      mesh.setMatrixAt(index, this.temp.matrix.makeTranslation(x, foundation, z));
      matrix.needsUpdate = true;
    }
    return true;
  }
  batch(shape, x, z, w, h, l, tint, y = 0, lit = true, angle = 0) {
    // Keep large, circular ground overlays on the same feathered material.
    if (shape === 'ring' && w === l && w >= 10) shape = 'range';
    const key = shape + lit;
    let b = this.batches[key];
    if (!b) {
      const mat = lit
        ? new T.MeshStandardMaterial({ roughness: 0.78 })
        : new T.MeshBasicMaterial({ side: T.DoubleSide });
      if (shape === 'wallHint' || shape === 'wallPreview')
        Object.assign(mat, { transparent: true, opacity: 0.52, depthWrite: false, toneMapped: false });
      if (shape === 'wardRay' || shape === 'wardGlow') {
        // The native Disturb Origin pass needs a scene-color buffer. Render its
        // own two _MainTex layers on camera-facing quads on the WebGL path.
        const ray = shape === 'wardRay';
        const file = ray ? 'ray_06-4ae9f0ba' : 'yu_bg_03-2930e6e4';
        const map = new T.TextureLoader().load('/assets/local/fx/tex/' + file + '.webp');
        Object.assign(mat, { map, transparent: true, opacity: ray ? 0.92 : 0.42,
          blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
      }
      if (shape === 'ward') {
        // Fresnel rim and a thin travelling band. One instanced shell per
        // visible shield, with one shared material across all three presets.
        Object.assign(mat, { transparent: true, depthWrite: false, side: T.FrontSide, toneMapped: false });
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.sweep = this.sweep;
          shader.vertexShader = 'varying vec3 shell;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>', '#include <begin_vertex>\n shell = normalMatrix * normal;');
          shader.fragmentShader = 'varying vec3 shell; uniform float sweep;\n' + shader.fragmentShader.replace(
            '#include <color_fragment>', `#include <color_fragment>
            vec3 n = normalize(shell);
            float edge = pow(1.0 - abs(n.z), 2.0);
            float band = 1.0 - smoothstep(0.0, 0.045, abs(n.y - sweep));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), edge * 0.8 + band * 0.12);
            diffuseColor.a = 0.12 + 0.88 * edge + 0.25 * band;`);
        };
      }
      if (shape === 'ring') Object.assign(mat, { transparent: true, opacity: 0.36, depthWrite: false });
      if (shape === 'smoke') Object.assign(mat, {
        map: smokeTexture(), transparent: true, opacity: 0.58, depthWrite: false, side: T.FrontSide,
      });
      if (shape === 'dome') Object.assign(mat, { transparent: true, opacity: 0.18, depthWrite: false });
      if (shape === 'range') {
        const [bottom, top] = this.c.map.corridor.walkableYBounds;
        Object.assign(mat, {
          transparent: true, vertexColors: true, opacity: 0.24, depthWrite: false, side: T.FrontSide,
          clippingPlanes: [new T.Plane(new T.Vector3(0, 0, 1), -bottom), new T.Plane(new T.Vector3(0, 0, -1), top)],
        });
      }
      if (shape === 'shadow') Object.assign(mat, {
        map: new T.CanvasTexture(shadowCanvas()), transparent: true, opacity: 0.55,
        depthWrite: false, toneMapped: false, side: T.FrontSide,
      });
      // The flat contact plane has no Y extent. Its unused Y scale carries
      // per-instance fade without cloning materials or uploading extra buffers.
      if (shape === 'shadow') mat.onBeforeCompile = (shader) => {
        shader.vertexShader = 'varying float vFade;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\n vFade = instanceMatrix[1][1];');
        shader.fragmentShader = 'varying float vFade;\n' + shader.fragmentShader.replace(
          '#include <map_fragment>', '#include <map_fragment>\n diffuseColor.a *= vFade;');
      };
      const aiming = shape === 'strike' || shape === 'blast';
      if (aiming) Object.assign(mat, {
        transparent: true, opacity: shape === 'strike' ? 0.97 : 0.13,
        depthWrite: false, depthTest: false, toneMapped: false, side: T.FrontSide,
      });
      const mark = shape.startsWith('mark:');
      if (mark) {
        mat.map = new T.CanvasTexture(tacticalCanvas(shape.slice(5)));
        mat.map.colorSpace = T.SRGBColorSpace;
      }
      const tile = mark || shape === 'deploy' || shape === 'focus' || shape === 'footprint';
      if (tile) Object.assign(mat, {
        transparent: true, opacity: shape === 'deploy' ? 0.26 : 0.46, depthWrite: false,
        side: T.FrontSide, toneMapped: false, polygonOffset: true, polygonOffsetUnits: -2,
      });
      if ((['ring', 'marker', 'smoke', 'range', 'wallHint', 'groundFx'].includes(shape) || (shape === 'gem' && !lit))) fadeGroundFx(mat, this.fog?.surface);
      if (mark) wornPaint(mat);
      if (shape === 'footprint') mat.depthTest = false;
      b = new T.InstancedMesh(mark ? shapes.deploy : shapes[shape], mat, aiming ? 32 : tile ? 84 : shape === 'box' ? 5000 : shape === 'dome' ? 2 : 1500);
      if (aiming) b.renderOrder = shape === 'strike' ? 102 : 101;
      if (shape === 'shadow') b.renderOrder = 4;
      if (tile) b.renderOrder = mark ? 1 : shape === 'deploy' ? 2 : 3;
      b.count = 0;
      b.frustumCulled = false;
      this.scene.add(b);
      this.batches[key] = b;
    }
    if (b.count >= b.instanceMatrix.count) return;
    if (shape === 'shadow' || shape.startsWith('mark:')) {
      // Constant white tint. Write only the changing scale and translation.
      const m = b.instanceMatrix.array, i = 16 * b.count++;
      m[i] = w;
      m[i + 5] = h;
      m[i + 10] = l;
      m[i + 12] = x;
      m[i + 13] = y;
      m[i + 14] = z;
      return;
    }
    const o = this.temp;
    o.position.set(x, y, z);
    o.rotation.y = angle;
    o.scale.set(w, h, l);
    o.updateMatrix();
    b.setMatrixAt(b.count, o.matrix);
    b.setColorAt(b.count++, this.tint.set(tint));
  }
  smoke(p, tick, reduced) {
    if (p.lit > tick || tick >= p.end) return;
    const age = (tick - p.start) / 10, r = p.r;
    if (reduced) {
      this.batch('smoke', p.x, p.y, 2 * r, 1, 2 * r, 0x615b72, 0.07, false);
      this.batch('ring', p.x, p.y, 2 * r, 1, 2 * r, 0xbda0ec, 0.08, false);
      return;
    }
    const angle = (p.sourceId || 0) + age * 0.11;
    this.batch('smoke', p.x, p.y, r * 2.16, 1, r * 2.16, 0x615b72, 0.07, false, angle);
    const layers = 5;
    for (let i = 0; i < layers; i++) {
      const a = i * Math.PI * 2 / layers - angle, drift = age * 0.6 + i * 3;
      const size = r * (1.24 + 0.12 * Math.cos(drift));
      this.batch('smoke', p.x + r * 0.39 * Math.cos(a), p.y + r * 0.39 * Math.sin(a),
        size, 1, size, i % 2 ? 0xaba3b9 : 0x716b84, 0.12 + i * 0.015, false, drift * 0.23);
    }
  }
  tide(p, now) {
    this.batch('ring', p.x, p.y, p.r * 2, 1, p.r * 2, p.color, 0.12, false);
    for (let i = 0; i < 10; i++) {
      const a = now * 0.003 + i * Math.PI / 5;
      this.batch('gem', p.x + Math.cos(a) * p.r * 0.8, p.y + Math.sin(a) * p.r * 0.8,
        0.105, 0.19, 0.105, p.color, 0.26 + 0.13 * Math.sin(a * 3), false, a);
    }
  }
  effects(u, t, now, take, glowFx) {
    const s = u.casting,
      k = s.type,
      tint = s.color || gold;
    const angle = now * 0.003;
    const ring = (x, z, r, h = 0.12) => {
      if (glowFx) this.batch(r >= 5 ? 'range' : 'ring', x, z, r * 2, 1, r * 2, tint, h, false);
    };
    const sparks = (x, z, r, n, h, spin = angle) => {
      if (!glowFx) return;
      for (let i = 0; i < n; i++) {
        const a = spin + (i * Math.PI * 2) / n;
        this.batch(
          'gem',
          x + Math.cos(a) * r,
          z + Math.sin(a) * r,
          0.105,
          0.19,
          0.105,
          tint,
          h + 0.13 * Math.sin(a * 3),
          false,
          a,
        );
      }
    };
    if (t < u.castUntil && t >= u.effectAt) {
      if (['mostma', 'aglna2', 'closur'].includes(k) && glowFx && take('aura', u))
        ring(u.x, u.y, u.range);
      if (k === 'vortex' && glowFx && take('skill', u)) {
        for (let i = 0; i < 3; i++)
          sparks(u.focus.x, u.focus.y, 0.55 + 0.68 * i, 7, 0.24 + 0.37 * i, angle * 3 + i);
      }
      if (k !== 'veil' && (s.aura || k === 'logos') && take('aura', u)) sparks(u.x, u.y, 3, 12, 0.22);
    }
    if (u.shadows && take('aura', u)) sparks(u.x, u.y, 0.85, u.shadows, 1.35);
    if (u.lockUntil > t && take('skill', u)) {
      ring(u.x, u.y, 0.76, 0.18);
      sparks(u.x, u.y, 0.64, 8, 0.56, angle * 2);
    }
    if (u.cabin && this.fog.point(u.cabin.x, u.cabin.y)) {
      const q = u.cabin;
      if (t < q.start) return;
      if (t - q.start < 15) {
        if (take('skill', u)) {
          ring(q.x, q.y, 0.66);
          sparks(q.x, q.y, 0.6, 7, 0.25);
        }
      } else if (take('aura', u)) {
        ring(q.x, q.y, 1.5);
        sparks(q.x, q.y, 1.25, 12, 0.28, angle * 4);
      }
    }
    if (k === 'palsy' && t < u.castUntil && take('aura', u)) sparks(u.x, u.y, s.radius, 16, 0.15);
    if (k === 'reprisal' && t < u.poseUntil && take('aura', u)) ring(u.x, u.y, 0.85, 0.32);
    if (u.zone && take('aura', u)) {
      const z = u.zone;
      ring(z.x, z.y, z.r);
      sparks(z.x, z.y, z.r * 0.8, z.layers * 3, 0.26);
    }
    // BattleFx resolves the native attack before drawing a fallback flash.
    if (!this.bridge?.fx && u.flash && t - u.flash.at < 6 && this.fog.point(u.flash.x, u.flash.y) && take('skill', u)) {
      const { x, y, r, at } = u.flash;
      const p = (t - at + 1) / 6;
      if (['bolt', 'bind', 'logos'].includes(k)) sparks(x, y, 0.48 * p, 5, 0.65);
      else {
        ring(x, y, r * p);
        sparks(x, y, r * p * 0.68, 8, 0.16 + Math.sin(Math.PI * p) * 0.59);
        if (k === 'dawn' || k === 'ignite')
          this.batch('gem', x, y, 1.4 * (1 - p), 3 * (1 - p), 1.4 * (1 - p), tint, 0.66, false, angle);
      }
    }
  }
  plate(x, z, w, l) {
    // Keep a neutral fallback while the atlas loads or if local assets are absent.
    this.batch('box', x, z, w, 1.6, l, 0x45464a, -0.8);
  }
  build() {
    if (this.c?.lanes) return;
    this.plate(0, 0, 96, 14);
    for (const p of this.plots) this.plate(p.cx, p.cz, p.width, p.rows);
    for (const k of [-1, 1]) {
      const col = k < 0 ? blue : red;
      for (let z of [-4, 4]) this.batch('box', k * 43, z, 10, 0.05, 0.08, col, 0, false);
      this.batch('box', k * 38, 0, 0.08, 0.05, 8, col, 0, false);
    }
    // Leave the two hazard stencils at the ends of the centre line unobstructed.
    this.batch('box', 0, 0, 0.1, 0.05, 8.22, gold, 0, false);
  }
  cameraInsets(w, h) {
    const doc = this.parent.ownerDocument;
    if (!doc) return;
    const rect = (selector) => doc.querySelector(selector)?.getBoundingClientRect();
    const top = rect('.hud .top'), dock = rect('.hud .dock-guide') || rect('.hud .bottom');
    if (!top || !dock) return;
    if (this.c.lanes) {
      const intel = rect('.hud .laneIntel');
      this.orderBounds = { top: intel?.bottom || top.bottom, bottom: dock.top };
    }
    return {
      overview: this.overview,
      top: Math.max(top.bottom, rect('.hud .hints')?.bottom || 0,
        this.c.lanes ? rect('.hud .laneLine')?.bottom || 0 : 0),
      bottom: h - dock.top,
      side: Math.max(rect('.hud .rb-team.blue')?.right || 0, w - (rect('.hud .rb-team.red')?.left ?? w)),
    };
  }
  projectCamera(w, h, aiming = false, camera = null) {
    const resized = w !== this.lastWidth || h !== this.lastHeight;
    this.lastWidth = w;
    this.lastHeight = h;
    const request = resized && this.atCap ? Infinity : this.span;
    const frame = camera || cameraFrame(this.c.map, w, h, this.targetX, this.targetZ, request, aiming,
      this.camera.fov, this.cameraInsets(w, h), this.focusDeck);
    this.atCap = aiming || request >= frame.maxSpan - 1e-6;
    this.x = frame.x;
    this.z = frame.z;
    this.span = frame.span;
    const span = frame.height;
    this.viewHeight = span;
    this.px = h / span;
    const cam = this.camera;
    cam.aspect = w / h;
    const distance = span / (2 * Math.tan((cam.fov * Math.PI) / 360));
    // Keep enough depth precision to separate the deck from its backing
    // plate (0.005 tiles apart) even at maximum camera height.
    cam.near = distance * 0.1;
    cam.position.set(this.x, distance * TILT_Y, this.z + distance * TILT_Z);
    cam.lookAt(this.x, 0, this.z);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return distance;
  }
  recruitView() {
    const { clientWidth: w, clientHeight: h } = this.parent;
    if (!(w && h)) return;
    this.look(...recruitFrame(this.plots[this.slot], w / h), true);
    this.projectCamera(w, h);
  }
  home() {
    const p = this.plots[this.slot];
    this.look(p.cx, p.cz, this.c.lanes ? 16 : 11, true);
  }
  look(x, z, span = this.span, focusDeck = false) {
    this.overview = false;
    this.focusDeck = focusDeck;
    // Keep the requested centre across resizes, even if a wide view clips the pan range.
    this.targetX = this.x = x;
    this.targetZ = this.z = z;
    this.span = Math.max(6, span);
  }
  panZoom(start, focus) {
    const rect = this.parent.getBoundingClientRect();
    const zoom = start.distance ? start.distance / Math.max(1, focus.distance) : 1;
    const { span } = cameraFrame(this.c.map, rect.width, rect.height, start.cx, start.cz, Math.max(6, start.span * zoom),
      false, this.camera.fov, this.cameraInsets(rect.width, rect.height));
    // Anchor the pinch at the finger midpoint, in field CSS pixels.
    const ratio = span / start.span;
    const dx = (focus.x - rect.left - rect.width / 2) * (1 - ratio);
    const dy = (focus.y - rect.top - rect.height / 2) * (1 - ratio);
    this.look(start.cx + (start.x - focus.x + dx) / start.px,
      start.cz + (start.y - focus.y + dy) / (start.px * 0.83), span);
  }
  pick(x, y) {
    const r = this.parent.getBoundingClientRect();
    this.ray.setFromCamera(
      { x: ((x - r.left) * 2) / r.width - 1, y: 1 - ((y - r.top) * 2) / r.height },
      this.camera,
    );
    const v = this.ray.ray.intersectPlane(this.plane, new T.Vector3());
    const p = this.plots[this.slot];
    return { x: v.x, y: v.z, ...plotCell(p, v.x, v.z) };
  }
  drawEnding(shot, screen, tilePixels, delta, prefs) {
    const { subject, skin, altitude, pose, hud, pan, opacity, seconds } = shot;
    const bridge = this.bridge;
    for (const layer of [bridge.bars, bridge.barLayer, ...(bridge.timers || [])])
      if (layer) layer.alpha = hud;
    for (const a of bridge.actors.values()) {
      if (a.label) a.label.alpha = hud;
      if (a.skill) a.skill.hud.alpha = hud;
    }
    if (!subject) return;
    const { side, x, y } = subject;
    const flip = (subject.facing ?? (side === 'RED' ? -1 : 1)) < 0;
    // Draw a display-only rig without adding a target or revealing any hidden units.
    const [sx, sy] = screen(x, y, altitude);
    const size = skin?.visualWidth || 3;
    if (prefs.rbUnitShadows)
      this.batch('shadow', x, y, size, opacity, size * 0.45, 0xffffff, 0.026, false);
    if (bridge.draw('ending-subject', skin, subject, sx, sy, tilePixels(y, altitude), flip, pose ? 0 : delta, 0, pose)) {
      const sprite = bridge.actors.get('ending-subject').sprite;
      bridge.focusEnding(sprite, pan);
      sprite.alpha *= opacity;
    } else {
      const r = size * 0.8 * opacity;
      this.batch('gem', x, y, r, 1.3 * r, r, color(side), r * 0.8, true, seconds);
    }
  }
  draw(g, frameTime, shot = null) {
    const { world, players, self } = g;
    const platform = this.c.lanes?.standard ? .012 : BENCH_TOP + foundation;
    this.fog.update(world);
    this.drawFog();
    const w = this.parent.clientWidth,
      h = this.parent.clientHeight;
    if (!w || !h) return;
    if (!this.c.lanes && g.action === 'Q') this.look(...recruitFrame(this.plots[this.slot], w / h), true);
    const distance = this.projectCamera(w, h, false, shot?.camera);
    const cam = this.camera;
    // Change the 3D drawing buffer only. Picking, Spine and HUD stay in CSS pixels.
    const prefs = settingsStore.get();
    this.fxQuality = this.adaptiveFx.sample(frameTime, prefs.rbFxQuality, prefs.rbAutoFx);
    const take = sceneBudget(world.all.length, prefs, this.fxQuality);
    const scale = terrainScale[prefs.quality];
    const width = Math.round(w * scale), height = Math.round(h * scale);
    if (this.renderer.domElement.width !== width || this.renderer.domElement.height !== height)
      this.renderer.setSize(width, height, false);
    // Spine, particles and procedural effects all consume the same game-time delta.
    const delta = Math.min(0.1, Math.max(0, frameTime - this.when) / 1000) * g.speed;
    this.when = frameTime;
    this.visualMs += delta * 1000;
    const now = this.visualMs;
    (this.sweep ??= { value: 0 }).value = this.fxQuality === 'high' ? now % 2000 / 900 - 1.1 : -2;
    const alpha = Math.min(1, Math.max(0, frameTime - g.lastStep) * g.speed / 100);
    this.overlay(() => this.bridge.begin(w, h, this.fog, now / 1000));
    if (this.ghost) this.ghost.visible = false;
    for (const mesh of Object.values(this.facilities)) mesh.count = 0;
    for (const [key, b] of Object.entries(this.batches)) b.count = this.fixed[key] || 0;
    // All callers consume the pair immediately, before the next projection.
    const projected = this.projected ??= new T.Vector3();
    const pair = this.projectedXY ??= [0, 0];
    const screen = (x, z, alt = 0) => {
      const v = projected.set(x, alt, z).project(cam);
      pair[0] = ((v.x + 1) * w) / 2;
      pair[1] = ((1 - v.y) * h) / 2;
      return pair;
    };
    const tilePixels = (z, alt = 0) =>
      this.px * distance / Math.max(1, distance - (z - this.z) * 0.55947 - alt * 0.82904);
    if (world.lanes) {
      if (!this.terrainReady) {
        const { walkableXBounds:x, walkableYBounds:y } = this.c.map.corridor;
        this.plate(0, 0, x[1] - x[0], y[1] - y[0]);
        for (const p of this.plots) if (!p.inactive) this.plate(p.cx, p.cz, p.width, p.rows);
      }
      laneMarks(this, g, prefs.rbPriorityField);
      if (!this.c.lanes.front) placeLaneOrders(this, screen, w, h);
    }
    this.bridge.tick = world.tick;
    this.bridge.flight = this.c.render3d.flyingAltitudeWorld;
    this.bridge.alpha = alpha;
    if (!shot && this.commandSeats) drawCommanders(this, g, screen, tilePixels, delta, prefs.rbUnitShadows);
    this.detailAnchor = null;
    const drawUnit = (id, d, u, x, z, flip, plot, selected = false) => {
      const floor = plot && onBench(u) ? platform : 0;
      const alt = floor + elevation(u, world.tick + alpha, this.c.render3d.flyingAltitudeWorld);
      const [sx, sy] = screen(x, z, alt);
      // [ASSUMED] Match the living core's native silhouette to its fallback marker.
      const px = tilePixels(z, alt) * (plot ? plotScale(d) : 1);
      if (selected || (!plot && g.inspect === id)) {
        this.detailAnchor = {
          x: sx, y: sy - headTiles(d) * px * 0.5,
          gap: Math.max(16, (d.visualWidth || 1) * px * 0.5 + 8),
        };
      }
      const pad = Math.max(plot ? 24 : 100, (d.visualWidth || 1) * px);
      if (sx < -pad || sx > w + pad || sy < -(plot ? 24 : 100) || sy > h + Math.max(plot ? 32 : 140, (headTiles(d) + 0.4) * px)) return;
      if (!plot && u.calibrated && u.hp > 0 && !u.hidden)
        this.bridge.drawCalibration(sx - px*.33, sy - headTiles(d)*px, px);
      const ward = !plot && prefs.glowFx && shieldTint(u, world.tick);
      const nativeWard = ward && this.bridge.fx?.views?.get(id)?.ward?.find((h) => h?.alive && h.effect);
      if (nativeWard?.key === 'common_shield_01') {
        const r = Math.max(0.8, headTiles(d) * 0.79);
        this.batch('wardRay', x, z, r * 2, r * 2, r * 2, 0xffcc71, alt + r * 0.79, false);
        if (this.fxQuality !== 'low')
          this.batch('wardGlow', x, z, r * 2, r * 2, r * 2, 0xffb649, alt + r * 0.79, false);
      }
      if (ward && !nativeWard) {
        const h = Math.max(1.12, headTiles(d) * 1.24);
        const diameter = Math.max(1.24, Math.min(h * 1.25, d.visualWidth * 1.08), h * 0.9);
        // Keep the base silhouette on low. Only extra rings consume the LOD budget.
        this.batch('ward', x, z, diameter, h, diameter, ward, alt + h * 0.5, false);
        if (this.fxQuality !== 'low' && take('shield', u)) {
          this.batch('ring', x, z, diameter * 0.78, 1, diameter * 0.78, ward, alt + 0.07, false);
          if (this.fxQuality === 'high') this.batch('ring', x, z, diameter, 1, diameter, ward, alt + h * 0.5, false);
        }
      }
      const col = plot ? this.c.tierValuation.tierLabels[d.tier].color : color(u.side);
      if (prefs.rbUnitShadows && !u.hidden && !u.waiting) {
        const size = plot ? 0.93 : Math.min(3, Math.max(0.72, u.radius * 2.7));
        this.batch('shadow', x, z, size, 1, size * 0.53, 0xffffff, floor + 0.026, false);
      }
      if (this.showFootprints) {
        const diameter = plot ? 0.85 : u.radius * 2;
        this.batch('disc', x, z, diameter, 1, diameter, 0x11232f, floor + 0.032, false);
        this.batch('marker', x, z, diameter, 1, diameter, col, floor + 0.048, false);
      }
      if (
        !this.bridge.draw(
          id,
          d,
          u,
          sx,
          sy,
          px,
          flip,
          delta,
          world.all.length,
          plot ? null : combatPose(u, world.tick),
          plot,
        )
      ) {
        if (u.kind === 'outpost') return;
        this.batch('hex', x, z, .55, .75, .55, col, .38 + alt);
      }
    };
    for (const p of this.alliedPlots) {
      const mine = p.slot === this.slot;
      const state = mine ? self : players[p.slot];
      if (!state || state.side !== self.side) continue;
      const reading = g.plotInfo?.slot === p.slot ? g.plotInfo : null;
      if (mine && this.mergePlot !== state.plotUnits) {
        this.mergePlot = state.plotUnits;
        this.mergeable = new Set(mergeGroups(state, world.defs).flat());
      }
      const mergeable = mine && this.mergeable;
      const { flip, cols, rows } = p;
      const coord = (u) => [plotX(p, u.col), p.originY + u.row + 0.5];
      if (mine && g.wallet?.tiles) for (const cells of Object.values(g.wallet.tiles)) {
        for (const cell of cells) {
          const [x, z] = coord(cell);
          this.batch('marker', x, z, .95, 1, .95, 0xf5b942, .03, false);
        }
      }
      for (const tile of state.tacticalTiles ?? []) {
        const [x, z] = coord(tile);
        const [tx, ty] = screen(x, z, 0.009);
        const pad = tilePixels(z);
        if (tx >= -pad && tx <= w + pad && ty >= -pad && ty <= h + pad)
          this.batch('mark:' + tile.type, x, z, 0.98, 1, 0.98, 0xffffff, 0.009, false);
        if (reading?.key === 'tile' && reading.col === tile.col && reading.row === tile.row) {
          const [sx, sy] = screen(x, z);
          this.detailAnchor = { x: sx, y: sy, gap: tilePixels(z) * 0.55 + 8 };
          this.batch('marker', x, z, 1, 1, 1, 0x50f5aa, 0.03, false);
        }
      }
      const moving = mine && g.action === 'move' && state.plotUnits.find((u) => u.id === g.movingId);
      const point = state.wildcard;
      const movingPoint = mine && point && g.action === 'move' && g.movingId === point.id;
      if (point && !world.finale) {
        const [x, z] = coord(point);
        const selected = reading?.key === 'wildcard';
        const target = moving && mergeable.has(moving.id) && world.defs[moving.unitId].tier === 1;
        this.batch('focus', x, z, .94, 1, .94, selected || target ? 0x50f5aa : gold, platform + .016, false);
        drawUnit('p' + point.id, wildcardModel, point, x, z, flip, true, selected);
        if (mine && mergeable.has(point.id))
          this.batch('merge', x, z, .98, 1, .91, gold, platform + .065, false);
      }
      const building = mine && buildKey(g.action);
      if (building) {
        const size = facilitySize(building);
        for (let row = 0; row < rows; row++) {
          for (let col = -p.facilityCols; col < 0; col++) {
            // Highlight the union of legal footprints, including their lower halves.
            const anchor = size === 2 ? -2 : col;
            if (canBuildFacility(this.c, state, building, anchor, row) ||
                (size === 2 && canBuildFacility(this.c, state, building, anchor, row - 1)))
              this.batch('deploy', plotX(p, col), p.originY + row + 0.5, 0.94, 1, 0.94, 0x26e68a, 0.013, false);
          }
        }
      } else if (mine && !movingPoint && ['Q', 'Z', 'W', 'move'].includes(g.action)) {
        const full = state.standard && g.action === 'Q' &&
          state.plotUnits.filter(u => !onBench(u)).length >= state.capacity;
        for (let row = 0; row < rows; row++)
          for (let col = 0; col < cols + (p.postCount && ['move', 'W'].includes(g.action) ? 2 : 0); col++) {
            if (col >= cols && row % 2 * 2 + col - cols >= p.postCount) continue;
            const at = (u) => u.row === row && u.col === col;
            const unit = state.plotUnits.find(at);
            if (
              g.action === 'W'
                ? unit && mergeable.has(unit.id)
                : g.action === 'Z'
                  ? unit && world.defs[unit.unitId].tier <= 2
                  : moving && onBench(moving)
                    ? canSwap(state, world.defs, moving, col, row, unit, world.tick)
                    : !full && !unit && (g.action !== 'move' || canDeploy(state, g.movingTier, col, row))
            ) {
              const [x, z] = coord({ row, col });
              this.batch('deploy', x, z, 0.94, 1, 0.94, 0x26e68a, 0.013, false);
            }
          }
      }
      const copies = mine && this.c.lanes?.standard
        ? world.all.filter(v => v.slot === this.slot && v.extra && !v.minion && v.hp > 0 && !v.dead) : null;
      for (const u of state.plotUnits) {
        const [x, z] = coord(u);
        const floor = onBench(u) ? platform : 0;
        const selected = mine ? g.selected === u.id : reading?.id === u.id;
        drawUnit('p' + u.id, world.defs[u.unitId], u, x, z, flip, true, selected);
        if (mine && selected && this.formation?.visible) {
          // Leave the hatched area visible even when the tooltip has to flip.
          const edge = p.originX + (flip ? 0 : cols);
          const far = screen(edge, p.originY, .055)[0];
          const near = screen(edge, p.originY + rows, .055)[0];
          const offset = (flip ? Math.min(far, near) : Math.max(far, near)) - this.detailAnchor.x;
          this.detailAnchor.forward = flip ? Math.min(-1, offset) : Math.max(1, offset);
        }
        const left = onBench(u) && benchWait(state, world.tick);
        if (left && !world.finale) {
          const [sx, sy] = screen(x, z, platform);
          const d = world.defs[u.unitId], px = tilePixels(z, platform);
          this.bridge.drawCooldown(sx, sy - headTiles(d) * plotScale(d) * px, px,
            left, this.c.economy.bench.cooldownTicks, this.c.sim.tickRateHz);
        }
        if (mine && markedCard(state, u)) {
          const [sx, sy] = screen(x-.32, z-.25, floor);
          this.bridge.drawCalibration(sx, sy, tilePixels(z));
        }
        if (u.locked) {
          const [sx, sy] = screen(x + 0.34, z + 0.26, floor);
          this.bridge.drawLock(sx, sy, tilePixels(z));
        }
        if (mine && (g.action === 'E' || (movingPoint && world.defs[u.unitId].tier === 1 && mergeable.has(u.id))))
          this.batch('deploy', x, z, 0.9, 1, 0.9, 0x26e68a, floor + 0.013, false);
        if (mine && g.highlightTier && world.defs[u.unitId].tier === g.highlightTier)
          this.batch('tier', x, z, 0.98, 1, 0.91, 0x22f6ff, floor + 0.07, false);
        if (mine && mergeable.has(u.id))
          this.batch('merge', x, z, 0.98, 1, 0.91, 0xffdc32, floor + 0.065, false);
        if (copies) formationBadge(this, g, u, screen, x, z, tilePixels(z), copies);
        if (selected || (mine && !this.c.lanes?.standard && self.randomSpawnTargetPlotUnitId === u.id))
          this.batch('focus', x, z, 0.93, 1, 0.93, selected ? 0x50f5aa : 0xafff85, floor + 0.016, false);
      }
      for (const site of state.benches ?? []) {
        const [x, z] = coord(site);
        if (!this.c.lanes?.standard) this.facility('bench', x, z);
        if (reading?.key === 'bench' && site.col === reading.col && site.row === reading.row) {
          const [sx, sy] = screen(x, z, platform);
          this.detailAnchor = { x: sx, y: sy, gap: tilePixels(z) * 0.5 + 8 };
          this.batch('marker', x, z, 1, 1, 1, 0x50f5aa, platform + 0.03, false);
        }
        const occupant = state.plotUnits.find((u) => u.col === site.col && u.row === site.row);
        if ((moving && canSwap(state, world.defs, moving, site.col, site.row, occupant, world.tick)) ||
            (mine && state.standard && (g.action === 'Q' && !occupant ||
              g.action === 'W' && occupant && mergeable.has(occupant.id))))
          this.batch('deploy', x, z, 0.86, 1, 0.86, 0x26e68a, platform + 0.01, false);
      }
      for (const t of state.pylons) {
        const x = plotX(p, t.col), z = p.originY + t.row + 0.5;
        if (reading?.key === 'pylon' && t.col === reading.col && t.row === reading.row) {
          const [sx, sy] = screen(x, z, 0.6);
          this.detailAnchor = { x: sx, y: sy, gap: tilePixels(z) * 0.5 + 8 };
          this.batch('marker', x, z, 1, 1, 1, 0x50f5aa, 0.03, false);
        }
        if (this.facility('pylon', x, z)) continue;
        this.batch('hex', x, z, 0.84, 0.32, 0.84, 0x253343, 0.16);
        this.batch('gem', x, z, 0.67, 1.3, 0.67, gold, 0.81, true, now / 800);
      }
      for (const key of state.converter ? [...TECH_BUILDINGS,'converter'] : TECH_BUILDINGS) {
        const site = state[key];
        if (!site) continue;
        const x = plotX(p, site.col, 2), z = p.originY + site.row + 1;
        const selected = reading?.key === key || (mine && g.panel === key);
        if (!this.facility(key, x, z))
          this.batch(key === 'engineeringBay' ? 'box' : 'hex', x, z, 1.52, 1.2, 1.52, 0x5ba8cc, 0.6);
        if (selected) {
          const [sx, sy] = screen(x, z, key === 'engineeringBay' ? 1 : 0.6);
          this.detailAnchor = { x: sx, y: sy, gap: tilePixels(z) + 8 };
        }
      }
      const hover = mine && g.hover;
      if (hover && g.action && g.action !== 'N' && (hover.inside || hover.workshop || (point && hover.unit === point))) {
        const size = building ? facilitySize(building) : 1;
        const x = plotX(p, hover.col, size);
        const z = p.originY + hover.row + size / 2;
        if (building && size === 1) this.previewBuilding(building, x, z, g.valid);
        const floor = hover.facility === 'bench' && moving ? platform : 0;
        const tint = g.valid ? 0xa4ffcf : red;
        this.batch(building ? 'footprint' : 'focus', x, z, size - 0.09, 1, size - 0.09,
          g.valid ? 0x6affbc : 0xff4455, floor + 0.022, false);
        for (const sign of [-1, 1]) {
          const edge = sign * (size / 2 - 0.04);
          this.batch('box', x + edge, z, 0.034, 0.008, size - 0.05, tint, floor + 0.027, false);
          this.batch('box', x, z + edge, size - 0.05, 0.008, 0.034, tint, floor + 0.027, false);
        }
      }
    }
    // Returning guards are non-combatants. They move on the shared tick and
    // obey normal enemy visibility, but never provide vision or a health target.
    for (const u of world.lanes?.returning || []) {
      if (!this.fog.canSee(u)) continue;
      const d = world.defs[u.unitId];
      const x = u.x + (u.prevX - u.x || 0) * (1 - alpha);
      const y = u.y + (u.prevY - u.y || 0) * (1 - alpha);
      if (d) drawUnit(u.id, d, u, x, y, u.facing < 0, false);
    }
    for (const u of this.fog.units.values()) {
      if (shot?.subject?.kind === 'boss' && u.kind === 'boss' && u.side === shot.subject.side) continue;
      const col = color(u.side),
        x = u.x,
        z = u.y;
      if (u.artsBarrier > 0 || u.engineShield > 0 || u.barrier > 0) {
        const top = headTiles(u) + elevation(u, world.tick + alpha, this.c.render3d.flyingAltitudeWorld);
        const fraction = Math.min(1, (u.artsBarrier || u.engineShield || u.barrier) / u.maxHp);
        this.batch('box', x, z, 0.85 * fraction, 0.06, 0.06, 0xffdc78, top, false);
      }
      if (u.token === 'tear') {
        if (g.inspect === u.id) {
          const [sx, sy] = screen(x, z, 0.68);
          this.detailAnchor = { x: sx, y: sy, gap: tilePixels(z) * 0.5 + 8 };
        }
        this.batch('gem', x, z, 0.52, 1.15, 0.52, 0x48deee, 0.68, true, now / 750);
        if (take('aura', u)) this.batch('ring', x, z, 0.95, 1, 0.95, col, 0.12, false);
        this.batch('box', x, z, (0.95 * u.hp) / u.maxHp, 0.045, 0.05, col, 1.38, false);
        continue;
      }
      if (g.inspect === u.id && (u.kind || u.guard) && u.range && !(u.kind === 'statue' && this.c.lanes?.standard))
        this.batch('ring', x, z, 2 * u.range, 1, 2 * u.range, col, 0.028, false);
      if (u.kind !== 'boss') {
        const ix = x + (u.prevX - x || 0) * (1 - alpha);
        const iz = z + (u.prevY - z || 0) * (1 - alpha);
        const interpolate = u.side === self.side || this.fog.point(ix, iz);
        drawUnit(
          u.id,
          u,
          u,
          (interpolate ? ix : x) + (u.sword ? (u.side === 'BLUE' ? 0.72 : -0.72) : 0),
          interpolate ? iz : z,
          (u.facing ?? (u.side === 'RED' ? -1 : 1)) < 0,
          false,
        );
      } else {
        const r = u.radius;
        const [sx, sy] = screen(x, z, 0);
        if (u.shieldUntil > world.tick) {
          const size = r * 2.35;
          const hue = u.side === 'BLUE' ? 0x6cdfff : 0xff9b75;
          this.batch('dome', x, z, size, size * 1.25, size, hue, 0.04, false);
          this.batch('ring', x, z, size, 1, size, hue, 0.08, false);
          const rise = (now % 1700) / 1700;
          const band = size * Math.sqrt(1 - rise * rise);
          this.batch('ring', x, z, band, 1, band, hue, 0.08 + rise * size * 0.625, false);
          const badge = document.getElementById('core-' + u.side);
          if (badge) badge.style.transform =
            'translate(' + sx + 'px,' + (sy - tilePixels(z) * r) + 'px) translate(-50%,-100%)';
        }
        if (g.inspect === u.id)
          this.detailAnchor = { x: sx, y: sy - tilePixels(z) * r, gap: tilePixels(z) * r + 8 };
        const skin = g.skins?.[u.side];
        if (prefs.rbUnitShadows && skin) {
          // Anchor to the measured footprint. Targeting radius includes the overhang.
          const width = skin.visualWidth;
          this.batch('shadow', x, z, width, 1, width * 0.45, 0xffffff, 0.026, false);
        }
        if (
          sx >= -200 &&
          sx <= w + 200 &&
          sy >= -100 &&
          sy <= h + 300 &&
          !this.bridge.draw(
            u.id,
            skin,
            u,
            sx,
            sy,
            tilePixels(z),
            (u.facing ?? (u.side === 'RED' ? -1 : 1)) < 0,
            delta,
            this.fog.units.size,
          )
        )
          this.batch('gem', x, z, r, 1.3 * r, r, col, r * 0.8 + 0.3, true, now / 1200);
      }
      if (u.channel && prefs.skillFx) {
        const c = u.channel, tx = c.aimX ?? c.x, ty = c.aimY ?? c.y;
        if (this.fog.point(tx, ty) && take('aura', u)) {
          const size = 2 * c.r;
          const remaining = size * (c.end - world.tick) / (c.end - c.start);
          this.batch('marker', tx, ty, size, 1, size, 0xff3b30, 0.1, false);
          this.batch('marker', tx, ty, remaining, 1, remaining, 0xff3b30, 0.07, false);
        }
      }
      if (u.spinning && prefs.skillFx && take('aura', u)) {
        const diameter = 2 * u.engine.talent['RotateDamage.attack@range_radius'];
        this.batch('ring', x, z, diameter, 1, diameter, 0x65dfff, 0.13, false);
      }
      if (u.casting && (prefs.glowFx || prefs.skillFx)) this.effects(u, world.tick, now, take, prefs.glowFx);
      if (u.fires && prefs.skillFx)
        for (const p of u.fires) {
          if (!this.fog.point(p.x, p.y) || !take('aura', u)) continue;
          this.batch('gem', p.x, p.y, 0.24, 0.65, 0.24, 0xff7d38, 0.4, true, now / 600);
        }
      if (u.invulnerable && u.leader !== '2089' && take('shield', u)) this.batch('ring', x, z, 1.8, 1, 1.8, 0xffe191, 0.12, false);
      if (u.lift) this.batch('ring', x, z, 1.1, 1, 1.1, 0x86ecff, 0.04, false);
      if (prefs.glowFx && g.inspect === u.id && u.auraRange)
        this.batch('range', x, z, u.auraRange * 2, 1, u.auraRange * 2, 0x5bffae, 0.06, false);
      if (prefs.glowFx && g.inspect === u.id && (u.regen || u.traits.includes('armorAura') || u.casting?.aura)) {
        const haruka = u.casting?.type === 'haruka' && world.tick >= u.effectAt && world.tick < u.castUntil;
        const diameter = (haruka ? u.casting.radius : u.veil?.until > world.tick && u.veil.pool > 0 ? u.range : this.c.sim.auraRadius) * 2;
        this.batch('range', x, z, diameter, 1, diameter, 0x5bffae, 0.06, false);
      }
    }
    const n = this.c.tech.ghostAcademy.nuke;
    for (const f of world.kitFx || []) {
      if (!prefs.skillFx) break;
      const owner = this.fog.units.get(f.from ?? f.id);
      if (owner?.leader === '2089' && f.r > 0) continue;
      const col = f.kind === 'sandStorm' || f.kind === 'driftSand' ? 0xffcf68 : color(f.side);
      if (f.from && f.to) {
        const s = this.fog.units.get(f.from), t = this.fog.units.get(f.to);
        if (!s || !t || !take('skill', owner)) continue;
        const dx = t.x - s.x,
          dz = t.y - s.y;
        this.batch(
          'box',
          (s.x + t.x) / 2,
          (s.y + t.y) / 2,
          Math.hypot(dx, dz),
          0.055,
          0.055,
          col,
          0.56,
          false,
          -Math.atan2(dz, dx),
        );
      } else if (f.r > 0 && f.r < 20 &&
          (!f.from || owner) && take('aura', owner)) {
        if (f.tiles === 'plus') {
          const size = f.r * 2 + 1;
          for (const [x, z] of [
            [size, 0.16],
            [0.16, size],
          ])
            this.batch('groundFx', f.x, f.y, x, 0.035, z, col, 0.075, false);
        } else this.batch(f.r >= 5 ? 'range' : 'ring', f.x, f.y, f.r * 2, 1, f.r * 2, col, 0.075, false);
      }
    }
    for (const p of world.fields || []) {
      if (!this.fog.intersects(p.x, p.y, p.r ?? 2)) continue;
      if (p.kind === 'smoke') {
        this.smoke(p, world.tick, !prefs.skillFx || this.fxQuality === 'low' || !take('aura'));
        continue;
      }
      if (!prefs.skillFx || !take('aura')) continue;
      if (p.kind === 'tide') {
        this.tide(p, now);
        continue;
      }
      const tint = { rum: 0xf2b352, steam: 0xe965c1, fog: 0xb63957, fire: 0xff6936, seed: 0x98dd76 };
      this.batch('ring', p.x, p.y, 2 * p.r, 1, 2 * p.r, tint[p.kind], 0.04, false);
    }
    for (const p of world.pollution || []) {
      if (!prefs.skillFx || !this.fog.intersects(p.x, p.y, p.radius) || !take('aura')) continue;
      this.batch('ring', p.x, p.y, 2 * p.radius, 1, 2 * p.radius, 0x9e659b, 0.038, false);
      const remaining = 1 - (world.tick - p.start) / p.ticks;
      this.batch(
        'ring',
        p.x,
        p.y,
        2 * p.radius * remaining,
        1,
        2 * p.radius * remaining,
        color(p.side),
        0.04,
        false,
      );
    }
    for (const z of world.supportZones || []) {
      if (z.side !== self.side && !this.fog.intersects(z.x, z.y, z.radius)) continue;
      const pulse = z.skill === 'pulse', tint = pulse ? 0x70e6ff : 0xff7470;
      this.batch('blast', z.x, z.y, z.radius, 1, z.radius, tint, 0, false);
      const inner = z.radius * (pulse ? Math.max(0, Math.min(1, 1 - (z.end - world.tick - alpha) / 6))
        : .94 + .04 * Math.cos(now * .005));
      for (const r of [z.radius, inner]) this.batch('strike', z.x, z.y, r, 1, r, tint, .05, false);
    }
    const marks = world.warnings.filter((m) => m.side === self.side || this.fog.point(m.x, m.y));
    if (g.action === 'N' && g.hover && g.valid) marks.push({ ...g.hover, skill: g.skill, preview: true });
    for (const m of marks) {
      if (m.skill === 'scan') {
        this.batch('marker', m.x, m.y, 10, 1, 10, 0x81ffe5, 0.14, false);
        continue;
      }
      if (m.skill && m.skill !== 'nuke') {
        const r = tactics[m.skill].radius;
        if (tactics[m.skill].building) {
          if (world.tick >= m.end) continue;
          const tint = m.skill === 'pulse' ? 0x70e6ff : 0xff7470;
          this.batch('blast', m.x, m.y, r, 1, r, tint, 0, false);
          this.batch('strike', m.x, m.y, r, 1, r, tint, .05, false);
          if (!m.preview) {
            const size = r * (m.end - world.tick - alpha) / tactics[m.skill].warning;
            this.batch('strike', m.x, m.y, size, 1, size, tint, .05, false);
          }
          continue;
        }
        const dir = (m.side ?? self.side) === 'BLUE' ? 1 : -1;
        if (m.skill === 'yu') {
          if (world.tick >= m.end) continue;
          this.batch('wallPreview', m.x, m.y, 0.14, 0.06, 2 * r, 0xff5029, 0.05, false);
          const segments = Math.ceil(4 * r), step = 2 * r / segments;
          for (let i = 0; i < segments; i++) {
            const y = m.y - r + (i + 0.5) * step;
            const h = (m.preview ? 1.46 : 0.42) + 0.15 * Math.cos(i * 3 + now * 0.008);
            this.batch('wallPreview', m.x, y, 0.1, h, step * 0.96, 0xff8d31, h / 2, false);
            this.batch('wallPreview', m.x + dir * 0.2, y, 0.33, 0.04, 0.065, gold, h, false);
          }
          continue;
        }
        const knight = m.skill === 'nearl2', tint = knight ? 0xffce58 : 0xff6843;
        const landed = world.tick >= m.end;
        const progress = landed ? (world.tick - m.end + alpha) / 6 : (now % 1400) / 1400;
        this.batch('blast', m.x, m.y, r, 1, r, tint, 0, false);
        for (const size of [r, r * (landed ? progress : 1 - progress)])
          this.batch('strike', m.x, m.y, size, 1, size, tint, 0.05, false);
        if (knight && !landed) this.batch('wallPreview', m.x, m.y, 0.07, 5, 0.07, gold, 2.5, false);
        const ghost = (id, d, x, y) => {
          if (!d) return;
          const [sx, sy] = screen(x, y);
          this.bridge.draw(id, d, { ...d, ghost: true }, sx, sy, tilePixels(y), dir < 0, delta, 0);
        };
        const d = world.defs[knight ? 'rb_op_nearl2' : 'enemy_9012_acloon'];
        if (knight) this.bridge.requestModel(swordSkel);
        if (d) this.bridge.requestModel(d.skel);
        if (m.preview) {
          ghost('tactical', d, m.x, m.y);
          if (knight) ghost('sword', { skel: swordSkel }, m.x + dir * 0.72, m.y + 0.2);
        }
        continue;
      }
      for (const r of [n.outerRadiusTiles, n.innerRadiusTiles]) {
        const tint = world.tick >= m.end ? gold : r === n.innerRadiusTiles ? 0xff392e : 0xffad35;
        this.batch('blast', m.x, m.y, r, 1, r, tint, 0, false);
        this.batch('strike', m.x, m.y, r, 1, r, tint, 0, false);
      }
    }
    this.overlay(() => drawCommanderFx(this, g, screen, tilePixels, alpha, prefs.skillFx && this.fxQuality !== 'low', !!shot));
    if (!this.bridge.ready && this.commandSeats && !shot && !world.finale) {
      // Keep public warnings and local aiming visible without the Pixi layer.
      const mark = p => {
        if (!(p?.r > 0) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
        const tint = p.invalid ? red : p.side === self.side ? 0x54edd6 : 0xffad35;
        this.batch('marker', p.x, p.y, p.r * 2, 1, p.r * 2, tint, .09, false);
      };
      mark(g.aimCommand);
      for (const list of [world.queue, world.commands]) for (const p of list ?? []) {
        if (p.type !== M.S2C_COMMAND || p.tick > world.tick || p.doneTick != null || p.expired ||
            world.tick >= (p.triggerTick ?? p.impact)) continue;
        mark(p);
        if (p.to) mark({ ...p, ...p.to });
      }
    }
    if (shot) this.drawEnding(shot, screen, tilePixels, delta, prefs);
    this.overlay(() => this.bridge.drawDeaths?.(screen, tilePixels, prefs.rbUnitShadows ? (a, opacity) =>
      this.batch('shadow', a.x, a.y, a.width, opacity, a.depth, 0xffffff, 0.026, false) : null, frameTime, !!shot));
    if (world.firewalls?.length || this.wallHandles?.size) drawFirewalls(this, world);
    // Static terrain is already resident. Only upload the changing suffix.
    for (const [key, b] of Object.entries(this.batches)) {
      const first = this.fixed[key] || 0;
      const changed = b.count - first;
      if (changed <= 0) continue;
      b.instanceMatrix.clearUpdateRanges();
      b.instanceMatrix.addUpdateRange(first * 16, changed * 16);
      b.instanceMatrix.needsUpdate = true;
      if (!b.instanceColor) continue;
      b.instanceColor.clearUpdateRanges();
      b.instanceColor.addUpdateRange(first * 3, changed * 3);
      b.instanceColor.needsUpdate = true;
    }
    this.overlay(() => this.bridge.fx.update(this, world, screen, w, h, delta, tilePixels, g.skins, shot ? null : g));
    this.renderer.render(this.scene, cam);
    if (this.renderer.getContext().isContextLost()) throw Error('WebGL context lost');
    this.overlay(() => this.bridge.end());
    return true;
  }
}

function disposeTerrain(scene) {
  scene.traverse((mesh) => {
    mesh.geometry?.dispose();
    if (mesh.isInstancedMesh) mesh.dispose();
    for (const mat of [mesh.material].flat()) {
      if (!mat) continue;
      mat.map?.dispose();
      mat.alphaMap?.dispose();
      mat.normalMap?.dispose();
      mat.bumpMap?.dispose();
      if (mat.roughnessMap !== mat.bumpMap) mat.roughnessMap?.dispose();
      if (mat.emissiveMap !== mat.map) mat.emissiveMap?.dispose();
      mat.dispose();
    }
  });
}
