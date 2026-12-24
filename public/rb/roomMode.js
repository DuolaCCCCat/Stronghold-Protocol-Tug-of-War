import { t } from '../../shared/i18n.js';
import { STANDARD, THREE_LANE, FRONTLINE } from '../../shared/rb_threeLane.js';

export function modeName(variant) {
  if (variant === STANDARD) return t('标准');
  if (variant === THREE_LANE) return t('三路实验');
  if (variant === FRONTLINE) return t('前线');
  return variant == null ? t('休闲') : t('游戏模式');
}

export function roomMode({ variant, teamLimit, teamSize, mode }) {
  const n = variant === STANDARD ? 2 : teamLimit ?? teamSize;
  const size = n ? n + 'V' + n : mode?.toUpperCase();
  return [modeName(variant), size].filter(Boolean).join(' ');
}
