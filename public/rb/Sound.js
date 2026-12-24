import { audio, installAudio } from '/js/audio.js';
import { settingsStore, updateSettings } from '/js/ui/settingsStore.js';
let manifest;
installAudio({ getManifest: () => manifest });
// Keep a legacy RB mute only if no shared preference was saved yet.
if (!localStorage.getItem('sp.pref.settings') && localStorage.rbMute === '1') updateSettings({ muted: true });
function applyVolumes({ muted, sfx, bgm, rbMaster }) {
  audio.setVolumes({ muted, sfx: sfx * rbMaster, voice: 0, bgm: bgm * rbMaster });
}
applyVolumes(settingsStore.get());
settingsStore.subscribe(applyVolumes);
audio.playBgm('lobby');
fetch('/data/assets.json')
  .then((r) => r.json())
  .then((data) => {
    manifest = data;
    audio.refreshBgm();
  })
  .catch(console.warn);
export { audio };
window.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button:not(:disabled)')) audio.sfx('click', { volume: 0.5 });
});
export function sound(u, kind, active = false) {
  if (u.charId && (kind === 'skill' || kind === 'die')) return;
  const id = u.modelId || u.unitId;
  const tactical = (u.casting?.type === 'nearl2' && u.operation?.dropRadius) ||
    (u.casting?.type === 'acloon' && u.casting.lockRange);
  const gain = tactical && kind !== 'die' ? 0.3 : 1;
  if (id && audio.unit(id, kind, u.id, u.slot ? u.slot - 1 : undefined, active, gain)) return;
  if (kind === 'hit') return;
  const fallback = kind === 'die' ? 'enemyDie' : kind === 'skill' ? 'tokenDeploy' : 'enemyHit';
  audio.battle(fallback, { unitKey: u.id + kind, volume: gain * (kind === 'attack' ? 0.34 : 0.46) });
}
