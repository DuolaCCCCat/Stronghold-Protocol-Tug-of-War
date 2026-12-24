// [ASSUMED] A live casual room derives its rules from the common data.
// Never mutate the template: standard, experimental and old replay configs share it.
export function casualConfig(base, size) {
  const c = structuredClone(base);
  c.casual = true;
  Object.assign(c.rules, { mode: size + 'v' + size, slotSpan: base.rules.teamSize, teamSize: size });
  for (const [tier, total] of [[1,12], [2,13], [3,12], [4,10]])
    c.matchPool.tierCaps[tier].total = total;
  Object.assign(c.economy, { startingCrystals: 400, baseIncome: 90 });
  c.economy.pylon.baseMaxCount = 0;
  Object.assign(c.structuresBlue.boss, { hp: 480000, atk: 1350, bonusAtkVsEliteOrBoss: 1850, rangeTiles: 8 });
  c.structuresBlue.statue.hp = 150000;
  c.tech.engineeringBay.buildCost = 200;
  c.tech.converter = { buildCost: 200 };
  // Last full rotation ends with wave 102 at 50:45. Give it 75s to fight.
  c.finale = { warningSec: 48 * 60, stopSec: 51 * 60, startSec: 52 * 60, maxDurationSec: 180 };
  return c;
}

export const casualPay = tick => tick <= 6000 ? 90 : tick <= 12000 ? 120 : tick <= 18000 ? 150 : 160;
export const squadSize = tick => Math.min(10, 5 + Math.floor(tick / 3600));
export const nukeLevel = tick => Math.min(10, Math.floor(tick / 2400));

// 2x8 dedicated workshop. Fixed pads prevent a 1x1 seat fragmenting a 2x2 site.
export const pads = { engineeringBay: 0, converter: 2, ghostAcademy: 4 };
export const casualBuildings = [...Object.keys(pads), 'bench'];
export function padFor(p, key) {
  if (key === 'bench') {
    const row = [6, 7].find(row => !p.benches.some(b => b.row === row));
    return row === undefined ? null : { col: -1, row };
  }
  if (!Object.hasOwn(pads, key) || p[key]) return null;
  return { col: -2, row: pads[key] };
}
export const padPrice = (c, key) => key === 'bench' ? c.economy.bench.cost : c.tech[key].buildCost;
