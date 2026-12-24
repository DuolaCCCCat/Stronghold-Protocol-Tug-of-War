import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { startServer } from '../server/index.js';
import { STANDARD, THREE_LANE, FRONTLINE } from '../shared/rb_threeLane.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { roomMode } from '../public/rb/roomMode.js';
import { battleReport } from '../public/rb/settlementData.js';
import { extractRoomKey } from '../public/rb/records.js';
import { beginRoom, takeRoom, failRoom, takeFailure } from '../public/rb/roomIntent.js';

const modes = [
  [STANDARD, 2, '标准 2V2'], [null, 1, '休闲 1V1'], [null, 2, '休闲 2V2'],
  [null, 3, '休闲 3V3'], [THREE_LANE, 1, '三路实验 1V1'], [THREE_LANE, 2, '三路实验 2V2'],
];

test('six room capacities, legacy rules and report first lines use explicit variants', () => {
  for (const [variant, teamSize, label] of modes) {
    const mode = roomMode({ variant, teamSize, lanes: {} });
    assert.equal(mode, label);
    assert.equal(roomMode({ variant, teamLimit: teamSize }), mode);
    const copy = battleReport({ mode, teams: [], me: {} });
    assert.ok(copy.split('\n')[0].includes(label));
  }
  assert.equal(roomMode({ mode: '3v3' }), '休闲 3V3');
  assert.equal(roomMode({ variant: FRONTLINE, mode: '2v2' }), '前线 2V2');
  assert.equal(roomMode({ variant: 'future', teamLimit: 2 }), '游戏模式 2V2');
});

test('only a matching manual attempt without a token can restore the field once', () => {
  const store = { removeItem(k) { delete this[k]; } };
  const code = extractRoomKey('https://example.org/rb/#aa1234');
  const error = '未找到同盟，请确认密钥';
  beginRoom(store, code, 'manual');
  assert.doesNotMatch(store.rbIntent, /https|example/);
  const record = takeRoom(store, code);
  assert.equal(takeRoom(store, code), undefined);
  assert.equal(failRoom(store, record, '服务版本不匹配'), false);
  assert.equal(failRoom(store, record, error), true);
  assert.equal(takeFailure(store).room, 'AA1234');
  assert.equal(takeFailure(store), undefined);
  assert.equal(failRoom(store, { ...record, at: 0 }, error), false);
  beginRoom(store, code, 'create', STANDARD);
  assert.equal(takeRoom(store, 'BB2345'), undefined);
  beginRoom(store, code, 'create', STANDARD);
  assert.equal(failRoom(store, takeRoom(store, code), error), false);
  beginRoom(store, code, 'manual');
  store.rbAA1234 = 'valid';
  assert.equal(takeRoom(store, code), undefined);
  assert.equal(failRoom(store, record, error), false);
  assert.equal(store.rbAA1234, 'valid');
});

test('protocol 37 accepts explicit create, rejects invalid modes and preserves SET_ROOM_MODE', async () => {
  const app = await startServer({ port: 0 });
  const ws = new WebSocket('ws://127.0.0.1:' + app.port + '/ws?mode=rb');
  try {
    await once(ws, 'open');
    async function request(data) {
      const message = once(ws, 'message');
      ws.send(JSON.stringify(data));
      return JSON.parse((await message)[0]);
    }
    const create = { type: M.C2S_JOIN_ROOM, intent: 'create', variant: STANDARD, room: 'TESTU2' };
    assert.equal((await request({ ...create, teamLimit: 3 })).type, M.S2C_ERROR);
    assert.equal((await request({ ...create, teamLimit: 2, variant: 'unknown' })).type, M.S2C_ERROR);
    assert.equal((await request({ ...create, teamLimit: 2, variant: THREE_LANE })).type, M.S2C_ERROR);
    const state = await request({ ...create, teamLimit: 2 });
    assert.equal(state.rbProtocol, 37);
    assert.equal(state.variant, STANDARD);
    for (const [variant, teamLimit, label] of modes) {
      const update = await request({ type: M.C2S_SET_ROOM_MODE, variant, teamLimit });
      if (variant === THREE_LANE) assert.equal(update.type, M.S2C_ERROR);
      else assert.equal(roomMode(update), label);
    }
  } finally {
    ws.close();
    await app.close();
  }
});
