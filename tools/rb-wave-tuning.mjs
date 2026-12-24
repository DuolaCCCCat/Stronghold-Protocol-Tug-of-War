// [ASSUMED] Same-tier wave dispersion audit. Apply once on top of the reviewed
// variant costs. Scale attack interval after attack, independently of damage.
export const waveTuning = {
  enemy_2075_skgly2: { bat: 0.5, hp: 1.15 },
  enemy_1207_sfji_2: { atk: 1.1, bat: 0.81818 },
  // I 坦克
  enemy_1129_spklr: { hp: 0.89 },
  enemy_1279_sgbdg_2: { hp: 0.96 },

  // I 突击
  enemy_1002_nsabr: { atk: 1.11, hp: 1.06 },
  enemy_10094_crstf: { atk: 1.14 },
  enemy_10087_hlchgr: { atk: 1.06, hp: 1.092, speed: 0.964 },
  enemy_10031_cnvsld: { atk: 0.88 },
  enemy_1014_rogue_2: { atk: 1.13, hp: 1.1025, speed: 0.972 },
  enemy_1021_bslime: { atk: 0.79 },
  enemy_1116_liprr: { atk: 1.16, hp: 1.134, bat: 0.9, speed: 0.968 },
  enemy_1147_dshond: { hp: 1.15, speed: 0.91 },
  enemy_1148_dssbr: { atk: 1.04, hp: 1.05, speed: 0.982 },
  enemy_1148_dssbr_2: { atk: 1.04, hp: 1.05, speed: 0.982 },
  enemy_1165_duhond: { hp: 1.1845, speed: 0.922 },
  enemy_1165_duhond_2: { hp: 1.15, speed: 0.922 },
  enemy_1195_sfyin: { hp: 1.12, atk: 1.14, bat: 0.9 },
  enemy_1267_nhpbr: { atk: 0.74, bat: 1.09 },
  enemy_1325_cbgpro: { hp: 1.1845, speed: 0.92 },
  enemy_1325_cbgpro_2: { hp: 1.15, speed: 0.92 },
  enemy_1344_ddlamb_2: { atk: 0.9, hp: 0.96 },
  enemy_1352_eslime: { atk: 0.8 },
  enemy_1422_lrsldr: { atk: 0.91 },
  enemy_1433_dsbasi: { hp: 1.1845, speed: 0.928 },
  enemy_1433_dsbasi_2: { hp: 1.15, speed: 0.928 },
  enemy_2021_syfish: { atk: 1.07, hp: 1.092, speed: 0.964 },
  enemy_7005_xbbull: { atk: 0.93, hp: 0.8925, speed: 0.976 },

  // I 输出
  enemy_1005_yokai_2: { atk: 0.92 },
  enemy_10157_mnggyl: { atk: 1.18 },
  enemy_1019_jshoot: { atk: 0.738 },
  enemy_1040_bombd: { atk: 0.952 },
  enemy_1057_gansho: { atk: 1.23, bat: 0.93 },
  enemy_1168_dumage: { atk: 0.9 },
  enemy_1192_krgscr: { atk: 1.1, hp: 1.09, bat: 0.92, speed: 1.14 },
  enemy_1213_mtrsnp: { atk: 0.84, bat: 1.1 },
  enemy_1250_lyengs: { atk: 1.12 },
  enemy_1407_hummbd: { atk: 1.13 },

  // II 坦克
  enemy_1092_mdgint: { hp: 0.93, atk: 0.87 },
  enemy_10044_wintun: { hp: 1.11 },
  enemy_10185_pppshd_2: { hp: 0.835 },
  enemy_1169_duphlx_2: { hp: 1.08 },
  enemy_1254_lypa: { hp: 1.155, speed: 0.97 },
  enemy_2009_csaudc: { hp: 1.155, speed: 0.98 },

  // II 突击
  enemy_10042_prtrop_2: { atk: 0.84 },
  enemy_10087_hlchgr_2: { atk: 1.1, hp: 1.113, speed: 0.964 },
  enemy_10161_mnserv: { atk: 0.83 },
  enemy_1025_reveng_2: { atk: 0.85 },
  enemy_1056_ganwar: { atk: 1.288, hp: 1.07 },
  enemy_1062_rager_2: { atk: 1.08, hp: 1.05, bat: 0.92, speed: 1.06 },
  enemy_1166_dusbr_2: { atk: 0.94 },
  enemy_1299_ymkilr: { atk: 0.79 },
  enemy_1502_crowns: { atk: 1.1, hp: 1.09, speed: 0.94 },

  // II 输出
  enemy_10034_cnvsax: { atk: 1.36, hp: 1.15, bat: 0.85 },
  enemy_10088_hlsnip_2: { atk: 0.8, bat: 1.12 },
  enemy_10099_crvln: { atk: 0.8, bat: 1.15 },
  enemy_1024_mortar: { atk: 0.67, bat: 1.415 },
  enemy_1041_lazerd: { atk: 1.2852, hp: 1.3307, bat: 0.9, speed: 0.932 },
  enemy_1074_dbskar: { atk: 1.09, hp: 1.13, bat: 0.77, speed: 1.18 },
  enemy_1168_dumage_2: { atk: 0.77, hp: 1.05, speed: 0.976 },
  enemy_1233_dsshtr: { atk: 1.16, bat: 0.9 },
  enemy_1234_dsubrl: { atk: 1.68, hp: 1.19, bat: 0.87 },
  enemy_1275_dwlock: { atk: 0.85 },
  enemy_1350_mgcshp: { atk: 0.81, bat: 1.1 },
  enemy_1376_ltndru: { atk: 1.25, hp: 1.12, bat: 0.75, speed: 1.14 },
  enemy_1409_bdguad_3: { atk: 1.16, hp: 1.1, bat: 0.9 },

  // II 辅助
  enemy_1047_sagent: { atk: 0.91, bat: 1.05 },

  // III 坦克
  enemy_10127_rkmbst_2: { hp: 1.07 },
  enemy_1092_mdgint_2: { hp: 0.94 },
  enemy_1163_hvymot_2: { atk: 0.9, hp: 1.1655, speed: 0.964 },
  enemy_1174_duholy: { hp: 1.07 },
  enemy_1274_stmram: { hp: 1.09 },
  enemy_18005_lhwand: { hp: 0.94 },

  // III 突击
  enemy_1292_duskld: { bat: 0.8, hp: 1.12 },
  enemy_1175_dushdo_2: { bat: 0.85 },
  enemy_10067_ftsjc: { atk: 0.92 },
  enemy_2114_dylbgg: { atk: 1.13, bat: 0.92 },
  enemy_2115_dylbg2: { atk: 0.9 },
  enemy_10116_ymgtop: { atk: 1.03 },
  enemy_1144_merlgd_2: { atk: 1.06, hp: 1.1554, speed: 0.951 },
  enemy_1197_sfshu_2: { atk: 1.1978, hp: 1.3663, bat: 0.78, speed: 0.931 },
  enemy_1259_durwar_2: { atk: 1.23, hp: 1.197, speed: 0.974 },
  enemy_1439_dslntf: { hp: 1.15, atk: 1.14, speed: 1.17 },
  enemy_1501_demonk: { atk: 0.66, bat: 1.22 },
  enemy_7070_xbrckg: { atk: 0.82, hp: 0.94 },
  rb_op_svash2: { atk: 0.75, bat: 1.05 },

  // III 输出
  enemy_1161_tidmag: { atk: 0.93, bat: 1.15 },
  enemy_1161_tidmag_2: { atk: 0.93, bat: 1.15 },
  enemy_10122_uacann: { atk: 0.8, bat: 1.12 },
  enemy_10162_mnctpt: { atk: 0.65, bat: 1.32 },
  enemy_1022_dmage_2: { atk: 1.08 },
  enemy_1024_mortar_2: { atk: 0.68, bat: 1.24 },
  enemy_1050_lslime: { atk: 0.72 },
  enemy_1069_icebrk_2: { atk: 1.19, hp: 1.1, bat: 0.83 },
  enemy_1076_bsthmr: { atk: 1.29, hp: 1.15, bat: 0.76, speed: 1.17 },
  enemy_1162_magmot: { atk: 0.5184, bat: 1.4384 },
  enemy_1182_flasrt_3: { atk: 0.66, bat: 1.3 },
  enemy_1183_mlasrt: { atk: 0.74, bat: 1.23 },
  enemy_1183_mlasrt_3: { atk: 0.76, bat: 1.21 },
  enemy_1217_rescar: { atk: 1.13 },
  enemy_1389_winbab_2: { atk: 0.8, bat: 1.12 },
  enemy_1427_lrnazg_2: { atk: 1.26, hp: 1.19, bat: 0.65, speed: 1.13 },
  enemy_1504_cqbw: { hp: 1.05, speed: 0.974 },
  enemy_2016_csphtm: { atk: 1.18, hp: 1.1, bat: 0.78, speed: 1.14 },
  enemy_2135_shkrbt: { atk: 1.14 },

  // III 辅助
  enemy_1430_lrrook_2: { hp: 1.17, speed: 1.06 },

  // IV 坦克
  enemy_2085_skzjxd: { hp: 1.26 },
  enemy_2145_cadejo: { hp: 1.05, speed: 0.973 },

  // IV 突击
  // The new assault budget and forward slot increase time in contact.
  enemy_1503_talula: { hp: 0.67, atk: 0.36 },
  enemy_1512_mcmstr: { atk: 0.61, bat: 1.09 },
  enemy_1528_manfri: { atk: 0.9 },
  enemy_1539_reid: { atk: 0.91 },
  enemy_3002_ftrtal: { atk: 0.8658, hp: 0.7392, bat: 0.9, speed: 1.12 },
  enemy_10229_agactr_2: { atk: 1.12, bat: 0.94 },
  enemy_1439_dslntf_2: { atk: 1.06 },
  enemy_1571_mirbst: { atk: 1.11, hp: 1.46, bat: 0.686 },
  enemy_2089_skzjkl: { atk: 0.77, hp: 0.95, speed: 1.16 },

  // IV 输出
  enemy_10027_vtsk: { atk: 1.29, hp: 1.16, bat: 0.77 },
  enemy_10122_uacann_2: { atk: 0.76, bat: 1.17 },
  enemy_1184_cadkgt_3: { atk: 0.5336, bat: 1.252 },
  enemy_1320_wdrrl_2: { atk: 1.07, bat: 0.73, speed: 1.08 },
  enemy_1546_cliff: { atk: 1.17, bat: 0.9 },
  enemy_1547_blord: { hp: 1.8771, atk: 0.73, bat: 0.9091 },
  enemy_2071_skzdny: { atk: 1.1, bat: 0.91 },
  enemy_2126_dycyue: { atk: 0.9 },
  rb_op_amgoat: { atk: 0.836 },
  rb_op_rosmon: { atk: 0.85 },
  rb_op_sbell2: { hp: 1.05, speed: 0.963 },

  // V 坦克
  enemy_2124_dyjsfg: { atk: 0.9, hp: 1.27 },
  rb_op_demkni: { hp: 0.83 },

  // V 突击
  rb_op_leizi2: { atk: 0.96 },
  enemy_7012_wilder: { atk: 1.18, hp: 1.05, bat: 0.82, speed: 0.988 },
  rb_op_glady: { atk: 0.88 },
  rb_op_yato2: { atk: 1.2, hp: 0.75 },
  rb_op_oxi: { atk: 0.76 },

  // V 输出
  rb_op_clemnt: { atk: 1.6575, hp: 1.7154 },
  enemy_2080_skzlwy: { atk: 1.09 },
  enemy_2150_shchmr: { atk: 0.91 },
  rb_op_logos: { atk: 0.6786, hp: 1.3302, speed: 0.948 },

  // V 治疗
  rb_op_kalts2: { hp: 1.09, speed: 0.942 },

  // VI 坦克
  rb_op_hsgma2: { hp: 1.16, atk: 1.236 },

  // VI 输出
  rb_op_mantra: { atk: 0.91, hp: 1.452, speed: 0.952 },
  rb_op_thorn2: { atk: 1.08, hp: 1.1445, speed: 0.962 },
  rb_op_wisdel: { atk: 0.905 },
};
