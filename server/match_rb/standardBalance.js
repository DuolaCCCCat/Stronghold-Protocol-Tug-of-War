import { standardArmorText, standardSeaText } from '../../shared/rb_abilityText.js';

// [ASSUMED] Standard 2v2 only. Scale the selected library revision once, before
// the room freezes its pool for previews, players, bots, replay and simulation.
// Do not modify the underlying admin overrides or adjust the shared roster.
const panels = {
  // III. Shorten the tower caster's cycle from seven seconds to 5.8.
  enemy_1241_ltmage_2: { bat:5.8/7 },
  // IV. Anti-air, multi-target and control kits retain their original shapes.
  enemy_9012_acloon: { atk:.365, hp:.62 },
  rb_op_ela: { atk:.455 },
  enemy_1321_wdarft: { atk:.51 },
  rb_op_glady: { atk:.56, hp:.65 },
  enemy_2141_shsgz2: { atk:.91, hp:.94 },
  enemy_10027_vtsk: { atk:.67 },
  rb_op_amgoat: { atk:.82 },
  enemy_1427_lrnazg: { atk:1.12, hp:1.17 },
  enemy_1539_reid: { atk:1.16, hp:1.27 },
  // A non-attacking guard needs to reach the front before its allies.
  enemy_2085_skzjxd: { speed:1.65 },
  enemy_1546_cliff: { hp:1.16, speed:1.3, bat:.87 },
  enemy_1513_dekght_2: { hp:1.12, speed:1.25, bat:.88 },
  enemy_2126_dycyue: { hp:1.18, speed:1.25, bat:.84 },
  enemy_1528_manfri: { speed:1.15, bat:.82 },
  enemy_1517_xi: { hp:1.12, speed:1.26 },
  // V. Burst, survival through first contact and support uptime.
  rb_op_clemnt: { atk:.51, hp:.58 },
  rb_op_blaze2: { atk:.51 },
  rb_op_logos: { atk:.72 },
  rb_op_leizi2: { atk:.78 },
  rb_op_mostma: { atk:.76, range:3.5/4.5 },
  rb_op_monstr: { atk:1.35, hp:1.2 },
  rb_op_yato2: { atk:.89 },
  rb_op_oxi: { atk:.91 },
  enemy_1603_hlystp2: { hp:1.13, speed:1.35 },
  enemy_1507_mephi: { hp:1.25, atk:1.16, speed:1.52, bat:.74 },
  enemy_1514_smephi: { hp:1.5, atk:1.2, speed:1.52, bat:.8 },
  enemy_2150_shchmr: { hp:1.62, atk:1.25, speed:1.45, bat:.9 },
  enemy_2037_sygirl: { hp:1.28, atk:1.12, speed:1.33 },
  enemy_2080_skzlwy: { hp:1.42, atk:1.18, bat:.9 },
  enemy_2082_skzdd: { hp:1.29, atk:1.32, speed:1.2 },
  enemy_8010_mcnist_3: { hp:1.25, atk:1.18, speed:1.25 },
  enemy_2038_sydonq: { hp:1.12, atk:1.15 },
  rb_op_agoat2: { atk:1.42 },
  rb_op_demkni: { atk:1.18 },
  // VI. Distinct niches in the same compact street. Never extend melee reach.
  rb_op_nearl2: { atk:.44, hp:.58 },
  rb_op_hsgma2: { atk:.48 },
  rb_op_mantra: { atk:1.18 },
  rb_op_aglna2: { atk:.6 },
  rb_op_closur: { atk:.81 },
  rb_op_wisdel: { atk:1.35 },
  rb_op_thorn2: { atk:1.76, range:1.18, speed:1.09 },
  enemy_1547_blord: { atk:1.5, hp:1.55, speed:1.05 },
  enemy_2039_syskad: { atk:1.31, hp:1.58, speed:1.44 },
  rb_op_yu: { atk:.91, hp:.9, def:.72, res:.76, speed:1.15 },
};

export function standardCard(unit) {
  const factors = panels[unit.id];
  if (!factors) return unit;
  const d = { ...unit };
  for (const [key,k] of Object.entries(factors)) {
    const precision = ['range','speed','bat'].includes(key) ? 100 : 1;
    d[key] = Math.round(unit[key]*k*precision)/precision;
  }
  if (d.id==='enemy_10027_vtsk') d.abilityText = standardArmorText;
  if (d.id==='rb_op_yato2') {
    d.casting = { ...unit.casting, lockRange:4.5, bb:{ ...unit.casting.bb, max_dist:5.5 } };
  }
  // Intercept an approaching front without reaching the archers behind it.
  if (d.id==='rb_op_mostma') {
    d.casting = { ...unit.casting, rangeBonus:.5, scale:1.6,
      waveRange:Math.round((d.range+.5)*100)/100 };
  }
  // Earlier first domain; use existing first-contact and pause clocks.
  if (d.id==='enemy_1603_hlystp2') {
    const skills = unit.adapted.skills;
    d.adapted = { ...unit.adapted, skills: { ...skills, SummonKingdom: {
      ...skills.SummonKingdom, first:55,
    } } };
  }
  // Leave a three-second window after the protected return to defeat the first form.
  if (d.id==='enemy_2039_syskad') {
    d.abilityText = standardSeaText;
    const skills = unit.bossData.skills;
    d.bossData = { ...unit.bossData, skills: { ...skills, change:{ ...skills.change, cooldown:80 }, Corrupt: {
      ...skills.Corrupt, attackCharge:30,
    } } };
  }
  if (d.id==='rb_op_thorn2') {
    d.casting = { ...unit.casting, maxRadius:1.85, bb:{ ...unit.casting.bb, projectile_range:1.5 } };
  }
  if (d.id==='rb_op_mantra') {
    d.casting = { ...unit.casting, arcTargets:2 };
  }
  // Keep the dive / last stand lethal to troops without bypassing the siege objective.
  if (d.id==='rb_op_hsgma2' || d.id==='rb_op_nearl2') {
    d.siegeFactor = d.id==='rb_op_nearl2' ? .45 : .5;
    d.casting = { ...unit.casting, siegeFactor:d.siegeFactor };
  }
  if (d.id==='rb_op_aglna2') {
    d.casting = { ...unit.casting, bb:{ ...unit.casting.bb, buff_duration_levitate:7 } };
  }
  if (d.id==='rb_op_clemnt') {
    d.casting = { ...unit.casting, active:100, targets:4, bb:{ ...unit.casting.bb,
      'attack@water_element':135, 'attack@max_target':3, 'attack@max_passenger_mass':6,
    } };
  }
  if (d.id==='enemy_8010_mcnist_3') {
    const skills = unit.adapted.skills;
    d.adapted = { ...unit.adapted, skills: { ...skills, MultiAttack: {
      ...skills.MultiAttack, first:55,
    } } };
  }
  return d;
}
