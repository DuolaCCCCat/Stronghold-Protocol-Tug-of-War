import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { h } from 'preact';
import htm from 'htm';
import { COMMANDERS, commandPower } from '../shared/rb_commanders.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';

const ui = { html: htm.bind(h), COMMANDERS, commandPower, M, performance: { now: () => 10 }, t: (key, vars) => key.replace('{name}', vars?.name),
  seatFace: () => '', seatName: () => '' };
for (const file of ['CommanderAvatar', 'Orbits', 'Briefing']) {
  const source = readFileSync(new URL('../public/rb/' + file + '.js', import.meta.url), 'utf8');
  runInNewContext(source.replace(/^import .*$/gm, '').replaceAll('export ', ''), ui);
}

ui.face = ui.commanderAvatar;

test('没有指挥官裁切图时依次使用已配置头像与策略编号占位', () => {
  for (const id of ['faust', 'frost', 'patriot', 'doctor']) {
    const spec = COMMANDERS[id];
    const { src, onError } = nodes(ui.face(spec, { portraitOnly: true })).find(node => node.type === 'img').props;
    assert.equal(src, '/assets/local/rb/commanders/' + id + '.png');
    const img = { src, getAttribute() { return this.src; }, parentElement: { dataset: {} } };
    onError({ currentTarget: img });
    if (id !== 'doctor') {
      assert.equal(img.src, spec.fallbackFace);
      assert.match(img.src, /^\/assets\/local\/rb\/faces\/enemy_/);
      onError({ currentTarget: img });
    }
    assert.equal(img.hidden, true);
    assert.match(img.parentElement.dataset.missing, /^S0[1-8]$/);
  }
});

function fixture() {
  const sent = [];
  const g = { mode:'briefing', stage:'pick', matchId:'m', slot:0, seconds:1, endAt:11,
    players:[0,1,2].map(slot => ({ slot, side:slot === 2 ? 'RED' : 'BLUE' })), picks:[] };
  let current = g;
  const render = () => nodes(ui.choose(g, (...args) => !!sent.push(JSON.stringify(args)), () => {}, () => current));
  const lock = () => render().find(n => n.props.class?.includes('bf-lock'));
  const portrait = id => render().find(n => n.props['data-commander'] === id);
  return { g, sent, lock, portrait, render, replace: () => { current = { ...g }; } };
}

test('preview cannot send PICK, explicit choice sends once and only picks locks', () => {
  const { g, sent, lock, portrait } = fixture();
  assert.equal(lock(), undefined);
  assert.deepEqual(sent, []);
  for (const id of Object.keys(COMMANDERS)) assert.equal(portrait(id).props['aria-pressed'], false);
  assert.equal(text(portrait('faust')), '');
  portrait('doctor').props.onClick();
  assert.equal(text(lock()), '确认 · 博士');
  assert.equal(portrait('doctor').props['aria-pressed'], true);
  const click = lock().props.onClick;
  g.review = true;
  click();
  assert.equal(sent.length, 0);
  g.review = false;
  click();
  click();
  assert.deepEqual(sent, [JSON.stringify([M.C2S_PICK_COMMANDER, {matchId:'m',id:'doctor'}])]);
  assert.ok(lock().props.disabled);
  assert.notEqual(text(lock()), '已确认');
  g.picks[0] = 'w';
  assert.equal(text(lock()), '已确认');
  assert.equal(portrait('w').props['aria-pressed'], true);
});

test('event guard rejects stale snapshots, conflicts, inherited IDs and exact deadline', () => {
  for (const change of [f => f.replace(), f => f.g.matchId++, f => f.g.slot++, f => f.g.stage = 'load',
    f => f.g.endAt = 10, f => f.g.picks[0] = 'w', f => f.g.picks[1] = 'doctor',
    f => f.g.briefChoice.id = '__proto__']) {
    const f = fixture();
    f.portrait('doctor').props.onClick();
    const click = f.lock().props.onClick;
    change(f);
    click();
    assert.deepEqual(f.sent, []);
  }
});

function nodes(tree) {
  return [tree, ...[tree.props.children].flat(Infinity).filter(v => v?.props).flatMap(nodes)];
}
function text(tree) {
  return [tree.props.children].flat(Infinity).map(v => v?.props ? text(v) :
    typeof v === 'string' || typeof v === 'number' ? v : '').join('').trim();
}

test('briefing uses strategy wording and omits room mode', () => {
  const { render, g } = fixture();
  assert.match(text(render()[0]), /策略\s*\/ 8请选择一项策略（倒计时结束后自动分配）/);
  g.conflict = true;
  assert.match(text(render()[0]), /队友已选择该策略/);
  assert.doesNotMatch(text(render()[0]), /指挥官|标准 2V2/);
});

test('strategy portraits expose names without captions and show selection state', () => {
  const players = [0, 1].map(slot => ({ slot, side: 'BLUE' }));
  const tree = ui.choose({ players, slot: 0, seconds: 10, picks: ['faust', 'frost'] });
  const buttons = nodes(tree).filter(v => v.props['data-commander']);
  assert.equal(buttons.length, Object.keys(COMMANDERS).length);
  for (const button of buttons) {
    const { name } = COMMANDERS[button.props['data-commander']];
    assert.equal(button.props['aria-label'], name);
    assert.equal(button.props.title, name);
    assert.equal(text(button), '');
    assert.equal(nodes(button).filter(n => n.type === 'img').length, 1);
  }
  assert.equal(buttons[0].props['aria-description'], '已确认');
  assert.equal(buttons[1].props['aria-description'], '队友已选');
  assert.equal(text(nodes(tree).find(n => n.props.class === 'bf-roster')), '');
});

test('skill summaries show only the opening and maximum values', () => {
  assert.equal(text(ui.strength('arrow')), '物理伤害 800 → 2100');
  assert.equal(text(ui.strength('pay')), '资金 +80 → +120');
  assert.equal(ui.strength('aim'), null);
});

test('同阶段保留选择，冲突撤回，换局、换席及重入清空，发送失败可重试', () => {
  const { g, portrait, lock } = fixture();
  const msg = { stage:'pick', slot:0, matchId:'m', picks:[null,null,'doctor'], remaining:1000 };
  portrait('doctor').props.onClick();
  assert.equal(ui.syncBriefing(g, msg), g);
  assert.equal(lock().props.disabled, false);
  for (const m of [{ matchId:'n' }, { slot:1 }, { stage:'preview' }]) {
    const next = ui.syncBriefing(g, { ...msg, ...m });
    assert.equal(ui.syncBriefing(next, msg).briefChoice, undefined);
  }
  const tree = ui.choose(g, () => false, () => {});
  nodes(tree).find(n => n.props.class?.includes('bf-lock')).props.onClick();
  assert.equal(lock().props.disabled, false);
  ui.syncBriefing(g, { ...msg, picks:[null,'doctor'] });
  assert.equal(g.briefChoice, null);
  assert.equal(g.conflict, true);
  assert.equal(lock(), undefined);
});

test('all viewports keep portraits without captions and only opening animates', () => {
  const css = readFileSync(new URL('../public/rb/briefing.css', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../public/rb/Briefing.js', import.meta.url), 'utf8');
  assert.doesNotMatch(css + source, /bf-(short|cap|guide)\b/);
  assert.doesNotMatch(css, /\.bf-(team|hero|wall)[^{}]*\{[^}]*display: none/);
  assert.doesNotMatch(source, /key=\$\{(?:spec.id|first)\}/);
  assert.match(css, /\.bf-detail\[data-opening=true\] \{ animation: briefing-expand 200ms var\(--ease-out\)/);
  assert.doesNotMatch(css, /prefers-reduced-motion/);
  assert.equal(css.split('\n').filter(line => line.includes('animation: briefing-reveal')).length, 1);
  assert.match(css, /\.bf-body > :is\(\.bf-preview,\.bf-pick,\.bf-versus\).*200ms var\(--ease-out\)/);
  const { portrait, render } = fixture();
  const find = cls => render().find(n => n.props.class === cls);
  assert.equal(text(find('bf-roster')), '');
  portrait('kalts2').props.onClick();
  assert.equal(find('bf-detail').props['data-opening'], true);
  const hero = find('bf-hero');
  assert.match(text(hero), /S06 \/ STRATEGY/);
  assert.ok(nodes(hero).some(n => n.type === 'img' && n.props.src === COMMANDERS.kalts2.face));
  assert.ok(nodes(hero).some(n => n.type === 'wbr'));
  assert.ok(nodes(hero).some(n => text(n) === '·思衡托'));
  assert.equal(nodes(find('bf-skills')).filter(n => n.type === 'article').length, 2);
  for (const id of Object.keys(COMMANDERS)) {
    portrait(id).props.onClick();
    assert.equal(find('bf-detail').props['data-opening'], false);
    assert.equal(text(find('bf-roster')), '');
  }
});

test('gallery has no default choice, detail or confirmation and locked detail cannot collapse', () => {
  const { g, sent, portrait, lock, render } = fixture();
  const has = cls => render().some(n => n.props.class === cls);
  assert.ok(has('bf-wall') && has('bf-team') && !has('bf-detail') && !lock());
  portrait('doctor').props.onClick();
  assert.ok(has('bf-collapse') && has('bf-detail'));
  const stale = lock().props.onClick;
  render().find(n => n.props.class === 'bf-collapse').props.onClick();
  stale();
  assert.ok(!lock() && !has('bf-detail'));
  assert.deepEqual(sent, []);
  portrait('kalts2').props.onClick();
  assert.equal(text(lock()), '确认 · 凯尔希·思衡托');
  g.picks[g.slot] = 'kalts2';
  ui.collapse(g, () => {});
  assert.ok(!has('bf-collapse') && has('bf-detail') && lock().props.disabled);
});

test('大厅合并高频鼠标输入，忽略触控，减少动效时清除待绘制帧并复位', () => {
  const source = readFileSync(new URL('../public/rb/Alliance.js', import.meta.url), 'utf8');
  const handlers = new Map(), frames = new Map(), values = new Map();
  const events = {
    addEventListener: (name, fn) => handlers.set(name, fn),
    removeEventListener: name => handlers.delete(name),
  };
  let scheduled = 0, cleanup;
  const sandbox = {
    window: events, document: { documentElement: events }, innerWidth: 1000, innerHeight: 500,
    matchMedia: query => ({ matches: query.includes('reduce') }),
    useRef: () => ({ current: { style: {
      setProperty: (k, v) => values.set(k, v), removeProperty: k => values.delete(k),
    } } }),
    useLayoutEffect: fn => { cleanup = fn(); },
    requestAnimationFrame: fn => { frames.set(++scheduled, fn); return scheduled; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  runInNewContext(source.slice(source.indexOf('function useHeroMotion'), source.indexOf('function PwaInstallButton')), sandbox);
  sandbox.useHeroMotion(false);
  const move = handlers.get('pointermove');
  for (let i = 1; i <= 500; i++) move({ pointerType: 'mouse', clientX: i + 250, clientY: i / 4 });
  move({ pointerType: 'touch', clientX: 0, clientY: 0 });
  assert.equal(scheduled, 1);
  frames.get(1)();
  frames.delete(1);
  assert.deepEqual([...values], [['--mx', .5], ['--my', -.5]]);
  move({ pointerType: 'mouse', clientX: 10, clientY: 10 });
  assert.equal(frames.size, 1);
  cleanup();
  sandbox.useHeroMotion(true);
  assert.equal(frames.size + values.size + handlers.size, 0);
});

test('大厅与策略页双轨默认旋转，只有游戏内减少界面动效会停止动画', () => {
  const svg = ui.Orbits();
  assert.equal(svg.props.class, 'rb-orbits');
  assert.equal(svg.props['aria-hidden'], 'true');
  assert.deepEqual(nodes(svg).filter(n => n.type === 'g').map(n => n.props.class), ['orbit-cw', 'orbit-ccw']);
  const read = file => readFileSync(new URL('../public/rb/' + file, import.meta.url), 'utf8');
  for (const file of ['Alliance.js', 'Briefing.js']) assert.ok(read(file).includes('<${Orbits} />'));
  const theme = read('styles/rb_theme.css');
  assert.match(theme, /\.rb-orbits \{[^}]*pointer-events: none/);
  assert.match(theme, /\.rb-orbits \.orbit-cw[^}]*animation: rb-orbit 46s linear infinite/);
  assert.match(theme, /\.orbit-ccw \{ animation-duration: 34s; animation-direction: reverse/);
  assert.match(theme, /html\.rb-reduce-motion \*[^}]*animation: none !important/);
  assert.match(read('lobby.css'), /html\.rb-reduce-motion \.rb-hero > \* \{ transform: none/);
  for (const file of ['index.html', '../index.html']) assert.match(read(file), /<html [^>]*class="rb-page"/);
  assert.match(read('../css/theme.css'), /html:not\(\.rb-page\) \*[^}]*animation-duration: 1ms/);
  for (const file of ['styles/rb_theme.css', 'lobby.css', 'style.css', 'settlement.css',
    'Alliance.js', 'Illustration.js', 'RbApp.js', 'Settlement.js']) {
    assert.doesNotMatch(read(file), /prefers-reduced-motion/, file);
  }
});
