import { seventh, seventhNames, laneEffects } from '../shared/rb_seventh.js';
import { sixth, spineAlias } from '../shared/rb_sixth.js';
import { seasonUnit } from './rb-season.mjs';
import { configureExpansion } from './rb-expansion.mjs';
import { expansion } from '../shared/rb_expansion.js';
import { assignAttackFx } from './rb-attack-fx.mjs';
import { prepareEngine, finishEngine } from './rb-native.mjs';
import { engineEnemies, sharedKits } from '../shared/rb_roster.js';
import { calibrateRoster, statTier } from './rb-calibration.mjs';
import { tunePairedUnit } from './rb-paired-tuning.mjs';
import { CORE_MODELS, cappedRange, MAX_UNIT_RANGE } from '../shared/rb_rules.js';
import { roster, passiveEnemies, specialActions, bosses } from '../shared/rb_roster.js';
import { applyBalance } from './rb-assignment.mjs';
import { animatedFamilyLoss, animatedLoss } from '../shared/rb_animated.js';
import { roleFor, canonicalRole } from '../shared/rb_roles.js';
import { openingText, noviceText, shellText } from '../shared/rb_abilityText.js';
import { airAuraText } from '../shared/rb_airAuras.js';
import { STATS_ONLY } from '../server/sim/content/enemies.js';
import { measureModel, readSkeleton } from './rb-geometry.mjs';
import fs from 'node:fs';
import { configure, selection } from './rb-selection.mjs';
import { recruitText } from '../shared/rb_recruits.js';
import { recruitSkill } from './rb-recruits.mjs';

// I 至 V 阶 综合价值分阈值（初版标尺，首跑后根据分布报告微调分位点）
const TIER_SCORE_CUTS = [
  { tier: 1, maxScore: 550 },
  { tier: 2, maxScore: 1350 },
  { tier: 3, maxScore: 3000 },
  { tier: 4, maxScore: 7200 },
  { tier: 5, maxScore: Infinity },
];

const TRAIT_PATTERNS = [
  { tag: 'deathBoom', re: /自爆|死亡.*伤害|倒下.*引爆|亡语/ },
  { tag: 'splash', re: /溅射|群体|范围.*伤害|爆破|AOE/ },
  { tag: 'stealth', re: /隐匿/ },
  { tag: 'berserk', re: /生命.*低于|狂暴|攻速.*提升/ },
  { tag: 'slowOnHit', re: /寒冷|冻结|停顿|减速/ },
  { tag: 'stunOnHit', re: /晕眩|眩晕|束缚/ },
  { tag: 'armorAura', re: /周围.*防御|光环|鼓舞/ },
  { tag: 'heal', re: /治疗|恢复.*生命/ },
  { tag: 'multiTarget', re: /同时攻击|多个目标|连射/ },
  { tag: 'summonMinion', re: /召唤/ },
  { tag: 'trueDamage', re: /真实伤害/ },
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function isEligibleEnemy(raw, handbook, spineSet) {
  const a = raw.attributes;
  if (!handbook || (raw.notCountInTotal?.m_value ?? raw.notCountInTotal)) return false;
  if ((a?.maxHp?.m_value ?? 0) <= 0) return false;
  if ((a?.moveSpeed?.m_value ?? 0) <= 0) return false; // 排除静止装置/路障
  if (raw.applyWay?.m_value === 'NONE' && handbook.damageType !== 'HEAL') return false;
  if (spineSet && !spineSet.has(raw.id)) return false;
  return true;
}

export function extractTraitsAndAbilityMult(raw, handbook, valuationCfg) {
  const text = (handbook.abilityList || []).map((x) => x.text || '').join(' ');
  const traits = TRAIT_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.tag);
  if (handbook.damageType === 'HEAL' && !traits.includes('heal')) traits.push('heal');
  const hasPhase2 = /重生|复活|第二形态|转阶段|首次倒下/.test(text);
  if (hasPhase2) traits.push('hasPhase2');

  let mult = 1.0;
  for (const tag of traits) {
    const m = valuationCfg.abilityMultipliers[tag] ?? 1.0;
    // 衰减累乘，防止多词条直接爆顶
    mult *= 1 + (m - 1) * (mult === 1.0 ? 1.0 : 0.65);
  }
  mult = Math.min(mult, valuationCfg.maxAbilityMultiplierCap);
  return { traits, hasPhase2, abilityMult: Number(mult.toFixed(3)) };
}

export function calcValuation(raw, handbook, abilityMult) {
  const a = raw.attributes;
  const hp = a.maxHp.m_value;
  const atk = a.atk.m_value;
  const def = a.def.m_value;
  const res = Math.min(a.magicResistance.m_value, 85);
  const bat = Math.max(a.baseAttackTime.m_value || 2.0, 0.5);

  const kDmg = handbook.damageType === 'MAGIC' ? 1.25 : handbook.damageType === 'HEAL' ? 1.1 : 1.0;
  const kRange = raw.applyWay?.m_value === 'RANGED' ? 1.2 : 1.0;
  const kAir = raw.motion?.m_value === 'FLY' ? 1.25 : 1.0;
  const edps = (atk / bat) * kDmg * kRange * kAir;

  const lvl = raw.levelType?.m_value;
  const kLevel = lvl === 'BOSS' ? 1.35 : lvl === 'ELITE' ? 1.15 : 1.0;
  // Defence and health cannot buy a higher offensive tier.
  const statScore = 4.25 * Math.max(edps, 10) * kLevel;
  const totalValue = statScore * abilityMult;
  return { statScore, totalValue, rawHp: hp, rawAtk: atk, rawDef: def, rawRes: res, bat };
}

export function assignPrimaryTier(totalValue, levelType, hasPhase2) {
  if (hasPhase2 && levelType === 'BOSS' && totalValue >= 5800) return 5;
  const found = TIER_SCORE_CUTS.find((c) => totalValue < c.maxScore);
  return found ? found.tier : 5;
}

export function assignSecondaryGroup(raw, handbook, traits, tierAvg) {
  const a = raw.attributes;
  let roleGroup = 'MELEE_DPS';

  if (raw.motion?.m_value === 'FLY') {
    roleGroup = 'AIR';
  } else if (
    handbook.damageType === 'HEAL' ||
    traits.includes('armorAura') ||
    traits.includes('summonMinion')
  ) {
    roleGroup = 'SUPPORT';
  } else if (traits.includes('splash') || traits.includes('deathBoom')) {
    roleGroup = 'AOE';
  } else if (raw.applyWay?.m_value === 'RANGED') {
    roleGroup = handbook.damageType === 'MAGIC' ? 'RANGED_ARTS' : 'RANGED_PHYS';
  } else if (
    a.def.m_value >= tierAvg.def * 1.3 ||
    a.maxHp.m_value >= tierAvg.hp * 1.35 ||
    a.moveSpeed.m_value <= 0.75
  ) {
    roleGroup = 'TANK';
  }

  const implTier =
    raw.levelType?.m_value === 'BOSS' ? 'S2_CUSTOM' : traits.length > 0 ? 'S1_TRAIT' : 'S0_STAT';

  const targetMask =
    roleGroup === 'RANGED_PHYS' ? 'AIR_FIRST' : raw.applyWay?.m_value === 'RANGED' ? 'ALL' : 'GROUND';

  return { roleGroup, implTier, targetMask };
}

/**
 * 同阶反向裸属性软压缩 + 分职能护甲/法抗封顶（防方舟减算护甲抛光与机制怪超模）
 */
export function calibrateStatsForTier(entry, valuationCfg) {
  const target = valuationCfg.tierStatTargets[String(entry.tier)];
  const caps = valuationCfg.roleDefenseCaps[entry.roleGroup];

  // 机制占模越大，同阶裸面板预算越克制
  const budgetRatio = 1 / entry.abilityMult;
  const rawDps = entry.rawAtk / entry.bat;

  const hpScale = clamp((target.hp * budgetRatio) / Math.max(entry.rawHp, 1), 0.25, 4.0);
  const dpsScale = clamp((target.dps * budgetRatio) / Math.max(rawDps, 1), 0.25, 4.0);

  // 保留一定原始个体差异（0.90x ~ 1.15x 软钳制）
  const calibratedHp = Math.round(
    clamp(entry.rawHp * hpScale, target.hp * budgetRatio * 0.9, target.hp * budgetRatio * 1.15),
  );
  const calibratedAtk = Math.round(
    clamp(
      entry.rawAtk * dpsScale,
      target.dps * entry.bat * budgetRatio * 0.9,
      target.dps * entry.bat * budgetRatio * 1.15,
    ),
  );

  const def = Math.round(clamp(entry.rawDef, caps.def[0], caps.def[1]));
  const res = Math.round(clamp(entry.rawRes, caps.res[0], caps.res[1]));

  // V 阶高频速射物理单位防抛光补丁
  const isFastPhysT5 = entry.tier === 5 && entry.damageType === 'PHYSICAL' && entry.bat <= 1.0;
  const ignoreDefPct = isFastPhysT5 ? 0.5 : 0;

  return {
    hp: calibratedHp,
    atk: calibratedAtk,
    def,
    res,
    bat: entry.bat,
    ignoreDefPct,
  };
}

import { parseSkel } from './assets/skel.mjs';
import { linked } from './deploy-paths.mjs';
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const cfg = read('data/rb_config.json');
const v = cfg.tierValuation;
const hb = read('.cache/gamedata/excel/enemy_handbook_table.json').enemyData;
const db = read('.cache/gamedata/levels/enemydata/enemy_database.json').enemies;
const chars = read('.cache/gamedata/excel/character_table.json');
const taunt = (raw) => (raw > 0 ? 1 : 0);
const report = { scanned: db.length, missing: [], skipped: [], tiers: {} };
const metadata = new Map();
function model(sub) {
  const moving = sub.startsWith('spine/move/');
  const roots = moving ? ['.cache/', 'public/assets/local/', 'public/assets/'] : ['public/assets/', 'public/assets/local/'];
  for (const root of roots) {
    const prefix = root === '.cache/' ? 'assets/local/' : root.slice(7);
    const dir = prefix + sub;
    const folder = root + sub;
    if (!fs.existsSync(folder)) continue;
    const files = fs.readdirSync(folder).sort();
    const expected = 'build_' + sub.split('/').at(-1) + '.skel';
    for (const file of files.filter((f) => f.endsWith('.skel'))) {
      if (moving && file !== expected) continue;
      const atlas = file.replace('.skel', '.atlas');
      if (!files.includes(atlas)) continue;
      const pages = fs
        .readFileSync(folder + '/' + atlas, 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.endsWith('.png'));
      if (!pages.length || pages.some((f) => !files.includes(f))) continue;
      try {
        const bytes = fs.readFileSync(folder + '/' + file);
        if (moving && bytes[0] === 123) continue;
        // The local mirbst export is Spine 3.8 JSON under a binary suffix.
        // Pixi selects the loader by URL. Keep the original extraction intact.
        if (bytes[0] === 123) {
          const path = '/' + dir + '/' + file.replace(/\.skel$/, '.json');
          const dest = 'public' + path;
          if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(bytes)) {
            if (linked(process.cwd(), dest)) {
              throw Error('Linked assets require a matching JSON skeleton: ' + path);
            }
            fs.writeFileSync(dest, bytes);
          }
          const { animations } = readSkeleton(path);
          metadata.set(path, {
            animations: animations.map((a) => a.name),
            durations: Object.fromEntries(animations.map((a) => [a.name, a.duration])),
            hits: Object.fromEntries(animations.map((a) => [a.name, a.timelines.flatMap((t) =>
              (t.events ?? []).filter((e) => /^onattack$/i.test(e.data.name)).map((e) => e.time))])),
          });
          return path;
        }
        const meta = parseSkel(bytes);
        if (moving && !(meta.durations.Move > 0)) continue;
        metadata.set('/' + dir + '/' + file, meta);
        const { animations } = meta;
        if (animations.length) return '/' + dir + '/' + file;
      } catch (err) {
        report.skipped.push([file, err.message]);
      }
    }
  }
  return null;
}

import { originals, edition, enemyKits, bossKits } from './rb-sources.mjs';
const skillTable = read('.cache/gamedata/excel/skill_table.json');
report.preview = [];
report.excluded = 0;
const names = new Map();
for (const { Key: id, Value } of db) {
  const raw = Value[0]?.enemyData;
  if (!hb[id] || !raw) continue;
  const book = { ...hb[id], damageType: hb[id].damageType?.[0] };
  const name = (book.name || raw.name.m_value).trim();
  if (
    id !== 'enemy_9012_acloon' && !sixth[id] && !seventh[id] && !engineEnemies.has(id) &&
    !passiveEnemies.has(id) &&
    !specialActions.has(id) &&
    !bosses[id] &&
    (!isEligibleEnemy(raw, book) || !(raw.attributes.atk.m_value > 0 || book.damageType === 'HEAL'))
  )
    continue;
  if (id === 'enemy_2028_syevil') {
    const skel = model('spine/enemy/' + id);
    if (skel)
      report.preview.push({ id, name, skel, ...measureModel({ id, skel }) });
  }
  if (!roster.has(id) && !selection[id] && !['1002', '1254', '1255', '10147'].includes(id.split('_')[1])) {
    report.excluded++;
    continue;
  }
  if (names.has(name)) continue;
  const skel = model('spine/enemy/' + (spineAlias[id] ?? id)) || model('spine/enemy/' + raw.prefabKey.m_value);
  if (!skel) {
    report.missing.push(id);
    continue;
  }
  const family = id.split('_')[1];
  const traits = extractTraitsAndAbilityMult(raw, book, v);
  if (['1020', '1291'].includes(family)) traits.traits = traits.traits.filter((t) => t !== 'stealth');
  if (['1018', '1024', '1082'].includes(family) && !traits.traits.includes('splash'))
    traits.traits.push('splash');
  if (family === '1080') traits.traits.push('armorAura');
  const stats = calcValuation(raw, book, traits.abilityMult);
  const tier =
    roster.get(id)?.tier ??
    (selection[id]
      ? 4
      : Math.min(3, assignPrimaryTier(stats.totalValue, raw.levelType.m_value, traits.hasPhase2)));
  names.set(name, { id, name, skel, tier, raw, book, ...stats, ...traits });
}

// Collapse stat-only variants. Keep changes in mechanics even inside one family.
const families = new Map();
report.groups = [];
for (const e of names.values()) {
  const { raw, book, id, traits } = e;
  e.family = id.split('_')[1];
  e.skills = (raw.skills || [])
    .map((s) => s.prefabKey)
    .filter(Boolean)
    .sort();
  const signature = JSON.stringify([
    roster.has(id) ? id : null,
    e.family,
    raw.applyWay.m_value,
    raw.motion.m_value,
    raw.attributes.tauntLevel?.m_value,
    book.damageType,
    traits,
    e.skills,
  ]);
  if (!families.has(signature)) families.set(signature, []);
  families.get(signature).push(e);
}
const records = [...families.values()].map(([e, ...rest]) => {
  if (rest.length) report.groups.push({ keep: e.name, variants: rest.map((r) => r.name) });
  return e;
});
const statGroups = Object.groupBy(records.filter((u) => u.family !== '9012' && !sixth[u.id] && (!seventh[u.id] || u.id === 'enemy_1002_nsabr')), (u) => statTier(u, v.balance));
const units = records.map((e) => {
  const group = statGroups[statTier(e, v.balance)];
  const avg = (k) => group.reduce((a, b) => a + b[k], 0) / group.length;
  const role = assignSecondaryGroup(e.raw, e.book, e.traits, { hp: avg('rawHp'), def: avg('rawDef') });
  const damageType = { MAGIC: 'ARTS', TRUE: 'TRUE', HEAL: 'ARTS' }[e.book.damageType] || 'PHYSICAL';
  const stats = calibrateStatsForTier({ ...e, ...role, damageType, tier: statTier(e, v.balance) }, v);
  const { id, name, skel, tier, traits } = e;
  return {
    id,
    name,
    skel,
    tier,
    traits,
    damageType,
    ...role,
    ...stats,
    family: e.family,
    mass: e.raw.attributes.massLevel?.m_value ?? 1,
    taunt: taunt(e.raw.attributes.tauntLevel?.m_value),
    skills: e.skills,
    speed: clamp(e.raw.attributes.moveSpeed.m_value, 0.65, 2) * cfg.sim.baseUnitMoveSpeedTilesPerSec,
    range: e.raw.applyWay.m_value === 'RANGED' ? clamp(e.raw.rangeRadius.m_value * 1.6, 3, MAX_UNIT_RANGE) : 0.8,
    healOnly: e.book.damageType === 'HEAL',
    supportOnly: e.book.damageType === 'NO_DAMAGE' && role.roleGroup === 'SUPPORT',
    siegeTag: /建筑|攻城/.test(e.book.description),
    original: !!originals[id],
    burst: null,
  };
});
// Apply live ranks before computing the skill budget and tier calibration.
const operatorTiers = { rb_op_kalts2: 5, rb_op_sbell2: 5, rb_op_svash2: 3 };
for (const op of read('data/rb_operator_overrides.json').mobileOperators) {
  op.tier = operatorTiers[op.id] ?? op.tier;
  const skel = model('spine/op/' + op.charId + '/front');
  const motion = model('spine/move/' + op.charId);
  const hover = !motion && op.id === 'rb_op_kalts2';
  const move = hover ? skel : motion;
  if (!skel) {
    report.missing.push(op.charId);
    continue;
  }
  const target = v.tierStatTargets[op.tier];
  const factor = Math.min(
    1.85,
    op.traits.reduce((m, t) => m * v.abilityMultipliers[t], 1),
  );
  units.push({
    ...op,
    mass: op.roleGroup === 'TANK' ? 3 : 1,
    taunt: taunt(chars[op.charId]?.phases.at(-1)?.attributesKeyFrames.at(-1)?.data.tauntLevel),
    skel,
    move,
    ...(hover ? { idleClip: 'Idle', moveClip: 'Idle' } : {}),
    hp: Math.round(target.hp / factor),
    bat: 1,
    atk: Math.round(target.dps / factor),
    def: 240,
    res: 20,
    speed: 1.35,
    range: 6,
  });
}
report.backlog = [];
for (const u of units) {
  const meta = metadata.get(u.skel);
  u.modelId = u.charId || u.id;
  if (!u.charId) {
    // Both the imported and local adapters use the same displacement checks.
    const attr = names.get(u.name)?.raw.attributes;
    if (attr?.levitateImmune?.m_value) u.levitateImmune = true;
    if (attr?.groundBoundImmune?.m_value) u.groundBoundImmune = true;
  }
  const entry = roster.get(u.id);
  if (entry) {
    const raw = names.get(u.name).raw,
      o = originals[u.id],
      f = u.family;
    const nativeHandler = enemyKits[u.id] || (engineEnemies.has(u.id) && bossKits[u.id]);
    if ((entry.mode === '原项目技能' && !nativeHandler) || (entry.mode === '原项目基础' && !STATS_ONLY[u.id]))
      throw Error('Missing implementation ' + u.id);
    u.nativeMode = entry.mode;
    u.edition = edition[u.id];
    u.role = entry.role;
    if (hb[u.id]?.enemyLevel === 'BOSS') u.boss = true;
    u.traits = [];
    u.siegeTag = false;
    u.implTier = nativeHandler && entry.mode === '原项目技能' ? 'NATIVE' : 'DATA';
    u.abilityText = (o?.abilities || hb[u.id].abilityList || [])
      .map((a) => a.text.replace(/<([一-鿿][^<>]*)>/g, '「$1」').replace(/<[^>]*>/g, ''))
      .join(' · ');
    if (o) {
      if (f === '10087') u.nativeAmmo = { initial: o.sp.initSp, max: o.sp.maxSp };
      u.bat = o.stats.bat;
      u.taunt = taunt(o.stats.tauntLevel);
      u.damageType = o.stats.dmgType === 'arts' ? 'ARTS' : 'PHYSICAL';
      if (o.applyWay === 'ALL') {
        u.range = o.stats.rangeRadius * 1.6;
        u.targetMask = 'ALL';
      }
      u.immunities = o.stats.immunities;
      if (o.stats.hpRecoveryPerSec) u.regenRatio = o.stats.hpRecoveryPerSec / o.stats.maxHp;
      // 御4 uses RB's per-tick physical reduction instead of the native timed DEF buff.
      if (nativeHandler && !expansion[u.id] && !['1017', '1267', '1321'].includes(f))
        u.native = {
          talent: o.talents.bb,
          skills: o.skills,
          raw: { stats: { rawRangeRadius: o.stats.rawRangeRadius } },
        };
    }
    const bb = Object.fromEntries((raw.talentBlackboard || []).map((x) => [x.key, x.value]));
    if (raw.attributes.epResistance?.m_value) u.epResistance = raw.attributes.epResistance.m_value;
    if (raw.attributes.epDamageResistance?.m_value) u.epDamageResistance = raw.attributes.epDamageResistance.m_value;
    if (raw.attributes.palsyImmune?.m_value) u.immunities = { ...u.immunities, palsy: true };
    // The default Stronghold encounter overrides the base form's toxin to
    // 5%. RB selects the handbook form, whose talent is 10% on both variants.
    if (f === '1439') u.native.talent = { ...u.native.talent, '1.ep_damage_ratio': bb['1.ep_damage_ratio'] };
    if (passiveEnemies.has(u.id)) {
      u.supportOnly = true;
      u.range = 0;
      if (f === '2085') {
        u.auraRange = 0;
        u.frontGuard = true;
        u.taunt = 1;
      } else {
        // Only persistent support auras expand. Bombs and pulsed attacks use separate radii.
        u.roleGroup = 'AIR';
        const base = f === '1017' ? cfg.sim.auraRadius : f === '1430' ? bb['takeDmg.range_radius']
          : f === '1042' ? u.native.talent['defup.range_radius'] : o.stats.rangeRadius;
        // [ASSUMED] Only the P variant gains an additional 1.5 tiles.
        u.auraRange = base + cfg.sim.airAuraBonus + (u.id === 'enemy_1355_mrfly_2' ? 1.5 : 0);
        if (f === '1017') {
          u.auraRange = 5.5;
          u.physicalAura = cfg.sim.defdrnReduction;
          u.implTier = 'S2_CUSTOM';
        }
        if (f === '1042') {
          u.hostileAura = true;
          u.native.talent = { ...u.native.talent, 'defup.range_radius': u.auraRange };
        }
        if (f === '1430') u.chalice = { radius: u.auraRange, share: bb['takeDmg.damage_scale'] };
      }
    }
    if (specialActions.has(u.id)) {
      u.pulseOnly = true;
      u.supportOnly = false;
      u.targetMask = 'GROUND';
      u.range = 0.75;
    }
    if (f === '1267') Object.assign(u, { idleClip: 'F_Idle', moveClip: 'F_Move' });
    if (f === '1267')
      u.pollution = {
        radius: bb['PollutedDie.projectile_range'],
        ticks: 10 * bb['PollutedDie.projectile_life_time'],
        // [ASSUMED] Keep the same 2:1 ground/air ratio as tank pollution.
        ground: bb['PollutedDie.polluted_damage_low'] * 3,
        air: bb['PollutedDie.polluted_damage_high'] * 3,
      };
    if (f === '1270') {
      const key = 'Bleeding.attack@bleeding_damage';
      u.native.talent = { ...u.native.talent, [key]: Math.round(bb[key] * 1.3) };
    }
    if (f === '10054') u.native.talent = { ...u.native.talent, 'aoe.atk_scale': 1.5 };
    if (f === '10097') u.frontGuard = true;
    // [ASSUMED] Keep the Stronghold facing checks. Reduce frontal mitigation
    // and apply it to post-armour damage, so normal physical hits still matter.
    if (f === '10097' || f === '2085') {
      const key = f === '10097' ? 'weakness.damage_resistance' : 'Weakness.damage_resistance';
      u.native.talent = { ...u.native.talent, [key]: f === '10097' ? 0.35 : 0.45 };
    }
    if (f === '1152') {
      u.stabStep = bb['damage_trigger.hp_ratio'];
      u.stabCount = 0;
      u.damageType = 'ARTS';
    }
    if (f === '1074' || f === '1439') {
      u.wakeTicks = Math.ceil(meta.durations.Skill_Begin * 10);
      if (!(u.wakeTicks > 0 && meta.durations.Skill_Move && meta.durations.Skill_Idle))
        throw Error('Missing stance ' + u.id);
    }
    if (f === '1074') {
      u.damageType = 'ARTS';
      u.traits = ['multiTarget'];
      u.maxTargets = 2;
      u.targetMask = 'ALL';
      u.range = raw.rangeRadius.m_value * 1.6;
      u.dormant = true;
      u.wakeSpeed = bb['revive.move_speed'];
    }
    if (f === '1321') {
      const child = 'enemy_1269_nhfly';
      const skel = model('spine/enemy/' + child);
      if (!skel || !meta.durations.Skill) throw Error('Missing summon ' + child);
      const skill = o.skills.find((s) => s.prefabKey === 'BornBugs');
      u.brood = {
        skel,
        modelId: child,
        name: hb[child].name,
        // The first brood leaves with the summoner. Subsequent waves use the Skill wind-up.
        interval: u.id === 'enemy_1321_wdarft' ? 75 : skill.cooldown * 10,
        first: u.id === 'enemy_1321_wdarft' ? 0 : skill.initCooldown * 10,
        windup: Math.ceil(meta.durations.Skill * 10),
      };
      u.implTier = 'DATA';
      u.range = 4;
      u.roleGroup = 'AIR';
      u.targetMask = 'ALL';
    }
    if (f === '10054') {
      u.pulseOnly = true;
      u.range = 0.85;
      u.damageType = 'ARTS';
      u.supportOnly = false;
      u.auraRange = 1.6;
    }
    if (f === '1062') u.native.selfDamageRatio = o.talents.bb['periodic_damage.damage'] / o.stats.maxHp;
    if (f === '1072')
      u.native.talent = {
        ...o.talents.bb,
        'firstattack.atk_scale': o.talents.bb['firstattack.atk_scale'] * 0.28,
      };
    if (bosses[u.id]) {
      u.leader = f;
      u.abilityText = bosses[u.id].hint;
      u.roleGroup = f === '2082' ? 'TANK' : f === '2089' ? 'MELEE_DPS' : 'RANGED_ARTS';
      u.damageType = ['3002', '1528', '2039', '1503', '1510'].includes(f) ? 'ARTS' : 'PHYSICAL';
      u.range = ['3002', '1528', '2039', '1503', '1510'].includes(f) ? 4 : 0.9;
      u.targetMask = u.range > 2 ? 'ALL' : 'GROUND';
      if (f === '1510') u.range = 4.2;
      if (f === '1506') {
        u.roleGroup = 'TANK';
        u.taunt = 1;
        u.commandAura = { atk: bb['strength.atk'], def: Math.round(bb['strength.def'] * 0.35) };
      }
      if (f === '2039') {
        u.healOnly = false;
        u.supportOnly = false;
        u.bat = 3;
        u.range = 4.5;
      }
      u.bossData = {
        bb: { ...bb, ...bosses[u.id].bbOverrides },
        skills: Object.fromEntries(
          (raw.skills || []).map((s) => [
            s.prefabKey,
            {
              cost: s.spCost,
              cd: Math.round(s.cooldown * 10),
              initial: Math.round(s.initCooldown * 10),
              bb: Object.fromEntries((s.blackboard || []).map((x) => [x.key, x.value])),
            },
          ]),
        ),
        clips: Object.fromEntries(
          meta.animations.map((name) => [name, Math.ceil(meta.durations[name] * 10)]),
        ),
      };
      // [ASSUMED] First spear four seconds after recovery, normal cooldown thereafter.
      if (f === '1506') u.bossData.skills['throwspear[Rage]'].initial = 40;
      u.bossData.hits = Object.fromEntries(
        Object.entries(meta.hits).map(([k, v]) => [k, v.map((t) => Math.round(t * 10))]),
      );
      const token = { 2082: 'enemy_2068_skzirn', 2089: 'enemy_2090_skzjbc' }[f];
      if (token)
        u.bossData.token = {
          modelId: token,
          name: hb[token].name,
          skel: model('spine/enemy/' + token),
          role: '辅助',
          roleGroup: 'SUPPORT',
          bat: 1,
          damageType: 'PHYSICAL',
        };
      if (f === '2039')
        u.bossData.token = {
          modelId: 'enemy_2040_syrott',
          name: hb.enemy_2040_syrott.name,
          role: '辅助',
          roleGroup: 'SUPPORT',
          bat: 3,
          damageType: 'ARTS',
        };
      if (f === '2082') u.taunt = 1;
      u.idleClip = { 1506: 'Idle_1', 2082: 'C1_Idle', 2089: 'A_Idle' }[f] || 'Idle';
      u.moveClip = { 1506: 'Move_1', 2082: 'C1_Move', 2089: 'B_Move' }[f] || 'Move';
    }
    if (f === '1044' && raw.attributes.hpRecoveryPerSec?.m_value)
      u.regenRatio = raw.attributes.hpRecoveryPerSec.m_value / raw.attributes.maxHp.m_value;
    if (f === '1153') u.finisher = true;
    const nativeAdapters = {
      ...sharedKits,
      enemy_1182_flasrt_3: 'enemy_1183_mlasrt',
      enemy_1183_mlasrt_3: 'enemy_1183_mlasrt',
      enemy_1249_lysdb: 'enemy_1249_lysdb_2',
      enemy_1025_reveng_2: 'enemy_1025_reveng',
      enemy_1150_dsjely: 'enemy_1148_dssbr',
    };
    if (nativeAdapters[u.id]) {
      u.native = {
        talent: bb,
        skills: (raw.skills || []).map((s) => ({
          ...s,
          bb: Object.fromEntries((s.blackboard || []).map((b) => [b.key, b.value])),
        })),
        raw: { stats: { rawRangeRadius: raw.rangeRadius.m_value } },
      };
      u.kitId = nativeAdapters[u.id];
    }
    if (['1020', '1291'].includes(f)) {
      u.trueSight = true;
      u.trueSightRadiusTiles = bb['antiinvi.range_radius'] ?? bb['aura.range_radius'];
    }
    if (['1047', '1068'].includes(f)) {
      const s = raw.skills[0];
      u.onNth = { n: s.spCost + 1, status: f === '1047' ? 'stun' : 'cold', duration: s.blackboard[0].value };
    }
    if (f === '1080') u.commandAura = { atk: bb['strength.atk'], def: bb['strength.def'] };
    if (f === '1507')
      Object.assign(u, {
        healOnly: true,
        traits: ['heal'],
        healCount: 3,
        range: 5,
        regenAura: bb['healaura.hp_recovery_per_sec'],
      });
    if (['1018', '1024', '1076'].includes(f))
      u.tileSplash = {
        shape: f === '1024' ? 'box' : 'plus',
        scale: bb['aoe.attack@bsthmr_range.atk_scale'] ?? 1,
      };
    if (f === '1256')
      Object.assign(u, {
        maxTargets: 4,
        traits: ['multiTarget'],
        rangedScale: bb['Passive.attack@ranged.atk_scale'],
      });
    // [ASSUMED] Only the IV variant pays reduced contact HP and gets stronger neural pulses.
    if (u.id === 'enemy_1439_dslntf_2')
      Object.assign(u.native.talent, { '3.hp_ratio': 0.07, '1.ep_damage_ratio': 0.16 });
    if (f === '1500') {
      u.targetMask = 'GROUND';
      u.native.talent = { ...u.native.talent, 'atkup.hp_ratio': 0.8, 'atkup.atk': 0.7, 'defdown.def': -0.65 };
    }
    if (f === '1057') u.volley = 3;
    if (u.id === 'enemy_1320_wdrrl_2' || u.id === 'enemy_1062_rager_2') u.roleGroup = 'MELEE_DPS';
    const hint = {
      1267: '倒下后留下半径 2 格的污染区域，持续 8 秒。每秒对敌方地面单位造成 50 点真实伤害，对空中单位造成 25 点。同类区域不叠加。',
      10087: openingText.swordsman,
  10156: noviceText,
      1320: `首次攻击对目标周围 ${cfg.sim.wdrrlFirstAoeRadius} 格内的其他敌人造成攻击力 150% 的物理伤害。不使用阻挡数。`,
      1074: '待命时向前移动但不攻击，首次受伤后进入临战状态，移速翻倍，同时攻击至多两个目标，造成法术伤害。',
      1152: '不普攻。每累计损失 15% 最大生命时，对周围 1.8 格内的敌军造成攻击力 100% 的法术伤害与等量神经损伤。每个阈值仅触发一次。',
      10097: openingText.designer,
      1439:
        `首次受伤后移速变为 4 倍，每秒对周围 2.5 格的敌人造成攻击力 ${u.id === 'enemy_1439_dslntf_2' ? 16 : 10}% 的神经损伤。接触地面敌人时每 2 秒造成 150% 物理伤害，并损失自身最大生命的 ` +
        Math.round((u.native?.talent['3.hp_ratio'] ?? bb['3.hp_ratio']) * 100) +
        '%。',
      1321: openingText.seeds,
      10054: '每秒对周围 1.6 格的地面目标造成法术伤害和灼燃损伤，免疫停顿。',
      1062: '每秒损失约 1.67% 最大生命。按原表损失比例换算。',
      1072: '移动时逐渐加速，接敌首击追加速度倍率伤害，眩晕或束缚会重置加速。',
      1160: '每第 ' + ((o?.skills?.[0]?.spCost ?? 2) + 1) + ' 次攻击眩晕目标，本地图没有深水。',
      1389: '隐匿。此地图没有紧急供暖器。',
      10031: '隐匿。此地图没有狂欢时刻。',
      10094: '近战攻击附带神经损伤。此地图没有摄影区域。',
      10099: '远程攻击附带神经损伤。此地图没有摄影区域。',
      2085: openingText.round,
      1069: '攻击冻结目标时造成 3 倍伤害',
      1161: '对目标和周围四格造成法术伤害及攻击力 80% 的侵蚀损伤。累积满后造成物理伤害并永久降低防御',
      1057: '锁定同一目标连续射击 3 次，每次独立计算护甲。此地图没有指挥终端',
      1291: '使周围 1.3 格内的对手失去隐匿效果。此地图没有沼泽',
      1402: '受击后使攻击者暴露 5 秒，期间其受到的伤害提高 20%',
      1020: '侦测周围 3.3 格内的隐匿对手',
      1080: '周围 3 格内友军攻击力 +10%，防御力 +100，同类不叠加',
      1507: '同时治疗 3 人，周围 3 格内友方单位自身自然回复速度加倍',
      1045: '每第 3 次攻击使目标眩晕 7 秒',
      1174: '折射，固有嘲讽 1。附近有深池伙友影刃时，降低周围对手攻速',
      1175: '隐匿。靠近深池伙友卫队时，缩短攻击间隔',
      1500: '接敌时对近战目标普通攻击。未接敌时发射榴弹，造成范围伤害并降低防御力 65%，持续 5 秒。生命低于 80% 时攻击力提高 70%。',
      1256: '同时攻击最多 4 个目标，远程伤害降低 50%',
      1329:
        '每次受伤损失一层防御和法抗，按 2v2 基础面板等比折算，共 ' + bb['def_reduce.max_stack_cnt'] + ' 层',
    };
    u.abilityText = airAuraText(u) || hint[f] || u.abilityText;
    const shellRadius = v.balance.mechanism[u.id]?.shellRadius;
    if (shellRadius != null) {
      u.native.shellRadius = shellRadius;
      u.abilityText = shellText(shellRadius);
    }
    if (f === '1022') u.abilityText = '首次接敌释放枷锁，持续束缚单体并造成法术伤害。';
    if (f === '1255') u.abilityText = '超负载期间连续攻击并眩晕目标。';
    if (u.onNth)
      u.abilityText =
        '每第 ' +
        u.onNth.n +
        ' 次攻击施加' +
        (u.onNth.status === 'cold' ? '寒冷' : '眩晕') +
        ' ' +
        u.onNth.duration +
        ' 秒';
    if (u.regenRatio) u.abilityText = '每秒自然回复 ' + +(u.regenRatio * 100).toFixed(2) + '% 最大生命值';
    if (f === '1501') {
      u.maxTargets = 2;
      u.traits = ['multiTarget'];
    }
    seasonUnit(u, bb, raw, meta);
    if (f === '1415' || f === '10043') u.targetMask = 'GROUND';
    if (f === '10124') {
      u.moveClip = 'Move_Loop';
      u.targetMask = 'GROUND';
      u.abilityText = '地面近战，嘲讽值 1，优先吸引攻击。当前地图没有矿工游击队和指挥官指令。';
    }
    if (f === '1081') u.taunt = taunt(o.talents.bb['taunt.taunt_level']);
    if (engineEnemies.has(u.id) || sharedKits[u.id]) {
      if (sharedKits[u.id]) {
        if (!enemyKits[u.kitId]) throw Error('No shared kit ' + u.id);
        u.native.raw.effectRef = u.kitId;
        u.bat = raw.attributes.baseAttackTime.m_value;
        u.damageType = originals[u.kitId].stats.dmgType === 'arts' ? 'ARTS' : 'PHYSICAL';
      }
      const bbStr = Object.fromEntries(
        (raw.talentBlackboard || []).filter((t) => t.valueStr).map((t) => [t.key, t.valueStr]),
      );
      prepareEngine(u, o ?? { talents: { bb, bbStr }, stats: u.native.raw.stats }, meta);
      const key = {
        2016: 'enemy_2017_csphts',
        1162: 'enemy_1161_tidmag',
        1364: 'enemy_1367_dseed',
        1363: 'enemy_1367_dseed',
        1197: 'enemy_1198_msfshu_2',
        1195: 'enemy_1196_msfyin',
        1209: 'enemy_1210_msfden_2',
      }[f];
      if (key) {
        const o2 = originals[key],
          st = o2.stats,
          skel = model('spine/enemy/' + key);
        if (!skel || !hb[key] || !fs.existsSync('public/assets/local/rb/faces/' + key + '.png'))
          throw Error('Missing child ' + key);
        const family = key.split('_')[1],
          count = ['1210', '1196', '1198'].includes(family),
          inert = count || family === '1367';
        const clips = Object.fromEntries(
          Object.entries(metadata.get(skel).durations).map(([n, d]) => [n, Math.ceil(10 * d)]),
        );
        u.engine.child = {
          unitId: key,
          modelId: key,
          family,
          name: hb[key].name,
          skel,
          role: '召唤物',
          roleGroup: 'SUMMON',
          tier: u.tier,
          damageType: st.dmgType === 'arts' ? 'ARTS' : 'PHYSICAL',
          traits: [],
          range: st.rangeRadius > 0 ? st.rangeRadius * 1.6 : 0.85,
          targetMask: st.rangeRadius > 0 ? 'ALL' : 'GROUND',
          air: false,
          minion: true,
          speed: family === '1367' ? 0 : st.moveSpeed * cfg.sim.baseUnitMoveSpeedTilesPerSec,
          bat: st.bat || 1,
          def: 0,
          res: st.res || 0,
          taunt: 0,
          interval: Math.max(1, Math.round((st.bat || 1) * 10)),
          cd: 0,
          attackClip: !inert ? 'Attack' : null,
          windupTicks: 3,
          attackSeconds: clips.Attack / 10 || 0.8,
          runner: count,
          supportOnly: inert,
          countHp: count ? st.maxHp : 0,
          abilityText: count
            ? '仅由阵亡效果生成，按受击次数扣除生命。抵达对方核心后消失。'
            : family === '1367'
              ? '血珀在原地持续损失生命。'
              : family === '2017'
                ? '闪避、穿甲与神经损伤，近身范围攻击。'
                : '攻击目标及其周围四格，附加侵蚀损伤。',
          engine: {
            talent: o2.talents.bb,
            skills: o2.skills,
            raw: { stats: { rawRangeRadius: st.rawRangeRadius } },
            clips,
            cast: {},
            reach: st.rangeRadius || 0.85,
          },
        };
      }
    }
    if (u.role === '坦克' && u.roleGroup !== 'AIR') u.roleGroup = 'TANK';
  }
  if (u.family === '9012') {
    const { stats, talents: { bb }, skills } = originals[u.id];
    const flame = skills.find((s) => s.prefabKey === 'Skill_2');
    const text = recruitText.acloon;
    Object.assign(u, { name: text.name, roleGroup: 'AIR', targetMask: 'ALL', range: stats.rangeRadius,
      moveClip: 'Move', attackClip: 'Attack', idleClip: 'Idle', abilityText: text.hint, reviewed: true,
      traits: ['multiTarget'], maxTargets: bb['1.attack@max_target'], burnAtk: bb['2.ep_damage_ratio'],
      fragility: bb['2.damage_scale'], elementImmune: true, damageType: 'ARTS', bat: stats.bat,
      casting: { type: 'acloon', name: text.skill, hint: text.hint, clip: 'Skill_Loop', mobile: true,
        active: flame.bb.hit_duration * 10, interval: 10, scale: flame.bb.atk_scale, radius: flame.bb.range_radius,
        cooldown: flame.cooldown * 10, initialSp: 0, channelled: true } });
  } else if (expansion[u.id]) {
    const source = names.get(u.name).raw;
    // This variant only carries a handbook. Its named sibling supplies the kingdom skill.
    const kit = u.id === 'enemy_1603_hlystp2'
      ? { ...source, skills: db.find((e) => e.Key === spineAlias[u.id]).Value[0].enemyData.skills } : source;
    configureExpansion(u, kit, meta, (id) => {
      const child = db.find((e) => e.Key === id)?.Value[0].enemyData;
      const skel = model('spine/enemy/' + (spineAlias[id] ?? id)) || model('spine/enemy/' + child.prefabKey.m_value);
      if (!skel || !fs.existsSync('public/assets/local/rb/faces/' + id + '.png')) throw Error('Missing summon ' + id);
      return { skel, child, name: hb[id]?.name ?? child.name.m_value, metadata: metadata.get(skel),
        damageType: hb[id]?.damageType?.[0] };
    });
  } else if (u.charId && recruitSkill(u, meta, v.tierStatTargets[u.tier], skillTable, chars)) {
    u.move ||= u.skel;
  } else configure(u, meta, v.tierStatTargets[u.tier]);
  if (u.charId && u.move && u.move !== u.skel && metadata.get(u.move)?.durations.Move > 0) {
    u.moveClip = 'Move';
  }
  if (u.seventh && u.name !== seventhNames[u.id]) throw Error('Check enemy translation ' + u.id);
  const terrainText = { 1158: openingText.diver, 1415: openingText.pack, 1425: openingText.chimera, 1427: openingText.nazg };
  if (terrainText[u.family]) u.abilityText = terrainText[u.family];
  if (laneEffects[u.family]) {
    u.laneEffect = true;
    u.abilityText = laneEffects[u.family];
  }
  if (u.family === '1255' || u.family === '1022') u.range = u.family === '1255' ? 1.05 : 3;
  if (u.family === '1022') u.casting.cooldown = Number.MAX_SAFE_INTEGER;
  u.role = canonicalRole(u.role ?? roleFor(u));
  const clip =
    u.attackClip ||
    u.engine?.forms.base.attack ||
    (['1267', '10123'].includes(u.family) && 'F_Attack') ||
    (u.family === '1074' && 'Skill_Attack') ||
    { 2082: 'C1_Attack', 2089: 'B_Attack', 1528: 'Attack_1' }[u.leader] ||
    (u.family === '1500' && meta.animations.find((n) => n === 'Combat')) ||
    meta.animations.find((n) => /^attack$|^attack_loop$/i.test(n)) ||
    meta.animations.find((n) => /^attack/i.test(n));
  if (!u.charId || u.reviewed) u.attackClip = clip;
  if (u.charId && u.casting && u.slot) {
    const key = 'skchr_' + u.charId.split('_').at(-1) + '_' + u.slot;
    const data = skillTable[key].levels.at(-1);
    u.casting.bb = Object.fromEntries(data.blackboard.map((b) => [b.key, b.value]));
    u.casting.name = data.name;
    u.casting.skillId = key;
    const talent = (i) => Object.fromEntries(
      chars[u.charId].talents[i].candidates.at(-1).blackboard.map(({ key, value }) => [key, value]),
    );
    if (u.casting.type === 'calcification') {
      const { bb } = u.casting;
      Object.assign(u.casting, {
        initialSp: data.spData.initSp, cooldown: data.spData.spCost * 10, active: data.duration * 10,
        scale: bb['attack@heal_scale'], slow: -bb['demkni_s_3.move_speed'], arts: bb['demkni_s_3.damage_scale'],
      });
    }
    if (u.casting.type === 'oni') {
      const { bb } = u.casting;
      Object.assign(u.casting, {
        initialSp: data.spData.initSp, cooldown: data.spData.spCost * 10, active: data.duration * 10,
        targets: bb['attack@max_target'], scale: 1 + bb.atk, lockTicks: bb.before_dead_duration * 10,
      });
    }
    if (u.casting.type === 'reprisal') {
      u.burnRatio = talent(0).ep_damage_ratio;
      u.footprint = { ...talent(1), field_atk_scale: 0.75 };
    }
    if (u.casting.type === 'veil') {
      const { talents } = read('data/chess.json').chess_char_6_20_a;
      Object.assign(u.casting, {
        initialSp: data.spData.initSp, cooldown: data.spData.spCost * 10,
        veilTicks: u.casting.bb.duration * 10, veilScale: u.casting.bb['agoat2_s_2[shield].atk_scale'],
      });
      u.elementHeal = 0.5; // wandermedic trait (character_table description)
      u.elementAura = talents[1].bb.ep_damage_resistance;
      u.hpAura = talents[1].bb.max_hp;
      u.elementRegen = talents[0].bb;
    }
    // [ASSUMED] Budget healing separately so medical shots don't inflate true damage.
    if (u.casting.type === 'refusal') {
      // [ASSUMED] Offset the closer firing position without reducing true damage or coverage.
      u.casting.healScale = 1.7;
      u.casting.healRadius = 3; // [ASSUMED] Reach the second line in mixed formations.
    }
    if (u.casting.type === 'haruka') u.casting.bb.levitate_duration = 3;
    if (u.casting.type === 'logos') u.casting.bb['attack@max_target'] = u.casting.targets;
    if (u.casting.type === 'palsy') {
      u.palsyTalent = talent(0);
      delete u.casting.bb.max_trigger_cnt;
    }
    if (data.durationType === 'AMMO') u.casting.ammo = u.casting.bb['attack@trigger_time'];
    if (key === 'skchr_wisdel_3') {
      // RB's clock is 10 ticks/s. Ammo skills recover SP only after the last shot.
      u.casting.cooldown = data.spData.spCost * 10;
      u.casting.initialSp = data.spData.initSp + 5; // [ASSUMED] Delay the first dense wave burst by 2s.
    }
    if (data.spData.spType === 'INCREASE_WHEN_ATTACK') u.casting.attackCost = data.spData.spCost;
  }
  // [ASSUMED] Start the local leader mechanics during the opening exchange.
  if (u.id === 'enemy_2039_syskad') {
    Object.assign(u.bossData.skills.Corrupt, { initial: 50, cd: 110, attackCharge: 20 });
    Object.assign(u.bossData.skills.change, { cost: 60, cooldown: 100 });
  }
  if (['1503', '3002'].includes(u.leader)) {
    // [ASSUMED] Scale the two Dragon Fire variants against high-tier HP.
    Object.assign(u.bossData.skills.DragonFire.bb, {
      'dragon_fire.baseDamage': 300, 'dragon_fire.addOnDamage': 60, 'dragon_fire.addOnDuration': 10,
    });
  }
  if (u.id === 'enemy_1503_talula') {
    const s = u.bossData.skills;
    Object.assign(s.DragonFire, { initial: 22, cd: 120 });
    Object.assign(s.DanceFire, { initial: 65, cd: 160 });
    for (const key of ['DanceFire', 'DanceFire[Half]'])
      Object.assign(s[key].bb, { range_radius: 4.5, atk_scale: 1.4 });
  }
  if (u.onNth && meta.animations.includes('Skill')) u.nthClip = 'Skill';
  // The long golem wind-up is telegraphed in the local Attack skeleton.
  // Play at authored speed unless even the whole attack interval is shorter.
  if (['1092', '10078', '2003'].includes(u.family)) {
    u.heavySwing = true;
    u.retryMelee = true;
  }
  const timing = (name) => {
    const duration = meta.durations[name] || 0.8;
    const event = clamp(meta.hits[name]?.[0] ?? duration * 0.3, 0.05, duration);
    const factor = Math.min(1, u.bat / duration, u.heavySwing ? 1 : 0.4 / event);
    return { seconds: duration * factor, ticks: Math.max(1, Math.round(event * factor * 10)) };
  };
  const normal = timing(clip);
  u.attackSeconds = normal.seconds;
  u.windupTicks = normal.ticks;
  if (u.nthClip) u.nthTiming = timing(u.nthClip);
  const motion = metadata.get(u.move) || meta;
  const walks =
    !!meta.durations[u.moveClip] ||
    motion.animations.some((n) => /^(move|run|walk)/i.test(n) && motion.durations[n] > 0);
  const attacks =
    u.pulseOnly ||
    passiveEnemies.has(u.id) ||
    !!meta.durations[u.attackClip] ||
    meta.animations.some((n) => /^attack/i.test(n) && meta.durations[n] > 0);
  const reason =
    entry &&
    ((!meta.durations[u.idleClip] && !meta.animations.some((n) => /^idle|^default/i.test(n))) ||
      !fs.existsSync('public/assets/local/rb/faces/' + u.id + '.png'))
      ? '缺待机或头像'
      : !u.charId && !entry
        ? '未接入原生技能'
        : u.reserve
          ? '备用方案'
          : u.tier >= 4 && !entry && !u.reviewed
            ? '待制作专属技能'
            : u.reviewed && (!walks || (!attacks && !u.supportOnly && !u.casting))
              ? '缺动作'
              : !u.charId && (!walks || !attacks)
                ? '缺移动或攻击动作'
                : null;
  Object.assign(u, measureModel(u));
  for (const child of [u.brood, u.bossData?.token, u.engine?.child]) {
    if (!child?.skel) continue;
    Object.assign(child, measureModel(child));
  }
  if (u.engine?.child) u.engine.child.radius = u.engine.child.bodyRadius;
  u.eligible = !reason;
  if (reason) report.backlog.push({ id: u.id, name: u.name, reason });
}
report.structureSkins = {};
for (const [kind, modelId] of Object.entries(read('data/rb_operator_overrides.json').structureSkins)) {
  const skel = model('spine/enemy/' + modelId);
  if (!skel) throw Error('Missing structure ' + modelId);
  const skin = { modelId, skel };
  if (CORE_MODELS[kind]) {
    const { prefix } = CORE_MODELS[kind];
    const skeleton = readSkeleton(skel);
    for (const action of ['Idle', 'Attack', 'Die']) {
      const clip = prefix + action;
      if (!skeleton.findAnimation(clip)) throw Error(modelId + ' missing ' + clip);
      skin[action.toLowerCase() + 'Clip'] = clip;
    }
  }
  report.structureSkins[kind] = { ...skin, ...measureModel(skin) };
}
fs.mkdirSync('.cache', { recursive: true });
fs.writeFileSync('.cache/rb_unscaled.json', JSON.stringify(units));
for (const [id, entry] of roster) {
  const unit = units.find((u) => u.id === id);
  if (!unit?.eligible || unit.tier !== entry.tier || unit.role !== entry.role)
    throw Error('Reviewed unit missing or inconsistent: ' + id);
}
const rawById = new Map(records.map((e) => [e.id, e]));
report.calibration = calibrateRoster(units, rawById, chars, v);
const overrideFile = 'data/rb_balance_overrides.json';
applyBalance(units, report, fs.existsSync(overrideFile) ? read(overrideFile) : { version: 1, units: {} });
for (const u of units)
  if (u.engine)
    finishEngine(
      u,
      originals[u.id] ?? { stats: { maxHp: rawById.get(u.id).rawHp, atk: rawById.get(u.id).rawAtk } },
      v,
    );
for (const key of Object.keys(cfg.matchPool.tierCaps)) {
  const tier = units.filter((u) => u.tier === +key && u.eligible);
  if (tier.length < cfg.matchPool.tierCaps[key].total)
    throw Error(
      'Too few units T' + key + ' ' + tier.length + ' ' + JSON.stringify([report.missing, report.backlog]),
    );
  const range = (fn) => (!tier.length ? null : [Math.min(...tier.map(fn)), Math.max(...tier.map(fn))]);
  report.tiers[key] = {
    total: tier.length,
    hp: range((u) => u.hp),
    def: range((u) => u.def),
    dps: range((u) => Math.round((u.atk * (u.volley || 1)) / u.bat)),
    roles: Object.fromEntries(
      Object.entries(Object.groupBy(tier, (u) => u.role)).map(([r, list]) => [r, list.length]),
    ),
  };
}
for (const unit of units) {
  // Only on-death runners with hit-count HP decay. The race tag also covers parents.
  const child = unit.engine?.child;
  if (child?.runner && child.countHp > 0) {
    child.animatedLoss = true;
    child.abilityText += ' ' + animatedLoss;
    unit.abilityText += ' ' + animatedFamilyLoss;
  }
  // Imported kits can consult their own range even after normal-attack calibration.
  for (const u of [unit, unit.brood, unit.bossData?.token, unit.engine?.child]) {
    if (!u) continue;
    if (u !== unit && u.range != null) u.range = cappedRange(u.range);
    for (const kit of [u.native, u.engine]) {
      if (kit?.reach != null) kit.reach = cappedRange(kit.reach);
      const stats = kit?.raw?.stats;
      if (stats?.rawRangeRadius != null) stats.rawRangeRadius = cappedRange(stats.rawRangeRadius);
    }
  }
  tunePairedUnit(unit);
  assignAttackFx(unit);
}
report.original = units.filter((u) => u.eligible && u.original).length;
report.total = units.length;
report.eligible = units.filter((u) => u.eligible).length;
report.operators = units.filter((u) => u.charId).length;
console.table(report.tiers);
console.log(report.total, 'units, missing', report.missing.length);
fs.writeFileSync('data/rb_units_all.json', JSON.stringify(units));
fs.writeFileSync('data/rb_units_report.json', JSON.stringify(report, null, 2));
