import { UNIT } from '../js/render/style.js';

export function idleName(clips) {
  return clips.find((n) => /^idle$/i.test(n)) ||
    clips.find((n) => /^idle/i.test(n)) ||
    clips.find((n) => /^default$/i.test(n)) || clips[0];
}

// Some skeletons (enemy_1011_wizard) have no default skin. Apply before playing
// any clip, so the build-time reference and both render paths use the same slots.
export function ensureSkin(skeleton) {
  const visible = () => skeleton.slots.some((s) => {
    const a = s.getAttachment();
    return (a?.type === 0 || a?.type === 2) && s.color.a * a.color.a > 0;
  });
  if (visible()) return;
  for (const skin of skeleton.data.skins) {
    if (skin === skeleton.data.defaultSkin) continue;
    skeleton.setSkin(skin);
    skeleton.setSlotsToSetupPose();
    if (visible()) return;
  }
}

export function modelScale(d, pxPerTile, flip = false) {
  const k = pxPerTile * UNIT.modelScale * (d.modelScale ?? 1);
  return { x: flip !== !!d.mirrorX ? -k : k, y: k * (d.modelScaleY ?? 1) };
}

export function headTiles(d) {
  return d?.visualHeight ?? UNIT.headroom;
}

// [ASSUMED] Allow some overhang on the one-tile plot. Ordinary units and
// drones stay at full scale. The cap only changes the plot projection.
export function plotScale(d) {
  return Math.min(1, 1.6 / (d.visualWidth || 1), 1.6 / headTiles(d));
}

export function sharedPose(count, d, u, pose = u.pose) {
  return count > 120 && !u.kind && !pose && !u.leader && !d.leader;
}

// Use the current pose bounds only to allocate the raster, never to set
// the displayed size. Keep the skeleton origin, even for asymmetric poses.
// [ASSUMED] 96 px/tile, 3 px filtering gutter, grow in 32px blocks up to
// 512 per side. Oversized effects reduce raster resolution uniformly.
export function poseRaster(d, bounds, density = 96) {
  const k = modelScale(d, density);
  const fit = Math.min(1, 506 / (bounds.width * Math.abs(k.x)), 506 / (bounds.height * k.y));
  const sx = Math.abs(k.x) * fit, sy = k.y * fit;
  const block = (n) => Math.min(512, Math.ceil((n + 6) / 32) * 32);
  return {
    sx, sy,
    width: block(bounds.width * sx),
    height: block(bounds.height * sy),
    x: 3 - bounds.x * sx,
    y: 3 - bounds.y * sy,
  };
}
