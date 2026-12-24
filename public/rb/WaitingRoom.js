import { html, Icon, Modal } from '/js/ui/components.js';
import { useEffect, useState, useRef } from '/vendor/hooks.module.js';
import { copyText } from '/js/screens/room.js';
import { THREE_LANE, STANDARD } from '/shared/rb_threeLane.js';
import { RB_MSG as M, RB_TEAM_SIZES } from '/shared/rb_protocol.js';
import { t } from '/shared/i18n.js';
import { seatFace, seatName } from '/shared/rb_profile.js';
import { loadCatalog, saveProfile, vacantSlots } from './profile.js';
import { AppearancePicker, Illustration } from './Illustration.js';
import { FieldGuide } from './Commander.js';
import { rememberDrawer } from './RightDrawer.js';
import { modeName, roomMode } from './roomMode.js';

function Chat({ rows, send }) {
  const [text, edit] = useState('');
  const log = useRef(null);
  useEffect(() => { log.current.scrollTop = log.current.scrollHeight; }, [rows]);
  const submit = (value) => {
    if (value.trim() && send(M.C2S_ROOM_CHAT, { text: value })) edit('');
  };
  return html`<form class="rb-chat rb-glass-panel" onSubmit=${(e) => { e.preventDefault(); submit(text); }}>
    <strong>ALLIANCE COMMS</strong>
    <div ref=${log} role="log">${rows.map((r) => html`<p><b class=${r.side}>${r.name}</b>　${r.text}</p>`)}</div>
    <div class="rb-tabs">${[t('大家好'), t('稍等一下'), t('可以开始了')].map((msg) =>
      html`<button type="button" onClick=${() => submit(msg)}>${msg}</button>`)}</div>
    <div class="rb-actions"><input class="rb-input" maxLength="120" aria-label=${t('交流')} value=${text}
      onInput=${(e) => edit(e.target.value)} /><button class="rb-btn-secondary">${t('发送')}</button></div>
  </form>`;
}

export function WaitingRoom({ g, code, send, leave, toast }) {
  const [now, tick] = useState(Date.now());
  const [catalog, load] = useState({ avatars: [], illustrations: [] });
  const [panel, open] = useState('');
  const guideOrigin = useRef(null);
  const [chat, toggle] = useState(false);
  const [slot, pick] = useState(null);
  useEffect(() => {
    loadCatalog().then(load).catch(console.warn);
    const ping = () => send(M.C2S_PING, { stamp: performance.now() });
    ping();
    const clock = setInterval(() => tick(Date.now()), 1000);
    const timer = setInterval(ping, 3000);
    return () => { clearInterval(clock); clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (panel !== 'invite') return;
    const refresh = () => send(M.C2S_LIST_PLAYERS);
    refresh();
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [panel]);
  const seats = g.players;
  const owner = g.hostSlot, isHost = g.slot === owner;
  const missing = 4 - g.activeBlue.length - g.activeRed.length;
  const reason = g.returns ? t('{n}/{total} 已返回房间', { n: g.returns.returned, total: g.returns.total }) +
    ' · ' + t('等待其他玩家返回房间') :
    g.variant === STANDARD && missing > 0 ? t('标准 2V2 还缺 {n} 人，可补齐 AI', { n: missing }) :
    !g.activeBlue.length || !g.activeRed.length ? t('双方至少各需一人') :
    seats.some(s => s && !s.isBot && !s.ready && s.slot !== owner) ? t('等待所有博士准备就绪') : '';
  function changeMode(variant, teamLimit) {
    if (isHost && !g.returns) send(M.C2S_SET_ROOM_MODE, { variant, teamLimit });
  }
  const vacancies = vacantSlots(seats, g.teamLimit);
  function fill() {
    for (const slot of vacancies) send(M.C2S_SET_BOT, { slot, enabled: true });
  }
  const mine = seats[g.slot];
  const copy = async (link = false) => toast((await copyText(link ? location.href : code))
    ? link ? t('已复制邀请链接') : t('已复制同盟密钥') : t('同盟密钥') + '　' + code);
  const seconds = Math.max(0, Math.ceil((g.deadline - now) / 1000));
  const stamp = [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
  const latency = g.latency;
  const close = () => open('');
  function change(i, avatar = false) {
    pick(i);
    open(avatar ? 'avatar' : 'art');
  }
  function apply(next) {
    const { name, illustration, avatarId, live, cups } = next;
    if (slot === g.slot) saveProfile(localStorage, next);
    send(M.C2S_UPDATE_PROFILE, { slot, name, illustration, avatarId, live, cups });
    close();
  }
  function installedFace(player, art) {
    return catalog.avatars.some(a => a.id === player.avatarId) ? seatFace(player) : art?.portrait || '/rb/default-art.svg';
  }
  function card(i) {
    const s = seats[i], ready = s && (s.ready || i === owner);
    const art = s && catalog.illustrations.find(a => a.id === s.illustration);
    return html`<article key=${i} class=${'rb-room-slot rb-brackets ' + (i < 3 ? 'BLUE ' : 'RED ') +
      (!s ? 'is-empty' : ready ? 'is-ready' : '')}>
      <i class="seat-line"></i>
      ${s ? html`
        <${Illustration} item=${art} live=${s.live && !panel}/>
        <div class="rb-room-slot-scrim"></div>
        <div class="seat-head"><b>${i === owner ? t('创建者') : s.isBot ? 'AI' : i < 3 ? t('蓝方') : t('红方')}</b>
          ${s.isBot && isHost && html`<button aria-label=${t('移除 AI')}
            onClick=${() => send(M.C2S_SET_BOT, { slot: i, enabled: false })}>×</button>`}</div>
        ${s.isBot && isHost && html`<button class="seat-art rb-glass-pill" title=${t('替换立绘')}
          aria-label=${t('替换立绘')} onClick=${() => change(i)}><${Icon} name="image"/></button>`}
        <span class="seat-ready">${s.reviewing ? t('查看战报中') : ready ? '✓ ' + t('已就绪') : t('准备中')}</span>
        <button class="seat-info" disabled=${i !== g.slot} onClick=${() => change(i, true)}>
          <img src=${installedFace(s, art)} alt=""/><span><b>${seatName(s)} ${i === g.slot && '✎'}</b>
            <small class="rb-num"><${Icon} name="crown"/> ${s.cups}
              ${art && !s.isBot && html`<em>· ${art.name} / ${art.skin || t('默认服装')}</em>`}</small></span>
        </button>
      ` : html`
        <span class="seat-number">SLOT 0${i + 1}</span>
        <button class="seat-join" onClick=${() => { pick(i); open('invite'); }}>
          <${Icon} name="plus" size="36"/>${t('邀请')}</button>
        <div class="seat-empty">
          ${isHost && html`<button onClick=${() => send(M.C2S_SET_BOT, { slot: i, enabled: true })}>+ ${t('添加 AI')}</button>`}
          <button onClick=${() => send(M.C2S_SELECT_SIDE, { slot: i })}>${t('换至此席')}</button>
        </div>
      `}
    </article>`;
  }
  return html`<div class="screen rb-room">
    <div class="tactical-grid"></div>
    <header class="rb-room-head">
      <button class="rb-btn-secondary" onClick=${leave} aria-label=${t('离开同盟')}><${Icon} name="exit"/></button>
      <button class="rb-btn-secondary rb-mode-summary" disabled=${!isHost || !!g.returns}
        data-mode=${g.variant === STANDARD ? 'standard' : g.variant === THREE_LANE ? 'lanes' : 'casual'}
        onClick=${() => open('mode')}>${roomMode(g)}${isHost && ' ▾'}</button>
      <div class="rb-room-time"><span>${t('房间自动销毁')}　<b class="rb-num">${stamp}</b></span>
      <span class="rb-num" style=${{ color: latency > 150 ? 'var(--rb-red)' : latency >= 60 ? 'var(--rb-gold)' : 'var(--rb-accent)' }}>
        <${Icon} name="signal"/> ${latency ?? '—'} ms</span></div>
      ${isHost && html`<label class="rb-glass-pill rb-public"><input type="checkbox" disabled=${!!g.returns} checked=${g.isPublic}
        onChange=${(e) => send(M.C2S_PUBLIC_ROOM, { enabled: e.target.checked })}/>${t('允许快速匹配加入')}</label>`}
      <div class="rb-key rb-glass-pill"><span>${t('房间密钥')}</span><input class="rb-num selectable" aria-label=${t('同盟密钥')} readOnly
          value=${code} size=${code.length} onFocus=${(e) => e.target.select()} />
        <button onClick=${() => copy()}>${t('复制')}</button>
        <button aria-label=${t('复制链接')} onClick=${() => copy(true)}><${Icon} name="link"/></button></div>
    </header>
    <main inert=${!!g.returns} class="rb-wall" data-size=${g.teamLimit}>
      ${[0, 3].map((base) => html`<section class=${base ? 'RED' : 'BLUE'}>
        <h2>${base ? 'RED TEAM' : 'BLUE TEAM'} <small>// ${base ? t('红方阵营') : t('蓝方阵营')}</small>
          <span>${seats.slice(base, base + g.teamLimit).filter(Boolean).length} / ${g.teamLimit}</span></h2>
        <div>${Array.from({ length: g.teamLimit }, (_, i) => card(base + i))}</div>
      </section>`)}
      <div class="rb-vs"><b>VS</b></div>
    </main>
    <div class="rb-room-controls">
      <div class="rb-start-status" role="status">${reason || t('全员已就绪')}</div>
      <footer class="rb-room-foot">
        <div class="rb-tools">
          ${chat && html`<${Chat} rows=${g.chat} send=${send}/>`}
          <button class="rb-btn-secondary" aria-pressed=${chat} onClick=${() => toggle(!chat)}>${t('交流')} ${g.chat.length || ''}</button>
          <button class="rb-btn-secondary" aria-label=${t('替换立绘')} disabled=${!!g.returns} onClick=${() => change(g.slot)}><${Icon} name="image"/><span>${t('替换立绘')}</span></button>
          <button class="rb-btn-secondary" aria-label=${t('作战图鉴')} onClick=${e => {
            guideOrigin.current = rememberDrawer(e.currentTarget, e.currentTarget.closest('.rb-room'));
            open('guide');
          }}><${Icon} name="book"/><span>${t('作战图鉴')}</span></button>
        </div>
        ${isHost && html`<button class="rb-fill rb-btn-secondary" onClick=${fill} disabled=${!!g.returns || !vacancies.length}>${t('自动补齐 AI')}</button>`}
        <button class="rb-btn-primary" disabled=${!!g.returns || isHost && !!reason}
          title=${reason || t('全员已就绪')}
          onClick=${() => send(isHost ? M.C2S_START_MATCH : M.C2S_TOGGLE_READY)}>
          <span>${isHost ? t('开始作战') : mine.ready ? t('取消准备') : t('准备就绪')}</span> <${Icon} name="chevronRight"/></button>
      </footer>
    </div>
    ${panel === 'mode' && isHost && html`<${Modal} open closeX class="rb-glass-modal" title=${roomMode(g)}
      width="min(4.6rem,92vw)" onClose=${close}>
      <div class="rb-tabs rb-mode-options">
        ${[STANDARD, null].map(v => html`<button aria-pressed=${(g.variant ?? null) === v}
          onClick=${() => changeMode(v, v === STANDARD ? 2 : v ? Math.min(g.teamLimit, 2) : g.teamLimit)}>${modeName(v)}</button>`)}
      </div>
      <div class="rb-tabs rb-mode-options">
        ${RB_TEAM_SIZES.filter(n => g.variant === STANDARD ? n === 2 : g.variant !== THREE_LANE || n <= 2)
          .map(n => html`<button aria-pressed=${n === g.teamLimit}
            onClick=${() => changeMode(g.variant, n)}>${n}V${n}</button>`)}
      </div>
    <//>`}
    ${panel === 'invite' && html`<${Modal} open closeX class="rb-glass-modal" title=${t('在线玩家')}
      micro=${'INVITE  /  SLOT 0' + (slot + 1)} width="min(5rem,92vw)" onClose=${close}>
      <div class="rb-online">
        ${!vacancies.includes(slot) ? t('邀请已失效') : !g.online ? t('加载中') : !g.online.length ? t('暂无空闲玩家') :
          g.online.map((p) => html`<div key=${p.id}>
            <img src=${installedFace(p)} alt=""/><b>${p.name}</b><small><${Icon} name="crown"/> ${p.cups}</small>
            <button class="rb-btn-primary" onClick=${() => { send(M.C2S_INVITE, { slot, playerId: p.id }); close(); }}>
              ${t('邀请')}</button>
          </div>`)}
      </div>
    <//>`}
    <${FieldGuide} open=${panel === 'guide'} origin=${guideOrigin.current} close=${close}/>
    ${(panel === 'art' || panel === 'avatar') && seats[slot] && html`<${AppearancePicker}
      avatar=${panel === 'avatar'} catalog=${catalog} profile=${seats[slot]} close=${close} apply=${apply} />`}
  </div>`;
}
