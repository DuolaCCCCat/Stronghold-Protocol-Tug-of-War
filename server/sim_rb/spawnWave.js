// server/sim_rb/spawnWave.js
// BOSS 身后 10x8 棋盘 1:1 映射刷兵 + 独占单目标 I/II 阶 额外刷兵 BUFF
// 服务端在 T - 1.5s 调用 buildWaveSpawnSnapshot() 打包广播，客户端在 spawnTick 直接落地生成

import { squadSize } from '../../shared/rb_casual.js';
import { postAt, FORK_X } from '../../shared/rb_threeLane.js';
import { onBench, randomSpawnBounds, tacticalAt } from '../../shared/rb_rules.js';

// 固定偏移，避免满级 10 名出兵时落点完全重叠及跨浏览器三角函数误差。
export const DET_RING_OFFSETS = [
  [0, 0],
  [0.35, 0],
  [-0.35, 0],
  [0, 0.35],
  [0, -0.35],
  [0.25, 0.25],
  [-0.25, 0.25],
  [0.25, -0.25],
  [-0.25, -0.25],
  [0.32, 0.14],
];

/**
 * Z 键独占单目标指派（仅对 I / II 阶 生效，重选直接转移）
 */
export function assignRandomSpawnTarget(player, plotUnit, unitDefs) {
  if (!player.randomSpawnUnlocked) return { ok: false, reason: 'PREREQ_MISSING' };
  if (player.cooldowns?.randomSpawnRecastTicks > 0) return { ok: false, reason: 'ON_COOLDOWN' };
  if (!plotUnit || onBench(plotUnit) || plotUnit.ownerId !== player.id) return { ok: false, reason: 'INVALID_TARGET' };

  const def = unitDefs.get(plotUnit.unitId);
  if (!def || (def.tier !== 1 && def.tier !== 2)) {
    return { ok: false, reason: 'TIER_NOT_ELIGIBLE' };
  }

  player.randomSpawnTargetPlotUnitId = plotUnit.id;
  return { ok: true, targetId: plotUnit.id };
}

/**
 * 2 合 1 消耗地块单位时调用：若带有额外刷兵标记的单位被合成消耗，自动清空指针防止科技报废
 */
export function clearRandomSpawnIfConsumed(player, consumedPlotUnitIds) {
  if (!player.randomSpawnTargetPlotUnitId) return;
  if (consumedPlotUnitIds.includes(player.randomSpawnTargetPlotUnitId)) {
    player.randomSpawnTargetPlotUnitId = null;
  }
}

/**
 * 服务端在刷兵前 syncLeadSec (1.5s) 调用：
 * 冻结当轮出兵玩家的地块、固定基础属性，并在服务端统一 roll 出单目标刷兵数量 N，
 * 生成可直接通过 WebSocket 广播给全员的紧凑波次出兵描述符数组。
 */
export function buildWaveSpawnSnapshot(player, config, rng, tick = null) {
  const isBlue = player.side === 'BLUE';
  const boardOrigin = isBlue ? config.map.spawnBoard.blueOrigin : config.map.spawnBoard.redOrigin;
  const cols = config.map.plot.cols;

  const { min, max } = randomSpawnBounds(config, player.randomSpawnCapLevel);

  const spawns = [];
  for (const plotUnit of player.plotUnits) {
    if (onBench(plotUnit)) continue;
    // 1:1 映射至己方 BOSS 身后 10x8 棋盘（保证前排在靠近中线一侧）
    const baseX = isBlue
      ? boardOrigin.x + plotUnit.col + 0.5
      : boardOrigin.x + (cols - 1 - plotUnit.col) + 0.5;
    const baseY = boardOrigin.y + plotUnit.row + 0.5;

    const post = postAt(player, plotUnit.col, plotUnit.row);
    const tactical = tacticalAt(player, plotUnit.col, plotUnit.row);
    const isBuffedAnchor =
      !post && Boolean(player.randomSpawnUnlocked) && plotUnit.id === player.randomSpawnTargetPlotUnitId;

    const second = player.standard && player.extraSlot && plotUnit.id === player.secondTarget;
    const count = config.casual && isBuffedAnchor ? (tick == null ? min : squadSize(tick))
      : second ? 2 : isBuffedAnchor ? min + Math.floor(rng() * (max - min + 1)) : 1;

    for (let i = 0; i < count; i++) {
      const [ox, oy] = DET_RING_OFFSETS[i % DET_RING_OFFSETS.length];
      spawns.push({
        unitId: plotUnit.unitId,
        ...(config.lanes && {
          cardId: plotUnit.id, assignment: plotUnit.assignment || 0, slot: player.slot,
          task: post ? 'guard' : 'main', lane: post?.lane ?? player.lane, extra: i > 0,
          offset: plotUnit.row - (config.lanes.standard ? 3.5 : 1.5), post: post?.index,
          ...(config.lanes.standard && { row: plotUnit.row, col: plotUnit.col, standard: true }),
          ...(config.lanes.standard && i > 0 && { reinforcement: second ? 1 : 0 }),
        }),
        ...(tactical && { tactical }),
        x: post ? (isBlue ? -FORK_X : FORK_X) : Number((baseX + ox).toFixed(3)),
        y: post ? (post.lane === 'north' ? -2.5 : 2.5) : Number((baseY + oy).toFixed(3)),
      });
    }
  }

  return {
    ...(config.lanes && { slot: player.slot, lane: player.lane, orderTick: player.orderTick ?? 0,
      recalls: player.recalls.splice(0), fast: !!player.levels.F, medic: !!player.levels.H }),
    ownerId: player.id,
    side: player.side,
    buffs: { atkMult: 1, hpMult: 1, defMult: 1, resFlatBonus: 0 },
    spawns,
  };
}
