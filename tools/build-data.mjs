import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Rebuild RB seats, plots, defences, economy and high-tier pool. Keep the lane and spawn boards.
if (process.argv.length === 3 && process.argv[2] === '--rb-economy') {
  const { expansion } = await import('../shared/rb_expansion.js');
  const { roles, canonicalRole, roleQuotas } = await import('../shared/rb_roles.js');
  const { validateOverrides, validateSelection } = await import('../shared/rb_balance.js');
  const { waveTierChanges, operatorTierChanges } = await import('../shared/rb_roster.js');
  const { configureBranches } = await import('../shared/rb_branches.js');
  const selectionFile = join(ROOT, 'data/rb_enemy_selection.json');
  // Optional local export. A normal rebuild never depends on the Downloads directory.
  if (process.env.RB_ENEMY_APPEND) {
    const { seventh } = await import('../shared/rb_seventh.js');
    const { sixth } = await import('../shared/rb_sixth.js');
    const batch = { ...sixth, ...seventh };
    const saved = JSON.parse(await readFile(selectionFile, 'utf8'));
    const proposal = JSON.parse(await readFile(process.env.RB_ENEMY_APPEND, 'utf8'));
    const seen = new Set(saved.enemies.map((e) => e.id));
    if (proposal.version !== 1) throw Error('Invalid RB selection');
    for (const { id, name, role, tier } of proposal.enemies) {
      if (seen.has(id) || !batch[id]) continue;
      const [rank, job] = batch[id];
      if (job !== canonicalRole(role) || (tier ?? rank) !== rank) throw Error('Unexpected nomination ' + id);
      saved.enemies.push({ id, name, role: job, tier: rank });
      seen.add(id);
    }
    if (Object.keys(proposal.enemies.some((e) => seventh[e.id]) ? batch : sixth).some((id) => !seen.has(id))) throw Error('Incomplete incremental selection');
    await writeFile(selectionFile + '.tmp', JSON.stringify(validateSelection(saved), null, 2) + '\n');
    await rename(selectionFile + '.tmp', selectionFile);
  } else if (process.env.RB_ENEMY_SELECTION) {
    const proposal = JSON.parse(await readFile(process.env.RB_ENEMY_SELECTION, 'utf8'));
    const handbook = JSON.parse(await readFile(join(ROOT, '.cache/gamedata/excel/enemy_handbook_table.json'), 'utf8'));
    // [ASSUMED] Classify unranked December picks by kit, survival and control.
    const defaults = {
      enemy_2080_skzlwy: 5, enemy_2006_flsnip: 4, enemy_2008_flking: 5, enemy_1134_diamd_2: 2,
      enemy_1144_merlgd_2: 3, enemy_1157_hymwr: 5, enemy_1233_dsshtr: 2,
    };
    const seen = new Set();
    if (proposal.version !== 1 || !proposal.enemies?.length) throw Error('Invalid RB selection');
    const enemies = proposal.enemies.map(({ id, name, role, tier }) => {
      role = canonicalRole(role);
      tier ??= defaults[id];
      if (seen.has(id) || !handbook.enemyData[id] || !roles.includes(role) || !Number.isInteger(tier) ||
          tier < 1 || tier > 6 || !name?.trim()) throw Error('Invalid RB pick ' + id);
      seen.add(id);
      return { id, name: name.trim(), role, tier };
    });
    const selection = { version: 1, ...(proposal.explicit === true && { explicit: true }), enemies };
    await writeFile(selectionFile, JSON.stringify(selection, null, 2) + '\n');
  } else {
    const saved = JSON.parse(await readFile(selectionFile, 'utf8'));
    if (saved.enemies.some((u) => canonicalRole(u.role) !== u.role)) {
      await writeFile(selectionFile + '.tmp', JSON.stringify(validateSelection(saved), null, 2) + '\n');
      await rename(selectionFile + '.tmp', selectionFile);
    }
  }
  const file = join(ROOT, 'data', 'rb_config.json');
  const config = JSON.parse(await readFile(file, 'utf8'));
  const balanceFile = join(ROOT, 'data', 'rb_balance_overrides.json');
  if (!existsSync(balanceFile))
    await writeFile(balanceFile, JSON.stringify({ version: 1, units: {} }, null, 2) + '\n', { flag: 'wx' });
  const savedBalance = JSON.parse(await readFile(balanceFile, 'utf8'));
  validateOverrides(savedBalance);
  // Migrate the pre-fixed V merge pool once. Preserve later admin edits and imported selections.
  if (config.rules.mergeComposition.flexSlotUpgradeRates[5] === 0.55) {
    const save = async (path, data) => {
      await writeFile(path + '.tmp', JSON.stringify(data, null, 2) + '\n');
      await rename(path + '.tmp', path);
    };
    if (!process.env.RB_ENEMY_SELECTION) {
      const saved = JSON.parse(await readFile(selectionFile, 'utf8'));
      const dog = saved.enemies.find((u) => u.id === 'enemy_1557_trcerb');
      if (dog && dog.tier === waveTierChanges[dog.id].from) {
        dog.tier = waveTierChanges[dog.id].to;
        await save(selectionFile, saved);
      }
    }
    const operatorsFile = join(ROOT, 'data/rb_operator_overrides.json');
    const operators = JSON.parse(await readFile(operatorsFile, 'utf8'));
    for (const u of operators.mobileOperators) {
      const change = operatorTierChanges[u.id];
      if (!change || u.tier !== change.from) continue;
      const custom = savedBalance.units[u.id];
      if (u.id === 'rb_op_agoat2' && custom?.atk === 360) {
        // Release the old VI attack override so V healer calibration takes effect.
        delete custom.atk;
        if (!Object.keys(custom).length) delete savedBalance.units[u.id];
        await save(balanceFile, savedBalance);
      }
      u.tier = change.to;
    }
    await save(operatorsFile, operators);
  }
  const { recruitRecords } = await import('./rb-recruits.mjs');
  const opFile = join(ROOT, 'data/rb_operator_overrides.json');
  const savedOps = JSON.parse(await readFile(opFile, 'utf8'));
  const characters = JSON.parse(await readFile(join(ROOT, '.cache/gamedata/excel/character_table.json'), 'utf8'));
  // Upgrade existing assignments as well as fresh imports. Keep unrelated admin records.
  const picked = JSON.parse(await readFile(selectionFile, 'utf8'));
  const warrior = picked.enemies.find((u) => u.id === 'enemy_1157_hymwr');
  const tanks = picked.enemies.filter((u) =>
    ['enemy_10156_mncrer', 'enemy_2125_dylnpp'].includes(u.id) && u.role === '突击');
  const addYan = !config.rules.f1Panels && !process.env.RB_ENEMY_SELECTION &&
    !picked.enemies.some((u) => u.id === 'enemy_9012_acloon');
  // Only migrate the old stock picks once. Keep imported selections and later admin edits.
  const panelVersion = Number(config.rules.f2Panels ?? 0); // Legacy boolean true is version 1.
  const tierVersions = { enemy_1513_dekght: 2, enemy_1513_dekght_2: 2, enemy_2111_dyyrz2: 4,
    enemy_1350_mgcshp: 5, enemy_2052_smgia: 5 };
  const banner = panelVersion < 5 && !process.env.RB_ENEMY_SELECTION &&
    picked.enemies.find((u) => u.id === 'enemy_1427_lrnazg_2' && u.role === '输出');
  const changedTiers = process.env.RB_ENEMY_SELECTION ? [] :
    picked.enemies.filter(u => panelVersion < tierVersions[u.id] && u.tier === waveTierChanges[u.id].from);
  if (warrior?.role === '输出' || tanks.length || addYan || changedTiers.length || banner) {
    if (banner) banner.role = '突击';
    for (const u of changedTiers) u.tier = waveTierChanges[u.id].to;
    if (addYan) picked.enemies.push({ id: 'enemy_9012_acloon', name: '炎佑', role: '输出', tier: 4 });
    if (warrior?.role === '输出') warrior.role = '突击';
    for (const u of tanks) u.role = '坦克';
    await writeFile(selectionFile + '.tmp', JSON.stringify(validateSelection(picked), null, 2) + '\n');
    await rename(selectionFile + '.tmp', selectionFile);
  }
  // [ASSUMED] F2 paired tuning. Only migrate old stock values.
  const yanAtk = 1050, yanHp = 3700;
  if (panelVersion === 0) {
    const yu = savedBalance.units.rb_op_yu;
    if (yu?.hp === 50000) delete yu.hp;
    if (yu?.speed === 1.08) delete yu.speed;
    if (savedBalance.units.rb_op_blaze2?.atk === 250) delete savedBalance.units.rb_op_blaze2.atk;
    const panels = {
      enemy_9012_acloon: { range: 4.5, atk: yanAtk, hp: yanHp, speed: 2.2 },
      rb_op_blaze2: { atk: 190 },
      rb_op_nearl2: { atk: 1960, hp: 10000, speed: 2.4 },
      rb_op_yu: { atk: 2150, hp: 13000, def: 800, res: 72, speed: 1 },
    };
    for (const [id, panel] of Object.entries(panels)) {
      if (id === 'enemy_9012_acloon' && !picked.enemies.some((d) => d.id === id)) continue;
      savedBalance.units[id] = { ...panel, ...savedBalance.units[id] };
    }
    config.rules.f1Panels = 2;
  }
  if (panelVersion < 4) {
    const yan = savedBalance.units.enemy_9012_acloon;
    if (panelVersion < 2 && yan?.atk === 1276) yan.atk = yanAtk;
    if (panelVersion === 3 && yan?.hp === 3000) yan.hp = yanHp;
    validateOverrides(savedBalance);
    await writeFile(balanceFile + '.tmp', JSON.stringify(savedBalance, null, 2) + '\n');
    await rename(balanceFile + '.tmp', balanceFile);
  }
  if (panelVersion < 5) config.rules.f2Panels = 5;
  const recruits = recruitRecords(characters);
  // Retire the legacy Volcano reserve. Keep the reviewed Ignite and Medic forms.
  const keep = savedOps.mobileOperators.filter((u) => !(u.charId === 'char_180_amgoat' && u.tier === 5 && u.reserve));
  let migrated = keep.length !== savedOps.mobileOperators.length;
  savedOps.mobileOperators = keep;
  const { CORE_MODELS } = await import('../shared/rb_rules.js');
  for (const [side, { modelId }] of Object.entries(CORE_MODELS)) {
    if (savedOps.structureSkins[side] === modelId) continue;
    savedOps.structureSkins[side] = modelId;
    migrated = true;
  }
  for (const op of savedOps.mobileOperators) {
    if (!['rb_op_leizi2', 'rb_op_huang'].includes(op.id)) continue;
    const { role, tier, roleGroup } = recruits.find((u) => u.id === op.id);
    if (op.role !== role || op.tier !== tier || op.roleGroup !== roleGroup) {
      Object.assign(op, { role, tier, roleGroup });
      migrated = true;
    }
  }
  const additions = recruits.filter((op) => !savedOps.mobileOperators.some((u) => u.id === op.id));
  if (additions.length || migrated) {
    savedOps.mobileOperators.push(...additions);
    await writeFile(opFile + '.tmp', JSON.stringify(savedOps, null, 2) + '\n');
    await rename(opFile + '.tmp', opFile);
  }
  const overrides = validateOverrides(savedBalance);
  configureBranches(config, overrides);
  const { DOUBLE_UPGRADE_RATE, FIFTH_MATERIALS, RB_ELEMENT_GAUGE_MAX, TIER_LABELS, TIER_LIMITS } = await import('../shared/rb_rules.js');
  Object.assign(config.rules, { mode: '3v3', teamSize: 3, recruitPairPity: 6 });
  // The 12-wide island is mirrored. Both sides keep the workshop on screen-left.
  const plot = config.map.plot;
  Object.assign(plot, { facilityCols: 2, islandSpacing: 16 });
  const { teamSize } = config.rules;
  const originY = config.map.barrierZones.find((zone) => zone.id === 'south_separator').yBounds[1];
  const plots = (red) => ['outer', 'middle', 'inner'].map((anchor, i) => {
    const center = (teamSize - i - 0.5) * plot.islandSpacing;
    return {
      slot: i + (red ? teamSize : 0),
      anchor: (red ? 'red_' : 'blue_') + anchor,
      originX: (red ? center : -center) - (plot.cols - plot.facilityCols) / 2,
      originY,
    };
  });
  Object.assign(config.map.plot, { bluePlots: plots(false), redPlots: plots(true) });
  const enemies = JSON.parse(await readFile(join(ROOT, 'data/versions/act3autochess-v3_1/enemies.json'), 'utf8'));
  const { measureModel } = await import('./rb-geometry.mjs');
  const defender = ({ spine: modelId, name, attackAnim: { dur, hit } }) => {
    const skel = `/assets/spine/enemy/${modelId}/${modelId}.skel`;
    // Use the same 0.4s wind-up cap and prefab measurements as build-rb-units.
    const rate = Math.min(1, 0.4 / hit);
    return {
      modelId, name, skel, ...measureModel({ modelId, skel }),
      attackSeconds: dur * rate, windupTicks: Math.round(hit * rate * config.sim.tickRateHz),
    };
  };
  const eel = enemies.enemy_9037_aceel;
  const { spine: modelId, name } = enemies.enemy_9038_achest;
  const skel = `/assets/spine/enemy/${modelId}/${modelId}.skel`;
  config.treasure = {
    modelId, name, skel, ...measureModel({ modelId, skel }),
    // [ASSUMED] Six non-blocking chests spaced two tiles apart along the centre line.
    positions: [-5, -3, -1, 1, 3, 5].map((y) => [0, y]),
    hp: 3000, bounty: 10,
  };
  const { maxHp, atk, def, res, moveSpeed, bat, aspd, dmgType } = eel.stats;
  config.coreShield = { durationSec: 20, reduction: 0.6 };
  // [ASSUMED] Bound stalemates such as two support-only armies.
  config.finale = { warningSec: 85 * 60, startSec: 90 * 60, maxDurationSec: 300 };
  config.network.serverRunsFinale = true;
  // A command must always land beyond the client's prediction ceiling.
  config.network.tacticalLeadTicks = 19;
  config.network.reconnectMode = 'replay_wave_nuke_and_tactical_log';
  // Use fixed baseline seconds: this rebuild reads the previous rb_config.
  config.structuresBlue = {
    boss: {
      ...config.structuresBlue.boss, damageType: 'TRUE', ignoreDefPct: 0, atkIntervalSec: 0.9 / 1.5,
      atk: 1800, bonusAtkVsEliteOrBoss: 2900,
      trueSight: true, trueSightRadiusTiles: config.structuresBlue.boss.rangeTiles,
    },
    statue: {
      ...defender(enemies.enemy_9017_achunt),
      position: [-23.5, 0], radiusTiles: 1.5, allyPassThrough: false,
      hp: 70000 + 2 * 42000 + 2 * 14000, def: 180, res: 25, atk: 1300,
      damageType: 'PHYSICAL', ignoreDefPct: 0.75, atkIntervalSec: 1.6 / 1.5, rangeTiles: 8,
      antiAir: true, trueSight: true, trueSightRadiusTiles: 8, immuneDebuffs: true,
    },
  };
  // [ASSUMED] Increase the former half-HP patrol by 50% from the source table.
  // Ground melee defender. Scale armour for RB, give it
  // contact reach, double lane speed and convert the table's +100 ASPD.
  config.patrol = {
    ...defender(eel), hp: maxHp / 2 * 1.5, atk, def: def * 0.3, res,
    damageType: dmgType.toUpperCase(), bat: bat * 100 / (100 + aspd),
    range: 1.8, speed: moveSpeed * 2, targetMask: 'GROUND',
  };
  const archer = 'enemy_1179_aruarw_2';
  const post = { modelId: archer, skel: '/assets/local/spine/enemy/' + archer + '/' + archer + '.skel' };
  const { readSkeleton } = await import('./rb-geometry.mjs');
  const shot = readSkeleton(post.skel).findAnimation('Attack');
  const release = shot.timelines.flatMap((t) => t.events || []).find((e) => e.data.name === 'OnAttack');
  const tower = config.structuresBlue.statue;
  config.outpost = {
    ...post, ...measureModel(post), name: '无胄盟弩手组长', idleClip: 'Idle', attackClip: 'Attack',
    attackSeconds: shot.duration * 0.4 / release.time, windupTicks: 4, fxKind: 'crossbow',
    trueSight: true, trueSightRadiusTiles: 6,
    position: [tower.position[0] / 2 - 1, 0], hpRatio: 0.4, def: 200, res: 30, taunt: 0,
    damageType: 'PHYSICAL', atk: Math.round(tower.atk * 0.6), rangeTiles: 6,
    atkIntervalSec: tower.atkIntervalSec * 1.6875, antiAir: true,
  };
  delete config.charm;
  config.rules.structureDestroyBounty = { statue: 600, outpost: 300 };
  config.tech.ghostAcademy.nuke.structureDamageMultipliers = { boss: 0, statue: 0.15, outpost: 0.15 };
  delete config.rules.cappedFromTier;
  delete config.rules.maxTierUnitsPerPlayer;
  config.rules.maxUnitsByTier = TIER_LIMITS;
  config.rules.mergeComposition.flexSlotUpgradeRates = DOUBLE_UPGRADE_RATE;
  config.rules.mergeComposition.fifth = { materials: FIFTH_MATERIALS, guaranteedSameTier: 1, guaranteedNextTier: 2 };
  const { tierCaps } = config.matchPool;
  for (const tier of [1, 2, 3]) tierCaps[tier].quotas = roleQuotas(tierCaps[tier].quotas);
  delete tierCaps[3].quotas.治疗;
  tierCaps[3].randomRemainder = true;
  config.sim.elementGaugeMax = RB_ELEMENT_GAUGE_MAX;
  const quotas = { 坦克: 1, 突击: 1, 输出: 1, 治疗: 1 };
  tierCaps[4] = { total: 14, mode: 'random', quotas };
  tierCaps[5] = { total: 9, mode: 'random', quotas: { ...quotas } };
  // Temporary match suspension. Keep the kit available to replays and the workbench.
  tierCaps[6] = { total: 4, mode: 'random', quotas: {}, excludedIds: ['rb_op_haruka'] };
  // [ASSUMED] Raise the common HP curve instead of stacking a melee-only tier bonus.
  const { balance } = config.tierValuation;
  balance.hpMultiplier = 0.72;
  [1150, 1550, 2220, 2980, 4000, 4600].forEach((hp, i) => {
    config.tierValuation.tierStatTargets[i + 1].hp = hp;
  });
  // [ASSUMED] V -> VI: +15% HP, +12.5% damage. Preserve the original healing budget.
  Object.assign(config.tierValuation.tierStatTargets[6], { dps: 315, healerDps: 355 });
  delete balance.meleeHpByTier;
  // [ASSUMED] Per-bar allowance after kit costs. Partial or conditional revivals
  // get more of the new tier budget than full revivals with protected recovery.
  balance.phaseHp = {
    1162: 0.88, 1163: 0.88, 1332: 0.92,
    rb_op_hsgma2: 0.68,
    1172: 0.68, 1288: 0.82, 1292: 0.82,
    1512: 0.82, 1516: 0.66, 1517: 0.62, 1525: 0.64, 1535: 0.64, 1539: 0.84, 10098: 0.66,
    1506: 0.64, 1510: 0.66, 1528: 0.64, 2039: 0.69, 2082: 0.62, 2089: 0.56,
    // Singer heals while asleep. The beast usually changes at half HP.
    1514: 0.69, 1546: 0.76, 1547: 0.70, 1571: 0.88, 1580: 0.59,
    2037: 0.76, 2038: 0.92, 2080: 0.72, 2150: 0.64, 7012: 0.72,
  };
  // [ASSUMED] Skill costs divide DPS. Replace the old 0.55 boost for
  // Skullshatterer's area DEF cut and low-HP attack bonus.
  balance.skillCost[1500] = 1.1;
  // [ASSUMED] Apply once before rounding. Exact unit IDs take priority over families.
  balance.mechanism = {
    ...Object.fromEntries(Object.entries(expansion).map(([id, [, cost, hp]]) =>
      [id, { skillCost: cost, hp }])),
    rb_op_closur: { bat: 0.8 }, // Apply after per-hit calibration.
    10097: { hp: 0.7 }, // [ASSUMED] directional mitigation applied after DEF
    2085: { hp: 0.64 }, // includes a further ×1.26 from wave tuning
    10098: { hp: 0.8 }, // full recovery after first death
    10127: { hp: 0.7 }, // barrier, 50% mitigation and +100 ASPD
    1172: { hp: 0.82 }, // full stone recovery, then flight
    1409: { hp: 0.88 }, // ranged mitigation plus paired explosives
    1511: { hp: 0.85 }, // renewable barrier grants +50% HP and +50 ASPD
    1535: { hp: 0.8 }, // 30% mitigation before revival
    // Keep Lucien in his original cohort but let his own stats drive the panel again.
    enemy_2016_csphtm: { statTier: 4, hp: 0.63, atk: 0.61 },
    enemy_10162_mnctpt: { range: 6.28, atk: 0.88 }, // [ASSUMED] Keep the per-stone damage adjustment.
    2089: { hp: 0.85 }, // multiple phases, fire summons and revival
    2124: { hp: 0.55, atk: 0.58 }, // movement reduction, trample, low-HP burst and explosion
    1162: { atk: 0.82 }, // splash, corrosion and a surviving caster
    1234: { atk: 0.85 }, // persistent area arts and nerve damage
    1272: { atk: 0.85 }, // doubled contact damage plus pollution
    1512: { atk: 0.85 }, // splash, triple contact damage and death explosion
    10027: { atk: 0.68 }, // [ASSUMED] opening barrage and triple strikes
    // [ASSUMED] Limit flying arts damage and reach, including A2's new tier III budget.
    enemy_1041_lazerd: { hp: 1, atk: 0.85, maxRange: 3 },
    enemy_1041_lazerd_2: { hp: 1, atk: 0.94, maxRange: 3.9 },
    enemy_10123_uareap_2: { hp: 1.2, atk: 1.15 }, // [ASSUMED] tier IV only, after missile cost
    enemy_10044_wintun: { hp: 0.85, atk: 0.85 }, // [ASSUMED] retain the barrel's original aura and burst
    // [ASSUMED] Change the draft role without stacking the DPS budget on top of the 20% buff.
    enemy_1320_wdrrl_2: { statRole: '坦克', atk: 1.2 },
    enemy_1321_wdarft: { atk: 0.75 }, // [ASSUMED] Seeds inherit 60% of this reduced attack.
    enemy_1112_emppnt: { range: 4.23, shellRadius: 1.9 }, // Same +0.90 range and +0.45 blast as tier IV.
    enemy_1112_emppnt_2: { range: 4.28, shellRadius: 1.9 }, // [ASSUMED] +0.9 reach, +0.45 impact radius.
    enemy_1503_talula: { hp: 1.45, atk: 1.16 }, // Corona
    enemy_3002_ftrtal: { hp: 2.1, atk: 1.06 }, // ramping Dragon Fire
    enemy_1427_lrnazg: { hp: 1.22, bat: 0.82 }, // [ASSUMED] Keep damage per hit while attacking faster.
    enemy_1430_lrrook_2: { hp: 1.5 }, // [ASSUMED] Extra HP for the 95% damage share.
    enemy_1513_dekght_2: { hp: 1.16, atk: 0.96 }, // [ASSUMED] Withered Knight only.
    enemy_2002_bearmi: { hp: 1.22, atk: 1.22 }, // [ASSUMED] Tier III Gopnik only.
    enemy_1024_mortar: { atk: 0.90, maxRange: 6 }, // [ASSUMED] Tier II Mortar Gunner only.
    enemy_2039_syskad: { hp: 1.2, atk: 1.35, range: 6.5 }, // both forms, low opening damage
    enemy_1506_patrt: { hp: 1.30, atk: 1.40, def: 1.2, res: 1.3 }, // [ASSUMED] +12% attack in both phases, retain four-hit scaling.
    rb_op_kalts2: { range: 5.9 },
    rb_op_amgoat: { range: 5.5 }, // [ASSUMED] IV Eyjafjalla only.
    rb_op_hsgma2: { hp: 1.15, atk: 1.18 }, // [ASSUMED] Frontline durability before S3.
    rb_op_clemnt: { hp: 0.87, atk: 0.46 }, // rapid splash plus persistent vortex
    rb_op_oxi: { hp: 0.75, atk: 0.65 }, // stacking protection, counter and healing
    rb_op_thorn2: { atk: 0.88 }, // overlapping damage during the moving tide
    rb_op_wisdel: { hp: 1.18, atk: 1.18 }, // [ASSUMED] VI-tier S3 survivability and damage
    rb_op_svash2: { hp: 0.84, atk: 0.9 }, // [ASSUMED] Two-charge S2 within tier III assault stats.
  };
  // [ASSUMED] Partial corrections from tools/rb-audit.mjs. Merge into the freshly
  // authored cost table once. An exact variant inherits family costs before tuning.
  const adjustments = {
    // [ASSUMED] Three-wave corridor audit. Preserve fast movement and budget for early contact.
    enemy_1000_gopro_2: { hp: 1.311, speed: 0.914, atk: 1.10 },
    enemy_1395_dhxts: { hp: 1.288, speed: 0.906, atk: 1.13 },
    enemy_1195_sfyin: { hp: 1.288, speed: 0.934, atk: 1.10 },
    enemy_1118_lidbox: { hp: 1.33, speed: 0.935, atk: 1.15, bat: 0.78 },
    enemy_1118_lidbox_2: { hp: 1.32, speed: 0.925, atk: 1.12, bat: 0.8 },
    // [ASSUMED] Damage-focused assault. Keep the original cadence and self-damage.
    enemy_1062_rager_2: { hp: 1.3125, atk: 1.46, speed: 0.935 },
    enemy_1019_jshoot_2: { atk: 0.9 },
    enemy_1309_mhboar: { atk: 0.81, hp: 0.91 },
    enemy_10034_cnvsax: { atk: 1.20, hp: 1.15, speed: 1.20 },
    enemy_3002_ftrtal: { bat: 0.76 },
    enemy_1168_dumage: { atk: 0.90 },
    // Fast physical hits lose DEF on each individual strike, reloads reduce uptime.
    enemy_1056_ganwar: { atk: 1.31 },
    enemy_1057_gansho: { atk: 1.18 },
    enemy_1057_gansho_2: { atk: 1.08 },
    enemy_10088_hlsnip_2: { atk: 1.30 },
    enemy_2046_smwar: { atk: 1.08 },
    enemy_1259_durwar_2: { atk: 1.22 },
    // Low durability or weak sustained damage despite a long action cycle.
    enemy_1006_shield: { hp: 1.06 },
    enemy_1163_hvymot_2: { hp: 1.19 },
    enemy_1501_demonk: { hp: 1.08 },
    enemy_10026_vtzepl_2: { atk: 1.1 },
    enemy_1417_mmdudu_2: { atk: 1.08 },
    enemy_1508_faust: { hp: 1.17, atk: 1.12 },
    enemy_2006_flsnip: { hp: 1.16, atk: 1.08 },
    enemy_2112_dyhlgy: { hp: 1.05 },
    enemy_2071_skzdny: { hp: 1.08, atk: 1.10 },
    enemy_1427_lrnazg: { atk: 1.18 },
    enemy_1557_trcerb: { hp: 1.32, atk: 1.4042 },
    // [ASSUMED] RB 10/20/30 per side. Only adjust the reviewed variants.
    enemy_1172_dugago_2: { hp: 1.26, bat: 0.6 },
    enemy_2145_cadejo: { hp: 1.27 },
    rb_op_logos: { atk: 0.65 },
    rb_op_wisdel: { hp: 1.08, atk: 0.87, bat: 0.85, speed: 1.4 },
    enemy_1157_hymwr: { hp: 1.98, atk: 1.38, bat: 0.69, range: 4.5, speed: 1.15 },
    enemy_2080_skzlwy: { hp: 1.55, atk: 1.40, bat: 0.78, range: 4.6, speed: 1.35 },
    enemy_1580_mnchrn: { hp: 1.32, atk: 1.94, bat: 0.82 },
    enemy_2008_flking: { hp: 1.42, atk: 1.08, bat: 0.85, range: 4.5, speed: 1.25 },
    rb_op_demkni: { hp: 1.10, atk: 1.22, bat: 0.9 },
    enemy_1500_skulsr: { hp: 1.5, atk: 1.42, bat: 0.75, range: 4.7, speed: 1.2 },
    enemy_1513_dekght: { hp: 1.10, atk: 1.17, bat: 0.92 },
    enemy_1184_cadkgt_3: { hp: 1.37, atk: 1.16, bat: 0.82, range: 4.8, speed: 1.14 },
    enemy_1547_blord: { hp: 1.2, def: 1.8, atk: 1.02, bat: 0.88, range: 4.4, speed: 1.4 },
    enemy_1503_talula: { hp: 1.12, bat: 0.85 },
    enemy_1439_dslntf_2: { hp: 1.12, atk: 1.08 },
    enemy_1509_mousek: { hp: 1.04, atk: 1.02, bat: 0.95, speed: 1.25 },
    enemy_7002_veingd_2: { hp: 1.12, atk: 1.26, bat: 0.82 },
    enemy_10077_mpbarr_2: { hp: 1.28, atk: 1.20, bat: 0.96 },
    enemy_1209_sfden_2: { hp: 1.25, atk: 1.28, bat: 0.9, speed: 1.35 },
    enemy_1275_dwlock_2: { hp: 1.25, atk: 1.04, bat: 0.9, range: 4.5 },
    enemy_1364_spnaxe_2: { hp: 1.15, atk: 1.05, bat: 0.9 },
    enemy_2037_sygirl: { hp: 0.92, atk: 0.9, bat: 1.10 },
    enemy_2039_syskad: { hp: 1.42, atk: 1.32, bat: 0.74 },
    enemy_10027_vtsk: { atk: 0.85 },
    rb_op_mantra: { atk: 0.68, range: 5.4 },
    rb_op_agoat2: { atk: 0.5 }, // [ASSUMED] Keep the calibrated V healer budget with the shared barrier.
    enemy_2150_shchmr: { hp: 1.22, atk: 1.10 },
    // Mitigation, repeated hits, strong area damage, summons or control.
    enemy_1291_dusrch_2: { hp: 0.84, atk: 0.88 }, // keep both stats above the I-tier detector
    enemy_1234_dsubrl: { hp: 0.90, atk: 0.88 },
    enemy_1409_bdguad_3: { hp: 0.85, atk: 0.76 },
    enemy_1307_mhrhcr_2: { hp: 0.86 },
    enemy_10127_rkmbst_2: { atk: 0.85 },
    enemy_18005_lhwand: { atk: 0.60 },
    enemy_7070_xbrckg: { hp: 0.91, atk: 0.84 },
    enemy_10116_ymgtop: { atk: 0.84 },
    enemy_1050_lslime: { atk: 0.86 },
    enemy_2023_sypult: { atk: 0.78 },
    enemy_1571_mirbst: { hp: 0.71, atk: 0.68 },
    enemy_1512_mcmstr: { atk: 0.9 },
    enemy_1511_mdrock: { atk: 0.9 },
  };
  // The second pass is relative to the reviewed costs above, never to the
  // previous build's output. Exact variants retain any family skill budget.
  const { waveTuning } = await import('./rb-wave-tuning.mjs');
  const { fiftyTuning } = await import('./rb-fifty-tuning.mjs');
  const { hundredTuning } = await import('./rb-hundred-tuning.mjs');
  const { pairedPanels } = await import('./rb-paired-tuning.mjs');
  for (const [id, changes] of [adjustments, waveTuning, fiftyTuning, hundredTuning, pairedPanels].flatMap(Object.entries)) {
    const base = balance.mechanism[id] ?? balance.mechanism[id.split('_')[1]] ?? {};
    const tuned = balance.mechanism[id] = { ...base };
    for (const [key, ratio] of Object.entries(changes)) tuned[key] = +((base[key] ?? 1) * ratio).toFixed(5);
  }
  for (const [id, change] of Object.entries(waveTierChanges)) {
    if (change.keepStats) (balance.mechanism[id] ??= {}).statTier = change.from;
  }
  // [ASSUMED] RB branch modifiers apply once, after role and skill budgets.
  balance.operatorHpMultiplier = 1.65;
  balance.operatorAtkMultiplier = 1.35;
  delete balance.healerAtkMultiplier;
  delete balance.healerAtkCap;
  // [ASSUMED] Retain 90% of authored reach, with extra stretch above five tiles.
  balance.curve.range = 0.9;
  balance.longRangeStretch = 0.2;
  // [ASSUMED] Split per cast. Keep III below V even for a single injured low-HP ally.
  config.sim.caretakerAidShare = 0.4;
  config.sim.auraRadius = 3;
  config.sim.airAuraBonus = 1.5; // [ASSUMED] Continuous airborne support auras only.
  config.sim.defdrnReduction = 0.25; // [ASSUMED] Non-stacking, after defense.
  config.sim.wdrrlFirstAoeRadius = 3; // [ASSUMED] RB only, centered on the first target.
  TIER_LABELS.forEach((code, i) => {
    Object.assign(config.tierValuation.tierLabels[i + 1], { code, name: code });
  });
  const { hotkey, cost, cooldownSec } = config.economy.pylon;
  const benchSeconds = 180;
  Object.assign(config.economy, {
    baseIncome: 30, maxBaseIncome: 200, incomeIntervalSec: 10, incomeWaveStep: 4, incomeWaveBonus: 5,
    bench: { maxCount: 2, cost: 400, cooldownSec: benchSeconds, cooldownTicks: benchSeconds * config.sim.tickRateHz },
    pylon: { hotkey, firstCost: 0, cost, cooldownSec, baseMaxCount: 5, occupiesPlotTile: false, crystalPerTick: 4, tickIntervalSec: 5 },
  });
  const bay = config.tech.engineeringBay;
  config.tech.engineeringBay = {
    hotkey: bay.hotkey, buildCost: 50, maxCount: bay.maxCount, occupiesPlotTile: false,
    releaseProtocol: { cost: 300, researchTimeSec: 60 },
    autoBuy: { cost: 300, researchTimeSec: 60 },
    autoMerge: { cost: 300, researchTimeSec: 60 },
    // [ASSUMED] Marked units spawn 3–4 in total before cap upgrades.
    randomSpawnUnlock: { ...bay.randomSpawnUnlock, cost: 300, researchTimeSec: 60, minSpawnCount: 3, initialMaxSpawnCount: 4 },
    randomSpawnUpgrade: { ...bay.randomSpawnUpgrade, cost: 120 },
  };
  // Research identifiers are stable protocol keys. Only player preferences bind them.
  delete config.tech.engineeringBay.randomSpawnUnlock.hotkey;
  delete config.tech.engineeringBay.randomSpawnUpgrade.hotkey;
  delete config.tech.ghostAcademy.nuke.powerUpgrade.hotkey;
  config._todoVerify = config._todoVerify.filter((line) => !line.startsWith('tech.engineeringBay.pylon'));
  await writeFile(file, JSON.stringify(config, null, 2) + '\n');
  process.exit(0);
}
else throw Error('Usage: node tools/build-data.mjs --rb-economy');
