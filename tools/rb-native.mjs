import { bomberText, openingText, armorText, wolfText } from '../shared/rb_abilityText.js';
import { KNIGHT_ENRAGE_RADIUS } from '../shared/rb_rules.js';
import { statTier } from './rb-calibration.mjs';

// Build each admitted kit from Stronghold's table and the local skeleton.
// Convert fixed HP / ATK / DEF amounts only once, after 2v2 tier calibration.
export function prepareEngine(u, o, meta) {
  const f = u.family;
  const forms = {};
  const clips = Object.fromEntries(
    Object.entries(meta.durations)
      .filter(([, s]) => s > 0)
      .map(([n, s]) => [n, Math.ceil(10 * s)]),
  );
  function set(key, suffix = '', prefix = '', change = null) {
    const get = (stem) => {
      if (f === '1040' && stem === 'Move') return 'Move_Loop';
      if (stem === 'Attack' && ['10018', '10027', '1511', '1517'].includes(f))
        return 'Attack' + { 10018: '1', 10027: '_A', 1511: '_1', 1517: key === 'form2' ? '_02' : '_01' }[f];
      if (stem === 'Idle' && f === '10042') return 'Idle_A';
      return prefix + stem + suffix;
    };
    const idle = key === 'stone' ? 'Sleep' : get('Idle');
    const move = key === 'stone' ? idle : get('Move');
    const attack = ['stone', 'husk'].includes(key) ? null : get('Attack');
    for (const n of [idle, move, attack, change]) if (n && !clips[n]) throw Error(u.id + ' missing ' + n);
    const duration = meta.durations[attack] || 0.8;
    const event = Math.max(0.05, meta.hits[attack]?.[0] ?? duration * 0.3);
    const factor = Math.min(1, u.bat / duration, 0.4 / event);
    forms[key] = {
      idle,
      move,
      attack,
      change,
      seconds: duration * factor,
      windup: Math.max(1, Math.round(10 * event * factor)),
    };
  }
  const cast = {
    skill: 'Skill_Begin',
    boomb: 'Attack',
    aoe: f === '2016' ? 'Skill_2' : 'Skill',
    CrossAttack: 'Skill_01',
    ShieldBurst: 'Skill_02_Begin',
    ShieldBurstReborn: 'Skill_02_Begin',
    Blink: 'A_Skill1_Begin',
    Blink2: 'B_Skill1_Begin',
    CircleAttack: 'A_Skill2',
    CircleAttack2: 'B_Skill2',
    Rush: 'Skill_Begin',
    FearCage: 'A_Skill_Begin',
    Appear: 'Skill_1',
    MultiCombat: 'Skill_2',
    PollutedRangedAtk: 'Attack2',
    fire: 'Skill_Begin',
    blink: 'Disappear',
    DriftSand: 'Skill_1',
    SandStorm: 'Skill_2',
    RefreshShield: 'Skill_1',
    DeathEye: 'Skill_Begin',
    ChargeAttack: 'Skill_Start',
    ironsandstorm: 'C1_Skill',
    armorpiercing: 'C2_Skill',
  };
  if (f === '1158') set('base', '01');
  else if (f === '1512') {
    set('base', '_1');
    u.range = 4;
    u.targetMask = 'GROUND';
    forms.reborn = { change: 'Revive', idle: 'Idle_2', move: 'Idle_2' };
    forms.form2 = { idle: 'Idle_2', move: 'Move_2' };
  } else if (['1525', '1535', '1539'].includes(f)) {
    const prefix = f === '1539' ? '' : 'A_';
    set('base', '', prefix);
    const [change, idle, end] =
      f === '1539'
        ? ['Revive_Begin', 'Revive_Loop', 'Revive_End']
        : f === '1525'
          ? ['Revive1', 'Revive2', 'Revive3']
          : ['A_revive_1', 'A_revive_2', 'A_revive_3'];
    forms.reborn = { change, idle, move: idle };
    set('form2', '', prefix ? 'B_' : '', end);
  } else if (f === '1517') {
    set('base');
    set('reborn', '', '', 'Revive_01');
    set('form2');
  } else if (f === '1425') {
    set('base', '_1');
    set('infection', '_2', '', 'Skill');
  } else if (f === '10127') {
    set('base', '', 'A_');
    u.taunt = 1;
  } else if (f === '1516') {
    set('base', '', 'C1_');
    set('reborn', '', 'C2_', 'C1_Die');
    set('form2', '', 'C2_');
  } else if (f === '2025') {
    set('base', '_01');
    set('crawl', '_02', '', 'Change');
    u.roleGroup = 'AIR';
    u.targetMask = 'GROUND';
  } else if (['1116', '1118', '1119', '1121'].includes(f)) {
    const colored = ['1118', '1121'].includes(f);
    set('base', colored ? '_grey' : f === '1116' ? '3' : '');
    set('warning', colored ? '_orange' : '2');
    set('liberty', colored ? '_red' : f === '1119' ? '3' : '');
  } else set('base');
  if (f === '1040') {
    forms.bombed = { idle: 'Idle_2', move: 'Move_Loop_2' };
    u.pulseOnly = true;
    u.roleGroup = 'AIR';
  }
  if (f === '10084') u.roleGroup = 'AIR';
  if (f === '1172') {
    set('stone');
    set('fly', '_2');
    u.range = 0.9;
    u.targetMask = 'GROUND';
    u.roleGroup = 'MELEE_DPS';
  }
  if (['1288', '1292'].includes(f)) {
    set('husk', '_2', '', 'Die');
  }
  if (f === '10098') set('reborn', '', '', 'Die');
  if (['1050', '1513'].includes(f) && u.id !== 'enemy_1513_dekght') u.traits = ['multiTarget'];
  u.engine = { ...u.native, forms, clips, cast };
  if (f === '1513') u.engine.enrageRadius = KNIGHT_ENRAGE_RADIUS;
  delete u.native;
  if (f === '1234') {
    u.pulseOnly = true;
    u.auraRange = o.stats.rangeRadius;
    u.range = 0.85;
  }
  if (f === '1535' || f === '2016') {
    u.range = 0.9;
    u.targetMask = 'GROUND';
  }
  // [ASSUMED] RB opening clocks still start on first contact. Keep the
  // whirlpool's repeat timer and the musician's reveal requirement.
  if (f === '10116') u.engine.skills.find(s => s.prefabKey === 'SwitchModeTrigger').initCooldown = 6;
  if (f === '10034') {
    const song = u.engine.skills.find(s => s.prefabKey === 'fire');
    song.initCooldown = 1;
    song.cooldown = 5;
    u.range = 0.9;
    u.targetMask = 'GROUND';
  }
  if (f === '1427') u.range = o.stats.rawRangeRadius || 1.3;
  if (f === '1272' || f === '10122') u.targetMask = 'GROUND';
  if (f === '2016') cast.blink = 'Skill_1_Disapear';
  if (f === '1040') u.auraRange = 2;
  if (f === '1409') cast.CrossBomb = 'Skill_1';
  if (f === '2124') {
    u.deathRadius = 5.5;
    u.engine.talent['OutOfControll.atk_scale'] = 3.8; // [ASSUMED] 380% on death.
    u.pulseOnly = true;
    u.supportOnly = false;
    u.range = 0.7;
    u.targetMask = 'GROUND';
    cast.CombatAoe = 'Attack';
  }
  u.engine.raw.sp = o.sp;
  u.engine.raw.talents = { bbStr: o.talents.bbStr || {} };
  u.idleClip = forms.base.idle;
  u.moveClip = forms.base.move;
  u.attackClip = forms.base.attack;
  // [ASSUMED] Only the IV variant has the shorter exposed stone form.
  if (u.id === 'enemy_1172_dugago_2') u.engine.talent['stone.duration'] = 2;
  u.abilityText =
    {
      1363: '优先吸引攻击。受击后使伤害来源攻速降低 40，持续 5 秒，不叠加、不刷新。阵亡后留下两枚血珀。地图没有反巫术变位炸弹。',
      1409: '与敌人同一直线时发射两枚爆破弹，每枚造成 70% 物理伤害。未接敌时受到的物理和法术伤害降低 40%。当前地图没有马特奥上尉。',
      2124: openingText.beastBlast,
      1512: '远程攻击溅射，近身伤害提高。机体损毁后引爆并眩晕周围敌人，随后大祭司逃出并持续损失生命。地图无巨蕈和木桩。',
      2016: f === '2016' && `未与敌方地面近战单位接触时，物理和法术闪避率为 ${Math.round(u.engine.talent['evade.prob'] * 100)}%。接敌后闪现并留下不祥幻影。穿甲、范围攻击，附加神经损伤。`,
      1195: '倒下后生成两个木制瑞印，各可承受 2 次伤害。',
      1197: '倒下后生成三个诗画卷轴，各可承受 4 次伤害。',
      1209: '周期性令周围其他友军隐匿 3 秒，倒下后生成一个可承受 45 次伤害的铁灯盘。',
      1364: openingText.torturer,
      1162: '攻击目标和周围四格，附带侵蚀损伤。载具损毁后由控潮术师继续作战。',
      10144: '接触后开始角力，完整蓄力后造成物理伤害并眩晕。失衡或眩晕可打断蓄力。',
      10084: '飞行。尝试夺走地面目标的 1 发技能或自带弹药，失败时造成物理伤害。首次半血后短暂恐惧。',
      1040: bomberText,
      10018: '同时攻击至多两人，造成法术伤害。',
      10127: openingText.beast,
      2052: '每第三次攻击眩晕目标 15 秒。地图没有自然环境伤害。',
      2050: '攻击施加寒冷，最多连锁三人。反自然馈赠在邻近友军间跳跃，提升移动速度与攻速。',
      2010: '攻击附加神经损伤，每受击 20 次提高周围 3 格友军攻速。',
      10118: '每次普攻命中两次。每第四次攻击的两段伤害均提高到 150%。',
      10116: openingText.spin,
      10162: '连续投掷三块石头，击中主目标及附近单位。主目标消失后仍向最后位置继续投掷。',
      1539: '半血强化，前进路径上有敌军时冲锋。首次被击倒后重生并恢复一半生命。',
      10044: '携桶移速提升。首次攻击强化并留下增益区域，提升附近友军攻速及物理闪避。',
      1517: '纬地经天打击最近目标所在十字范围。破桎而出的屏障若未被击破则引发爆炸。重生后双击，追加 5 格内最远目标。',
      1525: '穿甲、抵抗，接触时闪至前方并伤害沿途单位。重生后隐匿、双击，每跨过生命阈值清空周围技力并缴械。',
      1535: wolfText,
      10122: '攻击对地面目标溅射，落点形成持续造成法术伤害的燃烧区。',
      1272: '仅对地。接触目标时普通攻击伤害加倍，强化攻击在落点留下污染区域。',
      1502: '接触地面敌人时沿行进方向闪现，并短暂无敌。落点受同层碰撞约束。',
      10067: '首次攻击前持续蓄力，命中后对周围九格造成法术伤害和灼燃损伤。后续普攻附加灼燃损伤。',
      1328: '被强制位移而失衡时持续流失生命。',
      10112: '受到强制位移后陷入眩晕。',
      10138: '被强制位移撞击走廊边界时受到真实伤害。',
      10034: '隐匿。接敌暴露后近战，演奏时每 0.5 秒对锁定目标造成攻击力 20% 的法术伤害和 10% 的灼燃损伤，最多 21 次。',
      10042: '隐匿。地图没有桥梁机关。',
      1234: '不普攻。每秒对周围敌人造成法术伤害，造成伤害时附加神经损伤。拥有抵抗，免疫停顿。',
      1172: `折射。首次被击倒后回满生命，化为可被攻击的高防石像 ${u.engine.talent['stone.duration']} 秒。存活至结束后起飞，改为对地法术攻击。`,
      1509: openingText.rat,
      1511: '普攻叠加 10% 攻击力，最多 6 层。法术屏障每 17 秒刷新，持有时最大生命提高 50%，攻速 +50。本地图没有留声机。',
      1504: '定时安装延迟爆炸的炸药包。生命低于一半时同时选取两个目标，造成 180% 物理伤害。',
      2003: '向范围内尚未眩晕的目标投掷巨石，造成 70% 物理伤害与 25 秒眩晕。',
      1513:
        (u.id.endsWith('_2')
          ? '同时攻击两人。爆炸箭首次准备 10 秒，冷却 16 秒，锁定射程内至多 3 人，2.5 秒后对各自十字范围造成 160% 法术伤害。'
          : '普攻波及相邻四格。接触敌人后可蓄力 2 秒，对十字范围造成 310% 物理伤害。') +
        KNIGHT_ENRAGE_RADIUS + ' 格内同阵营骑士阵亡后狂暴。',
      1050: '同时攻击至多 4 个目标，附带持续灼烧。与敌军接触满 10 秒引发近身爆炸，半血后加速。',
      1273: '锁定射程内最大生命最高的单位，对其周围九格持续轰击，每次选取当前生命比例最高的目标造成 70% 法术伤害。',
      1275: u.id === 'enemy_1275_dwlock_2'
        ? '普攻附加凋亡损伤。持续施法 4 秒，每秒造成 65% 法术伤害。完整引导后对目标及其周围造成凋亡损伤。'
        : '普攻附加凋亡损伤。持续施法 8 秒，每秒造成 40% 法术伤害。完整引导后对目标及其周围造成凋亡损伤。',
      1516: '狱警形态远程法术攻击，定期眩晕多人。首次倒下时解放 5 格内同阵营囚犯，4 秒后转为近战杀手，强化攻击可穿甲连击。',
      10098: '攻击附带神经损伤，首次被击倒后经过 3 秒满血重生。地图无摄影区域。',
      2025: '近地悬浮，仅对地，攻击附加侵蚀损伤。受到眩晕或冻结后落地并进入爬行形态。',
      1116: '禁锢期间攻速 −50。攻击 4 次后解放，攻击力提高 50%。',
      1118:
        '禁锢期间攻速 −50。攻击 4 次后解放，攻击力提高 50%，无视目标 ' +
        Math.round(o.talents.bb['liberty.def_penetrate'] * 100) +
        '% 防御。',
      1119: '禁锢期间攻速 −50。攻击 4 次后解放，攻击力提高 50%，增加法抗并每秒恢复生命。',
      1121: '初始禁锢并提高防御。攻击 4 次后解放，攻击力提高 50%，首次解放时同时解放 5 格内友方囚犯。',
    }[f] || u.abilityText;
  // [ASSUMED] Short RB fights rarely reach the original stage cooldowns.
  const skill = (key) => u.engine.skills.find((s) => s.prefabKey === key);
  if (u.id === 'enemy_1513_dekght') {
    const charge = skill('ChargeAttack');
    Object.assign(charge, { initCooldown: 6, cooldown: 13 });
    Object.assign(charge.bb, { duration: 2, atk_scale: 3.1, 'dekght[aoe].atk_scale': 3.1 });
  }
  if (u.id === 'enemy_1273_stmgun_2') skill('Cannon').bb.atk_scale = 0.7;
  if (u.id === 'enemy_1275_dwlock_2') {
    const eye = skill('DeathEye');
    Object.assign(eye, { initCooldown: 3, cooldown: 14 });
    Object.assign(eye.bb, { hit_duration: 4, atk_scale: 0.65 });
  }
  if (u.id === 'enemy_1209_sfden_2') {
    u.ignoreResPct = 0.35;
    skill('InvisibleShield').cooldown = 9;
    u.engine.raw.stats.rawRangeRadius = 3;
  }
  // [ASSUMED] Both armies feed the same death trigger in crowded waves.
  if (u.id === 'enemy_1364_spnaxe_2') Object.assign(u.engine.talent, {
    'Attack.attack@ranged_atk_scale': 0.75, 'Attack.range_radius': 5,
    'Attack.hp_ratio': 0.08, 'Attack.atk': 0.06, 'Attack.max_stack_cnt': 10,
  });
  if (u.id === 'enemy_1509_mousek') {
    Object.assign(skill('DriftSand'), { initCooldown: 8, cooldown: 13 });
    Object.assign(skill('SandStorm'), { initCooldown: 12, cooldown: 25 });
  }
  if (u.id === 'enemy_1513_dekght_2') {
    // [ASSUMED] Earlier pressure in short engagements. Keep native targeting,
    // warning duration, scale unchanged.
    u.engine.skills = u.engine.skills.map((s) =>
      s.prefabKey === 'TripleAttack' ? { ...s, initCooldown: 10, cooldown: 16 } : s);
  }
  if (u.id === 'enemy_10027_vtsk') {
    // [ASSUMED] Keep the one opening volley until a local target is available.
    u.engine.holdBarrage = true;
    u.engine.barrageTicks = u.engine.clips[u.engine.cast.Appear];
    const times = 5;
    u.engine.skills = u.engine.skills.map((s) =>
      s.prefabKey === 'Appear' ? { ...s, bb: { ...s.bb, times } } : s,
    );
    u.abilityText = armorText;
  }
  if (['1288', '1292'].includes(f))
    u.abilityText =
      '倒下后化为隐匿余烬。重生保护 1 秒，之后 10 秒内若未被击中 ' +
      o.talents.bb['Revive[Trigger].prop_max_hp'] +
      ' 次则恢复战斗形态。';
}
export function finishEngine(u, o, v) {
  const e = u.engine;
  const life = u.hp / o.stats.maxHp,
    output = u.atk / o.stats.atk;
  const cap = v.balance.defCaps[statTier(u, v.balance)];
  const b = e.talent;
  const scale = (obj, k, f) => {
    if (Number.isFinite(obj[k])) obj[k] = Math.round(obj[k] * f);
  };
  for (const k of ['bird_run.damage', 'shield.dynamic', 'liberty.hp_recovery_per_sec']) scale(b, k, life);
  for (const k of ['dot.damage', 'rangedamage.attack@damage', 'enhance.atk']) scale(b, k, output);
  // [ASSUMED] RB periodic damage. Pompeii pulses three times a second.
  if (u.family === '1050') scale(b, 'dot.damage', 2.5);
  if (u.family === '1425') scale(b, 'OrigAura.damage', 2.5);
  if (u.family === '10122') scale(b, 'ProjectileBoomRange.attack@value', 1.5);
  for (const k of ['bird_run.def', 'stone.def', 'defup.def', 'confinement.def', 'enhance.def'])
    scale(b, k, cap / 600);
  for (const s of e.skills) {
    scale(s.bb, 'dynamic', life);
    scale(s.bb, 'damage', output);
    if (s.prefabKey === 'SandStorm') scale(s.bb, 'damage', 1.4);
    if (s.prefabKey === 'PollutedRangedAtk') {
      scale(s.bb, 'polluted_damage_low', 3);
      scale(s.bb, 'polluted_damage_high', 3);
    }
    if (s.prefabKey === 'C4') s.bb.range_radius = u.range;
  }
  e.reach = u.family === '1172' ? (u.id === 'enemy_1172_dugago_2' ? 3.6 : 2.56) : u.auraRange || u.range;
  if (u.family === '1172')
    u.abilityText += ' 石像防御 +' + b['stone.def'] + '，法抗 +' + b['stone.magic_resistance'] + '。';
  if (b['shield.dynamic']) u.abilityText += ' 屏障 ' + b['shield.dynamic'] + ' 点。';
}
