import { tacticalFlame } from '../../shared/rb_recruits.js';
import { N_ } from '../../shared/i18n.js';
import { tactics, swordSkel } from '../../shared/rb_tactical.js';
import { createFirewall } from './firewall.js';
import { startContact } from './firstContact.js';
import { begin } from './skills.js';
import { stun } from './expansionEffects.js';
import { startRecruit } from './recruits.js';

const summon = (w, p, unitId, hpMult = 1, atkMult = 1) => {
  w.spawn({ side: p.side, ownerId: p.ownerId, spawns: [{ unitId, x: p.x, y: p.y }],
    buffs: { hpMult, atkMult, defMult: 1, resFlatBonus: 0 } });
  return w.all.at(-1);
};

// [ASSUMED] A stationary, targetable S3 token. Its own lifetime is
// independent of the S2 landing and of the operator's subsequent blinks.
function daylight(w, p) {
  const u = {
    id: ++w.serial, unitId: 'token_10019_nearl2_sword', skel: swordSkel,
    side: p.side, ownerId: p.ownerId, x: p.x, y: p.y, taunt: 1,
    name: N_('耀阳'), born: w.tick, sword: true, minion: true, supportOnly: true, branchTaunt: 0, engineFixed: true, rooted: true, idleClip: 'Idle', dieClip: 'End',
    hp: 6000, maxHp: 6000, def: 350, res: 20, range: 0, atk: 0, speed: 0,
    radius: 0.38, traits: [], role: '坦克', tier: 6, retireAt: w.tick + 150,
  };
  w.all.push(u);
  w.stats.observe(u);
  w.onNativeFx?.('operator', { key: 'token_nearl2_birth_01_start', x: u.x, y: u.y, r: 1.6 }, u.id);
}

// [ASSUMED] Keep the actual circles for the client, lockstep hash and reconnect.
export function advanceSupport(w) {
  if (!w.supportZones?.length) return;
  w.supportZones = w.supportZones.filter(z => z.end > w.tick && !w.finale);
  for (const z of w.supportZones) {
    if (z.skill !== 'suppress') continue;
    for (const v of w.all) if (!v.kind && !v.dead && v.hp > 0 &&
        (v.x-z.x)**2 + (v.y-z.y)**2 <= z.radius**2) v.suppressedAt = w.tick;
  }
}

export function resolveTactic(w, p) {
  const spec = tactics[p.skill];
  if (spec?.building) {
    if (!w.c.casual || w.finale) return;
    const pulse = p.skill === 'pulse';
    (w.supportZones ??= []).push({ skill: p.skill, side: p.side, x:p.x, y:p.y,
      radius: spec.radius, end: w.tick + (pulse ? 6 : spec.duration) });
    if (pulse) for (const v of w.all) {
      if (v.side === p.side || v.kind || v.dead || v.waiting || v.hp <= 0) continue;
      if ((v.x-p.x)**2 + (v.y-p.y)**2 <= spec.radius**2) stun(v, spec.duration);
    }
    return;
  }
  if (p.skill === 'yu') {
    const d = w.defs.rb_op_yu;
    createFirewall(w, { ...d, ownerId: p.ownerId, unitId: d.id, side: p.side }, p);
  } else if (p.skill === 'shu') {
    const u = summon(w, p, 'enemy_9012_acloon', 3, 1.5);
    u.tier = 6;
    u.casting = { ...u.casting, radius: 1.5, scale: 0.9, lockRange: u.range, cooldown: 40, hint: tacticalFlame };
    u.castReady = w.tick + u.casting.cooldown;
    u.def = 180;
    u.res = 30;
    w.onNativeFx?.('operator', { key: 'enemy_acloon_skill_hit_range', x: p.x, y: p.y, r: 1.6 }, u.id);
  } else {
    if (w.finale) return;
    daylight(w, p);
    const live = w.all.find((v) => v.unitId === 'rb_op_nearl2' && v.side === p.side &&
      v.hp > 0 && !v.dead && !v.waiting);
    const u = live || summon(w, p, 'rb_op_nearl2');
    Object.assign(u, { x: p.x, y: p.y, moving: false });
    startContact(u, w.tick);
    begin(u, w.tick, p);
    startRecruit(w, u, p, []);
    u.operation.dropRadius = tactics.nearl2.radius;
    if (!live || u.retireAt) u.retireAt = u.castUntil;
  }
}
