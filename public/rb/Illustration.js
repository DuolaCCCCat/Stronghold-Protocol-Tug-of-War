import { useEffect, useRef, useState } from '/vendor/hooks.module.js';
import { html, Modal, Button, TextField } from '/js/ui/components.js';
import { ensurePixi } from '/js/render/app/pixi.js';
import { assets } from '/js/assets.js';
import { t } from '/shared/i18n.js';
import { avatarUrl } from '/shared/rb_profile.js';
import { settingsStore } from '/js/ui/settingsStore.js';
import { useStore } from '/js/store.js';

export function Illustration({ item, live }) {
  const ref = useRef(null);
  const reduced = useStore(s => s.rbReduceMotion, Object.is, settingsStore);
  const entry = !reduced && live && item?.dynamic;
  useEffect(() => {
    if (!entry) return;
    let app, acquired = false, disposed = false;
    const mount = ref.current;
    async function animate() {
      const pixi = await ensurePixi();
      if (disposed) return;
      acquired = true;
      const data = await assets.spine.acquire(entry);
      if (disposed) return;
      const spine = new pixi.spine.Spine(data);
      spine.state.setAnimation(0, entry.anims.idle || data.animations[0].name, true);
      for (const track of entry.extraTracks || [])
        spine.state.setAnimation(track.trackIndex, track.animationName, true);
      const { x, y, width, height } = entry.bounds;
      const scale = Math.min(1200 / width, 1200 / height);
      app = new pixi.Application({ width: 1200, height: 1200, backgroundAlpha: 0, antialias: true });
      app.ticker.maxFPS = 30;
      spine.scale.set(scale);
      spine.position.set(600 - (x + width / 2) * scale, 600 + (y + height / 2) * scale);
      app.stage.addChild(spine);
      mount.appendChild(app.view);
    }
    animate().catch(console.warn);
    return () => {
      disposed = true;
      app?.destroy(true, { children: true, texture: false, baseTexture: false });
      if (acquired) assets.spine.release(entry);
    };
  }, [entry]);
  return html`<div ref=${ref} class="rb-illustration">
    ${item && html`<img src=${item.illust || item.portrait} alt=${item.name} />`}
  </div>`;
}

export function AppearancePicker({ lobby, first, avatar, profile, catalog, close, apply }) {
  const [name, rename] = useState(profile.name || '');
  const valid = [...name.trim()].length >= 2 && [...name.trim()].length <= 16;
  const [query, search] = useState('');
  const [live, animate] = useState(profile.live);
  const [onlyLive, filter] = useState(false);
  const entries = avatar ? catalog.avatars : catalog.illustrations;
  const [id, select] = useState(avatar ? profile.avatarId : profile.illustration);
  const chosen = entries.find((item) => item.id === id) || entries[0];
  const matches = entries.filter((a) => (!onlyLive || a.dynamic)
    && [a.name, a.skin, a.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const confirm = () => apply(avatar ? { ...profile, avatarId: chosen.id, name: name.trim() }
    : { ...profile, live, customArt: true, illustration: chosen.id });
  return html`<${Modal} open closeX micro=${avatar ? 'DOCTOR PROFILE' : 'OPERATOR // DISPLAY'}
    title=${avatar ? t('编辑博士档案') : t('替换立绘')} onClose=${close}
    class=${'rb-picker rb-glass-modal rb-brackets' + (avatar ? ' rb-avatar' : '')} width="min(9rem, 94vw)"
    actions=${html`${lobby && !avatar && html`<button class="rb-btn-secondary" onClick=${() => apply({ ...profile, customArt: false })}>
      ${t('默认')}</button>`}<${Button} variant="primary" disabled=${!chosen || (avatar && !valid)} onClick=${confirm}>${avatar ? first ? t('确认进入') : t('保存档案') : t('确认使用')}<//>`}>
    <div class="rb-picker-body">
      <div class="rb-preview">
        ${avatar ? html`<img src=${chosen ? avatarUrl(chosen.id) : '/rb/default-art.svg'} alt="" />`
          : html`<${Illustration} item=${chosen} live=${live} />`}
        <b>${chosen?.name} · ${chosen?.skin || t('默认服装')}</b>
        ${avatar && html`<label>${t('博士代号')}
          <input class="rb-input" value=${name} onInput=${(e) => rename(e.target.value)} aria-invalid=${!valid} />
          <small>${t('请输入 2–16 个字符')}</small></label>`}
        ${!avatar && html`<label><input type="checkbox" checked=${live} disabled=${!chosen?.dynamic}
          onChange=${() => animate(!live)} /> ${t('动态立绘')}</label>`}
      </div>
      <div class="rb-choices">
        <${TextField} icon="search" value=${query} onInput=${search} placeholder=${t('搜索干员或皮肤')} ariaLabel=${t('搜索干员或皮肤')} />
        ${!avatar && html`<label><input type="checkbox" checked=${onlyLive} onChange=${() => filter(!onlyLive)} />
          ${t('仅看动态立绘')}</label>`}
        <div class="rb-choice-grid" key=${query + onlyLive}>
          ${matches.map((item) => html`<button key=${item.id} aria-pressed=${String(item === chosen)}
            onClick=${() => select(item.id)} title=${item.name + ' · ' + (item.skin || item.id)}>
            <img loading="lazy" src=${avatar ? avatarUrl(item.id) : item.portrait} alt="" />
            <b>${item.dynamic ? '▷ ' : ''}${item.name}</b>
            ${!avatar && html`<small>${item.skin || t('默认服装')}</small>`}
          </button>`)}
          ${!matches.length && t('无匹配结果')}
        </div>
      </div>
    </div>
  <//>`;
}
