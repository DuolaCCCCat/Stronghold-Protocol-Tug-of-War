import { expansion } from '../shared/rb_expansion.js';
// RB's procedural fallback when the local FX index has no matching ability.
// [ASSUMED] Group by weapon / talent, using the roster's stable family IDs.
// Never infer the attack from range alone (e.g. the two 1513 knights).
const families = {
  slash: [1002, 10031, 10043, 1009, 10112, 10116, 10118, 1014, 1015, 10196, 1020, 1027,
    1043, 1046, 1062, 1071, 1080, 1166, 1175, 1189, 1195, 1197, 1212, 1229, 1249, 1267,
    1299, 1320, 1328, 1381, 1402, 1422, 1502, 1525, 2009, 2016, 2017, 2046, 2089],
  cleave: [1001, 10087, 1010, 1025, 1033, 1069, 1364, 1409, 1539],
  thrust: [10042, 10094, 10156, 1072, 1169, 1174, 1413, 1506, 2052, 2082],
  smash: [10034, 10044, 1006, 10124, 10144, 1030, 1044, 1045, 1061, 1076, 1081, 1092,
    1119, 1121, 1160, 1170, 1172, 1209, 1291, 1329, 1363, 1415, 1423, 1511, 1513, 2003, 2124],
  punch: [1056, 1116, 1118, 1254, 1255, 2002],
  bite: [1000, 1007, 1021, 1067, 1165, 1270, 1325, 1433],
  claw: [10127, 10138, 1016, 1134, 1147, 1148, 1425, 1427, 1535, 2021],
  fireSlash: [1031, 10067, 10229, 1288, 1292],
  pulse: [10097, 1152, 1234, 1376, 1439],
  firePulse: [10054],
  shield: [1017, 1355, 1430, 2085],
  frostAura: [1042],
  summon: [1196, 1198, 1210, 1321, 1367],
  arrow: [1057, 2135],
  crossbow: [1066, 1003, 1019, 1158, 1508],
  sniper: [1047, 1182, 1183, 1213, 1389],
  tracer: [10027, 10098, 10123, 1256],
  drone: [1005, 10084, 1407, 1528],
  droneBeam: [1041],
  droneBomb: [10147, 1040],
  bomb: [10122, 1024, 1272, 1273, 1512],
  mortar: [1112],
  lob: [1113, 1114, 10162],
  grenade: [1028, 1500, 1504],
  axe: [2005],
  bolt: [1110, 10018, 1011, 1023, 1038, 1214, 1501, 1516],
  arcBlast: [1018, 1509],
  shadow: [10099, 1022, 1074, 1168, 1275, 2010],
  fireball: [1050, 1305, 1503, 3002],
  frost: [1068, 1505, 1510],
  frostChain: [2050],
  tide: [1161, 1162, 2039],
  shard: [1149, 1150, 1153, 1517, 2025],
  healWave: [1507],
};

const byFamily = new Map();
for (const [kind, ids] of Object.entries(families)) {
  for (const id of ids) {
    if (byFamily.has(String(id))) throw Error('Duplicate RB attack FX family ' + id);
    byFamily.set(String(id), kind);
  }
}

const byModel = {
  enemy_1513_dekght_2: 'runeArrow',
  enemy_1269_nhfly: 'seed',
  enemy_2040_syrott: 'tide',
  enemy_2068_skzirn: 'grenade',
  enemy_2090_skzjbc: 'pulse',
  char_180_amgoat: 'fireball',
  char_1035_wisdel: 'bomb',
  char_4133_logos: 'shadow',
  char_1039_thorn2: 'lob',
  char_1046_sbell2: 'frostPulse',
  char_474_glady: 'harpoon',
  char_1052_kalts2: 'shard',
  char_391_rosmon: 'mind',
  char_1016_agoat2: 'healWave',
  char_1044_hsgma2: 'smash',
  char_2025_shu: 'slash',
  char_4204_mantra: 'arcDart',
  char_202_demkni: 'punch',
  char_4231_clemnt: 'smash',
  char_4247_oxi: 'fireSlash',
  char_1045_svash2: 'cleave',
  char_4179_monstr: 'shard',
  enemy_9012_acloon: 'bolt',
  char_1040_blaze2: 'bolt',
  char_1014_nearl2: 'slash',
  char_2026_yu: 'fireSlash',
  char_017_huang: 'cleave',
  char_4228_closur: 'sniper',
  char_1029_yato2: 'slash',
  char_300_phenxi: 'grenade',
  char_4202_haruka: 'healWave',
  char_1015_aglna2: 'arcDart',
  char_4123_ela: 'sniper',
  char_1043_leizi2: 'lightning',
  char_213_mostma: 'pulse',
};

export function assignAttackFx(unit) {
  for (const u of [unit, unit.engine?.child, unit.brood, unit.bossData?.token, ...(unit.reinforcements ?? [])]) {
    if (!u) continue;
    u.fxKind = expansion[u.modelId]?.[0] ?? byModel[u.modelId] ?? byFamily.get(u.family) ?? u.summonFx;
    // The mounted impact has no standalone projectile in the local FX index.
    if (u.family === '2038') u.chargeFx = 'charge';
    if (!u.fxKind) throw Error('Missing RB attack FX for ' + u.modelId);
  }
}
