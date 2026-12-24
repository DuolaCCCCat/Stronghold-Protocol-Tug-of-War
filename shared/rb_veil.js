import { t } from './i18n.js';

export function veilText(s) {
  return t('立即治疗攻击范围内所有友军，回复攻击力 50% 的元素损伤。范围内友军共享相当于攻击力 {n} 倍的元素损伤屏障，持续 {s} 秒。', {
    n: s.veilScale, s: s.veilTicks / 10,
  });
}
