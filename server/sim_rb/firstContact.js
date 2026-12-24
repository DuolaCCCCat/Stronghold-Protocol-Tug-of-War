import { attackRangeLimit, calibrationBonus } from '../../shared/rb_rules.js';
import { directed } from '../../shared/rb_standardFormation.js';
import { inField } from './standardField.js';
import { untargetable } from './traits.js';
import { nativeEvent } from './nativeEnemy.js';
import { activateOpeningKit } from './stronghold.js';

// Explicit skill envelopes beyond normal attacks. Use centre distance for
// area queries and the regular target's body radius for attack acquisition.
const radius = {
  10027: 5, 10116: 1, 10163: 5, 1104: 6, 1157: 5, 1409: 6.5, 1509: 5,
  1603: 6.5, 2003: 5, 2008: 6, 2114: 5, 2115: 5, 2124: 1.6, 2139: 6.5, 2145: 6, 6032: 5, 7070: 2.5, 8010: 6.5,
};

// null = waiting, number = latched once. No extra range scan for ordinary
// attacks, permanent passives, or skills already gated by a valid target.
export function armOpening(u) {
  const s = u.casting;
  if (u.family === '10087') return; // ForeverEnhance is a march passive.
  if ((u.laneEffect && u.family === '10043') || u.adapted || u.salvo || u.brood?.first || u.engine?.skills?.some((v) => v.initCooldown > 0) ||
      ['10127', '1249', '2124'].includes(u.family) || u.traits?.includes('summonMinion') ||
      s?.aura || ['huang', 'harvest', 'acloon', 'yu', 'nearl2', 'blaze2', 'yato2', 'leizi2', 'phenxi'].includes(s?.type)) u.contactTick = null;
}

export function detectContact(u, opponents, tick, c) {
  if (u.contactTick !== null || u.waiting || u.dead || u.hidden || u.hp <= 0) return;
  const s = u.casting;
  const skill = s?.aura ? s.radius || c.sim.auraRadius : ['harvest', 'nearl2', 'yato2'].includes(s?.type) ? s.lockRange ?? 5 :
    s?.type === 'huang' ? u.range + s.rangeBonus : s?.lockRange || u.adapted?.skills.RangeHeal?.range_radius || radius[u.family] || 0;
  const limit = attackRangeLimit(u);
  for (const { v, x, y } of opponents) {
    if (v.side === 'NEUTRAL' || v.hp <= 0 || v.dead || v.hidden || v.recover || v.recoverEnd > tick ||
        v.lotus || (!v.visible && u.family !== '2139') || untargetable(v) ||
        (v.air && u.targetMask === 'GROUND' && !s?.aura && s?.type !== 'yato2')) continue;
    const standard = c.lanes?.standard === true;
    const distance = (u.x - x) ** 2 + (u.y - y) ** 2;
    const straight = standard && directed(u) && !s?.aura;
    if (straight && c.lanes.strip !== false && !inField(u, v, distance)) continue;
    const extra = calibrationBonus(u, v);
    const reach = Math.max(skill, extra + Math.min(limit, (u.range || 0) + (straight ? 0 : v.radius || 0)));
    if (distance <= reach * reach && !(standard && v.kind === 'statue' && distance > 36)) {
      startContact(u, tick);
      return;
    }
  }
}

// Count the contact step as step one of a countdown. Expiry timestamps,
// unlike countdowns, are exclusive so a 30-step buff lasts exactly 30 steps.
export function firstDue(u, delay) {
  return u.contactTick === null ? Infinity : (u.contactTick ?? u.entry) + (u.skillPause || 0) + Math.max(0, delay - 1);
}

export function startContact(u, tick) {
  if (u.contactTick !== null || u.hp <= 0 || u.waiting) return;
  u.contactTick = tick;
  if (u.casting?.type === 'calcification' || u.casting?.type === 'veil')
    u.castReady = tick + u.casting.cooldown - u.casting.initialSp * 10;
  if (u.family === '9012') u.castReady = tick + u.casting.cooldown;
  const f = u.family, b = u.adapted?.b;
  if (u.laneEffect && f === '10043') {
    u.sprintSpeed = u.speed;
    u.speed *= 3;
  }
  if (u.salvo) u.salvoReady = firstDue(u, u.salvo.first);
  if (u.brood?.first) u.broodAt = firstDue(u, u.brood.first);
  if (u.traits?.includes('summonMinion')) u.summonAt = firstDue(u, 60);
  if (f === '1508' || f === '2006' || f === '1157') {
    u.safeEntry = tick + Math.min(30, b['invincible.duration'] || b['muteki.duration']);
    u.invulnerable = true;
    if (f === '1157') u.immuneDebuffs = true;
  }
  if (u.adapted?.armor) {
    const { def, res, ticks } = u.adapted.armor;
    u.armorEnd = tick + ticks;
    u.def += def;
    u.res += res;
  }
  if (f === '10210') u.barrier = u.maxHp * b['Shiled.hp_ratio'];
  if (f === '1571') u.furious = true;
  if (f === '1377') {
    u.hitShield = 5;
    u.musicEnd = tick + 80;
    u.clocks.music = tick + 180;
  }
  if (f === '2008') {
    const s = u.adapted.skills.refreshshield;
    u.barrier = Math.round(u.maxHp * s.hp_ratio);
    u.clocks.shield = tick + s.cd;
  }
  if (f === '1249') nativeEvent(null, u, 'spawn');
  if (u.engine) activateOpeningKit(u);
}
