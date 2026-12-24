import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ensureSkin, idleName, modelScale } from '../public/rb/modelGeometry.js';
import { originals } from './rb-sources.mjs';

const require = createRequire(import.meta.url);
const rt = require('@pixi-spine/runtime-3.8');
const { TextureAtlas } = require('@pixi-spine/base');
const { BaseTexture, Point } = require('@pixi/core');

// Only attachment geometry is needed. Atlas coordinates are in pixels.
// [ASSUMED] An 8192-square metadata-only texture covers all local pages.
// No image allocation or GPU context is involved.
export function readSkeleton(skel) {
  const cached = skel.startsWith('/assets/local/spine/move/') && '.cache/' + skel.slice('/assets/local/'.length);
  const path = cached && existsSync(cached) ? cached : 'public' + skel;
  const atlas = new TextureAtlas(readFileSync(path.replace(/\.(skel|json)$/, '.atlas'), 'utf8'),
    (_, done) => done(new BaseTexture(null, { width: 8192, height: 8192 })));
  const loader = new rt.AtlasAttachmentLoader(atlas);
  if (path.endsWith('.json'))
    return new rt.SkeletonJson(loader).readSkeletonData(JSON.parse(readFileSync(path, 'utf8')));
  return new rt.SkeletonBinary(loader).readSkeletonData(new Uint8Array(readFileSync(path)));
}

export function measureModel(d) {
  const id = d.modelId ?? d.id;
  // Operators use standard scale. [ASSUMED] Enemies absent from every
  // edition also use the standard prefab (1, 1), without mirroring.
  const { modelScale: scale = 1, modelScaleY = 1, mirrorX } = originals[id] ?? {};
  const prefab = { modelScale: scale, modelScaleY, ...(mirrorX && { mirrorX }) };
  const k = modelScale(prefab, 1);
  const data = readSkeleton(d.skel);
  const skeleton = new rt.Skeleton(data);
  ensureSkin(skeleton);
  const clip = data.findAnimation(d.idleClip || idleName(data.animations.map((a) => a.name)));
  if (!clip) throw Error('Missing reference idle for ' + id);
  const offset = new Point(), size = new Point();
  const samples = [], feet = [];
  const grounded = d.roleGroup && d.roleGroup !== 'AIR' && !d.air;
  const footSlots = grounded ? skeleton.slots.filter(s => /foot|shoe|boot/i.test(s.data.name)) : [];
  const vertices = [];
  // [ASSUMED] Median of 12 evenly spaced Idle poses suppresses bobbing and short effects.
  for (let i = 0; i < 12; i++) {
    skeleton.setToSetupPose();
    const time = clip.duration * i / 12;
    clip.apply(skeleton, time, time, false, null, 1, 0, 0);
    skeleton.updateWorldTransform();
    for (const slot of skeleton.drawOrder) {
      const a = slot.getAttachment();
      if (!a) continue;
      if (slot.color.a * a.color.a <= 0.004) slot.setAttachment(null);
      else if (a instanceof rt.RegionAttachment) a.updateOffset();
    }
    skeleton.getBounds(offset, size);
    if (size.x > 0 && size.y > 0)
      samples.push([size.x * Math.abs(k.x), size.y * k.y, (offset.y + size.y) * k.y]);
    // Plot shadows sit on the tile. A hanging blade or chain can extend well
    // below the soles and must not lift the entire idle model off that tile.
    let sole = -Infinity;
    for (const slot of footSlots) {
      const part = slot.getAttachment();
      if (part instanceof rt.RegionAttachment) part.computeWorldVertices(slot.bone, vertices, 0, 2);
      else if (part instanceof rt.MeshAttachment)
        part.computeWorldVertices(slot, 0, part.worldVerticesLength, vertices, 0, 2);
      else continue;
      const n = part instanceof rt.RegionAttachment ? 8 : part.worldVerticesLength;
      for (let j = 1; j < n; j += 2) sole = Math.max(sole, vertices[j] * k.y);
    }
    if (Number.isFinite(sole)) feet.push(sole);
  }
  if (!samples.length) throw Error('Empty reference idle for ' + id);
  const median = (j) => +samples.map((s) => s[j]).sort((a, b) => a - b)[samples.length >> 1].toFixed(5);
  const visualWidth = median(0), visualHeight = median(1);
  // [ASSUMED] 1.12 tiles is soldier-sized. Limit the contribution of spread
  // wings and long equipment, then bound the diameter for crowded lanes.
  const extent = 0.7 * visualHeight + 0.3 * Math.min(visualWidth, 1.45 * visualHeight);
  const bodyRadius = +Math.max(0.25, Math.min(0.68, 0.39 * extent / 1.12)).toFixed(3);
  const visualBase = median(2);
  // [ASSUMED] Require persistent feet at the rig origin. Keep hovering idles
  // and models without identifiable feet on their existing alignment.
  const sole = feet.sort((a, b) => a - b)[feet.length >> 1];
  const plot = feet.length >= 9 && Math.abs(sole) <= 0.06 && visualBase - sole > 0.04
    ? { plotBase: +sole.toFixed(5) } : {};
  return { ...prefab, visualWidth, visualHeight, visualBase, ...plot, bodyRadius };
}
