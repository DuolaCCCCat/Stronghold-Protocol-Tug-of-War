// [ASSUMED] Multipliers on the existing wave budget. Exact IDs only.
// Calibrated on high-tier mixed waves.
export const fiftyTuning = {
  rb_op_yato2: { hp: 0.69, atk: 1.45 },
  rb_op_kalts2: { atk: 0.55 },
  enemy_1507_mephi: { hp: 0.84, atk: 0.72, bat: 0.66667 },
  // Shorter healing pulses avoid overheal on the smallest III-tier patients.
  rb_op_haruka: { atk: 0.6 },
  rb_op_monstr: { hp: 0.86, atk: 0.77 },
  enemy_7012_wilder: { hp: 1.15, atk: 1.22 },
  enemy_1603_hlystp2: { atk: 1.2 },
  rb_op_hsgma2: { hp: 0.94 },
  rb_op_mantra: { atk: 0.456 },
  rb_op_wisdel: { atk: 0.92 },
  rb_op_ela: { atk: 1.8 },
  // Preserve the five-hit burst budget, improve sustained fire instead.
  enemy_2037_sygirl: { hp: 1.2, atk: 1.15, bat: 0.55 },
  enemy_2008_flking: { atk: 1.25, bat: 0.85 },
  rb_op_clemnt: { bat: 0.72 },
  rb_op_logos: { bat: 1.22 },
  enemy_8010_mcnist_3: { hp: 0.73 },
  enemy_2124_dyjsfg: { hp: 1.22 },
};
