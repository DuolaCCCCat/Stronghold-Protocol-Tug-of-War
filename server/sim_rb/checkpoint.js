import { RbWorld } from './RbWorld.js';
import { canCheckpoint } from './stronghold.js';
import { captureCredits, restoreCredits } from './combatStats.js';
import { elementLinks, restoreElements } from './element.js';

// This graph is for structured clone, never JSON or network transmission.
// The server owns the pending command queue. Native callbacks must replay.
// Finale resets every actor, so only career statistics survive that boundary.
export function captureWorld(w, cutover = false) {
  if (cutover) return { tick: w.tick, stats: w.stats };
  if (!canCheckpoint(w)) return null;
  const state = {};
  for (const [key, value] of Object.entries(w)) {
    if (['defs', 'c', 'queue', 'stats'].includes(key) || typeof value === 'function') continue;
    state[key] = value;
  }
  const elements = elementLinks(w.all);
  return { tick: w.tick, stats: w.stats, state, elements, links: captureCredits([state, elements]) };
}

export function recoverWorld(c, pool, selfId, saved) {
  const w = new RbWorld(c, pool, selfId);
  if (!saved) return w;
  // Structured clone retains Maps and the original finale.damage alias.
  // Rehydrate only the data, keeping CombatStats methods on its prototype.
  Object.assign(w.stats, saved.stats);
  w.stats.selfId = selfId;
  w.tick = saved.tick;
  if (saved.state) {
    Object.assign(w, saved.state);
    restoreElements(saved.elements);
    restoreCredits(w.stats, saved.links);
  }
  return w;
}
