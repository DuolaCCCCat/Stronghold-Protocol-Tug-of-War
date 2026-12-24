import { html } from '/js/ui/components.js';
import { t, N_ } from '/shared/i18n.js';
import { HALF_WIDTH, HUB_RADIUS, HALF_LENGTH, MINE_DECK, BRIDGE_HALF, TURN_RADIUS, MINES, ROADS, mineY, postAt, richAt, nextRichTick, road, mineDisplay, stormTicksLeft, STORM_RADIUS, MINE_RADIUS } from '/shared/rb_threeLane.js';
import { RB_MSG as M } from '/shared/rb_protocol.js';

const names = { north: N_('北矿'), mid: N_('中路'), south: N_('南矿') };
const label = (lane) => t(names[lane]);
const team = (side) => side === 'BLUE' ? t('蓝方') : t('红方');
const seats = (slot) => slot % 3 ? 'B' : 'A';
const eta = (ticks) => Math.max(0, Math.ceil(ticks / 10)) + 's';

export function objectiveAt({x,y}) {
  if (x*x+y*y <= STORM_RADIUS**2) return 'mid';
  return MINES.find((lane) => x*x+(y-mineY(lane))**2 <= MINE_RADIUS**2);
}

export function lanePanel(g, scene, send, ui, avatar, remain, { mines, enemyDouble }) {
  const { world: w, self: p } = g;
  const { lanes, tick } = w, { storm } = lanes;
  const standard = g.c.lanes.standard;
  const locked = remain <= 15;
  const ally = g.players.find((a) => a && a.side === p.side && a.id !== p.id);
  const enemy = (g.lastOrders || []).filter((v) => v.side !== p.side);
  const { rich, mineTick } = mineDisplay(g, mines);
  const next = nextRichTick(mineTick);
  const order = (lane, action = 'select') => {
    if (g.inspect != null) {
      g.inspect = null;
      ui();
    }
    send(M.C2S_LANE_ORDER, { lane, action });
  };
  const assigned = (a, lane) => a?.plotUnits?.filter((u) => postAt(a, u.col, u.row)?.lane === lane) || [];
  const coverage = (lane) => [p, ally].filter((a) =>
    assigned(a, lane).length).map((a) => seats(a.slot)).join('/');
  const count = p.plotUnits.filter((u) => u.col >= 0 && u.col < 6).length;
  const preview = (lane) => {
    g.laneInfo = g.laneInfo === lane ? null : lane;
    ui();
  };
  const drop = (e, action) => {
    const { x, y } = scene.pick(e.clientX, e.clientY);
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const lane = el?.closest('[data-objective]')?.dataset.objective || el?.closest('[data-route]')?.dataset.route ||
      (!el?.closest('.lanePanel') && Math.abs(x) < 8 && Math.abs(y) < 20 ? y < -8 ? 'north' : y > 8 ? 'south' : 'mid' : null);
    if (action === 'raid' && (lane === 'mid' || lane === g.laneInfo)) order(g.laneInfo, action);
    else if (lane && action === 'select') order(lane, action);
    else if (action === 'select' && el?.closest('.orderHandle')) preview(p.lane);
  };
  const detail = g.laneInfo;
  const [blue, red] = lanes.counts.mid || [0, 0];
  const waiting = !!storm.active || storm.ready > tick;
  const leading = storm.points < 0 ? 'BLUE' : storm.points > 0 ? 'RED' : '';
  const percent = standard ? Math.floor(Math.abs(storm.points) * 100 / g.c.lanes.points) : Math.abs(storm.points) / 10;
  const occupier = blue ? 'BLUE' : 'RED';
  const phase = storm.active ? team(storm.active) + ' ' + t('爱国者攻城中') :
    storm.iceUntil > tick ? t('冻结') + ' ' + eta(storm.iceUntil - tick) :
    tick >= g.c.lanes.stop ? t('最终决战') :
    waiting ? (storm.round ? t('恢复中') : t('准备中')) + ' ' + eta(storm.ready - tick) :
    blue && red ? t('争夺') : !blue && !red ? t('暂停') :
    team(occupier) + ' ' + t('占领中') + ' ' + eta(standard
      ? g.c.lanes.points + (leading && leading !== occupier ? Math.ceil(Math.abs(storm.points) / 2) : -Math.abs(storm.points))
      : stormTicksLeft(storm.points, occupier));
  const meter = () => html`<span class="stormGauge" data-wait=${waiting}
    role="meter" aria-label=${label('mid')} aria-valuemin="-100" aria-valuemax="100"
    aria-valuenow=${Math.sign(storm.points) * percent} aria-valuetext=${phase + (leading ? ' · ' + team(leading) + ' ' + percent + '%' : '')}>
    <i class=${leading} style=${{ width: percent / 2 + '%' }}/>
  </span>`;
  const nextMine = richAt(g.c.lanes.seed, next);
  const rotation = '◆ ' + label(nextMine) + ' ' + eta(next - Math.max(tick, mineTick));
  const status = (lane) => {
    const m = lanes[lane];
    if (lane === 'mid') return phase;
    const mine = mines[lane];
    if (mine) return mine.rate ? team(mine.side) + ' +' + mine.rate : t('争夺停产');
    return m.paused ? t('争夺停产') : m.owner ? team(m.owner) :
      Math.max(...Object.values(m.progress)) ? Math.max(...Object.values(m.progress)) * 2 + '%' : t('中立');
  };
  const synced = g.players[g.slot] ?? p;
  const recall = (id) => synced.recalls?.includes(id) || synced.lockedRecalls?.includes(id);
  const ready = (u) => u.task === 'guard' && u.stationed && !u.waiting &&
    u.x ** 2 + (u.y - mineY(u.lane)) ** 2 <= MINE_RADIUS ** 2;
  const postState = (lane) => {
    const guards = w.all.filter((u) => u.sourceKey && (u.postLane || u.lane) === lane &&
      u.side === p.side && !u.dead && u.hp > 0);
    const own = assigned(p, lane);
    const pending = own.length > 0 && own.every((u) => recall(u.id));
    const leaves = (u) => u.ownerId === p.id && ready(u) && own.some((card) =>
      card.id === u.cardId && (card.assignment || 0) === u.assignment);
    const producing = lanes[lane].owner === p.side && !lanes[lane].paused;
    const stays = guards.some((u) => !leaves(u) && ready(u) && u.eligibleTicks >= 15);
    const canRecall = own.length && guards.some((u) => u.ownerId === p.id && u.task === 'raid');
    const raidLabel = t('撤防入中') + (producing ? ' · ' + (stays ? t('继续生产') : t('停产')) : '');
    return { guards, pending, canRecall, raidLabel, canRaid: guards.some(leaves) };
  };
  const posts = standard ? {} : { north:postState('north'), south:postState('south') };
  const { guards, pending, canRecall, raidLabel, canRaid } = posts[detail] || {};
  scene.laneOrders ??= {};
  const pins = !standard && !g.action && !g.catching && !g.ending && !g.winner && !g.panel && !g.analysis && !g.communicate &&
    ROADS.map((lane) => {
      const post = posts[lane];
      const routeName = t('主攻') + ' ' + label(lane);
      return html`<div class="mapOrder" key=${lane} data-objective=${lane}
        ref=${(el) => { scene.laneOrders[lane] = el; }}
        onWheel=${(e) => scene.parent.onwheel?.(e)}>
        <button data-order="select" aria-pressed=${p.lane === lane} aria-label=${routeName}
          title=${routeName + ' · ' + status(lane)} onClick=${() => order(lane)}>
          <span aria-hidden="true">${p.lane === lane ? '✓' : '↗'}</span>
          ${p.lane === lane ? routeName : label(lane)}</button>
        ${post?.canRaid && html`<button data-order="raid" title=${post.raidLabel}
          onClick=${() => order(lane,'raid')}>${t('撤防入中')}</button>`}
        ${!!post?.canRecall && html`<button data-order="recall" disabled=${post.pending}
          title=${post.pending ? t('已预约 · 随下波补防') : t('下波召回')}
          onClick=${() => order(lane,'recall')}>${post.pending ? '✓ ' : ''}${t('下波回防')}</button>`}
      </div>`;
    });
  const scan = (a) => a?.scanner && eta(Math.max(a.scanner.ready, a.cooldowns.scan || 0) - tick);
  const intel = html`<section class="lanePanel laneIntel">
    <div class="laneLine">
      <div class="stormTitle">
        <span class="BLUE">${team('BLUE')} ${leading === 'BLUE' ? percent : 0}%</span>
        <strong>${label('mid')} · ${phase}</strong>
        <span class="RED">${leading === 'RED' ? percent : 0}% ${team('RED')}</span>
      </div>
      ${meter()}
    </div>
    ${!!enemyDouble && html`<span class="laneMineAlert" role="status">${t('敌双矿 · 每人 +{rate}/秒', { rate: enemyDouble })}</span>`}
    ${g.checking != null && html`<div class="laneCheck" role="status">${t('正在校验战场')} · ${g.checking}</div>`}
  </section>`;
  if (standard) {
    const active = p.plotUnits.filter(u => u.col >= 0).length;
    return { intel, controls: html`<section class="standardRoster">
      <button onClick=${() => scene.home()} title=${t('备战区')}>⌂ ${seats(g.slot)}</button>
      <span>${t('出战阵容')} <b>${active}/${p.capacity}</b></span>
      <span>${t('候补')} <b>${p.plotUnits.length - active}/6</b></span>
      ${p.reservation && html`<button class="reserveVI" title=${t('取消预约')}
        onClick=${() => send(M.C2S_CANCEL_MERGE, { reservation: true })}>VI ↑ ${eta(g.c.lanes.sixth-tick)} ×</button>`}
    </section>` };
  }
  const controls = html`<section class="lanePanel laneControls">
    <div class="laneStrip">
      <button class="orderHandle" data-empty=${!count} data-alert=${remain <= 95}
        onPointerDown=${(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerUp=${(e) => drop(e, 'select')}>${t('主攻 {n} 人', { n: count })} ↗
        <small>${locked ? t('已锁定') + ' ' + label(synced.lockedLane || p.lane) : t('锁定') + ' ' + eta(remain - 15)}</small>
      </button>
      ${ROADS.map((lane) => html`<div class="route" data-route=${lane}>
        <button aria-pressed=${p.lane === lane} onClick=${() => order(lane)}
          title=${lane === 'mid' ? phase : status(lane) + ' · ' + rotation}>
          <b>${rich === lane && html`<em>◆</em>`}${label(lane)}</b>
          ${lane !== 'mid' && html`<small class=${'laneRead ' + (mines[lane]?.side || lanes[lane]?.owner || '')}>
            ${status(lane)}</small>`}
        </button>
        <button class="laneZoom" aria-expanded=${detail === lane} aria-label=${label(lane) + ' · ' + t('详情')}
          onClick=${() => preview(lane)}>⌃</button>
      </div>`)}
      <button class="laneHome" onClick=${() => {scene.home(); if (detail) preview(detail);}}>⌂ ${seats(g.slot)}
        ${ally && html`<small title=${scan(ally) || ''}>${seats(ally.slot)} ${label(ally.lane)}</small>`}
      </button>
    </div>
    ${detail && html`<div class="laneDetails">
      <div><b>${label(detail)} · ${status(detail)}</b>
        <button onClick=${() => { scene.look(0, detail === 'mid' ? 0 : mineY(detail), 15); preview(detail); }}>◎ ${t('查看战场')}</button>
        <button onClick=${() => preview(detail)}>×</button>
      </div>
      ${detail === 'mid' ? html`${meter()}
        <small>${t('蓝方')} ${blue} / ${t('红方')} ${red}</small>
        ${!!enemy.length && html`<small>${t('敌方上波')} ${enemy.map((a) => label(a.lane)).join('/')}</small>`}`
        : html`<small>${t('主力经矿点直桥入中')} · <span class="nextRich">${rotation}</span></small>
          <small class=${!coverage(detail) ? 'laneWarning' : ''}>${coverage(detail) ? coverage(detail) + ' ' + t('驻防格') : t('可断产，无人占矿')}</small>
          <div class="laneGuards">${guards.map((u) => html`<span>${avatar(w.defs[u.unitId])} ${seats(u.slot)}
            ${u.task === 'raid' ? t('已转中') : ready(u) ? t('已到岗') : t('在途')}</span>`)}</div>
          <div><button disabled=${!canRaid}
            onPointerDown=${(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerUp=${(e) => {
              if (e.currentTarget.contains(document.elementFromPoint(e.clientX, e.clientY))) order(detail, 'raid');
              else drop(e, 'raid');
            }} onClick=${(e) => { if (!e.detail) order(detail, 'raid'); }}>${raidLabel}</button>
            <button data-pending=${pending} disabled=${pending || !canRecall}
              onClick=${() => order(detail, 'recall')}>${pending ? t('已预约 · 随下波补防') : t('下波召回')}</button></div>`}
    </div>`}
  </section>`;
  return { intel, controls, pins };
}

export function laneRadar(ctx, g) {
  ctx.save();
  ctx.translate(200, 84);
  ctx.scale(4, 4);
  if (g.c.lanes.standard) {
    ctx.fillStyle = '#415768';
    ctx.fillRect(-26,-6,52,12);
    ctx.strokeStyle = '#edbb64';
    ctx.lineWidth = 0.38;
    ctx.beginPath();
    ctx.arc(0,0,g.c.lanes.radius,0,2*Math.PI);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const draw = (points, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(points[0].x,points[0].y);
    for (let i = 1; i < points.length; i++) {
      const p = points[i], next = points[i+1];
      if (next && p.y && p.x && (p.y !== points[i-1].y || p.y !== next.y))
        ctx.arcTo(p.x,p.y,next.x,next.y,TURN_RADIUS);
      else ctx.lineTo(p.x,p.y);
    }
    ctx.stroke();
  };
  draw([{ x: -HALF_LENGTH, y: 0 }, { x: HALF_LENGTH, y: 0 }], HALF_WIDTH * 2, '#415768');
  for (const lane of MINES) {
    for (const side of ['BLUE', 'RED']) draw(road(side, lane, 'guard'), BRIDGE_HALF * 2, '#415768');
    draw(road('BLUE', lane, 'raid').slice(0, 2), BRIDGE_HALF * 2, '#415768');
  }
  const { rich } = mineDisplay(g);
  for (const lane of ROADS) {
    ctx.fillStyle = rich === lane ? '#d9a24c' : '#6e8090';
    ctx.beginPath();
    ctx.arc(0, lane === 'mid' ? 0 : mineY(lane), lane === 'mid' ? HUB_RADIUS : MINE_DECK, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.setLineDash([1, 0.7]);
  draw(road(g.self.side, g.laneInfo || g.self.lane), 0.65, '#6fffd0');
  ctx.restore();
}
