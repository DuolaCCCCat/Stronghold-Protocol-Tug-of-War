import { N_ } from '../../shared/i18n.js';

const failures = new Set([N_('未找到同盟，请确认密钥'), N_('房间已开战或满员，请更换房间号'),
  N_('房间号为 4–12 位数字或字母')]);

export function beginRoom(store, room, source, variant) {
  store.removeItem('rbJoinError');
  store.rbIntent = JSON.stringify({ room, source, variant,
    attempt: crypto.getRandomValues(new Uint32Array(1))[0], at: Date.now() });
}

function fresh(record) {
  const age = Date.now() - record?.at;
  return age >= 0 && age < 60000 && Number.isInteger(record.attempt);
}

// Bind a navigation to one room. A resume token always takes priority.
export function takeRoom(store, room) {
  const raw = store.rbIntent;
  if (!raw) return;
  store.removeItem('rbIntent');
  try {
    const record = JSON.parse(raw);
    if (fresh(record) && record.room === room && !store['rb' + room]) return record;
  } catch { /* legacy unscoped intent */ }
}

export function failRoom(store, record, msgid) {
  if (record?.source !== 'manual' || !fresh(record) || !failures.has(msgid) || store['rb' + record.room]) return false;
  store.rbJoinRestore = JSON.stringify({ ...record, msgid });
  return true;
}

export function takeFailure(store) {
  const raw = store.rbJoinRestore;
  store.removeItem('rbJoinRestore');
  store.removeItem('rbIntent');
  if (!raw) return;
  try {
    const record = JSON.parse(raw);
    if (fresh(record) && record.source === 'manual' && failures.has(record.msgid)) return record;
  } catch { /* missing or expired */ }
}
