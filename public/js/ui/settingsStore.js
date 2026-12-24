// Shared preference state without loading the settings modal / audio just to read image visibility.
// Persist here so RB can use the same control without applying the main game's audio / document effects.
import { createStore, loadPref, savePref } from '../store.js';
import { sanitizeSettings } from './gameLogic/settings.js';

// The first slot changes from unlock (C) to upgrade (D) during play.
export const researchSlots = ['C', 'U', 'R', 'B', 'M'];
export function researchBindings(raw) {
  const keys = {};
  for (const slot of researchSlots) {
    const value = raw?.[slot];
    if (typeof value !== 'string') continue;
    const key = value.toUpperCase();
    if (!/^(?:[!-~]|F(?:[1-9]|1[0-2]))$/.test(key) || 'QWESAGNZ12'.includes(key)) continue;
    if (!Object.values(keys).includes(key)) keys[slot] = key;
  }
  return keys;
}

// Keep RB-only switches out of the main settings schema and its search index.
// createStore.set merges partial writes, including main-game sanitised patches.
function sharedSettings(raw) {
  return {
    rbCursor: raw?.rbCursor !== false,
    rbReduceMotion: raw?.rbReduceMotion === true,
    rbLeftPan: raw?.rbLeftPan !== false,
    rbMaster: Number.isFinite(raw?.rbMaster) ? Math.max(0, Math.min(1, raw.rbMaster)) : 1,
    rbAutoFx: raw?.rbAutoFx !== false,
    rbFxQuality: ['low', 'medium', 'high'].includes(raw?.rbFxQuality) ? raw.rbFxQuality : 'high',
    rbLighting: raw?.rbLighting === 'dusk' ? 'dusk' : 'daylight',
    rbUnitShadows: raw?.rbUnitShadows !== false,
    rbPriorityField: raw?.rbPriorityField !== false,
    ...sanitizeSettings(raw), skillFx: raw?.skillFx !== false, glowFx: raw?.glowFx !== false,
    rbResearchKeys: researchBindings(raw?.rbResearchKeys),
  };
}
export const settingsStore = createStore(sharedSettings(loadPref('settings', null)));
settingsStore.subscribe((s) => savePref('settings', sharedSettings(s)));

/** @param {Partial<ReturnType<typeof sharedSettings>>} patch */
export function updateSettings(patch) {
  settingsStore.set(sharedSettings({ ...settingsStore.get(), ...patch }));
}
