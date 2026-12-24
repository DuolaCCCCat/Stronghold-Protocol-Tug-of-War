import { roles } from '/shared/rb_roles.js';
import { TIER_LABELS } from '/shared/rb_rules.js';
import { t } from '/shared/i18n.js';
import { recruitName } from '/shared/rb_recruits.js';
import { rankUnits } from './rankOrder.js';

const key = v => v.release + '/' + v.build;
const format = (value, metric) => value == null ? '—' : metric.endsWith('Rate')
  ? (100 * value).toFixed(1) + '%' : value.toLocaleString(undefined, { maximumFractionDigits: 1 });

export function createRankings({ html, api, draw, local, face, find }) {
  const columns = {
    deployedMatches: t('参战局数'), holdRate: t('留存率'), winRate: t('留存胜率'), heldSeats: t('留存席次'), poolSeats: t('入池席次'),
    damagePerSpawn: t('每次出兵伤害'), healingPerSpawn: t('每次出兵治疗'), takenPerSpawn: t('本体承伤'),
    summonHitsPerSpawn: t('召唤物受击次数'), summonPressurePerSpawn: t('召唤物承伤估算'),
    combinedPerSpawn: t('合计承伤估算'),
    secondsPerSpawn: t('平均存活秒数'), combatSpawns: t('复算出兵数'), spawns: t('出兵总数'),
    finaleDamage: t('决战总伤害'), finaleHealing: t('决战总治疗'),
  };
  const groups = { all: t('全部席位'), human: t('真人席位'), bot: t('AI 席位'), pvp: t('纯真人局'), simulation: t('离线 AI 模拟') };
  const filter = { tier: 0, role: '', metric: 'holdRate', minimum: 0, query: '' };
  let data, busy = '', error = '', version = '', ai = 'all';
  async function load(replay = false) {
    if (!local || busy) return;
    busy = replay ? t('正在复算对局') : t('加载中');
    error = '';
    draw();
    try {
      data = await api('rankings', 'POST', { version, ai, replay });
    } catch {
      error = t('读取失败，请稍后重试');
    } finally {
      busy = '';
      draw();
    }
  }
  function change(k, v) {
    filter[k] = v;
    draw();
  }
  function reload() {
    data = null;
    load();
  }
  function view() {
    if (!local) return html`<section class="panel">${t('仅限本机查看')}</section>`;
    const old = data && key(data) !== key(data.current);
    const name = u => !old && find(u.id) ? recruitName(find(u.id)) : u.name;
    const rows = rankUnits(data?.units ?? [], filter, name);
    const metric = filter.metric;
    const peak = rows[0]?.[metric] || 1;
    const options = data?.versions.filter(v => key(v) !== key(data.current)) ?? [];
    const metrics = [metric, ...Object.keys(columns).filter(k => k !== metric)];
    return html`<section class="panel ranking">
      <div class="line">
        <h2>${t('实战排行')}</h2>
        <select aria-label=${t('当前构建')} value=${version} disabled=${!!busy}
          onChange=${e => { version = e.target.value; reload(); }}>
          <option value="">${t('当前构建')} · ${data ? key(data.current) : '…'}</option>
          ${options.map(v => html`<option value=${key(v)}>${key(v)} · ${v.matches}</option>`)}
        </select>
        <select aria-label=${groups.all} value=${ai} disabled=${!!busy}
          onChange=${e => { ai = e.target.value; version = ''; reload(); }}>
          ${Object.entries(groups).map(([k, title]) => html`<option value=${k}>${title}</option>`)}
        </select>
        <button disabled=${!!busy} onClick=${() => load()}>${t('刷新')}</button>
        <button class="primary" disabled=${!!busy || old || !data || data.simulated === data.matches}
          onClick=${() => load(true)}>${t('复算缺失对局')}</button>
      </div>
      <div role="status">${busy || error || (data?.failed ? t('复算失败局数') + ' ' + data.failed : '')}</div>
      ${data && html`<div class="rank-summary">
        ${[[t('有效对局'), data.matches], [t('已复算'), data.simulated + ' / ' + data.matches],
          [t('决战局数'), data.finales], [groups.all, data.seats], [groups.bot, data.bots]].map(([title, value]) =>
          html`<div><small>${title}</small><strong>${value}</strong></div>`)}
      </div>`}
      <div class="line">
        ${[0,1,2,3,4,5,6].map(n => html`<button aria-pressed=${filter.tier === n}
          onClick=${() => change('tier', n)}>${n ? TIER_LABELS[n - 1] : t('全部等阶')}</button>`)}
        <input type="search" placeholder=${t('搜索棋子')} value=${filter.query} onInput=${e => change('query', e.target.value)} />
      </div>
      <div class="line">
        ${['', ...roles].map(r => html`<button aria-pressed=${filter.role === r}
          onClick=${() => change('role', r)}>${r ? t(r) : t('全部分支')}</button>`)}
        <select aria-label=${t('排行指标')} value=${metric} onChange=${e => change('metric', e.target.value)}>
          ${Object.entries(columns).map(([k, title]) => html`<option value=${k}>${title} ↓</option>`)}
        </select>
        <label>${t('最低留存席次')} <input type="number" min="0" value=${filter.minimum}
          onInput=${e => change('minimum', Math.max(0, Math.floor(+e.target.value || 0)))} /></label>
      </div>
      <p><small>${t('留存含观战席，每席每局同名棋子只计一次。每次出兵均值仅统计已复算对局。')}</small></p>
      <p><small>${t('承伤与受击次数按每次出兵计算。合计包含召唤物，次数盾按每击折算前的伤害估算，不计自然衰减。')}</small></p>
      ${data && (!rows.length ? html`<p class="rank-empty">${!data.matches ? t('暂无有效对局，结算后请刷新') : t('没有符合条件的棋子')}</p>` :
        html`<div class="rank-table"><table>
          <thead><tr><th>${t('棋子')}</th>${metrics.map(k => html`<th><button aria-pressed=${metric === k}
            onClick=${() => change('metric', k)}>${columns[k]}${k === metric ? ' ↓' : ''}</button></th>`)}</tr></thead>
          <tbody>${rows.map((u, i) => html`<tr key=${u.id}>
            <td title=${u.id}><div class="rank-unit"><em>${u[metric] == null ? '—' : i + 1}</em>
              ${!old && find(u.id) && face(find(u.id))}
              <div>${name(u)}<small>${TIER_LABELS[u.tier - 1]} · ${t(u.role)}</small></div></div></td>
            ${metrics.map(k => html`<td>${k === metric && u[k] != null ?
              html`<div class="rank-bar" style=${{ '--width': u[k] / peak * 100 + '%' }}>${format(u[k], k)}</div>` :
              format(u[k], k)}</td>`)}
          </tr>`)}</tbody>
        </table></div>`)}
    </section>`;
  }
  return { load, view };
}
