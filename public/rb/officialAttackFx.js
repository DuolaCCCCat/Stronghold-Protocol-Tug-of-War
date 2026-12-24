import { unitPoint } from '../js/render/vfx/mounts.js';
import { OfficialFx } from '../js/render/vfx/system.js';
import { FxWiring } from '../js/render/vfx/wiring.js';
import { resolveOfficialFx } from '../js/render/vfx/tier.js';
import { projSpeed } from '../js/render/fx/speeds.js';
import { nativeKind } from './attackFx.js';
import { allowance, importantFx } from './fxLod.js';

// Count actual prefab instances, including delayed loads, loops and child
// emitters. A single wiring call can spawn multiple effects.
export class RbOfficialFx extends OfficialFx {
  started = 0;
  starting = 0;

  // Quilon's revive overlay combines a wide vortex and an alpha-blended disc.
  // Hide just these emitters on each live instance, including late loads and
  // pool reuse. Keep the smaller ray5 variants, sparks and local hit glows.
  _add(fx) {
    if (fx.def.key === 'enemy_skzjkl_b_revive_end_02') {
      fx.def.nodes.forEach((node, i) => {
        const size = node.particleSystem?.InitialModule?.startSize;
        if ((node.name === 'ray5' && size === 11.25) ||
            (node.name === 'glow_ab' && size === 8)) fx.hideNode(i);
      });
    }
    super._add(fx);
  }

  spawn(key, place, opts) {
    const lod = this.lod;
    const priority = this.priority || importantFx(opts?.owner?.unit);
    if (lod && (this.started >= allowance(lod, lod.spawn, priority) ||
        this.effects.length + this.pending.length + this.starting >= allowance(lod, lod.official, priority))) return null;
    // Immediate on-play children may call spawn again before the parent
    // reaches the live list. Reserve its slot during that recursion.
    this.started++;
    this.starting++;
    try {
      const handle = super.spawn(key, place, opts);
      if (!handle) this.started--;
      return handle;
    } finally {
      this.starting--;
    }
  }
}

// The simulation delivers separate shots even when the matching client skill
// only describes the buff. Resolve the action, never guess by concatenating IDs.
export const skillShots = {
  blaze2: 'projectile_chr_blaze2_s3',
  leizi2: 'projectile_char_leizi2_s3',
  dawn: 'projectile_chr_wisdel_s3',
  logos: 'projectile_chr_logos_s3',
  mind: 'projectile_chr_rosmon_s1',
  ignite: 'projectile_amgoat_s2',
  tide: 'projectile_chr_thorn2_s2',
  palsy: 'projectile_chr_mantra_s3',
  refusal: 'projectile_chr_kalts2_s2_dmg',
  yato2: 'projectile_chr_yato2_s3',
  aglna2: 'projectile_chr_aglna2_s2',
  ela: 'projectile_chr_ela_s3',
  haruka: 'projectile_chr_haruka_s3',
};

export function overrideKey(src, kind, event, type) {
  const family = src?.unit?.family;
  const cast = src?.unit?.casting?.type;
  if (kind === 'droneBomb' && family === '1070') return 'projectile_iced';
  if (kind === 'missile' && family === '10123') return 'projectile_enemy_uareap_skill';
  if (kind === 'charged' && family === '1213') return 'projectile_enemy_mtrsnp_headshot';
  if (event === 'barrage' && family === '1273') return 'projectile_enemy_stmgun_s';
  if (event === 'barrage' && family === '10027') return 'projectile_enemy_vtsk_s';
  if (event === 'heal' && cast === 'haruka') return skillShots.haruka;
  if (event === 'skill') {
    if (cast === 'palsy' && type === 'ELEMENT') return 'projectile_chr_mantra_s3_2';
    return skillShots[cast] ?? null;
  }
  return null;
}

export class RbWiring extends FxWiring {
  simFx(kind, x, y, extra) {
    // Both Cadejo jumps use the original FxSystem blink streak. A prefab
    // anchored on the unit would lose the departure point.
    if (kind === 'blink' && extra?.travel != null) return false;
    return super.simFx(kind, x, y, extra);
  }
  // Own S2's four sword loops independently of its attack buff. The
  // generic skill dispatcher would leave them all up until the full 27s.
  skill(v, on) {
    // Yu's stock range emitter spans the whole board. The RB wall owns its
    // geometry and lifetime independently, including after the caster dies.
    if (['yu', 'nearl2', 'veil'].includes(v.unit?.casting?.type)) return true;
    return super.skill(v, on);
  }
  flameLine(v, target) {
    const slot = v.id + '|flame', old = this.loops.get(slot);
    if (target && v.lineTarget === target.id && old?.alive) return;
    old?.kill();
    this.loops.delete(slot);
    v.lineTarget = target?.id;
    const key = this.idx?.projectiles?.projectile_enemy_acloon_line?.link;
    if (!key || !target) return;
    const src = this.skinOf(this.unitOf(v)), dst = this.skinOf(this.unitOf(target));
    const end = unitPoint(dst, 'hit', this.pose(target));
    const h = this.ofx.spawn(key, { pos: unitPoint(src, 'muzzle', this.pose(v)), groundZ: -v.z }, {
      important: true, loop: true,
      track: (fx) => {
        unitPoint(dst, 'hit', this.pose(target), end);
        fx.linkLines(unitPoint(src, 'muzzle', this.pose(v), fx.anchor), end);
      },
    });
    if (h) this.loops.set(slot, h);
  }
  ward(v, key, quality) {
    const count = !key ? 0 : key === 'nearl2_skill_02_buff_02'
      ? Math.min(v.unit.hitShield, quality === 'low' ? 1 : quality === 'medium' ? 2 : 4) : 1;
    const old = v.ward ?? [];
    for (let i = 0; i < Math.max(count, old.length); i++) {
      const slot = v.id + '|ward' + i;
      const prefab = i < count ? (i ? 'nearl2_skill_02_buff_0' + (2 + i) : key) : null;
      if (old[i]?.alive && old[i].key === prefab) continue;
      old[i]?.kill();
      this.loops.delete(slot);
      old[i] = prefab && this.idx?.prefabs?.[prefab] &&
        this.playOn(prefab, v, { follow: true, loop: true, important: true });
      if (old[i]) this.loops.set(slot, old[i]);
    }
    old.length = count;
    v.ward = count ? old : null;
  }
  status(v, name, on) {
    if (name !== 'oniLock') return super.status(v, name, on);
    const slot = v.id + '|oniLock';
    const prev = this.loops.get(slot);
    if (!on) {
      prev?.stop();
      this.loops.delete(slot);
      return false;
    }
    if (prev?.alive) return true;
    // [ASSUMED] The indexed S3 loop only covers phase one.
    const h = this.playOn('hsgma2_skill_03_buff_03', v, { follow: true, loop: true, important: true });
    if (h) this.loops.set(slot, h);
    return !!h;
  }
  _flightTime(src, tgt, kind) {
    return this.duration ?? super._flightTime(src, tgt, kind);
  }
  _followUps(shot, key, src, ...rest) {
    // RB already delivers the individual shots in these sequences.
    if (src.unit?.volley || src.unit?.salvo || src.unit?.family === '10162') return;
    super._followUps(shot, key, src, ...rest);
  }
  // S2 has one moving cabin per cast, independent of how many enemies
  // the operator attacks. Its range loop belongs at the landing position.
  cabin(v, tick) {
    const slot = v.id + '|cabin';
    const c = v.shown && v.unit?.cabin;
    const prev = this.loops.get(slot);
    if (!c || tick < c.start || !this.ofx.active) {
      prev?.stop();
      this.loops.delete(slot);
      v.cabinAt = null;
      return;
    }
    const end = { x: c.origin + 3 * c.dir, y: -c.y, z: 0, alive: true };
    if (v.cabinAt !== c.start && tick < c.start + 15) {
      v.cabinAt = c.start;
      const projectile = this.idx?.projectiles?.projectile_chr_clemnt_s2_lr;
      if (projectile) this._fly(projectile, { ...v, x: c.x, y: -c.y }, end,
        'bolt', this.ofx.time, { dur: (c.start + 15 - tick) / 10, followUp: true });
    }
    if (!prev?.alive && tick >= c.start + 15) {
      const loop = this.playOn('clemnt_skill_02_bullet_range_01', end, { loop: true, important: true });
      if (loop) this.loops.set(slot, loop);
    }
  }
  // The three wave layers use NONE, FLIP_TWO_SIDE and body-locked FOUR_DIR.
  // Override all three on both initial placement and deferred descriptor load.
  _placing(def, summary, options) {
    const place = super._placing(def, summary, options);
    if (options.wave) place.rotFollow = false;
    return place;
  }
  _orient(def, place, pose, options, view) {
    if (!options.wave) return super._orient(def, place, pose, options, view);
    const { x, y } = options.toward;
    const dx = x - pose.x, dy = y - pose.y;
    place.yaw = dx || dy ? Math.atan2(dy, dx) : pose.left ? Math.PI : 0;
    place.mountRot = null;
    place.mirror = place.flipY = false;
  }
  wave(src, toward) {
    let drew = false;
    for (const key of ['mostma_skill_03_range', 'mostma_skill_03_start_02', 'mostma_skill_03_start']) {
      if (this.playOn(key, src, { toward, wave: true, strike: true, important: true })) drew = true;
    }
    return drew;
  }
  _arrive(proj, tgt, at, laterAt, rows, src) {
    // Instant projectiles can schedule their only prefab at a later hit time.
    if (this.releasing && laterAt != null) {
      const has = key => this.ofx.lib.has(key);
      this.deferredHit ||= proj.onHit?.some(has) || proj.onReached?.some(has) || rows?.some(row => has(row.k));
    }
    super._arrive(proj, tgt, at, laterAt, rows, src);
  }
  launch(src, tgt, shot = {}, origin = src) {
    if (!src?.unit || !tgt || !origin || !this.idx?.projectiles || !this.ofx?.active) return false;
    const before = this.flights.size, started = this.ofx.started;
    const pending = this.melee?.get(tgt.id);
    this.releasing = true;
    this.deferredHit = false;
    this.duration = shot.duration;
    this.ofx.priority = importantFx(src.unit);
    try {
      const placed = this.releaseAttack(src, tgt, shot, origin);
      if (placed || this.deferredHit || this.flights.size > before || this.ofx.started > started) return true;
      // Hit-only attack rows are queued until damage arrives. An empty melee
      // record alone does not mean the library has a matching prefab.
      const hit = this.melee?.get(tgt.id);
      const available = row => this.ofx.lib.has(row.k || row.key) || row.slots?.some(key => key && this.ofx.lib.has(key));
      return !!(hit && hit !== pending && (hit.hits.some(available) ||
        hit.groups?.some(group => group.some(available)) || hit.modeGroups?.some(group => group.some(available))));
    } finally {
      this.releasing = false;
      this.duration = undefined;
      this.ofx.priority = false;
    }
  }
  releaseAttack(src, tgt, { kind, event, type, nativeHit }, origin) {
    const cast = src.unit.casting?.type;
    const start = key => this.playOn(key, src, { toward: tgt, strike: true });
    const hit = key => nativeHit || this.playOn(key, tgt, { flipFrom: src });
    if (event === 'skill') {
      if (cast === 'closur') {
        const dx = tgt.x - src.x, dy = tgt.y - src.y;
        const row = this.idx.units?.char_4228_closur?.modes?.[2]?.attack?.cast?.[0];
        const slot = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 0 : 2) : (dx < 0 ? 3 : 1);
        const key = row?.slots?.[slot] || 'closur_skill_03_start_01';
        const flash = start(dx < 0 && this.idx.prefabs?.[key + '_left'] ? key + '_left' : key);
        return hit('closur_skill_03_hit_01') || flash;
      }
      if (cast === 'veil') {
        const a = start('agoat2_skill_02_start_01');
        const b = start('agoat2_skill_02_start_02');
        return start('agoat2_skill_02_range_start_01') || a || b;
      }
      if (cast === 'mostma') return nativeHit || this.wave(src, tgt);
      if (cast === 'monstr') return hit('monstr_skill_03_hit');
      if (cast === 'phenxi') return start('phenxi_skill_02_start');
      if (cast === 'nearl2' || cast === 'yu' || cast === 'surge') {
        const flash = start(cast === 'yu' ? 'yu_skill3_attack_01' :
          cast === 'surge' ? 'clemnt_skill_02_start_01' : 'nearl2_attack_01_start');
        return hit(cast === 'yu' ? 'yu_skill3_hit_01' :
          cast === 'surge' ? 'clemnt_skill_02_hit_01' : 'nearl2_skill_02_hit') || flash;
      }
      if (cast === 'palsy' && type === 'ELEMENT' && origin === src) return hit('mantra_bounce_hit_01');
    }
    if (kind === 'charge') return;
    if (kind === 'oniFlurry' || kind === 'oniSlash')
      return hit(kind === 'oniFlurry' ? 'hsgma2_skill_03_hit_02' : 'hsgma2_skill_03_hit_01');
    const base = nativeKind(kind);
    const key = overrideKey(src, kind, event, type);
    const projectile = key && this.idx.projectiles[key];
    if (projectile) {
      if (key === skillShots.dawn) this.playOn('wisdel_skill_03_start', src, { toward: tgt });
      if (key === skillShots.palsy) this.playOn('mantra_skill_03_start_01', src, { toward: tgt });
      // Ground-locked blast: preserve the original impact even after a kill.
      const target = key === skillShots.dawn ? { x: tgt.x, y: tgt.y, z: 0, alive: true } : tgt;
      this._fly(projectile, origin, target, base, this.ofx.time);
    }
    else this.attack(src, tgt, base, this.ofx.time);
  }
}

// Only draw inside the same masked Pixi layers as the procedural effects.
// RB has no raised terrain. Board coordinates in FxWiring are (x, -z, height).
export function officialAttacks(P, renderer, layers, cam, views) {
  const system = new RbOfficialFx({ P, renderer, cam: () => cam, heightAt: () => 0 });
  layers.groundFx.addChild(system.ground);
  layers.fxAdd.addChild(system.over);
  const wiring = new RbWiring(system, {
    speed: projSpeed,
    view: (id) => views.get(id),
    record: (info) => info?.record ?? null,
  });
  if (renderer.context?.webGLVersion === 2)
    system.init().then((ok) => ok && wiring.ready()).catch(console.warn);
  return {
    system, wiring,
    configure(setting, lod) {
      system.started = 0;
      system.lod = lod;
      const requested = resolveOfficialFx(setting, !!wiring.idx && system.available);
      const tier = lod.level >= 2 && requested === 'full' ? 'lite' : requested;
      if (tier === system.tier && system.effects.length + system.pending.length <= lod.official) return;
      wiring.clear();
      if (tier === system.tier) system.clear();
      else system.setTier(tier);
      if (system.active) wiring.more([...views.values()]);
    },
    clear() {
      wiring.clear();
      system.clear();
    },
    update(dt) {
      if (!system.active) return;
      wiring.tick();
      system.update(dt);
    },
  };
}

export function attackInfo(u, def = u) {
  if (!u) return null;
  const skillIndex = def.charId && def.slot ? def.slot - 1 : undefined;
  return {
    id: u.id, defId: u.modelId, spine: u.modelId, kind: u.charId ? 'op' : 'enemy',
    skillIndex, ammoSkill: !!u.casting?.ammo,
    record: u.charId
      ? { charId: u.charId, skill: u.casting?.skillId ? { skillId: u.casting.skillId, index: skillIndex } : null }
      : { skills: u.engine?.skills ?? u.native?.skills ?? [] },
  };
}
