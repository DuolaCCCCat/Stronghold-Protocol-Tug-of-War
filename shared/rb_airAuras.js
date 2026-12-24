import { t } from './i18n.js';

// The build, in-match details and enemy catalog share the same calibrated radii.
export function airAuraText({ family, auraRange: r, physicalAura }) {
  if (!r) return '';
  if (physicalAura)
    return t('不攻击。半径 {r} 格内的其他友军受到的物理伤害降低 {n}%，多个御4的效果不叠加。', {
      r, n: Math.round(100 * physicalAura),
    });
  if (family === '1355')
    return t('不攻击。半径 {r} 格内的其他友军法抗 +30，护障和护障·P 的效果不叠加。', { r });
  if (family === '1042')
    return t('不攻击。半径 {r} 格内的敌军攻击速度降低 50 点。', { r });
  if (family === '1430')
    return t('不攻击。替半径 {r} 格内的友方地面单位承担 95% 的伤害，自身受到等量真实伤害。', { r });
  return '';
}
