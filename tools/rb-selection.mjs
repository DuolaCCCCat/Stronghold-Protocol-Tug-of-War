import { vortexText, snowText, tideText, harvestText, mantraText, calcificationName, calcificationText, oxiText } from '../shared/rb_abilityText.js';
import { roleFor } from '../shared/rb_roles.js';

// Reviewed 2v2 variants. Times are 10 Hz ticks. Clip lengths come from the actual skeleton.
const skill = (
  type,
  name,
  hint,
  color,
  clip,
  begin,
  end,
  active,
  cooldown,
  interval,
  targets,
  scale,
  options = {},
) => ({
  type,
  name,
  hint,
  color,
  clip,
  begin,
  end,
  active,
  cooldown,
  interval,
  targets,
  scale,
  mobile: false,
  ...options,
});
export const selection = {
  enemy_1255_lybgpa_2: [
    2,
    1.6,
    skill(
      'punch',
      '超负载',
      '锁定近身目标连续攻击并眩晕',
      0xffbc64,
      'Skill_Loop',
      'Skill_Begin',
      'Skill_End',
      100,
      300,
      5,
      1,
      0.5,
      { idle: 'Skill_Idle' },
    ),
  ],
  hsgma2: [
    1.6,
    1.52,
    skill(
      'oni',
      '地狱变相',
      '生命上限 +100%，攻击力 +230%，最多对 3 名敌人二连击。首次受到致命伤时进入「我执」，锁血 11 秒，期间无法接受治疗并改为四连击，结束后阵亡。',
      0xff6246,
      'Skill_3_Loop_A',
      'Skill_3_Begin',
      'Skill_3_End',
      320,
      450,
      16,
      3,
      3.3,
      { idle: 'Skill_3_Idle', alternate: 'Skill_3_Loop_B', lastStand: 'Skill_3_Loop_C', mobile: true },
    ),
  ],
  shu: [
    1.2,
    1.55,
    skill(
      'harvest',
      '离离枯荣',
      harvestText,
      0xd5ee80,
      'Skill_3_Attack_1',
      'Skill_3_Begin',
      'Skill_3_End',
      300,
      750,
      12,
      1,
      1.5,
      { mobile: true, idle: 'Skill_3_Idle', healingBonus: 1.3 },
    ),
  ],
  mantra: [
    1.6,
    2.16,
    skill(
      'palsy',
      '无言为真',
      mantraText,
      0xb1a1ff,
      'Skill_3_Loop',
      'Skill_3_Begin',
      'Skill_3_End',
      400,
      800,
      16,
      2,
      3.75,
      { mobile: true, idle: 'Skill_3_Idle', radius: 7 },
    ),
  ],
  demkni: [
    1.2,
    1.2,
    skill(
      'calcification',
      calcificationName,
      calcificationText,
      0x94ffcb,
      'Skill_Loop',
      'Skill_Begin',
      'Skill_End',
      300,
      800,
      10,
      0,
      0.35,
      { aura: true, mobile: true, radius: 3 },
    ),
  ],
  clemnt: [
    1.2,
    2.1,
    skill(
      'surge',
      '风暴潮',
      '攻速翻倍，250% 物理溅射。放逐舱携带总重量不超过 8 的地面单位前进 3 格，漩涡减速 70%，每秒造成 200 侵蚀和 300% 物伤。',
      0x56cfff,
      'Skill_2_Loop',
      'Skill_2_Begin',
      'Skill_2_End',
      160,
      360,
      6,
      6,
      2.5,
      { mobile: true, idle: 'Skill_2_Idle' },
    ),
  ],
  oxi: [
    1.2,
    1.36,
    skill(
      'reprisal',
      '阂断骤雪',
      oxiText,
      0xff573b,
      'Skill_2_Cambat',
      null,
      null,
      14,
      70,
      14,
      0,
      3,
      { reactive: true, charges: 5 },
    ),
  ],
  svash2: [
    1.2,
    1.33,
    skill(
      'front',
      '御敌的锋锐',
      '两次充能，斩击前方六名敌人，造成 380% 物理伤害，施加寒冷并揭隐 6 秒。',
      0x90dcff,
      'Skill_2',
      null,
      null,
      14,
      170,
      14,
      6,
      3.8,
      { charges: 2 },
    ),
  ],
  wisdel: [
    2.1,
    2.15,
    skill(
      'dawn',
      '爆裂黎明',
      '召唤两名魂灵之影协击，最多保留三名。六发爆破，每发对半径 2.4 格内所有敌人造成攻击力 616% 的物理伤害。',
      0xff7758,
      'Skill_3_Loop',
      'Skill_3_Begin',
      'Skill_3_End',
      300,
      500,
      42,
      null, // [ASSUMED] No target cap or secondary damage falloff.
      6.16,
      { radius: 2.4 },
    ),
  ],
  logos: [
    1.6,
    2.65,
    skill(
      'logos',
      '延异视阈',
      '射程增加 1 格，同时攻击三个目标，造成 325% 法术伤害。范围内敌方飞行弹道降至 5% 速度，结束时清除。',
      0x89cfff,
      'Skill_3_Attack',
      'Skill_3_Begin',
      'Skill_3_End',
      300,
      750,
      16,
      3,
      3.25,
      { mobile: true, idle: 'Skill_3_Idle' },
    ),
  ],
  thorn2: [
    1.5,
    2.25,
    skill(
      'tide',
      '解构涌潮',
      tideText,
      0xe2e66c,
      'Skill_2',
      null,
      null,
      15,
      200,
      15,
      6,
      0.48,
      { charges: 2 },
    ),
  ],
  sbell2: [
    2,
    1.55,
    skill(
      'snow',
      '霜涛覆岭',
      snowText,
      0x9fe7ff,
      'Skill_2_Attack',
      'Skill_2_Begin',
      null,
      0,
      0,
      20,
      1,
      1.38,
      { mobile: true, permanent: true, idle: 'Skill_2_Idle' },
    ),
  ],
  glady: [
    1.8,
    1.45,
    skill(
      'vortex',
      '缺水的碎漩狂舞',
      vortexText,
      0x36cedf,
      'Skill_3_Loop',
      'Skill_3_Begin',
      'Skill_3_End',
      80,
      430,
      15,
      6,
      1.3,
      { intro: ['Skill_3_Startup', 'Skill_3_Chant'] },
    ),
  ],
  kalts2: [
    3,
    1.7,
    skill(
      'refusal',
      '保护性拒止',
      '十发医疗单元，范围真伤、停顿与治疗',
      0x76ffca,
      'Skill_2_Attack',
      'Skill_2_Begin',
      'Skill_2_End',
      300,
      480,
      30,
      5,
      1.22,
      { idle: 'Skill_2_Idle' },
    ),
  ],
  rosmon: [
    2.1,
    1.4,
    skill('mind', '思维膨大', '地面余震并追加法术伤害', 0xccccff, 'Attack_B', null, null, 21, 84, 21, 4, 1.4),
  ],
  amgoat: [
    1.2,
    1.36,
    skill(
      'ignite',
      '点燃',
      '三次充能，半径两格爆炸并降低法抗',
      0xff9546,
      'Attack',
      null,
      null,
      12,
      65,
      12,
      6,
      2.4,
      { charges: 3 },
    ),
  ],
  agoat2: [
    1.4,
    1.25,
    skill(
      'veil', '云霭荫佑', '立即治疗范围内所有友军并恢复元素损伤，生成共享元素损伤屏障。',
      0xffc2de, 'Skill_2', null, null, 1, 200, 14, null, 1, { aura: true },
    ),
  ],
  enemy_1505_frstar: [
    3.7,
    1.55,
    skill(
      'frost',
      '冰环',
      '范围寒冷与冻结，倒下后复起一次',
      0xb4e8ff,
      'Skill_1',
      null,
      null,
      30,
      180,
      30,
      5,
      1.1,
    ),
    ['slowOnHit', 'hasPhase2'],
  ],
  enemy_1022_dmage: [
    2,
    1.26,
    skill(
      'bind',
      '束缚术',
      '持续束缚单体并造成法伤',
      0xc371ff,
      'Skill_Loop',
      'Skill_Begin',
      'Skill_End',
      40,
      170,
      10,
      1,
      0.65,
    ),
    [],
  ],
};

selection.enemy_1022_dmage_2 = selection.enemy_1022_dmage;
export function configure(u, meta, target) {
  if (u.reserve) return;
  const key = u.charId?.split('_').at(-1) || u.id;
  if (!Object.hasOwn(selection, key)) return;
  const [bat, cost, s, traits] = selection[key];
  const budget = (u.role ?? roleFor(u)) === '治疗' ? target.healerDps ?? target.dps : target.dps;
  const length = (name) => {
    if (!name) return 0;
    const duration = meta.durations[name];
    if (!duration) throw Error(u.name + ' missing clip ' + name);
    return Math.ceil(duration * 10);
  };
  const intro = [s.begin, ...(s.intro || [])].filter(Boolean).map((clip) => ({ clip, ticks: length(clip) }));
  length(s.idle);
  const casting = {
    ...s,
    intro,
    windup: intro.reduce((n, p) => n + p.ticks, 0),
    tail: length(s.end),
    cycle: length(s.clip),
  };
  Object.assign(u, {
    casting,
    bat,
    atk: Math.round((budget * bat) / cost),
    hp: Math.round(target.hp * (u.roleGroup === 'TANK' ? 1.07 : 0.87)),
    traits: traits || [],
    burst: null,
    reviewed: true,
    implTier: 'S2_CUSTOM',
    siegeTag: false,
  });
  if (key === 'wisdel') {
    u.ignoreDefPct = 0.35;
    casting.cycle = casting.interval;
  }
  if (key === 'rosmon') {
    u.targetMask = 'GROUND';
    u.traits = ['splash'];
  }
  if (key === 'glady') u.range = 2;
  if (['shu', 'hsgma2', 'demkni', 'oxi', 'clemnt', 'svash2'].includes(key))
    u.range = key === 'svash2' ? 1.85 : 1.05;
  if (key === 'hsgma2') {
    u.slot = 3;
    length(s.alternate);
    length(s.lastStand);
  }
  if (key === 'shu') length('Skill_3_Attack_2');
  if (key === 'oxi') length('Skill_2_Attack');
  if (key === 'demkni') u.slot = 3;
  if (['front', 'reprisal', 'tide'].includes(s.type)) casting.active = casting.cycle;
  if (key === 'agoat2') {
    u.slot = 2;
    casting.active = casting.cycle;
    u.healOnly = true;
    u.traits = ['heal'];
    u.healCount = 1;
  }
}
