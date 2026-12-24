import { t, N_ } from '../../shared/i18n.js';
import { battleText } from '../../shared/rb_abilityText.js';

const traits = {
  stealth: N_('隐匿'),
  berserk: N_('狂暴'),
  splash: N_('溅射'),
  deathBoom: N_('自爆'),
  multiTarget: N_('多目标'),
  armorAura: N_('护甲光环'),
  trueDamage: N_('真伤'),
  slowOnHit: N_('减速'),
  stunOnHit: N_('晕眩'),
  heal: N_('治疗'),
  summonMinion: N_('召唤'),
  hasPhase2: N_('复活'),
};

export function unitAbility(d) {
  const description = d.golem ? t('仅攻击敌方建筑。无法接受治疗或再生，阵亡后不会复活。') : battleText(d);
  if (d.family === '1603' && d.adapted?.skills?.SummonKingdom) {
    return description + ' ' + t('首次接敌 {n} 秒后可展开国度。', { n:d.adapted.skills.SummonKingdom.first/10 });
  }
  return description || [
    ...(d.traits || []).filter((x) => traits[x]).map((x) => t(traits[x])),
    d.siegeTag ? t('攻城') : '', d.burst ? t('强击') : '',
  ].filter(Boolean).join(' / ') || t('常规攻击');
}
