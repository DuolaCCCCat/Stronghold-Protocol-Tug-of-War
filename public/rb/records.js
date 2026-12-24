import { recruitName } from '../../shared/rb_recruits.js';
import { avatarId, seatProfile } from '../../shared/rb_profile.js';
import { readProfile, saveProfile, hasCustomArt } from './profile.js';

const prefix = 'sp.tug.match.';
const format = 'sp.tug.v1';
export const ranks = [
  [0, 'I'], [3, 'II'], [8, 'III'], [15, 'IV'], [25, 'V'], [40, 'VI'],
];
export const rank = (wins) => ranks.findLastIndex(([min]) => wins >= min);

function cleanRecord(r) {
  const side = (s) => s === 'BLUE' || s === 'RED';
  if (typeof r?.matchId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(r.matchId) ||
      (!side(r.winner) && r.winner !== 'DRAW') || !side(r.side) || !Number.isSafeInteger(r.at) || r.at <= 0 || r.at > 8.64e15 ||
      !Number.isSafeInteger(r.tick) || r.tick < 0) throw Error('record');
  const high = {};
  for (const tier of [5, 6]) {
    const ids = r.high?.[tier];
    if (!Array.isArray(ids) || ids.length > 128 ||
        ids.some((id) => typeof id !== 'string' || !/^[\w.-]{1,128}$/.test(id))) throw Error('units');
    high[tier] = [...new Set(ids)];
  }
  const bots = r.bots ?? [];
  if (!Array.isArray(bots) || bots.length > 6) throw Error('bots');
  const lineup = bots.map((b) => {
    if (!Number.isInteger(b?.slot) || b.slot < 0 || b.slot > 5 ||
        typeof b.operatorName !== 'string' || !b.operatorName || b.operatorName.length > 64 ||
        avatarId(b.avatarId) !== b.avatarId || seatProfile(b).illustration !== b.illustration) throw Error('bot');
    return { slot: b.slot, isBot: true, operatorName: b.operatorName, avatarId: b.avatarId,
      portrait: !!b.portrait, illustration: b.illustration };
  });
  return { ...(r.finalHand === true && { finalHand: true }), ...(lineup.length ? { bots: lineup } : {}), matchId: r.matchId, side: r.side, winner: r.winner, at: r.at, tick: r.tick, high };
}

// One key per match prevents stale writes between tabs and repeat rewards after replay.
export function settle(storage, result) {
  const record = cleanRecord(result);
  const key = prefix + record.matchId;
  if (storage.getItem(key) != null) return false;
  storage.setItem(key, JSON.stringify(record));
  return true;
}
export function records(storage) {
  const rows = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const row = cleanRecord(JSON.parse(storage.getItem(key)));
      if (key === prefix + row.matchId) rows.push(row);
    } catch { /* An unreadable entry must not hide other local results. */ }
  }
  return rows.sort((a, b) => b.at - a.at);
}
export function summarize(rows) {
  const usage = { 5: new Map(), 6: new Map() };
  let wins = 0, handMatches = 0;
  for (const row of rows) {
    if (row.side === row.winner) wins++;
    // Older high lists also contain sold and consumed units. Keep their match results only.
    if (!row.finalHand) continue;
    handMatches++;
    for (const tier of [5, 6]) for (const id of row.high[tier]) {
      const counts = usage[tier];
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  // records() is newest first. Stable ordering breaks ties by latest retained appearance.
  const favorites = (tier) => [...usage[tier]].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return { wins, cups: wins, matches: rows.length, rate: rows.length ? wins / rows.length : 0,
    handMatches, favorites, recent: rows.slice(0, 12) };
}
export function commander(storage) {
  return seatProfile({ ...readProfile(storage), name: storage.getItem('rbName'), cups: summarize(records(storage)).cups });
}
export function exportBackup(storage) {
  return JSON.stringify({ format, profile: { ...commander(storage), customArt: hasCustomArt(storage) }, matches: records(storage) }, null, 2);
}
export function importBackup(storage, text) {
  const data = JSON.parse(text);
  if (data?.format !== format || !Array.isArray(data.matches) || typeof data.profile?.name !== 'string')
    throw Error('backup');
  if ('customArt' in data.profile && typeof data.profile.customArt !== 'boolean') throw Error('profile');
  const profile = seatProfile(data.profile);
  for (const k of ['avatarId', 'name', 'illustration', 'live'])
    if (profile[k] !== data.profile[k]) throw Error('profile');
  const rows = data.matches.map(cleanRecord);
  for (const row of rows) settle(storage, row);
  saveProfile(storage, { ...profile, customArt: data.profile.customArt !== false });
  return commander(storage);
}
export function extractRoomKey(input) {
  const raw = input.trim();
  const key = raw.match(/(?:[?&](?:room|code|key)=|#)([a-z0-9]+)(?=[&#\s]|$)/i)?.[1] || raw;
  return /^[a-z0-9]{4,12}$/i.test(key) ? key.toUpperCase() : '';
}
export function filterUnits(units, tier, role, query) {
  const q = query.trim().toLowerCase();
  const names = q.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
  return units.filter((u) => {
    if ((tier && tier !== u.tier) || (role && role !== u.role)) return false;
    if (!q) return true;
    const keys = [u.name, u.id, recruitName(u)].filter(Boolean).map((s) => s.toLowerCase());
    if (names.length > 1) return names.some((name) => keys.includes(name));
    return [...keys, u.abilityText, u.role].join(' ').toLowerCase().includes(q);
  });
}
