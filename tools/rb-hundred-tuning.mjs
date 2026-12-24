// [ASSUMED] Applied once after the 50v50 pass, before admin overrides.
// Cumulative per-ID ratios from large battles and four successive waves.
export const hundredTuning = {
  // IV: earlier contact for short-reach units, survival for slow or phased attackers.
  enemy_10077_mpbarr_2: { hp: 1.12 },
  enemy_10123_uareap_2: { atk: 1.13, hp: 1.1 },
  enemy_1104_lfkght_3: { atk: 1.18, bat: 0.8, speed: 1.2 },
  enemy_1112_emppnt_2: { atk: 0.95 },
  enemy_1320_wdrrl_2: { atk: 1.18, hp: 1.09 },
  enemy_1321_wdarft: { hp: 1.2768, bat: 0.88, atk: 1.14 },
  enemy_1509_mousek: { hp: 1.15, bat: 0.86 },
  enemy_1510_frstar2: { hp: 1.15, bat: 0.88 },
  enemy_1535_wlfmster: { atk: 0.9 },
  enemy_1546_cliff: { hp: 1.22, atk: 1.15 },
  enemy_1580_mnchrn: { hp: 1.1, atk: 1.14 },
  enemy_2005_axetro: { atk: 1.14, hp: 1.1 },
  enemy_2112_dyhlgy: { hp: 1.1, bat: 0.85 },
  enemy_2139_shdbj2: { atk: 0.93 },
  enemy_6032_fxdjj: { atk: 1.12 },
  enemy_7012_wilder: { hp: 1.1 }, // IV budget after the four-wave review.
  rb_op_glady: { hp: 1.14, atk: 1.12 },
  rb_op_sbell2: { atk: 0.87 },
  // V: preserve mitigation, crowd control and burst mechanics.
  enemy_1157_hymwr: { hp: 1.12, atk: 1.09 },
  enemy_1603_hlystp2: { atk: 1.12, bat: 0.9 },
  enemy_2038_sydonq: { hp: 1.166, speed: 1.25, atk: 1.15, bat: 0.8 },
  enemy_2082_skzdd: { atk: 0.855 },
  enemy_2141_shsgz2: { hp: 1.1, atk: 1.23 },
  enemy_8010_mcnist_3: { atk: 1.1 },
  rb_op_demkni: { hp: 1.12 },
  rb_op_yato2: { speed: 1.15, hp: 1.1, atk: 1.14 },
  rb_op_oxi: { atk: 0.93 },
  // VI: keep skill parameters, ranges and healer output intact.
  enemy_2039_syskad: { bat: 0.91 },
  rb_op_shu: { bat: 0.9 },
  rb_op_wisdel: { atk: 0.92 },
  rb_op_closur: { atk: 1.13 },
  rb_op_thorn2: { atk: 0.86 },
  rb_op_aglna2: { atk: 1.13 },
};
