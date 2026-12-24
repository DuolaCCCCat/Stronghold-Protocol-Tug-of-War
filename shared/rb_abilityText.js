import { seventh } from './rb_seventh.js';
import { sixth } from './rb_sixth.js';
import { N_, t } from './i18n.js';
import { airAuraText } from './rb_airAuras.js';
import { localizeAnimated } from './rb_animated.js';

// Use the same descriptions for generated records, the catalog and the HUD.
export const openingText = {
  designer: N_('正面物理与法术伤害降低 35%。每秒对接触的一个地面敌人造成攻击力 15% 的神经损伤。'),
  round: N_('不攻击。走到前排并面向 5 格内对手较多的一侧，正面物理和法术伤害降低 45%。'),
  torturer: N_('5 格内每有一个敌方或友方单位阵亡，自身恢复 8% 最大生命，攻击力提高 6%，最多叠加 10 层。阵亡后生成两枚血珀。战场没有唤血祭坛。'),
  diver: N_('免疫水蚀，深水中获得攻击力强化和隐匿。本地图无深水。'),
  shooter: N_('同时攻击三个目标，附带少量神经损伤。走廊没有溟痕。'),
  vole: N_('在污染区域内隐匿。走廊没有阻流阀。'),
  pack: N_('地面近战，物理攻击间隔 5 秒。当前地图没有稳固锁链，不会触发摔倒、眩晕和范围伤害。'),
  chimera: N_('进入污染区域后，攻击转为法术，周期性伤害周围敌人并降低技力恢复速度。'),
  blade: N_('近身后旋斩穿过前排，突击敌方后排。玉双剑在 5 格内时持续更久。'),
  beastBlast: N_('异常状态持续时间缩短 80%，行进时减伤 90%，接敌或停止时减伤 35%。每 2.5 秒践踏周围 1.6 格，接敌时额外重击。半血以下攻速不变，攻击力提高 50%，移速翻倍。阵亡时对周围 5.5 格内的对手造成 380% 物理伤害，己方所有部队保留。'),
  bomber: N_('嘲讽 −1，持续飞行，不普攻。飞抵敌军上方时投弹，对落点 1 格内的地面目标造成 200% 物理伤害，冷却 2.5 秒。'),
  swordsman: N_('出场即开始强化。每 6 秒消耗 1 发弹药，永久提升 20% 攻击力与移动速度，最多 5 次。'),
  eliteSword: N_('出场即开始强化。7 发弹药，每 6 秒消耗一发，永久提升攻击与移动速度，最多 15 层。'),
  faust: N_('首次接敌时无敌 3 秒，定期发射双倍物理弩箭。走廊没有隐藏弩炮台。'),
  bolt: N_('首次接敌时无敌 3 秒，每 18 秒发射三倍法术弩箭。'),
  nazg: N_('攻击命中周围 1.3 格内所有可选目标。自身位于污染区域时，额外命中 5 格内同样位于污染区域的敌人。'),
  arrows: N_('高嘲讽，首次接敌时免伤免控 3 秒，物法减伤 15%。自身 5 格内敌军防御降低 20%。受伤后在自身 5 格内降下真伤箭雨，持续 7 秒，不刷新，结束后冷却 6 秒。'),
  hunter: N_('首次受到 8 格内敌兵造成的伤害时，闪现至其身旁并对该目标反击一次，造成攻击力 180% 的物理伤害。'),
  assistant: N_('首次接敌 2 秒后召唤，此后每 4 秒生成失控的修理小助手。'),
  beast: N_('首次接敌时获得护盾，受到伤害降低 50%，攻速 +100，固有嘲讽 1。'),
  spin: N_('首次接敌 6 秒后进入漩涡形态，停止普攻，每秒对半径 1 格内地面单位造成 120% 物理伤害。受到强制位移后中断。'),
  rat: N_('首次接敌时获得法术屏障，持有时提升防御。半血以下伤害提高 50%。唱沙锁定最大生命最高者，打击十字区域。沙狱锁定最大生命最低者，令其及周围目标攻击力降低 70%，持续 15 秒并每秒受到法术伤害。'),
  seeds: N_('飞行。出场时立即召唤 3 个枯朽之种，随后每 7.5 秒召唤一批，接近目标后冲击并消失，单个造成使徒攻击力 60% 的物理伤害。'),
  salvo: N_('首次接敌后准备 5 秒，之后每 10 秒发射 3 枚飞弹，各对落点 1.1 格内造成 70% 物理伤害。当前地图没有指挥官指令。'),
};
const openingLabels = new Set(Object.values(openingText));
export const armorText = N_('首次接敌 0.5 秒后锁定 5 格内生命最高者，向锁定点附近齐射 5 次。每 16 秒重新锁定，无目标时等待。物法减伤 20%，远程普攻伤害降低，定期三连击。');
export const standardArmorText = N_('首次接敌 0.5 秒后锁定 5 格内生命最高者，向锁定点附近连射 5 发。目标区清空时重新瞄准，范围内无敌人则提前收炮。每 16 秒重新锁定。物法减伤 20%，远程普攻伤害降低，定期三连击。');
export const vortexText = N_('每秒回复 3.5% 最大生命，物法减伤 18%。束缚目标，每 1.5 秒造成 130% 法伤，牵引最多六名地面敌人，结束时拉向自身。');
export const snowText = N_('攻击造成 127% 法术伤害，积雪最多扩散至 2.6 格，叠至五层冻结地面敌人。受击使攻击者寒冷 2 秒。首次受致命伤时回满生命，自身冻结 2 秒，射界内敌人冻结 4 秒。');
export const dukeText = N_('血雾减速并持续增伤。首次倒下对 5 格内目标引发四次血涌，以 55% 生命复起。复起后获得减伤，每秒为 3 格内友军回复 3.5% 最大生命，攻击附加坏血。');
export const knightText = N_('受伤时使 5 格内来源寒冷，半血后增强。攻击冻结目标增伤。首次倒下后以 75% 生命上马，受到的物理和法术伤害降低 25%。向 5 格内地面敌人冲锋，造成 150% 物理伤害并眩晕 1 秒。');
export const cadejoText = N_('每 5 秒向前闪现最多 9 格。优先突袭 6 格内可见地面坦克，冷却 40 秒。沿途 1.5 格内造成 96% 法伤，攻速 −70 持续 10 秒。突袭落地后 2.8 秒物法减伤 40%。痛吼由射程内敌人分摊，无目标则震晕 5 格内敌人。倒下后留下猎犬和痛楚化身。');
export const tideText = N_('投出的炼金区独立移动并扩大 15 秒，施法者阵亡后仍生效。每秒造成 180% 法术伤害，减疗 50%，友军回复投掷时攻击力的 18%。');
export const harvestText = N_('攻击力 +50%，物法减伤 16%。受伤时可主动开技。每 0.7 秒治疗 4 格内一人，回复攻击力的 225%。治疗范围内距当前目标 1.5 格内的地面友军每秒回复 85 生命，减伤 5%。目标周围 1.5 格内有地面敌人时，治疗范围内友军攻击力 +25%、攻速 +25。');
export const mantraText = N_('7 格内揭隐并保持远程站位。普攻对两个目标造成 375% 法术伤害，各附加 2 层麻痹。自身或附近干员每次开技也对范围内敌人施加 2 层麻痹，次数不限。溢出触发 185% 元素跳跃。');
export const calcificationName = N_('钙质化');
export const calcificationText = N_('可移动施放，期间停止普攻。每秒治疗自身和 3 格内友军，回复攻击力的 35%，其他受疗干员回复 1 点技力。范围内敌人移速降低 60%，受到的法术伤害提高 55%。');
export const tombText = N_('6 格内敌军攻击和防御减半。首次接敌及此后每 12 秒获得最大生命 100% 的屏障。');
export const oxiText = N_('受击时对 5 格内来源反击 300% 范围法伤，获得 90% 衰减庇护，回复伤害的 5%。5 秒内攻防 +60%，至多五层。灼燃爆发留下的足迹每 0.3 秒造成 75% 法术伤害。');
export const dragonText = N_('烈焚灼息每秒造成 50% 攻击力的真实伤害，每 10 秒增加 10% 攻击力，最多增加三次。半血后提升双防并加快施放。');
export const coronaText = N_('烈焚灼息每秒造成 50% 攻击力的真实伤害，每 10 秒增加 10% 攻击力，最多增加三次。半血后提升双防并加快施放。日冕灼烧周围敌人。');
export const seaText = N_('普攻同时治疗三名友军。泪滴每 3 秒充能，半血狂暴并追加两枚。满能量变身，攻击三人并造成真实伤害。回到第一形态后 10 秒内无法再次变身。');
export const standardSeaText = N_('普攻同时治疗三名友军并充能 30。泪滴每 3 秒充能，半血狂暴并追加两枚。满 60 能量变身，对三人造成真实伤害。退回第一形态后无敌 5 秒，距退回满 8 秒方可再次变身。');
export const shardText = N_('近地悬浮，降低范围内敌人攻速。三连射可集中命中，复起后扩大范围并改为五连射。每发造成 50% 物理伤害和 25% 侵蚀损伤。侵蚀爆发造成 1200 点基础伤害。');
export const shadowText = N_('每颗储能减免 15% 物法伤害，至多三颗，攻击时齐射。两次复起分别回复 35%、25% 生命，扰动或封印 5 格内敌人。附近每名敌军阵亡使末次复起额外回复 2.5%，最多 10%。复起后攻击附带凋亡。');
export const apprenticeText = N_('隐匿，蓄力 3 秒时显形，对目标周围 2.2 格造成 250% 法术伤害。');
export const vivianaText = N_('隐匿，蓄力 2 秒时显形。换目标不重置蓄力，结束时对当前目标周围 2.5 格造成 325% 法术伤害。无目标时在原落点释放，眩晕或冻结会打断蓄力。');
export const centurionText = N_('同时攻击三人，按实扣伤害的 150% 恢复生命。');
export const noviceText = N_('阵亡时摔碎水罐，为周围 1.2 格内的每名存活友军回复相当于攻击力 500% 的生命。地图无喷泉水池。');
export const bodyText = N_('未接敌时双闪避 50%，接敌后积攒宿傲强化攻击与敛傲。首次接敌 20 秒后在射程内目标处召唤身形，冷却 54 秒。身形最多存续 30 秒，在 5 格内保护本体免伤。');
export const wolfText = N_('第一形态减伤 30%，溶血骇惧使目标持续失血，受到足够伤害时解除。重生和无敌期间无法被选为攻击目标。重生后远程双击，降低周围敌人攻速。');
export const shellText = (r) => t('飞行单位。锁定落点，3 秒后对中心距落点不超过 {r} 格的敌人造成物理伤害。', { r });

export const icedText = N_('飞行。投掷冰爆弹，造成范围法术伤害并施加寒冷。投弹后继续飞行，10 秒后补充一枚，不进行普通攻击。');
export const bomberText = N_('飞行。目标进入射程时立即投弹，对目标及周围八格造成物理伤害。投弹后加速飞行，10 秒后补充一枚，不进行普通攻击。');

export function battleText(u) {
  const text = u.abilityText ?? u.text;
  if (openingLabels.has(text)) return t(text);
  if (text?.startsWith(openingText.rat)) {
    const shield = text.match(/屏障 (\d+) 点。$/);
    if (shield) return t(openingText.rat) + ' ' + t('屏障 {n} 点。', { n: shield[1] });
  }
  if (text === '普通攻击最多命中 3 个目标。' + openingText.salvo)
    return t('普通攻击最多命中 3 个目标。') + ' ' + t(openingText.salvo);
  if (u.laneEffect || u.seventh || seventh[u.unitId ?? u.id] || u.family === '1350' || sixth[u.unitId ?? u.id] || u.sixth) return t(text);
  if ([icedText, armorText, standardArmorText, dukeText, knightText, cadejoText, apprenticeText, vivianaText, centurionText, noviceText, bodyText, wolfText,
    dragonText, coronaText, seaText, standardSeaText, shardText, shadowText, tombText].includes(text))
    return t(text);
  const radius = u.native?.shellRadius ?? u.shellRadius;
  if (radius != null) return shellText(radius);
  return airAuraText(u) || localizeAnimated(text);
}
