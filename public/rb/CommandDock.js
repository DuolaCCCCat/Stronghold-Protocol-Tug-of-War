import { fillStyle } from './meter.js';
import { commanderAvatar } from './CommanderAvatar.js';
import { html } from '/js/ui/components.js';
import { t } from '/shared/i18n.js';
import { COMMANDERS, commandPower, denialHealing, spAt, commandWait, orderBounds } from '/shared/rb_commanders.js';

export function commandDock(g, select) {
  const p = g.self, tick = g.world.tick;
  const leader = COMMANDERS[p.commander];
  if (!leader || g.world.finale) return null;
  const energy = spAt(p, tick);
  const progress = Math.min(100, energy + tick % 15 / 15);
  const cooldown = Math.max(0, (p.energy?.tick ?? -100) + 100 - tick);
  const remaining = (cooldown / 10).toFixed(1);
  const recovery = cooldown ? t('冷却 {n}s', { n: remaining }) : energy === 100 ? t('已满') : t('+1 SP / 1.5s');
  const slots = leader.skills.map((skill, i) => {
    const { action, cost, name, delay, hint } = skill;
    const key = i ? 'F' : 'D';
    if (skill.passive) return html`<div class="cardSlot commandSlot" key=${action} data-tip=${t(hint)}>
      <span class="card-help" aria-hidden="true">?</span><div class="commanderOrder" role="status" tabIndex="0"><strong>${t(name)}</strong>
        <small>${t('被动')}</small><span>${p.wildcard ? '×1' : t('已消耗')}</span>
      </div></div>`;
    const wait = commandWait(p, tick, skill);
    const power = commandPower(action, tick);
    const marked = action === 'aim' && p.calibration?.waves;
    const stopped = tick + delay >= g.c.lanes.stop;
    const ready = !stopped && wait === 0;
    const status = stopped ? t('停火') : cooldown ? remaining + 's' :
      ready ? t('已就绪') : '';
    const fill = stopped ? 0 : cooldown ? 100 - cooldown : Math.min(100, 100 * progress / cost);
    const value = action === 'denial' ? t('真实伤害') + ' ' + power + ' · ' + t('治疗') + ' ' + denialHealing(tick) :
      action === 'deploy' ? t('生命') + ' ' + power : action === 'pay' ? '+' + power : power ? t('伤害') + ' ' + power : '';
    const tip = [t(leader.name), t(name), t(hint), value].filter(Boolean).join(' · ');
    return html`<div class="cardSlot commandSlot" key=${action} tabIndex=${ready ? undefined : 0}
      data-tip=${status ? tip + ' · ' + status : tip}>
      <span class="card-help" aria-hidden="true">?</span><button type="button" data-order=${action} aria-label=${t(name)} aria-pressed=${g.currentOrder === skill}
        class=${'commanderOrder' + (g.currentOrder === skill ? ' active' : '')} disabled=${!ready}
        onPointerDown=${e => select(skill, e)} onClick=${e => { if (!e.detail) select(skill); }}>
        <kbd>${key}</kbd>
        <strong>${t(name)}${marked ? ' ×' + marked : ''}</strong>
        <small class="rb-num">${cost} SP</small>${status && html`<span>${status}</span>`}
        <i style=${fillStyle(fill, 100)}></i>
      </button></div>`;
  });
  const action = g.currentOrder?.action;
  const hint = !action ? '' : action === 'aim' ? t('选择自己的 I 至 V 阶出战棋子') :
    action === 'relay' ? g.relayOrigin ? t('任选方向松开或点击 · 最远 3.5 格') : t('可预放起点 · 全向拖动 · 最多 3 人') :
    orderBounds(g.c, action, p.side).full ? t('全战场可用') : t('仅敌方核心后方禁用');
  return html`<section class="rb-command-pod" aria-label=${t(leader.name)}>
    ${hint && html`<aside class="order-hint">${hint}</aside>`}
    <header>
      ${commanderAvatar(leader, { compact: true })}<strong title=${t(leader.name)}>${t(leader.name)}</strong>
      <small class="rb-num" title=${recovery}>${cooldown || energy === 100 ? recovery : "+1/1.5s"}</small>
      <span class="rb-num"><b>${energy}</b>/100 SP</span>
    </header>
    <div class="sp-track" role="progressbar" aria-label="SP" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${energy}>
      <i style=${fillStyle(progress, 100)}></i>
      ${leader.skills.filter(s => !s.passive).map(({ cost, action }, i) => html`<b key=${action} class=${energy >= cost ? 'lit' : ''}
        style=${{left: cost + '%'}}>S${i + 1}</b>`)}
    </div>
    <div class="command-orders">${slots}</div>
  </section>`;
}
