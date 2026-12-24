import { html, Icon, MicroLabel, Modal } from '/js/ui/components.js';
import { SettingsBrowser } from '/js/ui/settingsBrowser.js';
import { Toggle } from '/js/ui/settingsToggle.js';
import { useState } from '../vendor/hooks.module.js';
import { settingsStore, updateSettings, researchBindings, researchSlots } from '/js/ui/settingsStore.js';
import { LangToggle } from '/js/ui/lang.js';
import { useStore } from '/js/store.js';
import { t, N_ } from '/shared/i18n.js';
import './cursor.js';
import { audio } from './Sound.js';

// Both RB entry points import this module before rendering their first screen.
function applyMotion({ rbReduceMotion }) {
  document.documentElement.classList.toggle('rb-reduce-motion', rbReduceMotion);
}
applyMotion(settingsStore.get());
settingsStore.subscribe(applyMotion);

// Same browser, search index and controls as the main settings. Mount only preferences RB consumes.
const categories = [
  { id: 'interface', label: N_('界面'), micro: 'INTERFACE' },
  { id: 'graphics', label: N_('画面'), micro: 'GRAPHICS' },
  { id: 'audio', label: N_('声音'), micro: 'AUDIO' },
  { id: 'hotkeys', label: N_('快捷键'), micro: 'HOTKEYS' },
];

function segment(id, label, micro, choices, value) {
  return html`<div class="set-row">
    <span class="set-row__label">${label}<${MicroLabel}>${micro}<//></span>
    <div class="set-seg" role="radiogroup" aria-label=${label}>
      ${Object.entries(choices).map(([key, text]) => html`<button key=${key} type="button" role="radio"
        aria-checked=${String(value === key)} class=${value === key ? 'is-on' : ''}
        onClick=${() => updateSettings({ [id]: key })}>${text}</button>`)}
    </div>
  </div>`;
}

function ResearchKey({ slot, label, keys }) {
  const [recording, record] = useState(false);
  const [error, warn] = useState(false);
  const clear = () => {
    updateSettings({ rbResearchKeys: { ...keys, [slot]: '' } });
    record(false);
    warn(false);
  };
  function capture(e) {
    if (!recording || e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || e.isComposing) return;
    if (e.key === 'Escape') return record(false);
    if (e.key === 'Backspace' || e.key === 'Delete') return clear();
    const key = e.key.toUpperCase();
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || !researchBindings({ [slot]: key })[slot] ||
        researchSlots.some((k) => k !== slot && keys[k] === key)) return warn(true);
    updateSettings({ rbResearchKeys: { ...keys, [slot]: key } });
    record(false);
    warn(false);
  }
  return html`<div class="set-row researchBinding">
    <span class="set-row__label">${label}</span>
    <button type="button" aria-pressed=${recording} onKeyDown=${capture}
      onClick=${(e) => { e.currentTarget.focus(); record(true); warn(false); }}
      onBlur=${() => { record(false); warn(false); }}>
      ${recording ? error ? t('按键冲突或不支持') : t('请按键') : keys[slot] || t('未绑定')}
    </button>
    <button type="button" disabled=${!keys[slot]} onClick=${clear}>${t('清除绑定')}</button>
  </div>`;
}

export function RbSettings({ onClose, footprints, toggleFootprints, legacyResearch = false }) {
  const s = useStore(undefined, Object.is, settingsStore);
  const music = Math.round(s.bgm * 100);
  const pct = Math.round(s.sfx * 100);
  const labels = {
    C: t('额外刷兵') + ' / ' + t('额外刷兵升级'), U: t('核弹当量'), R: t('解除协议'),
    B: t('自动购买'), M: t('自动合成'),
  };
  const entries = [
    { id: 'researchHelp', category: 'hotkeys', render: () => html`<p class="set-hint">
      ${t('仅在作战中心展开时生效。点击录制单键，Esc 取消，不能占用主操作键。')}
    </p>` },
    ...researchSlots.map((slot) => ({
      id: 'research' + slot, category: 'hotkeys',
      render: () => html`<${ResearchKey} slot=${slot} label=${labels[slot]} keys=${s.rbResearchKeys} />`,
    })),
    { id: 'researchReset', category: 'hotkeys', render: () => html`<button type="button"
      onClick=${() => updateSettings({ rbResearchKeys: {} })}>${t('重置研究快捷键')}</button>` },
    { id: 'language', category: 'interface', render: () => html`<div class="set-row">
      <span class="set-row__label">${t('语言')}<${MicroLabel}>LANGUAGE<//></span>
      <${LangToggle} class="set-lang" />
    </div>` },
    { id: 'quality', category: 'graphics', render: () =>
      segment('quality', t('画面质量'), 'QUALITY', { low: t('低'), medium: t('中'), high: t('高') }, s.quality) },
    { id: 'textSize', category: 'interface', render: () => html`
      ${segment('textSize', t('文字大小'), 'TEXT SIZE', { sm: t('小'), md: t('中'), lg: t('大'), xl: t('特大') }, s.textSize)}
      <p class="set-hint">${t('调整界面文字大小，棋盘保持原比例。')}</p>` },
    { id: 'rbCursor', category: 'interface', render: () => html`
      <${Toggle} label=${t('骨骼指针')} micro="PRTS CURSOR" value=${s.rbCursor}
        onChange=${(rbCursor) => updateSettings({ rbCursor })} />
      <p class="set-hint">${t('仅在电脑使用鼠标时显示，触控时自动隐藏。')}</p>` },
    { id: 'rbLeftPan', category: 'interface', render: () => html`
      <${Toggle} label=${t('左键拖动镜头')} micro="LEFT-DRAG PAN" value=${s.rbLeftPan}
        onChange=${(rbLeftPan) => updateSettings({ rbLeftPan })} />
      <p class="set-hint">${t('按住鼠标左键拖动战场。拖动棋子仍可调整摆位，右键始终可平移。')}</p>` },
    { id: 'rbMaster', category: 'audio', render: () => html`<label class="set-row">
      <span class="set-row__label"><${Icon} name="signal" />${t('主音量')}<${MicroLabel}>MASTER<//></span>
      <input class="set-range" type="range" min="0" max="100" step="5" value=${Math.round(s.rbMaster * 100)}
        style=${{ '--pct': s.rbMaster * 100 + '%' }} onInput=${(e) => updateSettings({ rbMaster: e.currentTarget.valueAsNumber / 100 })} />
      <span class="set-row__val">${Math.round(s.rbMaster * 100)}%</span>
    </label>` },
    { id: 'bgm', category: 'audio', render: () => html`<label class="set-row">
      <span class="set-row__label"><${Icon} name="signal" />${t('背景音乐')}<${MicroLabel}>BGM<//></span>
      <input class="set-range" type="range" min="0" max="100" step="5" value=${music}
        style=${{ '--pct': music + '%' }} onInput=${(e) => updateSettings({ bgm: e.currentTarget.valueAsNumber / 100 })} />
      <span class="set-row__val">${music}%</span>
    </label>` },
    { id: 'sfx', category: 'audio', render: () => html`<label class="set-row">
      <span class="set-row__label"><${Icon} name="signal" />${t('音效')}<${MicroLabel}>SFX<//></span>
      <input class="set-range" type="range" min="0" max="100" step="5" value=${pct}
        style=${{ '--pct': pct + '%' }} onInput=${(e) => updateSettings({ sfx: e.currentTarget.valueAsNumber / 100 })}
        onChange=${() => audio.sfx('confirm')} />
      <span class="set-row__val">${pct}%</span>
    </label>` },
    { id: 'muted', category: 'audio', render: () => html`<${Toggle} label=${t('静音')} micro="MUTE"
      value=${s.muted} onChange=${(muted) => updateSettings({ muted })} />` },
    { id: 'ammoEnergyCount', category: 'interface', render: () => html`<${Toggle}
      label=${t('显示弹药与能量数量')} micro="AMMO & ENERGY" value=${s.ammoEnergyCount}
      onChange=${(ammoEnergyCount) => updateSettings({ ammoEnergyCount })} />` },
    { id: 'rbReduceMotion', category: 'graphics', render: () => html`<${Toggle}
      label=${t('减少界面动效')} micro="REDUCE MOTION" value=${s.rbReduceMotion}
      onChange=${(rbReduceMotion) => updateSettings({ rbReduceMotion })} />` },
    { id: 'rbLighting', category: 'graphics', render: () =>
      segment('rbLighting', t('战场光照'), 'LIGHTING', {
        dusk: t('暮色重工'), daylight: t('白昼荒漠'),
      }, s.rbLighting) },
    { id: 'rbUnitShadows', category: 'graphics', render: () => html`<${Toggle}
      label=${t('单位阴影')} micro="SHADOWS" value=${s.rbUnitShadows}
      onChange=${(rbUnitShadows) => updateSettings({ rbUnitShadows })} />` },
    { id: 'rbFxQuality', category: 'graphics', render: () => html`
      ${segment('rbFxQuality', t('特效品质'), 'EFFECTS', { low: t('低'), medium: t('中'), high: t('高') }, s.rbFxQuality)}` },
    { id: 'rbAutoFx', category: 'graphics', render: () => html`
      <${Toggle} label=${t('特效自动降级')} micro="AUTO FX" value=${s.rbAutoFx}
        onChange=${(rbAutoFx) => updateSettings({ rbAutoFx })} />
      <p class="set-hint">${t('卡顿时临时降低特效品质，流畅后逐档恢复，保留你的设置。')}</p>` },
    { id: 'skillFx', category: 'graphics', render: () => html`<${Toggle}
      label=${t('技能特效')} micro="SKILL FX" value=${s.skillFx} onChange=${(skillFx) => updateSettings({ skillFx })} />` },
    { id: 'glowFx', category: 'graphics', render: () => html`<${Toggle}
      label=${t('光效与光环')} micro="GLOW & AURAS" value=${s.glowFx} onChange=${(glowFx) => updateSettings({ glowFx })} />` },
    { id: 'rbPriorityField', category: 'graphics', render: () => html`<${Toggle}
      label=${t('备战区优先攻击范围')} micro="TARGET PRIORITY" value=${s.rbPriorityField}
      onChange=${(rbPriorityField) => updateSettings({ rbPriorityField })} />` },
    { id: 'footprints', category: 'graphics', render: () => html`<${Toggle}
      label=${t('显示碰撞圈')} micro="FOOTPRINTS" value=${footprints} onChange=${toggleFootprints} />` },
  ];
  const available = item => legacyResearch || (item.category ?? item.id) !== 'hotkeys';
  return html`<${Modal} open closeX class="settings-modal rb-glass-modal" title=${t('设置')} onClose=${onClose}>
    <${SettingsBrowser} categories=${categories.filter(available)} entries=${entries.filter(available)} />
  <//>`;
}
