import { t } from '../../shared/i18n.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { reconnectState, recoveryStore } from './reconnect.js';

// Runs before the WebGL and simulation graphs. A refresh can request the
// match in parallel with downloading the application and language pack.
const panel = document.getElementById('reconnect');
const room = location.hash.slice(1).trim().toUpperCase();
let started, interval, stage, done, total, hide, disclose;
function paint() {
  const state = reconnectState(stage, performance.now() - started, done, total);
  const counts = { done, total };
  const labels = {
    connect: t('正在连接服务器…'), sync: t('正在同步战局数据…'),
    replay: total ? t('正在恢复战局（{done}/{total}）', counts) : t('正在同步战局数据…'),
    partial: t('部分资源不可用'), blocked: t('战场渲染失败'),
    assets: total ? t('正在加载战场资源（{done}/{total}）', counts) : t('正在准备战场'), ready: t('进入战场'),
  };
  panel.querySelector('strong').textContent = labels[stage];
  const progress = panel.querySelector('progress');
  const error = stage === 'blocked' || stage === 'partial';
  if (state.percent == null) progress.removeAttribute('value');
  else progress.value = state.percent;
  progress.hidden = error;
  const detail = panel.querySelector('small');
  detail.hidden = error;
  detail.textContent = (state.percent == null ? '' : state.percent + '%  ·  ') +
    t('已耗时 {s} 秒', { s: (state.elapsed / 1000).toFixed(1) });
  panel.querySelector('footer').hidden = !error && !state.timedOut;
  panel.querySelector('.retry').textContent = error ? t('重试资源') : t('重试连接');
  panel.querySelector('.home').textContent = t('返回大厅');
}
function show(next, n = 0, count = 0) {
  if (!panel) return;
  clearTimeout(hide);
  if (!interval) {
    started = performance.now();
    interval = setInterval(paint, 200);
  }
  stage = next;
  done = n;
  total = count;
  if (next === 'ready' || next === 'blocked' || next === 'partial') {
    clearTimeout(disclose);
    disclose = null;
  }
  if (next === 'blocked' || next === 'partial') panel.hidden = false;
  else if (panel.hidden && !disclose && next !== 'ready') {
    disclose = setTimeout(() => {
      disclose = null;
      if (stage && stage !== 'ready') panel.hidden = false;
    }, 250);
  }
  panel.classList.toggle('compact', next === 'partial' || next === 'ready');
  paint();
  if (next === 'ready') hide = setTimeout(() => { if (stage === 'ready') close(); }, 420);
}
function close() {
  clearInterval(interval);
  clearTimeout(disclose);
  disclose = null;
  clearTimeout(hide);
  interval = stage = null;
  if (panel) panel.hidden = true;
}
export const recovery = { show, close, store: recoveryStore(), get stage() { return stage; } };
if (panel && room) {
  globalThis.addEventListener?.('pagehide', close);
  show('connect');
  panel.querySelector('.retry').onclick = () => {
    const retry = stage === 'partial' && recovery.retry;
    close();
    if (retry) retry();
    else location.reload();
  };
  panel.querySelector('.home').onclick = () => {
    close();
    sessionStorage.removeItem('rb' + room);
    location.replace('/');
  };
  const token = sessionStorage['rb' + room];
  if (token && /^[0-9A-Z]{4,12}$/.test(room)) {
    const cached = recovery.store.read();
    const socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?mode=rb');
    const early = recovery.early = { socket, messages: [] };
    socket.onmessage = (e) => early.messages.push(e);
    socket.onopen = async () => {
      show('sync');
      const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 180));
      const local = recovery.local = await Promise.race([cached, timeout]);
      if (socket.readyState !== 1) return;
      const resume = local && { id: local.id, slot: local.slot, tick: local.tick };
      socket.send(JSON.stringify({ type: M.C2S_JOIN_ROOM, room, intent: 'join', token, resume }));
    };
  }
} else close();
