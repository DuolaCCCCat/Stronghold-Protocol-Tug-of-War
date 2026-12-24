import * as T from '/vendor/three.module.js';
import { settingsStore } from '/js/ui/settingsStore.js';

export const lighting = {
  dusk: {
    sun: 0xfff0d5, power: 2.35, sky: 0x8fafd0, bounce: 0x354b61, fill: 2.2,
    fog: 0x324c65, density: 0.0052, tint: 0xe3f2ff,
  },
  daylight: {
    sun: 0xfff1d6, power: 3.05, sky: 0xdce6f2, bounce: 0x4a3b2c, fill: 1.85,
    fog: 0xe7c9a5, density: 0.0034, tint: 0xfffaf1,
  },
};

// The city uses the survey's warm key and cool fill. Keep a clear silhouette
// at full zoom-out by limiting the distance fog on the 64-tile street.
const cityLighting = {
  dusk: { sun: 0xffe5bb, power: 3.7, sky: 0xc9dcff, bounce: 0xab9283, fill: 1.48,
    fog: 0x444c57, density: .0021, tint: 0xffffff },
  daylight: { sun: 0xffe8c5, power: 3.48, sky: 0xd5e2ff, bounce: 0xae9c8d, fill: 1.55,
    fog: 0x505e69, density: .0031, tint: 0xffffff },
};

// The preview and game share one rig. Icon renders deliberately use their own lights.
export function battleLighting(scene, renderer, city = false) {
  const sky = new T.HemisphereLight();
  const sun = new T.DirectionalLight();
  if (city) sun.position.set(-42, 60, -54);
  else {
    sun.position.set(-64, 55, -59);
    sun.target.position.set(0, 0, 5);
  }
  const shadow = sun.shadow;
  shadow.mapSize.set(2048, 2048);
  Object.assign(shadow.camera, { left: -84, right: 84, bottom: -48, top: 48, near: 8, far: 210 });
  if (city) {
    const size = Math.min(4096, renderer.capabilities?.maxTextureSize ?? 2048);
    shadow.mapSize.set(size, size);
    Object.assign(shadow.camera, { left: -43, right: 43, bottom: -32, top: 32, near: 36, far: 150 });
  }
  shadow.camera.updateProjectionMatrix();
  shadow.normalBias = city ? .017 : 0.025;
  shadow.bias = city ? -.00012 : -0.00018;
  shadow.radius = city ? 1.05 : 1.6;
  scene.add(sun, sun.target, sky);
  scene.fog = new T.FogExp2();
  scene.background = scene.fog.color;
  const floors = new Set();
  const tint = new T.Color();
  let preset, frame;
  function apply({ rbLighting, rbReduceMotion }) {
    const next = city ? cityLighting[rbLighting] || cityLighting.dusk : lighting[rbLighting] || lighting.dusk;
    if (preset === next && !(rbReduceMotion && frame != null)) return;
    // Blend from the current frame even when the user reverses mid-transition.
    const animate = preset && globalThis.requestAnimationFrame && !rbReduceMotion;
    if (frame != null) cancelAnimationFrame(frame);
    preset = next;
    const colors = [sun.color, sky.color, sky.groundColor, scene.fog.color, tint];
    const start = colors.map((color) => color.clone());
    const end = [next.sun, next.sky, next.bounce, next.fog, next.tint].map((hex) => new T.Color(hex));
    const power = sun.intensity, fill = sky.intensity, density = scene.fog.density;
    const since = performance.now();
    function blend(now) {
      const t = animate ? Math.min(1, Math.max(0, (now - since) / 320)) : 1;
      const k = t * t * (3 - 2 * t);
      colors.forEach((color, i) => color.lerpColors(start[i], end[i], k));
      sun.intensity = power * (1 - k) + next.power * k;
      sky.intensity = fill * (1 - k) + next.fill * k;
      scene.fog.density = density * (1 - k) + next.density * k;
      for (const material of floors) material.color.copy(tint);
      frame = t < 1 ? requestAnimationFrame(blend) : null;
    }
    blend(since);
  }
  apply(settingsStore.get());
  const unsubscribe = settingsStore.subscribe(apply);
  function bake() {
    // Three consumes needsUpdate once on the next shadow pass. No need to bake
    // for a camera move or a colour change as the light direction is constant.
    sun.castShadow = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
  }
  return {
    ready() {
      scene.traverse((mesh) => {
        if (mesh.userData.deck) floors.add(mesh.material);
      });
      for (const mat of floors) mat.color.copy(tint);
      bake();
      renderer.domElement?.addEventListener('webglcontextrestored', bake);
    },
    dispose() {
      renderer.domElement?.removeEventListener('webglcontextrestored', bake);
      if (frame != null) cancelAnimationFrame(frame);
      unsubscribe();
      shadow.dispose();
    },
  };
}
