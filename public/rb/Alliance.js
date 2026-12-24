import { Orbits } from './Orbits.js';
import { install, isAppleMobile } from './pwa.js';
import './Orientation.js';
import { lobbyClient } from './LobbyClient.js';
import { render } from '/vendor/preact.module.js';
import { useState, useEffect, useLayoutEffect, useRef } from '/vendor/hooks.module.js';
import { html, Icon, Modal, TextField } from '/js/ui/components.js';
import { initLang, useLang } from '/js/ui/lang.js';
import { useStore } from '/js/store.js';
import { settingsStore, updateSettings } from '/js/ui/settingsStore.js';
import { t, N_ } from '/shared/i18n.js';
import { APP_VERSION } from '/shared/constants.js';
import { RB_TEAM_SIZES } from '/shared/rb_protocol.js';
import { avatarUrl } from '/shared/rb_profile.js';
import { RbSettings } from './RbSettings.js';
import { loadCatalog, saveProfile, needsProfile, lobbyArt } from './profile.js';
import { AppearancePicker, Illustration } from './Illustration.js';
import { commander, records, summarize, ranks, rank, extractRoomKey } from './records.js';
import { rememberDrawer } from './RightDrawer.js';
import { Stats, FieldGuide } from './Commander.js';
import { STANDARD } from '/shared/rb_threeLane.js';
import { roomMode } from './roomMode.js';
import { beginRoom, takeFailure } from './roomIntent.js';

const modes = [
  { id: 'standard', label: N_('标准'), variant: STANDARD },
  { id: 'casual', label: N_('休闲'), variant: null },
];

function useHeroMotion(reduced) {
  const hero = useRef(null);
  useLayoutEffect(() => {
    if (reduced) return;
    const stage = hero.current;
    let frame = 0, x, y;
    const paint = () => {
      frame = 0;
      stage.style.setProperty('--mx', 2 * x / innerWidth - 1);
      stage.style.setProperty('--my', 2 * y / innerHeight - 1);
    };
    const move = (event) => {
      if (event.pointerType === 'touch') return;
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const reset = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      stage.style.removeProperty('--mx');
      stage.style.removeProperty('--my');
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('blur', reset);
    window.addEventListener('pointercancel', reset);
    document.documentElement.addEventListener('pointerleave', reset);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('blur', reset);
      window.removeEventListener('pointercancel', reset);
      document.documentElement.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [reduced]);
  return hero;
}

function PwaInstallButton() {
  const [visible, show] = useState(install.visible);
  const [guide, open] = useState(false);
  useEffect(() => install.subscribe(show), []);
  if (!visible) return null;
  const apple = isAppleMobile(navigator);
  return html`<button class="rb-install rb-glass-pill" onClick=${() => install.request(() => open(true))}>
    <svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true">
      <path d="M12 16V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2"/></svg>
    ${t('添加到桌面（全屏游玩）')}</button>
    ${guide && html`<${Modal} open closeX class="rb-glass-modal rb-install-guide" title=${t('添加到桌面（全屏游玩）')}
      width="min(4.9rem,90vw)" onClose=${() => open(false)}>
      <p>${t('浏览器地址栏会遮挡战场。添加到桌面后即可全屏游玩。')}</p>
      <ol><li>${apple ? t('轻点 Safari 底部的分享图标（方框向上箭头）。') : t('打开浏览器的分享或更多菜单。')}</li>
        <li>${apple ? t('选择“添加到主屏幕”，保持“作为网页 App 打开”开启。') : t('选择“添加到主屏幕”或“安装应用”。')}</li>
        <li>${t('确认添加，回到桌面轻点游戏图标打开。')}</li></ol>
    <//>`}`;
}

function Alliance() {
  const reduced = useStore(s => s.rbReduceMotion, Object.is, settingsStore);
  const hero = useHeroMotion(reduced);
  const guideOrigin = useRef(null);
  const lang = useLang();
  const muted = useStore((s) => s.muted, Object.is, settingsStore);
  const [profile, setProfile] = useState(() => commander(localStorage));
  const [social, setSocial] = useState({});
  const [, tick] = useState(0);
  const client = useRef(null);
  useEffect(() => {
    const connect = () => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?mode=rb');
    client.current = lobbyClient(connect, (patch) => setSocial((prev) => ({ ...prev, ...patch })), ({ room, token }) => {
      sessionStorage.removeItem('rbJoinError');
      sessionStorage.removeItem('rbIntent');
      sessionStorage['rb' + room] = token;
      location.assign('/rb/#' + room);
    });
    return () => client.current.close();
  }, []);
  useEffect(() => {
    if (!needsProfile(localStorage)) client.current.setProfile(profile);
  }, [profile]);
  const { invite, since } = social;
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [since]);
  const [stats, setStats] = useState(() => summarize(records(localStorage)));
  const [catalog, setCatalog] = useState({ avatars: [], illustrations: [] });
  const [restore] = useState(() => takeFailure(sessionStorage));
  const [key, setKey] = useState(restore?.room || '');
  const [error, setError] = useState(restore?.msgid);
  const [panel, open] = useState(() => needsProfile(localStorage) ? 'avatar' : restore ? 'join' : '');
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [mode, selectMode] = useState(modes[0]);
  const modeSummary = mode.variant ? roomMode({ variant: mode.variant }) :
    roomMode({ variant: null, teamLimit: 1 }) + RB_TEAM_SIZES.slice(1).map(n => ' / ' + n + 'V' + n).join('');
  const [footprints, setFootprints] = useState(localStorage.getItem('rbShowFootprints') === '1');
  const art = lobbyArt(localStorage, catalog, profile);
  const avatar = catalog.avatars.find(a => a.id === profile.avatarId) || catalog.avatars[0];
  function reload(event) {
    if (event?.persisted) {
      submitting.current = false;
      setBusy(false);
      sessionStorage.removeItem('rbIntent');
      const failure = takeFailure(sessionStorage);
      setKey(failure?.room || '');
      setError(failure?.msgid);
      open(failure ? 'join' : '');
    }
    setProfile(commander(localStorage));
    setStats(summarize(records(localStorage)));
  }
  useEffect(() => {
    loadCatalog().then(setCatalog).catch(console.warn);
    window.addEventListener('storage', reload);
    window.addEventListener('pageshow', reload);
    return () => {
      window.removeEventListener('storage', reload);
      window.removeEventListener('pageshow', reload);
    };
  }, []);
  useEffect(() => { document.title = t('卫戍协议：拉锯战'); }, [lang]);
  const close = () => {
    if (panel === 'join') {
      setError(null);
      setKey('');
      sessionStorage.removeItem('rbIntent');
    }
    open('');
  };
  const apply = (next) => {
    const first = needsProfile(localStorage);
    saveProfile(localStorage, next);
    reload();
    open(first && error ? 'join' : '');
  };
  const enter = (create) => {
    if (submitting.current) return;
    const room = create
      ? crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(-6).toUpperCase().padStart(6, '0')
      : extractRoomKey(key);
    if (!room) return setError(N_('请输入 4–12 位字母或数字'));
    submitting.current = true;
    setBusy(true);
    beginRoom(sessionStorage, room, create ? 'create' : 'manual', mode.variant);
    location.assign('/rb/#' + room);
  };
  return html`<div class="screen lobby-screen rb-hub">
    <div class="tactical-grid"></div>
    <svg aria-hidden="true" class="rb-horizon" viewBox="0 0 1440 220" preserveAspectRatio="none">
      <path d="M0 220 L0 165 L120 165 L140 130 L210 130 L210 155 L340 155 L360 110 L420 110 L440 145 L580 145 L600 95 L635 95 L645 60 L660 60 L670 95 L710 95 L730 140 L890 140 L920 115 L1040 115 L1065 150 L1210 150 L1240 120 L1320 120 L1350 160 L1440 160 L1440 220 Z" fill="#0F172A" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
      <line x1="0" y1="165" x2="1440" y2="165" stroke="rgba(44,229,181,0.12)" stroke-width="1" stroke-dasharray="4 12"/>
      </svg>
    <section class="rb-hero" ref=${hero}>
      <${Orbits} />
      ${art ? html`<${Illustration} item=${art} live=${profile.live && !panel} />`
        : html`<img class="rb-geometry" src="/rb/default-art.svg" alt="" />`}
    </section>
    <section class="rb-brand">
      ${art ? html`<span class="rb-op-label">${art.name} · ${art.skin || t('默认服装')}
        // ${!reduced && profile.live && art.dynamic ? 'LIVE2D' : 'STATIC'}</span>`
        : html`<span class="rb-op-label">${t('默认')} // STANDBY</span>`}
      <h1 tabIndex="-1">${t('卫戍协议：拉锯战')}</h1>
      <small>STRONGHOLD PROTOCOL · TUG OF WAR</small>
    </section>
    <header class="rb-id">
      <button class="rb-glass-pill rb-profile rb-brackets" onClick=${() => open('avatar')}>
        <span class="rb-id-photo"><img src=${avatar ? avatarUrl(avatar.id) : '/rb/default-art.svg'} alt="" /><${Icon} name="edit" /></span>
        <span><b>${profile.name}</b><small>DOCTOR // CLICK TO EDIT</small></span>
      </button>
      <button class="rb-glass-pill rb-cups" onClick=${() => open('stats')} aria-label=${t('战绩统计')}>
        <svg aria-hidden="true" class="rb-trophy" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z"/>
      </svg>
        <b class="rb-num">${stats.cups}</b>${ranks[rank(stats.cups)][1]}<${Icon} name="chevronRight"/>
      </button>
      <${PwaInstallButton}/>
    </header>
    <nav class="rb-utilities">
      <button class="rb-glass-pill" aria-label=${t('作战图鉴')} onClick=${e => {
        guideOrigin.current = rememberDrawer(e.currentTarget, e.currentTarget.closest('.rb-hub'));
        open('guide');
      }}>
        <${Icon} name="book"/><span>${t('作战图鉴')}</span></button>
      <button class="rb-glass-pill" aria-label=${t('替换立绘')} onClick=${() => open('art')}>
        <${Icon} name="image"/><span>${t('替换立绘')}</span></button>
      <button class="rb-glass-pill" title=${t('静音')} aria-label=${t('静音')} aria-pressed=${muted}
        onClick=${() => updateSettings({ muted: !muted })}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M3 9h4l5-4v14l-5-4H3z"/><path d=${muted ? 'M16 10l5 5m0-5-5 5' : 'M16 9q3 3 0 6m3-9q6 6 0 12'}/>
        </svg></button>
      <button class="rb-glass-pill" title=${t('设置')} aria-label=${t('设置')} onClick=${() => open('settings')}>
        <svg aria-hidden="true" class="rb-gear" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><circle cx="12" cy="12" r="3"/></svg>
      </button>
    </nav>
    <div class="rb-status">STRONGHOLD PROTOCOL · V${APP_VERSION} // ${modeSummary}</div>
    <main class="rb-entries">
      ${(social.error || sessionStorage.rbJoinError) && html`<p role="alert">${t(social.error || sessionStorage.rbJoinError)}</p>`}
      <div class="rb-tabs rb-glass-panel rb-modes" role="group" aria-label=${t('游戏模式')}>
        <span>${t('游戏模式')}</span>
        ${modes.map((item) => html`<button data-mode=${item.id} disabled=${busy} key=${item.id} aria-pressed=${mode === item}
          onClick=${() => selectMode(item)}>${t(item.label)}</button>`)}
      </div>
      <div class="rb-actions">
        <button class="rb-btn-secondary" onClick=${() => open('join')}><${Icon} name="key"/>
          <span>${t('加入房间')}<small>JOIN KEY</small></span></button>
        <button class="rb-btn-secondary rb-quick" disabled=${busy || !social.online} onClick=${() => client.current.queue(true)}>
          <${Icon} name="search"/><span>${t('快速匹配')}<small>QUICK MATCH</small></span></button>
        <button class="rb-btn-primary" data-testid="alliance-create" disabled=${busy} onClick=${() => enter(true)}>
          <svg aria-hidden="true" class="rb-deploy-radar" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="38" fill="none" stroke="#0A0D10" stroke-width="1.5" stroke-dasharray="6 4"/>
      <circle cx="50" cy="50" r="24" fill="none" stroke="#0A0D10" stroke-width="1"/>
      <line x1="50" y1="50" x2="82" y2="25" stroke="#0A0D10" stroke-width="1.5"/>
      </svg>
          <span>${busy && panel !== 'join' ? t('正在连接服务器…') : t('创建房间')}<em>DEPLOY</em>
            <small>${modeSummary}</small></span>
          <i><${Icon} name="chevronRight"/></i></button>
      </div>
    </main>
    ${!!since && html`<${Modal} open class="rb-glass-modal" micro="QUICK MATCH" title=${t('正在匹配')}
      onClose=${() => client.current.queue(false)} width="min(4.6rem,94vw)"
      actions=${html`<button class="rb-btn-secondary" onClick=${() => client.current.queue(false)}>${t('取消匹配')}</button>`}>
      <p role="status">${t('已耗时 {s} 秒', { s: Math.floor((Date.now() - since) / 1000) })}</p>
      <progress class="rb-search-progress"></progress>
    <//>`}
    ${invite && html`<${Modal} open class="rb-glass-modal" micro="INVITATION" title=${t('房间邀请')}
      width="min(4.6rem,94vw)" onClose=${() => client.current.respond(invite.id, false)}
      actions=${html`<button class="rb-btn-secondary" onClick=${() => client.current.respond(invite.id, false)}>${t('拒绝')}</button>
        <button class="rb-btn-primary" onClick=${() => client.current.respond(invite.id, true)}>${t('接受邀请')}</button>`}>
      <p>${t('{name} 邀请你加入房间 {room}', invite)}</p>
      <b>${invite.size + 'V' + invite.size} · ${invite.slot < 3 ? t('蓝方') : t('红方')} · 0${invite.slot + 1}</b>
    <//>`}
    ${panel === 'join' && html`<${Modal} open closeX class="rb-glass-modal rb-brackets" micro="JOIN KEY" title=${t('加入房间')}
      onClose=${close} width="min(4.6rem,94vw)" actions=${html`<button class="rb-btn-primary"
        disabled=${busy} onClick=${() => enter(false)}>${busy ? t('正在连接服务器…') : t('加入房间')}</button>`}>
      <${TextField} value=${key} onInput=${v => { setKey(v); setError(null); }} onEnter=${e => { if (!e.repeat) enter(false); }}
        modalFocus selectOnFocus invalid=${!!error} describedBy="join-error"
        placeholder=${t('输入同盟密钥 / 粘贴邀请链接')} ariaLabel=${t('同盟密钥')} />
      <div id="join-error" role="alert">${error && t(error)}</div>
    <//>`}
    <${FieldGuide} open=${panel === 'guide'} origin=${guideOrigin.current} close=${close}/>
    ${panel === 'stats' && html`<${Stats} stats=${stats} reload=${reload} close=${close}/>`}
    ${panel === 'settings' && html`<${RbSettings} onClose=${close} footprints=${footprints}
      toggleFootprints=${() => {
        localStorage.setItem('rbShowFootprints', footprints ? '0' : '1');
        setFootprints(!footprints);
      }} />`}
    ${(panel === 'art' || panel === 'avatar') && html`<${AppearancePicker} lobby first=${needsProfile(localStorage)} avatar=${panel === 'avatar'}
      catalog=${catalog} profile=${profile} close=${close} apply=${apply} />`}
  </div>`;
}

await initLang().catch(console.warn);
render(html`<${Alliance} />`, document.getElementById('app'));
document.getElementById('boot')?.remove();
