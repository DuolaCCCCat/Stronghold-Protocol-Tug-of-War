import test from 'node:test';
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { pickCommander } from '../server/match_rb/commanders.js';
import { safePair } from '../server/match_rb/standardBoard.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { STANDARD } from '../shared/rb_threeLane.js';
import { canMerge, pair } from '../shared/rb_rules.js';
import { inspectPlot, layoutPlots, plotX } from '../public/rb/plotLayout.js';

const { c, units } = library.get();
function match(t) {
  const r = new WaveSyncHost(c, units, 77);
  r.variant = STANDARD;
  r.teamLimit = 2;
  const last = [];
  const picks = [[0, 'closure'], [1, 'faust'], [3, 'closure'], [4, 'frost']];
  for (const [slot] of picks)
    r.seats[slot] = { ws: { readyState: 1, send(s) { last[slot] = s; } } };
  r.start(0, true);
  t.after(() => r.ledger.close());
  r.advanceClock(8000);
  for (const [slot, id] of picks) pickCommander(r, slot, { matchId: r.matchId, id }, 8100);
  assert.equal(r.briefing.stage, 'load');
  r.advanceClock(10600);
  return { r, p: r.players[0], message: slot => JSON.parse(last[slot]) };
}

test('可露希尔开局独立战术点仅本方可见，不占出战或候补名额', t => {
  const { r, p, message } = match(t);
  assert.deepEqual(r.players.filter(v => v?.wildcard).map(v => v.slot), [0, 3]);
  assert.notEqual(p.wildcard.id, r.players[3].wildcard.id);
  assert.equal(p.plotUnits.length, 2);
  assert.equal(p.benches.length, 6);
  assert.equal(p.draws, 2);
  assert.equal(p.funds, 200);
  assert.ok(!p.plotUnits.some(u => u.id === p.wildcard.id));
  const plots = layoutPlots(r.c.map.plot);
  for (const slot of [0, 3]) {
    const point = r.players[slot].wildcard, plot = plots[slot];
    const pos = { x: plotX(plot, point.col), y: plot.originY + point.row + .5 };
    for (const viewer of [slot, slot + 1]) {
      const g = message(viewer);
      assert.deepEqual(g.players[slot].wildcard, point);
      assert.equal(g.players[3 - slot].wildcard, undefined);
      assert.deepEqual(inspectPlot({ ...g, world: {} }, plots, pos), { slot, key: 'wildcard', id: point.id });
    }
  }
  for (const type of [M.C2S_ASSIGN_RANDOM_SPAWN, M.C2S_MOVE_PLOT_UNIT, M.C2S_SELL_PLOT_UNIT, M.C2S_TOGGLE_LOCK_PLOT_UNIT])
    assert.throws(() => r.act(p, { type, plotUnitId: p.wildcard.id, col: 0, row: 0 }));
  assert.throws(() => r.act(p, { type: M.C2S_DRAW_UNIT, col: -1, row: 0 }));
  r.act(p, { type: M.C2S_QUICK_SORT });
  assert.deepEqual(p.wildcard, message(0).self.wildcard);
});

test('战术点仅可配本人的任意未锁定 I 阶，双向拖拽、重连与取消保留候选，确认消耗一次', t => {
  const { r, p, message } = match(t);
  const [a, b] = p.plotUnits;
  const id = p.wildcard.id;
  const request = (a, b) => r.act(p, { type: M.C2S_REQUEST_MERGE, a, b });
  for (const card of r.pool[1]) {
    b.unitId = card.id;
    assert.ok(canMerge(p, r.defs, id, b.id));
    assert.ok(canMerge(p, r.defs, b.id, id));
  }
  for (let tier = 2; tier <= 6; tier++) {
    b.unitId = r.pool[tier][0].id;
    assert.throws(() => request(id, b.id));
  }
  b.unitId = r.pool[1].find(d => d.id !== a.unitId).id;
  assert.throws(() => request(a.id, b.id));
  assert.throws(() => request(id, id));
  assert.throws(() => request(r.players[3].wildcard.id, b.id));
  assert.throws(() => request(id, r.players[1].plotUnits[0].id));
  r.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: b.id, col: -1, row: 6 });
  request(id, b.id);
  const original = structuredClone(p.offer);
  assert.deepEqual(original.materialIds, [b.id, id]);
  assert.equal(original.options.length, 3);
  const index = original.options.findIndex(o => o.tier === 2);
  assert.ok(index >= 0);
  const confirm = () => r.act(p, { type: M.C2S_CONFIRM_MERGE, index });
  r.act(p, { type: M.C2S_CANCEL_MERGE });
  assert.equal(p.wildcard.id, id);
  request(b.id, id);
  assert.deepEqual(p.offer, original);
  const lock = () => r.act(p, { type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: b.id });
  lock();
  assert.throws(confirm);
  assert.throws(() => request(b.id, id));
  lock();
  r.sync(0, { id: r.matchId, slot: 0, tick: 0 });
  assert.deepEqual(message(0).self.offer, original);
  assert.equal(message(0).self.wildcard.id, id);
  confirm();
  assert.equal(p.wildcard, null);
  assert.equal(p.plotUnits.length, 2);
  assert.equal(p.plotUnits.find(u => u.col === -1 && u.row === 6).unitId, original.options[index].unitId);
  assert.throws(confirm);
  assert.throws(() => request(a.id, id));
  r.sync(0);
  assert.equal(message(0).self.wildcard, null);
  r.sendPlot(p);
  assert.equal(message(1).wildcard, null);
});

test('同名合成优先，自动合成保留战术点，AI 可主动配对并保留前排', t => {
  const { r, p } = match(t);
  const [front, back] = p.plotUnits;
  const id = p.wildcard.id;
  assert.deepEqual(pair(p, r.defs), [back.id, id]);
  assert.equal(safePair(p, r.defs, 3), undefined);
  r.act(p, { type: M.C2S_SET_AUTOMATION, key: 'M', value: 3 });
  assert.equal(p.wildcard.id, id);
  const copy = { ...back, id: ++r.serial, row: 0 };
  p.plotUnits.push(copy);
  assert.deepEqual(pair(p, r.defs), [back.id, copy.id]);
  assert.equal(r.automate(p), true);
  assert.equal(p.plotUnits.length, 2);
  assert.equal(p.wildcard.id, id);
  const bot = r.players[3];
  const [tank, ranged] = bot.plotUnits;
  r.bot(bot);
  assert.equal(bot.wildcard, null);
  assert.ok(bot.plotUnits.includes(tank));
  assert.equal(r.defs[bot.plotUnits.find(u => u.col === ranged.col && u.row === ranged.row).unitId].tier, 2);
  assert.ok(p.plotUnits.includes(front));
});
