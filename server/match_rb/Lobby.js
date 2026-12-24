import { randomUUID } from 'node:crypto';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { seatProfile } from '../../shared/rb_profile.js';
import { N_ } from '../../shared/i18n.js';

// [ASSUMED] One presence per lobby socket. Keep the seat for the transition
// to /rb/ with the same private token as a reconnect.
export function createLobby(rooms, create, send) {
  const players = new Map(), queue = new Set();
  const vacant = (r, i) => r.allowed(i) && !r.seats[i] && !r.bots.has(i);
  const waiting = (r) => !r.running && !r.winner && r.owner?.ws?.readyState === 1 && r.deadline > Date.now();
  const valid = (inv) => inv && inv.until > Date.now() && waiting(inv.r) &&
    inv.r.seats.includes(inv.from) && inv.from.ws?.readyState === 1 && vacant(inv.r, inv.slot);
  const idle = (p) => p.ws.readyState === 1 && !queue.has(p);
  function remove(ws) {
    queue.delete(players.get(ws));
    players.delete(ws);
  }
  function reserve(p, r, room, slot) {
    remove(p.ws);
    const token = randomUUID();
    const seat = r.seats[slot] = { ...p.profile, token, pendingUntil: Date.now() + 20000 };
    r.owner ??= seat;
    send(p.ws, { type: M.S2C_ENTER_ROOM, room, token });
    r.lobby();
  }
  function match() {
    for (const p of queue) if (p.ws.readyState !== 1) remove(p.ws);
    for (const [room, r] of rooms) {
      if (!queue.size) return;
      if (!r.isPublic || !waiting(r)) continue;
      const free = (base) => [0, 1, 2].filter((i) => vacant(r, base + i)).length;
      const order = free(0) > free(3) ? [0, 1, 2, 3, 4, 5] : [3, 4, 5, 0, 1, 2];
      const slot = order.find((i) => vacant(r, i));
      if (slot != null) reserve(queue.values().next().value, r, room, slot);
    }
    while (queue.size >= 2) {
      const [a, b] = queue;
      let room;
      do { room = randomUUID().slice(0, 6).toUpperCase(); } while (rooms.has(room));
      const r = create(room, 1);
      reserve(a, r, room, 0);
      reserve(b, r, room, 3);
    }
  }
  function home(ws, m) {
    let p = players.get(ws);
    if (m.type === M.C2S_PRESENCE) {
      if (!p) players.set(ws, p = { id: randomUUID(), ws });
      p.profile = seatProfile(m);
      return;
    }
    if (!p) throw Error(N_('连接中断，正在恢复…'));
    if (m.type === M.C2S_QUICK_MATCH) {
      p.invite = null;
      if (m.enabled === true) queue.add(p);
      else queue.delete(p);
      send(ws, { type: M.S2C_QUEUE, searching: queue.has(p) });
      return;
    }
    if (m.type !== M.C2S_RESPOND) return;
    const inv = p.invite;
    if (!valid(inv) || m.id !== inv.id || !idle(p)) throw Error(N_('邀请已失效'));
    p.invite = null;
    if (m.accept === true) reserve(p, inv.r, inv.room, inv.slot);
    else send(inv.from.ws, { type: M.S2C_INVITE_RESULT, message: N_('对方已拒绝邀请') });
  }
  function list(ws) {
    send(ws, { type: M.S2C_PLAYERS, players: [...players.values()].filter((p) => idle(p) && !valid(p.invite))
      .map(({ id, profile: { name, avatarId, cups } }) => ({ id, name, avatarId, cups })) });
  }
  function invite(r, from, m) {
    const p = [...players.values()].find((player) => player.id === m.playerId);
    if (!p || !idle(p) || valid(p.invite) || !waiting(r) || !vacant(r, m.slot) || Date.now() < from.nextInvite)
      throw Error(N_('暂时无法邀请，请稍后重试'));
    const room = [...rooms].find(([, host]) => host === r)[0];
    from.nextInvite = Date.now() + 1000;
    const id = randomUUID();
    p.invite = { id, room, r, from, slot: m.slot, until: Date.now() + 30000 };
    send(p.ws, { type: M.S2C_INVITE, id, room, name: from.name, size: r.teamLimit, slot: m.slot });
    send(from.ws, { type: M.S2C_INVITE_RESULT, message: N_('已发送邀请') });
  }
  function poll() {
    for (const p of players.values()) {
      if (p.invite && !valid(p.invite)) {
        p.invite = null;
        send(p.ws, { type: M.S2C_INVITE });
      }
    }
    for (const [room, r] of rooms) {
      if (r.running || !r.seats.some((s) => s?.pendingUntil <= Date.now())) continue;
      r.seats = r.seats.map((s) => s?.pendingUntil <= Date.now() ? null : s);
      if (!r.seats.includes(r.owner)) r.owner = r.seats.find(Boolean);
      if (!r.owner) rooms.delete(room);
      else r.lobby();
    }
    try { match(); } catch (err) {
      for (const p of queue) send(p.ws, { type: M.S2C_ERROR, message: err.message });
      queue.clear();
    }
  }
  return { home, list, invite, poll, remove };
}
