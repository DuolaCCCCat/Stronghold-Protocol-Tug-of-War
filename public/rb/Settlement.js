import { fillStyle, segments } from './meter.js';
import { COMMANDERS } from '/shared/rb_commanders.js';
import { RightDrawer, rememberDrawer } from './RightDrawer.js';
import { html, Icon } from '/js/ui/components.js';
import { useState, useEffect, useRef, useLayoutEffect } from '/vendor/hooks.module.js';
import { copyText } from '/js/ui/clipboard.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { useStore } from '/js/store.js';
import { t } from '/shared/i18n.js';
import { seatFace } from '/shared/rb_profile.js';
import { rank, ranks } from './records.js';
import { loadCatalog } from './profile.js';
import { battleReport, channels, number, percent, tierName, settlementData } from './settlementData.js';

function reportArts() {
  return loadCatalog().then((catalog) => new Map(catalog.illustrations.map((a) => [a.id, a])));
}

export function prepareReport(game) {
  game.reportArtRequest = reportArts().then((arts) => {
    game.reportArts = arts;
    const art = arts.get(game.participants.find((p) => p?.slot === game.slot)?.illustration);
    if (art) {
      const image = new Image();
      image.src = art.illust || art.portrait;
      image.decode?.().catch(() => {});
    }
    return arts;
  }).catch(console.warn);
}

function legend() {
  return html`<div class="settle-legend">${channels.map(([, label, key]) =>
    html`<span><i style=${{ background: 'var(--rb-dmg-' + key + ')' }}></i>${t(label)}</span>`)}</div>`;
}
// As in the battle HUD, the track compares damage against the leader.
function bar(row, peak, share = row.share, key = 'damage') {
  if (key === 'healing') {
    const desc = t('治疗') + ' ' + number(row.healing) + ' · ' + share;
    return html`<div class="settle-mix settle-share" role="img" aria-label=${desc} title=${desc}>
      <i style=${{ ...fillStyle(row.healing, peak), background: 'var(--mint)' }}></i>
    </div>`;
  }
  const types = key === 'taken' ? row.takenTypes : row.types;
  const label = channels.map(([type, name]) => t(name) + ' ' + number(types[type])).join(' · ');
  const desc = share + ' · ' + label;
  return html`<div class="settle-mix settle-share" role="img" aria-label=${desc} title=${desc}>
    ${segments(channels, types, peak).map(style =>
      html`<i style=${{ ...style, background: 'var(--rb-dmg-' + style.background + ')' }}></i>`)}
  </div>`;
}
const badge = (p) => p.badge && html`<strong class=${'settle-badge ' + p.badge}>${p.badge}</strong>`;
function identity(p, art) {
  const spec = COMMANDERS[p.commander];
  const fallback = art ? seatFace(p) : '/rb/default-art.svg';
  return html`<div class="settle-id">
    <img src=${spec?.face || fallback} alt="" onError=${({ currentTarget: img }) => {
      const src = img.getAttribute('src');
      if (src === spec?.face && spec.fallbackFace) img.src = spec.fallbackFace;
      else if (src !== fallback) img.src = fallback;
      else img.hidden = true;
    }}/>
    <div><b>${p.name}</b><small>${t(art?.name || p.operatorName || '')}${art?.skin && ' · ' + t(art.skin)}</small></div>
    ${p.self && html`<em>${t('我')}</em>`}
  </div>`;
}
const metric = (label, value) => html`<div><small>${label}</small><b>${value}</b></div>`;
function Trophy({ me, cups, animate = true }) {
  const reduced = useStore(s => s.rbReduceMotion, Object.is, settingsStore);
  const [done, finish] = useState(!animate || reduced);
  useEffect(() => {
    if (done) return;
    if (reduced) return finish(true);
    const timer = setTimeout(() => finish(true), 180);
    return () => clearTimeout(timer);
  }, [done, reduced]);
  const before = Math.max(0, cups - Number(me.won));
  const value = done || reduced ? cups : before;
  const index = rank(value);
  return html`<section class="settle-trophy">
    <svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 15v3l-3 4m7-7v3l3 4M18 2H6v7a6 6 0 0 0 12 0Z"/>
    </svg>
    <div><div class="settle-line"><b>${t('个人战绩')}　${ranks[index][1]}</b>${badge(me)}
      <strong key=${value}>${value}</strong><em>${me.delta}</em></div>
      <div class="settle-mix" role="progressbar" aria-label=${t('个人战绩')} aria-valuemin="0"
        aria-valuemax=${ranks.at(-1)[0]} aria-valuenow=${Math.min(value, ranks.at(-1)[0])}>
        <i style=${fillStyle(value, ranks.at(-1)[0])}></i></div>
      <div class="settle-line">${ranks.map(([n, r]) => html`<small class=${value >= n ? 'earned' : ''}>${r} · ${n}</small>`)}</div>
    </div>
  </section>`;
}

function portrait(p, art, open, finalLabel, peakDamage) {
  return html`<button class="settle-card" data-slot=${p.slot} onClick=${e => open(p.slot, e.currentTarget)}>
    <div class="settle-image"><img class="settle-art" src=${art?.portrait || '/rb/default-art.svg'} alt="" /></div>
    <div class="settle-stamps">${badge(p)}<span>${p.isBot ? 'AI' : p.delta}</span></div>
    <div class="settle-data">
      ${identity(p, art)}
      <div class="settle-line"><small>${t('总伤害')}</small><small>${t('阵营占比')}</small></div>
      <div class="settle-line"><strong>${number(p.damage)}</strong><b>${p.share}</b></div>
      ${bar(p, peakDamage)}
      <div class="settle-line settle-final"><small>${finalLabel}</small><b>${number(p.finalDamage)}</b></div>
      <div class="settle-line">${metric(t('总治疗'), number(p.healing))}${metric(t('对 BOSS'), number(p.bossDamage))}</div>
      <div class="settle-tier">${t('最高阶')} <b>${tierName(p.top?.tier)}</b> <span>${p.top?.name}</span></div>
      <div class="settle-link">${t('兵种明细')} <${Icon} name="chevronRight"/></div>
    </div>
  </button>`;
}

function details(players, arts, open, finalLabel, peakDamage) {
  const labels = [t('玩家 / 干员'), t('奖杯变动'), t('总伤害'), t('阵营占比'), t('相对伤害'),
    t('对 BOSS'), t('总治疗'), 'DPS', 'HPS', t('最高阶'), finalLabel, t('明细')];
  return html`<table class="settle-table">
    <thead><tr>${labels.map((label) => html`<th>${label}</th>`)}</tr></thead>
    <tbody>${players.map((p) => html`<tr class=${p.side} onClick=${e => open(p.slot, e.currentTarget)}>
      <td><div class="settle-line">${identity(p, arts.get(p.illustration))}${badge(p)}</div></td>
      <td>${p.delta}</td><td><strong>${number(p.damage)}</strong></td><td>${p.share}</td><td>${bar(p, peakDamage)}</td>
      <td>${number(p.bossDamage)}</td><td>${number(p.healing)}</td><td>${p.dps}</td><td>${p.hps}</td>
      <td title=${p.top?.name}>${tierName(p.top?.tier)}</td><td>${number(p.finalDamage)}</td><td><button>${t('兵种明细')} ›</button></td>
    </tr>`)}</tbody>
  </table>`;
}

function useScroll(memory, view) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const saved = memory.get(view);
    node.scrollTo(saved?.left || 0, saved?.top || 0);
    const save = () => memory.set(view, { left: node.scrollLeft, top: node.scrollTop });
    node.addEventListener('scroll', save, { passive: true });
    return () => node.removeEventListener('scroll', save);
  }, [view]);
  return ref;
}

function Drawer({ p, art, finalLabel, memory }) {
  const [key, select] = useState(memory.key || 'damage');
  const [finalOnly, scope] = useState(memory.finalOnly || false);
  memory.key = key;
  memory.finalOnly = finalOnly;
  const list = useScroll(memory.scroll, key + finalOnly);
  const final = finalOnly && p.finale;
  const totals = final || p;
  const rows = p.units.filter(u => !final || u.finale)
    .map(u => final ? { ...u, ...u.finale } : u)
    .filter(u => key === 'damage' || u[key] > 0)
    .sort((a, b) => b[key] - a[key]);
  const peak = rows[0]?.[key] || 0;
  return html`<div class="settle-content">
      <div class="settle-line">${identity(p, art)}${badge(p)}</div>
      <div class="settle-switches">
        <div>
          <button aria-pressed=${key === 'damage'} onClick=${() => select('damage')}>${t('伤害')}</button>
          <button aria-pressed=${key === 'taken'} onClick=${() => select('taken')}>${t('承伤')}</button>
          <button aria-pressed=${key === 'healing'} onClick=${() => select('healing')}>${t('治疗')}</button>
        </div>
        ${p.finale && html`<div>
          <button aria-pressed=${!finalOnly} onClick=${() => scope(false)}>${t('本局累计')}</button>
          <button aria-pressed=${finalOnly} onClick=${() => scope(true)}>${t('决战波次')}</button>
        </div>`}
      </div>
      <div class="settle-line">${metric(t('总伤害'), number(totals.damage))}${metric(t('总承伤'), number(totals.taken))}
        ${metric(t('总治疗'), number(totals.healing))}${metric(t('对 BOSS'), number(totals.bossDamage))}</div>
      <div class="settle-line">${key === 'healing' ? metric('HPS', totals.hps) : legend()}
        <small>${key === 'healing' ? t('治疗降序') : key === 'taken' ? t('承伤降序') : t('伤害降序')}</small></div>
      <div class="settle-list" tabIndex="0" ref=${list}>${rows.length ? rows.map((u, i) => {
        const share = percent(u[key], totals[key]);
        return html`<article key=${u.id} class="settle-line settle-unit">
          <small>${String(i + 1).padStart(2, '0')}</small>
          <img src=${u.face} alt="" loading="lazy" onError=${({ currentTarget: img }) => {
            if (img.getAttribute('src') !== seatFace(p)) img.src = seatFace(p);
            else img.hidden = true;
          }}/>
          <div>
            <div class="settle-line"><em>${tierName(u.tier)}</em><b title=${u.name}>${u.name}</b>
              <strong>${number(u[key])} (${share})</strong></div>
            ${bar(u, peak, share, key)}
            ${key === 'taken' ? html`<div class="settle-line">
              <small>${t('每秒承伤')} ${u.dtps}</small><small>${t('其中召唤物')} ${number(u.summonTaken)}</small>
            </div>` : key === 'healing' ? html`<small>HPS ${u.hps}</small>` : html`
              <div class="settle-line"><small>DPS ${u.dps}</small><small>${t('总治疗')} ${number(u.healing)}</small>
                <small>HPS ${u.hps}</small></div>
              <div class="settle-line">${!final && html`<small>${finalLabel} ${number(u.finalDamage)}</small>`}
                <small>${t('对 BOSS')} ${number(u.bossDamage)}</small></div>`}
          </div>
        </article>`;
      }) : html`<small>${key === 'taken' ? t('暂无承伤记录') : key === 'healing' ? t('暂无治疗记录') : t('暂无本地战斗记录')}</small>`}</div>
      <small>${t('条长以本页最高值为基准')} · ${t('召唤物计入所属单位')}</small>
  </div>`;
}

function PersonalReport({ report, art, trophy }) {
  const { me, mode, duration, wave, condition, result, finalLabel } = report;
  const ace = me.units.find((u) => u.id !== 'commander' && u.damage > 0);
  return html`<div class="personal-page">
    <div class="personal-hero">
      <img class="personal-art" src=${art?.illust || art?.portrait || '/rb/default-art.svg'} alt="" />
      <div class="personal-sign">${identity(me, art)}</div>
    </div>
    <div class="personal-body">
      <h1 tabIndex="-1"><strong>${report.draw ? 'DRAW' : me.won ? 'VICTORY' : 'DEFEAT'}</strong> ${result}</h1>
      <div class="settle-tags">${[mode, duration, wave, condition].map(v => html`<span>${v}</span>`)}</div>
      ${trophy}
      <div class="personal-stats">
        <div class="personal-total">
          <div class="settle-line">${metric(t('总伤害'), number(me.damage))}${metric(t('阵营占比'), me.share)}</div>
          ${bar(me, report.peakDamage)}${legend()}
        </div>
        <div class="personal-pair">${metric(t('对 BOSS'), number(me.bossDamage))}${metric(finalLabel, number(me.finalDamage))}</div>
        <div class="personal-pair">${metric(t('总治疗'), number(me.healing))}${metric('HPS', me.hps)}</div>
        <div class="personal-pair">${metric(t('最高阶'), tierName(me.top?.tier))}${metric(t('伤害最高兵种'), ace?.name || '—')}</div>
      </div>
    </div>
  </div>`;
}

export function Settlement({ game, room, leave, returnRoom, toast, personal = false, onPersonal }) {
  const [table, switchView] = useState(false);
  const [origin, setOrigin] = useState(null);
  const [visible, show] = useState(false);
  const slot = origin?.slot;
  const [arts, setArts] = useState(game.reportArts || new Map());
  useEffect(() => {
    if (!game.reportArts) (game.reportArtRequest || reportArts()).then((loaded) => {
      if (loaded) setArts(loaded);
    }).catch(console.warn);
  }, []);
  const report = settlementData(game);
  const { teams, me, players, total, finalLabel, peakDamage } = report;
  const [memory] = useState(() => ({ scroll: new Map(), seats: new Map() }));
  const stage = useScroll(memory.scroll, personal ? 'personal' : table ? 'table' : 'wall');
  function open(slot, node) {
    setOrigin(rememberDrawer(node, stage.current, slot));
    show(true);
  }
  const proceed = useRef(null);
  const [first, finish] = useState(() => personal && sessionStorage.rbReportSeen !== String(game.matchId));
  useLayoutEffect(() => {
    sessionStorage.rbReportSeen = game.matchId;
  }, []);
  useLayoutEffect(() => {
    if (personal) proceed.current.focus({ preventScroll: true });
  }, [personal]);
  useLayoutEffect(() => { if (!personal) finish(false); }, [personal]);
  const trophy = html`<${Trophy} me=${me} cups=${game.cups ?? me.cups + Number(me.won)} animate=${personal && first} />`;
  const { returned, total: humans } = game.returns;
  const focus = players.find((p) => p.slot === slot);
  if (focus && !memory.seats.has(slot)) memory.seats.set(slot, { scroll: new Map() });
  async function copy() {
    toast(await copyText(battleReport(report)) ? t('战报已复制') : t('复制失败'));
  }
  return html`<section class=${'settlement ' + (personal ? 'personal ' : '') + (first && personal ? 'premiere ' : '') + (report.draw ? 'draw' : me.won ? 'win' : 'loss')}>
    <div class="settle-page">
      ${personal ? html`<header class="personal-label">${t('个人战报')} <span>PERSONAL REPORT</span></header>` : html`
      <div class="settle-head">
        <header class="settle-line"><div>
          <h1 tabIndex="-1"><strong>${report.draw ? 'DRAW' : me.won ? 'VICTORY' : 'DEFEAT'}</strong> <span>//</span> ${report.result}</h1>
          <div class="settle-tags">${[report.mode, report.duration, report.wave, report.condition].map(v => html`<span>${v}</span>`)}</div>
        </div>${trophy}</header>
        <section class="settle-ratio"><div class="settle-line">
          ${teams.map((team) => html`<div class=${team.side}>${team.label} <b>${number(team.damage)}</b>
            <strong>${percent(team.damage, total)}</strong> · ${finalLabel} ${number(team.finalDamage)}</div>`)}
          <small>${t('阵营总伤害对比')}</small></div>
          <div class="settle-mix">${teams.map((team) => html`<i class=${team.side}
            style=${{ background: 'var(--team)', width: percent(team.damage, total) }}></i>`)}</div>
        </section>
        <nav class="settle-line"><div>
          ${[t('立绘总览'), t('详细数据')].map((name, i) =>
          html`<button aria-pressed=${table === !!i} onClick=${() => switchView(!!i)}>${name}</button>`)}</div>
          <div class="settle-line"><small>${t('条长以最高伤害为基准')}</small>${legend()}</div></nav>
      </div>`}
      <div class="settle-stage" ref=${stage}>${personal ? html`<${PersonalReport}
        report=${report} art=${arts.get(me.illustration)} trophy=${trophy}/>` : table ? details(players, arts, open, finalLabel, peakDamage) : html`<div class="settle-wall">
        ${teams.map((team) => html`<div class=${team.side}>
          ${team.members.map((p) => portrait(p, arts.get(p.illustration), open, finalLabel, peakDamage))}
        </div>`)}<b>VS</b></div>`}</div>
      <footer class="settle-line">
        <div class="settle-count"><span>${t('房间 {key} 保留中', { key: room })}　</span>
          <em>${t('{n}/{total} 已返回房间', { n: returned, total: humans })}</em></div>
        <button onClick=${copy}><${Icon} name="copy"/> ${t('复制战报')}</button>
        <button onClick=${leave}>${t('返回大厅')}</button>
        <button class="settle-return" onClick=${returnRoom}>${t('返回房间')}</button>
        ${personal ? html`<button class="personal-next" ref=${proceed} onClick=${() => onPersonal(false)}>
          ${t('查看全员战绩')} <${Icon} name="chevronRight"/></button>` :
          html`<button class="personal-back" onClick=${() => onPersonal(true)}>‹ ${t('个人战报')}</button>`}
      </footer>
    </div>
    <${RightDrawer} open=${visible && !!focus} origin=${origin} close=${() => show(false)} title=${t('兵种明细')}>
      ${focus && html`<${Drawer} key=${slot} memory=${memory.seats.get(slot)} finalLabel=${finalLabel}
        p=${focus} art=${arts.get(focus.illustration)}/>`}
    <//>
  </section>`;
}
