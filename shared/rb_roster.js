import { seventh } from './rb_seventh.js';
import { sixth } from './rb_sixth.js';
import { expansion } from './rb_expansion.js';
import { coronaText, dragonText, seaText } from './rb_abilityText.js';
import { roles } from './rb_roles.js';
// Exact keys only. Variants do not inherit a relative's implementation.
export const roster = new Map();
function add(tier, role, mode, keys) {
  for (const key of keys.split(' ')) roster.set('enemy_' + key, { tier, role, mode });
}
const kit = '原项目技能',
  base = '原项目基础',
  table = '本体数据';
add(1, '坦克', kit, '1169_duphlx 1249_lysdb_2');
add(1, '坦克', table, '1015_litamr');
add(1, '突击', base, '1007_slime 1071_dftman 1043_zomsbr 1000_gopro_2');
add(1, '突击', kit, '1165_duhond');
add(1, '输出', base, '1005_yokai_2');
add(1, '输出', table, '1003_ncbow 1057_gansho 1011_wizard 1018_aoemag');
add(1, '辅助', table, '1020_obsv 1080_sotidp 1291_dusrch');
add(2, '突击', kit, '1009_lurker 1021_bslime 1025_reveng 1067_snslime 1166_dusbr');
add(2, '突击', base, '1046_agent 1325_cbgpro 1381_winman');
add(2, '坦克', base, '1006_shield 1061_zomshd');
add(2, '坦克', kit, '1081_sotisd 1170_dushld');
add(2, '输出', kit, '1019_jshoot 1023_jmage 1168_dumage');
add(2, '输出', base, '1041_lazerd');
add(2, '输出', table, '1024_mortar');
add(2, '辅助', table, '1047_sagent 1068_snmage');
add(2, '治疗', table, '1507_mephi');
add(3, '坦克', base, '1001_bigbo 1092_mdgint');
add(3, '坦克', kit, '1045_hammer 1174_duholy 1329_cbshld');
add(3, '突击', kit, '1175_dushdo_2 1299_ymkilr 1501_demonk');
add(3, '坦克', kit, '1402_tgshd_2');
add(3, '输出', table, '1256_lyacpa 1076_bsthmr');
add(4, '突击', kit, '2005_axetro');
add(4, '输出', kit, '1500_skulsr 1112_emppnt');
// Independently deployable in 2v2 even when a particular level also summons them.
add(2, '辅助', kit, '1017_defdrn 1355_mrfly');
add(3, '辅助', kit, '1355_mrfly_2');
add(3, '辅助', table, '1430_lrrook_2');
add(3, '坦克', kit, '2085_skzjxd');
add(3, '突击', base, '2002_bearmi');
add(3, '输出', kit, '1161_tidmag 1069_icebrk_2');
// These units have no ordinary attack cycle. Admission is by exact ID.
export const specialActions = new Set([
  'enemy_10054_cjhot',
  'enemy_10097_crshd',
  'enemy_1152_dsurch',
  'enemy_1439_dslntf',
  'enemy_1439_dslntf_2',
  'enemy_1321_wdarft',
]);
export const passiveEnemies = new Set([
  'enemy_1042_frostd',
  'enemy_1017_defdrn',
  'enemy_1355_mrfly',
  'enemy_1355_mrfly_2',
  'enemy_1430_lrrook_2',
  'enemy_2085_skzjxd',
]);
// [ASSUMED] Lower Manfred's physical and arts dodge from the source table's 80% for RB.
const manfredDodge = 0.45;
export const bosses = {
  enemy_1510_frstar2: {
    tier: 4,
    role: '输出',
    phases: [''],
    hint: '普攻和 3.8 格冰环施加寒冷，重复寒冷变为冻结。冰环对冻结目标造成双倍伤害。首次倒下复起并获得短暂无敌和攻击强化，第二阶段物法减伤 22%。',
  },
  enemy_1506_patrt: {
    role: '突击',
    tier: 5,
    phases: ['_1', '_2'],
    hint: '行军姿态提高双防和嘲讽，普攻四连击。倒下重整后进入毁灭姿态，释放局部灼烧并投掷长矛。周围友军获得攻防增益。',
  },
  enemy_1503_talula: {
    role: '突击',
    tier: 4,
    phases: [''],
    hint: coronaText,
  },
  enemy_2039_syskad: {
    tier: 6,
    role: '输出',
    phases: ['', '_02'],
    hint: seaText,
  },
  enemy_3002_ftrtal: {
    role: '突击',
    tier: 4,
    phases: [''],
    hint: dragonText,
  },
  enemy_1528_manfri: {
    role: '突击',
    tier: 4,
    phases: ['', '_2'],
    bbOverrides: { 'Shield.prob': manfredDodge },
    hint: `物理和法术闪避率均为 ${manfredDodge * 100}%。浮游炮持续攻击同一目标时加速。被城防炮命中后暂时失去闪避并眩晕。倒地后浮游炮独立攻击，复起后物法双击。`,
  },
  enemy_2089_skzjkl: {
    role: '突击',
    phases: ['A_', 'B_', 'C_'],
    hint: '入定时召唤尼卢火，自在阶段五连击并按生命阈值召唤莲座，转入无忧觉后双击。',
  },
  enemy_2082_skzdd: {
    role: '坦克',
    phases: ['C1_', 'C2_'],
    hint: '远距离减伤，攻击附加决斗增益与易伤。第一阶段呼叫自动机，复起后部署坚盾并对远程单位扫射。',
  },
};
for (const [id, boss] of Object.entries(bosses))
  roster.set(id, { tier: boss.tier ?? 5, role: boss.role, mode: '首领专属' });
add(3, '突击', kit, '1062_rager_2');
// Only keyed native handlers whose hooks can be dispatched by sim_rb.
export const engineEnemies = new Set(
  '2124_dyjsfg 1172_dugago 1172_dugago_2 1509_mousek 1511_mdrock 1504_cqbw 2003_rockman 1513_dekght 1513_dekght_2 1050_lslime 1273_stmgun_2 1275_dwlock_2 1116_liprr 1118_lidbox_2 1119_vofsd 1121_lifbos_2 1516_jakill 10098_crhro 2025_syufo 1288_duskls 1288_duskls_2 1292_duskld 10018_sgrobh 10127_rkmbst_2 10042_prtrop_2 2052_smgia 2050_smsha 2010_csdcr 10118_ymgprc 10116_ymgtop 10162_mnctpt 1425_lrcmra_2 1427_lrnazg 1539_reid 10044_wintun 1517_xi 1525_blkswb 1535_wlfmster 10122_uacann_2 10027_vtsk 1272_nhtank_2 1502_crowns 10067_ftsjc 1328_cbjedi 10112_ymgds 1234_dsubrl 1234_dsubrl_2 10034_cnvsax 10138_xdsnow 1209_sfden_2 1364_spnaxe_2 2016_csphtm 1162_magmot 1197_sfshu_2 10084_hlegle 10144_xdelk_2 1040_bombd 1158_divman 1195_sfyin 1512_mcmstr'
    .split(' ')
    .map((id) => 'enemy_' + id),
);
// Same event sequence, different local parameters. Only hand-reviewed pairs.
export const sharedKits = {
  enemy_1363_spnshd: 'enemy_1363_spnshd_2',
  enemy_1409_bdguad_3: 'enemy_1409_bdguad_2',
  enemy_1118_lidbox: 'enemy_1118_lidbox_2',
  enemy_1275_dwlock: 'enemy_1275_dwlock_2',
  enemy_1292_duskld_2: 'enemy_1292_duskld',
  enemy_1402_tgshd: 'enemy_1402_tgshd_2',
  enemy_1427_lrnazg_2: 'enemy_1427_lrnazg',
};
const supported = new Map([...engineEnemies].map((id) => [id, kit]));
for (const id of Object.keys(expansion)) supported.set(id, table);
for (const [mode, keys] of [
  [
    kit,
    `1062_rager_2 1072_dlancer 1112_emppnt_2 1148_dssbr 1148_dssbr_2 1160_hvyslr 1161_tidmag_2
    1165_duhond_2 1166_dusbr_2 1169_duphlx_2 1168_dumage_2 1170_dushld_2 1174_duholy_2 1183_mlasrt
    1229_darmy 1270_nhstlk 1270_nhstlk_2 1299_ymkilr_2 1305_mhslim_2 1329_cbshld_2 1407_hummbd
    2009_csaudc 2021_syfish 10031_cnvsld 10094_crstf 10099_crvln 1042_frostd 10054_cjhot
    1019_jshoot_2 1045_hammer_2 1389_winbab_2 10097_crshd 1439_dslntf 1439_dslntf_2
     1320_wdrrl_2 10087_hlchgr 10156_mncrer 1422_lrsldr 1422_lrsldr_2`,
  ],
  [
    table,
    `1413_mmstck 1213_mtrsnp 1214_mtrmgc 1376_ltndru 2135_shkrbt 10147_nsbomb 10229_agactr_2 10196_ubba 10123_uareap 10123_uareap_2
    1074_dbskar 1152_dsurch 1321_wdarft 1267_nhpbr 1267_nhpbr_2 1014_rogue_2 1016_diaman 1028_mocock 1027_mob 1030_wteeth 1030_wteeth_2 1033_handax 1038_lunmag 1056_ganwar
    1134_diamd 1147_dshond 1149_dsbow 1189_krgaxe 1212_mtrfol 1423_lrfkkt_2 2046_smwar 1044_zomstr_2 1150_dsjely 1153_dsexcu
    1025_reveng_2 1249_lysdb 1182_flasrt_3`,
  ],
  [
    table,
    '1018_aoemag_2 1024_mortar_2 1057_gansho_2 1254_lypa 1255_lybgpa_2 1256_lyacpa_2 1291_dusrch_2 1022_dmage 1022_dmage_2 1183_mlasrt_3',
  ],
  [
    base,
    '1415_mmkabi_2 10124_uashld_2 10043_sailor 1005_yokai_3 1006_shield_2 1006_shield_3 1041_lazerd_2 1325_cbgpro_2 1381_winman_2 1433_dsbasi 1433_dsbasi_2 1010_demon',
  ],
])
  for (const key of keys.split(/\s+/)) supported.set('enemy_' + key, mode);
for (const id of Object.keys(sharedKits)) supported.set(id, table);
// Reviewed calibration cohorts stay fixed across admin edits and process restarts.
// Original version-1 selections implicitly retain the other foundation units.
export const originalPicks = new Set();
for (const [tier, role, keys] of [
  [1, '突击', '1009_lurker 1021_bslime 1025_reveng 1116_liprr 1148_dssbr 1148_dssbr_2 1165_duhond_2 1195_sfyin 1229_darmy 1267_nhpbr 1288_duskls 1422_lrsldr 2021_syfish 10031_cnvsld 10094_crstf 10112_ymgds 10138_xdsnow 1000_gopro_2 1010_demon 1043_zomsbr 1046_agent 1071_dftman 1249_lysdb 1325_cbgpro 1325_cbgpro_2 1381_winman 1381_winman_2 1433_dsbasi 1433_dsbasi_2 10043_sailor 1014_rogue_2 1016_diaman 1027_mob 1030_wteeth 1147_dshond 1189_krgaxe 1212_mtrfol 1123_spsbr 1277_sgman 1344_ddlamb_2 1352_eslime 1395_dhxts 2043_smsbr 7005_xbbull 10103_mjcppp 10193_ubhh'],
  [1, '坦克', '10156_mncrer 1169_duphlx 1249_lysdb_2 1033_handax 1134_diamd 1125_spshld 1129_spklr 1279_sgbdg_2 10052_cjshld'],
  [1, '输出', '1019_jshoot 1023_jmage 1040_bombd 1158_divman 1168_dumage 1305_mhslim_2 1407_hummbd 1005_yokai_2 1213_mtrsnp 1028_mocock 1038_lunmag 1149_dsbow 1150_dsjely 1153_dsexcu 1214_mtrmgc 1128_spmage 1171_durokt 1192_krgscr 1250_lyengs 1278_sgbow 1345_tplamb_2 2022_syzeni 10157_mnggyl'],
  [2, '突击', '1067_snslime 1072_dlancer 1118_lidbox_2 1166_dusbr_2 1267_nhpbr_2 1270_nhstlk 1288_duskls_2 1299_ymkilr 1328_cbjedi 1422_lrsldr_2 1502_crowns 10042_prtrop_2 10087_hlchgr 1413_mmstck 1025_reveng_2 1030_wteeth_2 1044_zomstr_2 1056_ganwar 1118_lidbox 1309_mhboar 10087_hlchgr_2 10161_mnserv'],
  [2, '坦克', '1045_hammer 1081_sotisd 1119_vofsd 1160_hvyslr 1169_duphlx_2 1170_dushld 1329_cbshld 2009_csaudc 10044_wintun 10097_crshd 10098_crhro 10144_xdelk_2 1001_bigbo 1006_shield_2 1061_zomshd 1254_lypa 10196_ubba 1423_lrfkkt_2 2046_smwar 1349_rckshp 7015_xbcrab2 1134_diamd_2 10185_pppshd_2'],
  [2, '辅助', '1042_frostd 1291_dusrch_2'],
  [2, '输出', '1019_jshoot_2 1168_dumage_2 1234_dsubrl 10018_sgrobh 10034_cnvsax 10084_hlegle 10099_crvln 1041_lazerd 1275_dwlock 1376_ltndru 1018_aoemag_2 1022_dmage 1057_gansho_2 1074_dbskar 1409_bdguad_3 1350_mgcshp 2134_shrshep 1070_iced 1233_dsshtr 1300_ymmir 10088_hlsnip_2'],
  [3, '突击', '2115_dylbg2 2114_dylbgg 1175_dushdo_2 1197_sfshu_2 1270_nhstlk_2 1292_duskld 1299_ymkilr_2 1439_dslntf 1501_demonk 10067_ftsjc 10116_ymgtop 10147_nsbomb 1259_durwar_2 1307_mhrhcr_2 2015_csicem 7070_xbrckg 1144_merlgd_2 10044_wintun_2 1427_lrnazg_2'],
  [3, '坦克', '1172_dugago 1045_hammer_2 1121_lifbos_2 1170_dushld_2 1174_duholy 1234_dsubrl_2 1329_cbshld_2 1425_lrcmra_2 10054_cjhot 10118_ymgprc 10127_rkmbst_2 1006_shield_3 1092_mdgint 1415_mmkabi_2 2002_bearmi 10124_uashld_2 1152_dsurch 1255_lybgpa_2 1292_duskld_2 1363_spnshd 1402_tgshd 1402_tgshd_2 1163_hvymot_2 1264_durgrd_2 1274_stmram 18005_lhwand 1092_mdgint_2'],
  [3, '治疗', '10089_hlsprt'],
  [3, '辅助', '1017_defdrn 1355_mrfly_2'],
  [3, '输出', '1050_lslime 1112_emppnt 1161_tidmag 1161_tidmag_2 1162_magmot 1183_mlasrt 1272_nhtank_2 1389_winbab_2 1504_cqbw 1513_dekght_2 2010_csdcr 2016_csphtm 2025_syufo 2050_smsha 10162_mnctpt 1005_yokai_3 1041_lazerd_2 2135_shkrbt 10123_uareap 1022_dmage_2 1024_mortar_2 1182_flasrt_3 1183_mlasrt_3 1256_lyacpa 1256_lyacpa_2 1113_empace_2 1114_rgrdmn_2 1154_dsmant 1184_cadkgt 1216_cansld_2 1241_ltmage_2 1332_cbterm_2 1417_mmdudu_2 2007_flwitch 2014_csicer 2023_sypult 2026_syudg 7054_xbsmi 10210_muwiz 1217_rescar 10026_vtzepl_2 10122_uacann'],
  [4, '突击', '1503_talula 1512_mcmstr 1528_manfri 1539_reid 3002_ftrtal 1427_lrnazg 1439_dslntf_2 10229_agactr_2 2089_skzjkl 2110_dyyrzf 2111_dyyrz2 1571_mirbst'],
  [4, '坦克', '1172_dugago_2 1174_duholy_2 1209_sfden_2 1511_mdrock 1513_dekght 1516_jakill 1517_xi 1535_wlfmster 2003_rockman 2052_smgia 2085_skzjxd 1588_ubbphw 2075_skgly2 2112_dyhlgy 10077_mpbarr_2 2145_cadejo 7002_veingd_2'],
  [4, '输出', '1112_emppnt_2 1273_stmgun_2 1275_dwlock_2 1320_wdrrl_2 1321_wdarft 1364_spnaxe_2 1500_skulsr 1509_mousek 1525_blkswb 2005_axetro 10027_vtsk 10122_uacann_2 1510_frstar2 10123_uareap_2 1184_cadkgt_3 1508_faust 1546_cliff 1547_blord 2071_skzdny 2126_dycyue 6032_fxdjj 2006_flsnip'],
  [5, '突击', '1157_hymwr 2141_shsgz2 1506_patrt 7012_wilder'],
  [5, '坦克', '2124_dyjsfg 2082_skzdd 1557_trcerb 1580_mnchrn 2038_sydonq'],
  [5, '治疗', '1507_mephi 1514_smephi'],
  [5, '输出', '2080_skzlwy 2008_flking 2037_sygirl 2150_shchmr'],
  [6, '输出', '2039_syskad'],
]) {
  for (const key of keys.split(' ')) {
    const id = 'enemy_' + key;
    const mode = roster.get(id)?.mode ?? supported.get(id);
    if (!mode) throw Error('Missing reviewed implementation ' + id);
    originalPicks.add(id);
    roster.set(id, { tier, role, mode });
  }
}
for (const [id, [tier, role]] of Object.entries({ ...sixth, ...seventh })) {
  originalPicks.add(id);
  roster.set(id, { tier, role, mode: table });
}
roster.set('enemy_9012_acloon', { tier: 4, role: '输出', mode: table });
// [ASSUMED] Wave audit. Preserve originalPicks (nomination weight) and the
// reference tier for calibration, even for implicitly retained enemies.
export const operatorTierChanges = {
  rb_op_sbell2: { from: 4, to: 5 },
  rb_op_ela: { from: 5, to: 4 },
  rb_op_glady: { from: 5, to: 4 },
  rb_op_agoat2: { from: 6, to: 5 },
};
export const waveTierChanges = {
  // [ASSUMED] PvP feedback. The three-target caster keeps the same panel.
  enemy_1350_mgcshp: { from: 2, to: 3, keepStats: true },
  enemy_2052_smgia: { from: 4, to: 3 },
  enemy_1513_dekght: { from: 4, to: 3 },
  enemy_1513_dekght_2: { from: 3, to: 4 },
  enemy_1070_iced: { from: 2, to: 1, keepStats: true },
  // [ASSUMED] Four-wave review. Retain the source cohort for calibration.
  enemy_1547_blord: { from: 4, via: 5, to: 6 },
  enemy_2141_shsgz2: { from: 5, to: 4 },
  enemy_1320_wdrrl_2: { from: 4, to: 3 },
  enemy_2110_dyyrzf: { from: 4, to: 3 },
  enemy_2111_dyyrz2: { from: 4, to: 3 },
  enemy_2005_axetro: { from: 4, to: 3 },
  enemy_10123_uareap_2: { from: 4, to: 3 },
  enemy_1500_skulsr: { from: 4, to: 3 },
  enemy_6032_fxdjj: { from: 4, to: 3 },
  enemy_7012_wilder: { from: 5, to: 4 },
  enemy_1557_trcerb: { from: 5, to: 4 },
  enemy_1580_mnchrn: { from: 5, to: 4 },
  enemy_1197_sfshu_2: { from: 3, to: 2 },
  enemy_10087_hlchgr: { from: 2, to: 1 },
  enemy_1092_mdgint: { from: 3, to: 2 },
  enemy_1019_jshoot_2: { from: 2, to: 3 },
  enemy_1309_mhboar: { from: 2, to: 3 },
  enemy_1118_lidbox: { from: 2, to: 1 },
  enemy_1062_rager_2: { from: 3, to: 2 },
};
for (const [id, { from, via, to }] of Object.entries(waveTierChanges)) {
  const entry = roster.get(id);
  if (entry?.tier !== from || Math.abs((via ?? from) - to) !== 1 ||
      (via != null && Math.abs(from - via) !== 1)) throw Error('Invalid tier change ' + id);
  roster.set(id, { ...entry, tier: to });
}

export function approvedEnemy(u) {
  const entry = roster.get(u.id);
  return !!entry && entry.mode === u.nativeMode && roles.includes(u.role) &&
    Number.isInteger(u.tier) && u.tier >= 1 && u.tier <= 6;
}
