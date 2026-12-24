// Run the existing enemy kits in two perspectives. Stronghold calls the acting
// army "enemy". Neither side gets a second HP pool, grid or movement controller.
import { BOMB_RELOAD_TICKS, aimBonus, cappedRange, LOCAL_SKILL_RADIUS, MAX_UNIT_RANGE } from '../../shared/rb_rules.js';
import { damageSource, inheritCredit } from './combatStats.js';
import { threat } from '../../shared/rb_branches.js';
import { BattleHooks } from '../sim/battle/hooks.js';
import { BattleStatus } from '../sim/battle/status.js';
import { aggregateMods } from '../sim/buffs.js';
import { dealDamage } from '../sim/attack.js';
import { ensureInstalled } from '../sim/content/enemies.js';
import { REGULATION_BOSS_KITS } from '../sim/content/regulation-bosses.js';
import { BOSS_KITS } from '../sim/content/bosses.js';
import { moveFeared } from '../sim/fear.js';
import { abOf, allTargets, attach, canCast, castSlot, dispatch, fieldAllies, hurt } from '../sim/content/enemies/helpers.js';
import { BOMBD_RELEASE } from '../sim/content/enemies/fly.js';
import { ProjectileSystem } from '../sim/projectiles.js';
import { createRng } from '../sim/rng.js';
import { oniRescue } from './operatorSkills.js';
import { surface } from '../../shared/rb_threeLane.js';
import { damage, restore, dist2, groundContact, local, untargetable, updateVisibility } from './traits.js';
import { applyElement, actionInterval } from './nativeEnemy.js';
import { chill } from './expansionEffects.js';
import { effectiveAtk } from './element.js';

const battles = new WeakMap(),
  actors = new WeakMap(),
  shots = new WeakMap();
const step = 0.1;
const ticks = (t) => Math.max(1, Math.round(10 * t));
const kind = (t) => (t === 'ELEMENT' ? 'elemental' : t === 'ARTS' ? 'arts' : t === 'TRUE' ? 'true' : 'phys');
const type = (t) => (t === 'elemental' ? 'ELEMENT' : t === 'arts' ? 'ARTS' : t === 'true' ? 'TRUE' : 'PHYSICAL');
const live = (u) => u && !u.kind && !u.dead && !u.waiting && u.hp > 0 && !u.hidden;
const names = {
  stone: '石像',
  fly: '飞行',
  husk: '余烬',
  revived: '复归',
  warning: '解放预警',
  liberty: '解放',
  crawl: '爬行',
  reborn: '重生中',
  form2: '第二形态',
};
function pose(u, clip, loop = false) {
  const duration = u.engine?.clips[clip];
  if (!duration) return;
  const t = actors.get(u).battle.world.tick;
  u.enginePose = { clip, start: t, until: t + duration, loop };
}
function form(e, f) {
  const u = e.unit,
    d = u.engine;
  if (!d?.forms) return;
  const old = u.form;
  if (f === 'form2' && u.family === '1512') u.runner = true;
  u.form = f;
  u.phaseName = names[f] || f;
  const p = d.forms[f] || d.forms.base;
  u.idleClip = p.idle;
  u.attackClip = p.attack;
  u.moveClip = p.move;
  u.attackSeconds = p.seconds;
  u.windupTicks = p.windup;
  u.enginePose = null;
  if (f === 'bombed') {
    u.bombReadyAt = e.battle.world.tick + BOMB_RELOAD_TICKS;
    u.attackClip = p.idle;
  }
  if (p.change) pose(u, p.change);
  if (old === 'husk' && f === 'revived') pose(u, 'Revive');
  if (f === 'form2' && u.family === '1535') {
    u.range = cappedRange(e.base.rangeRadius) + aimBonus(u);
    u.targetMask = 'ALL';
  }
  if (f === 'fly') {
    u.range = cappedRange(d.reach) + aimBonus(u);
    u.damageType = 'ARTS';
    u.targetMask = 'GROUND';
  }
  if (f === 'crawl' || (f === 'form2' && u.family === '1516')) {
    u.range = 0.9 + aimBonus(u);
    u.targetMask = 'GROUND';
    u.damageType = 'PHYSICAL';
  }
  if (f === 'stone' || f === 'husk' || f === 'reborn') {
    u.epoch = (u.epoch || 0) + 1;
    u.slow = u.cold = u.frozen = u.stun = u.defDown = u.bound = u.palsy = u.cd = 0;
    u.bleed = u.tow = u.warp = null;
    u.moving = false;
    u.shot = null;
  }
}
function refresh(e) {
  const u = e.unit;
  e.mods = aggregateMods(e.buffs);
  const { add, mul, flags } = e.mods;
  if (u.engine) {
    const b = e.base,
      hp = Math.max(1, Math.round(b.maxHp * (1 + (add.hpPct || 0))) + (u.ashBonus || 0));
    if (u.maxHp !== hp) {
      if (u.hp > 0) u.hp = Math.max(1, Math.round((hp * u.hp) / u.maxHp));
      u.maxHp = hp;
    }
    u.atk = Math.round((b.atk + (add.atkFlat || 0)) * (1 + (add.atkPct || 0)));
    u.def = Math.max(0, Math.round(b.def + (add.defFlat || 0)));
    u.res = Math.max(0, Math.round(b.res + (add.resFlat || 0)));
    u.speed = Math.max(0, (b.speed + (add.moveFlat || 0)) * (mul.moveMul ?? 1));
    u.ignoreDefPct = add.defIgnorePct || 0;
    u.air = !!u.lift || (!u.groundedUntil && (e.motion === 'FLY' || !!flags.float));
    u.engineHaste = add.aspd || 0;
    u.engineBat = add.batPct || 0;
    u.engineFixed = !!(flags.noDisplace || flags.noMove);
    u.engineSilent = !!(flags.disarm || flags.stun || e.profile.noAttack);
    u.engineRoot = !!(
      flags.noMove ||
      flags.stun ||
      e.findBuff('ab:channel') ||
      e.findBuff('ab:charging') ||
      e.findBuff('ab:cannon')
    );
    u.engineHits = !!flags.hitCount;
    u.engineImmune = !!flags.invulnerable;
    u.engineHidden = !!flags.untargetable;
    u.maxTargets = e.profile.maxTargets || 1;
    if (e.profile.canTarget && !e.profile.canTarget({ isFlying: true })) u.targetMask = 'GROUND';
    if (e.mem.ab?.atkType) u.damageType = type(e.mem.ab.atkType);
  }
  u.engineOut = (mul.dmgDealtMul ?? 1) * (u.engine ? 1 : Math.max(0, 1 + (add.atkPct || 0)));
  u.engineStun = !!flags.stun;
  u.engineDisarmed = !!flags.disarm;
  u.engineFear = !!flags.fear;
  u.engineHaste = add.aspd || 0;
  u.engineSpeed = u.engine ? 1 : (mul.moveMul ?? 1);
  u.engineShield = e.mods.shield;
  u.engineRegen = mul.spRecoveryMul ?? 1;
  u.engineFrozen = !!flags.freeze;
  const stealth = !!flags.stealth;
  const delay = stealth ? e.buffs.find((x) => x.flags?.stealth)?.data?.stealthRestore : undefined;
  if (stealth !== !!u.engineStealth || delay !== u.engineRestore) {
    u.engineStealth = stealth;
    u.engineRestore = delay;
    // A spawn, phase change or veil can occur after the frame's visibility pass.
    const w = e.battle.world;
    updateVisibility(u, w.all, w.c, w.tick);
  }
  u.sand = e.findBuff('ab:sandStorm')?.timeLeft || 0;
}
class View {
  constructor(b, u) {
    this.battle = b;
    this.unit = u;
    this.side = u.side === b.side ? 'enemy' : 'ally';
    this.pauseUntil = 0;
    this.ownerId = u.id;
    this.id = u.id;
    this.defId = u.modelId;
    this.kind = u.kind ? 'device' : 'op';
    this.def = u.engine || {};
    this.mem = {};
    this.profile = {};
    this.buffs = [];
    this.unbalanceUntil = -1;
    this.base = {
      maxHp: u.maxHp - (u.ashBonus || 0),
      atk: u.atk,
      bat: u.bat,
      def: u.def,
      res: u.res,
      speed: u.speed,
      moveSpeed: u.speed,
      rangeRadius: u.engine?.reach || u.range,
    };
    // Hover comes from a removable status, unlike permanent flight.
    this.motion = (u.air && !u.lift || u.groundedUntil) && !['2025', '10045'].includes(u.family) ? 'FLY' : 'WALK';
    this.deploySeq = this.spawnSeq = u.id;
    this.profile.blockFree = true;
    this.mods = aggregateMods([]);
  }
  get x() {
    return this.blinkX ?? this.unit.x;
  }
  set x(n) {
    this.blinkX = n;
  }
  get y() {
    return this.blinkY ?? this.unit.y;
  }
  set y(n) {
    this.blinkY = n;
  }
  // Native ammo theft reads trait.ammo for a non-skill magazine.
  get trait() {
    const u = this.unit;
    if (!u.nativeAmmo) return null;
    return {
      get ammo() { return u.rounds; },
      set ammo(n) { u.rounds = n; },
    };
  }
  get skill() {
    const u = this.unit,
      t = this.battle.world.tick;
    if (!u.casting || u.casting.permanent) return null;
    return {
      active: u.castUntil > t,
      kind: u.casting.ammo ? 'ammo' : 'active',
      get ammoLeft() {
        return u.rounds || 0;
      },
      set ammoLeft(n) {
        u.rounds = n;
      },
      end() {
        if (u.lockUntil > t) return;
        u.castUntil = t;
        u.poseUntil = t + (u.casting.tail || 0);
        u.castReady = u.casting.ammo && u.casting.type !== 'dawn'
          ? u.poseUntil + u.casting.cooldown - u.casting.active
          : t + u.casting.cooldown;
      },
      spCost: u.casting.cooldown || 6,
      set sp(n) {
        if (n === 0) {
          u.castReady = t + (u.casting.cooldown || 0);
          u.shieldSp = 0;
        }
      },
      set charges(n) {
        if (u.casting.charges) {
          u.charges = n;
          u.nextCharge = u.castReady;
        }
      },
    };
  }
  get tileR() {
    return Math.round(this.y);
  }
  get tileC() {
    return Math.round(this.x);
  }
  get hp() {
    return this.unit.hp;
  }
  set hp(n) {
    this.unit.hp = n;
    if (n <= 0) oniRescue(this.unit, this.battle.world.tick);
  }
  get hpRatio() {
    return this.hp / this.unit.maxHp;
  }
  get alive() {
    return !this.unit.retired && !this.unit.dead && (this.hp > 0 || this.dying);
  }
  get deployed() {
    return !this.unit.waiting;
  }
  get hidden() {
    return this.unit.hidden || this.unit.waiting;
  }
  get ground() {
    return !this.unit.air;
  }
  get isFlying() {
    return !!this.unit.air;
  }
  get atkCd() {
    return this.unit.cd / 10;
  }
  set atkCd(t) {
    this.unit.cd = Math.max(0, Math.round(10 * t));
  }
  get canAct() {
    return this.alive && !this.s.flags.stun;
  }
  get s() {
    const u = this.unit,
      m = this.mods;
    return {
      atk: effectiveAtk(u),
      def: u.def,
      res: u.res,
      maxHp: u.maxHp,
      moveSpeed: u.speed,
      rangeRadius: u.range,
      hpRegen: m.add.hpRegen || 0,
      interval: actionInterval(u) / 10,
      taunt: threat(u),
      flags: {
        ...m.flags,
        stealth: u.visible === false,
        stun: !!(u.stun || u.engineStun),
        freeze: !!(u.frozen || u.engineFrozen),
        untargetable: !!untargetable(u),
        invulnerable: !!(u.invulnerable || u.engineImmune),
      },
    };
  }
  findBuff(key) {
    return this.buffs.find((x) => x.key === key);
  }
  markDirty() {
    refresh(actors.get(this.unit) || this);
  }
}

// [ASSUMED] Standard keeps the five calibrated shots but spaces them over
// Skill_1's eight OnPlayAudio cues, starting at its OnAttack event.
const armorCues = [10, 16, 21, 26, 32, 37, 42, 48];
function armorTargets(b, e) {
  return fieldAllies(b, e)
    .filter((t) => !t.unit.engineImmune && !t.unit.invulnerable && !t.unit.recover && !t.unit.lotus)
    .sort((p, q) => q.hp - p.hp || p.id - q.id);
}
function armorVolley(b, e, target) {
  const skill = e.mem.ab.sk.Appear;
  const count = Math.min(skill.bb.times, armorCues.length);
  const u = e.unit;
  castSlot(b, e, skill);
  let row, col;
  function aim(t) {
    row = t.tileR;
    col = t.tileC;
    b.fx('telegraph', { x: t.x, y: t.y, r: 1, kind: 'barrage', id: u.id });
  }
  aim(target);
  function schedule(i, prev) {
    const cue = armorCues[Math.round(i * (armorCues.length - 1) / Math.max(1, count - 1))];
    b.after((cue - prev) / 10, () => {
      if (!e.alive) return;
      const targets = armorTargets(b, e);
      // Preserve the native 3×3 lock. Only redirect if the box is empty.
      if (!targets.length) {
        u.barrageUntil = b.world.tick;
        u.enginePose = null;
        return;
      }
      const nearby = targets.find((t) => Math.abs(t.tileR - row) <= 1 && Math.abs(t.tileC - col) <= 1);
      if (!nearby) aim(targets[0]);
      hurt(b, e, nearby || targets[0], e.s.atk, 'phys', { tags: ['armorBarrage'] });
      if (i + 1 < count) schedule(i + 1, cue);
    }, { owner: e });
  }
  if (count > 0) schedule(0, 0);
}

class Side extends BattleHooks {
  constructor(w, side) {
    super();
    this.world = w;
    this.side = side;
    this._hooks = Object.create(null);
    this._sched = [];
    this._emitDepth = 0;
    this._frameCtx = [];
    this._frameName = [];
    this._frameOwner = [];
    this.rng = createRng(side === 'BLUE' ? 411 : 823);
    this.views = new WeakMap();
    this.units = [];
    this.enemies = [];
    this.projectiles = new ProjectileSystem(this);
    const inside = (r, c) =>
      (!w.lanes || surface(c, r)) && Math.abs(r) <= w.c.map.corridor.walkableYBounds[1] &&
      Math.abs(c) <= w.c.map.corridor.walkableXBounds[1];
    this.grid = {
      groundPassable: inside,
      isLow: inside,
      tile: (r, c) => ({
        terrain: w.pollution?.some((p) => (p.x - c) ** 2 + (p.y - r) ** 2 <= p.radius ** 2) ||
          w.kitFx?.some((p) => p.kind === 'pollution' && (p.x - c) ** 2 + (p.y - r) ** 2 <= p.r ** 2)
            ? 'infection'
            : 'plain',
      }),
    };
    ensureInstalled(this);
    // Attach boss abilities without the original map patrol or objective rules.
    this.on(
      'enemySpawn',
      ({ enemy: e }) => {
        const kit = BOSS_KITS[e.defId] || REGULATION_BOSS_KITS[e.defId];
        if (kit && !e.mem.ab) attach(this, e, kit(abOf(this, e), e, this));
      },
      { priority: 90 },
    );
  }
  get time() {
    return this.world.tick / 10;
  }
  view(u) {
    if (!u) return null;
    let e = this.views.get(u);
    if (!e) {
      e = new View(this, u);
      this.views.set(u, e);
      if (e.side === 'enemy') actors.set(u, e);
      else if (u.side !== 'NEUTRAL') {
        const own = this.other.view(u);
        e.buffs = own.buffs;
      }
    }
    return e;
  }
  // Original kits ask for allTargets()/aliveEnemies() without a source.
  // Keep the current caster across nested events and delayed callbacks.
  scoped(source, fn) {
    const previous = this.skillSource;
    this.skillSource = source;
    try {
      return fn();
    } finally {
      this.skillSource = previous;
    }
  }
  after(seconds, fn, opts) {
    const source = this.skillSource;
    // Appear schedules one volley during enemySpawn. In a long lane its
    // original deadline often passes before anyone enters the local area.
    const owner = opts?.owner;
    if (source?.engine?.holdBarrage && owner?.unit === source && !owner.barrageQueued) {
      owner.barrageQueued = true;
      const armor = this.world.c.lanes?.standard && source.family === '10027';
      const targets = () => armor ? armorTargets(this, owner) : allTargets(this, owner);
      if (source.engine.barrageTicks && targets().length)
        source.barrageUntil = this.world.tick + ticks(seconds);
      const fire = (...args) => this.scoped(source, () => {
        if (!owner.alive) return;
        const target = targets()[0];
        if (!target) return super.after(step, fire, opts);
        if (source.engine.barrageTicks)
          source.barrageUntil = this.world.tick + source.engine.barrageTicks;
        if (armor) armorVolley(this, owner, target);
        else fn(...args);
        // Start the next period at acquisition. Empty lanes never bank volleys.
        if (source.engine.barragePeriod) super.after(source.engine.barragePeriod, fire, opts);
      });
      return super.after(seconds, fire, opts);
    }
    const timer = super.after(seconds, (...args) => this.scoped(source, () => fn(...args)), opts);
    if (opts?.owner?.findBuff?.('ab:charging')) opts.owner.chargeTimer = timer;
    return timer;
  }
  every(seconds, fn, opts) {
    const source = this.skillSource;
    const timer = super.every(seconds, (...args) => this.scoped(source, () => fn(...args)), opts);
    if (opts?.owner?.findBuff?.('ab:channel')) opts.owner.channelTimer = timer;
    return timer;
  }
  get enemies() {
    const src = this.skillSource;
    if (!src && this.ticking) return this.ticking;
    return src ? this.army.filter((e) => local(src, e.unit)) : this.army;
  }
  set enemies(list) {
    this.army = list;
  }
  allies(origin = this.dyingBeast || this.skillSource, radius = LOCAL_SKILL_RADIUS) {
    if (!origin) return [];
    return this.alliesInRadius(origin.x, origin.y, this.dyingBeast?.deathRadius ?? radius);
  }
  aliveEnemies() {
    // Matrix Beast's death script requests the entire escort list to retire.
    // Expose no escorts during that callback so it cannot even mark them uncounted.
    const origin = this.auraSource || this.skillSource;
    if (this.dyingBeast || !origin) return [];
    const r = this.auraSource ? this.world.c.sim.auraRadius : LOCAL_SKILL_RADIUS;
    return this.world.all
      .filter(
        (u) =>
          live(u) &&
          u.side === this.side &&
          dist2(origin, u) <= r * r,
      )
      .map((u) => this.view(u));
  }
  alliesInRadius(x, y, r) {
    const radius = cappedRange(r);
    return this.world.all.filter((u) => live(u) && u.side !== this.side && !untargetable(u) &&
      dist2(u, { x, y }) <= radius ** 2).map((u) => this.view(u));
  }
  enemiesInRadius(x, y, r) {
    return this.aliveEnemies().filter(
      (e) => (x - e.x) ** 2 + (y - e.y) ** 2 <= Math.min(r, this.world.c.sim.auraRadius) ** 2,
    );
  }
  _unblock(e) {
    e.blockedBy = null;
  }
  _internalError(label, error) {
    throw error;
  }
  _handlerError(label, owner, error) {
    throw error;
  }
  _ev([event, id, slot]) {
    if (event !== 'cast') return;
    const u = this.world.all.find((v) => v.id === id);
    if (!u?.engine) return;
    const key = u.engine.skills[slot]?.prefabKey;
    const clip = u.engine.cast[key] || 'Skill';
    u.engineCast = key;
    this.world.onNativeFx?.('cast', { id, slot });
    pose(u, clip);
    if (u.family === '10027' && this.world.c.lanes?.standard && key === 'MultiCombat' && u.enginePose) {
      // Skill_2's OnAttack is 3.03s in. Match the basic attack's windup and short flight.
      u.enginePose.rate = 6;
      u.enginePose.until = this.world.tick + Math.ceil(u.engine.clips[clip] / u.enginePose.rate);
    }
  }
  fx(name, p) {
    const w = this.world;
    const u = p.id != null ? w.all.find((v) => v.id === p.id) : null;
    if (u && p.form) form(this.view(u), p.form);
    if (name === 'blink' && u) u.warp = { x: p.x, y: p.y };
    if (u && p.kind === 'chimera') form(this.view(u), 'infection');
    if (u && p.kind === 'songOfWar') p = { ...p, r: w.c.sim.auraRadius };
    if (u && p.kind === 'artsBarrier') u.artsBarrier = p.value;
    if (u && name === 'shieldBreak') u.artsBarrier = 0;
    if (name === 'telegraph' || name === 'zone' || name === 'beam') {
      if (p.kind === 'deathEyeEnd') w.kitFx = w.kitFx.filter((f) => f.from !== p.from);
      else w.kitFx.push({ ...p, side: this.side, end: w.tick + ticks(p.dur || 0.45) });
    }
    w.onNativeFx?.(name, p);
  }
  spawnEnemy(key, opts) {
    const w = this.world,
      parent = w.all.find((u) => u.id === opts.ownerPlayerId);
    const child = parent?.engine?.child;
    if (!child || child.modelId !== key ||
        dist2(parent, { x: opts.pos[1], y: opts.pos[0] }) > MAX_UNIT_RANGE ** 2) return null;
    const hp = child.countHp || Math.round(parent.maxHp * (child.family === '2017' ? 0.125 : 0.32));
    const u = {
      ...child,
      id: ++w.serial,
      side: this.side,
      ownerId: parent.ownerId,
      hp,
      maxHp: hp,
      // Native split children fan out in world X. Reflect the offsets
      // around the red parent so the first child also faces its counterpart.
      x: w.c.lanes?.standard && this.side === 'RED' && opts.pos[0] === parent.y
        ? parent.x - (opts.pos[1] - parent.x) : opts.pos[1],
      y: opts.pos[0],
      fresh: true,
      atk: child.supportOnly ? 0 : Math.round(parent.atk * 0.55),
    };
    (w.pendingChildren ??= []).push(inheritCredit(u, parent));
    return this.view(u);
  }
  addProjectile(p) {
    // Native salvos can aim at a fixed point after their original target dies.
    this.world.onLaunch?.(p.from?.unit ?? p.source?.unit, p.target?.unit ?? p.to, p.visual, p);
    if (!p.onHit) return this.projectiles.add(p);
    return this.projectiles.add({ ...p, onHit: (hit) => this.scoped(hit, () => p.onHit(hit)) });
  }
  dealElementDamage({ source, target, element, amount, credit }) {
    return applyElement(this.world, target.unit, element, amount, damageSource(credit, source, this.skillSource));
  }
  dealDamage(src, t, d) {
    if (!d && src?.target) {
      d = src;
      t = d.target;
      src = d.source;
    }
    if (!t?.alive || t.unit.engineImmune) return 0;
    if (d.type === 'element') return applyElement(this.world, t.unit, d.element, d.amount, damageSource(d.credit, src, this.skillSource));
    const source = src?.unit;
    if (source && this.world.onLaunch) {
      if (source.family === '2050' && this.chainFrom) {
        this.world.onLaunch(source, t.unit, 'chain', { from: this.chainFrom.id });
        this.chainFrom = t.unit;
      } else if ((source.family === '10027' && (!this.world.c.lanes?.standard || d.tags?.includes('armorBarrage'))) ||
          source.family === '1273' || source.family === '10144') {
        this.world.onLaunch(source, t.unit, 'barrage', { type: type(d.type) });
      } else if (source.pulseOnly && !source.brood && source.family !== '1040') {
        this.world.onLaunch(source, t.unit, 'pulse');
      }
    }
    const before = t.hp;
    damage(
      {
        atk: d.amount,
        traits: [],
        range: source?.range || 0,
        engineOut: source?.engineOut,
        ignoreDefPct: d.defIgnorePct ?? source?.ignoreDefPct ?? 0,
        x: src?.x,
        y: src?.y,
      },
      t.unit,
      this.world.c,
      1,
      type(d.type),
      false,
      source,
      d.type === 'elemental' ? damageSource(d.credit, src, this.skillSource) : source,
    );
    const amount = before - t.hp;
    if (amount > 0 && d.tags?.includes('nestPulse'))
      this.emit('damaged', { source: src, target: t, dmg: { ...d, isAttack: false }, amount });
    return amount;
  }
  // 矩兽的原关卡退场会清除友军。2v2 只保留对敌结算。
  kill(target) {
    if (this.dyingBeast && target.side === 'enemy') return;
    if (target?.alive) target.hp = 0;
  }
  loseHp(t, n) {
    if (t.alive && !t.unit.engineImmune) t.hp -= t.unit.engineHits ? 1 : Math.round(n);
  }
  heal(s, t, n, opts) {
    if (!opts?.regen && s?.unit) this.world.onLaunch?.(s.unit, t.unit, 'heal');
    restore(t.unit, Math.round(n), this.world.tick, !opts?.regen, s?.unit ?? null);
  }
  addBuff(target, buff) {
    if (target.unit?.immuneDebuffs) return;
    return BattleStatus.prototype.addBuff.call(this, target, buff);
  }
  applyStatus(target, key, opts = {}) {
    if (target.unit.immuneDebuffs) return false;
    if (target.unit.immunities?.[key]) return false;
    // Native kits and RB attackers must see the same pending cold stack.
    if (key === 'cold') return chill(target.unit, opts.duration);
    const own = actors.get(target.unit) || target;
    const b = own.battle;
    return BattleStatus.prototype.applyStatus.call(b, own, key, {
      ...opts,
      source: b.view(opts.source?.unit),
    });
  }
}
for (const key of Object.getOwnPropertyNames(BattleStatus.prototype)) {
  if (key !== 'constructor' && !(key in Side.prototype)) Side.prototype[key] = BattleStatus.prototype[key];
}

function install(w) {
  const blue = new Side(w, 'BLUE'),
    red = new Side(w, 'RED');
  blue.other = red;
  red.other = blue;
  const teams = [blue, red];
  battles.set(w, teams);
  w.kitFx = [];
  return teams;
}
function contact(e) {
  const u = e.unit;
  if (u.air) return null;
  const meleeOnly = u.family === '2016' || u.family === '2017' || u.family === '1409';
  let best = null,
    min = Infinity;
  for (const v of e.battle.world.all) {
    if (v.side === u.side || Math.abs(u.x - v.x) > u.radius + v.radius + 0.32 ||
        untargetable(v) || !groundContact(u, v, meleeOnly)) continue;
    const d = dist2(u, v);
    if (d < min) {
      best = v;
      min = d;
    }
  }
  return e.battle.view(best);
}
// [ASSUMED] RB melee stops at the edge of a collider. Scope that same query to the
// whirlpool, keeping the native clock, target filters, damage and interruptions.
function bindWhirlpool(b, e) {
  const [spin] = e.mem.ab.list;
  const pulse = spin.tick;
  const area = Object.create(b);
  area.alliesInRadius = (x, y, r) => {
    b.fx('pulse', { kind: 'spin', id: e.id, x, y, r });
    const targets = [];
    for (const v of b.world.all) {
      if (v.side === b.side || v.hp <= 0 || v.waiting || v.hidden ||
          dist2(v, { x, y }) > (r + (v.radius || 0)) ** 2) continue;
      const t = b.view(v);
      // RB victory structures accept physical hits. Only this selection treats
      // them as ground targets, leaving their device/debuff rules intact.
      targets.push(v.kind ? Object.assign(Object.create(t), { kind: 'op' }) : t);
    }
    return targets;
  };
  spin.tick = (_, ...args) => pulse(area, ...args);
}
// RB drops the bomb on contact with its calibrated attack range. Bypass only
// the native Attack event delay, preserving homing, splash and post-drop hold.
function bindBomb(b, e) {
  const u = e.unit;
  const ability = e.mem.ab.list.find((a) => a.sk === e.mem.ab.sk.boomb);
  ability.cd = ability.left = null;
  const cast = Object.create(b);
  // The drone's selection override is only for launch. The original tile
  // splash calls allies() on this same adapter at the projectile's impact.
  cast.allies = () => b.allies(cast.skillSource);
  cast.alliesInRadius = () => {
    const targets = [];
    for (const v of b.world.all) {
      if (v.side === u.side || v.hp <= 0 || v.waiting || v.hidden || v.recover || v.lotus || untargetable(v) ||
          dist2(u, v) > Math.min(MAX_UNIT_RANGE + aimBonus(u), u.range + (v.radius || 0)) ** 2) continue;
      const t = b.view(v);
      targets.push(v.kind ? Object.assign(Object.create(t), { kind: 'op' }) : t);
    }
    return targets;
  };
  cast.after = (delay, fn, opts) => delay === BOMBD_RELEASE ? fn() : b.after(delay, fn, opts);
  e.dropBomb = () => {
    ability.fire(cast, e, ability);
    // The original release writes Infinity to both fields. Only RB schedules reloads.
    ability.cd = ability.left = null;
  };
}
// The adapter fires boomb manually. Leave its native automatic timer disabled.
export function reloadBomb(world, u) {
  u.bombReadyAt = null;
  if (u.family === '1040') {
    const e = actors.get(u);
    e.battle.removeBuff(e, 'ab:bombRun');
    e.form = 'base';
    form(e, 'base');
  } else {
    const { idleClip, attackClip, moveClip } = world.defs[u.unitId];
    Object.assign(u, { bombed: false, bombShot: null, form: 'base', idleClip, attackClip, moveClip });
  }
}
export function dropBomb(u) {
  const e = actors.get(u);
  if (!e?.dropBomb || u.form === 'bombed' || u.engineDisarmed || !canCast(e, false, e.battle)) return;
  e.dropBomb();
  if (u.form === 'bombed') {
    u.moving = false;
    u.engineRoot = true;
  }
}
function bindLocalKit(b, e) {
  b.scoped(e.unit, () => b.emit('enemySpawn', { enemy: e }));
  // Disable the automatic timer before first contact can save and restore it.
  if (e.unit.family === '1040') bindBomb(b, e);
  for (const a of e.mem.ab?.list ?? []) {
    // MultiCombat empowers an actual basic attack. Don't play its five-second
    // animation while marching, waiting for targets or firing the volley.
    if (b.world.c.lanes?.standard && e.unit.family === '10027' && a.sk === e.mem.ab.sk.MultiCombat)
      a.cond = () => e.unit.shot === b.world.tick - 1 && !(e.unit.barrageUntil > b.world.tick);
    // Keep passive callbacks live. Only the initial combat timer is paused.
    if (e.unit.contactTick === null && a.fire && a.cd != null && a.left > 0) {
      (e.openingTimers ??= []).push([a, a.left]);
      a.left = Infinity;
    }
    for (const key of Object.keys(a)) {
      const callback = a[key];
      if (typeof callback !== 'function') continue;
      a[key] = function (...args) {
        if (key === 'otherDeath') {
          const fallen = args[0].unit;
          if (e.unit.engine?.enrageRadius && fallen.unit?.family === '1513') {
            if (fallen.unit.side !== e.unit.side || dist2(e.unit, fallen.unit) > e.unit.engine.enrageRadius ** 2) return;
          } else if (!local(e.unit, fallen)) return;
        }
        return b.scoped(e.unit, () => callback.apply(this, args));
      };
    }
  }
}
// These kits apply a barrier or schedule a volley in enemySpawn itself.
// Bind on the first hostile hit too, before the shield settlement.
const deferredSpawn = new Set(['10027', '10127', '1509', '1511']);
export function activateOpeningKit(u) {
  const e = actors.get(u);
  if (!e) return;
  if (!e.mem.ab && deferredSpawn.has(u.family)) {
    bindLocalKit(e.battle, e);
    refresh(e);
  }
  if (e.openingTimers) {
    for (const [ability, left] of e.openingTimers) ability.left = left;
    e.openingTimers = null;
  }
}
// Discard native callbacks, buffs and in-flight projectiles with their battle.
export function resetKits(w) {
  battles.delete(w);
  w.kitFx = [];
}
export function kitStunImmune(u) {
  return actors.get(u)?.mem.ab?.immune?.has('stun');
}
// The native charge checks stun only on release. Its timer must also be
// cancelled when the stun ends before that callback would run.
export function interruptKit(u) {
  const e = actors.get(u);
  if (!e?.mem.ab) return;
  const b = e.battle;
  if (e.findBuff('ab:charging')) {
    e.chargeTimer?.cancel();
    e.chargeTimer = null;
    b.removeBuff(e, 'ab:charging');
  }
  if (e.findBuff('ab:channel')) {
    // Death Eye and Jazz check stun before each pulse. Run their own
    // stop branch now so their cooldown and private state are reset too.
    e.channelTimer?.fn(b, e.channelTimer);
    e.channelTimer = null;
  }
  // The elk keeps its pending strike in the first ability's closure.
  if (e.findBuff('ab:elkCharge')) e.mem.ab.list[0].tick(b, e);
  if (u.spinning) {
    e.mem.ab.list[0].until = 0;
    u.spinning = false;
  }
  e.channeling = false;
  b.world.kitFx = b.world.kitFx.filter((p) => p.from !== u.id && !(p.id === u.id &&
    (p.kind === 'chargeAttack' || p.kind === 'elkCharge')));
}
export function stepKits(w) {
  const teams = battles.get(w) || (w.all.some((u) => u.engine && live(u)) ? install(w) : null);
  if (!teams) return;
  w.kitFx = w.kitFx.filter((f) => w.tick < f.end);
  for (const b of teams) {
    b.units = [];
    b.enemies = [];
    for (const u of w.all) {
      if (!live(u) || u.side !== b.side) continue;
      if (!u.engine && !actors.get(u)?.buffs.length) continue;
      const e = b.view(u);
      b.units.push(e);
      if (!u.lift && u.engineRegen < 1 && !u.noSp) {
        e.lostSp = (e.lostSp || 0) + 1 - u.engineRegen;
        if (e.lostSp >= 1) {
          e.lostSp--;
          for (const k of ['castReady', 'nextCharge']) if (u[k] > w.tick) u[k]++;
        }
      }
      if (!u.engine) continue;
      if (u.contactTick === null && deferredSpawn.has(u.family)) continue;
      b.enemies.push(e);
      if (!e.mem.ab) {
        bindLocalKit(b, e);
        if (u.family === '10116') bindWhirlpool(b, e);
        refresh(e);
      }
      if (u.lift) {
        // Native action timers run in seconds. Keep the actor in the target
        // lists and continue ticking damage and unrelated status effects.
        for (const a of e.mem.ab.list) if (a.until >= b.time - step) a.until += step;
        for (const buff of e.buffs)
          if (['ab:charging', 'ab:channel', 'ab:elkCharge'].includes(buff.key)) buff.timeLeft += step;
        if (e.pauseUntil >= b.time - step) e.pauseUntil += step;
        continue;
      }
      if (u.family === '2124') {
        // Native areaAllies excludes the victory structures. Include structures
        // in the regular trample only so a lone beast can finish a siege.
        const talent = u.engine.talent;
        if (u.contactTick !== null) u.trampleTicks = (u.trampleTicks || 0) + 1;
        if (u.trampleTicks >= Math.round(talent['Trample.interval'] * 10)) {
          u.trampleTicks = 0;
          const r = talent['Trample.range_radius'];
          for (const v of w.all)
            if (v.kind && v.side !== u.side && v.hp > 0 && dist2(u, v) <= (r + v.radius) ** 2)
              damage(u, v, w.c, talent['Trample.atk_scale'], 'PHYSICAL');
          w.onNativeFx?.('explode', { x: u.x, y: u.y, r });
          pose(u, 'Attack');
        }
        e.route = { waitLeft: u.moving ? 0 : step };
        u.controlResist = b.resistOf(e);
      }
      const priorContact = e.blockedBy;
      e.blockedBy = [
        '1409',
        '2124',
        '1050',
        '1513',
        '10027',
        '1272',
        '1502',
        '1539',
        '1525',
        '10034',
        '1364',
        '1512',
        '2016',
        '2017',
        '10144',
      ].includes(u.family)
        ? contact(e)
        : null;
      if (e.blockedBy && e.blockedBy !== priorContact) b.emit('blocked', { enemy: e, blocker: e.blockedBy });
      if (e.blockedBy && u.family === '10034') u.visible = true;
      if (['1502', '1539', '1525', '2016'].includes(u.family)) {
        const dir = u.side === 'BLUE' ? 1 : -1;
        e.route = { ptIdx: 0, pts: [{ x: u.x + dir * 6, y: u.y }] };
      }
      if (u.tow?.until > w.tick) {
        e.unbalanceUntil = u.tow.until / 10;
        if (u.spinning) {
          e.mem.ab.list[0].until = 0;
          b.fx('phase', { x: u.x, y: u.y, id: u.id, kind: 'spinStop' });
        }
      }
      if (u.enginePose && u.enginePose.until <= w.tick) u.enginePose = null;
      const control = u.frozen ? 'freeze' : u.stun ? 'stun' : null;
      if (control && control !== e.lastControl) b.emit('statusApplied', { target: e, status: control });
      e.lastControl = control;
    }
  }
  for (const b of teams) {
    for (const timer of b._sched) if (timer.owner?.unit?.lift) timer.due += step;
    b._runScheduled();
    b._tickBuffs(step);
    // Filter only the unscoped native ability dispatcher. Nested target
    // searches still see the full army, including airborne units.
    if (b.army.some((e) => e.unit.lift)) b.ticking = b.army.filter((e) => !e.unit.lift);
    b.emit('tick', { dt: step });
    b.ticking = null;
    for (const e of b.enemies) {
      const u = e.unit;
      refresh(e);
      e.blinkX = e.blinkY = undefined;
      if (u.lift) continue;
      if (e.pauseUntil > b.time || e.findBuff('ab:elkCharge')) u.engineRoot = true;
      if (u.engineFear) {
        // The native fear grid uses tile indices. Project self-fear to a local tile.
        const x = Math.round(u.x),
          y = Math.round(u.y);
        e.blinkX = u.x - x;
        e.blinkY = u.y - y;
        moveFeared({ grid: { rect: { r0: 0, r1: 0, c0: 0, c1: 0 }, version: 1 }, rng: b.rng }, e, step);
        u.fearMove = { dx: x + e.x - u.x, dy: y + e.y - u.y };
        e.blinkX = e.blinkY = undefined;
      }
      const spin = u.family === '10116' && e.mem.ab.list[0].until > b.time;
      if (spin && !u.spinning) {
        u.shot = u.targetId = null;
        pose(u, 'Skill_Begin');
      }
      if (u.family === '10116') {
        u.spinning = spin;
        u.engineSilent = spin || u.engineStun || u.engineDisarmed;
      }
      const ch = spin || e.findBuff('ab:channel') || e.findBuff('ab:charging');
      if (ch && !u.enginePose) pose(u, 'Skill_Loop', true);
      if (!ch && e.channeling) pose(u, 'Skill_End');
      e.channeling = !!ch;
      if (u.engineHidden) u.visible = false;
    }
  }
}
export function stepShots(w) {
  for (const b of battles.get(w) || []) {
    for (const p of b.projectiles.list) {
      if (!p.speedChangeable) continue;
      p.baseSpeed ??= p.speed;
      const caster = w.all.find(
        (u) =>
          u.side !== b.side &&
          u.casting?.type === 'logos' &&
          u.hp > 0 &&
          w.tick < u.castUntil &&
          dist2(u, p) <= Math.min(MAX_UNIT_RANGE + aimBonus(u), u.range + 1) ** 2,
      );
      if (!caster && p.removable && p.slowUntil === w.tick) p.clear = true;
      if (caster) p.slowUntil = caster.castUntil;
      p.speed = p.baseSpeed * (caster ? 0.05 : 1);
    }
    b.projectiles.list = b.projectiles.list.filter((p) => !p.clear);
    b.projectiles.update(step);
  }
}
export function kitStrike(u, v) {
  const e = actors.get(u),
    b = e.battle;
  const targets = [b.view(v)];
  if (e.profile.maxTargets > 1) {
    const candidates = b
      .allies(u, MAX_UNIT_RANGE)
      .filter(
        (t) =>
          t.unit !== v &&
          t.unit.visible &&
          !untargetable(t.unit) &&
          (u.targetMask !== 'GROUND' || !t.isFlying) &&
          dist2(t, u) <= Math.min(MAX_UNIT_RANGE + aimBonus(u), u.range + t.unit.radius) ** 2,
      );
    candidates.sort((a, z) => z.s.taunt - a.s.taunt || dist2(u, a) - dist2(u, z) || a.id - z.id);
    targets.push(...candidates.slice(0, e.profile.maxTargets - 1));
  }
  const c = { attacker: e, targets, isSkill: false };
  b.emit('beforeAttack', c);
  if (!c.targets.length) return [];
  if (e.profile.deferHit) {
    if (e.profile.shot === 'lob') b.world.onLaunch?.(u, v, 'lob');
    b.emit('attack', c);
    return [];
  }
  return c.targets.map((t) => t.unit);
}
export function strikeComplete(u, targets) {
  const e = actors.get(u);
  if (!targets.length) return;
  e.battle.emit('attack', { attacker: e, targets: targets.map((t) => e.battle.view(t)) });
  // Silence can defer the barrel. Follow the native consumption flag.
  if (u.family === '10044' && !u.spent && e.mem.ab.list.some((a) => a.done)) {
    Object.assign(u, { spent: true, spentShot: u.shot, attackClip: 'B_Attack', moveClip: 'B_Move', idleClip: 'B_Idle' });
  }
}
export function bindShot(a, u, v) {
  const e = actors.get(u);
  if (!e?.mem.ab) return;
  const d = {
    type: kind(a.payload.damageType),
    amount: a.payload.atk * (e.profile.atkScale ?? 1),
    isAttack: true,
    mul: 1,
    tags: [],
  };
  if (u.family === '10122') {
    shots.set(a, e);
    a.splashAtImpact = true;
    return;
  }
  dispatch(e.battle, e, 'hitOut', { source: e, target: e.battle.view(v), dmg: d });
  if (d.cancel) {
    a.cancel = true;
    return;
  }
  a.payload.damageType = type(d.type);
  a.payload.ignoreDefPct = d.defIgnorePct ?? u.ignoreDefPct;
  a.payload.atk = d.amount * d.mul;
  shots.set(a, e);
}
export function beforeLanding(a, v) {
  if (!a.splashAtImpact) return;
  const e = shots.get(a);
  if (e)
    dispatch(e.battle, e, 'hitOut', {
      source: e,
      target: e.battle.view(v),
      dmg: { isAttack: true, tags: [], type: kind(a.payload.damageType) },
    });
}
export function shotLanded(a, v) {
  const e = shots.get(a);
  if (e) {
    // The native cold chain resolves synchronously in the damaged hook.
    if (e.unit.family === '2050' && e.battle.world.onLaunch) e.battle.chainFrom = v;
    e.battle.emit('damaged', {
      source: e,
      target: e.battle.view(v),
      dmg: { isAttack: true, tags: [], type: kind(a.payload.damageType) },
    });
    e.battle.chainFrom = null;
  }
}
export function modifyIncoming(v, source, amount, damageType) {
  const e = actors.get(v);
  if (!e?.mem.ab) return amount;
  const b = e.battle;
  const dmg = { amount, type: kind(damageType), tags: [], mul: 1 };
  dispatch(b, e, 'hitIn', { source: source?.side ? b.view(source) : null, target: e, dmg });
  return dmg.cancel ? 0 : dmg.amount * dmg.mul;
}
export function absorb(v, amount, damageType) {
  const e = actors.get(v);
  if (!e?.buffs.length) return amount;
  // RB already resolved mitigation and owns HP, death, hooks and attribution. Let
  // the public settlement pipeline consume the real buffs on a detached HP view.
  // onApplied gives the post-shield amount before overkill and special-HP caps.
  const target = Object.create(e, {
    hp: { value: v.hp, writable: true },
    stats: { value: { taken: 0 } },
    hidden: { value: false },
    s: { value: { flags: {}, def: v.def, res: v.res } },
  });
  const battle = Object.create(e.battle);
  battle._hooks = {};
  // Keep cancellation distinct from a shield absorbing a landed hit.
  let dodged = false;
  if (e.mods.add.dodgePhys || e.mods.add.dodgeArts)
    battle.on('dodge', ({ cancelled }) => { dodged = cancelled; });
  battle.fx = (name, p) => {
    if (name === 'dodge') battle.world.onNativeFx?.(name, p);
  };
  let rest = 0;
  dealDamage(battle, {
    source: null, target, amount, type: kind(damageType), calculation: 'resolved', dodgeMode: 'normal',
    onApplied: (hit) => { rest = hit.amount; },
  });
  // The detached hit view consumes the real buff balances before the next refresh.
  if (v.engineShield > 0) v.engineShield = e.buffs.reduce((sum, b) => sum + Math.max(0, b.shield || 0), 0);
  if (v.artsBarrier > 0) v.artsBarrier = e.mem.ab.list.find((a) => a.refresh)?.left ?? 0;
  return dodged ? null : rest;
}
export function hurtKit(v, source, amount, damageType) {
  const e = actors.get(v);
  if (!e?.mem.ab) return;
  const b = e.battle;
  if (v.family === '2010') b.auraSource = v;
  try {
    b.emit('damaged', {
      source: source?.side ? b.view(source) : null,
      target: e,
      amount,
      dmg: { amount, tags: [], type: kind(damageType) },
    });
  } finally {
    b.auraSource = null;
  }
}
export function intercept(u) {
  const e = actors.get(u);
  if (!e?.mem.ab) return false;
  e.dying = true;
  const c = e.battle.emit('kill', { victim: e });
  e.dying = false;
  if (!c.stopPropagation) return false;
  refresh(e);
  return true;
}
// A withdrawn guard is gone without a kill/death notification or revival.
export function retireKit(u) {
  const e = actors.get(u);
  if (e) e.battle.offOwner(e);
  u.hidden = true;
  u.retired = true;
}
export function deathKit(w, u) {
  const b = actors.get(u)?.battle || battles.get(w)?.find((x) => x.side === u.side);
  if (!b || u.kind) return;
  const e = b.view(u);
  if (u.family === '2124') {
    b.dyingBeast = u;
    w.onNativeFx?.('beastBlast', { x: u.x, y: u.y, r: u.deathRadius });
  }
  try {
    b.emit('death', { unit: e, reason: 'killed' });
  } finally {
    b.dyingBeast = null;
  }
  // The torturer watches either army. Knight synergy is strictly allied.
  for (const other of b.other.enemies)
    if (other.alive && other.unit.family === '1364')
      dispatch(b.other, other, 'otherDeath', { unit: b.other.view(u), reason: 'killed' });
  b.offOwner(e);
}
// Closures in retained native buffs and timers cannot be reconstructed from JSON.
// Only commit a browser checkpoint at a safe boundary; otherwise replay from
// the previous safe wave using the same authoritative command history.
// Hash mutable gameplay values only. Native callbacks retain live views.
export function kitDigest(w) {
  return battles
    .get(w)
    ?.map((b) => [
      b.rng.state(),
      b._sched.filter((s) => !s.cancelled).map((s) => [s.due, s.interval, s.count]),
      b.projectiles.list.map((p) => [p.target?.id, p.x, p.y]),
      b.enemies.map((e) => [
        e.id,
        e.mem.ab?.list?.map((a) =>
          [a.left, a.casts, a.n, a.state, a.until].map((x) => (typeof x === 'object' ? null : x)),
        ),
      ]),
      b.units
        .filter((e) => e.buffs.length)
        .map((e) => [e.id, e.buffs.map((f) => [f.key, f.timeLeft, f.stacks, f.shield, f.shieldHits])]),
    ]);
}
export function canCheckpoint(w) {
  return !battles.has(w);
}
