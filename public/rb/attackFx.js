import { PROJ } from '../js/render/style.js';
import { FX_KINDS } from '../js/render/fx/kinds.js';
import { FxSystem } from '../js/render/fx/system.js';
import { allowance, fxLod, importantFx } from './fxLod.js';

const ice = FX_KINDS.frostNova.c;
const fire = FX_KINDS.scorchBurst.c;
const water = FX_KINDS.tide.c;
const green = FX_KINDS.heal.c;
const physical = PROJ.arrow.glow;
const magic = PROJ.bolt.glow;

// [ASSUMED] Shapes / tints for weapons not covered by a local prefab. Keep
// native trails, smoke, muzzle, shadow and arrival effects in the Pixi pool.
function shot(base, shape, color, overrides) {
  const spec = { ...PROJ[base], shape, ...overrides };
  if (color != null) Object.assign(spec, { glow: color, trail: color, muzzle: color });
  return { base, spec };
}

export const PROJECTILES = {
  arrow: shot('arrow', 'arrow'),
  crossbow: shot('arrow', 'bolt', 0xff984a, { len: 0.68 }),
  harpoon: shot('arrow', 'harpoon', water),
  spear: shot('arrow', 'harpoon', 0xffcf80, { len: 1.6, arc: 0.42, head: 0.55 }),
  sniper: shot('arrow', 'round', 0xff7144, { len: 2.1, width: 0.26, head: 0.47 }),
  charged: shot('arrow', 'round', 0xff4361, { len: 3, width: 0.43, head: 0.65 }),
  tracer: shot('arrow', 'round', null, { len: 1.5, width: 0.15 }),
  drone: shot('drone', 'dart'),
  droneBomb: shot('droneBomb', 'shell'),
  bomb: shot('bomb', 'shell'),
  mortar: shot('bomb', 'shell', null, { arc: 2.1 }),
  missile: shot('bomb', 'rocket', 0xff542b, { arc: 0.55, len: 1.4 }),
  grenade: shot('lob', 'shell', 0xff8333, { arc: 0.85, hit: 'boom' }),
  lob: shot('lob', 'rock'),
  axe: shot('arrow', 'axe', 0xf8b482, { arc: 0.25 }),
  bolt: shot('bolt'),
  arcDart: shot('bolt', 'dart', 0x8edfff),
  steamShard: shot('bolt', 'crystal', 0xff83ca),
  jadeBlade: shot('bolt', 'blade', 0x51f2c4),
  spinBlade: shot('arrow', 'axe', 0x89eeff, { arc: 0.85, len: 1.4, head: 0.9 }),
  goldBlade: shot('bolt', 'blade', 0xffca63),
  ember: shot('bomb', 'dart', fire, { arc: 0.15 }),
  magma: shot('bomb', 'rock', 0xff5127, { arc: 0.42 }),
  soundWave: shot('bolt', 'wave', 0xff7755),
  arcBlast: shot('bomb', 'crystal', magic, { arc: 0.54, smoke: 0x362655 }),
  mind: shot('bomb', 'blade', 0xccccff, { arc: 0.78, smoke: 0x353653 }),
  runeArrow: shot('bolt', 'arrow', 0xff6384),
  shadow: shot('bolt', 'blade', 0x9761ed, { tint: 0xddaaff, len: 0.97 }),
  frost: shot('bolt', 'crystal', ice, { tint: 0xeeffff }),
  iceSpike: shot('bomb', 'crystal', FX_KINDS.iceSpike.c, { arc: 0.18, smoke: 0x1c2630 }),
  fireball: shot('bomb', null, fire, { arc: 0.4, head: 0.61 }),
  tide: shot('bolt', 'blade', water, { arc: 0.35 }),
  shard: shot('bolt', 'crystal', 0x76ffca, { width: 0.19 }),
  seed: shot('drone', 'dart', 0xdcfb6b, { head: 0.5 }),
  mech: shot('bolt', 'rocket', 0xff955c, { len: 1.6, width: 0.42, head: 0.72, hit: 'boom' }),
  base: shot('bolt', 'crystal', 0x85dcff, { len: 1.9, width: 0.5, head: 0.8, hit: 'boom' }),
  dawn: shot('bomb', 'rocket', 0xff7758, { arc: 1.55, head: 0.83 }),
};

const MELEE = new Set(['slash', 'cleave', 'thrust', 'smash', 'punch', 'claw', 'bite',
  'fireSlash', 'waterSlash', 'frostSlash', 'oniSlash', 'oniFlurry', 'charge']);
const BEAMS = {
  droneBeam: [PROJ.drone.glow, 0.08],
  lightning: [FX_KINDS.lightning.c, 1.5],
  frostChain: [ice, 1],
  bind: [magic, 0.45],
  healWave: [green, 0],
};
const WAVES = {
  shield: 0x89dfff, summon: 0xe4ed90, pulse: 0xff74ca, frostAura: ice, frostPulse: ice,
  firePulse: fire, basePulse: 0x85dcff, mechPulse: 0xff955c, healing: green,
};
const skills = {
  bind: 'bind', punch: 'punch', frost: 'frost', bolt: 'charged', dawn: 'dawn', logos: 'shadow',
  tide: 'tide', snow: 'frostPulse', vortex: 'waterSlash', refusal: 'shard', mind: 'mind',
  ignite: 'fireball', veil: 'healing', oni: 'oniSlash', harvest: 'slash', palsy: 'lightning',
  medicine: 'healing', calcification: 'healing', surge: 'waterSlash', reprisal: 'fireSlash', front: 'frostSlash',
  monstr: 'shard', huang: 'fireSlash', closur: 'droneBurst', yato2: 'spinBlade', phenxi: 'grenade',
  acloon: 'fireball', blaze2: 'fireball', nearl2: 'slash', yu: 'fireSlash',
  haruka: 'healWave', aglna2: 'steamShard', ela: 'tracer', mostma: 'soundWave',
};

export function hasAttackFx(kind) {
  return kind === 'droneBurst' || MELEE.has(kind) || [PROJECTILES, BEAMS, WAVES].some((map) => Object.hasOwn(map, kind));
}

// FxWiring uses the original attack class to pick the right prefab from a
// group. A beam-like fallback can have a real flying projectile in the index.
export function nativeKind(kind) {
  if (kind === 'healWave') return 'orb';
  if (BEAMS[kind]) return 'bolt';
  return PROJECTILES[kind]?.base ?? 'none';
}

export function attackKind(u, event, action, target) {
  if (event === 'heal') return 'healWave';
  if (hasAttackFx(action?.fxKind)) return action.fxKind;
  if (u.adapted && u.family === '1216' && (action?.payload?.range ?? u.range) < 2) return 'smash';
  if (u.family === '10089' || (u.family === '2141' && !u.air)) return 'smash';
  if (event === 'skill' && u.casting?.type === 'oni' && u.lockUntil > u.skillShot) return 'oniFlurry';
  if (event === 'skill' && skills[u.casting?.type]) return skills[u.casting.type];
  if (event === 'basePulse') return u.side === 'RED' ? 'mechPulse' : 'basePulse';
  if (event === 'shadow' || event === 'healing') return event;
  if (event === 'droneBomb' || event === 'lob') return event;
  if (event === 'chain') return u.family === '2050' ? 'frostChain' : 'lightning';
  if (event === 'barrage' && u.family === '10027') return 'missile';
  if (u.kind === 'boss') return u.side === 'RED' ? 'mech' : 'base';
  if (u.kind === 'statue') return 'charged';
  if (u.patrol) return 'waterSlash';
  if (u.onNth && u.kitState?.[0]?.n % u.onNth.n === 0)
    return u.onNth.status === 'cold' ? 'iceSpike' : 'charged';
  if (action?.missile || (u.family === '2082' && u.stage === 2)) return 'missile';
  if (u.family === '1528' && u.damageType === 'PHYSICAL') return 'tracer';
  if (u.form === 'fly') return 'shard';
  if (u.form === 'crawl') return 'claw';
  if (u.form === 'form2' && u.family === '1516') return 'slash';
  if (u.form === 'form2' && u.family === '1535') return 'shadow';
  if (target && !target.air && !target.kind && ['10027', '1272', '1512'].includes(u.family)) {
    // Same contact tolerance as stronghold.js. Ranged attacks keep their flight time.
    const gap = Math.hypot(u.x - target.x, u.y - target.y) - u.radius - target.radius;
    if (gap <= 0.32) return u.family === '10027' ? 'cleave' : 'smash';
  }
  if (u.leader === '1506' && u.leaderPose?.clip === 'Skill') return 'spear';
  if (action?.burn) return u.family === '1213' ? 'charged' : 'fireball';
  if (hasAttackFx(u.fxKind)) return u.fxKind;
  // Dynamic summons do not all have a catalog entry.
  if (u.healOnly) return 'healWave';
  if (u.tileSplash || u.deferHit) return 'bomb';
  return u.range < 2 ? 'slash' : u.damageType === 'ARTS' ? 'bolt' : 'arrow';
}

// Local silhouettes are specified in tile fractions along the flight tangent.
const shapes = {
  arrow: [-30,-5, -21,-5, -16,-2, 14,-2, 11,-6, 29,0, 11,6, 14,2, -16,2, -21,5, -30,5, -25,0],
  bolt: [-18,-4, 6,-4, 6,-7, 21,0, 6,7, 6,4, -18,4],
  harpoon: [-28,-2, 9,-2, 3,-10, 25,0, 3,10, 9,2, -28,2],
  round: [-16,-4, 9,-4, 18,0, 9,4, -16,4],
  dart: [-14,-6, 16,0, -14,6, -8,0],
  shell: [-13,-8, 6,-8, 16,-3, 16,3, 6,8, -13,8],
  rocket: [-24,-10, -12,-6, 13,-6, 28,0, 13,6, -12,6, -24,10, -19,0],
  rock: [-13,-6, -6,-13, 9,-10, 15,3, 5,14, -11,10],
  axe: [-16,-2, 12,-2, 6,-13, 17,-9, 20,0, 17,9, 6,13, 12,2, -16,2],
  wave: [-12,-16, 6,-12, 18,0, 6,12, -12,16, 0,6, 5,0, 0,-6],
  blade: [-18,-14, 17,-4, 24,0, 17,4, -18,14, 3,0],
  crystal: [-21,0, -6,-10, 26,0, -6,10],
};

export class RbAttackFx extends FxSystem {
  constructor(ctx) {
    super(ctx);
    this.lod = fxLod(0);
    this.glowFx = this.skillFx = true;
    this.shotSerial = this.sparkSerial = 0;
    this.activeSkills = [];
    this.activeShields = [];
    this.bodies = new ctx.P.Graphics();
    this.projLayer.addChild(this.bodies);
  }
  clear() {
    super.clear();
    this.activeSkills.length = this.activeShields.length = 0;
  }
  configure({ skillFx, glowFx }, lod) {
    if ((this.skillFx && !skillFx) || (this.glowFx && !glowFx) ||
        (lod.level > this.lod.level && (this.auras.size + this.zones.length > lod.aura ||
          this.rings.length > lod.ring || this.activeSkills.length > lod.skill || this.activeShields.length > lod.shield))) {
      // Drop lingering overlays immediately, even when paused. Preserve damage
      // labels and normal shots already in flight across a preference change.
      const nums = this.nums, shots = [];
      this.nums = [];
      this.projs = this.projs.filter((p) => {
        if (p.spec.skill || p.kind === 'bombardShell') return true;
        shots.push(p);
        return false;
      });
      this.clear();
      this.nums = nums;
      this.projs = shots;
    }
    this.skillFx = skillFx;
    this.glowFx = glowFx;
    this.lod = lod;
    this.started = 0;
    while (this.activeSkills[0] <= this.time) this.activeSkills.shift();
    while (this.activeShields[0] <= this.time) this.activeShields.shift();
  }
  // [ASSUMED] Hold a burst slot for one game second and a shield slot for
  // 0.6s (the longest hex flash). Longer zones/auras have live pool caps.
  claim(u, shield = false) {
    const { lod } = this;
    const priority = importantFx(u);
    const active = shield ? this.activeShields : this.activeSkills;
    if (shield ? !this.glowFx : !this.skillFx) return false;
    if (this.started >= allowance(lod, lod.burst, priority) ||
        active.length >= allowance(lod, shield ? lod.shield : lod.skill, priority)) return false;
    active.push(this.time + (shield ? 0.6 : 1));
    this.started++;
    return true;
  }
  sample(u) {
    return importantFx(u) || this.sparkSerial++ % this.lod.stride === 0;
  }
  particle(tex, ...args) {
    if (this.parts.length >= this.lod.particles) return;
    if (!this.glowFx && ['hex', 'glow', 'pillar', 'shock', 'flare', 'soft'].includes(tex)) return;
    return super.particle(tex, ...args);
  }
  flashScreen(...args) {
    if (this.glowFx) super.flashScreen(...args);
  }
  ring(...args) {
    if (this.glowFx && this.rings.length < this.lod.ring) super.ring(...args);
  }
  zone(...args) {
    if (this.glowFx && this.zones.length + this.auras.size < this.lod.aura) super.zone(...args);
  }
  _aura(view, on) {
    if (!on || (this.glowFx && this.auras.size + this.zones.length < this.lod.aura)) super._aura(view, on);
  }
  _dressProj(pr) {
    super._dressProj(pr);
    pr.serial = this.shotSerial++;
  }
  _stepShot(pr, dt, cam, rich) {
    const detail = importantFx(pr.src?.unit) || pr.serial % this.lod.stride === 0;
    pr.trail.visible = detail;
    pr.halo.visible = detail && this.glowFx;
    return super._stepShot(pr, dt, cam, rich && detail && this.glowFx);
  }
  _updateProjs(dt) {
    super._updateProjs(dt);
    const g = this.bodies.clear();
    if (this.projLayer.children.at(-1) !== g) this.projLayer.addChild(g);
    for (const p of this.projs) {
      const shape = p.spec.shape;
      if (!shape || p.hit) continue;
      const { x, y } = p.core.position;
      const spin = shape === 'axe' || shape === 'rock';
      const a = p.ang + (spin ? p.t * 21 : 0);
      const size = Math.max(17, this.ctx.cam().scaleAt(p.tx, p.ty, p.tz)) / 100;
      const dx = Math.cos(a) * size, dy = Math.sin(a) * size;
      const pts = shapes[shape];
      g.lineStyle(Math.max(0.8, size * 2), p.glow, 1).beginFill(0x27293a, 0.95);
      for (let i = 0; i < pts.length; i += 2) {
        const X = x + dx * pts[i] - dy * pts[i + 1], Y = y + dy * pts[i] + dx * pts[i + 1];
        if (i) g.lineTo(X, Y);
        else g.moveTo(X, Y);
      }
      g.closePath().endFill().lineStyle(Math.max(1, size * 3), p.spec.tint, 1)
        .moveTo(x - 9 * dx, y - 9 * dy).lineTo(x + 12 * dx, y + 12 * dy);
    }
  }
  _impact(pr, cam) {
    if (!this.sample(pr.src?.unit)) return;
    if (!this.skillFx && ['boom', 'splash'].includes(pr.spec.hit)) return;
    super._impact(pr, cam);
    const shape = pr.spec.shape;
    if (!shape) return;
    const { x, y, s } = cam.project(pr.tx, pr.ty, pr.tz);
    const shards = shape === 'crystal' || shape === 'blade';
    this.burst(x, y, s, shards ? 6 : 3, pr.glow, { size: shards ? 0.52 : 0.3, speed: 2.7, life: 0.23 });
    if (shape === 'rocket' || pr.spec.head >= 0.65)
      this.ring(pr.tx, pr.ty, 0, 0.1, 1.25, pr.glow, 0.32, 'shock');
  }
  play(src, tgt, kind, type, skill, duration, native, arcOffset = 0) {
    if (native) return;
    if (kind === 'droneBurst') {
      const { x, y, s } = this._bodyPt(tgt, 0.5);
      this.particle('tracer', x, y, { tint: 0xffbd72, life: 0.1, s0: s / 110, s1: 0,
        rot: Math.PI / 2, anchorX: 0.95 });
      this.burst(x, y, s, 4, 0xff975a, { speed: 1.8, size: 0.32, life: 0.14 });
      return;
    }
    const tint = (skill && src.unit?.casting?.color) || (src.unit?.enhancements ? 0xffe788 : undefined);
    const projectile = PROJECTILES[kind];
    if (projectile) {
      if (kind === 'charged' || kind === 'base' || kind === 'mech') {
        const p = this._bodyPt(src, 0.45);
        this.particle('shock', p.x, p.y, { tint: projectile.spec.glow, life: 0.21, s0: p.s / 100, s1: 0 });
      }
      let spec = projectile.spec;
      if (skill) spec = { ...spec, skill: true };
      if (tint) spec = { ...spec, glow: tint, muzzle: tint, trail: tint };
      if (arcOffset) spec = { ...spec, arc: (spec.arc || 0) + arcOffset };
      this.attack(src, tgt, projectile.base, { spec, duration });
      return;
    }
    if (BEAMS[kind]) {
      const [color, jitter] = BEAMS[kind];
      if (src !== tgt) this._beam(src, tgt, tint ?? color, 0.24, jitter, jitter >= 1);
      if (kind === 'healWave') this.ring(tgt.x, tgt.y, tgt.z, 0.08, 0.62, green, 0.42);
      return;
    }
    if (WAVES[kind]) {
      const r = src === tgt ? (src.unit.auraRange || 1) : 0.78;
      this.ring(tgt.x, tgt.y, tgt.z, 0.1, r, tint ?? WAVES[kind], 0.48, 'shock');
      if (kind === 'shield' || kind === 'healing')
        this.ring(tgt.x, tgt.y, tgt.z + 0.22, 0.15, r * 0.85, tint ?? WAVES[kind], 0.6);
      return;
    }
    if (MELEE.has(kind)) this.melee(src, tgt, kind, type, tint);
  }
  melee(src, tgt, kind, type, tint) {
    const { x, y, s } = this._bodyPt(tgt, 0.45);
    const p = this._bodyPt(src, 0.45);
    const angle = Math.atan2(y - p.y, x - p.x);
    const color = tint ?? (kind === 'waterSlash' ? water : kind === 'fireSlash' ? fire :
      kind === 'frostSlash' || kind === 'charge' ? ice : type === 'TRUE' ? 0xffffff : type === 'ELEMENT' ? 0x7bffca :
        type === 'ARTS' ? magic : physical);
    const heavy = kind === 'smash' || kind === 'cleave';
    if (!this.lod || this.sample(src.unit))
      this.burst(x, y, s, heavy ? 6 : 3, color, { speed: heavy ? 3.2 : 2.2, life: 0.24 });
    if (kind === 'punch' || kind === 'smash') {
      this.particle(heavy ? 'shock' : 'flare', x, y, { tint: color, life: 0.21, s0: s / 380, s1: s / 120 });
      if (heavy) this.ring(tgt.x, tgt.y, tgt.z, 0.1, 0.83, color, 0.31, 'shock');
    } else if (kind === 'thrust' || kind === 'charge') {
      if (kind === 'charge') this.ring(tgt.x, tgt.y, tgt.z, 0.1, 0.8, ice, 0.32, 'shock');
      this.particle('tracer', x, y, { tint: color, life: 0.18, s0: s / 68, s1: s / 145,
        sx: 0.8, rot: angle, anchorX: 0.86 });
    } else {
      const n = kind === 'oniFlurry' ? 4 : kind === 'claw' ? 3 : kind === 'oniSlash' || kind === 'bite' || heavy ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const shift = kind === 'claw' ? (i - 1) * s * 0.14 : 0;
        const rot = angle + Math.PI / 2 + (kind === 'bite' ? i * Math.PI : i * 0.23 - 0.32);
        const scale = s / 128 * (heavy ? 1.45 : kind === 'bite' || kind === 'claw' ? 0.7 : 1.1);
        this.particle('slash', x - Math.sin(angle) * shift, y + Math.cos(angle) * shift,
          { tint: i && heavy ? 0xffffff : color, life: heavy ? 0.29 : 0.21, rot,
            s0: scale * 0.72, s1: scale * 1.25, spin: kind === 'bite' ? 0 : 2.8 });
      }
      if (kind === 'waterSlash' || kind === 'oniFlurry') this.ring(tgt.x, tgt.y, tgt.z, 0.2, 1.1, color, 0.43);
    }
  }
}
