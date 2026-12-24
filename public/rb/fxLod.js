// [ASSUMED] Cosmetic budgets only. Both renderers use the whole live world,
// so crossing a fog boundary or panning does not switch quality.
const levels = [
  { level: 0, particles: 800, stride: 1, official: 200, spawn: 80, skill: 48, burst: 24, shield: 32, aura: 48, ring: 80 },
  { level: 1, particles: 400, stride: 2, official: 96, spawn: 32, skill: 24, burst: 12, shield: 16, aura: 24, ring: 40 },
  { level: 2, particles: 160, stride: 3, official: 48, spawn: 16, skill: 12, burst: 6, shield: 8, aura: 12, ring: 20 },
  { level: 3, particles: 80, stride: 5, official: 24, spawn: 8, skill: 6, burst: 3, shield: 4, aura: 6, ring: 10 },
  { level: 4, particles: 48, stride: 7, official: 12, spawn: 4, skill: 4, burst: 2, shield: 3, aura: 4, ring: 7 },
  { level: 5, particles: 24, stride: 10, official: 5, spawn: 2, skill: 2, burst: 1, shield: 2, aura: 2, ring: 4 },
];

const qualities = ['low', 'medium', 'high'];
// [ASSUMED] Frame times are real milliseconds. Ignore tab suspension.
// The preference is a ceiling, never mutated by adaptive changes.
export class AdaptiveFx {
  sample(now, preference = 'high', automatic = true) {
    if (!automatic) {
      this.previous = this.preference = undefined;
      return preference;
    }
    const dt = now - this.previous;
    this.previous = now;
    if (preference !== this.preference || !Number.isFinite(dt) || dt > 500 || dt < 0) {
      if (preference !== this.preference) this.grade = qualities.indexOf(preference);
      this.preference = preference;
      this.slow = this.smooth = 0;
      this.mean = 17;
    } else {
      this.mean += (dt - this.mean) * (1 - Math.exp(-dt / 350));
      this.slow = this.mean > 32 ? this.slow + dt : 0;
      this.smooth = this.mean < 21 ? this.smooth + dt : 0;
      if (this.slow >= 900 || this.smooth >= 5000) {
        const change = this.slow >= 900 ? -1 : 1;
        this.grade = Math.max(0, Math.min(qualities.indexOf(preference), this.grade + change));
        this.slow = this.smooth = 0;
      }
    }
    return qualities[this.grade];
  }
}
export function fxLod(count, quality = 'high', automatic = true) {
  const pressure = !automatic ? 0 : count > 200 ? 3 : count > 140 ? 2 : count > 80 ? 1 : 0;
  return levels[pressure + (quality === 'low' ? 2 : quality === 'medium' ? 1 : 0)];
}

// [ASSUMED] Reserve the last quarter of crowded budgets for structures,
// patrols, leaders and tier V/VI units, regardless of spawn order.
export const importantFx = (u) => !!(u?.kind || u?.patrol || u?.leader || u?.tier >= 5);
export const allowance = (lod, cap, important) =>
  !lod.level || important ? cap : Math.max(1, Math.floor(cap * 0.75));

// Three.js rebuilds its batches every frame. Sample by stable owner ID so a
// persistent ring doesn't flicker as the render clock advances.
export function sceneBudget(count, prefs, quality = prefs.rbFxQuality) {
  const lod = fxLod(count, quality, prefs.rbAutoFx);
  const used = { skill: 0, shield: 0, aura: 0 };
  return (kind, u) => {
    if (kind === 'skill' ? !prefs.skillFx : !prefs.glowFx) return false;
    const priority = importantFx(u);
    if (!priority && kind !== 'skill' && u?.id % lod.stride > 0) return false;
    if (used[kind] >= allowance(lod, lod[kind], priority)) return false;
    used[kind]++;
    return true;
  };
}
