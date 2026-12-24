import { Orbits } from './Orbits.js';
import { html } from '/js/ui/components.js';
import { t } from '/shared/i18n.js';
import { COMMANDERS, commandPower } from '/shared/rb_commanders.js';
import { commanderAvatar as face, strategyCode } from './CommanderAvatar.js';
import { unitAbility } from './unitAbility.js';
import { seatName, seatFace } from '/shared/rb_profile.js';
import { recruitName, skillHint } from '/shared/rb_recruits.js';
import { RB_MSG as M } from '/shared/rb_protocol.js';

function groupedName(name) {
  const dot = name.indexOf('·');
  return dot < 1 ? name : html`<span>${name.slice(0, dot)}</span><wbr/><span>${name.slice(dot)}</span>`;
}

const tiers = ['I', 'II', 'III', 'IV', 'V', 'VI'];
const roster = Object.values(COMMANDERS);
function strength(action) {
  const initial = commandPower(action, 0);
  if (!initial) return null;
  const peak = commandPower(action, Infinity);
  const pay = action === 'pay';
  const sign = pay ? '+' : '';
  return html`<div class="bf-strength">
    ${pay ? t('资金') : action === 'denial' ? t('真实伤害') : action === 'deploy' ? t('生命') : action === 'maelstrom' ? t('全程法术伤害') : t('物理伤害')} <span>${sign}${initial} → ${sign}${peak}</span>
  </div>`;
}

function deployment(g) {
  const squad = (red) => html`<div class=${'bf-squad ' + (red ? 'bf-red' : 'bf-blue')}>
    <h2>${red ? t('红方') : t('蓝方')}</h2>
    ${g.players.filter(p => p?.side === (red ? 'RED' : 'BLUE')).map(({ slot: i }) => {
      const spec = COMMANDERS[g.picks[i]];
      return spec && html`<article key=${i} class=${g.slot === i ? 'bf-self' : ''}>
        ${face(spec)}
        <div><h3>${t(spec.name)}</h3>
          <p>${g.slot === i && html`<b>${t('我')}</b>`} ${seatName(g.players[i])}</p>
        </div>
      </article>`;
    })}
  </div>`;
  return html`<div class="bf-versus">
    ${squad(false)}<strong class="bf-vs">VS</strong>${squad(true)}
    <div class="bf-deploy" role="status">${t('正在部署')}
      <div><i style=${{ animationDelay: (g.remaining - 2500) + 'ms' }}></i></div>
    </div>
  </div>`;
}

function pool(g, avatar, ui) {
  const first = g.briefPage ? 3 : 0;
  const rows = g.rows.slice(first, first + 3);
  const viewed = g.viewed ??= {};
  const info = rows.flat().find((d) => d.id === viewed[first]) ?? rows[0][0];
  const inspect = (d) => {
    if (d.id === viewed[first]) return;
    viewed[first] = d.id;
    ui();
  };
  return html`<div class="bf-preview">
    <nav aria-label=${t('查看棋子')}>
      ${['I – III', 'IV – VI'].map((label, i) => html`<button key=${i} data-page=${i}
        aria-pressed=${i === first / 3} onClick=${() => { g.briefPage = i; ui(); }}>${label}</button>`)}
    </nav>
    <div class="bf-pool" style=${{ '--cols': Math.max(...rows.map((r) => r.length)) }}>
      ${rows.map((row, i) => html`<div key=${i} class="bf-row"
        style=${{ '--rank': 'var(--rb-tier-' + (first + i + 1) + ')' }}>
        <strong>${tiers[first + i]}</strong>
        ${row.map((d) => html`<button key=${d.id} type="button" title=${recruitName(d)}
          aria-pressed=${d === info} onMouseEnter=${() => inspect(d)}
          onFocus=${() => inspect(d)} onClick=${() => inspect(d)}>
          ${avatar(d)}<span>${recruitName(d)}</span>
        </button>`)}
      </div>`)}
    </div>
    <footer>
      <div class="bf-info">
        <b>${recruitName(info)}</b><span>${t(info.role)}</span>
        ${[[t('生命'), info.hp], [t('攻击'), info.atk], [t('防御'), info.def], [t('法抗'), info.res],
          [t('射程'), +info.range.toFixed(2)]].map(([key, value]) =>
          html`<span>${key} <strong>${value}</strong></span>`)}
        <p>${unitAbility(info)} ${info.casting && t(info.casting.name) + ' · ' + skillHint(info.casting)}</p>
      </div>
    </footer>
  </div>`;
}

function available(g, id) {
  return typeof id === 'string' && Object.hasOwn(COMMANDERS, id) &&
    !g.players.some(p => p && p.slot !== g.slot && p.side === g.players[g.slot]?.side && g.picks[p.slot] === id);
}

function validChoice(g) {
  const choice = g.briefChoice;
  if (choice && choice.matchId === g.matchId && choice.slot === g.slot && choice.stage === g.stage &&
      available(g, choice.id)) return choice.id;
}

export function syncBriefing(previous, m) {
  const same = previous.mode === 'briefing' && previous.matchId === m.matchId &&
    previous.stage === m.stage && previous.slot === m.slot;
  const g = same ? previous : { mode:'briefing', focusHeading: el => el?.focus({ preventScroll:true }) };
  if (!same && previous.matchId === m.matchId) {
    g.viewed = previous.viewed;
    g.briefPage = previous.briefPage;
  }
  Object.assign(g, m, { endAt: performance.now() + m.remaining, seconds: Math.ceil(m.remaining / 1000) });
  if (g.picks[g.slot] || (g.briefChoice && !validChoice(g))) {
    g.conflict = !g.picks[g.slot];
    g.briefChoice = null;
    g.sending = false;
  }
  return g;
}

function collapse(g, ui) {
  if (g.picks[g.slot] || g.sending || !g.briefChoice) return;
  g.briefChoice = null;
  ui();
  g.lastPortrait?.focus();
}

function choose(g, send, ui, current = () => g) {
  const { matchId, slot, stage } = g;
  const team = g.players.filter(p => p?.side === g.players[slot].side);
  const lockedId = g.picks[slot];
  const locked = COMMANDERS[lockedId];
  const taken = c => !available(g, c.id);
  const choice = validChoice(g);
  const displayId = lockedId ?? choice;
  const spec = COMMANDERS[displayId];
  const canChoose = id => current() === g && g.mode === 'briefing' && g.stage === 'pick' &&
    matchId != null && g.matchId === matchId && g.slot === slot && g.players[slot]?.slot === slot &&
    !g.review && !g.picks[slot] && !g.sending && available(g, id) && performance.now() < g.endAt;
  const canSend = () => canChoose(choice) && choice === validChoice(g);
  const confirm = () => {
    if (!canSend()) return;
    try {
      g.sending = send(M.C2S_PICK_COMMANDER, { matchId, id: choice });
    } catch (error) {
      console.warn('PICK', error);
      g.sending = false;
    }
    ui();
  };
  return html`<div key="pick" class="bf-pick" data-gallery=${!spec} inert=${!!g.review}>
    <aside class="bf-team">
      <h2>${t('己方小队')}</h2>
      ${team.map(p => {
        const selected = COMMANDERS[g.picks[p.slot]];
        return html`<article key=${p.slot}>
          <div><img src=${seatFace(p)} alt="" /><strong>${seatName(p)}</strong>
            ${p.slot === g.slot && html`<b>${t('我')}</b>`}</div>
          <div>${selected ? html`${face(selected)} <strong>${t(selected.name)}</strong> ✓` : t('决策中')}</div>
        </article>`;
      })}
    </aside>
    <div class="bf-wall">
      <h2>${t('策略')} <small>/ ${roster.length}</small>
        ${!spec && html`<span role="status">${g.conflict ? t('队友已选择该策略') :
          t('请选择一项策略（倒计时结束后自动分配）')}</span>`}
      </h2>
      <div class="bf-roster">
        ${roster.map(c => html`<button key=${c.id} data-commander=${c.id}
          aria-label=${t(c.name)} title=${t(c.name)}
          aria-description=${taken(c) ? t('队友已选') : locked === c ? t('已确认') : c === spec ? t('预览') : undefined}
          data-taken=${taken(c)} aria-pressed=${c === spec} disabled=${!canChoose(c.id)}
          onClick=${event => {
            if (!canChoose(c.id)) return;
            g.lastPortrait = event?.currentTarget;
            g.briefChoice = { matchId, slot, stage, id:c.id, opening: !spec };
            if (displayId !== c.id && g.skills) g.skills.scrollTop = 0;
            g.conflict = false;
            ui();
          }}>
          ${face(c, { portraitOnly: true })}
        </button>`)}
      </div>
    </div>
    ${spec && html`<aside class="bf-detail" data-opening=${!!g.briefChoice?.opening}>
      <div class="bf-hero">${face(spec, { portraitOnly: true })}
        <div><small>${strategyCode(spec)} / ${t('STRATEGY')}</small><h2>${groupedName(t(spec.name))}</h2></div>
        ${!locked && html`<button class="bf-collapse" disabled=${g.sending}
          onClick=${() => collapse(g, ui)} aria-label=${t('收起详情')} title=${t('收起详情')}>×</button>`}
      </div>
      <div class="bf-skills" ref=${g.skillsRef ??= el => { g.skills = el; }}>
        ${spec.skills.map((s, i) => html`<article key=${i}>
          <header><small>S${i + 1}</small><h3>${t(s.name)}</h3>
            <b>${s.cost ? s.cost + ' SP' : t('被动')}</b></header>
          <p>${t(s.hint)}</p>${strength(s.action)}
        </article>`)}
      </div>
      <span role="status">${locked ? t('等待其他玩家确认') : t('倒计时结束后自动分配')}</span>
      <button class="bf-lock rb-btn-primary" disabled=${!canSend()} onClick=${confirm}>
        <span>${locked ? t('已确认') : g.sending ? t('正在确认…') :
          choice ? t('确认 · {name}', { name:t(spec.name) }) : t('确认选择')}</span>
      </button>
    </aside>`}
  </div>`;
}

export function briefing(g, send, ui, avatar, current) {
  const pick = g.stage === 'pick';
  const load = g.stage === 'load';
  const toggle = () => {
    const root = document.querySelector('.rb-briefing');
    if (!g.review) g.restoreFocus = root.querySelector('[data-commander][aria-pressed=true]') || document.activeElement;
    g.review = !g.review;
    ui();
    if (!g.review) g.restoreFocus?.focus({ preventScroll: true });
  };
  return html`<section class="rb-briefing" aria-labelledby="bf-title" data-step=${g.stage}
    onKeyDown=${e => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      if (pick && !e.repeat && e.key === 'Escape') {
        if (g.review) toggle();
        else collapse(g, ui);
      }
    }}>
    <${Orbits} />
    <div class="bf-body">
      <header class="bf-head">
        <b>${load ? 3 : pick ? 2 : 1}/3</b>
        <h1 id="bf-title" key=${g.stage} tabIndex="-1" ref=${g.focusHeading}>${load ? t('进入战场') : pick ? t('选择策略') : t('本局棋子')}</h1>
        ${pick && html`<button aria-expanded=${!!g.review} onClick=${toggle}>
          ${g.review ? t('关闭') : t('本局棋子')}</button>`}
        <div class="bf-ready">${t('已确认')} <b>${g.ready} / ${g.total}</b></div>
        ${g.stage === 'preview' && html`<button key="skip" class="bf-skip" disabled=${g.skipped || !g.seconds}
          onClick=${() => send(M.C2S_SKIP_PREVIEW, { matchId: g.matchId })}>
          ${g.skipped ? t('等待其他玩家确认') : t('跳过预览')} ›</button>`}
        <time class=${!load && g.seconds <= 5 ? 'bf-urgent' : ''}>${g.seconds}s</time>
      </header>
      ${load ? deployment(g) : pick ? choose(g, send, ui, current) : pool(g, avatar, ui)}
      ${pick && g.review && html`<div class="bf-review" role="region" aria-label=${t('本局棋子')}>
        ${pool(g, avatar, ui)}
      </div>`}
    </div>
  </section>`;
}
