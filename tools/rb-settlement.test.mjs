import * as meters from '../public/rb/meter.js';
import { COMMANDERS } from '../shared/rb_commanders.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { captureWorld, recoverWorld } from '../server/sim_rb/checkpoint.js';
import { RbWorld } from '../server/sim_rb/RbWorld.js';
import { inheritCredit, recordLoss, recordHeal } from '../server/sim_rb/combatStats.js';
import { seatFace, seatProfile } from '../shared/rb_profile.js';
import { t } from '../shared/i18n.js';
import * as data from '../public/rb/settlementData.js';
import { startEnding, endingFrame } from '../public/rb/endSequence.js';
import { ranks, rank } from '../public/rb/records.js';
import { createInstall, isAppleMobile } from '../public/rb/pwa.js';
import { fineDesktop, installCursor } from '../public/rb/cursor.js';

const require = createRequire(import.meta.url);
const c = require('../data/rb_config.json');
const pool = require('../data/rb_units_all.json');
const source = { ownerId: 4, side: 'RED', unitId: 'rb_op_yu' };

test('对手召唤物四类实际扣血与主基地分桶跨断点，过量伤害、元素积累与前哨不虚增', () => {
  const w = new RbWorld(c, pool, 1);
  const boss = w.all.find((v) => v.kind === 'boss' && v.side === 'BLUE');
  const shot = inheritCredit({ id: 99 }, source);
  w.attacks.push(shot);
  const hit = (target, effect, n, type) => {
    const hp = target.hp;
    target.hp -= n;
    recordLoss(target, hp, effect, type);
  };
  hit(boss, shot, 11, 'PHYSICAL');
  hit(boss, shot, 22, 'ARTS');
  w.stats.element(source, 'burn', 80);
  const saved = structuredClone(captureWorld(w));
  const restored = recoverWorld(c, pool, 1, saved);
  for (const world of [w, restored]) {
    const [effect] = world.attacks;
    hit(world.all.find((v) => v.id === boss.id), effect, 33, 'TRUE');
    const outpost = world.all.find((v) => v.kind === 'outpost' && v.side === 'BLUE');
    outpost.hp = 44;
    hit(outpost, effect, 9000, 'ELEMENT');
    recordHeal(world.all.find((v) => v.side === 'RED'), 99, effect);
    const [player] = world.stats.snapshot();
    assert.equal(player.ownerId, 4);
    assert.equal(player.units.length, 1);
    for (const r of [player, player.units[0]]) {
      assert.equal(r.damage, 110);
      assert.equal(r.healing, 99);
      assert.equal(r.bossDamage, 66);
      assert.deepEqual(r.types, { PHYSICAL: 11, ARTS: 22, TRUE: 33, ELEMENT: 44 });
    }
  }
  assert.deepEqual(w.stats.snapshot(), restored.stats.snapshot());
  assert.equal(w.computeHash(), restored.computeHash());
});

function fixture(n) {
  const world = new RbWorld(c, pool, 1);
  const participants = Array.from({ length: 6 }, (_, slot) => slot % 3 >= n ? null : {
    ...seatProfile({ name: 'P' + slot }), slot, id: slot + 1, side: slot < 3 ? 'BLUE' : 'RED',
    isBot: slot % 3 !== 0, units: ['rb_op_yu', 'rb_op_amgoat'],
  });
  world.stats.damage(source, 240, 'ARTS', 'boss');
  world.stats.heal(source, 120);
  return { participants, slot: 0, world, c: { ...c, rules: { mode: n + 'v' + n } },
    returns: { total: 2, returned: 1 }, settlement: { tick: 1200, winner: 'BLUE' } };
}

test('决战仅追加权威分桶一次，保留零输出兵种和常规治疗', () => {
  const g = fixture(1);
  const stats = g.world.stats;
  stats.regular = stats.snapshot();
  stats.damage(source, 900, 'TRUE');
  const final = new RbWorld(c, pool);
  final.stats.damage(source, 60, 'ELEMENT');
  g.finalStats = JSON.parse(JSON.stringify(final.stats.snapshot()));
  for (let i = 0; i < 2; i++) {
    const report = data.settlementData(g);
    const p = report.players[1];
    assert.equal(report.finalLabel, '决战伤害');
    assert.deepEqual(report.teams.map((team) => team.finalDamage), [0, 60]);
    assert.equal(p.finalDamage, 60);
    assert.deepEqual(p.units.map((u) => u.finalDamage), [60, 0]);
    assert.match(data.battleReport(report), /决战伤害 · 蓝方阵营 0  vs  红方阵营 60/);
    assert.equal(p.damage, 300);
    assert.equal(p.units.length, 2);
    assert.equal(p.units[0].dps, '2.5');
    assert.equal(p.units[0].hps, '1.0');
    assert.equal(p.share, '100.0%');
    assert.equal(p.top.tier, 6);
  }
});

test('兵种明细按席位合并常规和决战承伤与治疗，切换决战不重复计算预测值', () => {
  const g = fixture(1);
  const { stats } = g.world;
  const target = { ...source, hp: 80 };
  stats.observe(target);
  recordLoss(target, 100, { side: 'BLUE', kind: 'boss' }, 'TRUE');
  stats.regular = stats.snapshot();
  target.hp = 0;
  recordLoss(target, 80, { side: 'BLUE' }, 'TRUE');
  assert.equal(stats.regular[0].takenTypes.TRUE, 20);
  const final = new RbWorld(c, pool);
  const parent = { ...source, hp: 60 };
  final.stats.observe(parent);
  const child = inheritCredit({ side: 'RED', minion: true, hp: -10 }, parent);
  recordLoss(child, 40, { side: 'BLUE' }, 'ARTS');
  final.stats.heal(source, 70);
  g.finalStats = JSON.parse(JSON.stringify(final.stats.snapshot()));
  g.world.finale = { start: g.settlement.tick - 99 };
  const p = data.settlementData(g).players[1];
  for (const row of [p, p.units[0]]) {
    assert.deepEqual([row.taken, row.summonTaken, row.healing], [60, 40, 190]);
    assert.deepEqual(row.takenTypes, { PHYSICAL: 0, ARTS: 40, TRUE: 20, ELEMENT: 0 });
    assert.deepEqual([row.finale.taken, row.finale.healing, row.finale.dtps, row.finale.hps], [40, 70, '4.0', '7.0']);
  }
  assert.equal(p.units[1].finale, null);
  assert.equal(data.settlementData(g).me.taken, 0);
});

test('常规击破仅统计最后一波，断点恢复后不纳入后续预测伤害', () => {
  const g = fixture(1);
  const { world: w } = g;
  w.stats.beginWave(1);
  w.stats.damage(source, 35, 'TRUE');
  const boss = w.all.find((v) => v.kind === 'boss' && v.side === 'BLUE');
  boss.dead = true;
  boss.hp = 0;
  w.stepTick();
  g.settlement = { tick: w.tick, winner: 'RED' };
  w.stats.damage(source, 900, 'ARTS');
  g.world = recoverWorld(c, pool, 1, structuredClone(captureWorld(w)));
  const report = data.settlementData(g);
  const p = report.players[1];
  assert.equal(report.finalLabel, '末波伤害');
  assert.equal(p.damage, 275);
  assert.equal(p.finalDamage, 35);
  assert.equal(p.units[0].finalDamage, 35);
  assert.equal(report.teams[1].finalDamage, 35);
  assert.match(data.battleReport(report), /末波伤害 · 蓝方阵营 0  vs  红方阵营 35/);
});

function nodes(v) {
  if (Array.isArray(v)) return v.flatMap(nodes);
  return v?.props ? [v, ...nodes(v.props.children)] : [];
}
for (const n of [1, 2, 3]) test(n + 'V' + n + ' 立绘、表格、抽屉、复制战报和胜负积分', async () => {
  const game = fixture(n);
  game.world.stats.damage({ ...source, unitId: 'rb_op_amgoat' }, 80, 'TRUE');
  const src = readFileSync(new URL('../public/rb/Settlement.js', import.meta.url), 'utf8');
  let i = 0, copied, toast;
  const states = [];
  const env = { ...data, ...meters, COMMANDERS, RightDrawer() {},
    rememberDrawer: (node, scroll, slot) => ({ slot }), rank, ranks, t, seatFace, Icon() {}, useEffect() {}, useLayoutEffect() {}, sessionStorage: {}, useRef: () => ({}),
    html: require('htm').bind(require('preact').h),
    copyText: async (value) => { copied = value; return true; },
    useState(value) {
      const k = i++;
      if (!(k in states)) states[k] = typeof value === 'function' ? value() : value;
      return [states[k], (v) => { states[k] = v; }];
    },
  };
  runInNewContext(src.slice(src.indexOf('function legend')).replace('export function', 'function'), env);
  let personal = true;
  const render = () => {
    i = 0;
    return nodes(env.Settlement({ game, room: 'ABC123', personal, onPersonal: (v) => { personal = v; }, toast: (v) => { toast = v; } }));
  };
  const button = (name) => render().find((v) => v.type === 'button' && [v.props.children].flat().includes(name));
  const mine = () => render().find((v) => v.type === env.PersonalReport);
  const showTeam = () => {
    assert.ok(button('返回房间'));
    assert.ok(!nodes(env.PersonalReport(mine().props)).some(v => v.type === 'footer'));
    render().find(v => v.props.class === 'personal-next').props.onClick();
    assert.ok(button('返回房间'));
  };
  assert.equal(mine().props.report.me.delta, '+1');
  showTeam();
  assert.equal(personal, false);
  button('个人战报').props.onClick();
  assert.equal(mine().props.report.me.name, 'P0');
  showTeam();
  const cards = render().filter((v) => v.props.class === 'settle-card');
  assert.equal(cards.length, 2 * n);
  cards[0].props.onClick({ currentTarget: {} });
  const drawer = () => render().find((v) => v.type === env.Drawer);
  assert.equal(nodes(env.Drawer(drawer().props)).filter((v) => v.type === 'article').length, 2);
  if (n === 1) {
    const final = new RbWorld(c, pool);
    const unit = { unitId: 'rb_op_amgoat', ownerId: 1, side: 'BLUE', hp: 50 };
    final.stats.observe(unit);
    recordLoss(unit, 100, source, 'TRUE');
    final.stats.heal(unit, 30);
    const finaleGame = fixture(1);
    finaleGame.world.stats.regular = finaleGame.world.stats.snapshot();
    finaleGame.finalStats = final.stats.snapshot();
    const p = data.settlementData(finaleGame).me;
    const panel = () => nodes(env.Drawer({ ...drawer().props, p }));
    const switchTo = name => panel().find(v => v.type === 'button' && v.props.children === name).props.onClick();
    switchTo('决战波次');
    switchTo('承伤');
    assert.equal(panel().find(v => v.type === 'article').key, 'rb_op_amgoat');
    assert.ok(panel().some(v => v.props.title?.includes('真实 50')));
    switchTo('治疗');
    assert.ok(panel().some(v => v.props.title?.includes('治疗 30')));
    switchTo('本局累计');
    switchTo('伤害');
  }
  render().find(v => v.type === env.RightDrawer).props.close();
  button('详细数据').props.onClick();
  const rows = render().filter((v) => v.type === 'tr').slice(1);
  assert.equal(rows.length, 2 * n);
  assert.ok(render().some((v) => v.type === 'th' && v.props.children === '末波伤害'));
  rows.at(-1).props.onClick({ currentTarget: {} });
  assert.equal(drawer().props.p.slot, n + 2);
  if (n === 1) {
    const rows = nodes(env.Drawer(drawer().props));
    assert.ok(!rows.some(v => v.props.children === '决战波次'));
    const faces = rows.filter((v) => v.type === 'img' && v.props.loading === 'lazy');
    assert.equal(faces.length, 2);
    assert.ok(faces.every((v) => v.props.src.startsWith('/assets/char/avatar/')));
    const bars = rows.filter((v) => v.props.class === 'settle-mix settle-share');
    const widths = bars.map((v) => nodes(v.props.children).reduce((n, i) => n + 100 * Number(i.props.style.transform.match(/scaleX\(([^)]+)\)/)[1]), 0));
    assert.equal(widths[0], 100);
    assert.ok(Math.abs(widths[1] - 100 / 3) < 1e-6);
    assert.match(bars[0].props.title, /^75.0%/);
    assert.match(bars[1].props.title, /^25.0%/);
  }
  render().find(v => v.type === env.RightDrawer).props.close();
  await button('复制战报').props.onClick();
  assert.match(copied, /作战胜利 · 假想敌：械 击破 · 奖杯变动 \+1/);
  assert.match(copied, /末波伤害 · 蓝方阵营 0  vs  红方阵营 320/);
  assert.ok(copied.split('\n')[0].includes('休闲 ' + n + 'V' + n));
  assert.equal(toast, '战报已复制');
  game.settlement.winner = 'RED';
  await button('复制战报').props.onClick();
  assert.match(copied, /防线失守 · 假想敌：胄 失守 · 奖杯变动 0/);
  assert.doesNotMatch(copied, /ABC123/);
  button('个人战报').props.onClick();
  assert.equal(mine().props.report.me.delta, '0');
});

function device(userAgent, flags = []) {
  const events = {};
  return { events, navigator: { userAgent }, matchMedia: (q) => ({ matches: flags.includes(q) }),
    addEventListener(k, f) { events[k] = f; } };
}
test('PC 指针随根字号、窗口和 DPR 重绘，保持图集热点对齐', async () => {
  const win = device('Win64', ['(pointer: fine)']);
  const classList = { add() {}, toggle() {} };
  const root = { classList, matches: () => false, appendChild() {}, addEventListener() {} };
  const canvas = { classList, style: {}, dataset: {}, setAttribute() {}, addEventListener() {},
    getContext: () => ({ clearRect() {}, drawImage() {} }) };
  let image, draw, fontSize;
  win.document = { documentElement: root, createElement: () => canvas, addEventListener: win.addEventListener };
  win.Image = class { constructor() { image = this; this.naturalWidth = 1661; this.naturalHeight = 172; } };
  win.getComputedStyle = () => ({ fontSize });
  win.requestAnimationFrame = (callback) => { draw = callback; return 1; };
  installCursor(win, { get: () => ({ rbCursor: true }), subscribe() {} });
  await image.onload();
  win.events.pointermove({ pointerType: 'mouse', clientX: 100, clientY: 200, target: {} });
  for (const [width, height, rem, dpr, w, h, hot] of [
    [1920, 1080, '100px', 1, 42, 48, 6],
    [2560, 1440, '133.333px', 1, 56, 64, 8],
    [3840, 2160, '', 1, 84, 96, 12],
    [3840, 2160, '150px', 2, 126, 144, 9]
  ]) {
    Object.assign(win, { innerWidth: width, innerHeight: height, devicePixelRatio: dpr });
    fontSize = rem;
    win.events.resize();
    draw(0);
    draw = null;
    assert.deepEqual([canvas.width, canvas.height], [w, h]);
    assert.equal(canvas.style.height, h / dpr + 'px');
    assert.equal(canvas.style.transform, `translate3d(${100 - hot}px,${200 - hot}px,0)`);
  }
});

test('Safari 手动引导、独立模式和 PC 隐藏，Android 只消费一次原生安装事件', async () => {
  const safari = device('iPhone Mobile Safari');
  assert.ok(isAppleMobile(safari.navigator));
  const helper = createInstall(safari);
  let guided = 0, prompts = 0;
  const guide = () => guided++;
  await helper.request(guide);
  assert.equal(guided, 1);
  safari.navigator.standalone = true;
  assert.ok(!helper.visible());
  for (const mode of ['standalone', 'fullscreen'])
    assert.equal(createInstall(device('Android', ['(display-mode: ' + mode + ')'])).visible(), false);
  const desktop = device('Win64', ['(pointer: fine)']);
  assert.equal(createInstall(desktop).visible(), false);
  assert.equal(fineDesktop(desktop), true);
  assert.equal(fineDesktop(device('iPhone', ['(pointer: fine)'])), false);
  assert.equal(fineDesktop(device('Win64', ['(pointer: coarse)'])), false);
  const android = device('Android');
  const install = createInstall(android);
  assert.ok(install.visible());
  android.events.beforeinstallprompt({ preventDefault() {}, prompt() { prompts++; return { outcome: 'dismissed' }; } });
  await install.request(guide);
  assert.equal(prompts, 1);
  assert.equal(guided, 1);
  await install.request(guide);
  assert.equal(guided, 2);
  android.events.appinstalled();
  assert.equal(install.visible(), false);
});

test('确认胜负后从当前机位飞向失守方，抵达后才播放对应退场，资源缺失也能转场', () => {
  const skins = require('../data/rb_units_report.json').structureSkins;
  for (const side of ['BLUE', 'RED']) {
    const skin = skins[side];
    const bridge = { data: new Map(), requestModel: (key) => assert.equal(key, skin.skel) };
    const game = { ...fixture(1), skins, winner: side === 'BLUE' ? 'RED' : 'BLUE' };
    const scene = { bridge, x: 3, z: 5, viewHeight: 17 };
    const end = startEnding(game, scene, 0);
    assert.deepEqual(endingFrame(end, bridge, 0).camera, { x: 3, z: 5, span: 17, height: 17 });
    const half = endingFrame(end, bridge, end.arrival / 2);
    assert.equal(half.hud, 0);
    assert.ok(half.pan > 0 && half.pan < 1 && !half.pose);
    assert.ok(!endingFrame(end, bridge, end.arrival).pose);
    bridge.data.set(skin.skel, { animations: [{ name: skin.dieClip, duration: 2 }] });
    const landed = endingFrame(end, bridge, end.arrival + 100);
    assert.equal(landed.camera.x, c.structuresBlue.boss.position[0] * (side === 'BLUE' ? 1 : -1));
    assert.equal(landed.pose.clip, skin.dieClip);
    assert.equal(landed.pose.seconds, 0);
    assert.equal(endingFrame(end, bridge, end.exit + 2500).finished, true);
    bridge.data.clear();
    const fallback = startEnding(game, scene, 0);
    endingFrame(fallback, bridge, fallback.arrival + 600);
    assert.equal(endingFrame(fallback, bridge, fallback.arrival + 2000).finished, true);
  }
});

test('决战近景慢放最后倒下的败方单位，僵局远景不虚构阵亡', () => {
  const game = { ...fixture(1), winner: 'BLUE', finalStats: [] };
  const bridge = { requestModel() {}, data: new Map([['rig', { animations: [{ name: 'Die', duration: 0.5 }] }]]) };
  const scene = { bridge, x: 2, z: 1, viewHeight: 22 };
  const draw = startEnding(game, scene, 0);
  assert.equal(draw.subject, null);
  assert.equal(endingFrame(draw, bridge, draw.arrival).camera.height, 22);
  game.world.lastFallen = { side: 'RED', x: 4, y: -1, skel: 'rig', visualHeight: 1.7 };
  const end = startEnding(game, scene, 0);
  const frame = endingFrame(end, bridge, end.arrival);
  assert.equal(frame.camera.x, 4);
  assert.ok(frame.camera.height < 4);
  assert.equal(frame.pose.clip, 'Die');
  assert.ok(endingFrame(end, bridge, end.exit + 500).pose.seconds < 0.5);
  assert.equal(endingFrame(end, bridge, end.exit + 2000).finished, true);
});
