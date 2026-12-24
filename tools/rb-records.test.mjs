import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { commander, exportBackup, importBackup, records, settle, summarize, rank, ranks,
  extractRoomKey, filterUnits } from '../public/rb/records.js';
import { saveProfile, hasCustomArt, needsProfile, vacantSlots } from '../public/rb/profile.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { botProfile } from '../server/match_rb/botProfile.js';
import { seatFace, seatName } from '../shared/rb_profile.js';
import { addMessages, setLang, t } from '../shared/i18n.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const data = (id) => JSON.parse(readFileSync(new URL('../data/' + id + '.json', import.meta.url)));
const units = data('rb_units_all');
function storage() {
  const db = new Map();
  return {
    get length() { return db.size; },
    key: (i) => [...db.keys()][i],
    getItem: (k) => db.get(k) ?? null,
    setItem: (k, v) => db.set(k, String(v)),
  };
}
function record(i) {
  return { matchId: 'game-' + i, side: 'BLUE', winner: i % 2 ? 'RED' : 'BLUE', tick: 200, at: 100 + i,
    finalHand: true, high: { 5: ['v', 'v', 'other-' + i], 6: [i ? 'vi' : 'other'] } };
}

test('首次编辑档案不默认选立绘，切回几何图样保留皮肤和备份偏好', () => {
  const db = storage();
  assert.equal(needsProfile(db), true);
  saveProfile(db, { ...commander(db), name: 'Tester' });
  assert.equal(needsProfile(db), false);
  assert.equal(hasCustomArt(db), false);
  saveProfile(db, { ...commander(db), customArt: true, illustration: 'char_010_chen_2' });
  assert.equal(hasCustomArt(db), true);
  const restored = storage();
  importBackup(restored, exportBackup(db));
  assert.equal(hasCustomArt(restored), true);
  saveProfile(restored, { ...commander(restored), customArt: false });
  assert.equal(hasCustomArt(restored), false);
  assert.equal(commander(restored).illustration, 'char_010_chen_2');
  const old = JSON.parse(exportBackup(restored));
  old.profile.customArt = 'no';
  assert.throws(() => importBackup(restored, JSON.stringify(old)), /profile/);
  delete old.profile.customArt;
  importBackup(restored, JSON.stringify(old));
  assert.equal(hasCustomArt(restored), true);
});

test('补齐 AI 只选择当前人数上限内的空位', () => {
  const seats = [{}, null, null, null, { isBot: true }, null];
  assert.deepEqual(vacantSlots(seats, 1), [3]);
  assert.deepEqual(vacantSlots(seats, 2), [1, 3]);
  assert.deepEqual(vacantSlots(seats, 3), [1, 2, 3, 5]);
  assert.deepEqual(vacantSlots(Array(6).fill({}), 3), []);
});

test('胜场跨过六阶边界，最高阶封顶', () => {
  for (const [i, min] of [0, 3, 8, 15, 25, 40].entries()) {
    assert.equal(rank(min), i);
    if (i) assert.equal(rank(min - 1), i - 1);
  }
  assert.deepEqual(ranks.map(([, label]) => label), ['I', 'II', 'III', 'IV', 'V', 'VI']);
  assert.equal(rank(100), 5);
});

test('五语言默认文案与 AI 本体名，换装不使用皮肤名', () => {
  const bots = ['char_010_chen_1', 'char_010_chen_nian_2', 'char_010_chen', 'char_010_chen_uninstalled']
    .map((id) => ({ isBot: true, ...botProfile(id) }));
  for (const bot of bots) assert.equal(bot.operatorName, '陈');
  assert.equal(bots.at(-1).illustration, 'char_010_chen_1');
  assert.equal(botProfile('char_010_chen_../x'), null);
  try {
    for (const [lang, label, name] of [
      ['zh', '默认', '陈（AI）'], ['en', 'Default', "Ch'en (AI)"], ['ja', 'デフォルト', 'チェン（AI）'],
      ['ko', '기본', '첸 (AI)'], ['zh-TW', '預設', '陳（AI）'],
    ]) {
      if (lang !== 'zh') addMessages(lang, JSON.parse(readFileSync(new URL('../public/i18n/' + lang + '.json', import.meta.url))));
      setLang(lang);
      assert.equal(t('默认'), label);
      for (const bot of bots) {
        assert.equal(seatName(bot), name);
        assert.equal(seatFace(bot), '/assets/char/avatar/char_010_chen.png');
      }
    }
  } finally {
    setLang('zh');
  }
});

test('AI 身份从等待房延续到双方名单、重连与战绩备份', () => {
  const host = new WaveSyncHost(data('rb_config'), units, 42);
  const packets = [];
  host.seats[0] = { ws: { readyState: 1, send: (raw) => packets.push(JSON.parse(raw)) } };
  for (let slot = 1; slot <= 5; slot++) host.setBot(slot, true);
  const identity = (p) => [p.slot, seatName(p), seatFace(p), p.illustration];
  const bots = (roster) => roster.players.filter((p) => p.isBot).map(identity);
  const initial = bots(host.roster());
  assert.equal(new Set(initial.map(([, name]) => name)).size, 5);
  for (const [, name, face] of initial) {
    assert.match(name, /（AI）$/);
    assert.ok(readFileSync(new URL('../public' + face, import.meta.url)).length);
  }
  host.start(0);
  for (const side of ['BLUE', 'RED']) assert.deepEqual(bots(host.roster(side)), initial);
  host.sync(0);
  assert.deepEqual(bots(packets.at(-1)), initial);
  host.finish('BLUE', 1234);
  const db = storage(), restored = storage();
  settle(db, host.settlement(0));
  importBackup(restored, exportBackup(db));
  assert.deepEqual(records(restored)[0].bots.map(identity), initial);
});

test('本机档案按局去重，0 胜起步，最常用 VI/V 按局数统计', () => {
  const db = storage();
  assert.equal(commander(db).cups, 0);
  assert.equal(summarize(records(db)).rate, 0);
  for (let i = 0; i < 16; i++) {
    assert.equal(settle(db, record(i)), true);
    assert.equal(settle(db, record(i)), false);
    assert.equal(commander(db).cups, Math.floor(i / 2) + 1);
  }
  db.setItem('sp.tug.match.broken', '{');
  const summary = summarize(records(db));
  assert.equal(summary.matches, 16);
  assert.equal(summary.rate, 0.5);
  assert.equal(rank(summary.cups), 2);
  assert.equal(summary.handMatches, 16);
  assert.deepEqual(summary.favorites(6), [['vi', 15], ['other', 1]]);
  assert.deepEqual(summary.favorites(5), [['v', 16], ['other-15', 1], ['other-14', 1]]);
  assert.equal(summary.recent.length, 12);
  assert.equal(summary.recent[0].matchId, 'game-15');
});

test('两阶分别取终局留存前三，旧局只计胜负，备份往返不改变排名', () => {
  const db = storage(), legacy = record(8);
  delete legacy.finalHand;
  settle(db, legacy);
  assert.deepEqual(summarize(records(db)).favorites(6), []);
  for (let i = 0; i < 4; i++) {
    const row = record(i);
    row.high = { 5: ['a', 'b', 'c', 'd'].slice(i), 6: ['x', 'y', 'z', 'w'].slice(0, i + 1) };
    settle(db, row);
  }
  const restored = storage();
  importBackup(restored, exportBackup(db));
  for (const store of [db, restored]) {
    const stats = summarize(records(store));
    assert.deepEqual([stats.matches, stats.wins, stats.handMatches], [5, 3, 4]);
    assert.deepEqual(stats.favorites(5), [['d', 4], ['c', 3], ['b', 2]]);
    assert.deepEqual(stats.favorites(6), [['x', 4], ['y', 3], ['z', 2]]);
  }
});

test('sp.tug.v1 导入保留旧局，按记录重算奖杯，整批校验后再写入', () => {
  const src = storage(), dst = storage();
  saveProfile(src, { name: 'Tester', avatarId: 'char_010_chen', live: false, illustration: 'char_010_chen_2' });
  settle(src, record(2));
  settle(dst, record(1));
  const copy = JSON.parse(exportBackup(src));
  assert.equal(copy.format, 'sp.tug.v1');
  copy.profile.cups = 500;
  const text = JSON.stringify(copy);
  for (let i = 0; i < 2; i++) assert.deepEqual(importBackup(dst, text), commander(src));
  assert.equal(records(dst).length, 2);
  const before = exportBackup(dst);
  copy.matches.push(record(3), { ...record(4), matchId: 'invalid/id' });
  assert.throws(() => importBackup(dst, JSON.stringify(copy)));
  copy.matches.pop();
  copy.profile.illustration = 'https://invalid.example';
  assert.throws(() => importBackup(dst, JSON.stringify(copy)));
  assert.equal(exportBackup(dst), before);
});

test('服务端只计本人终局持牌和观战席，排除已售出、合成消耗的牌，重连与重复结算不重复发杯', () => {
  const host = new WaveSyncHost(data('rb_config'), units, 42);
  const packets = [];
  host.seats[0] = { cups: 2, ws: { readyState: 1, send: (raw) => packets.push(JSON.parse(raw)) } };
  host.setBot(3, true);
  host.start(0);
  const p = host.players[0];
  const id = (tier) => Object.values(host.defs).find((u) => u.tier === tier).id;
  const removed = (tier) => Object.values(host.defs).find((u) => u.tier === tier && u.id !== id(tier)).id;
  p.registered = [id(1), removed(5), removed(6)];
  p.plotUnits.push({ unitId: id(6), col: -1 }, { unitId: id(5), col: 0 },
    { unitId: id(5), col: 1 }, { unitId: id(1), col: 2 });
  host.finish('BLUE', 1234);
  host.finish('BLUE', 1234);
  host.sync(0);
  const row = packets.find((m) => m.type === M.S2C_MATCH_END).settlement;
  assert.equal(host.seats[0].cups, 3);
  assert.equal(row.finalHand, true);
  assert.deepEqual(row.high, { 5: [id(5)], 6: [id(6)] });
  assert.deepEqual(packets.at(-1).settlement, row);
  const db = storage();
  assert.ok(settle(db, row));
  assert.equal(settle(db, packets.at(-1).settlement), false);
});

test('图鉴取完整库，六阶和五职业交叉过滤且关键字忽略大小写', () => {
  const roles = ['坦克', '突击', '输出', '辅助', '治疗'];
  assert.equal(filterUnits(units, 0, '', '').length, units.length);
  let count = 0;
  for (let i = 1; i <= 6; i++) {
    assert.ok(filterUnits(units, i, '', '').length);
    for (const role of roles) {
      const rows = filterUnits(units, i, role, '');
      count += rows.length;
      assert.ok(rows.every((u) => u.role === role && u.tier === i));
      if (rows.length) assert.ok(filterUnits(units, i, role, ' ' + rows[0].id.toUpperCase()).includes(rows[0]));
    }
  }
  assert.equal(count, units.length);
});

test('同盟密钥识别完整链接、参数与纯文本，拒绝非法密钥', () => {
  for (const input of ['  abC012  ', 'http://localhost:3225/rb/#abc012', 'https://host/?room=abc012&x=1'])
    assert.equal(extractRoomKey(input), 'ABC012');
  for (const input of ['a', 'ab!cd', '1234567890123', 'https://host/rb/']) assert.equal(extractRoomKey(input), '');
});
