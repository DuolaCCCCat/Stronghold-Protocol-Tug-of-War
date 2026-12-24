// [ASSUMED] §37.532. These parameters travel with the selected definition.
// Historical controls (including other copies of the same ID) have no patch.
export const pairedPanels = {
  // [ASSUMED] Slow contact attacks leave only one chance to land a blow.
  enemy_1092_mdgint: { hp: 1.3, atk: 1.45 },
  enemy_1092_mdgint_2: { hp: 1.3, atk: 1.45 },
  enemy_10078_mprein_2: { hp: 1.25, atk: 1.35 },
  enemy_2003_rockman: { hp: 1.17, atk: 1.24 },
  enemy_1240_ltgint: { hp: 1.15, atk: 1.26 },
  enemy_2135_shkrbt: { atk: 1.2 },
  rb_op_monstr: { hp: 0.8 },
  rb_op_mostma: { atk: 0.92 },
  rb_op_wisdel: { atk: 1.05 },
  rb_op_mantra: { atk: 1.1 },
  rb_op_huang: { hp: 1.12, atk: 1.1 },
  // [ASSUMED] Standard 2v2 cross-check across match stages.
  // Keep reach and area coverage intact, including the two shrouds.
  enemy_7005_xbbull: { hp: 0.96, atk: 0.94 },
  enemy_1409_bdguad_2: { atk: 0.92 },
  enemy_1427_lrnazg: { atk: 0.912 },
  enemy_1427_lrnazg_2: { hp: 0.95, atk: 0.933 },
  enemy_2125_dylnpp: { hp: 1.06, atk: 1.07 },
  enemy_7002_veingd_2: { hp: 0.97, atk: 0.95 },
  enemy_1528_manfri: { atk: 1.08 },
  rb_op_glady: { atk: 0.93 },
  rb_op_leizi2: { hp: 1.15, atk: 1.06 },
  rb_op_phenxi: { atk: 0.94 },
  enemy_2037_sygirl: { hp: 1.12, atk: 0.95 },
  enemy_10147_nsbomb: { atk: 2.5 },
  enemy_1503_talula: { atk: 0.92 },
  enemy_1557_trcerb: { hp: 0.9 },
  enemy_1512_mcmstr: { hp: 1.04, atk: 0.9936 },
  enemy_1535_wlfmster: { atk: 0.92 },
  enemy_1517_xi: { hp: 0.93 },
  enemy_2089_skzjkl: { hp: 0.95, atk: 0.95 },
  enemy_3002_ftrtal: { atk: 0.93 },
  enemy_2082_skzdd: { hp: 0.93 },
  // [ASSUMED] 14 per seat, two-wave follow-up. Keep the controller's
  // separate economy and the operator's lethal-hit response unchanged.
  rb_op_sbell2: { hp: 1.1, atk: 0.8836 },
  rb_op_closur: { atk: 0.94 },
  enemy_10027_vtsk: { speed: 1.2 },
  enemy_7012_wilder: { speed: 1.15 },
  enemy_1207_sfji_2: { speed: 1.15 },
  enemy_1309_mhboar_2: { speed: 1.2 },
  enemy_1364_spnaxe_2: { speed: 1.12 },
  enemy_1546_cliff: { atk: 1.121 },
  enemy_1275_dwlock_2: { atk: 1.15 },
  enemy_1273_stmgun_2: { atk: 1.1 },
};

const guards = {
  enemy_10027_vtsk: 0.2,
  enemy_7012_wilder: 0.16,
  enemy_1207_sfji_2: 0.18,
  enemy_1309_mhboar_2: 0.12,
  enemy_1364_spnaxe_2: 0.18,
  rb_op_glady: 0.18,
  rb_op_shu: 0.16,
  enemy_1157_hymwr: 0.15,
};

export function tunePairedUnit(u) {
  const s = u.casting;
  if (guards[u.id]) u.frontGuardRate = guards[u.id];
  switch (u.id) {
    case 'enemy_1207_sfji_2':
      u.adapted.b['AtkUp.atk'] = 1.5;
      break;
    case 'enemy_2075_skgly2':
      // [ASSUMED] Three 3 s attacks before the finisher. Let a successful
      // fourth swing threaten an unprotected IV attacker, not a healthy tank.
      Object.assign(u.adapted.skills.PowerAttack, { atk_scale: 2.5, refreshAttack: true });
      u.retryMelee = true;
      break;
    case 'enemy_1571_mirbst':
      u.adapted.skills.ThrowStone.range = 10;
      u.preferReachable = true;
      u.retryMelee = true;
      break;
    case 'enemy_1225_dkmage_2':
      u.chainTargets = 6;
      break;
    case 'rb_op_clemnt':
      // [ASSUMED] Double the calibrated normal cadence on the 10 Hz clock.
      s.interval = Math.ceil(u.bat * 10 / 2);
      break;
    case 'enemy_1547_blord':
      u.reviveRatio = 0.55;
      u.bloodRecovery = 0.035;
      break;
    case 'rb_op_logos':
      s.holdRange = true;
      break;
    case 'enemy_1506_patrt':
      u.bossData.marchDefScale = 2;
      break;
    case 'rb_op_monstr':
      // [ASSUMED] Lethal hits in Melt return to the original HP snapshot.
      s.bb.max_hp = 1500;
      // Keep the three true-damage hits, reduce both burst and sustain in a crowd.
      s.scale = 3;
      s.bb.atk = 2;
      s.bb['attack@heal_scale'] = 0.25;
      break;
    case 'rb_op_wisdel':
      s.structureScale = 0.82;
      break;
    case 'rb_op_sbell2':
      Object.assign(s, { scale: 1.27, snowRadius: 2.6 });
      break;
    case 'rb_op_shu':
      Object.assign(s, { cooldown: 480, healRadius: 4, healTicks: 7, healingBonus: 1.5, regen: 85 });
      delete s.bb.max_distance;
      break;
    case 'rb_op_yato2':
      s.bb.max_dist = 7;
      s.cooldown = 100;
      break;
    case 'rb_op_mostma':
      Object.assign(s, { slow: 0.66, spAura: 4, interrupt: 5, cooldown: 1050 });
      break;
    case 'rb_op_glady':
      Object.assign(s, { cooldown: 320, regenRatio: 0.035 });
      break;
    case 'enemy_10027_vtsk':
      u.engine.barragePeriod = 16;
      break;
    case 'enemy_1510_frstar2':
      u.iceRadius = 3.8;
      u.secondGuard = 0.22;
      break;
    case 'enemy_2145_cadejo':
      u.adapted.raid.guardTicks = 28;
      u.adapted.skills.Blink.atk_scale *= 1.2;
      break;
    case 'enemy_1104_lfkght_3':
      u.adapted.skills.AtkDesWeaken.first = 40;
      u.weakenTargets = 3;
      u.secondGuard = 0.25;
      break;
    case 'enemy_2080_skzlwy':
      u.frontGuardRate = 0.15;
      u.adapted.b['M0ChargeAttack.cooldown'] = 1.2;
      u.adapted.b['M2ChargeAttack.cooldown'] = 1.2;
      break;
    case 'enemy_1157_hymwr':
      u.adapted.b['poison.duration'] = 7;
      u.adapted.b['poison.damage'] = 300;
      // [ASSUMED] An active rain cannot be extended. Rest six seconds after it ends.
      u.rain = { radius: 5, rest: 60 };
      break;
  }
}
