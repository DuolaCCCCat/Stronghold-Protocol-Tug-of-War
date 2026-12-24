import { t } from '../../shared/i18n.js';

// A deployed unit's slot is a player seat. Only the card definition owns
// the operator skill number. Enemy casters can have skills but no charId.
export function operatorSkill(def) {
  if (!def?.charId || !Number.isInteger(def.slot) || def.slot < 1) return null;
  return { slot: def.slot, icon: '/assets/skill/skchr_' + def.charId.split('_').at(-1) + '_' + def.slot + '.png' };
}

// Nominal SP timings in the unit details. A normal cycle includes the active
// window. Recruits, channels and charge timers have independent recovery clocks.
export function skillFacts(s) {
  const facts = [];
  const once = s.type === 'bind' || s.type === 'nearl2';
  const initial = s.initialSp ?? 0;
  if (s.reactive) facts.push(t('受击触发'));
  if (s.charges) facts.push(t('{n} 次充能', { n: s.charges }));
  if (s.attackCost && s.type !== 'phenxi') {
    facts.push(t('初动 {n} 次攻击', { n: Math.max(0, s.attackCost - initial) }));
  } else {
    const wait = s.type === 'phenxi' ? 3 : s.initialSp == null ? 0 : Math.max(0, s.cooldown / 10 - initial);
    facts.push(t('初动 {n} 秒', { n: wait }));
  }
  if (s.veilTicks) facts.push(t('持续 {n} 秒', { n: s.veilTicks / 10 }));
  else if (s.active > 0 && !s.ammo && !s.permanent) facts.push(t('持续 {n} 秒', { n: s.active / 10 }));
  if (once) facts.push(t('每次出场一次'));
  else if (s.attackCost) facts.push(t('回转 {n} 次攻击', { n: s.attackCost }));
  else if (!s.permanent) {
    const separate = s.recruit || s.channelled || s.charges || ['veil', 'oni', 'dawn', 'calcification'].includes(s.type);
    const recovery = Math.max(0, s.cooldown - (separate ? 0 : s.active));
    facts.push(t('回转 {n} 秒', { n: recovery / 10 }));
  }
  return facts.join(' · ');
}
