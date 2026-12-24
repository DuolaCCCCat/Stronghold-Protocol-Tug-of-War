import { fillStyle, ratio as proportion } from '../public/rb/meter.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { AudioManager } from '../public/js/audio.js';
import { WaveSyncHost } from '../server/match_rb/WaveSyncHost.js';
import { STANDARD, MINE_Y, MINE_RADIUS } from '../shared/rb_threeLane.js';
import { recoverWorld, captureWorld } from '../server/sim_rb/checkpoint.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { actionInterval } from '../server/sim_rb/nativeEnemy.js';
import { drawFrame } from '../public/rb/reconnect.js';
import { startEnding, endingFrame } from '../public/rb/endSequence.js';
import { FogOfWar } from '../public/rb/fogOfWar.js';
import { ZOOM_STEP, detailPosition, inspectPlot, layoutPlots, plotCell } from '../public/rb/plotLayout.js';
import { canonicalRole } from '../shared/rb_roles.js';
import { defaultBranches, reductionPercent } from '../shared/rb_branches.js';
import { battleText, openingText } from '../shared/rb_abilityText.js';
import { unitAbility } from '../public/rb/unitAbility.js';
import { operatorSkill, skillFacts } from '../public/rb/skillFacts.js';
import * as commanders from '../shared/rb_commanders.js';
import { tacticalFlame, recruitName, recruitText, skillHint, guideDescription } from '../shared/rb_recruits.js';
import { settingsStore, updateSettings, researchBindings, researchSlots } from '../public/js/ui/settingsStore.js';
import * as tactical from '../shared/rb_tactical.js';
import * as casual from '../shared/rb_casual.js';
import * as rules from '../shared/rb_rules.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION } from '../shared/rb_protocol.js';
import { seatFace, seatName, unitFace } from '../shared/rb_profile.js';
import { DEFAULT_LANG, N_, getLang, setLang, setMessages, t } from '../shared/i18n.js';

import { takeRoom, failRoom } from '../public/rb/roomIntent.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const units = require('../data/rb_units_all.json');
const app = readFileSync(new URL('../public/rb/RbApp.js', import.meta.url), 'utf8');
const portrait = readFileSync(new URL('../public/rb/CommanderAvatar.js', import.meta.url), 'utf8');
const dock = readFileSync(new URL('../public/rb/CommandDock.js', import.meta.url), 'utf8');

function mount(sandbox) {
  const { querySelector } = sandbox.document;
  const root = querySelector('#app') || { querySelector: s => s === '.hud' ? {} : null };
  sandbox.document.querySelector = s => s === '#app' ? root : querySelector(s);
  sandbox.window.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  Object.assign(sandbox, {
    fillStyle, proportion, cardTooltip: () => () => {},
    drawFrame, takeRoom, failRoom, sessionStorage: { removeItem(key) { delete this[key]; } },
    audio: { playBgm(key) { this.track = key; }, sfx() {}, battle() {} },
    recovery: { store: { save() {} }, show() {}, close() {} }, recoverWorld, captureWorld,
    ...casual, ...rules, ...tactical, tacticalFlame, seatFace, seatName, unitFace, M, RB_PROTOCOL_VERSION, RbWorld, settingsStore, ZOOM_STEP, detailPosition, inspectPlot, t, N_,
    canonicalRole, defaultBranches, reductionPercent, battleText, unitAbility, recruitName, skillHint, skillFacts, operatorSkill, actionInterval, ...commanders,
    h: require('preact').h, htm: require('htm'), localStorage: {}, history: { replaceState() {} },
    location: { hash: '#TEST' }, performance: { now: () => 10 }, fetch: async () => ({ json: () => ({}) }),
    requestAnimationFrame() {}, setTimeout() {}, clearTimeout() {}, Icon() {}, TeamCards() {}, BattleFeed() {},
  });
  runInNewContext(portrait.slice(portrait.indexOf('const ids =')).replaceAll('export ', '') + '\n' +
    dock.slice(dock.indexOf('function commandDock')) + '\n' +
    app.slice(app.indexOf('const html ='), app.indexOf('const language = initLang()')) +
    '\nscene = view; this.game = () => g; ws = this.socket;', sandbox);
  return sandbox;
}

test('休闲技能栏 · 建筑与技能同名，临光和余使用技能原图，召唤炎佑使用单位头像', () => {
  const env = mount({ view: {}, window: { addEventListener() {} },
    document: { body: { dataset: {} }, querySelector: () => ({ addEventListener() {} }), getElementById() {} } });
  const keys = ['suppress', 'pulse', 'nuke', 'nearl2', 'yu', 'shu'];
  const marks = keys.map(key => env.skillGlyph(key));
  assert.deepEqual(marks.map(m => m.props['data-glyph']), keys);
  const glyphs = marks.slice(0, 3);
  assert.ok(glyphs.every(m => m.type === 'svg' && m.props.viewBox === '0 0 40 40'));
  const shape = el => el.type === 'path' ? el.props.d : [].concat(el.props.children || []).map(shape).join(' ');
  assert.equal(new Set(glyphs.map(shape).filter(Boolean)).size, 3);
  const icons = marks.slice(3);
  assert.ok(icons.every(m => m.type === 'img' && m.props.draggable === 'false'));
  assert.deepEqual(icons.map(m => m.props.src), [
    '/assets/skill/skchr_nearl2_2.png', '/assets/skill/skchr_yu_3.png',
    '/assets/local/rb/faces/enemy_9012_acloon.png',
  ]);
  const img = { src: icons[0].props.src, getAttribute() { return this.src; } };
  icons[0].props.onError({ currentTarget: img });
  assert.equal(img.src, '/assets/char/avatar/char_1014_nearl2.png');
  assert.equal(env.skillGlyph('bench'), null);

  const host = new WaveSyncHost(c, units, 506);
  for (const i of [0, 3]) host.seats[i] = { ws: { readyState: 1, send() {} } };
  host.start(0);
  const p = host.players[0];
  Object.assign(env.game(), { c: host.c, players: host.players, self: p, world: { tick: 0 } });
  const menu = walk(env.workshop(p));
  const names = ['抑制力场', '过载脉冲', '核弹'];
  for (const [index, key] of ['engineeringBay', 'converter', 'ghostAcademy'].entries()) {
    const entry = menu.find(el => el.props?.['data-build'] === key);
    assert.equal(walk(entry).find(el => el.type === 'strong').props.children, names[index]);
    assert.equal(env.tacticalInfo(keys[index]).name, names[index]);
    p.funds = 500;
    host.act(p, { type: M.C2S_ORDER_FACILITY, key });
    const panel = walk(env.plotReadout({ slot: 0, key }, 0));
    assert.ok(panel.includes(names[index]));
    if (key === 'ghostAcademy') {
      assert.ok(panel.some(text => typeof text === 'string' && text.includes('核弹次数')));
      assert.ok(!panel.includes('尚未研究'));
      assert.ok(!env.tacticalInfo('nuke').detail.includes('◆'));
      host.c.tech.ghostAcademy.nuke.launchCrystalCost = 25;
      assert.ok(env.tacticalInfo('nuke').detail.endsWith(' · ◆ 25'));
    }
  }
  host.act(p, { type: M.C2S_ORDER_FACILITY, key: 'bench' });
  const stop = host.c.finale.stopSec * 10;
  const canDemolish = tick => walk(env.plotReadout({ slot: 0, key: 'bench', ...p.benches[0] }, tick)).includes('拆除');
  assert.ok(canDemolish(stop - 1));
  assert.ok(!canDemolish(stop));
});

test('RB applies replay and routine packets in order, measures before writes and paints once', () => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  const wire = [];
  for (const slot of [0, 1, 3])
    host.seats[slot] = { ws: { readyState: 1, send(s) { if (!slot) wire.push(s); } } };
  host.start(0);
  while (host.tick < 155) host.step();
  host.sync(0);
  const replay = JSON.parse(wire.at(-1));
  assert.ok(replay.history.length);

  let renders = 0, writing = false, viewport;
  const field = {
    addEventListener() {}, offsetTop: 20,
    get clientWidth() { return assert.fail('radar forced width read'); },
    get clientHeight() { return assert.fail('radar forced height read'); },
  };
  const card = {
    style: {}, offsetHeight: 120,
    get offsetWidth() { assert.equal(writing, false); return 200; },
    parentElement: { offsetLeft: 10, offsetTop: 28, clientWidth: 890, clientHeight: 410 },
  };
  const ctx = { fillRect() {}, strokeRect(...args) { viewport = args; } };
  const nodes = { '#app': { querySelector: () => card }, '#field': field, '#mini': { getContext: () => ctx } };
  const view = {
    x: 0, z: 0, camera: { aspect: 2 }, viewHeight: 20, alliedPlots: [], enemyPlots: [],
    fog: new FogOfWar('BLUE', c.map),
    draw(g) {
      writing = true;
      this.fog.update(g.world);
      this.detailAnchor = { x: 310, y: 208, gap: 25 };
      return true;
    },
  };
  // Execute the same event handlers and HUD template as the browser, without mounting WebGL.
  const sandbox = mount({
    view, render() { renders++; },
    window: { addEventListener() {} }, document: { body: { dataset: {} }, querySelector: (s) => nodes[s], getElementById() {} },
  });
  const pending = [];
  sandbox.setTimeout = fn => pending.push(fn);
  sandbox.receive(replay);
  assert.equal(pending.length, 1);
  pending.shift()();
  const replayRenders = renders;
  const g = sandbox.game();
  assert.equal(sandbox.audio.track, 'combat');
  assert.equal(g.history, undefined);
  assert.equal(g.world.tick, replay.tick - 2);
  assert.equal(g.world.queue.length, 0);
  // Live actors carry their seat in slot. A red enemy with a custom
  // cast must not be treated as an operator with a third skill.
  for (const def of units) {
    const actor = { ...def, unitId:def.id, slot:3, maxHp:def.hp };
    g.world.defs[def.id] = def;
    assert.doesNotThrow(() => sandbox.defCard(actor, actor), def.id);
  }
  const warnings = [];
  sandbox.console = { warn(...args) { warnings.push(args); } };
  const summon = { name:'临时单位', hp:30, maxHp:40, unitId:'transient' };
  assert.ok(sandbox.liveDetail(summon));
  assert.ok(sandbox.liveDetail(summon));
  assert.equal(warnings.length, 1);
  g.inspect = g.world.all.find((u) => u.side === 'BLUE' && u.kind === 'boss').id;
  sandbox.receive({ type: M.S2C_TICK_HEARTBEAT, tick: 156 });
  sandbox.receive({ type: M.S2C_SELF_ECON_STATE, tick: 157, patch: { funds: 421 } });
  sandbox.receive({ type: M.S2C_TEAMMATE_PLOT_SYNC, slot: 1, pylons: [{ row: 0, col: -1 }] });
  assert.equal(g.world.tick, 153);
  assert.equal(g.self.funds, 421);
  assert.equal(g.players[1].pylons[0].col, -1);
  assert.equal(renders, replayRenders);
  sandbox.frame(20);
  assert.equal(g.world.tick, 153);
  assert.equal(renders, replayRenders + 1);
  assert.equal(card.style.translate, '325px 140px');
  assert.deepEqual(viewport, [120, 84 - 40 / 0.83, 160, 80 / 0.83]);
  writing = false;
  sandbox.frame(37);
  assert.equal(renders, replayRenders + 1);
  writing = false;
  g.inspect = null;
  g.self.engineeringBay = { row: 2, col: -2 };
  g.panel = 'engineeringBay';
  nodes['#app'].querySelector = (s) => {
    assert.equal(s, '.panel');
    return card;
  };
  view.draw = function () { this.detailAnchor = { x: 890, y: 420, gap: 48 }; return true; };
  sandbox.ui();
  sandbox.frame(48);
  assert.equal(card.style.translate, '632px 290px');
  sandbox.receive({ type: M.S2C_MILESTONE_CONFIRMED, event: 'OUTPOST_DESTROYED', side: g.self.side, bounty: 300 });
  assert.equal(t(g.messages[0].system, g.messages[0].params), '击破前哨 · 全队每人 +300 资金');
  sandbox.receive({ type: M.S2C_COMMUNICATE, slot: g.slot, name: 'Tester', team: true, text: 'OK' });
  assert.equal(g.messages[1].text, 'OK');
  assert.ok(g.messages[1].until > sandbox.performance.now());
  assert.equal(g.messages[1].id, g.messages[0].id + 1);
  for (let i = 0; i < 101; i++) sandbox.logMessage({ text: String(i) });
  assert.equal(g.messages.length, 100);
  assert.equal(g.messages[0].text, '1');
});

test('三种主动技能预警均为 30%，同帧合并且核弹保留原音量', () => {
  const calls = [];
  const env = { scene: { fog: { point: (x) => x !== 9 } },
    audio: { sfx: (name, opts) => calls.push([name, opts?.volume]) } };
  runInNewContext(app.slice(app.indexOf('function playWarnings('), app.indexOf('function stepUntil(')), env);
  const knight = { skill: 'nearl2', triggerTick: 10, x: 1 };
  const other = { skill: 'yu', triggerTick: 10, x: 2 };
  env.playWarnings({ tick: 10, warnings: [knight, knight, { ...other, x: 9 }] });
  env.playWarnings({ tick: 10, warnings: [knight, other] });
  env.playWarnings({ tick: 11, warnings: [knight] });
  env.playWarnings({ tick: 10, warnings: [{ ...other, skill: 'shu' }] });
  env.playWarnings({ tick: 10, warnings: [knight, { ...other, skill: undefined }] });
  assert.deepEqual(calls, [['danger', 0.27], ['danger', 0.27], ['danger', 0.27], ['danger', undefined]]);
});

test('临光定点部署和黍召唤的炎佑音量为 30%，普通部署保持原音量', () => {
  const source = readFileSync(new URL('../public/rb/Sound.js', import.meta.url), 'utf8');
  const volumes = [];
  const env = { audio: {
    unit: AudioManager.prototype.unit, random: () => 0,
    getManifest: () => require('../data/assets.json'),
    _play: (_, opts) => volumes.push(opts.volume),
    battle: (_, opts) => volumes.push(opts.volume),
  } };
  runInNewContext(source.slice(source.indexOf('function sound(')), env);
  const d = units.find((u) => u.id === 'rb_op_nearl2');
  env.sound(d, 'attack', true);
  env.sound({ ...d, operation: { dropRadius: 2 } }, 'attack', true);
  assert.equal(volumes[1], volumes[0] * 0.3);
  env.sound({ id: 1 }, 'attack');
  assert.equal(volumes[2], 0.34);
  const yan = units.find((u) => u.id === 'enemy_9012_acloon');
  env.sound(yan, 'attack');
  env.sound({ ...yan, casting: { ...yan.casting, lockRange: 4.5 } }, 'attack');
  assert.ok(volumes[3] > 0);
  assert.equal(volumes[4], volumes[3] * 0.3);
  const gains = [];
  env.audio.unit = (...args) => { gains.push(args.at(-1)); return true; };
  const summoned = { ...yan, casting: { ...yan.casting, lockRange: 4.5 } };
  for (const kind of ['attack', 'skill', 'hit', 'die']) env.sound(summoned, kind);
  assert.deepEqual(gains, [0.3, 0.3, 0.3, 1]);
});

function walk(node) {
  if (Array.isArray(node)) return node.flatMap(walk);
  if (node?.props) return [node, ...walk(node.props.children)];
  return typeof node === 'string' || typeof node === 'number' ? [node] : [];
}

test('战术点支持查看、双向拖拽、I 阶详情定向合成，弹窗只允许锁定真实棋子', t => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  host.teamLimit = 2;
  host.variant = STANDARD;
  let replay, tree;
  host.seats[0] = { ws: { readyState: 1, send: s => { replay = JSON.parse(s); } } };
  for (const i of [1, 3, 4]) host.setBot(i, true);
  host.start(0, true);
  t.after(() => host.ledger.close());
  host.advanceClock(8000);
  const self = host.players[0];
  self.commander = 'closure';
  host.advanceClock(33000);
  host.advanceClock(35500);
  const plot = layoutPlots(host.c.map.plot)[0], handlers = {}, sent = [];
  const field = {
    addEventListener() {}, setPointerCapture() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 800, right: 1200 }),
  };
  const sandbox = mount({
    socket: { readyState: 1, send: s => sent.push(JSON.parse(s)) },
    confirmedIncome: () => ({}), lanePanel: () => ({}),
    view: {
      px: 30, fog: new FogOfWar('BLUE', host.c.map), alliedPlots: [plot],
      pick(a, b) {
        const x = plot.originX + a / 30 - 1, y = plot.originY + b / 30;
        return { x, y, ...plotCell(plot, x, y) };
      },
    },
    render(vnode) { tree = vnode; },
    window: { addEventListener(key, fn) { handlers[key] = fn; } },
    document: {
      body: { dataset: {} }, querySelector: s => s === '#field' ? field : null,
      elementFromPoint: () => null, getElementById() {},
    },
  });
  sandbox.receive(replay);
  const point = self.wildcard, unit = self.plotUnits[1];
  const pointer = card => ({ button: 0, pointerId: 1, pointerType: 'touch',
    clientX: (card.col + 1.5) * 30, clientY: (card.row + .5) * 30 });
  const drag = (a, b = a) => {
    field.onpointerdown(pointer(a));
    handlers.pointerup({ ...pointer(b), type: 'pointerup' });
  };
  drag(point);
  assert.ok(walk(tree).some(v => typeof v === 'string' && v.includes('自动合成不会使用')));
  drag(point, unit);
  drag(unit, point);
  drag(unit);
  walk(tree).find(v => v.type === 'button' && walk(v).includes('可露希尔的战术点')).props.onClick();
  const merge = (a, b) => ({ type: M.C2S_REQUEST_MERGE, a: a.id, b: b.id });
  assert.deepEqual(sent, [merge(point, unit), merge(unit, point), merge(unit, point)]);
  host.act(self, sent[0]);
  sandbox.receive({ type: M.S2C_SYNC_STATE, self: structuredClone(self), tick: 0 });
  const materials = walk(tree).find(v => v.props?.class === 'rb-materials');
  assert.ok(walk(materials).includes('可露希尔的战术点'));
  assert.equal(walk(materials).filter(v => v.type === 'button').length, 1);
});

test('RB teammate clicks resolve live read-only unit and facility cards without forwarding drag or commands', () => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  let replay;
  for (const slot of [0, 1, 2, 3]) {
    host.seats[slot] = { name: 'Player ' + slot, ws: { readyState: 1, send(s) { if (!slot) replay = JSON.parse(s); } } };
  }
  host.start(0);
  const mate = host.players[1], self = host.players[0];
  const def = Object.values(host.defs).find((d) => d.casting?.hint && d.casting.type !== 'dawn');
  const copy = { id: 81, ownerId: mate.id, unitId: def.id, row: 1, col: 2, locked: true };
  mate.plotUnits.push(copy);
  mate.tacticalTiles = [{ type: 'aim', col: 2, row: 1 }, { type: 'speed', col: 3, row: 1 }];
  self.tacticalTiles = [{ type: 'medical', col: 2, row: 1 }, { type: 'originium', col: 3, row: 1 }];
  mate.engineeringBay = { col: -2, row: 0 };
  mate.pylons.push({ col: -1, row: 7, last: 0 });
  mate.cooldowns.tower = 2600;
  mate.levels.C = 1;
  mate.levels.D = 2;
  mate.queue.R = 610;
  mate.nukes.sources.push(3);
  self.engineeringBay = { col: -2, row: 0 };
  self.ghostAcademy = { col: -2, row: 2 };
  self.plotUnits.push({ ...copy, ownerId: self.id, id: 82 });
  host.sync(0);
  const plots = layoutPlots(c.map.plot);
  const [home, ally] = plots;
  const sent = [], handlers = {};
  const field = {
    addEventListener() {}, setPointerCapture() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 800, right: 1200 }),
  };
  let tree;
  const sandbox = mount({
    socket: { readyState: 1, send: (s) => sent.push(JSON.parse(s)) },
    view: {
      px: 60, fog: new FogOfWar('BLUE', c.map), alliedPlots: plots.slice(0, 3), look() {}, home() {},
      pick(clientX, clientY) {
        const x = clientX - 100, y = clientY;
        return { x, y, ...plotCell(home, x, y) };
      },
    },
    render(vnode) { tree = vnode; },
    window: { addEventListener(key, fn) { handlers[key] = fn; } },
    document: {
      body: { dataset: {} }, querySelector: (s) => s === '#field' ? field : null,
      elementFromPoint: () => null, getElementById() {},
    },
  });
  sandbox.receive(replay);
  const g = sandbox.game();
  const card = () => walk(tree).find((v) => v.props?.class === 'readout');
  const text = () => walk(card()).filter((v) => !v.props).join('');
  function click(x, y, pointerType = 'mouse', move = 0) {
    const event = { button: 0, pointerId: 1, clientX: x + 100, clientY: y, pointerType };
    field.onpointerdown(event);
    event.clientX += move;
    if (move) handlers.pointermove(event);
    handlers.pointerup({ ...event, type: 'pointerup' });
  }
  const update = () => {
    host.sendPlot(mate);
    sandbox.receive(replay);
    sandbox.ui();
  };
  const x = ally.originX + 2.5, y = ally.originY + 1.5;
  click(x + 1, y, 'touch');
  assert.match(text(), /加速地块.*20%.*VI 阶/);
  click(home.originX + 3.5, y);
  assert.match(text(), /源石地板.*1.5%.*15%.*VI 阶/);
  click(x, y);
  assert.match(text(), /瞄准地块.*0.5 格.*VI 阶/);
  assert.equal(g.selected, null);
  assert.equal(g.plotInfo.id, copy.id);
  assert.equal(card().props.hidden, false);
  for (const value of ['Player 1', '蓝方 2 号位 · 只读', def.name, def.casting.name, def.casting.hint,
    c.tierValuation.tierLabels[def.tier].code, canonicalRole(def.role), def.hp, '已锁定 · 不参与合成'])
    assert.ok(text().includes(value), String(value));
  const buttons = walk(card()).filter((v) => v.type === 'button');
  assert.deepEqual(buttons.map((v) => v.props.class), ['foldUnit']);
  copy.col = 4;
  copy.locked = false;
  update();
  assert.equal(g.plotInfo.id, copy.id);
  assert.doesNotMatch(text(), /已锁定|瞄准地块/);
  const pans = [];
  Object.assign(sandbox.view, { x: 5, z: 3, look(...args) { pans.push(args); } });
  click(x + 2, y, 'mouse', 3);
  assert.equal(pans.length, 0);
  click(x + 2, y, 'mouse', 15);
  assert.deepEqual(pans, [[4.75, 3]]);
  updateSettings({ rbLeftPan: false });
  try {
    click(x + 2, y, 'mouse', 15);
    assert.equal(pans.length, 1);
    field.onpointerdown({ button: 2, clientX: 100, clientY: 50 });
    handlers.pointermove({ clientX: 160, clientY: 50 });
    handlers.pointerup({});
    assert.deepEqual(pans.at(-1), [4, 3]);
  } finally {
    updateSettings({ rbLeftPan: true });
  }
  assert.equal(g.action, '');
  click(x + 2, y, 'touch');
  assert.equal(g.plotInfo.id, copy.id);
  mate.plotUnits.length = 0;
  update();
  assert.equal(card().props.hidden, true);
  click(ally.left + 1, ally.originY + 4);
  assert.ok(card().props.hidden);
  mate.ghostAcademy = { col: -2, row: 3 };
  mate.levels.U = 2;
  update();
  function inspectBlock(key) {
    for (const dx of [0.5, 1.5]) for (const dy of [0.5, 1.5]) {
      click(ally.left + dx, ally.originY + mate[key].row + dy, dy < 1 ? 'touch' : 'mouse');
      assert.equal(g.plotInfo?.key, key);
      assert.equal(g.plotInfo.slot, mate.slot);
      assert.equal(walk(card()).filter((v) => v.type === 'button').length, 1);
      assert.ok(!g.panel && !g.action);
    }
  }
  inspectBlock('ghostAcademy');
  assert.match(text(), /已建成.*核弹次数 2\/2.*冷却中.*120 秒.*核弹当量 · 2\/10.*继承自 3 号位 · Player 2/);
  g.world.tick = 1200;
  sandbox.ui();
  assert.match(text(), /已就绪/);
  mate.nukes.spent = mate.nukes.sources.splice(0);
  update();
  assert.match(text(), /核弹次数 0\/2.*已用完.*发射后无法升级/);
  g.world.tick = 10;
  inspectBlock('engineeringBay');
  assert.match(text(), /作战中心.*额外刷兵升级 · 2\/6.*核弹当量.*解除协议 · 0\/1研究中 · 还剩 60 秒/);
  assert.doesNotMatch(text(), /额外刷兵 ·/);
  assert.equal(walk(card()).filter((v) => v.props?.class === 'plotFact').length, 5);
  assert.match(text(), /自动购买.*自动合成/);
  mate.levels.B = mate.levels.M = 1;
  mate.autoBuy = true;
  mate.autoMerge = 4;
  update();
  assert.match(text(), /自动购买.*已研究 · 开.*自动合成.*已研究 · 开 · IV/);
  g.world.tick = 20;
  sandbox.ui();
  assert.match(text(), /还剩 59 秒/);
  click(ally.left + 1.5, ally.originY + 7.5);
  assert.match(text(), /资源开采站.*已建造 1\/5.*还剩 258 秒/);
  assert.equal(walk(card()).filter((v) => v.type === 'button').length, 1);
  walk(card()).find((v) => v.props?.class === 'foldUnit').props.onClick();
  assert.ok(card().props.hidden);
  click(ally.left + 0.5, ally.originY + 0.5);
  click(ally.cx, ally.cz);
  assert.ok(card().props.hidden);
  click(plots[3].left + 0.5, plots[3].originY + 0.5);
  assert.ok(card().props.hidden);
  assert.deepEqual(sent, []);
  click(home.originX + 2.5, y);
  assert.match(text(), /解锁单位.*出售/);
  assert.match(text(), /医疗地块.*3%.*VI 阶/);
  // Move a soldier over a free cell in the workshop. The release sends no command.
  const pointer = { button: 0, pointerId: 2, pointerType: 'mouse', clientX: home.originX + 102.5, clientY: y };
  field.onpointerdown(pointer);
  const drop = { ...pointer, clientX: home.left + 100.5, clientY: home.originY + 7.5 };
  handlers.pointerup({ ...drop, type: 'pointerup' });
  assert.deepEqual(sent, []);
  assert.equal(g.action, '');
  click(home.left + 0.5, home.originY + 0.5);
  assert.equal(g.panel, 'engineeringBay');
  click(home.left + 1.5, home.originY + 1.5, 'touch');
  assert.equal(g.panel, '');
  click(home.left + 1.5, home.originY + 0.5);
  click(home.cx, home.cz);
  assert.equal(g.panel, '');
  g.world.tick = 1200;
  click(home.left + 0.5, home.originY + 3.5);
  assert.equal(g.action, '');
  assert.match(text(), /核弹次数.*拖动发射井/);
  const down = { button: 0, pointerId: 3, pointerType: 'touch', clientX: home.left + 100.5, clientY: home.originY + 3.5 };
  const up = { ...down, type: 'pointerup', clientX: 104, clientY: 2 };
  sandbox.view.aimAt = () => assert.fail('拖放不应改变镜头');
  sandbox.document.elementFromPoint = () => ({ closest: (s) => s.includes('.strikeCancel') });
  field.onpointerdown(down);
  handlers.pointerup(up);
  assert.deepEqual(sent, []);
  assert.equal(g.action, '');
  assert.equal(g.self.nukes.sources.length, 1);
  const launch = () => walk(tree).find((v) => v.props?.['data-command'] === 'N').props;
  const onCard = () => launch().onPointerDown({ ...down, currentTarget: launch(), preventDefault() {} });
  onCard();
  handlers.pointerup({ ...down, type: 'pointerup' });
  assert.equal(g.panel, 'N');
  assert.deepEqual(walk(tree).filter((b) => b.props?.['data-skill']).map((b) => b.props['data-skill']), ['nuke']);
  sandbox.document.elementFromPoint = () => null;
  for (const stop of ['pointercancel', 'blur']) {
    onCard();
    handlers[stop](down);
    handlers.pointerup(up);
    assert.equal(g.action, '');
    assert.deepEqual(sent, []);
  }
  onCard();
  handlers.pointerup(up);
  assert.deepEqual(sent.pop(), { type: M.C2S_LAUNCH_NUKE, x: 4, y: 2 });
  g.self.ghostAcademy = null;
  g.self.plotUnits = [{ id: 108, unitId: 'rb_op_shu', col: -1, row: 3 }];
  g.self.skills = { shu: { charges: 2, next: 0, until: 0, period: 1500 } };
  sandbox.ui();
  onCard();
  handlers.pointerup({ ...down, type: 'pointerup' });
  const skills = walk(tree).filter((b) => b.props?.['data-skill']);
  assert.deepEqual(skills.map((v) => v.props['data-skill']), ['shu']);
  assert.ok(walk(skills[0]).includes('2/2'));
  skills[0].props.onPointerDown({ ...down, currentTarget: skills[0].props, preventDefault() {} });
  handlers.pointerup(up);
  assert.deepEqual(sent.pop(), { type: M.C2S_CAST_TACTICAL_SKILL, skill: 'shu', x: 4, y: 2 });
  g.self.pylons.push({ col: -1, row: 7 });
  click(home.left + 1.5, home.originY + 7.5);
  const demolish = () => walk(card()).find((v) => v.props?.class?.includes('demolition')).props.onClick();
  demolish();
  assert.match(text(), /确认拆除/);
  assert.deepEqual(sent, []);
  demolish();
  assert.deepEqual(sent.pop(), { type: M.C2S_DEMOLISH_PYLON, col: -1, row: 7 });
});

test('研究快捷键录制、拒绝冲突、取消、持久化与清除独立于主操作', () => {
  const old = globalThis.localStorage, saved = settingsStore.get(), store = new Map();
  globalThis.localStorage = { setItem(k, v) { store.set(k, v); } };
  const source = readFileSync(new URL('../public/rb/RbSettings.js', import.meta.url), 'utf8');
  const state = [];
  let cursor = 0;
  const env = {
    updateSettings, researchBindings, researchSlots, t,
    html: require('htm').bind(require('preact').h),
    useState(initial) {
      const i = cursor++;
      return [state[i] ?? initial, (v) => { state[i] = v; }];
    },
  };
  runInNewContext(source.slice(source.indexOf('function ResearchKey'), source.indexOf('export function RbSettings')), env);
  const controls = (slot) => {
    cursor = 0;
    return walk(env.ResearchKey({ slot, label: slot, keys: settingsStore.get().rbResearchKeys }))
      .filter((n) => n.type === 'button').map((b) => b.props);
  };
  const press = (slot, key) => controls(slot)[0].onKeyDown({ key, preventDefault() {}, stopPropagation() {} });
  const start = (slot) => controls(slot)[0].onClick({ currentTarget: { focus() {} } });
  try {
    updateSettings({ rbResearchKeys: {} });
    assert.equal(researchSlots.length, 5);
    for (const k of ['Q', 'W', 'E', 'S', 'A', 'G', 'N', 'Z', ' ', '1', '2']) {
      start('M');
      press('M', k);
      assert.deepEqual(settingsStore.get().rbResearchKeys, {});
    }
    press('M', 'j');
    assert.equal(controls('M')[0].children, 'J');
    const savedKeys = JSON.parse(store.get('sp.pref.settings')).rbResearchKeys;
    assert.deepEqual(researchBindings(savedKeys), { M: 'J' });
    start('B');
    press('B', 'j');
    assert.equal(controls('B')[0].children, '按键冲突或不支持');
    press('B', 'Escape');
    assert.equal(controls('B')[0].children, '未绑定');
    controls('M')[1].onClick();
    assert.deepEqual(JSON.parse(store.get('sp.pref.settings')).rbResearchKeys, {});
  } finally {
    updateSettings(saved);
    if (old === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = old;
  }
});

test('RB command dock opens five slots, switches C to D and replaces timed labels', () => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 509);
  let replay, tree;
  const pointerLabel = { style: {}, remove() {} };
  const handlers = {}, sent = [];
  host.seats[0] = { ws: { readyState: 1, send(s) { replay = JSON.parse(s); } } };
  host.seats[3] = { ws: { readyState: 1, send() {} } };
  host.start(0);
  host.sync(0);
  const home = layoutPlots(c.map.plot)[0];
  const field = { addEventListener() {}, getBoundingClientRect: () => ({ top: 0, left: 0, right: 120, bottom: 80 }) };
  const buttons = () => walk(tree).filter((v) => v.type === 'button').map((v) => v.props);
  const sandbox = mount({
    socket: { readyState: 1, send: (s) => sent.push(JSON.parse(s)) },
    view: {
      draw() { return true; }, fog: new FogOfWar('BLUE', c.map), alliedPlots: [home], home() {}, recruitView() { this.recruited = true; }, px: 40,
      pick(clientX, y) {
        const x = clientX - 100;
        return { x, y, ...plotCell(home, x, y) };
      },
    },
    render(vnode) { tree = vnode; },
    window: { addEventListener(key, fn) { handlers[key] = fn; } },
    document: {
      body: { dataset: {} }, querySelector: (s) => s === '#field' ? field : s === '#drag' ? pointerLabel : null, getElementById() {},
      elementFromPoint: () => null,
      querySelectorAll(selector) {
        return buttons().filter((b) => selector === '.cards button' ? b['data-command'] : b['data-research'])
          .map((b) => ({
            dataset: { hotkey: b['data-hotkey'], command: b['data-command'], research: b['data-research'] },
            disabled: b.disabled, click() { if (!b.disabled) b.onClick(); },
          }));
      },
    },
  });
  sandbox.receive(replay);
  const g = sandbox.game(), p = g.self;
  assert.ok(g.entering);
  assert.ok(field.inert);
  sandbox.frame(10);
  assert.equal(g.entering, false);
  assert.equal(field.inert, false);
  g.book = 1;
  sandbox.ui();
  const note = walk(tree).find((v) => v.props?.class === 'defenseNote');
  assert.match(note.props.children, /75%.*主基地普攻与脉冲造成真实伤害/);
  g.book = 0;
  const renderAt = (tick) => {
    g.world.tick = tick;
    sandbox.ui();
  };
  const press = (key) => handlers.keydown({ key, preventDefault() {} });
  const slots = () => buttons().map((b) => b['data-research']).filter(Boolean);
  const button = (k) => buttons().find((b) => (b['data-hotkey'] || b['data-research']) === k);
  const label = (k) => walk(button(k).children).filter((v) => !v.props).join('');
  const meter = (k, kind, seconds, percent) => {
    const nodes = walk(button(k).children);
    assert.ok(nodes.some((v) => v.props?.class === 'rb-countdown ' + kind), k);
    assert.equal(nodes.find((v) => v.props?.class === 'rb-cmd-cd-sweep').props.style.transform, 'scaleX(' + parseFloat(percent) / 100 + ')');
    assert.ok(label(k).endsWith(seconds + 's'), label(k));
    assert.doesNotMatch(label(k), /冷却中|研究中|◆|打开|关闭|未研究/);
    const subtitle = nodes.find((v) => button(k)['data-research'] ? v.props?.class === 'research-cost' : v.type === 'small');
    assert.ok(walk(subtitle).some((v) => v.props?.class === 'rb-countdown ' + kind), k);
    assert.ok(!walk(subtitle).some((v) => v.type === 'b'));
  };
  function place(col, row, valid) {
    const e = { button: 0, clientX: home.originX + col + 100.5, clientY: home.originY + row + 0.5 };
    handlers.pointermove(e);
    assert.equal(g.valid, valid);
    field.onpointerdown(e);
    if (!valid) assert.deepEqual(sent, []);
  }
  renderAt(0);
  const meters = () => walk(tree).filter((v) => v.props?.role === 'meter');
  assert.deepEqual(meters().map((v) => v.props['aria-label']), ['蓝方 · 假想敌：胄', '红方 · 假想敌：械']);
  const boss = g.world.all.find((u) => u.kind === 'boss' && u.side === 'RED');
  boss.hp /= 2;
  sandbox.ui();
  assert.equal(meters()[1].props['aria-valuenow'], boss.hp);
  assert.equal(meters()[1].props.style['--health'], 0.5);
  assert.equal(walk(tree).filter((v) => v.props?.progress === 0 && v.type === sandbox.TeamCards).length, 2);
  const cash = p.funds;
  p.funds = 0;
  sandbox.ui();
  assert.equal(button('Q')['data-short'], true);
  assert.equal(button('Q').disabled, true);
  assert.equal(button('Q')['data-blocked'], '资金不足');
  assert.ok(!walk(tree).includes('点选查看详情 · 按 W 合成 · 拖拽指定材料'));
  p.funds = cash;
  sandbox.ui();
  const filter = () => buttons().find((b) => b.class === 'tierFilter' && !b['data-auto']);
  let stopped = 0, hold;
  const ev = { detail: 1, stopPropagation() { stopped++; } };
  sandbox.window.innerWidth = 640;
  sandbox.setTimeout = (fn, delay) => { if (delay === 350) hold = fn; };
  function slide(get, tier, cancel = false) {
    const down = { ...ev, pointerId: 4, button: 0, currentTarget: {
      isConnected: true, setPointerCapture(id) { assert.equal(id, 4); },
      getBoundingClientRect() { return { left: 570, top: 300, width: 56 }; },
    } };
    get().onPointerDown(down);
    assert.ok(!g.tierPress.open);
    hold();
    const { choices, width, left, top } = g.tierPress;
    const strip = walk(tree).find((v) => v.props?.class === 'tierStrip');
    assert.equal(walk(strip).filter((v) => v.type === 'b').length, choices.length);
    assert.ok(left + width <= 640);
    const move = { ...down, clientX: left + (choices.indexOf(tier) + 0.5) * width / choices.length, clientY: top + 22 };
    get().onPointerMove(move);
    assert.equal(g.tierPress.hover, tier);
    if (cancel) get().onPointerCancel(move);
    else get().onPointerUp(move);
    get().onClick({ ...ev, detail: tier % 2 }); // Synthetic clicks may have zero detail.
    assert.equal(g.tierPress, null);
  }
  slide(filter, 4);
  assert.equal(filter()['aria-pressed'], false);
  assert.match(filter()['aria-label'], /关 · IV/);
  filter().onClick(ev);
  assert.equal(g.highlightTier, 4);
  for (const tier of [1, 2, 3, 4, 5, 6]) {
    slide(filter, tier);
    assert.equal(g.highlightTier, tier);
    assert.equal(filter()['aria-pressed'], true);
  }
  slide(filter, 1, true);
  assert.equal(g.highlightTier, 6);
  filter().onClick(ev);
  assert.equal(g.highlightTier, 0);
  assert.match(filter()['aria-label'], /关 · VI/);
  assert.deepEqual(sent, []);
  assert.deepEqual(slots(), []);
  assert.match(label('A'), /50/);
  press('C');
  press('Q');
  assert.ok(sandbox.view.recruited);
  assert.ok(walk(tree).some((v) => v.props?.class === 'rb-toast'));
  place(-2, 0, false);
  for (const key of ['S', 'G', 'A']) {
    press(key);
    place(0, 0, false);
  }
  press('A');
  place(-1, 7, false);
  button('A').onPointerDown({ button: 0, currentTarget: button('A'), preventDefault() {} });
  handlers.pointerup({ type: 'pointerup' });
  assert.equal(g.action, 'engineeringBay');
  assert.deepEqual(slots(), []);
  place(-1, 2, true);
  const build = (expected) => {
    const command = sent.pop();
    assert.deepEqual(command, expected);
    host.act(host.players[0], command);
    Object.assign(p, host.players[0]);
    sandbox.ui();
  };
  build({ type: M.C2S_BUILD_TECH, key: 'engineeringBay', col: -2, row: 2 });
  assert.equal(p.funds, 150);
  press('S');
  place(-1, 3, false);
  press('G');
  place(-2, 1, false);
  press('G');
  place(-2, 4, true);
  build({ type: M.C2S_BUILD_TECH, key: 'ghostAcademy', col: -2, row: 4 });
  assert.equal(p.funds, 100);
  press('S');
  place(-1, 7, true);
  build({ type: M.C2S_BUILD_PYLON, col: -1, row: 7 });
  assert.equal(p.funds, 100);
  // A cooling mine must not disable the shared building slot.
  const pick = (key) => buttons().find((b) => b['data-build'] === key);
  const down = (b) => b.onPointerDown({ currentTarget: b, button: 0, pointerId: 42,
    clientX: 4, clientY: 70, preventDefault() {} });
  const release = (clientX = 4, clientY = 70) => handlers.pointerup({ type: 'pointerup', pointerId: 42, clientX, clientY });
  const tap = (b) => { down(b); release(); };
  const drop = () => release(home.originX + 99.5, home.originY + 0.5);
  tap(button('S'));
  assert.equal(g.panel, 'S');
  assert.ok(walk(pick('S').children).some((v) => v.props?.class === 'rb-countdown cooling'));
  assert.ok(walk(pick('bench').children).includes('400 资金'));
  tap(pick('bench'));
  assert.equal(g.panel, '');
  assert.match(label('S'), /观战席.*400/);
  down(button('S'));
  drop();
  assert.deepEqual(sent, []);
  assert.ok(walk(tree).includes('资金不足'));
  p.funds = 9999;
  renderAt(0);
  const originalHit = sandbox.document.elementFromPoint;
  sandbox.document.elementFromPoint = () => ({ closest: (key) => key.includes('.strikeCancel') });
  down(button('S'));
  sandbox.updateDrag({ clientX: 30, clientY: 40 });
  assert.ok(walk(tree).some((v) => v.props?.class === 'strikeCancel'));
  drop();
  assert.equal(g.action, '');
  sandbox.document.elementFromPoint = originalHit;
  for (const key of ['Escape', 'right']) {
    down(button('S'));
    sandbox.updateDrag({ clientX: 30, clientY: 40 });
    if (key === 'Escape') press(key);
    else handlers.pointerdown({ button: 2, preventDefault() {}, stopPropagation() {} });
    drop();
    assert.equal(g.action, '');
  }
  assert.deepEqual(sent, []);
  down(button('S'));
  drop();
  assert.deepEqual(sent.pop(), { type: M.C2S_BUILD_BENCH, col: -1, row: 0 });
  tap(button('S'));
  down(pick('bench'));
  drop();
  assert.deepEqual(sent.pop(), { type: M.C2S_BUILD_BENCH, col: -1, row: 0 });
  tap(button('S'));
  tap(pick('S'));
  assert.match(label('S'), /资源开采站/);
  press('a');
  assert.deepEqual(slots(), ['C', 'U', 'R', 'B', 'M']);
  assert.match(label('C'), /300 \/ 60s/);
  const badge = (key) => walk(button(key).children).find((v) => v.type === 'kbd')?.props.children;
  for (const k of ['C', 'D', 'U', 'R', 'B', 'M']) {
    press(k);
    if (k !== 'D') assert.equal(badge(k), undefined);
  }
  assert.deepEqual(sent, []);
  updateSettings({ rbResearchKeys: { C: 'x' } });
  sandbox.ui();
  assert.equal(badge('C'), 'X');
  press('x');
  assert.deepEqual(sent.pop(), { type: M.C2S_START_UPGRADE, key: 'C' });
  p.queue.C = 600;
  p.cooldowns.tower = 1600;
  renderAt(300);
  for (const key of ['A', 'C', 'Z']) meter(key, 'researching', 30, '50%');
  meter('S', 'cooling', 130, '50%');
  meter('N', 'cooling', 90, '25%');
  press('C');
  press('A');
  assert.deepEqual(slots(), []);
  meter('A', 'researching', 30, '50%');
  button('A').onPointerDown({ button: 0, currentTarget: button('A'), preventDefault() {} });
  assert.deepEqual(slots(), ['C', 'U', 'R', 'B', 'M']);
  p.levels.C = 1;
  delete p.queue.C;
  renderAt(600);
  assert.deepEqual(slots(), ['D', 'U', 'R', 'B', 'M']);
  assert.match(label('D'), /Lv\.0\/6.*120 \/ 35s/);
  press('C');
  press('D');
  assert.equal(badge('D'), 'X');
  press('x');
  assert.deepEqual(sent, [{ type: M.C2S_START_UPGRADE, key: 'D' }]);
  updateSettings({ rbResearchKeys: {} });
  p.queue.D = 950;
  p.queue.R = 1200;
  p.cooldowns.D = 2600;
  renderAt(775);
  meter('A', 'researching', 18, '50%');
  delete p.queue.D;
  p.levels.D = 1;
  renderAt(1050);
  meter('A', 'researching', 15, '75%');
  assert.ok(button('D').disabled);
  press('Escape');
  assert.deepEqual(slots(), []);
  delete p.queue.R;
  renderAt(1775);
  press('A');
  meter('D', 'cooling', 83, '50%');
  assert.match(label('A'), /关闭/);
  const auto = (key) => buttons().find((b) => b['data-auto'] === key);
  assert.ok(!auto('B') && !auto('M'));
  for (const k of ['B', 'M']) {
    assert.match(label(k), /300 \/ 60s/);
    p.queue[k] = 2375;
  }
  renderAt(2075);
  for (const k of ['B', 'M']) {
    meter(k, 'researching', 30, '50%');
    delete p.queue[k];
    p.levels[k] = 1;
  }
  p.funds = 0;
  renderAt(2375);
  sent.length = 0;
  stopped = 0;
  const pod = () => walk(tree).find(v => v.props?.class === 'rb-command-pod');
  assert.equal(pod(), undefined);
  sandbox.confirmedIncome = () => 0;
  sandbox.lanePanel = () => ({});
  const originalConfig = g.c;
  g.c = { ...g.c, lanes: { stop: 15000, standard: true } };
  p.commander = 'faust';
  renderAt(2375);
  assert.ok(pod());
  assert.equal(walk(tree).find(v => v.props?.class === 'bottom').props.children.includes(pod()), true);
  assert.ok(!walk(walk(tree).find(v => v.props?.class === 'rb-dock')).some(v => v.props?.['data-order']));
  delete p.commander;
  g.c = originalConfig;
  renderAt(2375);
  const dock = walk(tree).find((v) => v.props?.class === 'dock-guide');
  const bar = walk(tree).find((v) => v.props?.class === 'rb-dock');
  assert.ok(bar && dock && !walk(bar).includes(dock));
  assert.ok(!walk(tree).some((v) => /rb-brackets|rb-next/.test(v.props?.class)));
  const pills = walk(dock).filter((v) => v.type === 'button').map((v) => v.props);
  const sort = buttons().find((b) => b.class === 'quickSort');
  assert.deepEqual(pills, [filter(), auto('B'), auto('M'), sort]);
  assert.ok(pills.slice(0, 3).every((p) => p.class === 'tierFilter'));
  for (const enabled of [false, true]) {
    p.autoBuy = enabled;
    for (const reserve of rules.BUY_RESERVES) {
      renderAt(2375);
      slide(() => auto('B'), reserve);
      assert.deepEqual(sent.splice(0), [{ type: M.C2S_SET_AUTOMATION, key: 'B', reserve }]);
      p.autoBuyReserve = reserve;
      renderAt(2375);
      assert.equal(auto('B')['aria-pressed'], enabled);
      assert.ok(auto('B')['aria-label'].endsWith(' · ' + reserve));
    }
  }
  slide(() => auto('B'), 400, true);
  assert.equal(sent.length, 0);
  p.autoMerge = 3;
  sort.onClick();
  assert.deepEqual(sent.pop(), { type: M.C2S_QUICK_SORT });
  assert.equal(p.autoBuy, true);
  assert.equal(p.autoMerge, 3);
  const cards = walk(tree).find((v) => v.props?.class === 'cards');
  assert.ok(!walk(cards).some((v) => v.props?.['data-auto']));
  auto('B').onPointerDown(ev);
  auto('B').onClick(ev);
  assert.deepEqual(sent.pop(), { type: M.C2S_SET_AUTOMATION, key: 'B', value: false });
  const merge = () => auto('M');
  for (const enabled of [false, true]) {
    p.autoMergeTier = 2;
    p.autoMerge = enabled ? 2 : 0;
    renderAt(2375);
    for (const tier of [2, 3, 4, 5, 6]) {
      slide(merge, tier);
      assert.deepEqual(sent.pop(), { type: M.C2S_SET_AUTOMATION, key: 'M', tier });
      assert.equal(merge()['aria-pressed'], enabled);
      assert.equal(sent.length, 0);
      p.autoMergeTier = tier;
      if (enabled) p.autoMerge = tier;
      renderAt(2375);
    }
    merge().onClick(ev);
    assert.deepEqual(sent.pop(), { type: M.C2S_SET_AUTOMATION, key: 'M', enabled: !enabled });
  }
  // Finalised dock must still issue the selected unit and merge pair from hotkeys.
  const unitId = Object.values(g.world.defs).find((u) => u.tier === 1 && u.mergeable).id;
  p.plotUnits = [7, 8].map((id, col) => ({ id, col, row: 1, ownerId: p.id, unitId }));
  g.selected = 7;
  g.panel = '';
  renderAt(2400);
  const checkLock = id => assert.deepEqual(sent.splice(0), [{ type: M.C2S_TOGGLE_LOCK_PLOT_UNIT, plotUnitId: id }]);
  const point = { pointerId: 42, clientX: home.originX + 101.5, clientY: home.originY + 1.5 };
  for (const locked of [false, true]) {
    p.plotUnits[1].locked = locked;
    g.selected = 7;
    press('E');
    checkLock(7);
    tap(button('E'));
    checkLock(7);
    g.selected = null;
    if (locked) tap(button('E'));
    else press('E');
    assert.equal(g.action, 'E');
    place(1, 1, true);
    checkLock(8);
    g.selected = 7;
    down(button('E'));
    handlers.pointermove(point);
    assert.equal(pointerLabel.textContent, locked ? '✓ 解锁' : '✓ 锁定');
    release(point.clientX, point.clientY);
    checkLock(8);
  }
  down(button('E'));
  handlers.pointermove(point);
  handlers.contextmenu({ preventDefault() {} });
  release(point.clientX, point.clientY);
  assert.equal(sent.length, 0);
  const oldBenches = p.benches;
  p.benches = [{ col: -1, row: 1 }];
  p.plotUnits[1].col = -1;
  g.selected = 8;
  press('E');
  checkLock(8);
  g.selected = null;
  press('E');
  place(-1, 1, true);
  checkLock(8);
  p.benches = oldBenches;
  p.plotUnits[1].col = 1;
  p.plotUnits[1].locked = false;
  g.selected = null;
  press('E');
  press('Escape');
  assert.equal(g.action, '');
  tap(button('E'));
  handlers.pointerdown({ button: 2, preventDefault() {}, stopPropagation() {} });
  assert.equal(g.action, '');
  g.selected = 7;
  press('Z');
  assert.deepEqual(sent.pop(), { type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: 7 });
  press('W');
  assert.deepEqual(sent.pop(), { type: M.C2S_REQUEST_MERGE, a: 7, b: 8 });
  p.offer = { a: 7, b: 8, tier: 1, options: Object.values(g.world.defs).slice(0, 3).map((d, i) =>
    ({ unitId: d.id, ownedCount: [1, 2, 0][i], triggersChainMerge: i === 0 })) };
  g.mergeChoice = null;
  renderAt(2400);
  const picks = buttons().filter((b) => b.class?.includes('unitPick'));
  assert.equal(picks.length, 3);
  assert.ok(picks.every((b) => b.class === 'unitPick'));
  assert.ok(walk(picks[0].children).includes('已拥有 1 名'));
  assert.ok(walk(picks[1].children).includes('已拥有 2 名'));
  assert.ok(!walk(picks[2].children).some((n) => n.props?.class === 'ownedBadge'));
  assert.ok(picks.every((b) => b['aria-pressed'] === 'false'));
  p.offer = null;
  const fifths = Object.values(g.world.defs).filter((u) => u.tier === 5).slice(0, 4);
  p.plotUnits = fifths.map((v, i) => ({ id: 20 + i, unitId: v.id, row: 0, col: i, ownerId: p.id }));
  renderAt(2401);
  assert.ok(walk(tree).includes('2 合 1'));
  press('W');
  assert.deepEqual(sent.pop(), { type: M.C2S_REQUEST_MERGE, a: 20, b: 21 });
  for (const v of p.plotUnits.slice(1)) v.locked = true;
  renderAt(2402);
  press('W');
  assert.ok(stopped >= 42);
  assert.equal(sent.length, 0);
});

// Drive the actual socket handlers and frame loop with a virtual 60 Hz clock.
const sceneSource = readFileSync(new URL('../public/rb/RbScene3D.js', import.meta.url), 'utf8');
const alphaAt = runInNewContext('(g, frameTime) => ' + sceneSource.match(/const alpha = ([^;]+);/)[1]);

function clockRoom(t, standard, speed) {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  host.teamLimit = standard ? 2 : 3;
  if (standard) host.variant = STANDARD;
  const wire = [];
  for (const slot of standard ? [0, 1, 3, 4] : [0, 1, 2, 3, 4, 5]) {
    const ws = { readyState: 1, send(data) { if (!slot) wire.push(JSON.parse(data)); } };
    host.seats[slot] = { ws, speedAgree: speed === 1.5 };
  }
  host.start(0);
  t.after(() => host.ledger?.close());
  if (!standard) for (const p of host.players) {
    p.plotUnits = [{ id: p.id, ownerId: p.id, unitId: host.pool[1][0].id, col: 0, row: 0 }];
  }
  host.sync(0);
  const replay = wire.at(-1);
  wire.length = 0;
  const field = { addEventListener() {} };
  const client = mount({
    MINE_Y, MINE_RADIUS, confirmedIncome: () => ({}), lanePanel: () => ({}),
    view: { draw: () => true, look() {}, fog: new FogOfWar('BLUE', host.c.map), alliedPlots: [] },
    render() {}, window: { addEventListener() {} },
    document: { body: { dataset: {} }, querySelector: s => s === '#field' ? field : null, getElementById() {} },
  });
  client.performance.now = () => 0;
  client.receive(replay);
  const g = client.game();
  assert.equal(g.speed, speed);
  return { host, wire, client, g };
}

for (const mode of ['标准 2v2', '标准 2v2 决战', '休闲 3v3']) for (const speed of [1, 1.5]) {
  test(mode + ' ' + speed + '× 60Hz 逐帧插值，波包、切点与同种子重放一致', t => {
    const finale = mode.endsWith('决战');
    const { host, wire, client, g } = clockRoom(t, mode.startsWith('标准'), speed);
    const ref = new RbWorld(host.c, host.pool, g.self.id);
    const base = finale ? 14998 : host.next - 20;
    ref.tick = g.tick = g.world.tick = host.tick = base;
    if (host.ledger) host.ledger.through = base;
    const frames = 6 / speed;
    let previous, lastBeat, beats = 0, samples = 0;
    for (let i = 1; i <= frames * 62; i++) {
      const now = i * 1000 / 60;
      client.performance.now = () => now;
      const before = g.world.tick;
      if (i % frames === 0) host.step();
      for (const m of wire.splice(0)) {
        if (m.type === M.S2C_TICK_HEARTBEAT) {
          if (lastBeat != null && lastBeat !== 14999)
            assert.equal(m.tick - lastBeat, host.c.lanes ? 2 : 20);
          lastBeat = m.tick;
          beats++;
        }
        if ([M.S2C_WAVE_SPAWN_PACKET, M.S2C_FINALE].includes(m.type)) ref.enqueue(structuredClone(m));
        client.receive(m);
        assert.equal(g.world.tick, before);
      }
      client.frame(now);
      const tick = g.world.tick;
      assert.ok(tick === before || tick === before + 1);
      if (host.c.lanes) assert.ok(tick <= g.tick);
      if (finale && host.tick === 14999) {
        assert.equal(tick, 14999);
        host.ledger.through = tick;
      }
      if (tick !== before) {
        ref.stepTick();
        assert.equal(g.world.computeHash(), ref.computeHash(), 'tick ' + tick);
      }
      if (tick < base + 2) continue;
      const alpha = alphaAt(g, now);
      assert.ok(alpha >= 0 && alpha <= 1);
      const position = tick + alpha;
      if (previous != null) assert.ok(Math.abs(position - previous - 1 / frames) < 1e-6, 'frame ' + i);
      previous = position;
      samples++;
    }
    assert.ok(beats >= 3 && samples >= 55 * frames);
    assert.equal(g.world.tick, host.tick - 2);
    assert.ok(g.world.all.some(u => u.unitId && !u.kind));
    if (finale) {
      while (g.world.tick < host.tick) g.world.stepTick();
      assert.equal(g.world.computeHash(), host.finalWorld.computeHash());
    }
  });
}

test('同拍收包、双向变速、波包上限与积压预算', t => {
  const { client, g } = clockRoom(t, true, 1);
  let now = 1000;
  client.performance.now = () => now;
  const heartbeat = tick => client.receive({ type: M.S2C_TICK_HEARTBEAT, tick });
  heartbeat(10);
  assert.equal(g.world.tick, 0);
  client.frame(now);
  assert.equal(g.world.tick, 1);
  now += 25;
  const sync = g.sync;
  heartbeat(10);
  client.receive({ type: M.S2C_SELF_ECON_STATE, tick: 10, patch: { funds: 300 } });
  assert.equal(g.sync, sync);
  for (const speed of [1.5, 1]) {
    const alpha = alphaAt(g, now), phase = (now - g.sync) * g.speed;
    assert.ok(alpha > 0 && alpha < 1);
    client.receive({ type: M.S2C_SPEED_STATE, tick: 10, speed });
    assert.ok(Math.abs(alphaAt(g, now) - alpha) < 1e-8);
    assert.ok(Math.abs((now - g.sync) * speed - phase) < 1e-8);
    now += 10;
  }
  client.stepUntil(10);
  const last = g.lastStep;
  now += 500;
  client.frame(now);
  client.stepUntil(11);
  assert.equal(g.world.tick, 10);
  assert.equal(g.lastStep, last);
  heartbeat(50);
  assert.equal(g.world.tick, 10);
  client.frame(now);
  assert.equal(g.world.tick, 14);
});

test('标准房停在 14999 等待部署，不越过波包屏障，也不重置插值', t => {
  const { client, g } = clockRoom(t, true, 1);
  g.tick = 14998;
  g.world.tick = 14996;
  let now = 100;
  client.performance.now = () => now;
  client.receive({ type: M.S2C_TICK_HEARTBEAT, tick: 14999 });
  for (const tick of [14997, 14998, 14999]) {
    client.frame(now);
    assert.equal(g.world.tick, tick);
    now += 1000 / 60;
  }
  const last = g.lastStep;
  client.frame(now + 1000);
  assert.equal(g.world.tick, 14999);
  assert.equal(g.lastStep, last);
  assert.equal(alphaAt(g, now + 1000), 1);
});

test('积压时收到战报仍分片推进至结算拍', t => {
  const { client, g } = clockRoom(t, false, 1);
  const pending = [];
  let now = 0;
  client.Settlement = () => {};
  client.performance.now = () => ++now;
  client.setTimeout = fn => pending.push(fn);
  client.receive({ type: M.S2C_MATCH_END, tick: 50, winner: 'BLUE' });
  assert.equal(g.world.tick, 0);
  pending.shift()();
  assert.ok(g.world.tick > 0 && g.world.tick < 50);
  while (pending.length) pending.shift()();
  assert.equal(g.world.tick, 50);
  assert.ok(!g.catching && g.personal);
});

test('刷新立即挂载战场，分片回放中追加新波次、心跳，最终哈希与从头演算一致', () => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  let replay;
  for (const slot of [0, 3])
    host.seats[slot] = { ws: { readyState: 1, send(s) { if (!slot) replay = JSON.parse(s); } } };
  host.start(0);
  while (host.tick < 420) host.step();
  host.sync(0);
  const frames = [], pending = [], phases = [];
  const view = { draw(g) { frames.push(g.world.tick); return true; }, fog: new FogOfWar('BLUE', c.map) };
  const field = { addEventListener() {} };
  const app = mount({ view, render() {}, window: { addEventListener() {} },
    document: { body: { dataset: {} }, querySelector: (s) => s === '#field' ? field : {}, getElementById() {} } });
  app.setTimeout = (fn) => pending.push(fn);
  let now = 0;
  app.performance.now = () => ++now;
  app.recovery.show = (phase) => phases.push(phase);
  app.receive(replay);
  app.frame(10);
  assert.deepEqual(frames, [0]);
  assert.equal(phases[0], 'replay');
  assert.ok(app.game().catching);
  pending.shift()();
  assert.ok(app.game().world.tick > 0 && app.game().world.tick < 418);
  const initial = replay;
  const pausedAt = app.game().world.tick;
  // Empty waves only affect statistics, which are outside computeHash().
  const unitId = host.pool[1].find((u) => !u.engine).id;
  host.players[0].plotUnits = [{ id: 1, unitId, col: 0, row: 0 }];
  while (host.tick < 460) host.step();
  const wave = host.history.at(-1);
  assert.ok(wave.spawnTick > initial.tick && wave.spawnTick <= host.tick - 2);
  app.receive(wave);
  app.receive({ type: M.S2C_TICK_HEARTBEAT, tick: host.tick });
  assert.equal(app.game().world.tick, pausedAt);
  assert.equal(app.game().goal, host.tick - 2);
  while (pending.length) pending.shift()();
  assert.equal(app.game().catching, false);
  assert.equal(app.game().world.all.filter((u) => u.unitId === unitId).length, 1);
  const reference = new RbWorld(initial.c, initial.pool, initial.self.id);
  for (const packet of host.history) reference.enqueue(packet);
  while (reference.tick < host.tick - 2) reference.stepTick();
  assert.equal(app.game().world.computeHash(), reference.computeHash());

  // An exact local checkpoint should not replay any prior wave.
  const saved = structuredClone(captureWorld(reference));
  app.recovery.local = { saved, c: initial.c, pool: initial.pool };
  host.sync(0, { id: host.matchId, slot: 0, tick: reference.tick });
  assert.equal(replay.after, reference.tick);
  app.receive(replay);
  assert.equal(app.game().world.computeHash(), reference.computeHash());
  assert.equal(pending.length, 0);
});

test('五语覆盖接敌技能、二合一和击破前哨提示', () => {
  const keys = [
    ...['diver', 'shooter', 'vole', 'pack', 'chimera', 'blade', 'beastBlast', 'bomber', 'swordsman', 'eliteSword'].map(k => openingText[k]),
    ...['huang', 'leizi2', 'yato2', 'phenxi', 'haruka'].map(k => recruitText[k].hint),
    '2 合 1', '按 W 或拖拽合成 · 集齐 4 张 V 阶后可 2 合 1', '持有 4 张 V 阶时，消耗选中的 2 张，从 2 名 VI 阶和 1 名 V 阶单位中选择 1 名。', '击破前哨 · 全队每人 +{n} 资金',
  ];
  for (const lang of ['zh-CN', 'zh-TW', 'en', 'ja', 'ko']) {
    const dict = lang === 'zh-CN' ? null : require(`../public/i18n/${lang}.json`);
    for (const key of keys) {
      const localized = dict ? dict[key] : key;
      assert.ok(localized?.trim(), `${lang} ${key}`);
      assert.deepEqual(localized.match(/{\w+}/g), key.match(/{\w+}/g));
    }
  }
});

test('各阶 rb_op 干员在五语图鉴均展示本地化技能名和完整说明', () => {
  const previous = getLang();
  const operators = units.filter((u) => u.id.startsWith('rb_op_'));
  assert.equal(operators.length, 29);
  assert.deepEqual(operators.filter((d) => d.name === '艾雅法拉').map((d) => d.tier), [4]);
  try {
    for (const lang of [DEFAULT_LANG, 'zh-TW', 'en', 'ja', 'ko']) {
      const dict = lang === DEFAULT_LANG ? null : require(`../public/i18n/${lang}.json`);
      if (dict) setMessages(lang, dict);
      setLang(lang);
      assert.equal(getLang(), lang);
      for (const unit of operators) {
        const s = unit.casting, label = lang + ' ' + unit.id;
        const keys = [unit.name, s.name];
        if (s.hint && !['veil', 'oni', 'dawn'].includes(s.type)) keys.push(s.hint);
        if (dict) for (const key of keys) assert.ok(dict[key]?.trim(), label + ' ' + key);
        const text = guideDescription(unit);
        const prefix = t(s.name) + ' · ';
        assert.ok(text.startsWith(prefix) && text.slice(prefix.length).trim(), label);
        assert.notEqual(text.slice(prefix.length), t('常规攻击'), label);
        assert.doesNotMatch(text, /rb_op_|\?{2}|undefined|NaN|\{\w+\}/, label);
      }
    }
  } finally {
    setLang(previous);
  }
});

test('系统 reduce 下基地击破仍播放特写与 680ms 转场，游戏开关可跳过', async () => {
  const saved = settingsStore.get();
  const sandbox = mount({
    view: { x: 0, z: 0, span: 17, bridge: { data: new Map() }, draw: () => true },
    window: { addEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {} }) },
    document: { body: { dataset: {} }, querySelector: s => s === '#field' ? { addEventListener() {} } : null },
    prepareReport() {}, startEnding, endingFrame,
  });
  sandbox.ui = () => {};
  const g = sandbox.game();
  const end = () => {
    Object.assign(g, { mode: 'game', c, self: { side: 'BLUE' }, world: { tick: 50, events: [] },
      winner: null, personal: false, finalTick: 1000 });
    sandbox.receive({ type: M.S2C_MATCH_END, tick: 50, winner: 'BLUE' });
  };
  try {
    end();
    assert.equal(g.ending.subject.kind, 'boss');
    assert.equal(g.ending.subject.side, 'RED');
    let duration;
    g.ending.shade = { animate(_, timing) {
      duration = timing.duration;
      return { finished: Promise.resolve() };
    } };
    sandbox.frame(2000);
    sandbox.frame(3100);
    assert.equal(duration, 680);
    assert.equal(g.personal, false);
    await Promise.resolve();
    assert.equal(g.personal, true);
    end();
    updateSettings({ rbReduceMotion: true });
    assert.equal(g.ending, null);
    assert.equal(g.personal, true);
    end();
    assert.equal(g.ending, null);
    assert.equal(g.personal, true);
  } finally {
    updateSettings(saved);
  }
});

test('设置分类、搜索、骨骼指针和主音量持久化', async () => {
  const src = readFileSync(new URL('../public/rb/RbSettings.js', import.meta.url), 'utf8');
  const env = {
    N_, t, html: require('htm').bind(require('preact').h), Modal() {}, SettingsBrowser() {},
    useStore: settingsStore.get, settingsStore, researchSlots,
  };
  runInNewContext(src.slice(src.indexOf('const categories')).replace('export function', 'function'), env);
  const current = env.RbSettings({}).props.children.props;
  assert.ok(!current.categories.some(c => c.id === 'hotkeys'));
  assert.ok(!current.entries.some(e => e.category === 'hotkeys'));
  const { categories, entries } = env.RbSettings({ legacyResearch: true }).props.children.props;
  assert.deepEqual(Array.from(categories, (c) => c.micro), ['INTERFACE', 'GRAPHICS', 'AUDIO', 'HOTKEYS']);
  const group = (category) => Array.from(entries).filter((e) => e.category === category).map((e) => e.id);
  assert.deepEqual(group('interface'), ['language', 'textSize', 'rbCursor', 'rbLeftPan', 'ammoEnergyCount']);
  assert.deepEqual(group('graphics'), ['quality', 'rbReduceMotion', 'rbLighting', 'rbUnitShadows', 'rbFxQuality', 'rbAutoFx', 'skillFx', 'glowFx', 'rbPriorityField', 'footprints']);
  assert.deepEqual(group('audio'), ['rbMaster', 'bgm', 'sfx', 'muted']);
  assert.ok(group('hotkeys').includes('researchReset'));
  const { matchesSetting } = await import('../public/js/ui/settingsSearch.js');
  assert.ok(matchesSetting(categories[1].label + ' ' + categories[1].micro + ' 战场光照', 'graphics 光照'));
  const old = globalThis.localStorage, saved = settingsStore.get(), store = new Map();
  globalThis.localStorage = { setItem(k, v) { store.set(k, v); }, getItem(k) { return store.get(k); } };
  try {
    assert.equal(saved.rbCursor, true);
    assert.equal(saved.rbLeftPan, true);
    assert.equal(saved.rbReduceMotion, false);
    assert.equal(saved.rbPriorityField, true);
    updateSettings({ rbPriorityField: false });
    updateSettings({ rbReduceMotion: 'false' });
    assert.equal(settingsStore.get().rbReduceMotion, false);
    updateSettings({ rbCursor: false, rbLeftPan: false, rbMaster: 0.35, rbReduceMotion: true });
    const fresh = (await import('../public/js/ui/settingsStore.js?reload')).settingsStore.get();
    assert.equal(fresh.rbCursor, false);
    assert.equal(fresh.rbLeftPan, false);
    assert.equal(fresh.rbMaster, .35);
    assert.equal(fresh.rbReduceMotion, true);
    assert.equal(fresh.rbPriorityField, false);
  } finally {
    updateSettings(saved);
    if (old === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = old;
  }
});

test('commander pod separates shared cooldown, SP thresholds and ceasefire', () => {
  const { commandDock } = mount({
    view: {}, window: { addEventListener() {} },
    document: { body: { dataset: {} }, querySelector() { return { addEventListener() {} }; }, getElementById() {} },
  });
  const self = { commander: 'faust', calibration: { waves: 2 } };
  const g = { self, world: { tick: 158 }, c: { lanes: { stop: 2000 } } };
  const nodes = () => walk(commandDock(g));
  const orders = () => nodes().filter(v => v.props?.['data-order']);
  const label = v => walk(v).filter(x => typeof x !== 'object').join('');
  const track = nodes().find(v => v.props?.role === 'progressbar').props;
  assert.equal(track['aria-valuemin'], '0');
  assert.equal(track['aria-valuemax'], '100');
  assert.equal(track['aria-valuenow'], 20);
  assert.equal(track.children[0].props.style.transform, 'scaleX(' + (20 + 8 / 15) / 100 + ')');
  const marks = () => nodes().filter(v => v.props?.style?.left).map(v => v.props.style.left).join();
  assert.equal(marks(), '20%,30%');
  assert.match(label(commandDock(g)), /20\/100 SP/);
  assert.match(label(orders()[0]), /D.*20 SP已就绪/);
  assert.match(label(orders()[1]), /F.*×2.*30 SP$/);
  assert.ok(!walk(orders()[1]).some(v => v.type === 'span'));
  assert.equal(orders()[0].props.disabled, false);
  assert.equal(orders()[1].props.disabled, true);
  self.energy = { tick: 150, sp: 0 };
  assert.ok(orders().every(v => v.props.disabled && label(v).endsWith('9.2s')));
  self.commander = 'closure';
  assert.equal(marks(), '40%');
  assert.equal(orders().length, 1);
  self.wildcard = { id: 88 };
  assert.match(label(commandDock(g)), /战术点被动×1/);
  self.wildcard = null;
  assert.match(label(commandDock(g)), /战术点被动已消耗/);
  self.commander = 'frost';
  assert.equal(marks(), '30%,80%');
  g.world.tick = 1981;
  assert.equal(nodes().find(v => v.props?.role === 'progressbar').props['aria-valuenow'], 100);
  assert.ok(orders().every(v => v.props.disabled && label(v).endsWith('停火')));
  g.world.finale = {};
  assert.equal(commandDock(g), null);
});

test('已结束重连无需创建 Three 场景，直达全员战报，后续帧不重开资源面板', t => {
  const host = new WaveSyncHost({ ...c, legacyCasual: true }, units, 506);
  t.after(() => host.ledger?.close());
  let replay, tree;
  for (const slot of [0,3])
    host.seats[slot] = { ws:{ readyState:1, send(s) { if (!slot) replay = JSON.parse(s); } } };
  host.start(0);
  host.sync(0);
  const field = { addEventListener() {} };
  function Settlement() {}
  const sent = [];
  const socket = { readyState: 1, send(data) { sent.push(JSON.parse(data).type); } };
  const sandbox = mount({ view:null, Settlement, socket, render(vnode) { tree = vnode; },
    window:{ addEventListener() {} }, document:{ body:{ dataset:{} },
      querySelector:s => s === '#field' ? field : {}, getElementById() {} } });
  let closes = 0;
  sandbox.recovery.stage = 'sync';
  sandbox.recovery.show = phase => assert.fail(phase);
  sandbox.recovery.close = () => closes++;
  sandbox.receive({ ...replay, winner:'BLUE' });
  sandbox.frame(20);
  const report = walk(tree).find(node => node.type === Settlement);
  assert.ok(report && !report.props.personal);
  assert.ok(field.hidden && !field.inert);
  assert.equal(closes, 1);
  report.props.returnRoom();
  report.props.returnRoom();
  assert.deepEqual(sent, [M.C2S_RETURN_ROOM]);
  sandbox.receive({ ...replay, winner:'BLUE' });
  assert.deepEqual(sent, [M.C2S_RETURN_ROOM, M.C2S_RETURN_ROOM]);
});
