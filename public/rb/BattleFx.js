import { yuWallLayout, YU_WALL_SOURCE } from '../js/render/vfx/yuwall.js';
import { fxFogFilter } from './fogOfWar.js';
import { elevation } from './skillPose.js';
import { headTiles } from './modelGeometry.js';
import { audio, sound } from './Sound.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { FX_KINDS } from '../js/render/fx/kinds.js';
import { attackKind, RbAttackFx } from './attackFx.js';
import { syncCommanderFx } from './CommanderNativeFx.js';
import { prepareKingdomFx, syncKingdomFx } from './KingdomFx.js';
import { attackInfo, officialAttacks } from './officialAttackFx.js';
import { allowance, fxLod, importantFx } from './fxLod.js';
import { UF } from '../../shared/constants.js';

// Implement the mount contract used by the official launch and cast effects.
// [ASSUMED] Some rigs park the muzzle under the floor between attack frames.
export function boneOffset(names, out) {
  const p = this.launchOffset;
  if (p && names.includes(p.name)) {
    if (Number.isFinite(p.x) && Number.isFinite(p.up) &&
        (this.unit.air || p.up > 0.08) && p.up < this._headTiles * 2)
      return p;
  } else if (!names.some(name => /muzz/i.test(name)) || this.unit.air) return null;
  out.flip = this.facing < 0 ? -1 : 1;
  out.x = out.flip * Math.min(0.32, (this.unit.visualWidth || 1) * 0.27);
  out.up = this._headTiles * 0.55;
  out.angle = 0;
  return out;
}

// Read the same live counters as damage resolution. No independent lifetime
// or asset callback can outlive a break, reappear on a fogged tile or renew a buff.
export function shieldTint(u, tick) {
  if (u.dead || u.hidden || u.waiting || u.hp <= 0 || u.kind) return 0;
  if (u.timed?.['ab:mrfly']?.left > 0 || u.armor > 0 || u.yuBonus ||
      (u.family === '1292' && u.engineHits)) return 0x8bdeff;
  if (u.family === '10097' && u.frontGuard) return 0xffcf60;
  if (u.artsBarrier > 0) return 0xc9a0ff;
  if (u.hitShield > 0 || u.barrier > 0 || u.engineShield > 0) return 0x59ecff;
  if (u.armorEnd > tick || u.form === 'stone' || u.timed?.['ab:phalanx']?.left > 0 ||
      (u.leader === '1528' && !u.unshielded && !u.recover) ||
      (u.family === '1329' && (u.decay || 0) < u.native?.talent?.['def_reduce.max_stack_cnt']) ||
      (u.casting?.type === 'reprisal' && tick - u.castStart < u.casting.bb.skill_duration * 10))
    return 0xffcf60;
  if (u.melt || (u.bubble && u.bubble.attacker == null)) return 0x5fffd8;
  return 0;
}

// Explicit local prefab IDs. The two spaces in dugago names belong to
// the export. Neither reference index has a plkght-specific effect, so
// the knights use the client's generic.status.shield bubble.
const guards = {
  1101: 'common_shield_01', 1169: 'buff_defup', 1172: 'enemy_dugago _2_buff_02',
  1249: 'common_shield_01', 1292: 'enemy_duskld_shield', 1377: 'enemy_ltnclo_buff_01',
  1509: 'mousek_buff_01_start', 1511: 'enemy_mdrock_skill_buff_01',
  1517: 'enemy_xi_skill_02_buff', 1528: 'enemy_manfri_buff_01_start',
  2008: 'flking_buff_01_start_04', 2082: 'enemy_skzdd_skill_03_buff_01',
  8010: 'enemy_mcnist_shield', 10127: 'enemy_rkmbst_buff_01', 10210: 'enemy_muwiz_skill_01_buff_start',
};
export function shieldPrefab(u, tick) {
  if (u.veil?.until > tick && u.veil.pool > 0) return 'agoat2_skill_02_range_01';
  if (!shieldTint(u, tick)) return null;
  if (u.bubble && u.bubble.attacker == null) return 'haruka_talent_01_buff';
  if (u.family === '10097' && u.frontGuard) return 'enemy_crshd_shield_01';
  if (u.melt) return 'monstr_skill_03_buff_01';
  if (u.yuBonus) return 'yu_skill3_buff_01';
  if (u.casting?.type === 'nearl2' && u.hitShield > 0) return 'nearl2_skill_02_buff_02';
  if (u.casting?.type === 'reprisal' && tick - u.castStart < u.casting.bb.skill_duration * 10)
    return 'oxi_skill_02_buff_01';
  if (u.family === '1329' && (u.decay || 0) < u.native?.talent?.['def_reduce.max_stack_cnt']) {
    const stage = Math.floor(3 * (u.decay || 0) / u.native.talent['def_reduce.max_stack_cnt']);
    return 'enemy_cbshld_shield_0' + (1 + stage);
  }
  if (u.hitShield || u.engineShield || u.barrier || u.artsBarrier || u.armorEnd > tick ||
      u.form === 'stone' || u.leader === '1528' || (u.family === '1292' && u.engineHits))
    return guards[u.family] ?? 'common_shield_01';
  if (u.timed?.['ab:mrfly']?.left > 0) return 'enemy_mrfly_buff_01';
  return 'buff_defup';
}

// The gameplay boundary must stay visible even if particles are off or the FX
// budget is exhausted. wallHint uses the scene's ground fog mask.
function wallHint(scene, a) {
  scene.batch('wallHint', a.x, a.y, 0.15, 0.055, a.half * 2, 0xff7529, 0.055, false);
}

// Keep the visual anchor independent from the caster so a wall may outlive it.
export function drawFirewalls(scene, world) {
  const fx = scene.bridge.fx, system = fx?.official.system;
  const active = system?.active && fx.fx.skillFx && !system.lite &&
    scene.fxQuality !== 'low' && !(system.lod?.level >= 2);
  const walls = scene.wallHandles ??= new Map();
  for (const [wall, parts] of walls) {
    if (active && world.firewalls?.includes(wall) && world.tick < wall.end) continue;
    for (const p of parts) p.h?.kill();
    walls.delete(wall);
  }
  for (const a of world.firewalls ?? []) {
    if (world.tick >= a.end) continue;
    if (!active) {
      wallHint(scene, a);
      continue;
    }
    const source = system.lib.def(YU_WALL_SOURCE);
    const fields = (d, name) => d?.nodes.flatMap((n) => n.behaviours || []).find((b) => b.class === name)?.fields;
    const root = fields(source, 'YuS3EffectBehaviour')?._effectEachGrid?.toLowerCase();
    const cfg = root && fields(system.lib.def(root), 'YuS3EffectWithEdgeBehaviour');
    if (!cfg) {
      wallHint(scene, a);
      if (!fx.wallLoading) fx.wallLoading = system.lib.preload([YU_WALL_SOURCE], { half: system.lite });
      continue;
    }
    if (!walls.has(a)) {
      // Space the curtain at most one tile apart, with caps on the exact endpoints.
      const span = Math.ceil(a.half);
      const layout = yuWallLayout({ x: 10, y: 9, dir: a.dir > 0 ? 'RIGHT' : 'LEFT' },
        { r0: 10 - span, r1: 8 + span, c0: 10, c1: 10 }, cfg, 10);
      walls.set(a, layout.map((p) => ({
        key: p.root ? root : p.key, dx: p.root ? -a.dir * cfg._offset : 0,
        dy: (p.y - 9) * a.half / span, edge: p.edge, next: 0,
      })));
    }
    const parts = walls.get(a);
    for (const p of parts) {
      if (p.h?.alive || p.next > system.time) continue;
      const track = ({ anchor }) => {
        anchor[0] = a.x + p.dx - 10;
        anchor[1] = -a.y + p.dy - 9;
      };
      const pos = [0, 0, 0];
      track({ anchor: pos });
      p.h = system.spawn(p.key, { pos, groundZ: 0 }, { track, important: true, loop: !p.edge });
      if (p.h && p.edge) p.next = system.time + (cfg._edgeEffectInterval || 2);
    }
    if (scene.fxQuality === 'medium' || parts.some(p => !p.edge && !p.h?.effect)) wallHint(scene, a);
  }
}

const damageStyle = (type) => ({ ARTS: 'arts', TRUE: 'true', ELEMENT: 'element' })[type] || 'phys';

// [ASSUMED] Small net gains (regen, anti-heal, near-full HP) share a
// one-second label window. Never inflate gains or delay the healing FX.
export function healLabel(view, amount, tick) {
  if (!(tick <= view.healUntil)) {
    view.healUntil = tick + 10;
    view.healPending = 0;
  }
  view.healPending += amount;
  if (view.healPending < 100) return 0;
  const total = view.healPending;
  view.healUntil = -1;
  view.healPending = 0;
  return total;
}

// Stronghold's FX camera counts rows upwards. The battlefield uses +z towards the viewer.
export class BattleFx {
  constructor(P, root, renderer) {
    this.views = new Map();
    this.shots = [];
    this.hits = new Map();
    this.native = [];
    this.P = P;
    this.layers = [];
    const layers = {};
    for (const [name, z] of Object.entries({
      groundFx: -10000,
      fxNormal: 10001,
      fxAdd: 10002,
      text: 110000,
      screen: 120000,
    })) {
      const layer = new P.Container();
      layer.zIndex = z;
      root.addChild(layer);
      // Clip lingering particles, trails and damage text after vision recedes.
      this.layers.push(layer);
      layers[name] = layer;
    }
    const cam = (this.cam = {
      project(x, y, z = 0, out = {}) {
        const p = this.screen(x, -y, z);
        out.x = p[0];
        out.y = p[1];
        out.s = this.scaleAt(x, y, z);
        out.depth = 1;
        return out;
      },
      scaleAt(x, y, z) {
        return this.tilePixels(-y, z);
      },
      liftFor(x, y, z, pixels) {
        return pixels / (this.scaleAt(x, y, z) * 0.55947);
      },
      tilt: Math.atan2(0.55947, 0.82904) * 180 / Math.PI,
      position() {
        return { x: this.tx, y: this.ty - 0.55947 * this.dist, z: this.dist * 0.82904 };
      },
      tz: 0,
      dist: 96,
    });
    this.settings = { quality: 'high', damageNumbers: true };
    this.fx = new RbAttackFx({
      P,
      layers,
      settings: this.settings,
      cam: () => cam,
      view: (id) => this.views.get(id),
      timeScale: () => 1,
      heightAt: () => 0,
      loadLevel: () => this.load,
      fieldTop: () => 0,
      subProfOf: () => null,
      screenSize: () => ({ width: renderer.width, height: renderer.height }),
    });
    this.official = officialAttacks(P, renderer, layers, cam, this.views);
  }
  listen(w) {
    if (this.world) this.world.onLaunch = this.world.onImpact = this.world.onNativeFx = null;
    this.world = w;
    if (w.defs && Object.values(w.defs).some(d => d?.family === '1603')) prepareKingdomFx(this.official.system);
    this.tick = w.tick - 1;
    this.shots.length = this.native.length = 0;
    this.hits.clear();
    w.onNativeFx = (kind, p, source) => {
      // Channel warnings follow live simulation state in RbScene3D, including interruptions.
      if (kind === 'telegraph' && p.channel) return;
      if (p.key === 'haruka_talent_01_buff_hit') {
        // [ASSUMED] Coalesce overlapping pops within a tile for one tick.
        if (this.popTick !== w.tick) {
          this.popTick = w.tick;
          this.popCells = new Set();
        }
        const cell = Math.floor(p.x) + 128 * Math.floor(p.y);
        if (this.popCells.size >= 8 || this.popCells.has(cell)) return;
        this.popCells.add(cell);
      }
      if (this.native.length < 300) this.native.push([kind, p, source ?? p.from ?? p.id, w.tick]);
    };
    // Snapshot the mode and damage type on release. The attacker can switch
    // forms, spend the last round, or die before the next render frame.
    w.onLaunch = (u, v, event, action) => {
      if (!u || !v || this.shots.length >= 300) return;
      const kind = attackKind(u, event, action, v);
      const skill = event === 'skill' || (event === 'heal' && u.casting?.type === 'haruka') ||
        event === 'barrage' || event === 'shadow' ||
        event === 'healing' || event === 'charge' || !!action?.missile || !!action?.pulse;
      const type = action?.type ?? action?.payload?.damageType ??
        (skill && u.casting?.type === 'refusal' ? 'TRUE' : skill && u.casting?.type === 'vortex' ? 'ARTS' : u.damageType);
      const duration = action?.fullFlight ? action.fullFlight / w.c.sim.tickRateHz :
        action?.speed > 0 ? Math.max(0.04, Math.hypot(v.x - u.x, v.y - u.y) / action.speed) : undefined;
      const shot = {
        t: w.tick,
        a: u.id, b: v.id, kind, skill, type, duration, event,
        from: event === 'chain' || event === 'heal' || u.casting?.type === 'palsy' ? action?.from : null,
        point: v.id == null ? { x: v.x, y: -v.y, z: 0, alive: true } : null,
      };
      this.shots.push(shot);
      // catapultVolley deals damage in native callbacks, including at the
      // last locked position if the target dies. Keep this queue client-only.
      if (u.family === '10162' && event === 'lob') {
        const bb = u.engine.talent;
        const interval = Math.round(bb['Attack.attack@hit_interval'] * w.c.sim.tickRateHz);
        for (let i = 1; i < bb['Attack.attack@times']; i++)
          this.shots.push({ ...shot, t: w.tick + interval * i, aim: v });
      }
    };
    w.onImpact = (id, target, type) => this.hits.set(target.id, { id, type });
  }
  statusEffects(v, tick) {
    const { fx, official: { wiring, system } } = this;
    const u = v.unit;
    const frost = u.frozen > 0 || u.engineFrozen ? 'freeze' : u.cold > 0 ? 'cold' : null;
    const lock = u.lockUntil > tick ? 'oniLock' : null;
    const lift = u.lift ? 'levitate' : null;
    if (!frost && !lock && !lift && !v.frost && !v.lock && !v.lift && !u.chargeReady) return;
    for (const field of ['frost', 'lock', 'lift']) {
      const name = v.shown && fx.glowFx && fx.skillFx && (field === 'lift' ? lift : field === 'lock' ? lock : frost);
      if (v[field] && v[field] !== name) wiring.status(v, v[field], false);
      const changed = v[field] !== name;
      v[field] = name;
      if (!name) continue;
      if (system.active && wiring.status(v, name, true)) continue;
      if ((changed || (tick + u.id) % 6 === 0) && (field !== 'lift' || v.lastLiftFx !== tick) && fx.claim(u, true)) {
        if (field === 'lift') v.lastLiftFx = tick;
        const ice = name === 'freeze';
        fx.ring(v.x, v.y, v.z + (ice ? 0.35 : 0.1), 0.2, ice ? 0.75 : 0.52,
          ice ? 0xeaffff : name === 'levitate' ? 0x83eeff : name === 'cold' ? 0x56cfff : 0xff5533, 0.65, 'shock');
      }
    }
    if (v.shown && u.chargeReady && u.chargeLeft != null && u.moving && fx.claim(u))
      fx.ring(u.prevX, -u.prevY, 0, 0.12, 0.57, 0x82dcff, 0.3, 'shock');
  }
  nativeEffects(fog) {
    const { wiring, system } = this.official;
    const claimed = this.claimed ??= new Set();
    claimed.clear();
    const healed = this.nativeHeals ??= new Set();
    healed.clear();
    for (const [kind, p, id, tick] of this.native) {
      const src = this.views.get(id);
      if (kind === 'explode' && p.kind === 'heal') {
        // The caster can disappear between frames. Keep the healing pulse at
        // the death cell even when damage in the same tick masks the net gain.
        if (this.fx.glowFx && fog.point(p.x, p.y) && this.fx.claim(src?.unit)) {
          this.fx.zone(p.x, -p.y, 0, p.r, 0x50ffb0, 0.72, 'soft');
          this.fx.ring(p.x, -p.y, 0.08, 0.1, p.r, 0x88ffd0, 0.56, 'shock');
        }
        continue;
      }
      if (id != null && !src && kind !== 'operator' && !(kind === 'bombard' && p.scaledShell)) continue;
      if (kind === 'cast') {
        if (system.active && src?.shown && this.fx.claim(src.unit)) wiring.enemyCast(src, p.slot);
        continue;
      }
      const x = p.x ?? src?.x, y = p.y != null ? -p.y : src?.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !fog.point(x, -y)) continue;
      if (kind === 'operator') {
        if (!this.fx.skillFx || !this.fx.claim(src?.unit)) continue;
        const wave = p.key === 'mostma_skill_03_start';
        const point = { x, y, z: 0, alive: true, facing: p.facing ?? src?.facing };
        const placed = system.active && (wave
          ? wiring.wave({ ...src, ...point }, { x: p.tx, y: -p.ty })
          : wiring.playOn(p.key, point, { flipFrom: src }));
        if (placed && (p.attack === 'heal' || p.key === 'agoat2_skill_02_hit_01' || p.key === 'monstr_skill_03_heal'))
          healed.add(p.target);
        if (placed && p.attack) claimed.add([tick, id, p.attack, p.target].join('/'));
        // If an attack emitter could not be allocated, its shot owns the fallback.
        if (p.attack) continue;
        if (p.key === 'nearl2_skill_02_start_02' && p.r > 3)
          this.fx.ring(x, y, 0.12, 0.1, p.r, 0xffdb6f, 0.75, 'shock');
        if (!placed) this.fx.ring(x, y, 0.12, 0.1, p.r, src?.unit.casting?.color ?? 0x88ccff, 0.4, 'shock');
        continue;
      }
      if (kind === 'beastBlast') {
        if (this.fx.claim()) this.fx.explosion(x, y, 0, p.r, 0xffb54a, { heavy: true });
        continue;
      }
      // The original fixed-size prefab only covers one tile.
      if (kind === 'explode' && p.kind === 'aoeAttack') {
        if (this.fx.claim(src?.unit)) this.fx.explosion(x, y, 0, p.r, 0xff7a33);
        continue;
      }
      if ([p.target, p.to, p.id, p.from].some((key) => typeof key === 'number' && !this.views.has(key))) continue;
      const style = FX_KINDS[kind]?.a;
      const shield = style === 'shield' || style === 'shatter' || p.kind === 'artsBarrier';
      if ((shield || ['zone', 'healAoe', 'wall', 'domain', 'wave'].includes(style)) &&
          (!this.fx.glowFx || !this.fx.sample(src?.unit))) continue;
      if (!this.fx.claim(src?.unit, shield)) continue;
      const extra = { ...p, id: p.id ?? id, x, y };
      for (const key of ['ty', 'fy', 'fromY']) if (Number.isFinite(extra[key])) extra[key] *= -1;
      if (kind === 'blink' && p.travel != null) {
        // Use exact landing coordinates, even several ticks after the jump.
        // Show only the arrival flash if the origin was outside sight.
        delete extra.id;
        if (!fog.point(p.fx, p.fy)) {
          delete extra.fx;
          delete extra.fy;
        }
      }
      // The original shell prefab has a fixed footprint. The procedural
      // telegraph and blast both accept the exact radius from the simulation.
      if (!p.scaledShell && system.active && wiring.simFx(kind, x, y, extra)) continue;
      if (Object.hasOwn(FX_KINDS, kind)) this.fx.simFx(kind, x, y, extra);
    }
    this.native.length = 0;
  }
  update(scene, w, screen, width, height, gameDelta, tilePixels, skins, game) {
    const { views, cam, fx, official } = this;
    const { wiring, system } = official;
    const { fog } = scene;
    const prefs = settingsStore.get();
    const quality = scene.fxQuality ?? prefs.rbFxQuality;
    const lod = fxLod(w.all.length, quality, prefs.rbAutoFx);
    this.load = lod.level;
    this.settings.quality = this.load >= 2 ? 'low' : quality;
    Object.assign(cam, { screen, tilePixels, scale: scene.px, tx: scene.x, ty: -scene.z, cx: width / 2, cy: height / 2,
      dist: height / (2 * scene.px * Math.tan(scene.camera.fov * Math.PI / 360)) });
    if (this.P && fog.surface) {
      if (!this.feather) {
        this.feather = fxFogFilter(this.P, fog);
        for (const layer of this.layers) {
          layer.filters = [this.feather.filter];
          layer.filterArea = new this.P.Rectangle();
        }
      }
      this.feather.update(cam);
      for (const layer of this.layers) Object.assign(layer.filterArea, { width, height });
    }
    if (w !== this.world || w.finale !== this.finale) {
      this.finale = w.finale;
      fx.clear();
      official.clear();
      views.clear();
      this.listen(w);
    }
    fx.configure(prefs, lod);
    // Opaque prefabs combine projectiles with attached lights and skill
    // emitters. Use the separable procedural renderer if either is disabled.
    official.configure(prefs.skillFx && prefs.glowFx ? prefs.officialFx : 'off', lod);
    if (w.tick !== this.tick) {
      const jump = w.tick - this.tick > 5;
      if (jump) {
        fx.clear();
        official.clear();
        this.shots.length = this.native.length = 0;
        this.hits.clear();
      }
      // Leaving sight is not a death. Forget the last HP and position before
      // looking up projectile endpoints, including shots queued this tick.
      for (const [id, v] of views) {
        if (fog.units.has(id) || (v.unit.dead && fog.point(v.unit.x, v.unit.y))) continue;
        v.alive = false;
        v.destroyed = true;
        wiring.release(v);
        if (v.active) fx.skill(v, false);
        views.delete(id);
      }
      const freshViews = this.freshViews ??= [];
      freshViews.length = 0;
      for (const u of fog.units.values()) {
        let v = views.get(u.id);
        const fresh = !v;
        if (!v) {
          v = {
            id: u.id,
            isEnemy: u.side !== fog.side,
            alive: true,
            barrage: 0,
            info: attackInfo(u, w.defs?.[u.unitId]),
            boneOffset,
            maxHp: u.maxHp,
          };
          views.set(u.id, v);
          freshViews.push(v);
        }
        v._headTiles = headTiles(u.kind === 'boss' ? skins?.[u.side] : u);
        const actor = scene.bridge?.actors?.get(u.id);
        v.launchOffset = actor && actor.last === scene.bridge.frame ? actor.launchOffset : null;
        v.facing = u.facing ?? (u.side === 'RED' ? -1 : 1);
        v.x = u.x;
        v.y = -u.y;
        v.z = elevation(u, w.tick + (scene.bridge?.alpha || 0), scene.c.render3d.flyingAltitudeWorld);
        v.form = u.form;
        v.gameT = w.tick / w.c.sim.tickRateHz;
        // Instant S2 has no switched mode. Its ward outlives the casting animation.
        const mode = u.casting?.type !== 'veil' && (u.castUntil > w.tick || u.skillShot === w.tick);
        v.flags = (u.air ? UF.FLYING : 0) | (mode ? UF.SKILL : 0);
        v.seen = w.tick;
        v.unit = u;
        const [sx, sy] = screen(u.x, u.y, v.z);
        v.shown = sx > -80 && sx < width + 80 && sy > -80 && sy < height + 80 && !jump;
        if (u.casting?.type === 'surge' && system.active) wiring.cabin(v, w.tick);
        this.statusEffects(v, w.tick);
        if (fresh && v.shown && !u.kind && w.tick > 2 && this.load < 2 && prefs.glowFx && fx.sample(u)) fx.deploy(v);
        if (v.shown && u.castStart > this.tick) {
          if (fx.claim(u)) {
            if (v.nativeSkill && system.active) wiring.skill(v, false);
            v.nativeSkill = system.active;
            if (!v.nativeSkill || !wiring.skill(v, true)) fx.skill(v, true);
          }
          sound(u, 'skill');
        }
        if (v.shown && prefs.glowFx && u.supportOnly && !u.token &&
            (fresh || (w.tick + u.id) % 20 === 0) && fx.sample(u) && fx.claim(u, u.fxKind === 'shield'))
          fx.play(v, v, u.fxKind, u.damageType);
        if (v.shown && fresh && (u.seed || u.roleGroup === 'SUMMON') && fx.claim(u)) fx.simFx('summon', v.x, v.y, { id: v.id });
        if (v.shown && u.kind === 'statue' && u.shot > this.tick)
          fx.ring(v.x, v.y, 0, 1.15, 0.12, 0xff4361, u.windupTicks / w.c.sim.tickRateHz, 'shock', 'in');
        if (v.shown && u.pulseTick > this.tick) fx.ring(u.x, -u.y, 0, 0.1, 3, 0xffd25b, 0.5);
      }
      if (freshViews.length && system.active) wiring.more(freshViews);
      this.nativeEffects(fog);
      const nativeFlashes = this.nativeFlashes ??= new Set();
      nativeFlashes.clear();
      const heard = this.heard ??= new Set();
      heard.clear();
      let pending = 0;
      for (const shot of this.shots) {
        const { t, a, b, kind, event, skill, type, duration, from } = shot;
        if (t > w.tick) {
          this.shots[pending++] = shot;
          continue;
        }
        if (t <= this.tick || t < w.tick - 4) continue;
        const point = shot.aim?.dead ? { x: shot.aim.x, y: -shot.aim.y, z: 0 } : shot.point;
        const u = views.get(a),
          v = point ?? views.get(b);
        // Both endpoints must be visible. A unit killed on this tick still
        // has a view here, so its last visible shot and the killing blow play.
        const start = from == null ? u : views.get(from);
        if (!u || !v || !start || (point && !fog.point(v.x, -v.y)) || (!start.shown && !v.shown)) continue;
        const heal = u.unit.side === v.unit?.side;
        if (!heard.has(a) && !heal) {
          sound(u.unit, 'attack', skill || u.active);
          heard.add(a);
        }
        if (skill && !prefs.skillFx) continue;
        // Budgets shed secondary layers. Keep a readable core shot even when
        // a large simultaneous cast has already spent this frame's burst cap.
        const rich = !skill || fx.claim(u.unit);
        shot.nativeHit = this.claimed.has([t, a, event, b].join('/'));
        const native = (shot.nativeHit && kind !== 'droneBurst') || rich && system.active && (!point || kind === 'spinBlade' || u.unit.casting?.type === 'phenxi') &&
          event !== 'basePulse' &&
          !(kind === 'drone' && (u.unit.family === '1040' || u.unit.family === '1070')) &&
          (skill || fx.sample(u.unit)) &&
          !['shadow', 'pulse', 'healing'].includes(event) && (from != null && event !== 'skill' ?
            event !== 'heal' && wiring.chain(start, v, 'chain', system.time) : wiring.launch(u, v, shot, start));
        // The entrance barrage can put all eight missiles on a single target.
        const arc = event === 'barrage' && kind === 'missile' ? (u.barrage++ % 8) * 0.19 : 0;
        if (native || shot.nativeHit) {
          if (skill) nativeFlashes.add(a + '/' + t);
        } else fx.play(start, v, kind, type, skill, duration, false, arc);
        if (!heal && !point && !duration && !this.hits.has(b)) this.hits.set(b, { id: a, type });
      }
      this.shots.length = pending;
      // Reserve a quarter of the crowded label and hit budgets for priority hits.
      const labelCap = lod.level >= 5 ? 8 : lod.level === 4 ? 16 : 24;
      const sparkCap = lod.level >= 5 ? 4 : lod.level === 4 ? 8 : 16;
      let labels = 0, sparks = 0;
      for (const [id, v] of views) {
        const u = v.unit,
          dead = v.seen !== w.tick;
        // The last ammunition shot closes the skill on its release tick.
        if ((v.active || u.castStart > this.tick) && !(u.castUntil > w.tick)) {
          fx.skill(v, false);
          if (system.active && v.nativeSkill) wiring.skill(v, false);
          v.nativeSkill = false;
        }
        v.active = u.castUntil > w.tick;
        if (!dead && v.shown && u.flash?.at > this.tick && !nativeFlashes.has(id + '/' + u.flash.at) && fog.point(u.flash.x, u.flash.y) && fx.claim(u)) {
          const { x, y, r } = u.flash;
          const k = u.casting?.type,
            tint = u.casting?.color ?? 0x9ad2ff;
          if (['dawn', 'ignite', 'burn', 'hammer', 'reprisal'].includes(k))
            fx.explosion(x, -y, 0, r, tint, { heavy: k === 'dawn' });
          else if (['frost', 'snow', 'vortex', 'tide'].includes(k)) fx.zone(x, -y, 0, r, tint, 0.9, 'soft');
          else fx.ring(x, -y, 0, 0.1, 1, tint, 0.4, 'shock');
        }
        const diff = v.hp - (dead ? 0 : u.hp);
        if (v.shown && !jump) {
          const priority = importantFx(u);
          this.settings.damageNumbers = prefs.damageNumbers && scene.px >= 18 &&
            (lod.level < 3 || labels < allowance(lod, labelCap, priority));
          const gain = diff < 0 && this.settings.damageNumbers ? healLabel(v, -diff, w.tick) : 0;
          if (diff < 0 && !gain) this.settings.damageNumbers = false;
          if (this.settings.damageNumbers && diff) labels++;
          const allowSpark = prefs.glowFx && (lod.level < 3 || sparks < allowance(lod, sparkCap, priority));
          if (diff > 0) {
            const hit = this.hits.get(id);
            const src = views.get(hit?.id);
            if (src) sound(src.unit, 'hit', src.active);
            const type = damageStyle(hit?.type);
            const spark = allowSpark && fx.sample(src?.unit);
            if (spark) sparks++;
            const native = spark && system.active && wiring.damage(v, type, src, system.time);
            fx.damage(v, diff, type, src, null, { noSpark: !spark || native });
          } else if (diff < 0) {
            const spark = allowSpark && fx.sample(u);
            if (spark) sparks++;
            fx.heal(v, gain || -diff, { noSpark: !spark || this.nativeHeals.has(id) || (system.active && wiring.heal(v, system.time)) });
            audio.battle('heal', { unitKey: 'heal' + id, volume: 0.35 });
          }
          if (dead) {
            fx.death(v);
            sound(u, 'die');
          }
        }
        if (dead) {
          v.alive = false;
          wiring.release(v);
          fx.skill(v, false);
          views.delete(id);
        } else v.hp = u.hp;
      }
      this.hits.clear();
      if (system.active) wiring.sync(views.values());
      for (const p of w.warnings) {
        if (!p.skill && p.end > this.tick && p.end <= w.tick && !jump && fog.point(p.x, p.y)) {
          // The targeting and detonation markers in RbScene3D always survive.
          if (prefs.skillFx)
            fx.explosion(p.x, -p.y, 0, w.c.tech.ghostAcademy.nuke.outerRadiusTiles, 0xff933e, { heavy: true });
          audio.battle('enemyDieHeavy');
          if (prefs.skillFx && prefs.glowFx) fx.flashScreen(0xffe8cd, 0.62, 0.5);
        }
      }
      this.tick = w.tick;
    }
    // Include paused replays and asynchronous loads. Re-evaluate when the
    // quality setting changes even if the simulation hasn't advanced.
    for (const v of views.values()) {
      if (v.unit.flameLock || v.lineTarget) {
        const target = system.active && views.get(v.unit.flameLock);
        wiring.flameLine(v, target && (v.shown || target.shown) ? target : null);
      }
      let key = system.active && (v.unit.sword ? 'token_nearl2_idle' : shieldPrefab(v.unit, w.tick));
      if (key) {
        // v.shown suppresses one-shot effects on replay seeks. A persistent
        // shield should return immediately, including on a paused camera pan.
        const [sx, sy] = screen(v.x, -v.y, v.z);
        if (sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80) key = null;
      }
      if (key || v.ward) wiring.ward(v, key, quality);
    }
    if (game?.c?.lanes?.standard || this.commandFx) syncCommanderFx(this, scene, game);
    fx.update(gameDelta);
    // The common layer clears domainGfx in update. Draw the unified contour next.
    if (w.fields?.length || this.kingdomFx) syncKingdomFx(this, w, prefs.skillFx);
    official.update(gameDelta);
  }
}
