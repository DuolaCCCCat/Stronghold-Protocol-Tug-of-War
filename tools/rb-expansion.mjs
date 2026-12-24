import { seventh } from '../shared/rb_seventh.js';
import { sixth } from '../shared/rb_sixth.js';
import { LOCAL_SKILL_RADIUS } from '../shared/rb_rules.js';
import { expansion } from '../shared/rb_expansion.js';
import { measureModel } from './rb-geometry.mjs';

// [ASSUMED] Summons take a share of the calibrated parent's HP and ATK. They
// belong to that player even if their own enemy ID was not drawn this match.
const summons = {
  1163: [['1160_hvyslr_2', 'smash', 0.45, 0.85]],
  1332: [['1333_cbbgen_2', 'slash', 0.3, 0.45]],
  1349: [['1344_ddlamb', 'bite', 0.25, 0.45]],
  1547: [['1367_dseed', 'summon', 0.14, 0], ['1360_dfello', 'slash', 0.24, 0.45]],
  1580: [['1581_mnchrs', 'slash', 0.45, 0.48]],
  2023: [['2024_synut', 'tide', 0.25, 0.3]],
  2071: [['2073_skzrck', 'summon', 0.3, 0]],
  2126: [['2128_dysuib', 'summon', 0.35, 0]],
  2145: [['2137_shsdgo', 'bite', 0.11, 0.26], ['2146_cadesd', 'shadow', 0.22, 0.42]],
  10077: [['10073_mpcar_2', 'smash', 0.25, 0.56]],
  1144: [['1145_atkspd_2', 'grenade', 0.25, 0.25], ['1146_defspd_2', 'shield', 0.3, 0]],
  1217: [['1218_bomscr', 'smash', 0.22, 0.45]],
};

function clips(meta, f) {
  const names = meta.animations.filter((n) => meta.durations[n] > 0);
  const prefix = {
    1388: 'A_', 1203: 'C_', 1603: 'B_', 1547: 'A_', 1557: 'L_', 2037: 'C1_', 2110: 'B_', 2111: 'B_', 2112: 'B_', 2114: 'B_', 2115: 'B_',
    2150: 'A_', 10157: 'A_',
  }[f] || '';
  const select = (name) => names.find((n) => n === prefix + name) ||
    names.find((n) => n.startsWith(prefix + name) && /loop$/i.test(n)) ||
    names.find((n) => n.startsWith(prefix + name));
  const idleClip = select('Idle');
  const moveClip = select('Move') || idleClip;
  const attackClip = f === '8010' ? 'A_Attack' : f === '1113' ? 'Attack_2' : select('Attack');
  if (!idleClip || !moveClip || (!attackClip && !['2073', '2128', '1146', '1204', '1208', '1196', '2125'].includes(f)))
    throw Error('Incomplete Spine clips ' + f);
  return { idleClip, moveClip, attackClip: attackClip || idleClip };
}

const blackboard = (values) => Object.fromEntries((values || []).map((b) => [b.key, b.valueStr || b.value]));
export function configureExpansion(u, raw, meta, assets) {
  const f = u.family;
  const b = blackboard(raw.talentBlackboard);
  const skills = {};
  for (const s of raw.skills || []) {
    if (!s.prefabKey) continue;
    skills[s.prefabKey] = {
      first: Math.round(s.initCooldown * 10), cd: Math.round(s.cooldown * 10), cost: s.spCost,
      ...blackboard(s.blackboard),
    };
  }
  // [ASSUMED] Punch and Fireball carry original stage radii of 13/20.
  // RB uses local aim and a smaller blast at the chosen point.
  for (const key of ['Punch', 'Fireball', 'Fireball_Fly']) {
    const s = skills[key];
    if (s?.range_radius > LOCAL_SKILL_RADIUS) s.range_radius = LOCAL_SKILL_RADIUS;
  }
  // [ASSUMED] RB timing in ticks, channel durations in seconds.
  if (u.id === 'enemy_1184_cadkgt') skills.ChargeAttack.duration = 3;
  if (u.id === 'enemy_1184_cadkgt_3')
    Object.assign(skills.ChargeAttack, { first: 45, cd: 120, duration: 2, range_radius: 2.5, atk_scale: 3.25 });
  if (u.id === 'enemy_2145_cadejo') skills.Multi.first = 35;
  if (u.id === 'enemy_10077_mpbarr_2') Object.assign(skills.Spawn, { first: 20, cd: 40 });
  if (u.id === 'enemy_2008_flking') Object.assign(skills.refreshshield, { first: 1, cd: 120, hp_ratio: 1 });
  if (u.id === 'enemy_1547_blord')
    Object.assign(skills.BloodFog, { first: 30, cd: 130, projectile_range: 3, baseDamage: 55 });
  if (u.id === 'enemy_1157_hymwr') b['poison.damage'] = 240;
  if (u.id === 'enemy_1580_mnchrn') b['MoveCheck.attack@atk_scale_splash'] = 0.65;
  // [ASSUMED] RB budgets for converging volleys and stored charge mitigation.
  if (u.id === 'enemy_2037_sygirl') b['Attack.attack@ep_damage_ratio'] = 0.25;
  if (u.id === 'enemy_2080_skzlwy') {
    b['M0ChargeAttack.cooldown'] = b['M2ChargeAttack.cooldown'] = 1.8;
    b['Resistance.damage_resistance'] = 0.15;
  }
  // Selection is by exact ID. Never attach these hooks to a sibling variant.
  u.adapted = { b, skills, rawAtk: raw.attributes.atk.m_value, rawHp: raw.attributes.maxHp.m_value };
  for (const [key, field] of Object.entries({ stun: 'stunImmune', frozen: 'frozenImmune', fear: 'fearedImmune',
    sleep: 'sleepImmune', silence: 'silenceImmune', palsy: 'palsyImmune' })) {
    if (raw.attributes[field]?.m_value) u.immunities = { ...u.immunities, [key]: true };
  }
  u.abilityText = expansion[u.id][3];
  u.edition ??= '本体';
  Object.assign(u, clips(meta, f));
  u.bat = raw.attributes.baseAttackTime.m_value;
  if (raw.applyWay.m_value === 'ALL') {
    u.range = Math.max(3, raw.rangeRadius.m_value * 1.6);
    u.targetMask = 'ALL';
  }
  if (['1171', '2037'].includes(f)) u.roleGroup = 'AIR';
  if (f === '1508') Object.assign(u, { roleGroup: 'RANGED_PHYS', targetMask: 'AIR_FIRST' });
  if (['2023', '10026', '10122'].includes(f)) u.targetMask = 'GROUND';
  if (['1125', '1157', '1279', '7002'].includes(f)) u.taunt = 1;
  if (['1123', '1125', '1128', '1129'].includes(f)) u.polarity = 1;
  if (['1216', '1217', '2026', '10087', '10088'].includes(f))
    u.nativeAmmo = { initial: raw.spData.initSp, max: raw.spData.maxSp };
  const targets = { 1114: b['vampire.attack@max_target'], 1192: 2, 1241: 2, 1233: b['Attack.attack@max_target'], 1038: 2, 1350: 3, 2037: 3 };
  if (targets[f]) {
    u.traits.push('multiTarget');
    u.maxTargets = targets[f];
  }
  if (f === '1184') u.traits.push('stealth');
  if (u.id === 'enemy_1547_blord') u.ignoreResPct = 0.2;
  if (u.id === 'enemy_7002_veingd_2') u.ignoreResPct = 0.25;
  if (u.id === 'enemy_1184_cadkgt_3') u.ignoreResPct = 0.15;
  if (f === '1192') u.controlResist = 0.5;
  if (f === '1241') u.tileSplash = { shape: 'plus', scale: b['AOEDamage.atk_scale'] };
  if (f === '10210') u.traits.push('splash');
  if (f === '10026' || f === '1580') u.volley = 3;
  if (f === '1571') u.volley = 2;
  if (f === '1514') {
    Object.assign(u, { healOnly: true, traits: ['heal'], range: 5 });
    // [ASSUMED] Keep the previous poison budget when raising the V-tier healing budget.
    u.adapted.dustScale = 0.64 / 1.34;
  }
  if (f === '10089') u.range = 0.9;
  if (f === '1588') u.watchAura = { reduce: b['Talent1.damage_resistance'], speed: b['WarningTalent.move_speed'] };
  if (f === '7005' || f === '7015') u.passiveMarch = true;
  if (f === '7005') u.regenRatio = raw.attributes.hpRecoveryPerSec.m_value / raw.attributes.maxHp.m_value || 0.02;
  if (f === '2037') u.range = 4;
  if (f === '2141') u.range = 1.1;
  if (f === '2038' && !meta.durations.Move_2) throw Error('Missing mounted knight clip');
  if (f === '2145') {
    u.moveClip = u.idleClip;
    // The intermediate Skill_2_Loop has zero duration in the local skeleton.
    const begin = 'Skill_2_Begin', end = 'Skill_2_End';
    const windup = Math.round(meta.durations[begin] * 10);
    const recovery = Math.round(meta.durations[end] * 10);
    if (!(windup > 0 && recovery > 0)) throw Error('Missing Cadejo blink animation');
    // [ASSUMED] Travel blinks have their own clock and no raid damage.
    u.adapted.raid = { begin, end, windup, recovery, travelTicks: 50, travelRange: 9 };
  }
  let children = summons[f];
  if (seventh[u.id]) {
    u.seventh = true;
    if (f === '1193') u.controlResist = 0.5;
    if (f === '10078') u.traits.push('splash');
    if (f === '1143') Object.assign(u, { range: 6.5, targetMask: 'GROUND' });
    if (f === '1101') {
      // [ASSUMED] Compress stage armour and resistance to the RB panel scale.
      u.adapted.armor = { def: b['buff.def'] / 10, res: Math.min(35, b['buff.magic_resistance']), ticks: b['buff.duration'] * 10 };
    }
  }
  if (sixth[u.id]) {
    u.sixth = true;
    u.traits = [];
    u.supportOnly = false;
    if (['1363', '1377'].includes(f)) u.taunt = 1;
    if (f === '1187') u.controlResist = 0.5;
    // Stage-relative x-4 is not a distance in the corridor.
    if (f === '2139') Object.assign(skills.Shining, { first: 30, projectile_range: 1.6 });
    if (f === '8010') Object.assign(skills.MultiAttack, { first: 80, cd: 180, projectile_range: 1.5 });
    if (f === '1059') u.siegeTag = false;
    if (f === '1388') u.range = 4;
    if (f === '2125') {
      // [ASSUMED] Two-hit procs need shorter control and less damage per pulse in crowds.
      b['CircleDamage.take_damage_cnt'] = 2;
      b['CircleDamage.atk_scale'] = 0.5;
      u.adapted.stunTicks = 2;
      Object.assign(u, { roleGroup: 'AIR', passiveMarch: true });
    }
    if (f === '1603') {
      u.range = 6;
      u.skills = Object.keys(skills);
    }
    const spawn = (key, fx, life, power) => [key.slice(6), fx, life, power];
    const key = b['deathrattle.enemy_key'] || b['Attack.enemy_key'];
    if (key) children = [spawn(key, f === '1132' ? 'bite' : 'claw', f === '1132' ? 0.13 : 0.33, 0.45)];
    if (b['DeadSpawn.enemy_key']) children = [spawn(b['DeadSpawn.enemy_key'], 'summon', 0.1, 0)];
    if (f === '1363') children = [['1367_dseed', 'summon', 0.14, 0]];
    if (f === '1437') children = [1, 2, 3].map((i) => spawn(b['0.enemy_' + i], 'bite', 0.35, 0.55));
    if (f === '2032') children = [['2033_syboys', 'punch', 0.18, 0.32]];
    if (f === '1603') children = [['10262_dsjred', 'shadow', 0.12, 0]];
    if (f === '8010') children = [['8011_mcndog_3', 'bite', 0.6, 0.5]];
  }
  if (children) u.reinforcements = children.map(([key, summonFx, life, power]) => {
    const id = 'enemy_' + key;
    const family = key.split('_')[0];
    const { skel, child, name, metadata, damageType } = assets(id);
    const actions = clips(metadata, family);
    const air = child.motion.m_value === 'FLY';
    const range = child.applyWay.m_value === 'RANGED'
      ? Math.min(5, Math.max(2, Math.round(child.rangeRadius.m_value * 160) / 100)) : 0.9;
    const token = {
      unitId: id, modelId: id, skel, family, name, ...actions, summonFx, life, power, range, air,
      tier: u.tier, role: '召唤物', roleGroup: air ? 'AIR' : 'SUMMON', minion: true,
      targetMask: range < 2 ? 'GROUND' : 'ALL', traits: [], damageType: damageType === 'MAGIC' ? 'ARTS' : 'PHYSICAL',
      bat: child.attributes.baseAttackTime.m_value || 2, speed: actions.moveClip === actions.idleClip ? 0 : 1,
      attackSeconds: metadata.durations[actions.attackClip], windupTicks: 3, taunt: 0, supportOnly: !power,
    };
    const countHp = { 1204: 6, 1208: 30, 1196: 3 }[family];
    if (countHp) Object.assign(token, { countHp, runner: true, engineHits: true, animatedLoss: true,
      supportOnly: false, speed: 1, abilityText: '每秒流失最大受击次数的 20%。' });
    if (family === '8011') token.dogModule = blackboard(child.talentBlackboard);
    if (family === '1220' || family === '1221') {
      // [ASSUMED] Keep effective life near a third of the parent after 90% resistance.
      token.rebornGuard = blackboard(child.talentBlackboard)['dmg_res.damage_resistance'];
      token.life *= 1 - token.rebornGuard;
    }
    if (f === '1437') token.speed *= 2;
    if (family === '1145' || family === '1146') token.taunt = -1;
    if (family === '1145') token.volley = 2;
    if (family === '1581') token.volley = 3;
    if (family === '2128') {
      token.startTicks = Math.round(metadata.durations.Start * 10);
      u.adapted.bodyTicks = Math.round(meta.durations.Skill_2 * 10);
      if (!(token.startTicks > 0 && u.adapted.bodyTicks > 0)) throw Error('Missing body summon animation');
    }
    return { ...token, ...measureModel(token) };
  });
}
