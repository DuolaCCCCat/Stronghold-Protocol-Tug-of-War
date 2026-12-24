import { fillStyle, segments } from './meter.js';
import { html, Icon } from '/js/ui/components.js';
import { useState } from '/vendor/hooks.module.js';
import { seatFace, seatName } from '/shared/rb_profile.js';
import { recruitName } from '/shared/rb_recruits.js';
import { t, N_ } from '/shared/i18n.js';

const types = [
  ['PHYSICAL', N_('物理'), '#ffab58'], ['ARTS', N_('法术'), '#65b4ff'],
  ['TRUE', N_('真实'), '#ff626b'], ['ELEMENT', N_('元素'), '#b78aff'],
];
const number = (n) => Math.round(n).toLocaleString();

export function TeamCards({ game, slots, red, next, progress }) {
  return html`<aside class=${'rb-team ' + (red ? 'red' : 'blue')} aria-label=${red ? t('红方') : t('蓝方')}>
    ${slots.map((slot) => {
      const p = game.players[slot];
      const turn = game.c?.lanes ? true : slot === next;
      const percent = game.world.stats.outputPercent(p.id, slots);
      return html`<div key=${slot} class="rb-player" data-next=${turn}
        data-offline=${!p.online} data-self=${slot === game.slot}>
        <img src=${seatFace(p)} alt="" />
        <div><b class=${p.isBot ? 'bot-name' : ''} title=${seatName(p)}>${seatName(p)}</b>
          <span class="rb-num" title=${t('全队输出占比')} aria-label=${t('全队输出占比') + ' ' + percent + '%'}>
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 9h3v6H1zm5-4h3v10H6zm5-4h3v14h-3z"/></svg> ${percent}% ${!p.online && html`<${Icon} name="wifiOff" />`}
          </span>
        </div>
        ${turn && html`<i class="rb-turn" style=${fillStyle(progress)}></i>`}
      </div>`;
    })}
  </aside>`;
}

function Healing({ game, avatar, current }) {
  const { world, players } = game;
  const slots = game.self.side === 'BLUE' ? game.activeBlue : game.activeRed;
  const summary = world.stats.healingSummary(world.tick, slots, current);
  function rows(list) {
    const peak = list[0]?.healing || 1;
    return list.map((r, index) => {
      const p = players[r.slot], d = world.defs[r.unitId];
      return html`<li key=${r.slot + '/' + r.unitId}>
        <small>${String(index + 1).padStart(2, '0')}</small>
        ${d ? avatar(d) : html`<img class="unit-face" src=${seatFace(p)} alt=""/>`}
        <div>
          <div class="rb-values rb-num"><b>${d ? recruitName(d) + ' · ' : ''}${seatName(p)}</b>
            <strong>${number(r.healing)} (${r.percent.toFixed(1)}%)</strong>
          </div>
          <div class="rb-meter"><i style=${{ ...fillStyle(r.healing, peak), background: 'var(--mint)' }} /></div>
          <div class="rb-values rb-num"><span>HPS ${r.hps.toFixed(1)}</span></div>
        </div>
      </li>`;
    });
  }
  return html`<div class="rb-totals rb-num"><span>${t('全队有效治疗')}</span><span><b>${number(summary.total)}</b></span></div>
    <ol tabindex="0">
      <li class="rb-rank-title">${t('玩家')}</li>${rows(summary.players)}
      <li class="rb-rank-title">${t('单位')}</li>${rows(summary.units)}
      ${!summary.units.length && html`<li>${t('暂无有效治疗')}</li>`}
    </ol>`;
}

export function Analysis({ game, avatar, close }) {
  const { world } = game;
  const [metric, tab] = useState('damage');
  const incoming = metric === 'taken';
  const [current, select] = useState(false);
  const { damage, healing, taken, rows } = world.stats.summary(world.tick, current, metric);
  const peak = rows[0]?.[metric] || 1;
  return html`<section class="rb-analysis" aria-label=${t('作战统计')}>
    <header>
      <div><small>COMBAT ANALYSIS</small><h2>${t('作战统计')}</h2></div>
      <div class="rb-scope">
        <button aria-pressed=${String(!current)} onClick=${() => select(false)}>${t('本局累计')}</button>
        <button aria-pressed=${String(current)} onClick=${() => select(true)}>${t('当前波次')}</button>
      </div>
      <button aria-label=${t('关闭作战统计')} onClick=${close}>×</button>
    </header>
    <div class="rb-scope rb-metrics">
      <button aria-pressed=${metric === 'damage'} onClick=${() => tab('damage')}>${t('伤害')}</button>
      <button aria-pressed=${metric === 'healing'} onClick=${() => tab('healing')}>${t('治疗')}</button>
      <button aria-pressed=${incoming} onClick=${() => tab('taken')}>${t('承伤')}</button>
    </div>
    ${metric === 'healing' ? html`<${Healing} game=${game} avatar=${avatar} current=${current} />` : html`
    <div class="rb-totals rb-num">
      <span>${t('总伤害')} <b>${number(damage)}</b></span>
      <span>${incoming ? t('总承伤') : t('总治疗')} <b>${number(incoming ? taken : healing)}</b></span>
    </div>
    <div class="rb-legend">
      ${types.map(([, label, color]) => html`<span style=${{ color }}>■ ${t(label)}</span>`)}
      <small>${incoming ? t('承伤降序') : t('伤害降序')}</small>
    </div>
    <ol key=${metric} tabindex="0">
      ${rows.length ? rows.map((r, i) => {
        const d = world.defs[r.unitId];
        const breakdown = incoming ? r.takenTypes : r.types;
        const desc = types.map(([key, label]) => t(label) + ' ' + number(breakdown[key])).join(' · ');
        return html`<li key=${r.unitId}>
          <small>${String(i + 1).padStart(2, '0')}</small>${avatar(d)}
          <div>
            <div class="rb-values rb-num"><b>${recruitName(d) || r.unitId}</b>
              <strong>${number(r[metric])} (${r.percent.toFixed(1)}%)</strong>
            </div>
            <div class="rb-meter" role="img" aria-label=${desc} title=${desc}>
              ${segments(types, breakdown, peak).map(style => html`<i style=${style} />`)}
            </div>
            <div class="rb-values rb-num">
              ${incoming ? html`
                <span>${t('每秒承伤')} ${r.dtps.toFixed(1)}</span>
                <span>${t('其中召唤物')} ${number(r.summonTaken)}</span>
              ` : html`
                <span>DPS ${r.dps.toFixed(1)}</span><span>${t('治疗')} ${number(r.healing)}</span>
                <span>HPS ${r.hps.toFixed(1)}</span>
              `}
            </div>
          </div>
        </li>`;
      }) : html`<li>${incoming ? t('暂无承伤记录') : t('暂无本地战斗记录')}</li>`}
    </ol>
    <footer>${t('仅统计自己 · 按兵种分别统计 · 召唤物计入所属单位')}</footer>`}
  </section>`;
}
