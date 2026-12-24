import * as T from '/vendor/three.module.js';
import { grain, wornPaint } from './desertMaterials.js';

const dark = 0x262b31, steel = 0x69717a, silver = 0xb8bec0, yellow = 0xffb51e, rust = 0xb25531;
const halfPi = Math.PI / 2;

// One unit box per part. Keep all transforms local until the final matrix upload.
function batch(scene, name, material, cast) {
  const parts = [];
  function box(x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0) {
    parts.push([x, y, z, w, h, d, color, rx, ry, rz]);
  }
  function install() {
    if (!parts.length) return;
    const geometry = new T.BoxGeometry();
    geometry.clearGroups();
    const mesh = new T.InstancedMesh(geometry, material, parts.length);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = material.isMeshStandardMaterial === true;
    const part = new T.Object3D(), tint = new T.Color();
    parts.forEach(([x, y, z, w, h, d, color, rx, ry, rz], i) => {
      part.position.set(x, y, z);
      part.rotation.set(rx, ry, rz);
      part.scale.set(w, h, d);
      part.updateMatrix();
      mesh.setMatrixAt(i, part.matrix);
      mesh.setColorAt(i, tint.setHex(color));
    });
    scene.add(mesh);
  }
  return { box, install };
}

function desert(scene, decks, texture) {
  const map = texture || grain('sand');
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(16, 10);
  // Wind streaks vary across the full basin, independently of the repeating grain.
  const basin = new T.PlaneGeometry(320, 200, 128, 80).rotateX(-halfPi);
  const points = basin.attributes.position;
  const colors = new Float32Array(points.count * 3);
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), z = points.getZ(i);
    const wind = Math.sin(0.27 * x + 0.53 * z + 1.7 * Math.sin(x * 0.19));
    const v = 0.89 + 0.12 * wind + 0.09 * Math.sin(z * 0.15 - x * 0.11);
    colors.set([v, v * v, v * v], i * 3);
  }
  basin.setAttribute('color', new T.BufferAttribute(colors, 3));
  const sand = new T.Mesh(basin, new T.MeshStandardMaterial({
    map, bumpMap: map, bumpScale: 0.18, roughness: 0.97, vertexColors: true,
  }));
  sand.position.y = -2.2;
  sand.receiveShadow = true;
  sand.name = 'gobi';
  scene.add(sand);

  const material = new T.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.74, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    const varying = 'varying vec4 rbShadow;\n';
    shader.vertexShader = varying + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      rbShadow = vec4(position.xz, instanceMatrix[0].x, instanceMatrix[2].z);
    `);
    shader.fragmentShader = varying + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 edge = (0.5 - abs(rbShadow.xy)) * rbShadow.zw;
      diffuseColor.a *= smoothstep(0.0, 2.65, edge.x) * smoothstep(0.0, 2.65, edge.y);
    `);
  };
  const shadow = new T.InstancedMesh(new T.PlaneGeometry().rotateX(-halfPi), material, decks.length);
  shadow.name = 'deckShadows';
  shadow.renderOrder = -1;
  decks.forEach(({ cx, cz, width, rows }, i) => {
    shadow.setMatrixAt(i, new T.Matrix4().makeScale(width + 4.6, 1, rows + 4.6).setPosition(cx, -2.16, cz));
  });
  scene.add(shadow);
}

// Local, Y-up kit parts. Optional user-authored modules use this same box format.
function crane(box) {
  box(0, -0.76, 0, 1.55, 1.9, 1.5, dark);
  box(0, 0.22, 0, 1.42, 0.22, 1.39, yellow);
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) box(s * 0.34, 1.79, t * 0.32, 0.13, 3, 0.13, yellow);
    for (let i = 0; i < 4; i++)
      box(0, 0.69 + i * 0.72, s * 0.32, 0.1, 0.96, 0.09, yellow, 0, 0, (i % 2 ? 1 : -1) * 0.76);
  }
  box(0, 3.31, 0, 1.32, 0.2, 1.24, dark);
  box(-0.38, 3.71, 0.12, 0.91, 0.68, 0.98, yellow);
  box(-0.38, 3.77, 0.63, 0.78, 0.35, 0.06, 0x274656);
  box(-0.38, 4.1, 0.12, 1.04, 0.12, 1.12, steel);
  box(-1.37, 3.69, 0, 0.93, 0.58, 0.77, steel);
  for (const y of [3.47, 3.96]) box(1.33, y, 0, 5.65, 0.105, 0.42, yellow);
  for (let i = 0; i < 7; i++) box(0.38 + i * 0.55, 3.71, 0, 0.09, 0.71, 0.18, yellow, 0, 0, i % 2 ? 0.85 : -0.85);
  box(0, 4.57, 0, 0.17, 1.1, 0.2, yellow);
  box(1.68, 4.52, 0, 3.54, 0.05, 0.05, dark, 0, 0, -0.31);
  box(-0.7, 4.52, 0, 1.78, 0.05, 0.05, dark, 0, 0, 0.65);
  for (const x of [3.54, 3.79]) box(x, 2.68, 0, 0.035, 1.68, 0.035, dark);
  box(3.665, 1.79, 0, 0.52, 0.34, 0.32, yellow);
  box(3.665, 1.52, 0, 0.12, 0.29, 0.14, dark);
}

function pod(box) {
  box(0, -0.53, 0, 1.22, 1.98, 1.48, dark);
  box(0, 0.31, 0, 1.26, 0.51, 1.3, steel);
  box(0, 0.58, 0, 0.83, 0.09, 1.06, dark);
  for (let i = -3; i <= 3; i++) box(0, 0.65, i * 0.14, 0.69, 0.09, 0.065, steel);
  for (const s of [-1, 1]) {
    box(0.51 * s, 0.17, 0, 0.19, 0.97, 1.43, yellow);
    box(0, -0.26, 0.74 * s, 0.85, 0.68, 0.1, rust);
    box(0, -0.09, 0.81 * s, 0.6, 0.1, 0.05, silver);
  }
}
function rack(box) {
  for (const s of [-1, 1]) for (const t of [-1, 1]) box(s, -0.37, t * 0.44, 0.11, 3.58, 0.12, steel);
  for (let i = 0; i < 3; i++) {
    const y = i * 0.78 - 1;
    box(0, y, 0, 2.18, 0.12, 1, yellow);
    for (const x of [-0.45, 0.45]) {
      box(x, y + 0.37, 0, 0.79, 0.61, 0.8, i % 2 ? rust : 0x848271);
      box(x, y + 0.37, 0, 0.13, 0.63, 0.83, dark);
    }
  }
}
function railway(box) {
  for (const s of [-1, 1]) {
    box(0.49 * s, -0.012, 0, 0.105, 0.09, 4, silver);
    box(0.91 * s, -0.21, 0, 0.16, 0.23, 4, steel);
    box(0.91 * s, 0.2, 0, 0.08, 0.08, 3.96, steel);
    box(0.91 * s, 0.25, 0, 0.054, 0.026, 3.96, yellow);
    box(0.91 * s, -0.86, 0, 0.14, 0.14, 4, dark);
    for (let i = 0; i < 6; i++) {
      box(0.91 * s, -0.53, (i - 2.5) * 2 / 3, 0.1, 0.91, 0.105, yellow, i % 2 ? 0.8 : -0.8);
      box(0.91 * s, 0.04, (i - 2.5) * 2 / 3, 0.11, 0.31, 0.13, yellow);
      box(0.71 * s, -0.025, (i - 2.5) * 2 / 3, 0.07, 0.064, 0.74, steel, 0, i % 2 ? 0.43 : -0.43);
    }
  }
  for (let i = 0; i < 11; i++) box(0, -0.11, (i - 5) * 0.36, 1.85, 0.12, 0.22, dark);
}

export function installIndustrial(scene, decks, art, occupied) {
  desert(scene, decks, art.sand);
  const metal = new T.MeshStandardMaterial({
    map: art.armor || grain('steel'), roughness: 0.62, metalness: 0.31,
  });
  const frame = batch(scene, 'chassis', metal, false);
  const attachments = batch(scene, 'rigs', metal, true);
  const rails = batch(scene, 'bridges', metal, false);
  const lamps = batch(scene, 'lenses', new T.MeshBasicMaterial({ fog: false }), false);
  const paint = batch(scene, 'stencils', wornPaint(new T.MeshBasicMaterial()), false);
  const box = attachments.box;
  function moduleAt(name, build, x, z, target = box) {
    const add = (dx, y, dz, ...args) => target(x + dx, y, z + dz, ...args);
    if (art[name]) for (const part of art[name]) add(...part);
    else build(add);
  }
  for (const { cx, cz, width, rows, facilityCols, originX, cols } of decks) {
    const left = cx - width / 2, top = cz - rows / 2;
    if (facilityCols) moduleAt('rail', railway, originX + cols / 2, (7 + top) / 2, rails.box);
    for (const s of [-1, 1]) {
      for (const t of [-1, 1]) {
        const x = cx + s * (width / 2 + 0.94), z = cz + t * (rows / 2 + 0.14);
        if (occupied(x, z, 0.7, 0.86)) continue;
        moduleAt('pod', pod, x, z);
        frame.box(x - s * 0.67, -0.54, z - t * 0.4, 0.67, 1.1, 0.72, steel);
        frame.box(x - s * 0.67, 0.08, z - t * 0.4, 0.56, 0.14, 0.41, dark);
        lamps.box(x, 0.1, z + 0.82, 0.46, 0.07, 0.042, 0xffc65e);
      }
      for (const vertical of [false, true]) {
        const length = vertical ? rows : width;
        const piece = (put, a, y, b, w, h, d, color, lean = 0) => {
          if (vertical) put(cx + s * (width / 2 + b), y, top + a, d, h, w, color, lean);
          else put(left + a, y, cz + s * (rows / 2 + b), w, h, d, color, 0, 0, lean);
        };
        piece(frame.box, length / 2, -0.8, 0.05, length, 1.6, 0.15, dark);
        for (const y of [-1.47, -0.19]) piece(frame.box, length / 2, y, 0.12, length, 0.15, 0.16, steel);
        for (let i = 0; i < length; i += 4) {
          piece(frame.box, i, -0.8, 0.17, 0.24, 1.53, 0.29, steel);
          piece(frame.box, i, -0.67, 0.33, 0.14, 0.45, 0.04, yellow);
        }
        for (let i = 0; i < length; i++) {
          const a = i + 0.5;
          piece(frame.box, a, -0.81, 0.13, 0.93, 0.9, 0.06, 0x3d4246);
          for (const dx of [-0.21, 0.21])
            piece(frame.box, a + dx, -0.8, 0.18, 0.17, 0.54, 0.06, yellow, -0.48);
          // Keep the six rail mouths open. The curb is outside the playable rectangle.
          if (!vertical && (facilityCols ? s < 0 : s > 0) &&
              decks.some((p) => p.facilityCols && Math.abs(p.originX + p.cols / 2 - left - a) < 1)) continue;
          piece(box, a, 0.06, 0.11, 0.994, 0.2, 0.22, dark);
          if (i % 2 === 0) piece(lamps.box, a, 0.164, 0.11, 0.55, 0.014, 0.073, 0xffcc49);
          if (vertical && i > 0 && i < length - 1) {
            piece(box, i, 0.27, 0.16, 0.07, 0.32, 0.075, steel);
            piece(box, a, 0.43, 0.16, 1, 0.065, 0.075, silver);
          }
        }
      }
    }
  }
  for (let x = -40; x <= 40; x += 16) {
    if (!occupied(x + 1.1, -9.2, 3.1, 0.78)) moduleAt('crane', crane, x, -9.2);
    if (!occupied(x + 5.7, -11, 1.12, 0.55)) moduleAt('rack', rack, x + 5.7, -11);
    if (occupied(x + 7, -8.7, 0.66, 0.4)) continue;
    box(x + 7, -0.67, -8.7, 0.55, 1.52, 0.55, dark);
    box(x + 7, 1.24, -8.7, 0.13, 2.48, 0.13, steel);
    box(x + 7, 2.54, -8.7, 1.21, 0.54, 0.34, dark, -0.43);
    for (const dx of [-0.29, 0.29]) lamps.box(x + 7 + dx, 2.63, -8.53, 0.49, 0.34, 0.05, 0xfff4ca, -0.43);
  }
  for (const k of [-1, 1]) for (let x = 2; x < 38; x += 4) for (const s of [-1, 1])
    paint.box(k * x, 0.013, s * 0.39, 0.14, 0.002, 1.15, k < 0 ? 0x50d7ff : 0xff7465, 0, k * s * 0.8);
  for (const b of [frame, attachments, rails, lamps, paint]) b.install();
}
