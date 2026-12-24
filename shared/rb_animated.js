import { N_, t } from './i18n.js';

// Keep the generated Chinese descriptions readable outside the web client.
export const animatedLoss = N_('每秒流失最大受击次数的 20%。');
export const animatedFamilyLoss = N_('阵亡后生成的化物每秒流失最大受击次数的 20%。');

export function summonedUnits(unit) {
  return [unit.brood, unit.bossData?.token, unit.engine?.child, ...(unit.reinforcements ?? [])].filter(Boolean);
}

export function localizeAnimated(text) {
  for (const suffix of [animatedLoss, animatedFamilyLoss]) {
    if (text?.endsWith(suffix)) return text.slice(0, -suffix.length) + t(suffix);
  }
  return text;
}
