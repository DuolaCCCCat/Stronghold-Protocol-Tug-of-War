import { fillStyle } from './meter.js';
import { RightDrawer } from './RightDrawer.js';
import { useEffect, useState } from '/vendor/hooks.module.js';
import { html, Modal, TextField } from '/js/ui/components.js';
import { t, N_ } from '/shared/i18n.js';
import { seatFace, seatName } from '/shared/rb_profile.js';
import { guideDescription, recruitName } from '/shared/rb_recruits.js';
import { ranks, rank, exportBackup, importBackup, filterUnits } from './records.js';

const tiers = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
const roles = [N_('坦克'), N_('突击'), N_('输出'), N_('辅助'), N_('治疗')];
function useUnits(enabled = true) {
  const [attempt, reload] = useState(0);
  const [units, set] = useState(null);
  useEffect(() => {
    if (!enabled || units) return;
    const abort = new AbortController();
    fetch('/data/rb_units_all.json', { signal: abort.signal, cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject()).then(rows => {
        if (!Array.isArray(rows)) throw Error('Invalid unit list');
        if (!abort.signal.aborted) set(rows);
      }).catch(() => { if (!abort.signal.aborted) set(false); });
    return () => abort.abort();
  }, [enabled, attempt]);
  return [units, () => { set(null); reload(attempt + 1); }];
}
function Face({ unit }) {
  return unit && html`<img loading="lazy" alt="" src=${unit.charId ? '/assets/char/avatar/' + unit.charId + '.png'
    : '/assets/local/rb/faces/' + (unit.modelId || unit.id) + '.png'} />`;
}

export function FieldGuide({ open, origin, close }) {
  const [tier, pick] = useState(0), [role, choose] = useState(''), [query, search] = useState('');
  const [all, retry] = useUnits(open);
  const rows = filterUnits(all || [], tier, role, query);
  return html`<${RightDrawer} open=${open} origin=${origin} guide title=${t('作战图鉴')} close=${close}>
    <div class="modal__body">
    <${TextField} value=${query} onInput=${search} icon="search" placeholder=${t('搜索单位')} ariaLabel=${t('搜索单位')} />
    <div class="rb-tabs">${tiers.map((label, i) => html`<button aria-pressed=${i === tier}
      style=${{ color: i ? 'var(--rb-tier-' + i + ')' : '' }} onClick=${() => pick(i)}>${label || t('全部')}</button>`)}</div>
    <div class="rb-tabs">${['', ...roles].map((r) => html`<button aria-pressed=${role === r}
      onClick=${() => choose(r)}>${r ? t(r) : t('全部')}</button>`)}</div>
    <div class="rb-guide-list" key=${tier + role + query}>
      ${all === false ? html`<p role="alert">⚠ ${t('图鉴加载失败')} <button class="rb-btn-secondary" onClick=${retry}>${t('重试')}</button></p>` :
        !all ? t('加载中') : !rows.length && t('无匹配结果')}
      ${rows.map((u) => html`<details key=${u.id} open=${!!u.charId || u.tier === 6 || !!query.trim()}>
        <summary><${Face} unit=${u}/><div><strong>${recruitName(u)}</strong>
          <em style=${{color:'var(--rb-tier-' + u.tier + ')'}}>${tiers[u.tier]} · ${t(u.role)}</em>
          <small class="rb-num">HP ${u.hp}　ATK ${u.atk}　DEF ${u.def}　RES ${u.res}</small>
        </div></summary>
        <p>${guideDescription(u)}</p>
      </details>`)}
    </div></div>
  <//>`;
}
export function Stats({ stats, close, reload }) {
  const [units] = useUnits();
  const [message, notify] = useState('');
  const i = rank(stats.cups), next = ranks[i + 1]?.[0];
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([exportBackup(localStorage)], { type: 'application/json' }));
    a.download = 'stronghold-records.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function restore(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    try {
      if (file.size > 12000000) throw Error('size');
      importBackup(localStorage, await file.text());
      reload();
      notify(t('已合并战绩并恢复档案'));
    } catch { notify(t('导入失败，请检查备份与存储空间')); }
  }
  return html`<${Modal} open closeX class="rb-glass-modal rb-history rb-brackets" micro="STRONGHOLD RANK // LOCAL" title=${t('战绩统计')}
    onClose=${close} width="min(6.1rem,94vw)">
    <div class="rb-rank"><b>${ranks[i][1]}</b> <strong class="rb-num">${stats.cups}${next ? ' / ' + next : ''}</strong>
      <span class="rb-gauge" role="progressbar" aria-label=${t('个人战绩')} aria-valuemin="0"
        aria-valuenow=${stats.cups || 0} aria-valuemax=${next || stats.cups || 1}>
        <i style=${fillStyle(stats.cups, next || stats.cups)}></i></span></div>
    <div class="rb-totals-local">
      ${[[t('总场次'),stats.matches],[t('总胜场'),stats.wins],[t('胜率'),(stats.rate * 100).toFixed(1) + '%']].map(
        ([label,value]) => html`<div>${label}<b class="rb-num">${value}</b></div>`)}
    </div>
    <h3 class="rb-usage-heading">${t('最常用单位')}
      <small>${t('按 {n} 场终局手牌统计，同名每局计一次', { n: stats.handMatches })}</small>
    </h3>
    <div class="rb-favorites">${[6, 5].map((tier) => {
      const top = stats.favorites(tier);
      return html`<section key=${tier} class="rb-favorite" style=${{'--tier-color':'var(--rb-tier-' + tier + ')'}}>
        <b>${tiers[tier]} · TOP 3</b>
        ${!top.length && html`<small>${t('暂无留存记录')}</small>`}
        ${top.map(([id, count], index) => {
          const u = units && units.find((d) => d.id === id);
          const name = u ? recruitName(u) : id;
          return html`<div key=${id} class="rb-usage-row">
            <i class="rb-num">${index + 1}</i><${Face} unit=${u}/>
            <span title=${name}>${name}</span><strong class="rb-num">${t('{n} 场', { n: count })}</strong>
          </div>`;
        })}
      </section>`;
    })}</div>
    <h3>${t('近期对局')}</h3>
    <div class="rb-recent">${!stats.matches && t('暂无本地战斗记录')}
      ${stats.recent.map((r) => html`<div data-win=${String(r.side === r.winner)}>${new Date(r.at).toLocaleString()}
        <span>${r.side === 'BLUE' ? t('蓝方') : t('红方')}</span>
        <b>${r.winner === 'DRAW' ? t('平局') : r.side === r.winner ? t('胜利') + ' +1' : t('失败')}</b>
        ${r.bots?.map((p) => html`<small class=${p.slot < 3 ? 'blue' : 'red'}>
          <img src=${seatFace(p)} alt="" />${seatName(p)}</small>`)}
      </div>`)}
    </div>
    <div class="rb-backup"><button class="rb-btn-secondary" onClick=${download}>${t('导出备份')}</button>
      <label class="rb-btn-secondary">${t('导入备份')}<input type="file" accept=".json" onChange=${restore} /></label>
      <small role="status">${message || t('本机存档 · 每胜 +1 奖杯')}</small>
    </div>
  <//>`;
}
