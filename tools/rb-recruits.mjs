// RB operator definitions. Character and skill identity are checked against the local tables.
import { tactics } from '../shared/rb_tactical.js';
import { recruitText } from '../shared/rb_recruits.js';

const rows = [
  ['char_1040_blaze2', 3, 5, '输出', 'AOE', 'ARTS', 'ALL'],
  ['char_1014_nearl2', 2, 6, '突击', 'MELEE_DPS', 'PHYSICAL', 'GROUND'],
  ['char_2026_yu', 3, 6, '坦克', 'TANK', 'ARTS', 'GROUND'],
  ['char_1043_leizi2', 3, 5, '突击', 'AOE', 'PHYSICAL', 'GROUND'],
  ['char_4179_monstr', 3, 5, '突击', 'MELEE_DPS', 'ARTS', 'GROUND'],
  ['char_017_huang', 2, 4, '突击', 'MELEE_DPS', 'PHYSICAL', 'GROUND'],
  ['char_4228_closur', 3, 6, '输出', 'RANGED_DPS', 'PHYSICAL', 'ALL'],
  ['char_1029_yato2', 3, 5, '突击', 'MELEE_DPS', 'PHYSICAL', 'GROUND'],
  ['char_300_phenxi', 2, 5, '输出', 'AOE', 'PHYSICAL', 'ALL'],
  ['char_4202_haruka', 3, 6, '治疗', 'SUPPORT', 'ARTS', 'ALL'],
  ['char_1015_aglna2', 2, 6, '输出', 'RANGED_DPS', 'PHYSICAL', 'ALL'],
  ['char_4123_ela', 3, 4, '辅助', 'RANGED_DPS', 'PHYSICAL', 'ALL'],
  ['char_213_mostma', 3, 5, '辅助', 'AOE', 'ARTS', 'ALL'],
];
export function recruitRecords(chars) {
  return rows.map(([charId, slot, tier, role, roleGroup, damageType, targetMask]) => ({
    id: 'rb_op_' + charId.split('_').at(-1), charId, name: chars[charId].name,
    slot, tier, role, roleGroup, damageType, targetMask, source: 'operator', traits: [], implTier: 'S2_CUSTOM',
  }));
}

// [ASSUMED] Base interval, sustained output divisor, reach, colour, and native front clips.
// Warm-up is shortened for one-wave battles. Attack-recovery skills retain their actual costs.
const kits = {
  blaze2: [1.6, 4.6, 5, 0xff612e, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_End', 'Idle'],
  nearl2: [1.5, 2.2, 1.25, 0xffdd71, 'Attack_Loop', 'Start', null, 'Idle'],
  yu: [1.6, 1.8, 1.35, 0xff8529, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_End', 'Skill_3_Idle'],
  leizi2: [1.2, 1.715, 4.5, 0x81bdff, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_End', 'Skill_3_Idle'],
  monstr: [2.5, 2.7, 3, 0x48ffcf, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_Back', 'Skill_3_Idle'],
  huang: [1.2, 1.55, 1.1, 0xff7134, 'Skill_2_Loop', 'Skill_2_Begin', null, 'Skill_1_Idle'],
  closur: [1, 2.8, 6, 0xff9060, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_End', 'Skill_3_Idle'],
  yato2: [1, 1.65, 1.1, 0x89eeff, 'Skill_Attack1', 'Start_3', 'Skill_3_End'],
  phenxi: [2.2, 1.95, 6, 0xff7322, 'Skill_Loop', 'Skill_Begin', 'Skill_End'],
  haruka: [1.6, 2.8, 5, 0x83e8ff, 'Skill_3_Loop_A', 'Skill_3_Begin', 'Skill_3_End', 'Skill_3_Idle'],
  aglna2: [1.5, 3.3, 5.5, 0xff8dbe, 'Skill_2_Loop', 'Skill_2_Begin', 'Skill_2_End', 'Skill_2_Idle'],
  ela: [0.9, 1.55, 5, 0x55efb6, 'Skill_3_Loop', 'Skill_3_Begin', 'Skill_3_End', 'Skill_3_Idle'],
  // skchr_mostma_3 selects the rig's S2 mode. Only this loop carries OnAttack.
  mostma: [2.7, 1.85, 4.5, 0x739dff, 'Skill_2_Loop', 'Skill_2_Begin', 'Skill_2_End', 'Skill_2_Idle'],
};
export function recruitSkill(u, meta, target, table, chars) {
  const type = u.charId.split('_').at(-1);
  if (!Object.hasOwn(kits, type)) return false;
  const [bat, cost, range, color, clip, begin, end, idle] = kits[type];
  const skillId = chars[u.charId].skills[u.slot - 1].skillId;
  const level = table[skillId].levels.at(-1);
  const bb = Object.fromEntries(level.blackboard.map(({ key, value }) => [key, value]));
  function ticks(name) {
    if (!name) return 0;
    if (!meta.durations[name]) throw Error(u.name + ' missing clip ' + name);
    return Math.ceil(meta.durations[name] * 10);
  }
  const intro = [begin];
  if (type === 'aglna2') intro.push('Skill_2_Takeoff_Begin', 'Skill_2_Takeoff_Loop', 'Skill_2_Takeoff_End');
  const parts = intro.map((name) => ({ clip: name, ticks: ticks(name) }));
  const windup = parts.reduce((sum, p) => sum + p.ticks, 0);
  const cycle = ticks(clip);
  ticks(idle);
  const attack = level.spData.spType === 'INCREASE_WHEN_ATTACK';
  const active = level.duration > 0 ? level.duration * 10 : type === 'yato2' ? 10 : cycle;
  const cooldown = type === 'yato2' ? 180 : level.spData.spCost * 10;
  const s = {
    type, recruit: true, color, clip, begin, end, idle, intro: parts, windup, tail: ticks(end), cycle,
    name: level.name, hint: recruitText[type].hint, active, cooldown,
    initialSp: type === 'yato2' ? 18 : type === 'huang' ? 55 : type === 'mostma' ? 98 : level.spData.initSp,
    interval: type === 'closur' ? 4 : Math.max(4, Math.round((bat + (bb.base_attack_time || 0)) * 10)),
    targets: bb['attack@max_target'] ?? ({ huang: 3, monstr: 3, haruka: 2 }[type] ?? 1),
    scale: type === 'closur' ? bb['attack@atk_scale'] : 1 + (bb.atk || 0),
    mobile: ['huang', 'monstr', 'haruka', 'ela', 'aglna2', 'closur', 'mostma', 'leizi2'].includes(type),
    rangeBonus: { huang: 1, closur: 2, mostma: 1, haruka: 2, aglna2: 2 }[type] || 0,
  };
  if (['yu', 'blaze2', 'nearl2'].includes(type)) {
    s.mobile = true;
    s.initialSp = cooldown / 10;
  }
  if (type === 'blaze2') {
    Object.assign(s, { rangeBonus: 1, radius: 2.1, finisher: 3, interval: Math.round((bat + bb.base_attack_time) * 10),
      ammo: bb['attack@trigger_time'] });
  }
  if (type === 'nearl2') {
    const talent = (i, key) => chars[u.charId].talents[i].candidates.at(-1).blackboard.find((v) => v.key === key).value;
    u.ignoreDefPct = talent(1, 'def_penetrate');
    Object.assign(s, { windup: 5, radius: 2.4, drop: talent(0, 'atk_scale'), stun: talent(0, 'stun') * 10,
      blinkInterval: 30, inner: 3, outer: 5 });
    parts[0].ticks = s.windup;
  }
  if (type === 'yu') Object.assign(s, { active: 150, windup: 0, width: 2 * tactics.yu.radius, offset: 1.5, burn: 100 });
  if (attack) s.attackCost = level.spData.spCost;
  if (type === 'huang') {
    s.permanent = true;
    s.lockTicks = 40;
  }
  if (type === 'haruka') {
    // [ASSUMED] S3 is her only healing window. Cover the opening wave and
    // keep a uniform 45 s window and 19 s recharge for all patient counts.
    // [ASSUMED] 0.6 s per pulse with the matching ATK budget in rb-fifty-tuning.
    s.interval = 6;
    s.active = 450;
    s.cooldown = 190;
    s.initialSp = 14;
    s.aura = true;
    s.radius = 7;
    const talent = (i, key) => chars[u.charId].talents[i].candidates.at(-1).blackboard.find((v) => v.key === key).value;
    s.shelter = talent(0, 'damage_resistance');
    s.bubbleHeal = talent(1, 'heal_scale');
    Object.assign(u, { healOnly: true, healCount: 2, traits: ['heal'] });
  }
  if (type === 'leizi2') {
    s.rangeBonus = 2;
    const trait = chars[u.charId].trait.candidates.at(-1).blackboard;
    s.chargeTicks = trait.find((v) => v.key === 'max_stack_cnt').value * 10;
    s.chargeBonus = trait.find((v) => v.key === 'atk').value;
    s.skillAtk = chars[u.charId].talents[0].candidates.at(-1).blackboard.find((v) => v.key === 'atk_scale[skill_up]').value;
    u.attackClip = 'Idle'; // Liberator has no normal attack clip.
  }
  if (type === 'ela') s.ammo = bb['attack@trigger_time'];
  if (type === 'mostma') s.slow = 0.18 * bb.talent_scale;
  if (type === 'monstr') {
    s.rangedGuard = 0.15;
    s.chain = { radius: 3.5, jump: 1.8, count: 3, step: 0.75 };
  }
  if (type === 'yato2') s.slashScale = 4;
  if (type === 'phenxi') u.traits = ['splash'];
  Object.assign(u, {
    casting: s, bat, range, burst: null, reviewed: true, siegeTag: false, recruit: true,
    atk: Math.round((u.healOnly ? target.healerDps : target.dps) * bat / cost),
    hp: target.hp, idleClip: 'Idle', moveClip: 'Idle',
  });
  return true;
}
