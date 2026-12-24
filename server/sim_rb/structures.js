import { CORE_MODELS } from '../../shared/rb_rules.js';

// The hit crossing a threshold pays full damage. Subsequent hits in the
// same tick already see the shield. Overlapping windows never multiply DR.
export function checkCore(u, c, tick) {
  if (!c.coreShield) return;
  const stage = u.hp * 3 <= u.maxHp ? 2 : u.hp * 3 <= 2 * u.maxHp ? 1 : 0;
  if (stage <= (u.shieldStage || 0)) return;
  u.shieldStage = stage;
  u.shieldUntil = tick + c.coreShield.durationSec * c.sim.tickRateHz;
}

export function hitCore(u, amount, c, tick = u.operatorTick ?? 0) {
  const loss = tick < u.shieldUntil ? Math.round(amount * (1 - c.coreShield.reduction)) : amount;
  u.hp -= loss;
  checkCore(u, c, tick);
}

export function structures(c) {
  const result = [];
  for (const side of ['BLUE', 'RED']) {
    for (const kind of ['boss', 'statue']) {
      const d = c.structuresBlue[kind];
      result.push({
        ...d,
        id: result.length + 1,
        kind,
        taunt: 0,
        side,
        x: d.position[0] * (side === 'BLUE' ? 1 : -1),
        y: d.position[1],
        radius: d.radiusTiles,
        maxHp: d.hp,
        range: d.rangeTiles,
        cd: 0,
        interval: Math.round(d.atkIntervalSec * c.sim.tickRateHz),
        targetMask: d.antiAir ? 'ALL' : 'GROUND',
        traits: [],
        ...(kind === 'boss' && { name: CORE_MODELS[side].name, modelId: CORE_MODELS[side].modelId }),
        guard: kind === 'statue',
      });
    }
  }
  if (c.treasure) {
    const { positions, hp, ...model } = c.treasure;
    for (const [x, y] of positions) {
      result.push({
        ...model, id: result.length + 1, kind: 'treasure', side: 'NEUTRAL',
        x, y, radius: model.bodyRadius, hp, maxHp: hp, def: 0, res: 0,
        atk: 0, range: 0, taunt: 0, immuneDebuffs: true, traits: [],
      });
    }
  }
  // Appended after treasures to preserve their public IDs. Historical audit
  // snapshots without outpost data retain their original lane and serials.
  if (c.outpost) for (const side of ['BLUE', 'RED']) {
    const d = c.outpost;
    const hp = c.structuresBlue.statue.hp * d.hpRatio;
    result.push({
      ...d, id: result.length + 1, side, kind: 'outpost', hp, maxHp: hp,
      x: d.position[0] * (side === 'BLUE' ? 1 : -1), y: d.position[1],
      radius: d.bodyRadius, atk: d.atk || 0, range: d.rangeTiles || 0, immuneDebuffs: true, traits: [],
      cd: 0, interval: Math.round((d.atkIntervalSec || 0) * c.sim.tickRateHz),
      targetMask: d.antiAir ? 'ALL' : 'GROUND', guard: !!d.atk,
    });
  }
  return result;
}

export function summonPatrol(c, { side, x, y }, id) {
  const d = c.patrol;
  const [left, right] = c.map.corridor.walkableXBounds;
  const blue = side === 'BLUE';
  // [ASSUMED] Head for the front first. Respect the lane's outer collision margin.
  const minX = blue ? left + d.bodyRadius : right / 5;
  const maxX = blue ? left / 5 : right - d.bodyRadius;
  return {
    ...d, id, side, x, y, guard: true, minion: true, fresh: true,
    patrol: { minX, maxX, goal: blue ? maxX : minX, y },
    radius: d.bodyRadius, maxHp: d.hp, interval: Math.round(d.bat * c.sim.tickRateHz),
    cd: 0, taunt: 0, traits: [],
  };
}
