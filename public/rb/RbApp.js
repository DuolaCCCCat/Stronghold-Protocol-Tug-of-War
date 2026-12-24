import { padFor, padPrice, casualBuildings, squadSize } from '/shared/rb_casual.js';
import { cardTooltip } from './CardTooltip.js';
import { ratio as proportion, fillStyle } from './meter.js';
import { tacticalFlame } from '/shared/rb_recruits.js';
import { heldSkills, projectedSkill, skillWait, canAimAt, tacticAvailable } from '/shared/rb_tactical.js';
import { captureWorld, recoverWorld } from '/sim_rb/checkpoint.js';
import { takeRoom, failRoom } from './roomIntent.js';
import { recovery } from './reconnectBoot.js';
import './Orientation.js';
import { BattleFeed, Communication } from './Communication.js';
import { Settlement, prepareReport } from './Settlement.js';
import { startEnding, endingFrame } from './endSequence.js';
import { WaitingRoom } from './WaitingRoom.js';
import { audio } from './Sound.js';
import { h, render } from '/vendor/preact.module.js';
import htm from '/vendor/htm.module.js';
import { t, N_, onLangChange } from '/shared/i18n.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { RbSettings } from './RbSettings.js';
import { initLang } from '/js/ui/lang.js';
import { Icon, Modal } from '/js/ui/components.js';
import { RB_MSG as M, RB_PROTOCOL_VERSION } from '/shared/rb_protocol.js';
import { unitAbility } from './unitAbility.js';
import { recruitName, skillHint } from '/shared/rb_recruits.js';
import { canonicalRole } from '/shared/rb_roles.js';
import { defaultBranches, reductionPercent } from '/shared/rb_branches.js';
import { ZOOM_STEP, detailPosition, inspectPlot, plotX } from './plotLayout.js';
import { laneDraft } from './LaneDraft.js';
import { briefing, syncBriefing } from './Briefing.js';
import { commandDock } from './CommandDock.js';
import { COMMANDERS, canCalibrate, focusVulnerable, commandWait, orderBounds, withinOrder, relayLanding } from '/shared/rb_commanders.js';
import { focusTarget, relayCandidates, relayMoves } from '/sim_rb/commanderEffects.js';
import { lanePanel, laneRadar, objectiveAt } from './LanePanel.js';
import { confirmedIncome, MINE_Y, MINE_RADIUS } from '/shared/rb_threeLane.js';
import { activeSlots, waveSlots, baseIncomeAt, wavesSpawned, canMerge, mergeMaterial, pair, research, randomSpawnBounds,
  CORE_MODELS, BUY_RESERVES, basicHealRange, markedCard, calibrationBonus, tacticalAt, moveError, benchBlocked, benchWait, onBench, pylonCost, saleRefund, facilityAt, buildKey, canBuildFacility, facilitySize } from '/shared/rb_rules.js';
import { operatorSkill, skillFacts } from './skillFacts.js';
import { TeamCards, Analysis } from './BattlePanels.js';
import { seatFace, seatName, botOperators, unitFace } from '/shared/rb_profile.js';
import { commander, settle } from './records.js';
import { focusResponders } from '/sim_rb/combatSystem.js';
import { RbWorld } from '/sim_rb/RbWorld.js';
import { actionInterval } from '/sim_rb/nativeEnemy.js';
import { frameLoop, drawFrame } from './reconnect.js';
import { guardName } from './Spine3DBridge.js';

const { RbScene3D } = await import('./RbScene3D.js').catch(error => {
  console.warn('Three', error);
  return {};
});
const html = htm.bind(h);
const root = document.querySelector('#app'),
  field = document.querySelector('#field');
const perf = document.body.dataset.perf;
const code = () =>
  crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(-6).toUpperCase().padStart(6, '0');
let room = location.hash.slice(1) || code(),
  name = localStorage.rbName;
let g = { mode: 'home', slot: 0 },
  scene,
  ws,
  drag,
  notice = '',
  timeout,
  pan;
let intent = takeRoom(sessionStorage, room.trim().toUpperCase());
let joined = false, leaving = false;
window.addEventListener('pagehide', () => recovery.store.save(g, captureWorld, true));
const syncTooltip = cardTooltip(root, () => g.mode !== 'game' || g.winner || drag ||
  g.action || g.currentOrder || g.aimCommand || g.panel || g.catching || g.entering);
const touches = new Map();
const dragThreshold = 7; // CSS pixels, shared by mouse and touch.
let gesture;
const roles = {
  MELEE_DPS: N_('近战'),
  TANK: N_('重装'),
  RANGED_PHYS: N_('对空'),
  RANGED_ARTS: N_('术师'),
  AOE: N_('群攻'),
  AIR: N_('飞行'),
  SUPPORT: N_('辅助'),
};
const title = {
  wildcard: N_('可露希尔的战术点'),
  scanner: N_('侦察站'),
  engineeringBay: N_('作战中心'),
  ghostAcademy: N_('核弹发射井'),
  Q: N_('招募士兵'),
  S: N_('资源开采站'),
  bench: N_('观战席'),
  W: N_('合成'),
  E: N_('锁定棋子'),
  Z: N_('额外刷兵'),
  N: N_('核弹'),
  move: N_('移动布阵'),
};
const tech = {
  F: N_('补防强行军'),
  H: N_('驻军医疗'),
  C: N_('额外刷兵'),
  D: N_('额外刷兵升级'),
  U: N_('核弹当量'),
  R: N_('解除协议'),
  B: N_('自动购买'),
  M: N_('自动合成'),
};
const nukeCount = ({ sources, spent }) => sources.length + '/' + (sources.length + spent.length);
const time = (ticks) =>
  Math.floor(ticks / 600)
    .toString()
    .padStart(2, '0') +
  ':' +
  (Math.floor(ticks / 10) % 60).toString().padStart(2, '0');
function toast(msg) {
  notice = msg;
  clearTimeout(timeout);
  timeout = setTimeout(() => {
    notice = '';
    ui();
  }, 1500);
  ui();
}
function send(type, data = {}) {
  if (ws?.readyState !== 1) return false;
  ws.send(JSON.stringify({ ...data, type }));
  return true;
}
function returnRoom(resend = false) {
  if (g.returnRequested && resend !== true) return;
  g.returnRequested = true;
  if (!send(M.C2S_RETURN_ROOM)) toast(t('连接中断，正在恢复…'));
}
function join() {
  if (leaving || (ws && ws.readyState <= 1)) return;
  room = room.trim().toUpperCase();
  if (!/^[0-9A-Z]{4,12}$/.test(room)) {
    recovery.close();
    sessionStorage.rbJoinError = t('请输入 4–12 位字母或数字');
    return location.replace('/');
  }
  if (!localStorage.rbName) localStorage.rbName = name;
  const early = recovery.early;
  recovery.early = null;
  if (!early) recovery.show('connect');
  const socket = ws = early?.socket ??
    new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?mode=rb');
  if (!early) ws.onopen = () => {
    recovery.show('sync');
    const local = recovery.local = g.matchId && g.world && !g.catching ? {
      id: g.matchId, slot: g.slot, tick: g.world.tick, live: g.world, c: g.c, pool: g.pool,
    } : null;
    send(M.C2S_JOIN_ROOM, {
      resume: local && { id: local.id, slot: local.slot, tick: local.tick },
      room,
      ...commander(localStorage),
      intent: intent?.source === 'create' ? 'create' : 'join',
      ...(intent?.source === 'create' && { variant: intent.variant, teamLimit: 2 }),
      token: g.token || sessionStorage['rb' + room],
    });
  };
  ws.onmessage = (e) => {
    if (ws === socket) receive(JSON.parse(e.data));
  };
  ws.onclose = (event) => {
    if (event?.code === 4001) {
      sessionStorage.rbJoinError = t('房间已到期');
      return leave();
    }
    if (leaving || ws !== socket) return;
    recovery.close();
    if (!joined && intent) {
      leaving = true;
      sessionStorage.rbJoinError = t('连接中断');
      return location.replace('/');
    }
    if (g.mode === 'briefing') g = { ...g, briefChoice:null, sending:false, conflict:false, review:false };
    if (g.c?.lanes) {
      g.confirmedMines = null;
      g.hudDirty = true;
    }
    recovery.show('connect');
    setTimeout(() => { if (!leaving && ws === socket) join(); }, 1300);
  };
  if (early) {
    for (const e of early.messages) ws.onmessage(e);
    if (ws.readyState === 3) ws.onclose();
  }
}
function leave() {
  recovery.close();
  send(M.C2S_LEAVE_ROOM);
  leaving = true;
  joined = false;
  ws?.close();
  sessionStorage.removeItem('rb' + room);
  location.replace('/');
}
function logMessage(row) {
  const history = g.messages || [];
  const id = (history.at(-1)?.id || 0) + 1;
  // Server notices can lead the interpolated display clock by a few ticks.
  const tick = Math.max(history.at(-1)?.tick || 0, row.tick ?? g.world.tick);
  g.messages = [...history.slice(-99), { ...row, id, tick, at: time(tick), until: performance.now() + 6500 }];
}
function battleNotice(system, params, tick) {
  logMessage({ system, params, tick });
}
function receive(m) {
  if (m.type === M.S2C_PLAYERS && g.mode === 'room') {
    g.online = m.players;
    return ui();
  }
  if (m.type === M.S2C_INVITE_RESULT) return toast(t(m.message));
  if (m.type === M.S2C_ERROR) {
    audio.sfx('error');
    if (g.mode === 'briefing' && g.sending && (m.msgid ?? m.message) === '队友已选择该指挥官') {
      g.briefChoice = null;
      g.conflict = true;
      g.sending = false;
      return toast(t('队友已选择该策略'));
    }
    if (!joined) {
      leaving = true;
      joined = false;
      ws.close();
      recovery.close();
      if (!failRoom(sessionStorage, intent, m.msgid ?? m.message)) {
        sessionStorage.rbJoinError = t(m.msgid ?? m.message, m.params);
      }
      location.replace('/');
      return;
    }
    return toast(t(m.msgid ?? m.message, m.params));
  }
  const snapshot = [M.S2C_ROOM_STATE, M.S2C_BRIEFING, M.S2C_LANE_DRAFT, M.S2C_RECONNECT_REPLAY_LOG].includes(m.type);
  if (snapshot) intent = null;
  if (snapshot && m.rbProtocol !== RB_PROTOCOL_VERSION) {
    leaving = true;
    joined = false;
    ws.close();
    recovery.close();
    sessionStorage.rbJoinError = t('卫戍协议：拉锯战服务版本不匹配，请重新运行启动脚本并从新大厅进入');
    location.replace('/');
    return;
  }
  if (m.type === M.S2C_PONG || m.type === M.S2C_ROOM_CHAT) {
    if (g.mode !== 'room') return;
    if (m.row) g.chat = [...g.chat.slice(-29), m.row];
    else g.latency = Math.round(performance.now() - m.stamp);
    return ui();
  }
  if (m.settlement && (m.type === M.S2C_RECONNECT_REPLAY_LOG || m.type === M.S2C_MATCH_END)) {
    try {
      settle(localStorage, m.settlement);
      m.cups = commander(localStorage).cups;
    } catch { toast(t('战绩保存失败，请检查本机存储空间')); }
  }
  if (m.type === M.S2C_BRIEFING) {
    joined = true;
    recovery.close();
    recovery.local = null;
    sessionStorage['rb' + room] = m.token;
    history.replaceState(null, '', '#' + room);
    g = syncBriefing(g, m);
    return ui();
  }
  if (m.type === M.S2C_LANE_DRAFT) {
    joined = true;
    recovery.close();
    recovery.local = null;
    sessionStorage['rb' + room] = m.token;
    history.replaceState(null, '', '#' + room);
    g = { ...m, mode: 'draft', endAt: performance.now() + m.remaining };
    return ui();
  }
  if (m.type === M.S2C_DRAFT_STATUS) {
    if (g.mode !== 'draft' || g.draftId !== m.draftId) return;
    Object.assign(g, m);
    if (m.rejected) g.waiting = false;
    return ui();
  }
  if (m.type === M.S2C_ROOM_STATE) {
    joined = true;
    recovery.close();
    recovery.local = null;
    // The room keeps its seat token in memory. Only a running match has a replay checkpoint.
    sessionStorage.removeItem('rb' + room);
    sessionStorage.removeItem('rbIntent');
    history.replaceState(null, '', '#' + room);
    const previous = scene;
    if (previous) audio.playBgm('lobby');
    scene = drag = pan = gesture = null;
    touches.clear();
    g = { ...m, mode: 'room', online: g.online, latency: g.latency, deadline: Date.now() + m.remaining };
    if (previous) {
      document.querySelector('#drag')?.remove();
      clearTimeout(timeout);
      notice = '';
      try {
        previous.dispose();
      } catch (error) {
        console.warn(error);
      }
      field.replaceChildren();
    }
    ui();
    return;
  }
  if (m.type === M.S2C_RECONNECT_REPLAY_LOG) {
    joined = true;
    history.replaceState(null, '', '#' + room);
    if (g.token) sessionStorage['rb' + room] = g.token;
    if (g.returnRequested && m.winner) return returnRoom(true);
    const local = m.after != null ? recovery.local : null;
    recovery.local = null;
    if (local) {
      m.c = local.c;
      m.pool = local.pool;
    }
    const world = local?.live ?? recoverWorld(m.c, m.pool, m.self.id, local?.saved);
    world.queue = [];
    // Only the world needs the replay packets. Let consumed waves be collected.
    const { history: packets, ...state } = m;
    const messages = g.matchId && g.matchId === m.matchId ? g.messages || [] : [];
    g = { ...state, world, messages, mode: 'game', lastStep: performance.now(), panel: '', action: '', prev: 0 };
    g.finalTick = m.c.finale.startSec * m.c.sim.tickRateHz;
    g.warningTick = m.c.finale.warningSec * m.c.sim.tickRateHz;
    audio.playBgm(m.winner ? 'lobby' : 'combat');
    if (!scene && !m.winner) {
      audio.sfx('battleStart');
      try {
        scene = new RbScene3D(field, m.c, m.slot);
      } catch (error) {
        console.warn('Three initialization', error);
        g.blocked = true;
      }
    }
    g.skins = m.c.structureSkins;
    g.entering = true;
    if (g.blocked) recovery.show('blocked');
    // Rebuild delayed effects, attribution and both scopes from the same event stream.
    for (const packet of packets) world.enqueue(packet);
    g.sync = performance.now();
    g.reported = m.c.lanes ? 0 : world.events.length;
    const target = g.winner === 'INVALID' ? 0 : g.winner || g.shields.length || m.tick >= g.warningTick ? m.tick : bufferedTick();
    if (target - world.tick > 4) {
      g.preview = local?.preview && { ...local.preview, c: world.c, defs: world.defs, stats: world.stats };
      startCatchUp(target);
    } else {
      if (!g.blocked && !g.winner) recovery.show('assets');
      stepUntil(target);
      registerRoster();
    }
    ui();
    return;
  }
  if (g.mode !== 'game') return;
  if (m.type === M.S2C_COMMAND) {
    g.world.enqueue(m);
    if (m.slot !== g.slot) audio.sfx('danger', { volume: 0.45 });
    return;
  }
  if (m.type === M.S2C_LANE_CHECK) {
    g.checking = m.checking;
    // Wait for the corrected balance and mine snapshot, even when the check ends.
    g.confirmedMines = null;
    return ui();
  }
  if (m.type === M.S2C_COMMUNICATE) {
    logMessage({ slot: m.slot, team: m.team, name: m.name, text: m.text, emote: m.emote });
    if (m.slot !== g.slot) audio.sfx('emote', { volume: 0.6 });
    return ui();
  }
  if (m.type === M.S2C_CORE_SHIELD) {
    g.shields.push(m);
    battleNotice(N_('{side}主基地生命降至 {threshold}，伤害减免 {rate}%'), {
      side: m.side === 'BLUE' ? N_('蓝方') : N_('红方'), threshold: m.threshold, rate: Math.round(100 * m.reduction),
    }, m.tick);
    audio.sfx('danger');
  }
  if (m.type === M.S2C_FINALE_WARNING || m.type === M.S2C_FINALE) {
    if (m.type === M.S2C_FINALE) {
      g.world.enqueue(m);
      battleNotice(N_('最终决战开始'), null, m.tick);
    } else battleNotice(N_('距离最终决战还有 {n} 秒'), {
      n: (m.startTick - m.tick) / g.c.sim.tickRateHz,
    }, m.tick);
    advance(m.tick);
    audio.sfx('danger');
  }
  if (m.type === M.S2C_NUKE_INHERITED) {
    g.self.nukes = m.nukes;
    battleNotice(N_('队友离线，已继承核弹次数（{count}）'), { count: nukeCount(m.nukes) }, m.tick);
  }
  if (m.seats && m.type === M.S2C_WAVE_SPAWN_PACKET) {
    g.lastOrders = m.seats.filter((s) => s.spawns.some((u) => u.task === 'main'))
      .map(({ slot, side, lane }) => ({ slot, side, lane }));
  }
  if (m.type === M.S2C_LANE_ORDER || m.type === M.S2C_WAVE_SPAWN_PACKET || m.type === M.S2C_NUKE_SCHEDULED || m.type === M.S2C_TACTICAL_SKILL_SCHEDULED) g.world.enqueue(m);
  if (m.type === M.S2C_ROSTER) {
    g.players = m.players;
    g.activeBlue = m.activeBlue;
    g.activeRed = m.activeRed;
  }
  if (m.type === M.S2C_SPEED_STATE) {
    if (m.speed !== g.speed) battleNotice(N_('对局速度调整为 {speed}×'), { speed: m.speed }, m.tick);
    g.speedVote = m.speedVote;
    advance(m.tick, m.speed);
  }
  if (m.type === M.S2C_TEAMMATE_PLOT_SYNC && g.players[m.slot]?.side === g.self.side)
    Object.assign(g.players[m.slot], m);
  if (m.type === M.S2C_SELF_ECON_STATE) {
    if (g.c.lanes && m.confirmed != null) {
      if (m.confirmed < g.confirmed) return;
      g.confirmed = m.confirmed;
      g.confirmedMines = m.confirmedMines;
      g.checking = m.checking;
    }
    const old = g.self;
    const previousOffer = old.offer;
    const gain = (m.patch || m.self).funds - old.funds;
    if (gain > 0) g.credit = { gain, at: performance.now() };
    if (m.patch) Object.assign(g.self, m.patch);
    else {
      g.self = m.self;
      if (old.reservation && !g.self.reservation && m.tick < g.c.lanes.sixth) toast(t('已取消六阶预约'));
      for (const u of m.self.plotUnits) g.world.stats.register(u.unitId);
      if (old.offer && !m.self.offer && (m.self.plotUnits.length < old.plotUnits.length ||
          (old.wildcard && !m.self.wildcard))) audio.sfx('merge');
      else if (m.self.funds < old.funds) audio.sfx('buy');
      else if (m.self.offer && !old.offer) audio.sfx('pick');
    }
    if (
      !previousOffer ||
      !g.self.offer ||
      previousOffer.a !== g.self.offer.a ||
      previousOffer.b !== g.self.offer.b
    )
      g.mergeChoice = null;
    if (g.selected != null && !g.self.plotUnits.some((u) => u.id === g.selected)) g.selected = null;
  }
  if (m.type === M.S2C_RETURN_STATUS) {
    g.returns = m.returns;
    return ui();
  }
  if (m.type === M.S2C_MATCH_END) {
    if (g.winner) return;
    Object.assign(g, m);
    drag = pan = gesture = null;
    touches.clear();
    document.querySelector('#drag')?.remove();
    endTierPress();
    g.action = g.panel = '';
    g.inspect = g.plotInfo = g.communicate = null;
    if (g.winner === 'INVALID') {
      g.catching = false;
      audio.playBgm('lobby');
      return ui();
    }
    if (g.catching || m.tick - g.world.tick > 4) startCatchUp(m.tick);
    else stepUntil(m.tick);
    if (g.blocked || g.winner === 'DRAW' || g.c.lanes?.limit === m.tick || !scene || g.catching || settingsStore.get().rbReduceMotion)
      return showPersonal();
    prepareReport(g);
    g.ending = startEnding(g, scene, performance.now());
  }
  if (m.type === M.S2C_MILESTONE_CONFIRMED) {
    const ours = m.side === g.self.side;
    const message = m.event === 'TREASURE_DESTROYED' ? N_('击破模拟宝藏 · 全队每人 +{n} 资金')
      : m.event === 'OUTPOST_DESTROYED'
        ? ours ? N_('击破前哨 · 全队每人 +{n} 资金') : N_('己方前哨已被摧毁')
        : ours ? N_('击破假想敌：铳 +{n} 资金') : N_('己方假想敌：铳已被摧毁');
    battleNotice(message, { n: m.bounty }, m.tick);
  }
  if (m.type === M.S2C_HASH_MISMATCH_WARN) toast(t('战场状态不一致') + ' · ' + m.tick);
  if (m.tick && (m.type === M.S2C_TICK_HEARTBEAT || m.type === M.S2C_SELF_ECON_STATE)) advance(m.tick);
  // Apply simulation packets immediately. Coalesce routine UI work until paint.
  if (m.type === M.S2C_TICK_HEARTBEAT || m.type === M.S2C_TEAMMATE_PLOT_SYNC ||
      m.type === M.S2C_WAVE_SPAWN_PACKET || (m.type === M.S2C_SELF_ECON_STATE && m.patch)) {
    g.hudDirty = true;
    return;
  }
  ui();
}
function registerRoster() {
  for (const id of g.self.registered) g.world.stats.register(id, false);
  for (const u of g.self.plotUnits) g.world.stats.register(u.unitId);
}
function startCatchUp(target) {
  g.goal = target;
  if (g.catching) return;
  const world = g.world;
  g.catching = true;
  if (!g.blocked) recovery.show('replay', world.tick, target);
  setTimeout(() => catchUp(world), 0);
}
function catchUp(world) {
  if (world !== g.world || !g.catching) return;
  stepUntil(g.goal, performance.now() + 10);
  if (world.tick < g.goal && !world.lanes?.winner && !world.finale?.winner) {
    if (!g.blocked && ws?.readyState === 1) recovery.show('replay', world.tick, g.goal);
    setTimeout(() => catchUp(world), 0);
    return;
  }
  g.catching = false;
  g.preview = null;
  g.sync = performance.now();
  registerRoster();
  g.hudDirty = true;
  stepUntil(world.tick);
  if (!g.winner && !g.blocked && ws?.readyState === 1) recovery.show('assets');
  ui();
}
function advance(target, speed = g.speed) {
  if (target < g.tick || (target === g.tick && speed === g.speed)) return;
  const now = performance.now();
  if (target > g.tick) {
    // Keep the previous tick grid through small variations in packet arrival.
    const period = 100 / g.speed;
    const projected = g.sync + (target - g.tick) * period;
    g.sync = Math.max(now - period, Math.min(now, projected));
    g.tick = target;
  }
  if (speed !== g.speed) {
    // Convert both origins to the new time scale without moving the playhead.
    g.sync = now - (now - g.sync) * g.speed / speed;
    g.lastStep = now - (now - g.lastStep) * g.speed / speed;
    g.speed = speed;
  }
  if (g.catching && !g.winner) g.goal = Math.max(g.goal, bufferedTick());
}
function atCutover() {
  return g.c.lanes?.standard && g.tick === g.finalTick - 1;
}
function bufferedTick() {
  // The host waits for the last nine-tick interval before deploying the finale.
  return perf || atCutover() ? g.tick : g.tick - 2;
}
function safeTick(target) {
  // Lane spawns are published at the spawn tick. Other rooms may predict,
  // but never step into the finale before the host has locked the plots.
  if (g.world.c?.lanes) target = Math.min(target, g.tick);
  return g.tick < g.finalTick ? Math.min(target, g.finalTick - 1) : target;
}
function stepFrame(now) {
  const period = 100 / g.speed;
  const expected = Math.min(g.tick + 18, bufferedTick() + (now - g.sync) / period);
  const due = safeTick(Math.floor(expected + 1e-8));
  const tick = g.world.tick;
  if (due - tick >= 12) {
    // A suspended tab may be seconds behind. Bound both work and elapsed time.
    stepUntil(tick + 4, performance.now() + 6, now);
  } else {
    // Preserve sub-frame overshoot. Recover mild lag by at most 1/4 tick
    // per step, leaving the rest of each movement visible to the renderer.
    const cut = atCutover();
    const ready = cut || now - g.lastStep + 1e-6 >= period;
    const target = ready ? Math.min(due, tick + 1) : tick;
    const phase = cut ? 0 : Math.max(0, Math.min(.25, expected - target));
    stepUntil(target, undefined, now - phase * period);
  }
}
function playWarnings(w) {
  let quiet = false;
  for (const n of w.warnings) {
    if (n.triggerTick !== w.tick || !scene?.fog.point(n.x, n.y)) continue;
    if (!n.skill) return audio.sfx('danger');
    quiet = true;
  }
  if (quiet) audio.sfx('danger', { volume: 0.9 * 0.3 });
}
function stepUntil(target, deadline, stepTime) {
  const w = g.world;
  target = safeTick(target);
  const before = w.tick;
  while (w.tick < target && !w.lanes?.winner && !w.finale?.winner) {
    if (w.tick + 1 === g.finalTick && !perf) recovery.store.save(g, captureWorld, true, true);
    w.stepTick();
    if (w.lanes && !w.finale && !g.catching && !g.winner) {
      const wave = wavesSpawned(g.c, w.tick);
      if (w.tick + 95 === (g.c.spawning.firstWaveDelaySec + wave * g.c.spawning.turnIntervalSec) * 10)
        battleNotice(N_('距锁定还有 8 秒'), null, w.tick);
      for (const u of w.all) {
        if (u.side === g.self.side || u.task !== 'main' || !u.crossing || Math.abs(u.y) > MINE_Y - MINE_RADIUS) continue;
        const key = u.slot + '/' + u.lane + '/' + u.deployed;
        if ((g.seenForks ??= new Set()).has(key)) continue;
        g.seenForks.add(key);
        battleNotice(u.lane === 'north' ? N_('敌军进入北桥') : N_('敌军进入南桥'), null, w.tick);
      }
    }
    if (w.finale?.start === w.tick) {
      g.shields = [];
      if (g.tierPress) {
        clearTimeout(g.tierPress.timer);
        g.tierPress = null;
      }
      g.self.offer = g.selected = g.inspect = g.plotInfo = null;
      g.panel = '';
      g.book = 0;
      g.analysis = false;
      resetAction();
      scene?.look(0, 0, 22);
    }
    if (w.wave && !perf) {
      for (const u of g.self.plotUnits) w.stats.register(u.unitId);
      if (!g.catching) send(M.C2S_STATE_HASH, { tick: w.tick, hash: w.computeHash() });
    }
    if (deadline && performance.now() >= deadline) break;
    if (!g.catching && target - w.tick < 4 && w.warnings.length) playWarnings(w);
  }
  if (w.tick !== before) g.lastStep = stepTime ?? performance.now();
  if (g.catching) return;
  if (!perf && !deadline) recovery.store.save(g, captureWorld);
  // Rendering can predict up to 18 ticks ahead. The host rejects future milestones.
  g.reported ??= 0;
  if (w.lanes && performance.now() < (g.nextReport || 0)) return;
  let sent = 0;
  while (!perf && !g.winner && !w.finale && w.events[g.reported]?.tick <= g.tick) {
    const event = w.events[g.reported];
    if (w.c?.lanes && (event.event !== 'LANE_INTERVAL' || event.tick <= g.confirmed)) {
      g.reported++;
      continue;
    }
    if (!send(M.C2S_BATTLE_MILESTONE, w.c?.lanes ? { ...event, matchId: g.matchId } : event)) break;
    g.reported++;
    if (w.lanes && ++sent >= 40) {
      g.nextReport = performance.now() + 260;
      break;
    }
  }
}
async function loadSkins(state) {
  const { structureSkins } = await fetch('/data/rb_units_report.json').then((r) => r.json());
  state.skins = structureSkins;
}
function lobby() {
  if (g.mode === 'briefing') return briefing(g, send, ui, avatar, () => g);
  if (g.mode === 'draft') return laneDraft(g, send, ui, avatar);
  if (g.mode === 'home') return html`<div class="rb-loading" role="status">${t('正在连接服务器…')}</div>`;
  return html`<${WaitingRoom} g=${g} code=${room} send=${send} leave=${leave} toast=${toast} />`;
}

const wildcardHint = N_('将战术点拖到任意未锁定的 I 阶单位上合成。确认后消耗，自动合成不会使用。');
function wildcardIcon() {
  return html`<img class="unit-face" src="/assets/token/avatar/token_10066_closur_ourbase.png" alt="" />`;
}
function avatar(d) {
  if (!d || d.sword) return null;
  return html`<img
    class="unit-face"
    src=${unitFace(d)}
    alt=${recruitName(d) || ''}
  />`;
}
const elementNames = { erosion: N_('侵蚀'), neural: N_('神经'), burn: N_('灼燃'), apoptosis: N_('凋亡'), rampage: N_('狂躁') };
const roleNames = [N_('坦克'), N_('突击'), N_('输出'), N_('辅助'), N_('治疗')];
function unitButton(d, selected, open, offer) {
  return html`<button
    type="button"
    key=${d.id}
    class="unitPick"
    aria-pressed=${selected ? 'true' : 'false'}
    style=${{ '--rank': g.c.tierValuation.tierLabels[d.tier].color }}
    onClick=${open}
  >
    ${avatar(d)}<b class="tier">${g.c.tierValuation.tierLabels[d.tier].code}</b><span>${recruitName(d)}</span>
    ${offer?.ownedCount > 0 && html`<small class="ownedBadge">${t('已拥有 {n} 名', { n: offer.ownedCount })}</small>`}
  </button>`;
}
function lockButton(unit) {
  return html`<button class="plotLock" aria-pressed=${String(!!unit.locked)}
    onClick=${() => send(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId: unit.id })}>
    ${unit.locked ? t('解锁单位') : t('锁定单位')}
  </button>`;
}
// Safety confirmations belong to this view only. Do not restore on reconnect.
function clearConfirmation() {
  g.sale = g.demolition = null;
}
function saleButton(unit, tier) {
  const unlocked = !!g.self.levels.R;
  const armed = g.sale?.id === unit.id && performance.now() < g.sale.until;
  const refund = saleRefund(tier);
  return html`<button class=${'plotLock sellUnit' + (armed ? ' confirmDanger' : '')} disabled=${!unlocked}
    onClick=${() => {
      if (armed && g.sale?.id === unit.id && performance.now() < g.sale.until) {
        clearConfirmation();
        send(M.C2S_SELL_PLOT_UNIT, { plotUnitId: unit.id });
      } else g.sale = { id: unit.id, until: performance.now() + 5000 };
      ui();
    }}>${armed ? t('确认出售 (+{n})', { n: refund }) : t('出售 (+{n})', { n: refund })}</button>
    ${!unlocked && html`<small>${t('需先研究解除协议')}</small>`}`;
}
const tileText = {
  medical: [N_('医疗地块'), N_('每秒回复 3% 最大生命值。')],
  shield: [N_('盾牌地块'), N_('受到的伤害降低 15%，与其他减伤乘算。')],
  aim: [N_('瞄准地块'), N_('攻击射程增加 0.5 格。')],
  speed: [N_('加速地块'), N_('移动速度提高 20%。')],
  originium: [N_('源石地板'), N_('每秒损失 1.5% 最大生命值，攻击速度和攻击力各提高 15%。')],
};
function tileFacts(type) {
  if (!tileText[type]) return null;
  const [name, effect] = tileText[type];
  return html`<div class="tileFacts"><strong>${t(name)}</strong>
    <small>${t(effect)}</small><small>${t('VI 阶单位无法部署在战术地块上')}</small></div>`;
}
// A native summon may have no catalogue record. Keep errors in an optional
// detail view local, so a bad card cannot terminate the render loop.
const failedDetails = new WeakSet();
function liveDetail(u) {
  if (!u) return null;
  if (u.decoy) return html`<div class="detail"><strong>${t('最后部署')}</strong>
    <small>${t('生命')} ${Math.ceil(u.hp)} / ${u.maxHp}</small>
    <small>${t('防御')} ${u.def} · ${t('法抗')} ${u.res} · ${Math.max(0, Math.ceil((u.retireAt - g.world.tick) / 10))}s</small></div>`;
  if (!failedDetails.has(u)) {
    try {
      return defCard(u, u);
    } catch (error) {
      failedDetails.add(u);
      console.warn('RB unit details', u.unitId, error);
    }
  }
  return html`<div class="detail"><strong>${u.name || u.unitId}</strong>
    <small>${t('生命')} ${Math.ceil(u.hp)} / ${u.maxHp}</small></div>`;
}
function defCard(d, u, plotUnit, tile = u?.tactical) {
  if (!d) return null;
  const skill = operatorSkill(u ? g.world.defs[u.unitId] : d);
  const l = g.c.tierValuation.tierLabels[d.tier];
  const bonus = markedCard(g.self, plotUnit) ? .5 : calibrationBonus(u);
  const ammo = d.nativeAmmo?.max || d.casting?.ammo;
  const role = canonicalRole(d.role);
  const branch = (g.c.sim.branches ?? defaultBranches)[role];
  const oni = d.casting?.type === 'oni';
  const oniActive = oni && d.castUntil > g.world.tick;
  const haruka = d.casting?.type === 'haruka';
  const healingActive = haruka && g.world.tick >= d.effectAt && g.world.tick < d.castUntil;
  const ability = unitAbility(d);
  const ids = plotUnit && pair(g.self, g.world.defs, plotUnit.id);
  const point = g.self.wildcard;
  return html`<div class="detail" style=${{ '--rank': l.color }}>
    <div class="unitHead">
      ${avatar(d)}
      <div><b class="tier">${l.code}</b> <strong>${recruitName(d)}</strong>
        <small>${roleNames.includes(role) ? t(role) : t(roles[d.roleGroup])}</small>
      </div>
    </div>
    ${plotUnit && html`<div class="plotLockRow">
      ${lockButton(plotUnit)}
      ${saleButton(plotUnit, d.tier)}
      ${g.self.extraSlot && !onBench(plotUnit) && d.tier <= 2 && g.self.randomSpawnTargetPlotUnitId !== plotUnit.id &&
        html`<button class="plotLock" onClick=${() => send(M.C2S_ASSIGN_RANDOM_SPAWN, { plotUnitId: plotUnit.id, second:true })}>${t('第二增援')}</button>`}
      ${onBench(plotUnit) && !g.self.standard && html`<button class="plotLock" onClick=${() => {
        g.plotInfo = { slot: g.slot, key: 'bench', col: plotUnit.col, row: plotUnit.row };
        g.selected = null;
        ui();
      }}>${t(title.bench)}</button>`}
      ${ids && ids[1] !== point?.id && html`<button class="plotLock"
        onClick=${() => requestMerge(plotUnit.id)}>${d.tier === 5 ? t('2 合 1') : t('合成')}</button>`}
      ${point && d.tier === 1 && !plotUnit.locked && html`<button class="plotLock" title=${t(wildcardHint)}
        onClick=${() => send(M.C2S_REQUEST_MERGE, { a: plotUnit.id, b: point.id })}>${t(title.wildcard)} · ${t('合成')}</button>`}
      <small role="status">${plotUnit.locked && t('已锁定 · 不参与合成')}</small>
    </div>`}
    ${tileFacts(plotUnit ? tacticalAt(g.self, plotUnit.col, plotUnit.row) : tile)}
    ${bonus > 0 && html`<small>${t('射程校准')} · ${t('射程')} +0.5
        ${plotUnit && ' ×' + g.self.calibration.waves}</small>`}
    <div class="unitStats rb-num">
      ${[
        [t('生命'), u ? Math.ceil(u.hp) + ' / ' + u.maxHp : d.hp],
        [t('攻击'), Math.round(d.atk * (1 - (u?.weaken || 0)) * (oniActive || (haruka && healingActive) ? d.casting.scale : 1))],
        [t('防御'), Math.max(0, d.def - (u?.eroded || 0))],
        [t('法抗'), Math.max(0, d.res + (u?.chefRes || 0) - (u?.burnRes || 0) - (u?.frozen || u?.engineFrozen ? 15 : 0))],
        [t('嘲讽'), (u?.taunt ?? d.taunt ?? 0) + (u?.branchTaunt ?? branch?.taunt ?? 0)],
      ].map(([key, val]) => html`<span>${key}<b>${val}</b></span>`)}
    </div>
    ${branch && html`<small>${t('远距减伤上限')} ${reductionPercent(d, g.c.sim.falloff)}%</small>`}
    <div class="ability">${ability}</div>
    ${u?.chefHaste > 0 && html`<small>${t('攻击速度 +{aspd}', { aspd: u.chefHaste })} · ${t('法抗')} +${u.chefRes}</small>`}
    ${d.casting && html`<div class="skill">
      ${skill && html`<img class="unit-skill" src=${skill.icon} alt="" />`}
      <b>${skill ? 'S' + skill.slot + ' ' : ''}${t(d.casting.name)}</b>
      · ${d.casting.permanent ? t('持续生效') : d.casting.mobile ? t('移动施法') : t('站定施法')}
      <small>${skillHint(d.casting)}</small><small class="skillFacts">${skillFacts(d.casting)}</small>
    </div>`}
    ${ammo && html`<small class="skillFacts">${t('弹药')} · ${d.ammoMax ? d.rounds + ' / ' : ''}${ammo}</small>`}
    ${d.maxHp && d.enhancements && html`<small>${t('强化 {n}/{max}', { n: d.enhancements, max: d.nativeAmmo.max })}</small>`}
    ${d.maxHp && d.family === '1074' && html`<small>${d.dormant ? t('待命') : t('临战')}</small>`}
    ${d.engineShield > 0 && html`<small>${t('护盾')} · ${Math.ceil(d.engineShield)}</small>`}
    ${d.artsBarrier > 0 && html`<small>${t('法术屏障')} · ${Math.ceil(d.artsBarrier)}</small>`}
    ${d.sand > 0 && html`<small>${t('沙狱 · 攻击力 −70%')} · ${d.sand.toFixed(1)}s</small>`}
    ${d.engineHits && html`<small>${t('受击计数 · 剩余 {n} 次', { n: d.hp })}</small>`}
    ${d.charges != null && html`<small>${t('剩余充能 {n}', { n: d.charges })}</small>`}
    ${d.elementAura && html`<small>${t('火山灰疗愈 · 生命上限 +{hp}% · 元素损伤降低 {ep}%', {
      hp: Math.round(d.hpAura * 1000) / 10, ep: Math.round(d.elementAura * 1000) / 10,
    })}</small>`}
    ${d.layers?.length > 0 && html`<small>${t('阂断骤雪 · 攻防强化 {n} 层', { n: d.layers.length })}</small>`}
    ${d.lockUntil > g.world.tick && html`<small>${t('我执 · 禁疗 · {n}s', { n: Math.ceil((d.lockUntil - g.world.tick) / 10) })}</small>`}
    ${d.palsy > 0 && html`<small>${t('麻痹')} × ${d.palsy}</small>`}
    ${d.leader === '2039' && d.stage === 1 && html`<small>${t('变身充能')} · ${d.charge} / ${d.bossData.skills.change.cost}</small>`}
    ${d.leader === '2039' && d.changeReady > g.world.tick && html`<small>${t('变身冷却剩余 {n} 秒', { n: Math.ceil((d.changeReady - g.world.tick) / 10) })}</small>`}
    ${d.phaseName && html`<small>${t('阶段')} · ${d.phaseName} ${d.invulnerable ? t('无敌') : ''} ${d.focusCount ? t('专注') + ' × ' + d.focusCount : ''}</small>`}
    ${d.nativeMode && html`<small>${d.nativeMode} · ${(d.air ?? d.roleGroup === 'AIR') ? t('空中') : t('地面')}${d.supportOnly || d.pulseOnly || d.engineSilent ? ' · ' + t('无普攻') : d.range < 2 ? t('近战') : t('远程')}</small>`}
    ${d.maxHp && html`<small>${[d.hitShield ? t('抵挡 {n} 次', { n: d.hitShield }) : '', d.refraction ? t('折射 +{n} 法抗', { n: d.refraction }) : '', d.axe ? t('连击') + ' × ' + d.axe : '', d.defDown ? t('破甲') : '', d.command ? t('传令兵强化') : '', d.physicalDR ? t('御4 物理减伤 {n}%', { n: Math.round(100 * d.physicalDR) }) : '', d.timed?.['ab:mrfly'] ? t('护障 法抗 +30') : '', d.eroded ? t('侵蚀减防') + ' ' + d.eroded : '', d.bleed ? t('流血') : '', d.burnRes ? t('灼燃减抗') + ' ' + d.burnRes : '', d.apoptosisNext ? t('凋亡') : '', d.timed?.['ab:frost'] ? t('寒霜减速') : '', d.duel ? t('决斗') : '', d.dragon ? t('烈焚灼息') : '', d.frozen || d.engineFrozen ? t('冻结') : d.stun ? t('眩晕') : d.cold ? t('寒冷') : '', (d.timed?.['ab:exposed'] || focusVulnerable(d, g.world.tick)) ? t('易伤') : ''].filter(Boolean).join(' · ')}</small>`}
    ${Object.entries(d.gauges || {})
      .filter(([, amount]) => amount > 0)
      .map(
        ([name, amount]) =>
          html`<small>${t('{element}损伤', { element: t(elementNames[name]) })} ${Math.min(g.c.sim.elementGaugeMax - 1, Math.round(amount))} / ${g.c.sim.elementGaugeMax}</small>`,
      )}
    ${d.elem && html`<small>${t('爆发基础伤害 · 神经 1000，灼燃和侵蚀 1200，凋亡 15 秒共 1500。')}</small>`}
    ${d.elem?.type === 'neural' && !d.immunities?.stun && html`<small>${t('神经损伤爆发会打断普攻前摇、蓄力和引导。')}</small>`}
    ${d.procEvery && html`<small>${t('每第 {n} 次攻击触发控制', { n: d.procEvery })}</small>`}
    ${d.frostBonus && html`<small>${t('对减速单位伤害提高 55%')}</small>`}
    ${d.chillOnDeath && html`<small>${t('自爆附加寒冷')}</small>`}
    ${d.selfRegen && html`<small>${t('每秒恢复 2% 生命')}</small>`}
    ${d.maxTargets && html`<small>${t('同时攻击 {n} 个目标', { n: d.maxTargets })}</small>`}
    ${d.lift && html`<small>${t('浮空')}</small>`}
    ${d.healOnly && (!haruka || healingActive) && html`<small>${t('医疗 · 最多 {n} 人', { n: d.healCount || 1 })}${d.regen ? ' · ' + t('局部缓回') : ''}</small>`}
    ${d.retreating && html`<small>${t('转移至后排')}</small>`}
    ${(d.regen || d.traits.includes('armorAura')) && html`<small>${t('光环半径 {n} 格', { n: g.c.sim.auraRadius })}</small>`}
    ${
      d.supportOnly || d.pulseOnly
        ? html`<small
            >${d.auraRange ? t('作用半径 {n} 格', { n: d.auraRange + (plotUnit ? bonus : 0) }) + ' · ' : ''}${t('移速')} ${+d.speed.toFixed(2)}</small
          >`
        : html`<small>
              ${healingActive ? t('治疗半径 {r} 格', { r: d.casting.radius }) : d.healOnly && !haruka ? t('治疗半径 {r} 格', { r: plotUnit ? basicHealRange(d) + bonus : basicHealRange(d) }) : t('射程') + ' ' + Number((d.range + bonus + (oniActive ? 1 : 0)).toFixed(2))} · ${t('间隔')}
              ${(u ? actionInterval(u) / 10 : d.bat).toFixed(1)}s\u3000${d.damageType === 'TRUE' || d.traits.includes('trueDamage') ? t('真实') : d.damageType === 'ARTS' ? t('法术') : t('物理')}</small
            >
            <small
              >${d.golem ? t('攻城') : d.targetMask === 'GROUND' ? t('仅对地') : d.targetMask === 'AIR_FIRST' ? t('优先对空') : t('对空对地')} · ${t('移速')}
              ${+d.speed.toFixed(2)}${d.trueSight ? ' · ' + t('反隐') : ''}</small
            >`
    }
  </div>`;
}
function roster() {
  const pool = g.deck ? Object.fromEntries(Object.entries(g.pool).map(([tier, row]) =>
    [tier, row.filter((d) => g.deck.includes(d.id))])) : g.pool;
  const active = pool[g.book].find((d) => d.id === g.bookChoice);
  const labels = g.c.tierValuation.tierLabels;
  const limit = g.c.rules.maxUnitsByTier[g.book];
  const owned = g.self.plotUnits.filter((v) => !onBench(v) && g.world.defs[v.unitId].tier === g.book).length;
  return html`<div class="veil">
    <section class="roster" role="dialog" aria-modal="true" aria-label=${t('本局图鉴')}>
      <button
        class="close"
        onClick=${() => {
          g.book = 0;
          ui();
        }}
      >
        ${t('关闭')} ×
      </button>
      <h2>${t('本局图鉴')} <small>${g.c.lanes ? Object.values(pool).flat().length : Object.keys(g.world.defs).length}</small></h2>
      <small class="defenseNote" hidden=${!!g.c.lanes}>${t('蓝方主基地为假想敌：胄，红方为假想敌：械。假想敌：铳的物理攻击无视 {rate}% 防御力。主基地普攻与脉冲造成真实伤害。', {
        rate: g.c.structuresBlue.statue.ignoreDefPct * 100,
      })}</small>
      ${limit && html`<small style=${{ color: labels[g.book].color }}>
        ${t('{tier} 阶人数 {n}/{max}', { tier: labels[g.book].code, n: owned, max: limit })}
      </small>`}
      <nav>
        ${Object.keys(pool).map(
          (k) =>
            html`<button
              disabled=${!pool[k].length}
              style=${{ '--rank': labels[k].color }}
              class=${g.book === +k ? 'active' : ''}
              onClick=${() => {
                g.bookChoice = null;
                g.book = +k;
                ui();
              }}
            >
              ${labels[k].code} · ${pool[k].length || t('预留')}
            </button>`,
        )}
      </nav>
      <div class=${active ? 'unitBrowser expanded' : 'unitBrowser'}>
        <div class="rosterList" key=${g.book}>
          ${pool[g.book].map((d) =>
            unitButton(d, d === active, () => {
              g.bookChoice = d === active ? null : d.id;
              ui();
            }),
          )}
        </div>
        ${
          active &&
          html`<aside class="unitSheet" key=${active.id}>
            <button
              class="foldUnit"
              aria-label=${t('收起详情')}
              onClick=${() => {
                g.bookChoice = null;
                ui();
              }}
            >
              ×</button
            >${defCard(active)}
          </aside>`
        }
      </div>
    </section>
  </div>`;
}
function meter(green, left, total) {
  if (!(left > 0 && total > 0)) return null;
  const fraction = proportion(left, total);
  const n = Math.ceil(left / 10);
  return html`<span class=${'rb-countdown ' + (green ? 'researching' : 'cooling')}
    aria-label=${green ? t('研究中 · 还剩 {n} 秒', { n }) : t('冷却中 · 还剩 {n} 秒', { n })}>
    <i class="rb-cmd-cd-sweep" style=${fillStyle(1 - fraction)}></i>
    <i class="rb-cmd-cap" style=${{ transform: 'translateX(' + (-100 * fraction) + '%)' }}></i>
    <span class="rb-cmd-cd-text rb-num">${t('{n}s', { n })}</span>
  </span>`;
}
function researchKeys(p) {
  return [p.levels.C ? 'D' : 'C', 'U', 'R', ...(p.postCount ? ['M', 'F', 'H'] : ['B', 'M'])];
}
function commandMeters(p, c, tick, full, lockTicks) {
  // Independent projects can run together. The dock counts down the next completion.
  let next;
  for (const k of researchKeys(p)) {
    if (p.queue[k] > tick && (!next || p.queue[k] < p.queue[next])) next = k;
  }
  return {
    S: !full && meter(false, p.cooldowns.tower - tick, c.economy.pylon.cooldownSec * 10),
    N: p.nukes.sources.length > 0 && meter(false, lockTicks - tick, lockTicks),
    Z: meter(true, p.queue.C - tick, c.tech.engineeringBay.randomSpawnUnlock.researchTimeSec * 10),
    engineeringBay: next && meter(true, p.queue[next] - tick, research(c, p, next).seconds * 10),
  };
}
function cooldownText(end, tick) {
  return end > tick ? t('冷却中 · 还剩 {n} 秒', { n: Math.ceil((end - tick) / 10) }) : t('已就绪');
}

function researchLine(p, k, tick) {
  const level = p.levels[k], max = research(g.c, p, k).max;
  let state;
  if (p.queue[k]) state = t('研究中 · 还剩 {n} 秒', { n: Math.max(0, Math.ceil((p.queue[k] - tick) / 10)) });
  else if (level && (k === 'B' || k === 'M')) state = t('已研究') + ' · ' + automationState(p, k);
  else if (level >= max) state = max === 1 ? t('已研究') : t('已满级');
  else if (k === 'U' && !p.ghostAcademy) state = t('需发射井');
  else if (k === 'U' && p.nukes.spent.length) state = t('发射后无法升级');
  else if (k === 'U' && !p.nukes.sources.length) state = t('次数已转交');
  else if (p.cooldowns[k] > tick) state = cooldownText(p.cooldowns[k], tick);
  else state = level ? t('可升级') : t('尚未研究');
  return html`<div class="plotFact"><span>${t(tech[k])} · ${level}/${max}</span><b>${state}</b></div>`;
}

function benchFacts() {
  if (g.self.standard) return t('候补可交换或合成，不参与出兵');
  if (g.c.lanes) return t('仅可存放 V 阶，待命时不出兵。');
  return t('仅限己方建筑区。存放 1 名 V、VI 阶干员，待命时不出兵、不参加决战、不占人数及对应阶位上限，无法标记额外刷兵或获得战术地块效果。拖到场上 V、VI 阶干员处可互换。首次存放不触发冷却，之后每次上下场或互换，所有观战席共享 180 秒冷却。');
}
function facilityFacts(p, key, tick) {
  if (key === 'bench') {
    if (g.self.standard) return html`<small>${benchFacts()}</small>`;
    const count = p.benches?.length ?? 0, max = g.c.economy.bench.maxCount;
    return html`<div class="plotFact"><span>${t('已建造 {count}/{max}', { count, max })}</span>
      <b>${count >= max && t('已达上限')}</b></div><small>${benchFacts()}</small>`;
  }
  if (key === 'scanner') return html`<small>${t('扫描半径 5 格，持续 8 秒')} ·
    ${cooldownText(Math.max(p.scanner?.ready || 0, p.cooldowns.scan || 0), tick)}</small>`;
  if (g.c.casual && workshopSkill[key] && key !== 'ghostAcademy') return html`<small>${workshopHint(key)} · 90s</small>`;
  if (key === 'engineeringBay') return researchKeys(p).map((k) => researchLine(p, k, tick));
  if (key === 'pylon') {
    const count = p.pylons.length, max = g.c.economy.pylon.baseMaxCount;
    return html`<div class="plotFact">
      <span>${t('已建造 {count}/{max}', { count, max })}</span>
      <b>${count >= max && !(p.cooldowns.tower > tick) ? t('已达上限') : cooldownText(p.cooldowns.tower, tick)}</b>
    </div>`;
  }
  const { sources, spent } = p.nukes;
  const inherited = [...new Set([...sources, ...spent])].filter((id) => id !== p.id);
  const launch = !p.ghostAcademy ? t('尚未建造')
    : sources.length ? cooldownText(g.c.tech.ghostAcademy.nuke.initialLockSec * 10, tick)
      : spent.length ? t('已用完') : t('次数已转交');
  return html`<div class="plotFact">
    <span>${t('核弹次数 {count}', { count: nukeCount(p.nukes) })}</span><b>${launch}</b>
  </div>
  ${g.c.casual ? html`<div class="plotFact"><span>${t(tech.U)} · ${p.levels.U}/${g.c.tech.ghostAcademy.nuke.powerUpgrade.maxLevel}</span></div>
    <small>${workshopHint(key)}</small>` : researchLine(p, 'U', tick)}
  ${inherited.map((id) => {
    const name = seatName(g.players[id - 1]);
    const source = t('{seat} 号位', { seat: id }) + (name ? ' · ' + name : '');
    return html`<small class="skillFacts">${t('继承自 {source}', { source })}</small>`;
  })}`;
}

// Resolve against each current roster. Never pass a teammate's copy to the
// editable plot controls, even when an update replaces the entire player.
function plotReadout({ slot, key, id, col, row }, tick) {
  const owner = g.players[slot];
  if (!owner || owner.side !== g.self.side || g.world.finale || g.winner) return null;
  const p = slot === g.slot ? g.self : owner;
  const unit = key === 'unit' && p.plotUnits.find((u) => u.id === id);
  if (key === 'unit' && !unit) return null;
  if (key === 'wildcard' && p.wildcard?.id !== id) return null;
  if (workshopSkill[key] && !p[key]) return null;
  if ((key === 'bench' || key === 'pylon') && facilityAt(p, col, row) !== key) return null;
  const side = p.side === 'BLUE' ? t('蓝方') : t('红方');
  return html`<div class="plotReadout">
    <div class="plotOwner">
      <img src=${seatFace(owner)} alt="" /><b>${seatName(owner)}</b>${slot !== g.slot && html`<small>${t('{side} {seat} 号位 · 只读', { side, seat: slot + 1 })}</small>`}
      ${unit?.locked && html`<small class="plotLocked">${t('已锁定 · 不参与合成')}</small>`}
    </div>
    ${key === 'wildcard' ? html`<div class="detail">
      <div class="unitHead">${wildcardIcon()}<strong>${t(title.wildcard)}</strong></div>
      <small>${t(wildcardHint)}</small>
    </div>` : key === 'tile' ? html`<div class="detail">${tileFacts(tacticalAt(p, col, row))}</div>`
      : unit ? defCard(g.world.defs[unit.unitId], null, null, tacticalAt(p, unit.col, unit.row)) : html`<div class="detail">
      <strong>${key === 'bench' && g.self.standard ? t('候补') : t((g.c.casual && workshopNames[key]) || title[key === 'pylon' ? 'S' : key])}</strong>
      ${key === 'ghostAcademy' && p.ghostAcademy && html`<span class="plotBuilt">${t('已建成')}</span>`}
      ${facilityFacts(p, key, tick)}
      ${key === 'pylon' && html`<small>${t('每 {s} 秒产出 {n} 资金', {
        s: g.c.economy.pylon.tickIntervalSec, n: g.c.economy.pylon.crystalPerTick,
      })}</small>`}
      ${!g.self.standard && slot === g.slot && (key === 'pylon' || key === 'bench') &&
        !(g.c.casual && tick >= g.c.finale.stopSec * 10) && demolitionButton(key, col, row)}
      ${slot === g.slot && key === 'ghostAcademy' && html`<small>${g.c.casual ? t('拖到战场释放') : t('拖动发射井或核弹按钮瞄准，松开释放。')}</small>`}
    </div>`}
  </div>`;
}

function demolitionButton(key, col, row) {
  const armed = g.demolition?.col === col && g.demolition.row === row && performance.now() < g.demolition.until;
  return html`<small>${t('拆除不退还资金，建造冷却保持不变。')}</small>
    <button class=${'plotLock demolition' + (armed ? ' confirmDanger' : '')}
      onClick=${() => {
        if (key === 'bench' && g.self.plotUnits.some((u) => u.col === col && u.row === row))
          return toast(t('请先移走观战席上的干员'));
        if (!armed || !(g.demolition?.until > performance.now())) {
          g.demolition = { col, row, until: performance.now() + 4000 };
          return ui();
        }
        if (g.plotInfo?.slot === g.slot && facilityAt(g.self, col, row) === key)
          send(key === 'bench' ? M.C2S_DEMOLISH_BENCH : M.C2S_DEMOLISH_PYLON, { col, row });
        cancel();
      }}>${armed ? t('确认拆除') : t('拆除')}</button>`;
}
function tierLabel(level) {
  return g.c.tierValuation.tierLabels[level].code;
}
function automationState(p, key) {
  if (key === 'B') return (p.autoBuy ? t('开') : t('关')) + ' · ' + (p.autoBuyReserve ?? 0);
  return (p.autoMerge ? t('开') : t('关')) + ' · ' + tierLabel(p.autoMerge || p.autoMergeTier || 2);
}

// Capture the pointer on the original button. The strip is a visual overlay,
// so dragging outside the dock never reaches the world or triggers W.
function beginTierPress(ev, kind, level) {
  ev.stopPropagation();
  if (ev.button !== 0 || g.tierPress || drag || touches.size) return;
  const button = ev.currentTarget;
  button.setPointerCapture(ev.pointerId);
  g.suppressTierClick = null;
  let choices = kind === 'B' ? BUY_RESERVES : kind === 'M' ? [2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
  if (g.self.standard && kind === 'M') choices = [2, 3];
  else if (g.c.lanes && !g.self.standard && kind !== 'B') choices = choices.filter((n) => n <= 5);
  const press = g.tierPress = { kind, level, choices, id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  press.timer = setTimeout(() => {
    if (g.tierPress !== press || !button.isConnected) return;
    const rect = button.getBoundingClientRect();
    press.width = Math.min(window.innerWidth - 16, press.choices.length * 44);
    press.left = Math.max(8, Math.min(window.innerWidth - press.width - 8, rect.left + (rect.width - press.width) / 2));
    press.top = Math.max(4, rect.top - 52);
    press.open = true;
    ui();
  }, 350);
}
function tierAt(press, ev) {
  const x = ev.clientX - press.left, y = ev.clientY - press.top;
  if (x < 0 || x >= press.width || y < 0 || y > 44) return null;
  return press.choices[Math.floor(x * press.choices.length / press.width)];
}
function moveTierPress(ev) {
  ev.stopPropagation();
  const press = g.tierPress;
  if (!press?.open || press.id !== ev.pointerId) return;
  const hover = tierAt(press, ev);
  if (hover === press.hover) return;
  press.hover = hover;
  ui();
}
function endTierPress(ev, commit = false) {
  const press = g.tierPress;
  if (!press || (ev && press.id !== ev.pointerId)) return;
  ev?.stopPropagation();
  clearTimeout(press.timer);
  g.tierPress = null;
  if (!press.open && commit && !(Math.hypot(ev.clientX - press.x, ev.clientY - press.y) >= dragThreshold))
    return; // A short tap uses the normal click event.
  g.suppressTierClick = press.kind;
  const tier = press.open && commit ? tierAt(press, ev) : null;
  if (tier != null && press.kind === 'B') send(M.C2S_SET_AUTOMATION, { key: 'B', reserve: tier });
  if (tier && press.kind === 'M') send(M.C2S_SET_AUTOMATION, { key: 'M', tier });
  if (tier && press.kind === 'highlight') {
    g.highlightTarget = tier;
    if (g.highlightTier) g.highlightTier = tier;
  }
  ui();
}
function tierStrip() {
  const p = g.tierPress;
  if (!p?.open) return null;
  return html`<div class="tierStrip" style=${{ left: p.left, top: p.top, width: p.width }}>
    ${p.choices.map((tier) =>
      html`<b key=${tier} class=${tier === (p.hover ?? p.level) ? 'chosen' : ''}>${p.kind === 'B' ? tier : tierLabel(tier)}</b>`)}
  </div>`;
}
function tierButton(kind) {
  const merge = kind === 'M', buy = kind === 'B', p = g.self;
  const level = buy ? p.autoBuyReserve ?? 0
    : merge ? p.autoMerge || p.autoMergeTier || 2 : g.highlightTarget || 1;
  const enabled = !!(buy ? p.autoBuy : merge ? p.autoMerge : g.highlightTier);
  const label = buy ? t('自动购买') : merge ? t('自动合成') : t('等阶高亮');
  const state = buy ? automationState(p, kind) : (enabled ? t('开') : t('关')) + ' · ' + tierLabel(level);
  return html`<button class="tierFilter" data-auto=${buy || merge ? kind : undefined}
    aria-label=${label + ' · ' + state} aria-pressed=${enabled}
    title=${label + ' · ' + (buy ? t('单击切换开关，长按滑动选择预留资金，松手确认。') : t('单击切换开关，长按滑动选择阶位，松手确认。'))}
    onContextMenu=${(ev) => ev.preventDefault()}
    onKeyDown=${(ev) => { if (ev.key === 'Enter' || ev.key === ' ') g.suppressTierClick = null; }}
    onPointerDown=${(ev) => beginTierPress(ev, kind, level)}
    onPointerMove=${moveTierPress}
    onPointerUp=${(ev) => endTierPress(ev, true)}
    onPointerCancel=${(ev) => endTierPress(ev)}
    onLostPointerCapture=${(ev) => endTierPress(ev)}
    onClick=${(ev) => {
      ev.stopPropagation();
      if (g.suppressTierClick === kind) {
        g.suppressTierClick = null;
        return;
      }
      if (buy) send(M.C2S_SET_AUTOMATION, { key: 'B', value: !enabled });
      else if (merge) send(M.C2S_SET_AUTOMATION, { key: 'M', enabled: !enabled });
      else {
        g.highlightTier = enabled ? 0 : level;
        ui();
      }
    }}>${label} · ${state}</button>`;
}
function sortPlot() {
  if (g.winner || g.self.offer || g.world.finale || drag || g.tierPress) return;
  if (!send(M.C2S_QUICK_SORT)) return toast(t('连接中断，正在恢复…'));
  cancel();
}
function researchHotkey(key) {
  return settingsStore.get().rbResearchKeys[key === 'D' ? 'C' : key];
}
function researchPanel(p, c, tick) {
  const power = c.tech.ghostAcademy.nuke.powerUpgrade.innerTrueDamageByLevel;
  const effects = {
    F: t('补防前半程移速增加 25%'),
    H: t('驻军脱战每秒恢复 6% 生命'),
    C: t('指定 1 名 I 或 II 阶单位'),
    D: t('当前每波 {min}–{max} 名', randomSpawnBounds(c, p.levels.D)),
    U: t('内圈伤害') + ' ' + power[p.levels.U],
    R: t('允许出售备战单位，返还该阶造价的 50%'),
    B: t('单击切换开关，长按滑动选择预留资金，松手确认。'),
    M: t('单击切换开关，长按滑动选择阶位，松手确认。'),
  };
  return html`<section class="panel" aria-label=${t('作战中心')}>
    <h3>
      ${t('作战中心')}<button aria-label=${t('关闭')}
        onClick=${() => {
          g.panel = '';
          ui();
        }}
      >
        ×
      </button>
    </h3>
    ${researchKeys(p).map((k) => {
      const r = research(c, p, k),
        lv = p.levels[k],
        studying = p.queue[k] > tick,
        remaining = (studying ? p.queue[k] : p.cooldowns[k] || 0) - tick;
      // Cooldown starts on payment. After research, sweep over the remaining cooldown.
      const previous = studying ? r : research(c, { levels: { [k]: Math.max(0, lv - 1) } }, k);
      const span = 10 * (studying ? r.seconds : previous.cd - previous.seconds);
      const timed = remaining > 0 && (studying || lv < r.max) && !(k === 'U' && p.nukes.spent.length);
      const reason =
        k === 'U' && !p.ghostAcademy
          ? t('需发射井')
          : k === 'U' && (p.nukes.spent.length || !p.nukes.sources.length)
            ? t('已发射')
            : lv >= r.max
              ? t('已满级')
              : '';
      return html`<button
        key=${k} data-research=${k} data-short=${!timed && !reason && r.cost > p.funds} title=${effects[k]}
        disabled=${timed || !!reason || r.cost > p.funds}
        onClick=${() => send(M.C2S_START_UPGRADE, { key: k })}
      >
        ${researchHotkey(k) && html`<kbd>${researchHotkey(k)}</kbd>`} <strong>${t(tech[k])}${r.max > 1 ? ' ' + t('Lv.{level}/{max}', { level: lv, max: r.max }) : ''}</strong>
        <span class="research-cost">${timed ? meter(studying, remaining, span)
          : reason || t('◆ {cost} / {seconds}s', { cost: r.cost, seconds: r.seconds })}</span>
        ${!timed && html`<small>${effects[k]}</small>`}
      </button>`;
    })}
    <p>${t('额外刷兵仅可标记一个 I 或 II 阶单位。核弹发射后无法继续升级。')}</p>
  </section>`;
}
function speedButton() {
  const vote = g.speedVote;
  if (!vote) return null;
  const mine = vote.agreed.includes(g.slot);
  const label = mine ? t('取消 1.5× 倍速投票') : t('同意 1.5× 倍速');
  const count = vote.agreed.length + '/' + vote.need;
  return html`<button
    class=${'rb-glass-pill rb-speed rb-num' + (vote.on ? ' is-on' : '')}
    aria-pressed=${String(mine)}
    aria-label=${label + ' ' + count}
    title=${label}
    disabled=${!!g.winner || performance.now() < g.voteAfter}
    onKeyDown=${(e) => e.stopPropagation()}
    onClick=${() => {
      g.voteAfter = performance.now() + 300;
      send(M.C2S_SPEED_VOTE, { agree: !mine });
      ui();
    }}
  >
    1.5× ${count}<small>${vote.on ? t('已加速') : mine ? t('已投票') : t('投票加速')}</small>
  </button>`;
}
function toggleFootprints() {
  scene.showFootprints = !scene.showFootprints;
  localStorage.setItem('rbShowFootprints', scene.showFootprints ? '1' : '0');
  ui();
}
function openOverlay(key) {
  g.communicate = key === 'comms';
  g.exit = key === 'menu';
  g.settings = key === 'settings';
  g.book = key === 'book' ? 1 : 0;
  g.bookChoice = null;
  g.panel = '';
  cancel();
}
function alerts(w) {
  if (g.winner || w.finale) return null;
  const pending = w.tick >= g.warningTick;
  const shields = (g.shields || []).filter((s) => w.tick < s.until);
  if (!pending && !shields.length) return null;
  return html`<div class="battleAlerts" role="status">
    ${pending && html`<div class="lastCall">
      ${w.tick - g.warningTick < 60 && g.finalTick - g.warningTick === 3000
        ? t('距离最终决战还有 5 分钟') : t('最终决战倒计时')}
      <b>${time(Math.ceil((g.finalTick - w.tick) / 10) * 10)}</b>
    </div>`}
    ${shields.map((s) => html`<div key=${s.side + s.threshold} class=${s.side === 'BLUE' ? 'blue' : 'red'}>
      ${t(CORE_MODELS[s.side].name)} · ${t('{side}主基地生命降至 {threshold}，伤害减免 {rate}%', {
        side: s.side === 'BLUE' ? t('蓝方') : t('红方'), threshold: s.threshold, rate: Math.round(100 * s.reduction),
      })}<b>${Math.ceil((s.until - w.tick) / 10)}s</b>
    </div>`)}
  </div>`;
}
// Adapt both lane-panel views before Preact commits any width to the DOM.
function projectGauge(node) {
  if (Array.isArray(node)) return node.forEach(projectGauge);
  const props = node?.props;
  if (!props) return;
  if (props.class !== 'stormGauge') return projectGauge(props.children);
  const value = props['aria-valuenow'];
  props.children.props.style = fillStyle(Math.abs(value), 100);
}

function coreBar(world, side) {
  const blue = side === 'BLUE';
  const label = t(CORE_MODELS[side].name);
  const boss = world.all.find((u) => u.kind === 'boss' && u.side === side);
  const hp = Math.max(0, Math.ceil(boss?.hp || 0));
  const max = boss?.maxHp || g.c.structuresBlue.boss.hp;
  const ratio = proportion(hp, max);
  const team = blue ? t('蓝方') : t('红方');
  return html`<div class=${'rb-core ' + (blue ? 'blue' : 'red')}>
    <div><img src=${'/assets/local/rb/faces/' + CORE_MODELS[side].modelId + '.png'} alt="" /><span>${label}</span><b class="core-team">${team}</b>
      <strong class="rb-num">${hp.toLocaleString()}</strong>
      <small class="rb-num">${(100 * ratio).toFixed(1)}%</small></div>
    <div class="rb-core-track" role="meter" aria-label=${team + ' · ' + label} aria-valuenow=${hp}
      aria-valuemin="0" aria-valuemax=${max} style=${{ '--health': ratio }}></div>
  </div>`;
}

const isBuildingCard = (key) => key === 'S' || key === 'bench' || !!(g?.c?.lanes && buildKey(key));
function buildingCost(key) {
  if (key === 'S') return pylonCost(g.c, g.self);
  return key === 'bench' ? g.c.economy.bench.cost : g.c.tech[key].buildCost;
}
function buildError(key) {
  const { self: p, c, world } = g;
  if (key === 'bench' && p.benches.length >= c.economy.bench.maxCount) return t('观战席已达上限');
  if (key === 'S') {
    if (p.pylons.length >= c.economy.pylon.baseMaxCount) return t('已达资源开采站上限');
    if (p.cooldowns.tower > world.tick) return cooldownText(p.cooldowns.tower, world.tick);
  }
  if (p.funds < buildingCost(key)) return t('资金不足');
  return '';
}
function laneFacilityRow(p, key, tick, progress) {
  const built = key !== 'bench' && !!p[key];
  const shortcut = key === 'engineeringBay' ? 'A' : key === 'ghostAcademy' ? 'G' : '';
  const error = !built && buildError(key);
  const armed = g.demolish === key;
  return html`<div class="laneBuildRow" key=${key}>
    <button data-build=${key} data-built=${built} data-short=${!!error}
      onPointerDown=${(ev) => {
        if (built || ev.button !== 0) return;
        if (error) return toast(error);
        startCard(ev, key, true);
      }}
      onClick=${(ev) => {
        if (built) return openFacility(key);
        if (ev.detail === 0) return error ? toast(error) : choose(key);
      }}>
      <i class="cmd-icon" data-key=${key} aria-hidden="true"></i>
      <span><strong>${t(title[key])}</strong> ${shortcut && html`<kbd>${shortcut}</kbd>`}
        ${key === 'scanner' && (built ? facilityFacts(p, key, tick) : html`<small>${t('扫描半径 5 格，持续 8 秒')}</small>`)}
        ${key === 'bench' && html`<small>${t('已建造 {count}/{max}', { count: p.benches.length, max: g.c.economy.bench.maxCount })} · ${benchFacts()}</small>`}
      </span>
      <b>${built ? html`${t('打开')} ${key === 'engineeringBay' && progress}`
        : key === 'bench' && p.benches.length >= g.c.economy.bench.maxCount ? t('已达上限') : '◆ ' + buildingCost(key)}</b>
    </button>
    ${built && html`<button data-demolish=${key} aria-pressed=${armed} title=${t('拆除返还一半')}
      onClick=${() => {
        if (!armed) { g.demolish = key; return ui(); }
        send(M.C2S_DEMOLISH_TECH, { key });
        togglePicker();
      }}>${armed ? t('确认拆除') : t('拆除')}<small>${t('拆除返还一半')}</small></button>`}
  </div>`;
}
// Each silhouette remains readable without color, including in a second row.
const workshopSkill = { engineeringBay: 'suppress', converter: 'pulse', ghostAcademy: 'nuke' };
const tacticalNames = {
  suppress: N_('抑制力场'), pulse: N_('过载脉冲'), nuke: title.N,
  nearl2: N_('逐夜烁光'), yu: N_('灶里乾坤'), shu: N_('召唤炎佑'),
};
const workshopNames = Object.fromEntries(Object.entries(workshopSkill).map(([key, skill]) => [key, tacticalNames[skill]]));
// These describe the active on the button. Shu deploys Yan You here, not her S3.
const tacticalArt = {
  nearl2: { charId: 'char_1014_nearl2', slot: 2 },
  yu: { charId: 'char_2026_yu', slot: 3 },
  shu: { modelId: 'enemy_9012_acloon' },
};
function skillGlyph(key) {
  const art = tacticalArt[key];
  if (art) {
    const face = unitFace(art), icon = operatorSkill(art)?.icon;
    return html`<img class="skillGlyph" data-glyph=${key} src=${icon || face} alt="" draggable="false"
      onError=${e => {
        const img = e.currentTarget;
        if (img.getAttribute('src') === icon) img.src = face;
        else img.hidden = true;
      }} />`;
  }
  let mark;
  switch (key) {
    case 'suppress':
      mark = html`<g>
        <path d="M15 6h10v5L11 25H6V15h9zM25 34H15v-5l14-14h5v10h-9z"/>
        <path fill="none" stroke="currentColor" stroke-width="3.5" d="M5 35 35 5"/>
      </g>`;
      break;
    case 'pulse':
      mark = html`<g>
        <path d="M23 2 11 22h8l-2 16 13-21h-9z"/>
        <path fill="none" stroke="currentColor" stroke-width="3" d="M9 8a16 16 0 0 0 0 24M31 8a16 16 0 0 1 0 24M12 13a11 11 0 0 0 0 14M28 13a11 11 0 0 1 0 14"/>
      </g>`;
      break;
    case 'nuke':
      mark = html`<g>
        <circle cx="20" cy="20" r="3.8"/>
        <path d="M2 20a18 18 0 0 1 9-15.59l5.8 10.05A6.4 6.4 0 0 0 13.6 20zM29 4.41A18 18 0 0 1 38 20H26.4a6.4 6.4 0 0 0-3.2-5.54zM29 35.59a18 18 0 0 1-18 0l5.8-10.05a6.4 6.4 0 0 0 6.4 0z"/>
      </g>`;
      break;
    default: return null;
  }
  return html`<svg class="skillGlyph" data-glyph=${key} aria-hidden="true" viewBox="0 0 40 40" fill="currentColor">${mark}</svg>`;
}
function workshopHint(key) {
  if (key === 'engineeringBay') return t('半径 4.5 格，双方受到的治疗降低 80%，持续 8 秒');
  if (key === 'converter') return t('半径 2 格，眩晕所有敌人 3 秒');
  if (key === 'bench') return t('存放 1 名 V、VI 阶干员，待命时不出兵');
  return t('核弹随时间强化，每 4 分钟升一级');
}
function workshop(p) {
  return html`<section class="panel buildPicker laneBuild" role="dialog" aria-label=${t('选择建筑')}>
    <h3>${t('选择建筑')}<button aria-label=${t('关闭')} onClick=${togglePicker}>×</button></h3>
    <p>${t('点击自动建造，资金不足时预约。再次点击取消预约。')}</p>
    ${casualBuildings.map(key => {
      const built = !padFor(p, key), cost = padPrice(g.c, key);
      return html`<div class="laneBuildRow" key=${key}>
        <button data-build=${key} data-built=${built} disabled=${built}
          aria-pressed=${p.order === key} onClick=${() => send(M.C2S_ORDER_FACILITY, { key })}>
          ${skillGlyph(workshopSkill[key]) || html`<i class="cmd-icon" data-key=${key}></i>`}
          <span><strong>${t(workshopNames[key] || title[key])}</strong><small>${workshopHint(key)}</small></span>
          <b>${built ? t('已建成') : p.order === key ? t('取消预约') : '◆ ' + cost}</b>
        </button></div>`;
    })}
  </section>`;
}
function skillRack(keys) {
  const cells = ['suppress','pulse','nuke','nearl2','yu','shu'];
  return html`<div class="casualSkills" data-dual=${!g.world.finale && keys.some(key => ['nearl2','yu','shu'].includes(key))} aria-label=${t('战术技能')}>
    ${cells.map(key => {
      const owned = keys.includes(key);
      if (!owned && (g.world.finale || !['suppress','pulse','nuke'].includes(key))) return null;
      const s = tacticalInfo(key);
      const locked = !owned && g.world.tick >= g.c.finale.stopSec * 10;
      const detail = owned ? s.detail : locked ? t('已锁定') : t('选择建筑');
      return html`<button key=${key} data-skill=${key} title=${detail}
        class=${g.action === 'N' && g.skill === key ? 'active' : ''}
        data-ready=${owned && !s.blocked && !s.wait} disabled=${locked}
        onPointerDown=${ev => {
          if (!owned) return togglePicker();
          if (s.blocked || s.wait) return toast(s.blocked || detail);
          startCard(ev, 'N', key);
        }}>
        ${skillGlyph(key)}
        <strong>${s.name}</strong>
        <small>${!owned ? detail : s.blocked || (s.wait ? Math.ceil(s.wait / 10) + 's' : s.count || t('已就绪'))}</small>
        ${owned && !!s.wait && html`<i class="skillCooldown" style=${fillStyle(1 - proportion(s.wait, s.total))}></i>`}
      </button>`;
    })}
  </div>`;
}
function buildPicker(p, tick, meter) {
  if (g.c.casual) return workshop(p);
  const e = g.c.economy;
  const cost = pylonCost(g.c, p);
  if (g.c.lanes) return html`<section class="panel buildPicker laneBuild" role="dialog" aria-label=${t('选择建筑')}>
    <h3>${t('选择建筑')}<button aria-label=${t('关闭')} onClick=${togglePicker}>×</button></h3>
    <p>${t('单击选择建筑，拖至己方建筑区建造')}</p>
    ${['engineeringBay', 'scanner', 'ghostAcademy', 'bench'].map((key) => laneFacilityRow(p, key, tick, meter))}
  </section>`;
  const hint = t('单击选择建筑，拖至己方建筑区建造');
  return html`<section class="panel buildPicker" role="dialog" aria-label=${t('选择建筑')}>
    <h3>${t('选择建筑')}<button aria-label=${t('关闭')} onClick=${togglePicker}>×</button></h3>
    <p>${hint}</p>
    ${['S', 'bench'].map((key) => html`<button key=${key} data-build=${key}
      disabled=${key === 'bench' && p.benches.length >= e.bench.maxCount}
      aria-pressed=${(g.building || 'S') === key} onPointerDown=${(ev) => startCard(ev, key, true)}>
      <i class="cmd-icon" data-key=${key}></i>
      <span>
        <span class="buildTitle"><strong>${t(title[key])}</strong>
          <b>${key === 'S' && !cost ? t('首座免费') : t('{n} 资金', { n: key === 'S' ? cost : e.bench.cost })}</b>
        </span>
        ${key === 'S' ? html`<small>${t('每 {s} 秒产出 {n} 资金', {
          s: e.pylon.tickIntervalSec, n: e.pylon.crystalPerTick,
        })}</small>${facilityFacts(p, 'pylon', tick)}${meter}` : facilityFacts(p, key, tick)}
      </span>
    </button>`)}
  </section>`;
}
function togglePicker() {
  if (g.c.casual && g.world.tick >= g.c.finale.stopSec * 10) return;
  resetAction();
  g.selected = g.inspect = null;
  g.demolish = null;
  g.panel = g.panel === 'S' ? '' : 'S';
  ui();
}
function commandHint(key, reason, short) {
  if ((g.c.casual || g.c.lanes) && key === 'S') return t('选择建筑');
  if (g.c.lanes && key === 'W') return reason || t('合成');
  if (key === 'W' && reason && g.self.plotUnits.some((u) => g.world.defs[u.unitId]?.tier === 5))
    return t('需持有 4 张 V 阶，其中至少 2 张未锁定，且场上没有 VI 阶单位');
  if (reason) return reason;
  if (short) return t('资金不足');
  if (key === 'N') return t('拖动发射井或核弹按钮瞄准，松开释放。');
  if (key === 'W') return t('按 W 或拖拽合成 · 集齐 4 张 V 阶后可 2 合 1');
  if (isBuildingCard(key)) return t('单击选择建筑，拖至己方建筑区建造');
  if (buildKey(key) && !g.self[key]) return t('设施区需要连续的 2×2 空格');
  return t(title[key]) + ' · ' + (g.self[key] ? t('打开') : t('请选择有效目标'));
}

function tacticalOptions() {
  if (g.self.standard) return [];
  const keys = heldSkills(g.self).filter((key) => tacticAvailable(key, g.c, g.world.tick, g.world.finale));
  if (g.self.scanner) keys.push('scan');
  if (g.self.ghostAcademy && !g.world.finale && (!g.c.casual ||
      g.world.tick + g.c.network.nukeScheduleBufferTicks + g.c.tech.ghostAcademy.nuke.warningDelaySec * 10 < g.finalTick))
    keys.push('nuke');
  return keys;
}
function tacticalInfo(key) {
  const { self: p, world: { tick } } = g;
  if (key === 'scan') {
    const build = p.scanner.ready - tick, cd = (p.cooldowns.scan || 0) - tick;
    return { key, name: t('扫描'), count: '◉', wait: Math.max(0, build, cd), total: build > cd ? 150 : 800,
      detail: t('扫描半径 5 格，持续 8 秒') };
  }
  if (key === 'nuke') {
    const n = g.c.tech.ghostAcademy.nuke;
    const total = n.initialLockSec * 10, wait = Math.max(0, total - tick);
    const blocked = !p.nukes.sources.length ? t('已发射') : p.funds < n.launchCrystalCost ? t('资金不足') : '';
    return { key, name: t(title.N), count: nukeCount(p.nukes), wait, blocked, total,
      detail: t('核弹次数 {count}', { count: nukeCount(p.nukes) }) +
        (n.launchCrystalCost > 0 ? ' · ◆ ' + n.launchCrystalCost : '') };
  }
  const s = projectedSkill(p, key, tick), shared = Math.max(0, (p.sharedUntil || 0) - tick);
  const wait = skillWait(p, s, tick);
  const total = !s.charges && s.next - tick === wait ? s.period : shared === wait ? 600 : s.usePeriod;
  if (key === 'pulse' || key === 'suppress') return {
    key, name: t(tacticalNames[key]), count: '', wait, total: s.period,
    detail: workshopHint(key === 'pulse' ? 'converter' : 'engineeringBay') + ' · 90s',
  };
  const name = t(tacticalNames[key]);
  const detail = p.casual ? t('拖到战场释放') + ' · ' + s.period / 10 + 's' : t('充能 {n}s · 公共冷却 {s}s', { n: Math.max(0, s.next - tick) / 10, s: shared / 10 });
  return { key, name, count: s.charges + '/2', wait, total, detail };
}
function toggleTactics() {
  if (g.c.casual) return toast(t('拖到战场释放'));
  resetAction();
  g.selected = g.inspect = null;
  g.panel = g.panel === 'N' ? '' : 'N';
  ui();
}
function tacticalPicker(keys) {
  return html`<section class="panel buildPicker tactics" role="dialog" aria-label=${t('战术技能')}>
    <h3>${t('战术技能')}<button aria-label=${t('关闭')} onClick=${toggleTactics}>×</button></h3>
    <p>${t('单击切换技能，拖至战场释放')}</p>
    ${keys.map(tacticalInfo).map((a) => html`<button key=${a.key} data-skill=${a.key}
      aria-pressed=${g.skill === a.key} onPointerDown=${(ev) => startCard(ev, 'N', a.key)}>
      <i class="cmd-icon" data-key=${a.key === 'nuke' ? 'N' : a.key}></i>
      <span><span class="buildTitle"><strong>${a.name} · ${a.count}</strong>
        <b>${a.blocked || cooldownText(g.world.tick + a.wait, g.world.tick)}</b></span>
        <small>${a.detail}</small>
        ${a.key === 'shu' && html`<small class="flameFacts">${t(tacticalFlame)}</small>`}${meter(false, a.wait, a.total)}</span>
    </button>`)}
    ${!g.self.ghostAcademy && !g.world.finale && html`<button class="siloBuild"
      disabled=${g.self.funds < g.c.tech.ghostAcademy.buildCost}
      onClick=${() => choose('ghostAcademy')}>G · ${t(title.ghostAcademy)} · ◆ ${g.c.tech.ghostAcademy.buildCost}</button>`}
  </section>`;
}

function hud() {
  const { self: p, c, world: w } = g,
    tick = w.tick,
    e = c.economy,
    n = c.tech.ghostAcademy.nuke;
  const wave = wavesSpawned(c, tick);
  const lastWave = c.casual && wave >= wavesSpawned(c, c.finale.stopSec * 10);
  const closing = c.casual && tick >= c.finale.stopSec * 10;
  const [blue, red] = waveSlots(g, wave);
  const toggleStats = () => {
    g.communicate = false;
    g.analysis = !g.analysis;
    ui();
  };
  const base = baseIncomeAt(c, c.lanes ? g.tick : tick);
  const towers = p.pylons.length;
  const full = towers >= e.pylon.baseMaxCount;
  const mining = c.lanes && confirmedIncome(g);
  const total = c.lanes ? base + mining.bonus
    : base + towers * e.pylon.crystalPerTick * e.incomeIntervalSec / e.pylon.tickIntervalSec;
  const remain = 10 * (c.spawning.firstWaveDelaySec + wave * c.spawning.turnIntervalSec) - tick;
  const selected = g.selected != null && p.plotUnits.find((u) => u.id === g.selected);
  const readout = g.plotInfo && plotReadout(g.plotInfo, tick);
  if (!readout) g.plotInfo = null;
  const materials = p.offer && (p.offer.materialIds ?? [p.offer.a, p.offer.b]).map((id) => mergeMaterial(p, id));
  const lockedMaterial = materials?.some((unit) => unit?.locked);
  scene.fog.update(w);
  const info = scene.fog.units.get(g.inspect);
  if (!info) g.inspect = null;
  const lockTicks = n.initialLockSec * 10;
  const keys = tacticalOptions();
  if (!keys.includes(g.skill)) g.skill = keys[0];
  const active = g.skill && tacticalInfo(g.skill);
  const meters = !w.finale && commandMeters(p, c, tick, full, lockTicks);
  if (meters && active) meters.N = meter(false, active.wait, active.total);
  if (g.sale && (performance.now() >= g.sale.until || g.selected !== g.sale.id || p.offer || g.winner)) g.sale = null;
  // The finale has no command dock. In particular, don't rebuild merge groups for 80 plots.
  const mergeIds = !w.finale && pair(p, w.defs);
  const mergingFifths = mergeIds && p.plotUnits.some((u) => u.id === mergeIds[0] && w.defs[u.unitId]?.tier === 5);
  const fifths = !c.lanes && !w.finale && p.plotUnits.some((u) => w.defs[u.unitId]?.tier === 5);
  const building = c.lanes ? 'S' : g.building || 'S';
  const cards = w.finale ? null : [
    ['Q', 'Q', e.drawUnitCost, '＋'],
    [
      'S',
      'S',
      building === 'bench' ? e.bench.cost : pylonCost(c, p),
      '♢',
      building === 'bench' ? p.benches.length >= e.bench.maxCount ? t('观战席已达上限') : '' : full ? t('上限 {n} 座', { n: e.pylon.baseMaxCount }) : p.cooldowns.tower > tick ? t('冷却中') : '',
    ],
    ['W', 'W', 0, '⇈', !mergeIds ? t('待配对') : ''],
    ['E', 'E', 0, 'lock', ''],
    ...(c.lanes ? [] : [['engineeringBay', 'A', p.engineeringBay ? 0 : c.tech.engineeringBay.buildCost, '⚙']]),
    active
      ? ['N', 'N', g.skill === 'nuke' ? n.launchCrystalCost : 0, '◎', active.blocked || (active.wait ? t('冷却中') : '')]
      : ['ghostAcademy', 'G', c.tech.ghostAcademy.buildCost, '◭'],
    ['Z', 'Z', 0, '✥', !p.levels.C ? t('未研究') : ''],
  ];
  const interval = wave ? c.spawning.turnIntervalSec : c.spawning.firstWaveDelaySec;
  if (c.lanes && cards) {
    cards[1] = ['S', 'S', 0, '♢'];
    meters.S = meters.engineeringBay;
    if (active?.key === 'scan' && p.scanner.ready > tick)
      meters.N = meter(true, p.scanner.ready - tick, 150);
  }
  if (p.standard && cards) {
    cards.splice(4, 1);
    cards.splice(1, 1);
    if (p.plotUnits.length >= p.capacity + 6) cards[0][4] = t('已满');
  }
  if (c.casual && cards) {
    cards.splice(4, 2);
    cards[1] = ['S', 'S', 0, '♢'];
    meters.S = null;
  }
  const income = p.standard || c.casual ? '+' + base + ' / 10s' : c.lanes ? t('基础 +{base} · 已确认矿收 +{bonus}', { base, bonus: mining.bonus })
    : !w.finale && t('基础 +{base} · 开采站 {n}/{max}', { base, n: towers, max: e.pylon.baseMaxCount });
  const lanes = c.lanes && !w.finale && !g.winner && lanePanel(g, scene, send, ui, avatar, remain, mining);
  if (lanes) {
    projectGauge(lanes.intel);
    if (g.laneInfo === 'mid') projectGauge(lanes.controls);
  }
  return html`<section class="hud" inert=${!!g.ending} data-size=${settingsStore.get().textSize}>
    <div class="top">
      <div class="tools rb-glass-pill">
        <button aria-label=${t('菜单')} title=${t('菜单')} onClick=${() => openOverlay('menu')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v2H3zm0 6h18v2H3zm0 6h18v2H3z" /></svg>
        </button>
        <button class="rb-book" aria-label=${t('本局图鉴')} title=${t('本局图鉴')} onClick=${() => openOverlay('book')}>
          <${Icon} name="book" />
        </button>
        <button class="rb-stats" title=${t('作战统计')} aria-label=${t('作战统计')}
          aria-pressed=${String(!!g.analysis)} onClick=${toggleStats}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4v9H3zm7-9h4v18h-4zm7 5h4v13h-4z"/></svg>
        </button>
        <button aria-label=${t('交流')} title=${t('交流')} aria-pressed=${!!g.communicate}
          onClick=${() => { g.analysis = false; openOverlay(g.communicate ? '' : 'comms'); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill-rule="evenodd">
            <path d="M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-9l-6 4v-4a3 3 0 0 1-2-3V6a3 3 0 0 1 3-3zM6 8h12v2H6zm0 4h8v2H6z"/>
          </svg>
        </button>
        <button class="rb-settings" aria-label=${t('设置')} title=${t('设置')} onClick=${() => openOverlay('settings')}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill-rule="evenodd">
            <path d="M10 2h4l.6 2.6 2 .9L19 4.2l2.8 4.7-2.2 1.7v2.8l2.2 1.7-2.8 4.7-2.4-1.3-2 .9L14 22h-4l-.6-2.6-2-.9L5 19.8l-2.8-4.7 2.2-1.7v-2.8L2.2 8.9 5 4.2l2.4 1.3 2-.9zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8"/>
          </svg>
        </button>
      </div>
      <div class="matchup rb-glass-panel">
        ${w.finale ? html`<b class="blue">${t('蓝方')}</b>` : coreBar(w, 'BLUE')}
        <div class="wave rb-num">
          <strong class="clock">${w.finale ? t('最终决战') : time(tick)}</strong>
          ${w.finale ? html`<small>${time(tick - w.finale.start)}</small>` : lastWave ? html`<small>${t('最终决战倒计时')}</small>` : html`
          <small>${t('第 {n} 波', { n: wave + 1 })} · ${remain <= 15 ? t('已锁定') : Math.ceil(remain / 10) + 's'}</small>
          <span class="rb-gauge" role="progressbar" aria-label=${t('第 {n} 波', { n: wave + 1 })}
            aria-valuemin="0" aria-valuemax=${interval * 10} aria-valuenow=${interval * 10 - remain}>
            <i style=${fillStyle(interval * 10 - remain, interval * 10)}></i></span>`}
        </div>
        ${w.finale ? html`<b class="red">${t('红方')}</b>` : coreBar(w, 'RED')}
      </div>
      ${speedButton()}
    </div>
    ${alerts(w)}
    ${!w.finale && [...scene.fog.units.values()].filter((u) => u.kind === 'boss' && u.shieldUntil > tick).map((u) =>
      html`<div class="coreBadge" id=${'core-' + u.side} key=${u.side}>
        ${t('减伤 {rate}%', { rate: Math.round(c.coreShield.reduction * 100) })} · ${Math.ceil((u.shieldUntil - tick) / 10)}s
      </div>`)}
    <${TeamCards} game=${g} progress=${1 - remain / (interval * 10)} slots=${g.activeBlue} next=${w.finale || lastWave ? null : blue} />
    <${TeamCards} game=${g} progress=${1 - remain / (interval * 10)} slots=${g.activeRed} next=${w.finale || lastWave ? null : red} red />
    ${!!g.messages?.length && !g.winner && html`<${BattleFeed} messages=${g.messages}/>`}
    ${g.communicate && !g.winner && html`<${Communication} game=${g} send=${send} close=${() => openOverlay('')} />`}
    ${g.analysis && html`<${Analysis} game=${g} avatar=${avatar} close=${toggleStats} />`}
    ${lanes?.pins}
    ${lanes?.intel}
    <div class="hints" hidden=${!!c.lanes} title=${settingsStore.get().rbLeftPan ? t('滚轮缩放 · 左键或右键平移') : t('滚轮缩放 · 右键平移')}>
      <button onClick=${() => scene.home()}><kbd>${t('空格')}</kbd> ${t('建造岛')}</button>
      <button onClick=${() => scene.look(0, 0, 18)}><kbd>1</kbd> ${t('中线')}</button>
      <button onClick=${() => scene.look(p.side === 'BLUE' ? 27 : -27, 0, 18)}><kbd>2</kbd> ${t('敌方')}</button>
      <button aria-label=${t('显示碰撞圈')} aria-pressed=${String(scene.showFootprints)}
        title=${t('显示碰撞圈')} onClick=${toggleFootprints}><${Icon} name="eye" /> ${t('碰撞圈')}</button>
    </div>
    <div class="detailArea"><div class="readout" style=${{ '--side': p.side === 'BLUE' ? 'var(--sky)' : 'var(--red)' }} hidden=${!!g.panel || !!g.action || (!selected && !info && !readout && !perf)}>
      ${(selected || info || readout) && html`<button class="foldUnit" aria-label=${t('收起详情')} onClick=${() => {
        g.inspect = g.selected = g.plotInfo = null;
        ui();
      }}>×</button>`}
      ${perf ? t('沙盒 · {fps} FPS · {n} 单位', { fps: g.fps || 0, n: w.all.filter((u) => !u.kind).length }) : null}
      ${
        readout || (selected
          ? defCard(w.defs[selected.unitId], null, selected)
          : info?.kind === 'outpost'
            ? html`<div class="detail">${avatar(info)}<strong>${guardName(info)}</strong>
                <small>${t('生命')} ${info.hp} / ${info.maxHp}</small>
                <small>${t('固定前哨 · 射程 {range} 格，射程内反隐，每 {seconds} 秒造成 {atk} 点物理伤害。击破方每人获得 {funds} 资金。', {
                  range: info.range, seconds: info.atkIntervalSec, atk: info.atk,
                  funds: c.rules.structureDestroyBounty.outpost,
                })}</small>
              </div>`
          : info?.kind === 'treasure'
            ? html`<div class="detail"><strong>${t('模拟宝藏')}</strong>
                <small>${t('生命')} ${info.hp} / ${info.maxHp}</small>
                <small>${t('完成最后一击的队伍每人获得 {n} 资金。', { n: info.bounty })}</small></div>`
          : info?.kind || info?.guard
            ? html`<div class="detail">
                ${avatar(info.guard ? info : g.skins?.[info.side])}${info.guard ? guardName(info) : t(CORE_MODELS[info.side]?.name ?? info.name)} · ${t('射程')}
                ${+info.range.toFixed(2)}\u3000${info.hp} / ${info.maxHp}
                ${info.pulse && html`<small>${t('单体点杀 · 每 {s}s 波及附近至多 {n} 人', { s: info.pulse.cooldownTicks / 10, n: info.pulse.extraTargets })}</small>`}
              </div>`
            : liveDetail(info))
      }
    </div>
    ${!w.finale && !!p.engineeringBay && g.panel === 'engineeringBay' && researchPanel(p, c, tick)}
    </div>
    ${active && g.panel === 'N' && tacticalPicker(keys)}
    ${!c.casual && active && w.finale && !g.winner && html`<button class="finalTactics" onPointerDown=${(ev) => startCard(ev, 'N')}>
      ${active.name} · ${active.count} ${meter(false, active.wait, active.total)}</button>`}
    ${!closing && !w.finale && g.panel === 'S' && buildPicker(p, tick, meters.S)}
    ${isBuildingCard(g.action) && html`<div class="strikeCancel">${t('取消建造')} · ${t('松开取消')}</div>`}
    ${g.action === 'N' && html`<div class="strikeCancel">${t('取消释放区域')} · ${t('松开取消')}</div>`}
    ${tierStrip()}
    <div class=${c.casual && (!w.finale || active) ? 'bottom casualBottom' : 'bottom'}>
      ${!w.finale && html`
        <div class=${p.standard ? 'dock-guide laneGuide standardGuide' : c.lanes ? 'dock-guide laneGuide' : 'dock-guide'}>
          ${lanes?.controls}
          <div class="dockPills">
            ${tierButton('highlight')}
            ${!closing && !!p.levels.B && tierButton('B')}
            ${!closing && !!p.levels.M && tierButton('M')}
            <button class="quickSort" disabled=${!!p.offer || !!g.winner}
              title=${t('按职能从前往后分列，列不足时紧凑排列。保留自动购买、自动合成、锁定单位和战术地块。')}
              onClick=${sortPlot}>${t('快速排序')}</button>
          </div>
          <strong class=${p.side === 'BLUE' ? 'blue' : 'red'}>
            ${p.side === 'BLUE' ? t('蓝方') : t('红方')} · ${t('{n} 名士兵', { n: p.plotUnits.filter((u) => !onBench(u)).length })}
          </strong>
        </div>`}
      <div class="rb-dock">
      <section class="radar">
        <canvas
          width="400"
          height="168"
          id="mini"
          onPointerDown=${(e) => {
            const r = e.target.getBoundingClientRect();
            scene.look(
              ((e.clientX - r.left) / r.width - 0.5) * (c.lanes ? 68 : 100),
              c.lanes?.standard ? (e.clientY-r.top) * (c.map.heightTiles+2) / r.height + c.map.yBounds[0]-1 :
                c.lanes ? (e.clientY - r.top) * 38 / r.height - 19 : ((e.clientY - r.top) * 42) / r.height - 21,
              c.lanes ? Math.min(scene.span, 26) : Infinity,
            );
          }}
        ></canvas>
      </section>
      ${w.finale ? html`<div class="finalScore">
        ${['BLUE', 'RED'].map((side) => html`<div class=${side === 'BLUE' ? 'blue' : 'red'}>
          <strong>${side === 'BLUE' ? t('蓝方') : t('红方')} · ${t('存活 {n}', { n: w.finale.live[side] })}</strong>
          <small>${t('决战伤害 {n}', { n: Math.round(w.finale.damage[side]).toLocaleString() })}</small>
        </div>`)}
      </div>` : html`<div class="commands">
        <div class=${p.standard || p.commander ? 'cards standardCards' : c.lanes ? 'cards laneCards' : 'cards'} inert=${closing || tick >= c.lanes?.stop}>
          <div class="money rb-num" title=${income}>
            <i>${g.credit && performance.now() - g.credit.at < 1200 ? '+' + g.credit.gain : ''}</i>
            <span>${p.funds}</span>
            <small>+${total}<em>/${e.incomeIntervalSec}s</em></small>
          </div>
          ${cards.map(
            ([key, hot, cost, icon, reason]) =>
              html`<div class="cardSlot" key=${key}
                tabIndex=${key !== 'N' && key !== 'S' && (reason || cost > p.funds) ? 0 : undefined}
                data-tip=${key === 'N' ? active.detail : commandHint(key, reason, cost > p.funds)}
                onPointerDown=${(ev) => {
                  if (key !== 'N' && key !== 'S' && (reason || cost > p.funds)) toast(ev.currentTarget.dataset.tip);
                }}><span class="card-help" aria-hidden="true">?</span><button
                data-command=${key}
                data-hotkey=${hot}
                data-cost=${!!cost && !reason && cost <= p.funds}
                data-short=${!reason && cost > p.funds}
                data-blocked=${key === 'W' && fifths && reason
                  ? t('需持有 4 张 V 阶，其中至少 2 张未锁定，且场上没有 VI 阶单位') : reason || (cost > p.funds ? t('资金不足') : '')}
                class=${g.action === key || g.panel === key || (key === 'S' &&
                  (g.action === 'bench' || (c.lanes && (g.panel === 'engineeringBay' || isBuildingCard(g.action))))) ? 'active' : ''}
                aria-expanded=${key === 'S' || (key === 'engineeringBay' && p.engineeringBay) ? g.panel === key : undefined}
                disabled=${key !== 'N' && key !== 'S' && (!!reason || cost > p.funds)}
                onPointerDown=${(ev) => {
                  if ((c.lanes || c.casual) && key === 'S') return togglePicker();
                  startCard(ev, key === 'S' ? building : key);
                }}
              >
                <kbd>${hot}</kbd
                > ${key === 'N' && html`<span class="nukeStock">${active.count}</span>`}
                <b class="cmd-icon" data-key=${key === 'N' && g.skill !== 'nuke' ? g.skill : key === 'S' ? building : key} aria-hidden="true"
                  >${['W', 'E', 'Z'].includes(key) ? html`<${Icon} name=${key === 'W' ? 'chevrons' : key === 'E' ? icon : 'refresh'} size="43" />` : icon}</b
                ><strong>${key === 'N' ? active.name : key === 'W' && mergingFifths ? t('2 合 1') : (c.lanes || c.casual) && key === 'S' ? t('选择建筑') : t(title[key === 'S' ? building : key])}</strong>
                <small>${(key === 'S' && building === 'bench' ? null : meters[key]) || (key === 'N' ? html`${active.blocked || t('已就绪')}${!!cost && !reason && html` <span class="launch-price">◆ ${cost}</span>`}`
                  : key === 'E' ? (selected?.locked ? t('解锁') : t('锁定')) : c.casual && key === 'Z' ? '×' + squadSize(tick) : c.casual && key === 'S' && p.order ? t(workshopNames[p.order] || title[p.order]) : reason || (cost ? '◆ ' + cost : key === 'S' && (c.lanes || c.casual) ? t('打开') : key === 'S' ? t('免费') : g.panel === key ? t('关闭') : p[key] ? t('打开') : ['W', 'S'].includes(key) ? t('免费') : t('释放')))}</small>
              </button></div>`,
          )}
        </div>
      </div>`}
    </div>
    ${c.casual && (!w.finale || active) ? skillRack(keys) : commandDock(g, selectCommand)}
    </div>
    ${!g.winner && g.book ? roster() : null}
    ${
      !g.winner && p.offer &&
      html`<div class="veil">
        <section class="merge" role="dialog" aria-modal="true" aria-label=${t('选择合成结果')}>
          <h2 data-count=${materials.length}>${t('选择合成结果')} <small>${c.tierValuation.tierLabels[p.offer.tier].code}</small></h2>
          ${p.offer.tier === 5 && html`<p>${p.standard ? t('两张 V 合成 VI。16:00 前可预约，成品继承第一张的位置。') :
            t('持有 4 张 V 阶时，消耗选中的 2 张，从 2 名 VI 阶和 1 名 V 阶单位中选择 1 名。')}</p>`}
          ${p.offer.upgradeBlocked && html`<p>${t('{tier} 阶已达 {n} 人上限，仅可合成同阶单位。', {
            tier: c.tierValuation.tierLabels[p.offer.tier + 1].code,
            n: c.rules.maxUnitsByTier[p.offer.tier + 1],
          })}</p>`}
          <div class="rb-materials">
            ${materials.map((v) => {
              if (!v) return null;
              if (v === p.wildcard) return html`<span>${wildcardIcon()}${t(title.wildcard)}</span>`;
              const d = w.defs[v.unitId];
              return html`<span>
                ${avatar(d)}${recruitName(d)} ·
                ${p.standard && onBench(v) ? t('候补') + ' ' + v.row :
                  t('{row}行{col}列', { row: v.row + 1, col: v.col + 1 })}${v.id === p.randomSpawnTargetPlotUnitId ? '（' + t(title.Z) + '）' : ''}
                ${lockButton(v)}
              </span>`;
            })}
          </div>
          <div class="options unitOffer">
            ${p.offer.options.map((o, index) =>
              unitButton(w.defs[o.unitId], g.mergeChoice === index, () => {
                g.mergeChoice = index;
                ui();
              }, o),
            )}
          </div>
          ${
            p.offer.options[g.mergeChoice] &&
            html`<div class="unitSheet mergeSheet" key=${g.mergeChoice}>
              ${defCard(w.defs[p.offer.options[g.mergeChoice].unitId])}
            </div>`
          }
          <button
            class="confirmPick"
            disabled=${lockedMaterial || !p.offer.options[g.mergeChoice]}
            onClick=${() => {
              const index = g.mergeChoice;
              if (lockedMaterial || !p.offer.options[index]) return;
              g.mergeChoice = null;
              g.selected = null;
              send(M.C2S_CONFIRM_MERGE, { index });
              ui();
            }}
          >
            ${lockedMaterial ? t('已锁定单位无法合成') : p.standard && tick < c.lanes.sixth &&
              p.offer.options[g.mergeChoice]?.tier === 6 ? t('预约合成') : t('确认合成')}
          </button>
          <button class="quit" onClick=${() => send(M.C2S_CANCEL_MERGE)}>${t('取消')}</button>
        </section>
      </div>`
    }
    ${
      g.settings && !g.winner && html`<${RbSettings} legacyResearch=${!g.c.casual && !g.c.lanes?.standard && !g.self.standard} onClose=${() => openOverlay('')}
        footprints=${scene.showFootprints} toggleFootprints=${toggleFootprints} />`
    }
    ${g.exit && html`<${Modal} open class="result"
      onClose=${() => openOverlay('')} title=${t('菜单')}>
      <div class="blue"><${Icon} name="key" /> ${room}</div>
      <p>${time(w.tick)}　·　${w.finale ? t('最终决战') : t('第 {n} 波', { n: wave })}</p>
      <button class="primary" onClick=${() => openOverlay('')}>${t('继续作战')}</button>
      <button onClick=${() => openOverlay('settings')}>${t('设置')}</button>
      <button class="quit" onClick=${leave}>${t('返回大厅')}</button>
    <//>`}
  </section>`;
}
settingsStore.subscribe(({ rbReduceMotion }) => {
  if (rbReduceMotion && g.ending) {
    g.ending.wash?.cancel();
    showPersonal();
  }
});

function showPersonal() {
  g.ending = null;
  g.personal = true;
  audio.playBgm('lobby');
  if (g.winner !== 'DRAW') audio.battle(g.winner === g.self.side ? 'win' : 'lose');
  ui();
}

function ui() {
  g.hudDirty = false;
  g.detailLayout = null;
  const style = document.getElementById('match-style');
  const playing = g.mode === 'game';
  const ended = playing && g.winner && !g.catching;
  if (ended && (g.entering || g.blocked || recovery.stage === 'partial' || recovery.stage === 'ready')) {
    recovery.close();
    g.entering = g.blocked = false;
  }
  root.inert = field.inert = !!(playing && (g.entering || g.catching || g.blocked));
  const report = ended && !g.ending;
  field.hidden = !playing || !!report;
  if (style && playing !== (style.media === 'all')) {
    for (const link of document.querySelectorAll('.lobby-style')) link.media = playing ? 'not all' : 'all';
    style.media = playing ? 'all' : 'not all';
  }
  render(
    html`<div>
      ${report && g.winner === 'INVALID' ? html`<section class="laneInvalid" role="alert">
        <h1>${t('本局无效')}</h1><p>${t('战场校验未通过，本局不计战绩。')}</p>
        <button onClick=${returnRoom}>${t('返回房间')}</button>
        <button onClick=${leave}>${t('返回大厅')}</button>
      </section>` : report ? html`<${Settlement} key=${g.matchId} game=${g} room=${room} leave=${leave} returnRoom=${returnRoom} toast=${toast}
        personal=${g.personal} onPersonal=${(value) => { g.personal = value; ui(); }}/>`
        : playing ? scene && hud() : lobby()}
      ${g.ending && html`<div class="end-film">
        <button onClick=${showPersonal}>${t('跳过')} »</button>
        <div class=${'end-shade ' + (g.winner === g.self.side ? 'win' : 'loss')}
          ref=${(el) => { if (el && g.ending) g.ending.shade = el; }}>
        </div>
      </div>`}
      ${notice && !g.ending && html`<div role="status" class=${playing ? 'rb-toast' : 'toast'}>${notice}</div>`}
    </div>`,
    root,
  );
  syncTooltip();
}

function target(e) {
  const pt = scene.pick(e.clientX, e.clientY),
    p = g.self,
    k = g.action;
  const r = field.getBoundingClientRect();
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  // Pointer capture suppresses :hover on the drop area, including on touch.
  if (k === 'N' || isBuildingCard(k)) document.querySelector('.strikeCancel')?.classList.toggle('aimOver', !!hit?.closest('.strikeCancel'));
  const onBoard =
    e.clientY >= r.top &&
    e.clientY <= r.bottom &&
    e.clientX >= r.left &&
    e.clientX <= r.right &&
    !hit?.closest('button,.rb-comms,.matchup,.dock-guide,.rb-dock,.casualSkills,.rb-command-pod,.rb-analysis,.panel,.veil,.modal,.radar,.readout,.strikeCancel');
  const building = buildKey(k);
  if (pt.workshop) {
    pt.facility = facilityAt(p, pt.col, pt.row);
    // Either half selects the full width. The pointed row is the top edge.
    if (facilitySize(building) === 2) pt.col = -2;
  }
  pt.unit = (pt.inside || pt.facility === 'bench') && !g.world.finale &&
    p.plotUnits.find((u) => u.col === pt.col && u.row === pt.row);
  if (!g.world.finale && p.wildcard && p.wildcard.col === pt.col && p.wildcard.row === pt.row)
    pt.unit = p.wildcard;
  g.hover = pt;
  if (k === 'E') {
    g.valid = onBoard && !!pt.unit && pt.unit !== p.wildcard;
    return pt;
  }
  if (k === 'command' && g.currentOrder) {
    const { action, r: radius } = g.currentOrder;
    if (action === 'relay' && g.relayOrigin) {
      // Clip the complete ray. Clamping y first would change the direction
      // of diagonal throws and make long swipes depend on the zoom level.
      g.relayOrigin.pointer = { clientX:e.clientX, clientY:e.clientY };
      const to = relayLanding(g.c, p.side, g.relayOrigin, pt);
      g.valid = onBoard && !!to;
      g.aimCommand = onBoard ? { x: to?.x ?? pt.x, y: to?.y ?? pt.y, r: radius, action, side: p.side, invalid: !g.valid } : null;
      return pt;
    }
    g.valid = onBoard && (action === 'aim'
      ? !!pt.unit && !onBench(pt.unit) && canCalibrate(g.world.defs[pt.unit.unitId])
      : withinOrder(g.c, action, pt, p.side));
    g.aimCommand = onBoard && action !== 'aim' ?
      { x: pt.x, y: pt.y, r: radius, action, side: p.side, invalid: !g.valid } : null;
    return pt;
  }
  if (building) {
    if (isBuildingCard(k)) pt.error = buildError(k);
    g.valid = onBoard && !pt.error && pt.workshop && canBuildFacility(g.c, p, building, pt.col, pt.row);
    return pt;
  }
  const empty = (pt.inside || (!!p.standard && pt.facility === 'bench')) && !pt.post && !pt.unit &&
    (!p.standard || pt.col < 0 || p.plotUnits.filter(u => !onBench(u)).length < p.capacity);
  const moving = k === 'move' && mergeMaterial(p, drag.id);
  const mergeTarget = moving && pt.unit && canMerge(p, g.world.defs, drag.id, pt.unit.id);
  const fifthPair = moving && !g.c.lanes && pt.unit && moving !== pt.unit && !onBench(moving) && !onBench(pt.unit) &&
    g.world.defs[moving.unitId].tier === 5 && g.world.defs[pt.unit.unitId].tier === 5;
  if (moving && p.wildcard && (moving === p.wildcard || pt.unit === p.wildcard))
    pt.error = moving.locked || pt.unit?.locked ? N_('已锁定单位无法合成') : wildcardHint;
  else if (moving && onBoard && (pt.inside || pt.workshop))
    pt.error = moveError(p, g.world.defs, moving, pt.col, pt.row, pt.unit, g.world.tick);
  const legalMove = moving && !fifthPair && (pt.inside || pt.workshop) && !pt.error;
  g.valid =
    onBoard &&
    (k === 'N'
      ? !!drag?.moved && canAim() && canAimAt(g.c, p.side, drag.skill, pt.x, pt.y)
      : k === 'W'
        ? (pt.inside || p.standard) && pt.unit && !!pair(p, g.world.defs, pt.unit.id)
        : k === 'Z'
          ? !pt.post && pt.unit && !onBench(pt.unit) && g.world.defs[pt.unit.unitId].tier <= 2
          : k === 'move' ? !!(mergeTarget || legalMove) : empty);
  return pt;
}
function resetAction() {
  clearConfirmation();
  g.currentOrder = g.aimCommand = g.relayOrigin = null;
  g.plotInfo = null;
  drag = null;
  g.action = '';
  g.movingTier = g.movingId = null;
  g.hover = null;
  g.valid = false;
  document.querySelector('#drag')?.remove();
}
function cancel() {
  resetAction();
  ui();
}
function requestMerge(id) {
  const ids = pair(g.self, g.world.defs, id);
  if (g.self.offer) return;
  if (!ids) {
    if (!g.c.lanes && g.self.plotUnits.some((u) => (id == null || u.id === id) && g.world.defs[u.unitId].tier === 5))
      toast(t('需持有 4 张 V 阶，其中至少 2 张未锁定，且场上没有 VI 阶单位'));
    return;
  }
  const [a, b] = ids;
  g.plotInfo = null;
  g.selected = a;
  send(M.C2S_REQUEST_MERGE, { a, b });
}
function execute(e) {
  if (document.elementFromPoint(e.clientX, e.clientY)?.closest('.rb-command-pod')) return cancel();
  const { unit, col, row, x, y, error } = target(e),
    k = g.action;
  if (k === 'command') {
    const order = g.currentOrder;
    if (order && g.world.tick + order.delay >= g.c.lanes.stop) return cancel();
    if (order?.action === 'relay' && g.valid && !g.relayOrigin) {
      const ids = relayCandidates(g.world, g.self, { x, y }, order.r);
      g.relayOrigin = { x, y, ids };
      drag = g.aimCommand = null;
      // Press the field to place the source, then sweep and release.
      // A tap (or dropping the command card) leaves the source for a second tap.
      if (e.type === 'pointerdown') {
        field.setPointerCapture(e.pointerId);
        drag = { key:'command', relay:true, pointerId:e.pointerId, x:e.clientX, y:e.clientY };
      }
      return ui();
    }
    if (order?.action === 'relay' && g.valid)
      send(M.C2S_COMMAND, { matchId: g.matchId, action: order.action,
        x:g.relayOrigin.x, y:g.relayOrigin.y, to: { x, y } });
    else if (order && g.valid) send(M.C2S_COMMAND, { matchId: g.matchId, action: order.action, x, y, cardId: unit?.id });
    else if (order?.action === 'aim') toast(t(order.hint));
    else if (order) {
      drag = null;
      if (g.relayOrigin) return toast(t('请拖动箭头选择落点'));
      return toast(orderBounds(g.c, order.action, g.self.side).full ? t('请在战场内施放') : t('请在战场内施放，避开敌方核心后方的出兵区'));
    }
    return cancel();
  }
  if (!g.c.lanes && unit && !onBench(unit) && g.world.defs[unit.unitId]?.tier === 5 &&
      ((k === 'W' && !g.valid) || (k === 'move' && drag.id !== unit.id &&
       g.self.plotUnits.some((v) => v.id === drag.id && !onBench(v) && g.world.defs[v.unitId].tier === 5) &&
       !canMerge(g.self, g.world.defs, drag.id, unit.id)))) {
    resetAction();
    return toast(t('需持有 4 张 V 阶，其中至少 2 张未锁定，且场上没有 VI 阶单位'));
  }
  if (!g.valid) {
    resetAction();
    if (isBuildingCard(k)) return toast(error || t('请选择设施区内的空格'));
    if (error === benchBlocked)
      return toast(t(error, { seconds: Math.ceil(benchWait(g.self, g.world.tick) / g.c.sim.tickRateHz) }));
    return toast(error ? t(error) : t('已取消 · 未消耗资金'));
  }
  if (k === 'E') send(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId: unit.id });
  if (k === 'W') requestMerge(unit.id);
  if (k === 'move' && unit && canMerge(g.self, g.world.defs, drag.id, unit.id)) send(M.C2S_REQUEST_MERGE, { a: drag.id, b: unit.id });
  else if (k === 'move') send(M.C2S_MOVE_PLOT_UNIT, { plotUnitId: drag.id, col, row });
  if (k === 'Q') send(M.C2S_DRAW_UNIT, { col, row });
  if (k === 'S' || k === 'bench') send(k === 'bench' ? M.C2S_BUILD_BENCH : M.C2S_BUILD_PYLON, { col, row });
  if (k === 'Z') send(M.C2S_ASSIGN_RANDOM_SPAWN, { plotUnitId: unit.id });
  if (k === 'N') {
    if (drag.skill === 'scan') send(M.C2S_SCAN, { x, y });
    else if (drag.skill === 'nuke') send(M.C2S_LAUNCH_NUKE, { x, y });
    else send(M.C2S_CAST_TACTICAL_SKILL, { skill: drag.skill, x, y });
  }
  if (k === 'engineeringBay' || k === 'ghostAcademy' || k === 'scanner') send(M.C2S_BUILD_TECH, { key: k, col, row });
  cancel();
}
function canAim() {
  if (!drag || !tacticalOptions().includes(drag.skill) || g.winner) return false;
  if (drag.skill !== 'nuke') return !tacticalInfo(drag.skill).wait;
  const p = g.self, n = g.c.tech.ghostAcademy.nuke;
  return !!(p.ghostAcademy && !g.winner && !g.world.finale && p.nukes.sources.length &&
    g.world.tick >= n.initialLockSec * 10 && p.funds >= n.launchCrystalCost);
}
function choose(k) {
  clearConfirmation();
  g.currentOrder = g.aimCommand = g.relayOrigin = null;
  g.plotInfo = null;
  g.hover = null;
  g.valid = false;
  g.panel = '';
  g.action = k;
  if (k === 'N') {
    if (g.c.lanes && scene.focusDeck) scene.look(0, 0, 38);
    g.inspect = g.selected = null;
  } else if (k === 'Q') {
    if (!g.c.lanes) scene.recruitView();
  } else if ((!g.c.lanes && k !== 'E') || isBuildingCard(k)) scene.home();
  if (g.c.lanes || k === 'N' || k === 'E' || isBuildingCard(k)) ui();
  else toast(commandHint(k));
}
function openFacility(key, fromBoard = false) {
  if (!g.c.casual && key === 'engineeringBay') {
    resetAction();
    g.inspect = g.selected = null;
    g.panel = g.panel === key ? '' : key;
    if (g.panel && !fromBoard && !g.c.lanes) scene.home();
  }
  else if (key === 'scanner' || workshopSkill[key]) {
    resetAction();
    g.inspect = g.selected = null;
    g.panel = '';
    g.plotInfo = { slot: g.slot, key };
  }
  ui();
}
function selectCommand(skill, e) {
  if (drag || touches.size || g.winner || g.world.finale || g.self.offer || g.catching ||
      skill.passive || g.world.tick + skill.delay >= g.c.lanes.stop || (e && e.button !== 0) || commandWait(g.self, g.world.tick, skill)) return;
  e?.preventDefault();
  if (g.currentOrder === skill) return cancel();
  resetAction();
  g.selected = g.inspect = null;
  g.panel = '';
  if (skill.action === 'pay') {
    send(M.C2S_COMMAND, { matchId: g.matchId, action: skill.action });
  } else {
    g.currentOrder = skill;
    g.action = 'command';
    if (e) {
      field.setPointerCapture?.(e.pointerId);
      drag = { key: 'command', pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    }
  }
  ui();
}
function activateLock() {
  const unit = g.self.plotUnits.find(u => u.id === g.selected);
  if (!unit) return choose('E');
  send(M.C2S_TOGGLE_LOCK_PLOT_UNIT, { plotUnitId: unit.id });
  cancel();
}
function startCard(e, k, fromPicker = false) {
  if (e.button !== 0 || e.currentTarget.disabled || touches.size || drag) return;
  e.preventDefault();
  if (k === 'engineeringBay' && g.self[k]) return openFacility(k);
  if (isBuildingCard(k)) {
    resetAction();
    // The picker disappears at drag start. Capture on the persistent field.
    field.setPointerCapture?.(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, key: k, fromPicker, pointerId: e.pointerId };
    return;
  }
  if (k === 'N') {
    resetAction();
    field.setPointerCapture?.(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, key: k, pointerId: e.pointerId, fromPicker, skill: fromPicker || g.skill };
    return;
  }
  if (k === 'E') {
    resetAction();
    field.setPointerCapture?.(e.pointerId);
  } else choose(k);
  drag = { x: e.clientX, y: e.clientY, key: k, pointerId: e.pointerId };
}
function touchFocus() {
  const [a, b = a] = touches.values();
  return {
    x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}
function resetGesture(moved) {
  gesture = touches.size ? { ...touchFocus(), moved, span: scene.span, cx: scene.x, cz: scene.z, px: scene.px } : null;
}
function finishTouch(e) {
  if (!touches.delete(e.pointerId)) return false;
  const tap = !gesture.moved && e.type === 'pointerup' &&
    Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) < dragThreshold;
  resetGesture(true);
  if (tap) selectPoint(target(e));
  return true;
}
function selectPoint(pt) {
  g.inspect = g.selected = g.plotInfo = null;
  if (pt.facility !== 'engineeringBay') g.panel = '';
  if (!g.world.finale && pt.facility && pt.facility !== 'pylon' && g.self[pt.facility]) return openFacility(pt.facility, true);
  g.plotInfo = inspectPlot(g, scene.alliedPlots, pt);
  if (!g.plotInfo) {
    g.selected = pt.unit?.id;
    if (!pt.unit) g.inspect = scene.fog.pick(pt);
    if (g.c.lanes && !g.self.standard && !pt.unit && !g.inspect && !g.action && !g.catching && !g.winner) {
      const lane = objectiveAt(pt);
      if (lane && lane !== g.self.lane) send(M.C2S_LANE_ORDER, { lane, action:'select' });
    }
  }
  ui();
}
function updateDrag(e) {
  if (drag?.camera) {
    const dx = drag.x - e.clientX, dy = drag.y - e.clientY;
    if (!drag.moved && Math.hypot(dx, dy) < dragThreshold) return;
    if (dx === drag.lastX && dy === drag.lastY) return;
    drag.lastX = dx;
    drag.lastY = dy;
    drag.moved = true;
    const [x, z, px] = drag.camera;
    scene.look(x + dx / px, z + dy / px / 0.83);
    return;
  }
  if (!drag || drag.moved) return;
  const distance = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
  if (drag.point ? distance < dragThreshold : distance <= 5) return;
  drag.moved = true;
  if (drag.key === 'inspect') return;
  if (drag.key === 'N') {
    if (!canAim()) {
      resetAction();
      return toast(t('战术技能不可用'));
    }
    g.skill = drag.skill;
    choose('N');
    return;
  }
  if (isBuildingCard(drag.key)) {
    g.selected = g.inspect = null;
    if (!g.c.lanes) g.building = drag.key;
    return choose(drag.key);
  }
  if (drag.key === 'E') return choose('E');
  g.action = drag.key;
  if (drag.key === 'move') {
    g.movingId = drag.id;
    g.movingTier = drag.point.unit.id === g.self.wildcard?.id ? 1 : g.world.defs[drag.point.unit.unitId].tier;
    g.selected = g.inspect = g.plotInfo = null;
    g.panel = '';
    ui();
  }
}
function canCancelPointerAction() {
  return g?.action === 'E' || drag?.key === 'E' || drag?.relay || isBuildingCard(drag?.key) || isBuildingCard(g.action);
}
field.oncontextmenu = (e) => e.preventDefault();
// A second mouse button during pointer capture may only fire contextmenu.
window.addEventListener('contextmenu', (e) => {
  if (!canCancelPointerAction()) return;
  e.preventDefault();
  cancel();
});
field.onwheel = (e) => {
  if (!scene || (!g.c.lanes && g.action === 'Q')) return;
  scene.look(scene.x, scene.z, scene.span * (e.deltaY > 0 ? ZOOM_STEP : 0.87));
  if (g.action === 'N' || g.action === 'command') {
    scene.projectCamera(field.clientWidth, field.clientHeight);
    target(e);
  }
};
field.onpointerdown = (e) => {
  if (!scene || drag || !scene.px) return;
  if (e.button !== 0) {
    if (g.action) return cancel();
    pan = [e.clientX, e.clientY, scene.x, scene.z];
    return;
  }
  if (g.action) return execute(e);
  const pt = target(e);
  if (pt.unit && g.laneInfo) {
    g.laneInfo = null;
    ui();
  }
  const silo = !g.world.finale && pt.facility === 'ghostAcademy';
  if (e.pointerType === 'touch' && (touches.size || (!pt.unit && !silo))) {
    if (touches.size >= 2) return;
    field.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, e);
    resetGesture(touches.size > 1);
    return;
  }
  field.setPointerCapture(e.pointerId);
  drag = {
    x: e.clientX, y: e.clientY, key: silo ? 'N' : pt.unit ? 'move' : 'inspect',
    camera: !silo && !pt.unit && e.pointerType === 'mouse' && settingsStore.get().rbLeftPan
      ? [scene.x, scene.z, scene.px] : null,
    id: pt.unit?.id, point: pt, skill: silo ? 'nuke' : null, pointerId: e.pointerId,
  };
};
window.addEventListener('pointermove', (e) => {
  if (!scene || (drag && drag.pointerId !== e.pointerId)) return;
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, e);
    const focus = touchFocus();
    if (!gesture.moved && Math.hypot(focus.x - gesture.x, focus.y - gesture.y) < dragThreshold) return;
    gesture.moved = true;
    scene.panZoom(gesture, focus);
    return;
  }
  if (pan)
    scene.look(pan[2] + (pan[0] - e.clientX) / scene.px, pan[3] + (pan[1] - e.clientY) / scene.px / 0.83);
  updateDrag(e);
  if (drag?.key === 'command') return target(e);
  if (drag?.moved && drag.key !== 'inspect') {
    let el = document.querySelector('#drag');
    if (!el) {
      el = document.createElement('div');
      el.id = 'drag';
      document.body.append(el);
    }
    if (drag.key === 'N') drag.pointer = e;
    target(e);
    const candidate =
      g.valid && g.hover.unit && (g.action === 'W' || (g.action === 'move' &&
        canMerge(g.self, g.world.defs, drag.id, g.hover.unit.id))) ? g.world.defs[g.hover.unit.unitId] : null;
    el.textContent = (g.valid ? '✓ ' : '◇ ') + (drag.key === 'E' && g.valid
      ? g.hover.unit.locked ? t('解锁') : t('锁定')
      : g.self.wildcard && (drag.id === g.self.wildcard.id || g.hover.unit === g.self.wildcard)
        ? t(title.wildcard) + (candidate ? ' · ' + recruitName(candidate) : '')
      : candidate ? (candidate.tier === 5 ? t('2 合 1') : t('合成')) + ' · ' + recruitName(candidate) : drag.key === 'N' ? tacticalInfo(drag.skill).name : t(title[g.action]));
    // Leave the front of the dragged card unobstructed on both boards.
    const left = g.self.standard && g.self.side === 'BLUE' && g.action === 'move' &&
      !candidate && e.clientX > 150;
    el.style.transform = left
      ? `translate(calc(${e.clientX - 12}px - 100%),${e.clientY - 42}px)`
      : `translate(${e.clientX + 10}px,${e.clientY - 42}px)`;
    el.style.color = g.valid ? '#64ffbf' : '#fff';
  } else if (g.action) target(e);
});
window.addEventListener('pointerup', (e) => {
  if (finishTouch(e) || (drag && drag.pointerId !== e.pointerId)) return;
  pan = null;
  if (!drag) return;
  if (drag.key === 'command') {
    updateDrag(e);
    if (drag.moved) return execute(e);
    drag = null;
    return;
  }
  // The release may be the first event outside the tap radius.
  if (drag.point || drag.key === 'E' || drag.key === 'N' || isBuildingCard(drag.key)) updateDrag(e);
  if (!drag) return;
  if (isBuildingCard(drag.key)) {
    if (!drag.moved) {
      if (g.c.lanes) {
        const key = drag.key;
        drag = null;
        return choose(key);
      }
      if (drag.fromPicker) g.building = drag.key;
      return togglePicker();
    }
    if (document.elementFromPoint(e.clientX, e.clientY)?.closest('.strikeCancel')) return cancel();
    return execute(e);
  }
  if (drag.key === 'N') {
    if (!drag.moved) {
      if (drag.point) return openFacility('ghostAcademy');
      if (g.c.casual) {
        const detail = tacticalInfo(drag.skill).detail;
        cancel();
        return toast(detail);
      }
      if (drag.fromPicker) g.skill = drag.skill;
      return toggleTactics();
    }
    if (document.elementFromPoint(e.clientX, e.clientY)?.closest('.strikeCancel')) return cancel();
    return execute(e);
  }
  if (drag.point && !drag.moved) {
    const { point } = drag;
    drag = null;
    return selectPoint(point);
  }
  if (drag.key === 'inspect') {
    drag = null;
    return;
  }
  if (drag.moved) return execute(e);
  if (drag.key === 'E') {
    drag = null;
    return activateLock();
  }
  if (drag.key === 'W') {
    requestMerge(drag.id);
    return cancel();
  }
  if (g.self[drag.key]) {
    const key = drag.key;
    cancel();
    openFacility(key);
  }
  drag = null;
});
window.addEventListener('pointercancel', (e) => {
  if (finishTouch(e) || (drag && drag.pointerId !== e.pointerId)) return;
  pan = null;
  cancel();
});
field.addEventListener('lostpointercapture', (e) => {
  if (!finishTouch(e) && drag?.pointerId === e.pointerId && (drag.point || drag.relay)) cancel();
});
window.addEventListener('pointerdown', (e) => {
  if (e.button === 2 && canCancelPointerAction()) {
    e.preventDefault();
    e.stopPropagation();
    return cancel();
  }
  if (g.sale && !e.target.closest('.sellUnit')) g.sale = null;
  if (g.demolition && !e.target.closest('.demolition')) g.demolition = null;
}, true);
window.addEventListener('blur', () => {
  if (drag) cancel();
  clearConfirmation();
  endTierPress();
});
window.addEventListener('keydown', (e) => {
  if (g.catching || g.entering || g.blocked) return;
  if (g.mode !== 'game') {
    return;
  }
  if (g.communicate) {
    if (e.key === 'Escape') openOverlay('');
    return;
  }
  if (e.repeat || g.winner || g.settings || g.exit) return;
  const k = e.key.toUpperCase();
  if (k === 'ESCAPE') {
    if (g.tierPress) return endTierPress();
    if (g.bookChoice && g.book) {
      g.bookChoice = null;
      ui();
      return;
    }
    if (g.self.offer) send(M.C2S_CANCEL_MERGE);
    g.book = 0;
    g.analysis = false;
    g.exit = false;
    g.panel = '';
    cancel();
    return;
  }
  if (g.action === 'N' && drag) {
    const dir = { W: [0, -1], A: [-1, 0], S: [0, 1], D: [1, 0] }[k];
    if (dir && e.shiftKey) {
      scene.look(scene.x + dir[0] * 4, scene.z + dir[1] * 4);
      scene.projectCamera(field.clientWidth, field.clientHeight);
      target(drag.pointer);
    }
    return;
  }
  if (g.self.offer || g.book || drag || (!g.c.lanes && g.action === 'Q')) return;
  if (g.self.commander && !e.shiftKey && !e.ctrlKey && !e.altKey && (k === 'D' || k === 'F'))
    return selectCommand(COMMANDERS[g.self.commander].skills[k === 'D' ? 0 : 1]);
  if (k === ' ') {
    e.preventDefault();
    scene.home();
    return;
  }
  if (k === '1' || k === '2') return document.querySelectorAll('.hints button')[Number(k)].click();
  const direction = { W: [0, -1], A: [-1, 0], S: [0, 1], D: [1, 0] }[k];
  if (direction && e.shiftKey) return scene.look(scene.x + direction[0] * 4, scene.z + direction[1] * 4);
  if (g.action === 'Q') return;
  if (k === 'N' && tacticalOptions().length) return toggleTactics();
  if (g.world.finale || (g.c.casual && g.world.tick >= g.c.finale.stopSec * 10)) return;
  if (g.c.casual && ['A','G','S'].includes(k)) return togglePicker();
  if (g.panel === 'engineeringBay' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.isComposing) {
    const upgrade = [...document.querySelectorAll('.panel button[data-research]')]
      .find((el) => researchHotkey(el.dataset.research) === k);
    if (upgrade) {
      e.preventDefault();
      return upgrade.click();
    }
  }
  // G still opens the built facility. N only exists once its card replaces G.
  if (g.self.standard && k === 'A') return scene.home();
  if (g.c.lanes && k === 'A') {
    if (g.self.engineeringBay) return openFacility('engineeringBay');
    const error = buildError('engineeringBay');
    return error ? toast(error) : choose('engineeringBay');
  }
  if (k === 'G' && g.self.ghostAcademy) return openFacility('ghostAcademy');
  if (k === 'G' && g.skill && g.self.funds >= g.c.tech.ghostAcademy.buildCost) return choose('ghostAcademy');
  const card = [...document.querySelectorAll('.cards button')].find((el) => el.dataset.hotkey === k);
  if (!card) return;
  if (card.disabled) return card.dataset.blocked && toast(card.dataset.blocked);
  const key = card.dataset.command;
  if (key === 'W') {
    requestMerge();
    return cancel();
  }
  if (key === 'S') {
    if (g.c.lanes) return togglePicker();
    const building = g.building || 'S';
    const error = buildError(building);
    return error ? toast(error) : choose(building);
  }
  if (key === 'N' && g.c.lanes) return toggleTactics();
  if (key === 'N') return openFacility('ghostAcademy');
  if (g.self[key]) return openFacility(key);
  if (key === 'E') return activateLock();
  if (key === 'Z' && g.selected) return send(M.C2S_ASSIGN_RANDOM_SPAWN, { plotUnitId: g.selected });
  choose(key);
});
function radar() {
  const ctx = document.querySelector('#mini')?.getContext('2d');
  if (!ctx || !scene.viewHeight) return;
  ctx.fillStyle = '#0b131d';
  ctx.fillRect(0, 0, 400, 168);
  ctx.fillStyle = '#334455';
  if (g.c.lanes) {
    ctx.save();
    ctx.translate(200, 84);
    const standard = g.c.lanes.standard;
    ctx.scale(100 / 68, 42 / (standard ? g.c.map.heightTiles + 2 : 38));
    ctx.translate(-200, -84 - (standard ? 2 * (g.c.map.yBounds[0]+g.c.map.yBounds[1]) : 0));
    laneRadar(ctx, g);
  } else ctx.fillRect(8, 56, 384, 56);
  // Opposing boards never reveal individual pieces.
  ctx.fillStyle = '#1f2933';
  for (const p of scene.enemyPlots)
    ctx.fillRect(200 + p.left * 4, 84 + p.originY * 4, p.width * 4, p.rows * 4);
  for (const p of scene.alliedPlots) {
    if (!g.players[p.slot]) continue;
    ctx.fillStyle = p.slot === g.slot ? '#ffcf66' : p.slot < g.c.rules.teamSize ? '#4b9bc3' : '#d65851';
    ctx.fillRect(200 + p.originX * 4, 84 + p.originY * 4, p.cols * 4, p.rows * 4);
    ctx.fillStyle = '#bc9652';
    const left = plotX(p, -p.facilityCols, p.facilityCols) - p.facilityCols / 2;
    ctx.fillRect(200 + left * 4, 84 + p.originY * 4, p.facilityCols * 4, p.rows * 4);
    if (p.postCount) for (const i of [0, 1]) {
      ctx.fillStyle = i ? '#ffc56c' : '#68d8bd';
      ctx.fillRect(200 + (plotX(p, 6, 2) - 1) * 4, 84 + (p.originY + i * 2) * 4, 8, 5);
    }
  }
  for (const u of scene.fog.units.values()) {
    ctx.fillStyle = u.side === 'NEUTRAL' ? '#ffcf66' : u.side === 'BLUE' ? '#4cd1ff' : '#ff7167';
    const r = u.kind ? u.radius * 3 : 2;
    ctx.fillRect(200 + u.x * 4 - r, 84 + u.y * 4 - r, 2 * r, 2 * r);
  }
  ctx.strokeStyle = 'white';
  ctx.lineWidth = 2;
  // Use the camera's CSS-space projection, including portrait compensation.
  const w = scene.viewHeight * scene.camera.aspect * 4,
    h = scene.viewHeight * 4 / 0.83;
  ctx.strokeRect(200 + scene.x * 4 - w / 2, 84 + scene.z * 4 - h / 2, w, h);
  if (g.c.lanes) ctx.restore();
}
function measureDetail() {
  if (g.panel === 'S' || g.panel === 'N' || g.detailLayout || (!g.panel && g.inspect == null && g.selected == null && !g.plotInfo)) return;
  const card = root.querySelector(g.panel ? '.panel' : '.readout');
  if (!card || card.hidden) return;
  const area = card.parentElement;
  g.detailLayout = {
    card, left: area.offsetLeft, top: area.offsetTop - field.offsetTop,
    w: area.clientWidth, h: area.clientHeight, cw: card.offsetWidth, ch: card.offsetHeight,
  };
}
let frames = 0,
  stamp = performance.now(),
  lastUI = 0;
recovery.retry = () => {
  if (!scene || g.winner || g.catching || g.blocked || ws?.readyState !== 1) return;
  scene.retryResources();
  recovery.close();
};

function present(view, now, shot) {
  const submitted = drawFrame(scene, view, now, shot, error => {
    if (now >= (scene.nextWarning ?? 0)) {
      console.warn('Battle frame', error);
      scene.nextWarning = now + 5000;
    }
    if (shot) return;
    if (view !== g) {
      scene.previewFailed = true;
      return;
    }
    if (scene.drawFailed || scene.renderer?.getContext?.().isContextLost()) {
      g.blocked = true;
      root.inert = field.inert = true;
      recovery.show('blocked');
    }
    scene.drawFailed = true;
  });
  if (submitted) scene.drawFailed = false;
  return submitted;
}

function frame(now) {
  if (g.mode === 'draft' || g.mode === 'briefing') {
    const seconds = Math.max(0, Math.ceil((g.endAt - now) / 1000));
    if (g.seconds !== seconds) {
      g.seconds = seconds;
      ui();
    }
  }
  if (scene && g.ending) {
    const end = g.ending;
    if (!end.closing) {
      const shot = endingFrame(end, scene.bridge, now);
      if (!present(g, now, shot)) return showPersonal();
      if (shot.finished) {
        // Let the compositor complete the wash even on a slow WebGL frame.
        end.closing = true;
        const wash = end.shade?.animate?.([{ opacity: 0 }, { opacity: 1 }],
          { duration: 680, easing: 'ease-in-out', fill: 'forwards' });
        const finish = () => { if (g.ending === end) showPersonal(); };
        end.wash = wash;
        if (wash) wash.finished.then(finish, finish);
        else finish();
      }
    }
  } else if (scene && g.mode === 'game' && (!g.winner || g.catching)) {
    const w = g.world;
    if (!g.winner && !g.catching) stepFrame(now);
    if (perf && w.tick >= g.tick + 10) {
      g.tick = w.tick;
      g.sync = now;
    }
    // Group layout reads before the scene writes labels and Preact updates the HUD.
    measureDetail();
    if (g.catching) {
      // Keep historic particle hooks off the simulation. Give the foreground
      // to catch-up, while the preview requests its visible models.
      if (!g.blocked && !g.winner && !scene.previewFailed && (!g.previewDraw || now - g.previewDraw > 200)) {
        g.previewDraw = now;
        present({ ...g, world: g.preview || { ...w } }, now);
      }
      return;
    }
    g.focusPreview = null;
    if (g.aimCommand?.action === 'focus' && !g.aimCommand.invalid && scene.fog?.units) {
      const units = [...scene.fog.units.values()];
      const target = focusTarget(units, g.self.side, g.aimCommand);
      if (target) g.focusPreview = { target, shooters:focusResponders(units, target, w.c.lanes.strip !== false) };
    }
    if (g.currentOrder?.action === 'relay') {
      const source = g.relayOrigin ?? g.aimCommand;
      if (source && source.previewAt !== w.tick) {
        if (source === g.relayOrigin) {
          if (source.pointer) target(source.pointer);
        }
        source.ids = relayCandidates(w, g.self, source, g.currentOrder.r);
        source.previewAt = w.tick;
      }
    }
    const pending = w.queue?.find(p => p.action === 'relay' && p.slot === g.slot && p.tick <= w.tick);
    const source = g.relayOrigin && g.aimCommand && g.valid ?
      { ...g.relayOrigin, to:g.aimCommand, r:g.currentOrder.r, side:g.self.side } : pending;
    const key = source && [w.tick, source.x, source.y, source.to.x, source.to.y].join('/');
    if (key !== g.relayKey) {
      g.relayKey = key;
      g.relayPreview = source ? relayMoves({ tick:w.tick, c:w.c, commands:w.commands,
        all:w.all.filter(u => u.side === g.self.side || u.kind || scene.fog?.units.has(u.id)) }, source, true) : null;
    }
    for (const order of w.commands || []) {
      if (order.action !== 'relay' || order.slot !== g.slot || order.doneTick == null ||
          order.actualHits?.length || g.lastMiss === order.orderId) continue;
      g.lastMiss = order.orderId;
      toast(order.landings?.length ? t('投递落点受阻') : t('圈内没有可投递的友军'));
    }
    if (g.blocked || !present(g, now)) return;
    if (!perf && ws?.readyState === 1 && recovery.stage !== 'sync' && recovery.stage !== 'connect') {
      if (g.entering) {
        if (!root.querySelector('.hud')) return;
        g.entering = false;
        root.inert = field.inert = false;
        recovery.show(scene.degraded ? 'partial' : 'ready');
      }
      if (scene.degraded && recovery.stage !== 'partial') recovery.show('partial');
      else if (!scene.degraded && recovery.stage === 'partial') recovery.close();
    }
    const anchor = scene.detailAnchor, box = g.detailLayout;
    if (anchor && box) {
      const [x, y] = detailPosition(anchor.x - box.left, anchor.y - box.top,
        anchor.gap, box.w, box.h, box.cw, box.ch, anchor.forward);
      const translation = x + 'px ' + y + 'px';
      if (box.card.rbTranslation !== translation) box.card.style.translate = box.card.rbTranslation = translation;
    }
    if (g.hudDirty || now - lastUI > 150 || (g.inspect && !scene.fog.units.has(g.inspect))) {
      lastUI = now;
      ui();
      radar();
    }
    frames++;
    if (now - stamp >= 1000) {
      g.fps = Math.round((frames * 1000) / (now - stamp));
      frames = 0;
      stamp = now;
    }
  }
}
const language = initLang().catch(console.warn);
if (!recovery.early) await language;
name ||= t('博士');
function updateTitle() {
  document.title = t('卫戍协议：拉锯战');
}
updateTitle();
onLangChange(() => { updateTitle(); ui(); });
if (perf) {
  const [c, units] = await Promise.all(
    ['rb_config', 'rb_units_all'].map((f) => fetch('/data/' + f + '.json').then((r) => r.json())),
  );
  const pool = Object.fromEntries(
    Object.keys(c.matchPool.tierCaps)
      .map(Number)
      .map((t) => [
        t,
        units.filter((u) => u.tier === t && u.eligible).slice(0, c.matchPool.tierCaps[t].total),
      ]),
  );
  const sizes = location.search.includes('sizes');
  if (sizes) {
    const { preview } = await fetch('/data/rb_units_report.json').then((r) => r.json());
    // Keep normal definitions from overwriting the preview flags.
    for (const tier of Object.keys(pool).filter((t) => +t > 1)) pool[tier] = [];
    const soldier = units.find((u) => u.family === '1002');
    pool[1] = [
      soldier,
      ...preview.map((a) => ({ ...soldier, ...a, modelId: a.id })),
      ...['1254', '1255', '1256', '10147'].map((f) => units.find((u) => u.family === f)),
    ].map((u) => ({ ...u, preview: true, speed: 0 }));
  }
  const players = Array.from({ length: c.rules.teamSize * 2 }, (_, slot) => ({
    slot, id: slot + 1, isBot: true, online: true,
    plotUnits: [],
    pylons: [],
    benches: [],
    engineeringBay: null,
    ghostAcademy: null,
    levels: { C: 0, D: 0, U: 0, R: 0, B: 0, M: 0 },
    autoBuy: false, autoMerge: 0, autoMergeTier: 2,
    nukes: { sources: [slot + 1], spent: [] },
    queue: {},
    cooldowns: {},
    funds: 0,
    side: slot < c.rules.teamSize ? 'BLUE' : 'RED',
    avatarId: Object.keys(botOperators)[slot],
    operatorName: Object.values(botOperators)[slot],
  }));
  g = {
    mode: 'game',
    speed: 1,
    world: new RbWorld(c, pool, 1),
    ...activeSlots(players, c.rules.teamSize),
    pool,
    c,
    players,
    self: players[0],
    slot: 0,
    tick: 0,
    sync: performance.now(),
    lastStep: performance.now(),
  };
  const siege = location.search.includes('siege');
  const skills = location.search.includes('skills');
  for (const s of [1, -1]) {
    const defs = skills ? [...pool[6], ...pool[5], ...pool[4]] : siege ? pool[5] : pool[1];
    if ((sizes || siege) && s < 0) continue;
    g.world.spawn({
      side: s === 1 ? 'BLUE' : 'RED',
      ownerId: s === 1 ? 1 : c.rules.teamSize + 1,
      buffs: { atkMult: 1, hpMult: 20, defMult: 1, resFlatBonus: 0 },
      spawns: Array.from({ length: sizes || skills ? defs.length : siege ? 220 : 110 }, (_, i) => ({
        unitId: defs[i % defs.length].id,
        x: sizes
          ? (i - 2.5) * 2.25
          : skills
            ? -s * (1.4 + 1.4 * (i % 7))
            : siege
              ? 29 - (i % 20) * 0.6
              : -s * (1 + (i % 10)),
        y: sizes
          ? 0
          : skills
            ? (Math.floor(i / 7) - Math.floor((defs.length - 1) / 7) / 2) * 1.25
            : Math.floor(i / (siege ? 20 : 10)) - 5,
      })),
    });
  }
  if (skills) for (const u of g.world.all) if (!u.kind) u.hp = Math.floor(u.maxHp * 0.8);
  scene = new RbScene3D(field, c, 0);
  scene.look(siege ? 27 : 0, 0, sizes ? 10 : 17);
  loadSkins(g);
} else if (location.hash) join();
else location.replace('/');
ui();
frameLoop(frame)();
