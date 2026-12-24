// Optional live transport smoke test. Only uses a private ephemeral loopback server.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { startServer } from '../server/index.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { THREE_LANE } from '../shared/rb_threeLane.js';

process.env.RB_BALANCE = '0';
// --extended additionally covers simultaneous scans, route lock and two rich mine boundaries.
const extended = process.argv.includes('--extended');
const dispute = process.argv.includes('--dispute');
const server = await startServer({ port: 0 });
const clients = [];
async function until(check, description) {
  for (let i = 0; i < (extended ? 3600 : 900); i++) {
    const error = clients.find((c) => c.error)?.error;
    if (error) throw Error(error);
    if (check()) return;
    await wait(40);
  }
  throw Error('Timeout ' + description);
}
async function connect(room, id, token) {
  const ws = new WebSocket('ws://127.0.0.1:' + server.port + '/ws?mode=rb');
  const p = { ws, token, send: (type, data) => ws.send(JSON.stringify({ type, ...data })) };
  clients.push(p);
  ws.on('message', (data) => {
    const m = JSON.parse(data);
    if (m.type === M.S2C_ERROR || m.type === M.S2C_HASH_MISMATCH_WARN) p.error = m.message || m.type;
    if (m.type === M.S2C_LANE_CHECK && m.checking === 331) p.sawCheck = true;
    if (m.type === M.S2C_ROOM_STATE) Object.assign(p, { lobby: m, token: m.token });
    if (m.type === M.S2C_LANE_DRAFT) {
      if (id % 2) m.picks[4][2] = 3;
      p.send(M.C2S_LANE_DRAFT, { draftId: m.draftId, picks: m.picks, lock: true });
    }
    if (m.type === M.S2C_RECONNECT_REPLAY_LOG) {
      p.state = m;
      p.world = new RbWorld(m.c, m.pool, m.self.id);
      for (const packet of m.history) p.world.enqueue(packet);
      p.sent = 0;
    }
    if (m.type === M.S2C_WAVE_SPAWN_PACKET) {
      if (m.seats.length !== p.state.teamSize * 2) p.error = 'Incomplete wave';
      p.world.enqueue(m);
    }
    if (m.type === M.S2C_LANE_ORDER) p.world.enqueue(m);
    if (m.type !== M.S2C_TICK_HEARTBEAT) return;
    const w = p.world;
    while (w.tick < m.tick && !w.lanes.winner) {
      w.stepTick();
      if (w.wave) {
        p.hash = w.computeHash();
        p.send(M.C2S_STATE_HASH, { tick: w.tick, hash: p.hash });
      }
    }
    while (p.sent < w.events.length) {
      const e = w.events[p.sent++];
      if (e.event === 'LANE_INTERVAL' && e.tick > p.state.confirmed) {
        // Local synthetic split. Neither camp's proposed mine owner is correct.
        const frames = dispute && e.tick === 340 ? (p.state.self.side === 'BLUE' ? '100' : '200').repeat(10) : e.frames;
        p.send(M.C2S_BATTLE_MILESTONE, { ...e, frames, matchId: p.state.matchId });
      }
    }
  });
  await once(ws, 'open');
  p.send(M.C2S_JOIN_ROOM, { room, name: 'Test' + id, intent: !token && !id ? 'create' : 'join', token });
  await until(() => token ? p.state : p.lobby, 'join');
  return p;
}

async function run(size) {
  const room = 'LANES' + size;
  const owner = await connect(room, 0);
  const seats = [owner];
  owner.send(M.C2S_SET_ROOM_MODE, { teamLimit: size, variant: THREE_LANE });
  await until(() => owner.lobby.variant === THREE_LANE, 'variant');
  for (let i = 1; i < size * 2; i++) {
    const guest = await connect(room, i);
    seats.push(guest);
    guest.send(M.C2S_TOGGLE_READY);
  }
  await until(() => owner.lobby.players.filter((p) => p?.ready).length >= seats.length - 1, 'ready');
  owner.send(M.C2S_START_MATCH);
  await until(() => seats.every((p) => p.world), 'start');
  assert.notDeepEqual(seats[0].state.deck, seats[1].state.deck);
  assert.deepEqual(seats[0].state.pool, seats[1].state.pool);
  for (const [i, p] of seats.entries()) {
    p.send(M.C2S_DRAW_UNIT, { col: 2, row: 0 });
    if (extended) p.send(M.C2S_BUILD_TECH, { key: 'scanner', col: -2, row: 0 });
    p.send(M.C2S_LANE_ORDER, { lane: i % 2 ? 'north' : 'mid', action: 'select' });
    p.send(M.C2S_SPEED_VOTE, { agree: true });
  }
  if (extended) {
    await until(() => owner.world.tick >= 260, 'scanners');
    for (const p of seats.slice(0, 2)) p.send(M.C2S_SCAN, { x: 0, y: -15 });
    await until(() => owner.world.tick >= 278, 'before lock');
    owner.send(M.C2S_LANE_ORDER, { lane: 'south', action: 'select' });
  }
  await until(() => owner.world.tick >= 290, 'lock');
  if (extended) owner.send(M.C2S_LANE_ORDER, { lane: 'north', action: 'select' });
  const last = seats.pop();
  last.ws.close();
  await once(last.ws, 'close');
  const returning = await connect(room, seats.length, last.token);
  assert.deepEqual(returning.state.deck, last.state.deck);
  seats.push(returning);
  assert.equal(returning.state.lockTick, 285);
  assert.equal(returning.state.self.lockedLane, 'north');
  assert.equal(returning.state.history.length, extended ? 2 : 0);
  assert.ok(returning.state.confirmed >= 270);
  assert.deepEqual(returning.state.confirmedMines, [0, 0]);
  assert.equal(returning.state.self.funds, 200 - (extended ? 150 : 0) + Math.floor(returning.state.tick * 9 / 20));
  assert.equal(returning.state.self.remainder, returning.state.tick * 9 % 20);
  await until(() => seats.every((p) => p.hash && p.world.tick >= 320), 'wave');
  assert.equal(new Set(seats.map((p) => p.hash)).size, 1);
  console.log(room, 'seats', seats.length, 'resumed', returning.state.tick, 'confirmed', returning.state.confirmed,
    'wave hash', owner.hash);
  if (dispute) {
    await until(() => seats.every((p) => p.sawCheck && p.state.confirmed >= 340 && p.state.checking == null), 'adjudication');
    for (const p of seats) {
      const { tick, self } = p.state;
      const expected = 400 - 200 - (extended ? 150 : 0) + Math.floor(tick * 9 / 20);
      assert.equal(self.funds, expected, 'disputed mine must not pay either side');
      assert.equal(self.remainder, tick * 9 % 20);
      assert.deepEqual(p.state.confirmedMines, [0, 0]);
    }
    console.log(room, 'split resolved, no disputed income', owner.state.confirmed);
  }
  if (!extended) return;
  assert.equal(returning.world.lanes.scans.length, 2);
  const rejoinAcross = async (before, after) => {
    await until(() => seats.every((p) => p.world.tick >= before), 'before rich change');
    const peer = seats.pop();
    peer.ws.close();
    await once(peer.ws, 'close');
    await until(() => owner.world.tick >= after, 'after rich change');
    const next = await connect(room, seats.length, peer.token);
    seats.push(next);
    next.send(M.C2S_SPEED_VOTE, { agree: true });
    return next;
  };
  const next = await rejoinAcross(882, 930);
  const routes = next.state.history.filter((x) => x.seats).map((x) => x.seats[0].lane);
  assert.deepEqual(routes.slice(0, 2), ['south', 'north']);
  const end = await rejoinAcross(2080, 2130);
  await until(() => seats.every((p) => p.world.tick >= 2320), 'wave at 230s');
  assert.equal(new Set(seats.map((p) => p.hash)).size, 1);
  assert.equal(new Set(seats.map((p) => p.world.lanes.rich)).size, 1);
  assert.ok(end.state.confirmed >= 2100);
  console.log(room, 'rejoined', end.state.tick, 'confirmed', end.state.confirmed,
    'wave at t2300', seats.map((p) => p.hash), 'rich', end.world.lanes.rich);
}
try {
  await Promise.all([run(1), run(2)]);
} finally {
  for (const c of clients) c.ws.terminate();
  await server.close();
}
