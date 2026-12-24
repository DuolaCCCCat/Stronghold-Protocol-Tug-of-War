import { N_ } from './i18n.js';

// [ASSUMED] ID-specific output and HP costs, preserving the previous calibration sample.
const shield = N_('首次接敌后防御 +300、法抗 +35，持续 30 秒。');
export const triple = N_('常驻同时攻击至多 3 个目标，无需洋红蒸汽。');
export const seventh = {
  enemy_1002_nsabr: [1, '突击', 'slash', 1, 1, N_('近战物理攻击。')],
  enemy_1031_mrogue: [1, '突击', 'slash', 1, 1, N_('近战法术攻击。')],
  enemy_1038_lunmag_2: [2, '输出', 'mind', 1.35, 1, N_('同时攻击至多 2 个目标，造成法术伤害。')],
  enemy_1066_snbow: [1, '输出', 'crossbow', 1, 1, N_('对冻结目标造成 150% 伤害。')],
  enemy_1099_nbkght: [1, '突击', 'slash', 1, 1, N_('近战物理攻击。')],
  enemy_1104_lfkght_2: [3, '突击', 'mind', 1.1, 0.66, N_('压制 6 格内攻击最高的一人，攻击减半 25 秒。首次倒下 5 秒后重生。')],
  enemy_1143_merrpg: [2, '输出', 'grenade', 1.12, 1, N_('首发榴弹造成 200% 范围物理伤害，随后加速并转为近战。')],
  enemy_1193_krgbsk_2: [2, '坦克', 'smash', 1, 1, N_('抵抗，对冻结目标造成 200% 伤害。')],
  enemy_1344_ddlamb: [1, '突击', 'bite', 1, 1, N_('倒下时留下洋红蒸汽。')],
  enemy_1350_mgcshp_2: [3, '输出', 'steamShard', 1.65, 1, triple],
  enemy_10078_mprein_2: [3, '坦克', 'smash', 1.22, 1, N_('近战攻击造成溅射伤害。')],
  enemy_1101_plkght: [1, '输出', 'crossbow', 1.1, 0.85, shield],
  enemy_1101_plkght_2: [2, '输出', 'crossbow', 1.1, 0.85, shield],
  enemy_1101_plkght_3: [3, '输出', 'crossbow', 1.1, 0.85, N_('首次接敌后防御 +300、法抗 +35，持续 60 秒。')],
};

export const seventhNames = {
  enemy_1002_nsabr: N_('士兵'),
  enemy_10078_mprein_2: N_('活性源石巨像'),
  enemy_1031_mrogue: N_('法术近卫'),
  enemy_1038_lunmag_2: N_('特战术师组长'),
  enemy_1066_snbow: N_('雪怪狙击手'),
  enemy_1099_nbkght: N_('无名独立骑士'),
  enemy_1101_plkght: N_('呼啸骑士团学徒'),
  enemy_1101_plkght_2: N_('呼啸骑士团精锐'),
  enemy_1101_plkght_3: N_('“塑料”瑟奇亚克'),
  enemy_1104_lfkght_2: N_('锋盔骑士团精锐'),
  enemy_1143_merrpg: N_('反装甲步兵'),
  enemy_1193_krgbsk_2: N_('冰原狂战士队长'),
  enemy_1344_ddlamb: N_('温泉“淘气包”'),
  enemy_1350_mgcshp_2: N_('风情街“超新星术师”'),
};

// [ASSUMED] Field prerequisites with no equivalent tile in this lane.
export const laneEffects = {
  1350: triple,
  10043: N_('首次接敌时移速提升 200%，持续 1 秒。'),
  1376: N_('每第 3 击对周围 2.6 格内所有地面目标造成法术伤害。'),
  1422: N_('普通攻击常驻造成法术伤害。'),
};
