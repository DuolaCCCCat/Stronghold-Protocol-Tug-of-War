// Standard 2v2 only. Reserve a separate ID space for dealt fighters. Summons,
// buildings and effects retain the world's serial. Deployment counts live in
// lanes so they survive a replay/checkpoint and participate in the state hash.
const DEPLOY_BASE = 1000000;
// Mirror IDs share residues used by legacy movement (%2, %7 and %9). A stride
// coprime to those periods keeps the natural variety between different cards.
const MIRROR = 2 * 7 * 9;

// Preserve unique IDs for lookup and event order. Mirrored fighters use
// the same roll stream, independent of the side assigned in the lobby.
export function rollKey(u) {
  return u.standard && u.side === 'RED' && u.id >= DEPLOY_BASE ? u.id - MIRROR : u.id;
}

export function deploymentId(w, wave, spawn) {
  const red = wave.side === 'RED';
  const span = w.c.rules.slotSpan;
  const slot = (wave.slot ?? spawn.slot ?? 0) % span;
  const seat = slot + (red ? span : 0);
  const index = w.lanes.dealt[seat]++ * span + slot;
  return DEPLOY_BASE + (2 * MIRROR + 1) * index + (red ? MIRROR : 0);
}

// Cardinality, not the order in which a player bought or moved their pieces,
// determines a seat's range of IDs. Resolve formation ties locally.
export function formationOrder(wave) {
  const dir = wave.side === 'RED' ? -1 : 1;
  return wave.spawns.slice().sort((a, b) => dir * (b.x - a.x) || a.y - b.y ||
    Number(!!a.extra) - Number(!!b.extra) || (a.cardId ?? 0) - (b.cardId ?? 0) ||
    (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0));
}

export function orderActors(all) {
  for (let i = 1; i < all.length; i++) if (all[i - 1].id > all[i].id) {
    all.sort((a, b) => a.id - b.id);
    break;
  }
}
