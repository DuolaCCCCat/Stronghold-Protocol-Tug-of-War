import submission from '../data/rb_enemy_selection.json' with { type: 'json' };
import { originalPicks } from '../shared/rb_roster.js';
import { branchPanel } from '../shared/rb_branches.js';
import { panel, applyPatch, validateSelection, validateOverrides } from '../shared/rb_balance.js';

export const nominations = new Map(validateSelection(submission).enemies.map((u) => [u.id, u]));

// Always calibrate the entire reviewed cohort before changing admission or stats.
export function applyBalance(units, report, overrides, selection = submission) {
  const picked = new Map(validateSelection(selection).enemies.map((u) => [u.id, u]));
  const reviewed = units.filter((u) => u.eligible);
  validateOverrides(overrides, new Set(reviewed.map((u) => u.id)));
  report.basePanels = {};
  report.savedOverrides = overrides.units;
  report.globals = { branches: overrides.branches, falloff: overrides.falloff, healerAtkByTier: overrides.healerAtkByTier,
    healingCurve: overrides.healingCurve };
  report.overrides = {};
  report.selection = selection;
  for (const u of reviewed) {
    report.basePanels[u.id] = panel(u);
    if (!u.charId) {
      const entry = picked.get(u.id);
      // Showing the 20 implicit picks as checked must not change draft weights.
      u.nominated = originalPicks.has(u.id) && !!entry;
      u.eligible = !!entry || (!selection.explicit && !originalPicks.has(u.id));
      if (entry) {
        u.tier = entry.tier ?? u.tier;
        u.role = entry.role;
      }
    }
    if (!u.eligible) continue;
    const role = overrides.units[u.id]?.role ?? u.role;
    Object.assign(u, branchPanel(report.calibration?.byId[u.id]?.basis, role, overrides.branches,
      overrides.healerAtkByTier, overrides.units[u.id]?.tier ?? u.tier));
    if (overrides.units[u.id]) {
      report.overrides[u.id] = overrides.units[u.id];
      applyPatch(u, overrides.units[u.id]);
    }
  }
}
