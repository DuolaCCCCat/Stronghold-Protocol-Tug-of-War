import { deathClips } from './endSequence.js';
export { deathClips };
import { loadQueue, timed } from './reconnect.js';
import { ensurePixi } from '/js/render/app/pixi.js';
import { loadSpineData } from '/js/assets.js';
import { BattleFx } from './BattleFx.js';
import { skinPoint } from '../js/render/vfx/mounts.js';
import { ensureSkin, idleName, headTiles, modelScale, poseRaster, sharedPose } from './modelGeometry.js';
import { combatPose, normalMotion } from './skillPose.js';
import { recruitName } from '/shared/rb_recruits.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { fxAtlas } from '/js/render/textures.js';
import { barWidth, barHeight, initSkillBar, updateSkillBar, updateAmmoCount } from '/js/render/skillBar.js';
import { skillGauge } from './skillGauge.js';
import { COLORS } from '/js/render/style.js';
import { t } from '../../shared/i18n.js';

const elementColor = { burn: 0xff854d, neural: 0xffdd52, apoptosis: 0xc490ff, erosion: 0x56d6ff, rampage: 0xff5784 };

// A prefab's Muzzle transform can be at the feet until the Spine bone
// follower runs. Capture the actual pose before a shared baker reuses its rig.
function captureMuzzle(pose, data, d, index) {
  const skeleton = pose.sprite.skeleton;
  if (pose.muzzleIndex === undefined || pose.muzzleSource !== index) {
    const id = d.modelId ?? d.unitId;
    const def = index?.units?.[id] ?? index?.units?.[id?.replace(/_\d+$/, '')];
    const mount = skinPoint(index?.skins?.[def?.skin], 'muzzle', false);
    const names = mount?.bones ?? ['Muzzle', 'F_Muzzle', 'C_Muzzle'];
    pose.muzzleSource = index;
    pose.muzzleIndex = -1;
    for (const name of names) {
      const i = data.findBoneIndex(name);
      if (i >= 0) {
        pose.muzzleIndex = i;
        break;
      }
    }
  }
  const bone = skeleton.bones[pose.muzzleIndex];
  if (!bone) return;
  const point = pose.muzzle ??= {};
  point.name = bone.data.name;
  point.x = bone.worldX;
  point.y = bone.worldY;
  point.angle = Math.atan2(-bone.matrix.b, bone.matrix.a) * 180 / Math.PI;
}

export function guardName(u) {
  if (u.kind === 'outpost') return t('无胄盟弩手组长');
  return u.patrol ? t('假想敌：鳍') : t('假想敌：铳');
}

// [ASSUMED] The on-foot Attack hides all horse attachments. Copy only the
// rider's upper-body bone timelines onto a second track, never the slots,
// hips or legs. The original Spine data remains shared with the first phase.
const riderAttacks = new WeakMap();
// Only identical, simultaneous operator casts qualify. Different releases
// of the same clip must not borrow each other's animation time.
const castKey = (u, pose) =>
  [u.skel, u.modelScale, u.modelScaleY, pose.clip, pose.start, pose.loop, pose.rate].join('|');
function riderAttack(data) {
  let clip = riderAttacks.get(data);
  if (!clip) {
    const attack = data.findAnimation('Attack');
    const bones = attack.timelines.filter((t) => t.boneIndex != null &&
      /^F_(Chest|Waist|Head|[LR]_(Arm|Forearm|Hand)|Weapon.*)$/.test(data.bones[t.boneIndex].name));
    clip = new attack.constructor('mountedStrike', bones, attack.duration);
    riderAttacks.set(data, clip);
  }
  return clip;
}

function releaseBridge({ fx, endStage, root, renderer }) {
  for (const release of [
    () => fx?.feather?.destroy(),
    () => fx?.official?.clear(),
    () => fx?.fx?.clear(),
    () => (endStage || root)?.destroy({ children:true }),
    () => renderer?.destroy(true),
  ]) {
    try { release(); } catch (error) { console.warn('Spine cleanup', error); }
  }
}

// Same screen-space projection as the terrain. Depth order follows the ground contact.
// [ASSUMED] Keep a small overflow for the last 120 ms of interrupted fades.
export const DEATH_CAP = 24;
const TAIL = 0.55;
export class Spine3DBridge {
  constructor(parent, elementGaugeMax, skins) {
    this.elementGaugeMax = elementGaugeMax;
    this.actors = new Map();
    this.poses = new Map();
    this.data = new Map();
    this.load = loadQueue(12);
    this.pending = new Set();
    this.failed = new Map();
    this.appeared = new Map();
    this.frame = 0;
    this.parent = parent;
    this.generation = 0;
    this.ready = false;
    for (const skin of Object.values(skins ?? {})) if (skin?.skel) this.requestModel(skin.skel);
    this.retry();
  }
  get loaded() { return this.data.size; }
  get total() { return this.loaded + this.pending.size + this.failed.size; }

  retry() {
    if (this.disposed || this.initializing) return this.initializing;
    if (this.ready) {
      for (const key of this.failed.keys()) {
        this.failed.delete(key);
        this.requestModel(key, true);
      }
      return;
    }
    this.error = null;
    const generation = ++this.generation;
    const parts = {};
    // Each of the two sequential vendor scripts has its own 10 s deadline.
    this.initializing = timed(Promise.resolve().then(ensurePixi), 21000).then(P => {
      if (this.disposed || generation !== this.generation) return;
      parts.P = P;
      parts.glow = fxAtlas().tex.glow;
      const root = parts.root = new P.Container();
      root.sortableChildren = true;
      const bars = parts.bars = new P.Graphics();
      bars.zIndex = 100000;
      root.addChild(bars);
      const renderer = parts.renderer = new P.Renderer({ backgroundAlpha:0, antialias:false });
      parts.fx = new BattleFx(P, root, renderer);
      this.parent.append(renderer.view);
      Object.assign(this, parts, { ready:true });
      for (const key of this.pending) this.loadModel(key, generation);
    }).catch(error => {
      releaseBridge(parts);
      if (generation === this.generation) {
        this.error = error;
        console.warn('Spine initialization', error);
      }
    }).finally(() => {
      if (generation === this.generation) this.initializing = null;
    });
    return this.initializing;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.generation++;
    this.pending.clear();
    if (!this.renderer) return;
    try {
      for (const { sprite } of this.bakers?.values() ?? []) sprite.destroy({ children:true });
      for (const pose of this.poses.values()) {
        pose.texture?.destroy(true);
        pose.sprite?.destroy({ children:true });
      }
      for (const { sprite } of this.commandsFx?.surfaces ?? []) sprite.destroy({ texture:true, baseTexture:true });
      this.depthBlur?.destroy();
    } catch (error) {
      console.warn('Spine disposal', error);
    } finally {
      releaseBridge(this);
      // Formation badges and the ending shot also use these drawing handles.
      this.bars = this.barLayer = this.timers = this.commandsFx = null;
      this.actors.clear();
      this.poses.clear();
      this.renderer = this.fx = this.root = this.P = null;
    }
  }
  begin(w, h, fog, loopTime) {
    if (!this.ready) return;
    this.fog = fog;
    this.loopTime = loopTime;
    if (fog?.world && (fog.world !== this.castWorld || this.castTick !== fog.tick)) {
      this.castWorld = fog.world;
      this.castTick = fog.tick;
      const counts = this.castCounts ??= new Map();
      counts.clear();
      if (fog.world.all.length > 200) for (const u of fog.units.values()) {
        if (!u.charId || !u.casting || u.leader || u.kind) continue;
        const pose = combatPose(u, fog.tick);
        if (!pose) continue;
        const key = castKey(u, pose);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    this.frame++;
    this.bars.clear();
    this.barCount = 0;
    this.timerCount = 0;
    for (const label of this.timers ?? []) label.visible = false;
    if (this.renderer.width !== w || this.renderer.height !== h) this.renderer.resize(w, h);
  }
  // Recycle tinted white quads in dense battles. Keep the vector path
  // for ordinary battles, lock glyphs and infrequent status highlights.
  healthRect(crowd, color, alpha, x, y, w, h) {
    if (!crowd) {
      this.bars.beginFill(color, alpha).drawRect(x, y, w, h).endFill();
      return;
    }
    if (!this.barLayer) {
      this.barLayer = new this.P.Container();
      this.barLayer.zIndex = 99999;
      this.root.addChild(this.barLayer);
      this.barCount = 0;
    }
    const layer = this.barLayer;
    const quad = layer.children[this.barCount++] ?? layer.addChild(new this.P.Sprite(this.P.Texture.WHITE));
    quad.visible = true;
    quad.tint = color;
    quad.alpha = alpha;
    quad.position.set(x, y);
    quad.width = w;
    quad.height = h;
  }
  // The projected head stays independent of the body pose and its loading state.
  drawCooldown(x, top, px, left, total, hz) {
    if (!this.ready || left <= 0) return;
    const radius = Math.max(17, Math.min(32, px * 0.31));
    const y = top - radius - 8;
    const start = -Math.PI / 2;
    const end = start + Math.PI * 2 * Math.min(1, left / total);
    const bars = this.bars;
    bars.lineStyle(2, 0x051721, 0.9).beginFill(0x081c2c, 0.94).drawCircle(x, y, radius + 2).endFill();
    bars.lineStyle(3, 0x426273, 1).drawCircle(x, y, radius);
    bars.lineStyle(4, 0x65f4ff, 1).moveTo(x, y - radius).arc(x, y, radius, start, end);
    bars.lineStyle(0).beginFill(0xffda79).drawCircle(x + radius * Math.cos(end), y + radius * Math.sin(end), 3).endFill();
    this.timers ??= [];
    let label = this.timers[this.timerCount++];
    if (!label) {
      label = new this.P.Text('', { fontFamily: 'Arial', fontWeight: 'bold', fontSize: 32, fill: 0xffffff });
      label.anchor.set(0.5);
      label.zIndex = 100001;
      this.root.addChild(label);
      this.timers.push(label);
    }
    label.visible = true;
    label.scale.set(radius / 40);
    label.position.set(x, y);
    label.text = String(Math.ceil(left / hz));
  }
  // Anchor to the tile corner even when a model is loading or shares a pose.
  drawCalibration(x, y, tilePixels) {
    if (!this.ready) return;
    const r = Math.max(6, Math.min(11, tilePixels * .16));
    const ink = 0xffdb76;
    const b = this.bars;
    b.lineStyle(0).beginFill(0x130e26, .94).drawCircle(x, y, r).endFill()
      .lineStyle(1.5, ink).drawCircle(x, y, r*.64);
    for (const d of [-1,1]) {
      b.moveTo(x+d*r*.4, y).lineTo(x+d*r, y);
      b.moveTo(x, y+d*r*.4).lineTo(x, y+d*r);
    }
    b.lineStyle(0).beginFill(ink).drawCircle(x, y, 1.4).endFill();
  }
  drawLock(x, y, tilePixels) {
    if (!this.ready) return;
    const s = Math.max(10, Math.min(20, Math.round(tilePixels * 0.32)));
    const left = Math.round(x - s / 2), top = Math.round(y - s / 2);
    this.bars.beginFill(0x081423, 0.95).drawRoundedRect(left, top, s, s, s * 0.22).endFill()
      .beginFill(0xffd582)
      .drawRoundedRect(left + s * 0.29, top + s * 0.12, s * 0.42, s * 0.52, s * 0.21).endFill()
      .beginFill(0x081423).drawCircle(x, top + s * 0.34, s * 0.1).endFill()
      .beginFill(0xffd582).drawRect(left + s * 0.18, top + s * 0.42, s * 0.64, s * 0.44).endFill();
  }
  requestModel(skel, fresh = false) {
    if (!skel || this.disposed || this.data.has(skel) || this.pending.has(skel) || this.failed.has(skel)) return;
    this.pending.add(skel);
    if (this.ready) this.loadModel(skel, this.generation, fresh);
  }
  loadModel(skel, generation, fresh = false) {
    const active = () => this.ready && this.generation === generation;
    this.load(() => active() && timed(loadSpineData({ skel }, { fresh }))).then(data => {
      if (!active()) return;
      if (!data) throw Error('Missing model ' + skel);
      this.pending.delete(skel);
      this.data.set(skel, data);
      this.appeared.set(skel, performance.now());
    }).catch(error => {
      if (!active()) return;
      this.pending.delete(skel);
      this.failed.set(skel, error);
      console.warn('Spine model', skel, error);
    });
  }
  draw(id, d, u, x, y, pxPerTile, flip, gameDelta, count, pose = u.pose, plot = false) {
    if (this.fog && u.maxHp && (u.task === 'return' ? !this.fog.canSee(u) : !this.fog.units.has(id))) return false;
    if (!this.ready || !d?.skel) return false;
    let instance = this.actors.get(id);
    const tick = u.tick ?? this.tick;
    // [ASSUMED] Bridge one blocked simulation step, even across multiple render
    // frames. Never delay a real attack, cast, control effect or change of rig.
    const lastMove = instance?.lastMove;
    const coast = u.blocked === 1 && tick === lastMove + 1 && !u.targetId && !u.rooted && !u.engineRoot &&
      !u.lift && !u.stun && !u.frozen && !u.engineStun && !u.engineFrozen && !normalMotion(u, tick, false);
    // Airborne operators glide on their battle rig. Enemy flight clips still use Move.
    const moving = (u.moving || coast) && !pose && !(d.charId && (u.air || d.charId === 'char_1052_kalts2'));
    const skel = (moving && d.move) || d.skel;
    this.requestModel(skel);
    if (skel !== d.skel) this.requestModel(d.skel);
    const data = this.data.get(skel);
    if (!data) return false;
    const frozenPose = pose && u.lift;
    const cast = !frozenPose && pose && u.charId && count > 200 && pxPerTile <= 48 && castKey(u, pose);
    const syncCast = !!cast && this.castCounts?.get(cast) >= 2;
    const shared = !frozenPose && (syncCast || sharedPose(count, d, u, pose));
    const mounted = u.mounted && !pose;
    const motion = pose ? null : normalMotion(u, tick, moving);
    // Release changes the idle form mid-animation. Finish only this shot with the loaded clip.
    const attackClip = u.spentShot != null && u.shot === u.spentShot ? d.attackClip :
      u.bombed && u.shot === u.bombShot ? 'Attack' :
      (u.shot && u.shot === u.nativeCast && u.nthClip) || u.attackClip || d.attackClip;
    // [ASSUMED] Shared crowd animation runs at 15 Hz in game time. Cache
    // ordinary attacks by their clip time, independent of absolute shot tick.
    // Keep the cheaper distant view when initial casualties take a full wave below 200.
    const dense = count > 200 || (count > 140 && pxPerTile <= 48);
    const crowd = shared && dense;
    const density = crowd && !syncCast && pxPerTile <= 48 ? 64 : 96;
    const sample = crowd && motion ? Math.floor((motion.elapsed + (this.alpha || 0) / 10) * 15) : -1;
    const phase = sample < 0 ? u.shot : ':' + sample + ':' + motion.seconds + ':' + u.interval;
    const key = syncCast ? 'cast:' + cast :
      skel + ':' + density + ':' + (mounted && !moving && !motion ? 'rest:' : '') +
      (moving ? (u.moveClip || d.moveClip || 'move') :
        motion ? (attackClip || 'attack') + phase : u.idleClip || d.idleClip || 'idle');
    if (instance && (instance.skel !== skel || instance.shared !== shared)) {
      instance.label?.destroy();
      instance.skill?.hud.destroy({ children: true });
      instance.sprite.destroy({ children: true });
      instance = null;
    }
    let a = shared ? this.poses.get(key) : instance;
    if (!a) {
      // Attack samples keep only their baked texture. Reuse a scratch rig
      // per skeleton, isolated from every live actor and advancing loop.
      const bakers = sample >= 0 && (this.bakers ??= new Map());
      const cached = bakers && bakers.get(skel);
      const sprite = cached ? cached.sprite : new this.P.spine.Spine(data);
      if (cached) {
        sprite.state.clearTracks();
        sprite.skeleton.setToSetupPose();
        sprite.position.set(0, 0);
        sprite.scale.set(1, 1);
        cached.last = this.frame;
      } else {
        sprite.autoUpdate = false;
        ensureSkin(sprite.skeleton);
        if (bakers) bakers.set(skel, { sprite, last: this.frame });
      }
      const clips = data.animations.map((v) => v.name);
      const idle = idleName(clips);
      const move =
        clips.find((n) => /^(move|walk|run)(_loop)?$/i.test(n)) ||
        clips.find((n) => /^move/i.test(n)) ||
        idle;
      const attack =
        clips.find((n) => /^attack$|^attack_loop$/i.test(n)) || clips.find((n) => /^attack/i.test(n)) || idle;
      a = { sprite, skel, idle, move, attack, dt: 0, shared, syncCast };
      if (shared) {
        this.poses.set(key, a);
      } else {
        this.root.addChild(sprite);
        this.actors.set(id, a);
      }
    }
    const { sprite } = a;
    const clip =
      pose?.clip ||
      (moving
        ? u.moveClip || d.moveClip || a.move
        : motion
          ? attackClip || a.attack
          : u.idleClip || d.idleClip || a.idle);
    // Keep separate cache entries and rates even though all three states
    // use the same mounted base. A pause in collision steering is still mounted.
    const start = (frozenPose ? u.lift : pose?.start) ?? (motion ? phase : mounted && !moving ? 'rest' : null);
    const changed = a.clip !== clip || a.start !== start;
    if (changed) {
      if (a.rider) sprite.state.clearTrack(1);
      a.rider = !!(mounted && motion);
      const base = sprite.state.setAnimation(0, clip, pose?.loop ?? (mounted || !motion));
      if (mounted && !moving) base.timeScale = 0.2;
      const track = a.rider ? sprite.state.setAnimationWith(1, riderAttack(data), false) : base;
      if (motion && (attackClip || a.attack !== a.idle)) {
        track.timeScale = Math.max(
          1,
          track.animation.duration / Math.min(motion.seconds || track.animation.duration, u.interval / 10),
        );
        track.trackTime = (sample < 0 ? motion.elapsed : sample / 15) * track.timeScale;
      }
      a.start = start;
      if (pose) {
        track.timeScale = pose.rate || 1;
        track.trackTime = Math.max(0, (tick - pose.start) / 10) * track.timeScale;
      }
      if (!shared || sample >= 0 || syncCast) sprite.update(0);
      a.clip = clip;
    }
    if (a.last !== this.frame) {
      // Private rigs, both raster densities and re-entering actors share a
      // game-time origin. A cached rig may have missed hundreds of frames.
      const resume = sample < 0 && !frozenPose && this.loopTime != null && (changed || a.last !== this.frame - 1);
      if (resume) {
        const track = sprite.state.tracks[a.rider ? 1 : 0];
        // A shot or cast has its own origin. Include the current sub-tick
        // exactly once when switching between cached and live tracks.
        const seconds = pose || motion
          ? Math.max(0, (tick - (pose?.start ?? u.shot) + (this.alpha || 0)) / 10)
          : this.loopTime;
        track.trackTime = seconds * track.timeScale;
        a.dt = 0;
      }
      // Sample the closing shot by presentation time even on slow frames.
      if (pose?.seconds != null) sprite.state.tracks[0].trackTime = pose.seconds;
      a.dt += frozenPose || resume ? 0 : gameDelta;
      if (!shared || syncCast || resume || !a.last || (sample < 0 && a.dt >= 1 / (crowd ? 15 : 30))) {
        if (sample < 0) sprite.update(a.dt);
        a.dt = 0;
        captureMuzzle(a, data, d, this.fx?.official?.wiring?.idx);
        if (shared) {
          const r = poseRaster(d, sprite.getLocalBounds(), density);
          a.raster = r;
          if (!a.texture) {
            a.texture = this.P.RenderTexture.create({ width: r.width, height: r.height });
          } else if (r.width > a.texture.width || r.height > a.texture.height) {
            a.texture.resize(Math.max(r.width, a.texture.width), Math.max(r.height, a.texture.height));
          }
          sprite.scale.set(r.sx, r.sy);
          sprite.position.set(r.x, r.y);
          this.renderer.render(sprite, { renderTexture: a.texture, clear: true });
          // A sampled frame never advances. Keep only its baked texture.
          if (sample >= 0) a.sprite = null;
        }
      }
      a.last = this.frame;
    }
    if (shared) {
      if (!instance) {
        const proxy = new this.P.Sprite(a.texture);
        this.root.addChild(proxy);
        instance = { sprite: proxy, skel, shared };
        this.actors.set(id, instance);
      }
      if (instance.sprite.texture !== a.texture) instance.sprite.texture = a.texture;
      instance.sprite.pivot.set(a.raster.x, a.raster.y);
      instance.last = this.frame;
    }
    instance ??= a;
    instance.lastMove = moving ? (u.moving ? tick : lastMove) : undefined;
    if (u.maxHp) {
      instance.unit = u;
      instance.skin = d;
      instance.flip = flip;
      instance.world = this.fog?.world;
    }
    const display = shared ? instance.sprite : sprite;
    const k = modelScale(d, pxPerTile, flip);
    const m = a.muzzle;
    if (m) {
      const offset = instance.launchOffset ??= {};
      offset.name = m.name;
      offset.flip = Math.sign(k.x);
      offset.angle = m.angle;
      offset.x = m.x * k.x / pxPerTile;
      offset.up = (d.visualBase ?? 0) - m.y * k.y / pxPerTile;
    } else instance.launchOffset = null;
    display.scale.set(shared ? k.x / a.raster.sx : k.x, shared ? k.y / a.raster.sy : k.y);
    const base = plot ? d.plotBase ?? d.visualBase : d.visualBase;
    display.position.set(x, y - (base ?? 0) * pxPerTile);
    display.zIndex = y;
    const appeared = this.appeared?.get(skel);
    const fade = appeared == null ? 1 : Math.min(1, (performance.now() - appeared) / 120);
    if (appeared != null && fade === 1) this.appeared.delete(skel);
    display.alpha = (u.ghost ? 0.48 : u.visible === false ? 0.54 : 1) * fade;
    const gauge = u.maxHp && skillGauge(u, tick);
    if (instance.skill) instance.skill.hud.visible = !!gauge;
    if (u.task !== 'return' && u.maxHp && u.hp > 0 && (u.elem || gauge || u.hp < u.maxHp || u.kind || u.guard || pose || u.preview || u.stun || u.frozen || u.engineFrozen || u.cold || u.hitShield)) {
      const size = headTiles(d) * pxPerTile;
      const boss = u.kind === 'boss';
      const width = barWidth(pxPerTile, boss),
        bh = barHeight(pxPerTile, boss),
        left = x - width / 2,
        cy = y - size - 4,
        top = cy - bh / 2;
      if (u.guard || u.kind === 'outpost' || u.preview) {
        if (!instance.label) {
          const label = new this.P.Text(u.preview ? recruitName(u) : guardName(u), {
            fontFamily: 'Microsoft YaHei UI',
            fontSize: 13,
            fontWeight: 'bold',
            fill: u.side === this.side ? '#bff0ff' : '#ffbbb4',
            stroke: '#101a20',
            strokeThickness: 3,
          });
          label.anchor.set(0.5, 1);
          label.zIndex = 100002;
          this.root.addChild(label);
          instance.label = label;
        }
        if (u.guard || u.kind === 'outpost') instance.label.text = guardName(u);
        instance.label.position.set(x, top - 3);
      }
      // [ASSUMED] RB has a timed lock instead of a negative HP pool. Cover
      // the drained HP with the original 我执 red. The skill bar tracks time.
      const locked = u.lockUntil > tick;
      const hp = locked ? 1 : Math.min(1, Math.max(0, u.hp / u.maxHp));
      const color = locked ? COLORS.hpNeg :
        u.side === 'NEUTRAL' ? 0xffce57 : u.side !== this.side
          ? boss
            ? COLORS.hpBoss
            : COLORS.hpEnemy
          : hp < 0.3
            ? COLORS.hpAllyLow
            : COLORS.hpAlly;
      instance.hpGhost = Math.max(hp, (instance.hpGhost ?? 1) - gameDelta * 0.9);
      this.healthRect(dense, COLORS.hpBack, 0.85, left - 1, top - 1, width + 2, bh + 2);
      if (!dense || instance.hpGhost > hp)
        this.healthRect(dense, COLORS.hpGhost, 0.9, left, top, width * instance.hpGhost, bh);
      this.healthRect(dense, color, 1, left, top, width * hp, bh);
      if (u.stun || u.frozen || u.engineFrozen || u.cold || u.hitShield || u.defDown) {
        const tint = u.frozen || u.engineFrozen
          ? 0x86f1ff
          : u.stun
            ? 0xffd555
            : u.cold
              ? 0x6bafff
              : u.hitShield
                ? 0xf5fcff
                : 0xff725c;
        this.bars
          .beginFill(tint)
          .drawRect(left, top - 4, width, 2)
          .endFill();
      }
      let offset = 0;
      if (u.elem) {
        const { type, value, until, duration } = u.elem;
        const remain = duration ? 1 - (until - tick) / duration : Math.max(0.01, 1 - value / this.elementGaugeMax);
        const h = Math.max(2, bh * 0.55), y0 = top + bh + 2, tint = elementColor[type];
        this.bars.beginFill(COLORS.hpBack, 0.95).drawRect(left - 1, y0 - 1, width + 2, h + 2).endFill();
        this.bars.beginFill(tint).drawRect(left, y0, h, h).endFill();
        this.bars.beginFill(duration ? tint : 0xffffff)
          .drawRect(left + h + 1, y0, (width - h - 1) * Math.min(1, Math.max(0, remain)), h).endFill();
        offset = h + 2;
      }
      if (gauge) {
        if (!instance.skill) {
          const hud = new this.P.Container();
          hud.zIndex = 100001;
          this.root.addChild(hud);
          instance.skill = { P: this.P, hud, ammoCuts: [] };
          initSkillBar(instance.skill, this.glow);
        }
        const view = Object.assign(instance.skill, gauge);
        const spH = updateSkillBar(view, true, view.ammo, view.active, left, cy + offset, width, bh, tick / 10);
        updateAmmoCount(view, !!view.ammo && settingsStore.get().ammoEnergyCount === true, x, top + bh + offset + spH + 1.5, pxPerTile);
      }
    }
    return true;
  }
  // Detach the final pose from the live ID. No corpse participates in picking, fog
  // generation, shared pose caching, simulation or combat stats.
  drawDeaths(screen, tilePixels, shadow, now = performance.now(), ending = false) {
    if (!this.ready) return;
    const list = this.corpses ??= [];
    const visible = (u) => !this.fog || u.side === this.fog.side || this.fog.point(u.x, u.y);
    const fresh = this.fallen ??= [];
    fresh.length = 0;
    for (const [id, a] of this.actors) {
      if (a.last === this.frame) continue;
      // Keep the last visible pose during the short prediction/confirmation gap.
      const subject = a.unit?.kind === 'boss' || this.fog?.world?.lastFallen?.id === id;
      if (subject && !ending && a.unit?.dead && a.world === this.fog?.world && visible(a.unit)) {
        const { x, y, air } = a.unit;
        const altitude = air ? this.flight : 0;
        const [sx, sy] = screen(x, y, altitude);
        const px = tilePixels(y, altitude);
        const scale = modelScale(a.skin, px, a.flip);
        a.sprite.scale.set(scale.x, scale.y);
        a.sprite.position.set(sx, sy - (a.skin.visualBase || 0) * px);
        continue;
      }
      this.actors.delete(id);
      a.label?.destroy();
      a.skill?.hud.destroy({ children: true });
      const u = a.unit;
      // The confirmed result owns the base exit, even if prediction saw the kill earlier.
      if (!u?.dead || subject || a.world !== this.fog?.world || !visible(u)) {
        a.sprite.destroy({ children: true });
        continue;
      }
      fresh.push(a);
    }
    // A mass wipe must not allocate dozens of Spine rigs only to discard
    // them before their first rendered frame.
    const skip = fresh.length - DEATH_CAP - 6;
    for (let i = 0; i < fresh.length; i++) {
      const a = fresh[i], d = a.skin, u = a.unit;
      if (i < skip) {
        a.sprite.destroy({ children: true });
        continue;
      }
      const data = this.data.get(d.skel);
      let sprite = a.sprite;
      if (data && (a.shared || a.skel !== d.skel)) {
        sprite.destroy({ children: true });
        sprite = new this.P.spine.Spine(data);
        sprite.autoUpdate = false;
        ensureSkin(sprite.skeleton);
        this.root.addChild(sprite);
      }
      let duration = 0;
      if (sprite.state) {
        sprite.state.clearTracks();
        sprite.skeleton.setToSetupPose();
        sprite.state.timeScale = 1;
        const clips = deathClips(sprite.skeleton.data.animations, d.dieClip, u.idleClip ?? a.clip);
        for (const [i, name] of clips.entries()) {
          const track = i ? sprite.state.addAnimation(0, name, false, 0) : sprite.state.setAnimation(0, name, false);
          duration += track.animation.duration;
        }
        sprite.update(0);
      }
      const width = u.kind === 'boss' ? d.visualWidth : Math.min(3, Math.max(0.72, u.radius * 2.7));
      list.push({ sprite, x: u.x, y: u.y, side: u.side, world: a.world, flip: a.flip,
        altitude: u.air ? this.flight ?? 0 : 0,
        modelScale: d.modelScale, modelScaleY: d.modelScaleY, mirrorX: d.mirrorX, base: d.visualBase ?? 0,
        width, depth: width * (u.kind === 'boss' ? 0.45 : 0.53), last: now,
        fade: now + 1000 * Math.min(8, duration || 0.15), tail: TAIL * 1000 });
      const oldest = list.at(-DEATH_CAP - 1);
      if (oldest && oldest.fade + oldest.tail > now + 120) {
        oldest.fade = now;
        oldest.tail = 120;
        oldest.opacity = oldest.sprite.alpha;
      }
      if (list.length > DEATH_CAP + 6) list.shift().sprite.destroy({ children: true });
    }
    fresh.length = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const a = list[i], s = a.sprite;
      const t = Math.max(0, (now - a.fade) / a.tail);
      if (t >= 1 || a.world !== this.fog?.world || !visible(a)) {
        s.destroy({ children: true });
        list.splice(i, 1);
        continue;
      }
      const altitude = a.altitude * (1 - t);
      const [x, y] = screen(a.x, a.y, altitude);
      const px = tilePixels(a.y, altitude), k = modelScale(a, px, a.flip);
      s.scale.set(k.x, k.y);
      s.position.set(x, y - a.base * px);
      s.zIndex = y;
      if (a.opacity == null) s.update?.((now - a.last) / 1000);
      a.last = now;
      s.alpha = (a.opacity ?? 1) * (1 - t * t * (3 - 2 * t));
      shadow?.(a, s.alpha);
    }
  }
  focusEnding(sprite, pan) {
    // Blur the rest of the field in one bounded pass. The closing actor is
    // composed on top at native resolution and never inherits this filter.
    const { P, renderer, root } = this;
    if (!this.endStage) {
      this.endStage = new P.Container();
      this.backdrop = new P.Sprite(P.Texture.WHITE);
      this.backdrop.tint = 0x050e19;
      this.endStage.addChild(root, this.backdrop, sprite);
      this.depthBlur = new P.BlurFilter(1, 2, 0.5, 7);
      root.filterArea = renderer.screen;
      root.filters = [this.depthBlur];
    }
    this.depthBlur.blur = Math.max(0.1, pan * renderer.height / 200);
    this.backdrop.width = renderer.width;
    this.backdrop.height = renderer.height;
    this.backdrop.alpha = pan * 0.5;
  }
  end() {
    if (!this.ready) return;
    if (this.bakers) for (const [key, rig] of this.bakers) {
      if (this.frame - rig.last <= 90) continue;
      rig.sprite.destroy({ children: true });
      this.bakers.delete(key);
    }
    for (const [key, a] of this.poses)
      if (this.frame - a.last > (a.syncCast ? 0 : a.sprite ? 180 : 90)) {
        a.texture.destroy(true);
        a.sprite?.destroy({ children: true });
        this.poses.delete(key);
      }
    if (this.barLayer) {
      const bars = this.barLayer.children;
      for (let i = this.barCount; i < bars.length && bars[i].visible; i++) bars[i].visible = false;
    }
    this.renderer.render(this.endStage || this.root);
    const models = String(this.actors.size);
    if (this.renderer.view.dataset.models !== models) this.renderer.view.dataset.models = models;
  }
}
