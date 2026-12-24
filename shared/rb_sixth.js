import { N_ } from './i18n.js';

// [ASSUMED] Only the Left-handed Knight had no nomination tier. Revival and
// suppression warrant IV. Columns: tier, role, attack FX, ATK divisor, HP, kit.
export const sixth = {
  enemy_1104_lfkght_3: [4, '输出', 'mind', 1.25, 0.72, N_('压制 6 格内攻击最高的三人，攻击减半。首次倒下 5 秒后重生，重生后物法减伤 25%。')],
  enemy_1222_dpvt: [1, '突击', 'slash', 1.1, 0.85, N_('倒下后留下大君之触。')],
  enemy_1224_dsuply_2: [3, '输出', 'grenade', 1.15, 1, N_('5 格内重生造物攻击提升 10%，攻击附带凋亡损伤。')],
  enemy_1222_dpvt_2: [2, '突击', 'slash', 1.1, 0.85, N_('倒下后留下仁慈之触。')],
  enemy_1225_dkmage_2: [4, '输出', 'lightning', 1.95, 0.82, N_('法术连锁最多 6 人，逐跳衰减 15%，附带凋亡损伤。倒下后留下慷慨之赐。')],
  enemy_1225_dkmage: [3, '输出', 'lightning', 1.95, 0.82, N_('法术连锁最多 4 人，逐跳衰减 15%，附带凋亡损伤。倒下后留下大君之赐。')],
  enemy_1229_darmy_2: [2, '突击', 'cleave', 1.12, 1, N_('攻击附带 37% 凋亡损伤。')],
  enemy_1309_mhboar_2: [4, '突击', 'bite', 1.3, 1, N_('奔跑蓄速，冲撞与接敌首击随速度增伤。')],
  enemy_1388_wingnt: [2, '突击', 'iceSpike', 1.15, 1, N_('首击投出十字溅射雪球，之后切换近战。')],
  enemy_10163_mnctur_2: [3, '坦克', 'charge', 1.2, 1, N_('向前冲锋，碰撞造成双倍物理伤害。')],
  enemy_1362_dfat_2: [3, '突击', 'smash', 1.35, 0.85, N_('每三击眩晕周围敌人，倒下后留下慷慨之赐。')],
  enemy_1363_spnshd_2: [4, '坦克', 'shield', 1, 0.95, N_('高嘲讽，受击降低攻击者攻速，倒下留下两枚血珀。')],
  enemy_1385_winbom: [2, '输出', 'frost', 1.25, 0.95, N_('倒下时爆炸，对附近双方造成法术伤害与寒冷。')],
  enemy_1437_dsfull: [2, '坦克', 'claw', 1, 0.85, N_('倒下时随机释放一只加速的子体。')],
  enemy_1132_sarchn: [1, '突击', 'bite', 1.1, 0.8, N_('倒下后分裂为三个畸变赘生物。')],
  enemy_1132_sarchn_2: [2, '突击', 'bite', 1.1, 0.8, N_('倒下后分裂为三个畸变恶性瘤。')],
  enemy_1103_wdkght_2: [4, '坦克', 'cleave', 1.5, 1, N_('附近友军倒下时攻击和攻速提升，最多 10 层。')],
  enemy_1191_krgrg_2: [2, '突击', 'frost', 1.2, 1, N_('倒下时爆炸，对附近双方造成法术伤害与寒冷。')],
  enemy_1191_krgrg: [1, '突击', 'frost', 1.2, 1, N_('倒下时爆炸，对附近双方造成法术伤害与寒冷。')],
  enemy_1203_sfhu_2: [3, '输出', 'steamShard', 1.3, 1, N_('倒下时爆炸并降低攻速，生成四个彩瓷茶器。')],
  enemy_1207_sfji_2: [4, '突击', 'thrust', 1.35, 1, N_('前四次攻击各消耗一把断刃，造成 250% 物理伤害。倒下后余刃化为铁矛头，至少一个。')],
  enemy_1195_sfyin_2: [2, '突击', 'smash', 1, 1, N_('倒下后生成两个红木瑞印。')],
  enemy_1375_ltnclr: [2, '坦克', 'soundWave', 1.18, 1, N_('未接敌时蓄力，强化下一击。')],
  enemy_1361_dthrow: [2, '输出', 'lob', 1.25, 0.86, N_('炮弹延迟 4 秒爆炸，倒下后留下大君之触。')],
  enemy_1409_bdguad_2: [3, '输出', 'grenade', 1.2, 0.88, N_('沿直线连发两枚爆破弹，未接敌时物法减伤 40%。')],
  enemy_2032_syboy2: [4, '坦克', 'smash', 1.38, 1, N_('每攻击三次或受击五次召唤一个塑路者分形。')],
  enemy_2139_shdbj2: [4, '输出', 'sniper', 1.5, 0.92, N_('烟雾令双方隐匿，自身看穿烟雾。照明弹破隐并造成群伤，接敌后闪至目标身后。')],
  enemy_8010_mcnist_3: [5, '坦克', 'droneBeam', 1.85, 0.65, N_('首次接敌及联动时召唤或召回一只「结构性原理」，6.5 格内联动护盾和聚焦轰炸。失去搭档后涅槃，向附近高阻挡目标发动十字法术轰击。')],
  enemy_1059_buster_2: [3, '突击', 'smash', 1.1, 1, N_('优先攻击附近建筑，对建筑造成 180% 伤害。')],
  enemy_1075_dmgswd: [2, '突击', 'fireSlash', 1, 1, N_('随队前进，近战造成法术伤害。首次受伤后移动速度翻倍。')],
  enemy_1093_ccsbr: [1, '突击', 'slash', 1, 1, N_('接敌时防御提升。')],
  enemy_1094_ccspm: [1, '输出', 'spear', 1, 1, N_('投掷长矛，造成远程物理伤害。')],
  enemy_1095_ccripr_2: [2, '突击', 'claw', 1, 1, N_('每次命中使目标防御降低 15 点。')],
  enemy_1110_uamord_2: [2, '输出', 'arcBlast', 1, 1, N_('远程攻击造成法术伤害。')],
  enemy_1187_krghd: [1, '突击', 'bite', 1, 1, N_('抵抗使控制时间减半。')],
  enemy_1240_ltgint: [2, '坦克', 'punch', 1, 1, N_('重型近战，优先冲击前排坦克。')],
  enemy_1279_sgbdg: [2, '坦克', 'smash', 1, 1, N_('高嘲讽，倒下时为 5 格内友方弩手积累 80 点血债。')],
  enemy_1377_ltnclo_2: [3, '坦克', 'soundWave', 1.28, 0.9, N_('高嘲讽，沉郁变奏期间获得反伤护盾并提升攻击。')],
  enemy_1394_dhzts_2: [3, '输出', 'shadow', 1.15, 0.72, N_('首次倒下后吸收附近污染重生，增加防御并附加法术伤害。')],
  enemy_5511_bigfish: [3, '坦克', 'bite', 1.45, 1, N_('周期性暴走，移速与攻速大幅提升后逐渐恢复。')],
  enemy_7023_gatbb: [3, '输出', 'seed', 1, 0.78, N_('未接敌时受到的伤害降低 50%。')],
  enemy_1603_hlystp2: [5, '输出', 'shadow', 1.8, 1, N_('播撒法术伤害，召唤 3 只向前飞行的惘核，展开持续 14 秒的 4×4 格国度。域内敌人攻击速度降低 50，首次低于半血时对附近域内敌人造成 300% 法术伤害。')],
  enemy_2125_dylnpp: [3, '坦克', 'arcBlast', 0.8, 0.85, N_('近地悬浮，不普攻。每受击 2 次，对周围 3.5 格内敌人造成攻击力 50% 的法术伤害并眩晕 0.2 秒。')],
};

export const sixthPicks = Object.fromEntries(Object.entries(sixth).map(([id, row]) => [id, row.slice(2)]));

// Art aliases only. Preserve variant ID, portrait, stats and skill tables.
export const spineAlias = {
  enemy_1603_hlystp2: 'enemy_1603_hlystp',
  enemy_8010_mcnist_3: 'enemy_8010_mcnist',
  enemy_8011_mcndog_3: 'enemy_8011_mcndog',
};
