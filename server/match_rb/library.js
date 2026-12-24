import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { panel } from '../../shared/rb_balance.js';
import { canonicalRole, normalizeBranches, roleQuotas } from '../../shared/rb_roles.js';
import { RB_ELEMENT_GAUGE_MAX } from '../../shared/rb_rules.js';

export const repo = fileURLToPath(new URL('../../', import.meta.url));
export function createLibrary(root) {
  const file = (name) => join(root, 'data', name + '.json');
  const read = (name) => JSON.parse(readFileSync(file(name), 'utf8'));
  const stamp = () => statSync(file('rb_units_report')).mtimeMs;
  let current, building = false;
  function load() {
    const next = { c: read('rb_config'), units: read('rb_units_all'), report: read('rb_units_report'),
      builtAt: stamp() };
    if (next.units.filter((u) => u.eligible).length !== next.report.eligible)
      throw Error('Incomplete RB library');
    // Old generated snapshots may be served before the first rebuild.
    next.c.sim.elementGaugeMax ??= RB_ELEMENT_GAUGE_MAX;
    for (const u of next.units) u.role = canonicalRole(u.role);
    for (const tier of Object.values(next.c.matchPool.tierCaps)) tier.quotas = roleQuotas(tier.quotas);
    normalizeBranches(next.c.sim.branches);
    for (const base of Object.values(next.report.basePanels ?? {})) base.role = canonicalRole(base.role);
    // The first admin rebuild may start from a pre-admin units report.
    next.report.basePanels ??= Object.fromEntries(next.units.filter((u) => u.eligible).map((u) => [u.id, panel(u)]));
    current = next;
    return next;
  }
  return {
    root, file, read,
    get building() { return building; },
    get() {
      if (!current || (!building && current.builtAt !== stamp())) return load();
      return current;
    },
    async rebuild(run) {
      if (building) throw Error('Build already running');
      this.get();
      building = true;
      try {
        const log = await run(root);
        load();
        return log;
      } finally {
        building = false;
      }
    },
  };
}
export const library = createLibrary(repo);
