import { html } from '/js/ui/components.js';
import { useEffect, useRef, useState } from '/vendor/hooks.module.js';
import { t } from '/shared/i18n.js';
import { EMOTE_THEMES } from '/shared/constants.js';
import { emoteInfo } from '/shared/rb_communication.js';
import { RB_MSG as M } from '/shared/rb_protocol.js';

const pref = 'sp.tug.emoteTheme';

function EmoteArt({ id }) {
  const entry = emoteInfo(id);
  if (!entry) return null;
  const path = '/emoticon/' + entry.dir + '/' + entry.picId + '.png';
  return html`<img class="rb-emote-art" key=${id} alt=${t(entry.label)} draggable="false"
    src=${'/assets/local' + path} onError=${({ currentTarget: image }) => {
      if (image.getAttribute('src').startsWith('/assets/local/')) image.src = '/assets/ui' + path;
    }} />`;
}

function Message({ row }) {
  return row.text || html`<${EmoteArt} id=${row.emote} />`;
}

function ChatLine({ row }) {
  const { system, team, name, params, at } = row;
  const channel = system ? t('战况') : team ? t('队伍') : t('全体');
  return html`<p class=${system ? 'event' : team ? 'team' : 'all'}>
    <time>${at}</time> <b>[${channel}]${name && ' ' + name}</b>${'　'}
    ${system ? t(system, params?.side ? { ...params, side: t(params.side) } : params || {}) : html`<${Message} row=${row}/>`}
  </p>`;
}

export function BattleFeed({ messages }) {
  const now = performance.now();
  const rows = messages.slice(-4).filter((m) => m.until > now);
  if (!rows.length) return null;
  return html`<div class="rb-feed" role="log" aria-live="polite">
    ${rows.map((row) => html`<${ChatLine} key=${row.id} row=${row}/>`)}
  </div>`;
}

function EmoteWheel({ submit, busy }) {
  const [page, setPage] = useState(() => Math.max(0, EMOTE_THEMES.findIndex((th) => th.themeId === localStorage.getItem(pref))));
  const theme = EMOTE_THEMES[page];
  const drag = useRef(null);
  const wheel = useRef({ time: -Infinity });
  const turn = (step) => setPage((p) => Math.max(0, Math.min(EMOTE_THEMES.length - 1, p + step)));
  function scroll(e) {
    e.preventDefault();
    const w = wheel.current;
    if (e.timeStamp - w.time > 180) { w.distance = 0; w.spent = false; }
    w.time = e.timeStamp;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    w.distance += d * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1);
    if (!w.spent && Math.abs(w.distance) >= 60) {
      w.spent = true;
      turn(Math.sign(w.distance));
    }
  }
  return html`<section class="rb-wheel" onWheel=${scroll} onKeyDown=${(e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      turn(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }}>
    <div class="rb-emote-heading">
      <button type="button" disabled=${!page} aria-label=${t('上一组表情')} onClick=${() => turn(-1)}>‹</button>
      <b>${t(theme.name)}</b>
      <button type="button" disabled=${page === EMOTE_THEMES.length - 1} aria-label=${t('下一组表情')} onClick=${() => turn(1)}>›</button>
    </div>
    <div class="rb-emotes" data-theme=${theme.themeId} onPointerDown=${(e) => {
      if (e.isPrimary && !e.button) drag.current = { id: e.pointerId, x: e.clientX };
    }} onPointerMove=${(e) => {
      const d = drag.current;
      if (d?.id === e.pointerId && !d.moved && Math.abs(e.clientX - d.x) > 8) {
        d.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }} onPointerUp=${(e) => {
      const d = drag.current;
      if (d?.id !== e.pointerId) return;
      drag.current = null;
      const dx = e.clientX - d.x;
      if (Math.abs(dx) >= 40) turn(-Math.sign(dx));
    }} onPointerCancel=${() => { drag.current = null; }}>
      ${theme.emotes.map(({ id, label }) => html`<button key=${id} type="button" disabled=${busy}
        data-emote=${id} aria-label=${t(label)} onClick=${() => {
          if (submit({ emote: id })) localStorage.setItem(pref, theme.themeId);
        }}><${EmoteArt} id=${id} /></button>`)}
    </div>
    <div class="rb-emote-pages">
      ${EMOTE_THEMES.map((th, i) => html`<button type="button" key=${th.themeId} aria-pressed=${i === page}
        aria-label=${t(th.name) + ' ' + (i + 1) + '/' + EMOTE_THEMES.length} onClick=${() => setPage(i)} />`)}
    </div>
  </section>`;
}

export function Communication({ game, send, close }) {
  const [text, edit] = useState('');
  const log = useRef(null);
  const messages = game.messages;
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);
  const busy = performance.now() < game.chatAfter;
  function submit(data) {
    if (performance.now() < game.chatAfter || !send(M.C2S_COMMUNICATE, { team: !game.allChat, ...data })) return;
    game.chatAfter = performance.now() + 1000;
    if (data.text) { edit(''); close(); }
    return true;
  }
  return html`<form class="rb-comms" onSubmit=${(event) => {
    event.preventDefault();
    if (text.trim()) submit({ text });
  }}>
    <header class="rb-scope">
      ${[t('队伍'), t('全体')].map((label, i) => html`<button type="button" aria-pressed=${!!game.allChat === !!i}
        onClick=${() => { game.allChat = !!i; }}>${label}</button>`)}
      <button type="button" aria-label=${t('关闭')} onClick=${close}>×</button>
    </header>
    <div role="log" ref=${log} onScroll=${({ currentTarget: el }) => {
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 8;
    }}>
      ${messages?.map((row) => html`<${ChatLine} key=${row.id} row=${row}/>`)}
    </div>
    <${EmoteWheel} submit=${submit} busy=${busy} />
    <div class="rb-scope">
      <input autoFocus aria-label=${t('交流')} maxLength="120" value=${text} onInput=${(e) => edit(e.target.value)} />
      <button disabled=${busy || !text.trim()}>${t('发送')}</button>
    </div>
  </form>`;
}
