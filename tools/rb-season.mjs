import { openingText } from '../shared/rb_abilityText.js';

// Season records without a complete same-id kit. Keep assumptions in the displayed skill text.
export function seasonUnit(u, bb, raw, meta) {
  const f = u.family;
  const skill = (name) => raw.skills.find((s) => s.prefabKey === name);
  const value = (s, key) => s.blackboard.find((x) => x.key === key).value;
  if (f === '1413') {
    u.kitId = 'enemy_1072_dlancer';
    const talent = { 'firstattack.atk_scale': bb['FirstAttack.atk_scale'] * 0.28 };
    for (const k of ['interval', 'move_speed', 'trig_cnt'])
      talent['rush.dlancer_t[trigger].' + k] = bb['Rush.enemy_mmstck_t[trigger].' + k];
    u.native = { talent, skills: [], raw: {} };
    u.abilityText =
      '每移动 0.5 秒加速，最高达到基础速度的 3 倍。接敌首击追加基于当前速度的法术伤害，随后重置。';
  }
  if (f === '1213' || f === '1214') {
    u.nativeAmmo = { initial: raw.spData.initSp, max: raw.spData.maxSp };
    u.startingRound = {
      scale: bb['shotbuff.attack@headshot_atk_scale'] ?? 1,
      burn: bb['shotbuff.attack@headshot_ep_damage_ratio'] ?? 0,
    };
    u.abilityText =
      f === '1213'
        ? '携带 1 发弹药，首次发射造成 200% 物理伤害。'
        : '携带 1 发弹药，首次发射额外造成攻击力 150% 的灼燃损伤。';
  }
  if (f === '1376') {
    u.drumEvery = skill('aoeAttack').spCost + 1;
    u.range = 1.6;
    u.targetMask = 'GROUND';
  }
  if (f === '2135') {
    // [ASSUMED] One reaction per spawn. Use the authored takeoff and landing clips.
    u.hunt = { radius: 8, scale: 1.8, windup: Math.round(10 * meta.durations.Skill_Begin),
      recovery: Math.round(10 * meta.durations.Skill_End) };
    u.abilityText = openingText.hunter;
  }
  if (f === '10147') {
    u.flyPulse = {
      radius: bb['Passive.range_radius'],
      scale: bb['Passive.atk_scale'],
      interval: 10 * bb['Passive.interval'],
    };
    u.roleGroup = 'AIR';
    u.targetMask = 'GROUND';
    u.range = u.flyPulse.radius;
    u.taunt = -1;
    u.abilityText = openingText.bomber;
  }
  if (f === '10229') {
    u.chefAura = {
      radius: bb['AuraAttributeUp.range_radius'],
      haste: bb['AuraAttributeUp.attack_speed'],
      res: bb['AuraAttributeUp.magic_resistance'],
    };
    u.abilityText = '周围 2.5 格内的地面友军攻速 +50、法术抗性 +25。同名光环不叠加。';
  }
  if (f === '10196') {
    u.watchAura = { reduce: bb['Talent1.damage_resistance'], speed: bb['WarningTalent.move_speed'] };
    u.abilityText =
      '周围 3 格内的其他友军受到的物理和法术伤害降低 25%。受击后警戒 5 秒，移速提高 50%，追击 9 格内的攻击者。';
  }
  if (f === '10123') {
    const s = skill('SkyProjectile');
    u.salvo = {
      first: s.initCooldown * 10,
      cd: s.cooldown * 10,
      scale: value(s, 'atk_scale'),
      count: 3,
      radius: 1.1,
    };
    u.normalCount = bb['AttackParam.attack@max_target'] || 1;
    u.moveClip = 'F_Move';
    u.idleClip = 'F_Idle';
    if (!meta.durations.F_Skill || !meta.durations.F_Attack) throw Error('Missing salvo action ' + u.id);
    u.abilityText =
      (u.normalCount > 1 ? '普通攻击最多命中 3 个目标。' : '') +
      openingText.salvo;
  }
}
