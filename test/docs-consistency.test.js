import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';
import { MAX_UNIT_RANGE, RB_ELEMENT_GAUGE_MAX } from '../shared/rb_rules.js';
import { casualConfig, casualPay } from '../shared/rb_casual.js';

const c = casualConfig(JSON.parse(readFileSync('data/rb_config.json')), 3);
const { rules, sim, spawning, map, economy, matchPool } = c;
const table = new Map(readFileSync('docs/RULES.md', 'utf8').split('\n')
  .filter(line => line.startsWith('|')).map(line => line.split('|').slice(1, 3).map(cell => cell.trim())));

const parameters = {
  协议版本: RB_PROTOCOL_VERSION,
  每队席位上限: rules.teamSize,
  每秒模拟步数: sim.tickRateHz,
  首波等待: spawning.firstWaveDelaySec,
  出兵间隔: spawning.turnIntervalSec,
  波次预发提前量: spawning.syncLeadSec,
  地图宽度: map.widthTiles,
  地图高度: map.heightTiles,
  备战区列数: map.plot.cols,
  备战区行数: map.plot.rows,
  初始基础收入: economy.baseIncome,
  '10 分钟后基础收入': casualPay(6100),
  '20 分钟后基础收入': casualPay(12100),
  基础收入上限: casualPay(18100),
  休闲主基地生命: c.structuresBlue.boss.hp,
  休闲决战开始: c.finale.startSec,
  休闲决战时限: c.finale.maxDurationSec,
  普通合成消耗数量: rules.mergeCount,
  合成候选数量: rules.mergeChoiceCount,
  'V 阶个人上限': rules.maxUnitsByTier[5],
  'VI 阶个人上限': rules.maxUnitsByTier[6],
  '各阶每局入池数量（I 至 VI）': Object.values(matchPool.tierCaps).map(cap => cap.total).join('、'),
  常规移动单位射程上限: MAX_UNIT_RANGE,
  元素损伤阈值: RB_ELEMENT_GAUGE_MAX,
  治疗人数曲线地板: sim.healingCurve.floor,
  单人治疗倍率: sim.healingCurve.soloMultiplier,
  单人加成衰减参数: sim.healingCurve.bonusDecay,
  治疗人数尺度: sim.healingCurve.teamScale,
};
for (const [label, value] of Object.entries(parameters)) {
  test('规则文档与当前配置一致 · ' + label, () => {
    assert.ok(value != null);
    assert.equal(table.get(label), String(value));
  });
}
