import { N_ } from './i18n.js';
import { salary } from './rb_threeLane.js';

// [ASSUMED] Standard 2v2 trial, all times in simulation ticks.
export const MAELSTROM_TICKS = 60;
export const FOCUS_TICKS = 80;
export const FOCUS_VULNERABILITY = .20;
export const focusVulnerable = (u, tick) => u.focusUntil > tick && !u.immuneDebuffs;
const skill = (action, name, hint, cost, r, delay = 19) => ({ action, name, hint, cost, r, delay });
const enemy = name => '/assets/local/rb/faces/enemy_' + name + '.png';
const operator = name => '/assets/char/avatar/char_' + name + '.png';
export const COMMANDERS = {
  faust: { id: 'faust', name: N_('浮士德'), face: '/assets/local/rb/commanders/faust.png', fallbackFace: enemy('1508_faust'), skills: [
    skill('arrow', N_('幻影紫箭'), N_('2.9 秒后狙击准星附近一名敌人，眩晕 2.5 秒。可落空。'), 20, .9, 29),
    skill('aim', N_('射程校准'), N_('拖到自己的 I 至 V 阶出战棋子，分支不限。接下来两波本体对兵普攻、普通治疗或纯辅助光环的范围增加 0.5 格。'), 30, 0, 0),
  ] },
  frost: { id: 'frost', name: N_('霜星'), face: '/assets/local/rb/commanders/frost.png', fallbackFace: enemy('1510_frstar2'), skills: [
    skill('cold', N_('寒潮'), N_('降雪 6 秒，减速 30%，每 2 秒施加寒冷。每人最多冻结一次，持续 2 秒。'), 30, 2),
    skill('freeze', N_('霜冻新星'), N_('冻结最多 8 名敌人 4 秒。覆盖中圈圆心时暂停双方占领 6 秒。'), 80, 3),
  ] },
  patriot: { id: 'patriot', name: N_('爱国者'), face: '/assets/local/rb/commanders/patriot.png', fallbackFace: enemy('1506_patrt'), skills: [
    skill('rally', N_('游击队号令'), N_('6 名友军对兵攻击提高 15%，防御增加 40，法抗增加 10，持续 6 秒。'), 25, 2.25),
    skill('spear', N_('毁灭投枪'), N_('3.4 秒后打击最多 5 名敌人，造成物理伤害并眩晕 2.5 秒。'), 40, 1.5, 34),
  ] },
  w: { id: 'w', name: 'W', face: operator('113_cqbw'), skills: [
    skill('mine', N_('惊吓盒子'), N_('地雷存在 35 秒，敌方地面兵踩中后爆炸，眩晕周围敌人 3.5 秒。'), 20, 1.25),
    skill('bomb', 'D12', N_('标记最多 3 人，3 秒后在各自周围 1.7 格内引爆并眩晕 2.5 秒。第二次伤害减半，不叠加眩晕。'), 70, 2.1, 49),
  ] },
  closure: { id: 'closure', name: N_('可露希尔'), face: operator('4228_closur'), skills: [
    skill('pay', N_('周转资金'), N_('点击领取一次当前工资，不影响正常发薪。'), 40, 0, 0),
    { ...skill('wildcard', N_('战术点'), N_('开局在候补席上方获得一个战术点，可与任意 I 阶棋子合成。'), 0, 0, 0), passive: true },
  ] },
  kalts2: { id: 'kalts2', name: N_('凯尔希·思衡托'), face: operator('1052_kalts2'), skills: [
    skill('denial', N_('保护性拒止'), N_('1.9 秒后治疗半径 1.5 格内所有受伤友军，对范围内所有可见敌兵造成真实伤害并停顿 2.5 秒。'), 20, 1.5),
    skill('relay', N_('投递坐标'), N_('可在空地预放。1.9 秒后将起点圈内最近的 3 名友军沿箭头传送，含队友。可越过士兵，最远 3.5 格。'), 40, 1.5),
  ] },
  glady: { id: 'glady', name: N_('歌蕾蒂娅'), face: operator('474_glady'), skills: [
    skill('hook', N_('牵引'), N_('1.9 秒后将半径 1.5 格内所有可牵引的敌兵拉向我方核心，最远 2.25 格。重型目标位移缩短。'), 25, 1.5),
    skill('maelstrom', N_('深海涡流'), N_('2.4 秒后形成半径 2.4 格的涡流，持续 6 秒。每秒将圈内所有可牵引的敌兵向心拉动最多 0.75 格，对最近 6 人造成法术伤害。结束时追加一次伤害。'), 90, 2.4, 24),
  ] },
  doctor: { id: 'doctor', name: N_('博士'), face: '/assets/local/rb/commanders/doctor.png', skills: [
    skill('focus', N_('集火指令'), N_('1.9 秒后标记距准心最近的可见敌兵，施加 20% 易伤，持续 8 秒。两席的输出和突击能攻击它时优先集火。'), 20, .9),
    skill('deploy', N_('最后部署'), N_('1.9 秒后部署一名重装吸引火力，持续 8 秒，落地首秒减伤 60%。可诱发敌军接敌技能，不攻击、不挡路、不占点。'), 50, .38),
  ] },
};
export const BOMB_RADIUS = 1.7;
export const RELAY_DISTANCE = 3.5;
// Protect only the enemy deployment strip behind the core. Always derive
// the boundary from the caster's seat, independent of the current camera.
export function orderBounds(c, action, side) {
  const { core, end } = c.lanes;
  const full = action === 'arrow' || action === 'cold' || action === 'freeze';
  return { minX: full || side === 'BLUE' ? -end : -core,
    maxX: full || side === 'RED' ? end : core, y: 6, full };
}
export function withinOrder(c, action, { x, y }, side) {
  const b = orderBounds(c, action, side);
  return Number.isFinite(x) && Number.isFinite(y) && x >= b.minX && x <= b.maxX && Math.abs(y) <= b.y;
}
export function relayDestination(c, side, from, to) {
  if (!withinOrder(c, 'relay', from, side) || !withinOrder(c, 'relay', to, side)) return false;
  const d2 = (to.x - from.x) ** 2 + (to.y - from.y) ** 2;
  return d2 >= .01 && d2 <= RELAY_DISTANCE ** 2 + 1e-8;
}
// Project the cursor along its direction, without bending the aim at the
// shoulder. The host repeats the same clipping before broadcasting the order.
export function relayLanding(c, side, from, cursor) {
  if (!withinOrder(c,'relay',from,side) || !Number.isFinite(cursor?.x) || !Number.isFinite(cursor?.y)) return null;
  const dx = cursor.x - from.x, dy = cursor.y - from.y;
  const distance = Math.sqrt(dx*dx + dy*dy);
  if (!Number.isFinite(distance) || distance < .1) return null;
  const bounds = orderBounds(c,'relay',side);
  const ux = dx / distance, uy = dy / distance;
  const edge = (x,u,min,max) => !u ? Infinity : ((u > 0 ? max : min)-x)/u;
  const length = Math.min(distance, RELAY_DISTANCE, edge(from.x,ux,bounds.minX,bounds.maxX),
    edge(from.y,uy,-bounds.y,bounds.y));
  const to = { x: Math.max(bounds.minX, Math.min(bounds.maxX, from.x + ux*length)),
    y: Math.max(-bounds.y, Math.min(bounds.y, from.y + uy*length)) };
  return relayDestination(c,side,from,to) ? to : null;
}
export function spAt(p, tick) {
  const state = p.energy;
  return Math.min(100, (state?.sp ?? 10) + Math.floor(tick / 15) - Math.floor((state?.tick ?? 0) / 15));
}
export function commandWait(p, tick, skill) {
  const short = skill.cost - spAt(p, tick);
  return Math.max(0, (p.energy?.tick ?? -100) + 100 - tick, short * 15 - tick % 15);
}
export function commandPower(action, t) {
  if (action === 'pay') return salary(t);
  const points = [[0, 800], [3000, 960], [6000, 1080], [9600, 1650], [13200, 2100]];
  const i = points.findIndex(([at]) => at > t);
  const [start, low] = points[i < 0 ? points.length - 1 : i - 1];
  const d = i < 0 ? low : Math.round(low + (t - start) * (points[i][1] - low) / (points[i][0] - start));
  if (action === 'bomb') return Math.round(.70 * Math.min(1080, d) + .33 * Math.max(0, d - 1080));
  if (action === 'maelstrom') return Math.round(1.16 * d);
  return Math.round(d * ({ arrow: 1, denial: .25, deploy: 1.8, mine: .44, spear: .75 }[action] ?? 0));
}
export const denialHealing = t => Math.round(.35 * commandPower('arrow', t));
export function canCalibrate(def) {
  return !!def && def.tier >= 1 && def.tier <= 5 && !def.patrol &&
    (def.supportOnly ? def.auraRange > 0 : def.range > 0 || def.healOnly);
}
