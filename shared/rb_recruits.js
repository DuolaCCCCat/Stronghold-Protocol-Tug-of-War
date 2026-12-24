import { veilText } from './rb_veil.js';
import { battleText } from './rb_abilityText.js';
import { N_, t } from './i18n.js';

export const recruitText = {
  acloon: {
    name: N_('炎佑'), skill: N_('祛恶之焰'),
    hint: N_('飞行追踪高仇恨目标，免疫元素损伤。4.5 格内同时法攻 3 人，每次伤害附加攻击力 20% 的灼燃损伤，1.5 格内敌人受到的元素伤害 +20%。首次接敌 15 秒后锁定目标，每秒对其周围 1 格造成 60% 法伤，最多 20 秒。失去目标或沉默时结束，冷却 15 秒。'),
  },
  blaze2: {
    name: N_('烛煌'), skill: N_('众恶的焚场'),
    hint: N_('首次接敌开火，攻击力 +115%，每 0.3 秒对半径 2.1 格造成群体法伤，自身不施加灼燃。对灼燃爆发中的目标额外造成 300% 元素伤害。每秒流失 3% 生命上限。弹药 25 发，敌人灼燃爆发时补充 2 发，打空后冷却 30 秒。'),
  },
  nearl2: {
    name: N_('耀骑士临光'), skill: N_('逐夜烁光'),
    hint: N_('首次接敌空降。3 格内无敌人时可闪至 5 格内地面目标身旁，间隔 3 秒。滞空 0.5 秒不可选中，落地刷新 27 秒强攻，攻击力 +160%，获得 4 层护盾，对周围 2.4 格造成 80% 真实伤害并眩晕 3 秒。攻击无视 23% 防御。'),
  },
  yu: {
    name: N_('余'), skill: N_('灶里乾坤'),
    hint: N_('首次接敌开启 15 秒，生命上限、攻击力和防御力 +110%。前方 1.5 格展开长 8.125 格的纵向火墙，随身移动，阵亡后原地持续。己方跨墙造成伤害时每段附加 100 点灼燃损伤，多道火墙不叠加。冷却 55 秒。'),
  },
  leizi2: {
    name: N_('司霆惊蛰'), skill: N_('天地通明'),
    hint: N_('常态飞行不普攻，仅在技能期间输出。行军时自然回复技力，初始 21/36。落地时对 6.5 格内地面敌人落雷并战栗 3 秒。24 秒内每 2.9 秒造成 300% 范围物伤，四向电流各行进 3 格，每 0.6 秒造成 70% 法伤，15% 概率战栗 3 秒。战栗时接战无法普攻。'),
  },
  monstr: {
    name: N_('Mon3tr'), skill: N_('策略：熔毁'),
    hint: N_('跃向 5 格内最近的地面敌人，变身 25 秒。额外减免 15% 远程物法伤害。攻击 3 人并造成真实伤害，每次攻击按变身攻击力的 25% 自疗，并在自身 3.5 格内链疗至多 3 名受伤友军。每跳最远 1.8 格，首人同量，后续每跳减少 25%。持续消耗生命，结束或遭受致命伤时返回。'),
  },
  huang: {
    name: N_('煌'), skill: N_('链锯延伸模块'),
    hint: N_('首次生命降至 25% 时回复 50% 最大生命，4 秒内生命不低于 50%。首次接敌后暖机 15 秒，永久提升 100% 攻击力和 35% 防御力，射程 +1，同时攻击最多 3 名地面敌人。'),
  },
  closur: {
    name: N_('可露希尔'), skill: N_('Q.E.D.'),
    hint: N_('射程由 6 格增至 8 格，快速射击造成 250% 物理伤害。每次命中施加迟缓，移动速度和攻击速度各降低 6%，持续 3 秒。同一来源叠加并刷新，最多 10 层（60%），不同来源取最强。每攻击 9 次多攻击 1 人，最多增加 6 人。'),
  },
  yato2: {
    name: N_('麒麟R夜刀'), skill: N_('空中回旋乱舞'),
    hint: N_('接敌时闪现到 5 格内目标身旁。落地后朝敌人最密集的方向回旋 2 至 7 格，沿途对地面和空中敌人造成 400% 物理伤害。起手至回旋结束不可被敌人选中。冷却 10 秒。'),
  },
  phenxi: {
    name: N_('菲亚梅塔'), skill: N_('“你须愧悔”'),
    hint: N_('首次接敌 3 秒后释放，之后每普攻 7 次释放。沿射线发射灼痕弹，射程末端爆炸造成 400% 物理伤害，随后沿途灼痕依次爆炸，每次造成 200% 物理伤害。'),
  },
  haruka: {
    name: N_('遥'), skill: N_('夏末游鳞'),
    hint: N_('常态只赋予浮泡，不治疗。技能持续 45 秒，回转 19 秒。技能期间每 0.6 秒同时治疗 7 格内的 2 人，攻击力 +55%，浮泡庇护翻倍。击破浮泡的附近敌人浮空 3 秒，每秒受到 80% 法术伤害。浮空时技能暂停，落地后继续。同一目标每 8 秒最多浮空一次，所有施术者共享。'),
  },
  aglna2: {
    name: N_('予愿安洁莉娜'), skill: N_('重力自定义'),
    hint: N_('起飞时射程由 5.5 格增至 7.5 格，掠过的地面敌人浮空 12 秒，空中敌人缚地。随后快速攻击最多 5 人，造成 265% 法术伤害。浮空时技能暂停，落地后继续。同一目标每 10 秒最多浮空一次，所有施术者共享。'),
  },
  ela: {
    name: N_('艾拉'), skill: N_('“博萨克风暴”'),
    hint: N_('向目标投掷雷鸣地雷，爆炸对 1.7 格内敌人造成范围物理伤害，停顿并施加 35% 脆弱，持续 7 秒。40 发强化射击优先攻击受影响目标。'),
  },
  mostma: {
    name: N_('莫斯提马'), skill: N_('序时之匙'),
    hint: N_('4 格内其他友方干员自然技力回复 +0.4/秒，同名不叠加。技能期间射程 5.5 格，范围内减速 66%。冲击波造成 270% 群体法伤，击退并短暂打断。'),
  },
};
export const tacticalFlame = N_('普攻射程 4.5 格。首次接敌 4 秒后锁定 4.5 格内敌人，每秒对其周围 1.5 格造成 90% 法伤并附加灼燃，最多 20 秒。冷却 4 秒。');
export const recruitName = (u) => u?.sword || u?.charId || u?.recruit || u?.seventh || u?.family === '9012' ? t(u.name) : u?.name;
export function recruitDescription(u) {
  const row = recruitText[u.casting?.type ?? u.recruit];
  return row && t(row.skill) + ' · ' + t(row.hint);
}

export function skillHint(s) {
  if (s.type==='yato2' && s.lockRange)
    return t('接敌时闪现到 {r} 格内目标身旁。落地后朝敌人最密集的方向回旋 2 至 {d} 格，沿途对地面和空中敌人造成 400% 物理伤害。起手至回旋结束不可被敌人选中。冷却 10 秒。', {
      r:s.lockRange, d:s.bb.max_dist,
    });
  if (s.type==='mostma' && s.waveRange)
    return t('4 格内其他友方干员自然技力回复 +0.4/秒，同名不叠加。技能期间射程 {r} 格，范围内减速 66%。冲击波造成 {pct}% 群体法伤，击退并短暂打断。', {
      r:s.waveRange, pct:Math.round(s.scale*100),
    });
  if (s.arcTargets) return baseHint(s) + ' ' +
    t('溢出时额外跳至 3 格内至多 {n} 人。麻痹不能连续跳过两次攻击。', { n:s.arcTargets });
  if (s.type==='tide' && s.maxRadius != null)
    return t('炼金区移动 15 秒，半径从 {r} 格扩大至 {max} 格，施法者阵亡后仍生效。每秒对范围内每名地面敌人造成 180% 法伤，减疗 50%，地面友军回复投掷时攻击力的 18%。', {
      r:s.bb.projectile_range, max:s.maxRadius,
    });
  if (s.siegeFactor) return baseHint(s) + ' ' +
    t('对防御塔和核心造成 {n}% 伤害。', { n: Math.round(100*s.siegeFactor) });
  if (s.type === 'aglna2' && s.bb?.buff_duration_levitate && s.bb.buff_duration_levitate !== 12)
    return t('起飞后射程增至 7.5 格，沿途地面敌人浮空 {n} 秒，空中敌人缚地。快速攻击最多 5 人，造成 265% 法术伤害。浮空暂停技能，同一目标每 10 秒最多浮空一次。', { n:s.bb.buff_duration_levitate });
  if (s.type === 'surge' && s.bb?.['attack@water_element'] && s.bb['attack@water_element'] !== 200)
    return t('攻速翻倍，250% 物理溅射，最多命中 {targets} 人。放逐舱携带总重量不超过 {mass} 的地面单位前进 3 格，漩涡减速 70%，每秒造成 {n} 侵蚀和 300% 物伤。', {
      targets:1+s.bb['attack@max_target'], mass:s.bb['attack@max_passenger_mass'], n:s.bb['attack@water_element'],
    });
  return baseHint(s);
}

function baseHint(s) {
  if (s.type === 'veil') return veilText(s);
  if (s.type === 'dawn') return t('普攻命中地面时对 0.9 格内地面敌人造成全额伤害，0.3 秒后原地余震造成 50% 伤害。召唤两名魂灵之影协击，最多保留三名。共 {n} 发，每发对半径 {r} 格内所有敌人造成攻击力 {pct}% 的物理伤害，对防御塔和基地的倍率乘 {ratio}%。', {
    n: s.ammo, r: s.radius, pct: s.scale * 100, ratio: Math.round((s.structureScale ?? 1) * 100),
  });
  if (s.type === 'oni') return t('生命上限 +100%，攻击力 +230%，最多对 3 名敌人二连击。首次受到致命伤时进入「我执」，锁血 11 秒，期间无法接受治疗并改为四连击，结束后阵亡。');
  if (s.hint) return t(s.hint);
  if (s.targets && s.interval) return t('每 {s} 秒攻击至多 {n} 个目标，持续 {duration} 秒。', {
    s: s.interval / 10, n: s.targets, duration: s.active / 10,
  });
  return t('常规攻击');
}

export function guideDescription(u) {
  const s = u.casting;
  if (s?.name) return t(s.name) + ' · ' + skillHint(s);
  if (s?.hint) return skillHint(s);
  return recruitDescription(u) || battleText(u) || t('常规攻击');
}
