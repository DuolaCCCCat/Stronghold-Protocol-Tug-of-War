import { html } from '/js/ui/components.js';
import { t } from '/shared/i18n.js';
import { recruitName, guideDescription } from '/shared/rb_recruits.js';
import { RB_MSG as M } from '/shared/rb_protocol.js';

const ranks = ['I', 'II', 'III', 'IV', 'V'];

export function laneDraft(g, send, ui, avatar) {
  const done = g.locked || g.waiting || g.seconds === 0;
  const info = g.focus || g.rows[0][0];
  const save = (picks, lock = false) => {
    if (done || !send(M.C2S_LANE_DRAFT, { picks, lock, draftId: g.draftId })) return;
    Object.assign(g, { picks, waiting: lock, picked: null, invalid: false });
    ui();
  };
  const choose = (tier, i) => {
    const row = g.picks[tier], first = g.picked;
    g.focus = g.rows[tier][i];
    if (done) return ui();
    g.invalid = false;
    if (first?.tier !== tier || row.includes(i) === row.includes(first.i)) {
      g.picked = first?.tier === tier && first.i === i ? null : { tier, i };
      return ui();
    }
    const next = row.map((v) => v === i ? first.i : v === first.i ? i : v).sort((a, b) => a - b);
    if (tier === 0 && !['aa', 'front'].every((k) => next.some((j) => g.rows[0][j][k]))) {
      g.invalid = true;
      return ui();
    }
    save(g.picks.map((r, t) => t === tier ? next : r));
  };
  // A drag performs the same validated swap as two taps. Dropping on
  // another tier or outside the board never edits the current selection.
  const drop = (e, tier, i) => {
    e.preventDefault();
    const source = g.dragCard;
    g.dragCard = null;
    if (!source || source.tier !== tier || done ||
      g.picks[tier].includes(source.i) === g.picks[tier].includes(i)) return;
    g.picked = source;
    choose(tier, i);
  };
  const card = (tier, i) => {
    const u = g.rows[tier][i], picked = g.picked;
    const selected = picked?.tier === tier && picked.i === i;
    const show = () => {
      if (g.focus !== u) { g.focus = u; ui(); }
    };
    const available = picked?.tier === tier &&
      g.picks[tier].includes(picked.i) !== g.picks[tier].includes(i);
    return html`<button key=${u.id} class=${'ldCard' + (selected ? ' chosen' : available ? ' partner' : '')}
      data-choice=${i} aria-label=${recruitName(u)} aria-pressed=${selected}
      draggable=${!done} onDragStart=${(e) => {
        if (done) return e.preventDefault();
        g.dragCard = { tier, i };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', u.id);
      }} onDragEnd=${() => { g.dragCard = null; }}
      onDragOver=${(e) => { if (g.dragCard?.tier === tier) e.preventDefault(); }}
      onDrop=${(e) => drop(e, tier, i)}
      onMouseEnter=${show} onFocus=${show} onClick=${() => choose(tier, i)}>
      ${avatar(u)}<span>${recruitName(u)}</span>
    </button>`;
  };
  return html`<section class="laneDraft">
    <header>
      <h1>${t('战前编队')}</h1>
      <span>${t('点击同阶的出战与候补单位进行交换')}</span>
      <div>${t('已确认')} <b>${g.ready} / ${g.total}</b></div>
      <time class=${g.seconds <= 10 ? 'urgent' : ''}>${g.seconds ?? Math.ceil(g.remaining / 1000)}s</time>
    </header>
    <div class="ldBoard">
      <div class="ldLabels"><b>${t('出战阵容')}</b><b>${t('候补')}</b></div>
      ${g.rows.map((row, tier) => html`<div data-tier=${tier + 1}
        class=${'ldRow' + (g.picked?.tier === tier ? ' active' : '')}>
        <strong>${ranks[tier]}<small>${g.picks[tier].length} / ${row.length}</small></strong>
        <div>${g.picks[tier].map((i) => card(tier, i))}</div>
        <div class="ldReserves">${row.map((_, i) => !g.picks[tier].includes(i) && card(tier, i))}</div>
      </div>`)}
    </div>
    <aside>
      <div class="ldHead">${avatar(info)}
        <div><small>${ranks[info.tier - 1]}  /  ${t(info.role)} · ${info.air || info.roleGroup === 'AIR' ? t('空中') : info.melee ? t('近战') : t('远程')} ${info.aa && t('对空')} ${info.trueSight && t('反隐')}</small>
          <h2>${recruitName(info)}</h2></div>
      </div>
      <div class="ldStats">${[[t('生命'), info.hp], [t('攻击'), info.atk], [t('防御'), info.def],
        [t('法抗'), info.res], [t('射程'), +info.range.toFixed(2)]].map(([name, v]) =>
          html`<span>${name}<b>${v}</b></span>`)}</div>
      <p>${guideDescription(info)}</p>
    </aside>
    <footer>
      <span role="status" class=${g.invalid ? 'urgent' : ''}>${g.locked ? t('等待其他玩家确认') :
        g.invalid ? t('I 阶须保留地面前排和对空输出') : t('倒计时结束自动使用当前阵容')}</span>
      <button disabled=${done} onClick=${() => save(g.defaults)}>${t('恢复推荐')}</button>
      <button disabled=${done} class="ldConfirm" onClick=${() => save(g.picks, true)}>
        ${done ? t('已确认') : t('确认出战')}</button>
    </footer>
  </section>`;
}
