import { h } from '/vendor/preact.module.js';
import htm from '/vendor/htm.module.js';
import { t } from '/shared/i18n.js';
import { assets, footprint } from '/shared/rb_map.js';
import { MapCanvas } from './mapCanvas.js';
import { line, MapDraft } from './mapTools.js';

const html = htm.bind(h);
const label = (a) => a.series ? t(a.series) + ' ' + a.number : t(a.name);
export function createMapEditor(api, local, draw, active) {
  const s = { layer: 'tiles', id: 'concrete', rotation: 0, flipX: false, mirror: false, tool: 'paint', q: '', category: '' };
  let canvas, observer, frame, drag, palette, input, coords;
  let busy = false, message = '', error = '';
  function repaint() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (!canvas || !s.draft) return;
      camera.draw(canvas, s);
      if (coords) coords.textContent = s.cursor ? 'X ' + s.cursor.x + '   Z ' + s.cursor.z : '100 × 42';
    });
  }
  const camera = new MapCanvas(() => {
    if (active()) {
      draw();
      repaint();
    }
  });
  function attach(el) {
    observer?.disconnect();
    canvas = el;
    if (el) {
      observer = new ResizeObserver(repaint);
      observer.observe(el);
      repaint();
    }
  }
  function refresh() {
    message = error = '';
    draw();
    repaint();
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    refresh();
    try {
      await fn();
    } catch {
      error = t('地图操作失败，请检查文件、素材占地或本机权限');
    } finally {
      busy = false;
      draw();
      repaint();
    }
  }
  function load() {
    if (!s.draft) run(async () => {
      const data = await api('map');
      palette = data.palette;
      s.draft = new MapDraft(data.layout, data.grid);
      camera.load(palette);
    });
  }
  function save(reset) {
    if (reset && !confirm(t('恢复默认地图并覆盖当前布局？'))) return;
    run(async () => {
      const data = reset ? await api('map/reset', 'POST', {}) : await api('map', 'PUT', s.draft.layout);
      if (reset) s.draft.replace(data.layout);
      s.draft.saved = s.draft.layout;
      message = t('地图已保存，刷新对局页面生效');
    });
  }
  function output() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(s.draft.layout, null, 2)], { type: 'application/json' }));
    a.download = 'rb_map_layout.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function preview() {
    try {
      localStorage.setItem('rbMapPreview', JSON.stringify(s.draft.layout));
      window.open('/rb/map-preview.html#draft', '_blank', 'noopener');
    } catch {
      error = t('地图操作失败，请检查文件、素材占地或本机权限');
      draw();
    }
  }
  function change(values) {
    Object.assign(s, values);
    refresh();
  }
  function layer(key) {
    change({ layer: key, id: key === 'tiles' ? 'concrete' : 'crate', category: '', q: '', tool: 'paint', rotation: 0, flipX: false });
  }
  const rotate = () => change({ rotation: (s.rotation + 90) % 360 });
  const flip = () => change({ flipX: !s.flipX });
  function step(forward) {
    s.draft.step(forward);
    refresh();
  }
  window.addEventListener('keydown', (e) => {
    if (!active() || drag || busy || !s.draft || e.target.closest('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (!['y', 'z'].includes(k)) return;
      e.preventDefault();
      step(k === 'y' || e.shiftKey);
    } else if (k === 'r' && !e.repeat) rotate();
    else if (k === 'f' && !e.repeat) flip();
  });
  function paint(p) {
    s.draft.paint(p, s.id, s.rotation, s.mirror, s.erasing, s.flipX);
  }
  function start(e) {
    if (busy || drag || !camera.unit) return;
    e.preventDefault();
    const p = s.cursor = camera.point(e);
    const pan = e.button === 1 || (e.button === 0 && (s.tool === 'pan' || e.shiftKey));
    if (!pan && e.button === 0 && s.tool === 'sample') {
      const item = s.draft.at(s.layer, p);
      if (item) change({ id: item.id, rotation: item.rotation, flipX: !!item.flipX, tool: 'paint', category: '', q: '' });
      else {
        message = t('该格没有可采样的覆盖素材');
        draw();
      }
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    drag = { pointerId: e.pointerId, pan, p, x: e.clientX, y: e.clientY };
    if (!pan) {
      s.erasing = e.button === 2 || s.tool === 'erase';
      s.draft.begin();
      paint(p);
    }
    repaint();
  }
  function move(e) {
    if (!camera.unit || (drag && drag.pointerId !== e.pointerId)) return;
    const p = s.cursor = camera.point(e);
    if (drag?.pan) {
      camera.x -= (e.clientX - drag.x) / camera.unit;
      camera.z -= (e.clientY - drag.y) / camera.unit;
      drag.x = e.clientX;
      drag.y = e.clientY;
    } else if (drag && (p.x !== drag.p.x || p.z !== drag.p.z)) {
      for (const cell of line(drag.p, p)) paint(cell);
      drag.p = p;
    }
    repaint();
  }
  function finish(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (e.type === 'pointerup') move(e);
    if (!drag.pan) s.draft.end();
    drag = null;
    s.erasing = false;
    refresh();
  }
  function zoom(factor, e) {
    if (!camera.unit || drag) return;
    const r = canvas.getBoundingClientRect();
    if (!factor) camera.reset();
    else camera.scale(factor, e ? e.clientX - r.left - r.width / 2 : 0, e ? e.clientY - r.top - r.height / 2 : 0);
    repaint();
  }
  function view() {
    if (!s.draft) return html`<section class="panel">${error || t('加载中')}
      ${!busy && html`<button onClick=${load}>${t('重试')}</button>`}</section>`;
    const materials = palette.filter((a) => a.layer === s.layer);
    const visible = materials.filter((a) => (!s.category || a.category === s.category) &&
      (a.id + ' ' + a.name + ' ' + label(a)).toLowerCase().includes(s.q.toLowerCase().trim()));
    const a = assets.get(s.id);
    const size = footprint(s);
    const tool = (key, title) => html`<button aria-pressed=${s.tool === key}
      onClick=${() => change({ tool: key })}>${title}</button>`;
    return html`<fieldset class="rb-map" disabled=${busy}>
      <aside class="panel map-shelf">
        <div class="line"><h2>${t('素材库')}</h2><em>${visible.length} / ${palette.length}</em></div>
        <div class="line">
          <button aria-pressed=${s.layer === 'tiles'} onClick=${() => layer('tiles')}>${t('地砖与地表')}</button>
          <button aria-pressed=${s.layer === 'props'} onClick=${() => layer('props')}>${t('摆件与墙体')}</button>
        </div>
        <input type="search" value=${s.q} placeholder=${t('搜索素材')} aria-label=${t('搜索素材')}
          onInput=${(e) => change({ q: e.target.value })} />
        <select aria-label=${t('素材分类')} value=${s.category} onChange=${(e) => change({ category: e.target.value })}>
          <option value="">${t('全部分类')}</option>
          ${[...new Set(materials.map((m) => m.category))].map((c) => html`<option value=${c}>${t(c)}</option>`)}
        </select>
        <div class="map-assets">${visible.map((m) => html`<button key=${m.id} title=${m.id}
          aria-pressed=${s.id === m.id} onClick=${() => change({ id: m.id, tool: 'paint' })}>
          <canvas width="80" height="64" ref=${(el) => camera.thumbnail(el, m)}></canvas>
          <span>${label(m)}</span><small>${m.width}×${m.height}</small>
        </button>`)}</div>
      </aside>
      <section class="panel map-desk">
        <div class="line map-ops">
          ${tool('paint', t('画笔'))}${tool('erase', t('橡皮擦'))}${tool('sample', t('吸管'))}${tool('pan', t('平移'))}
          <button onClick=${rotate}>↻ ${s.rotation}° · R</button>
          <button aria-pressed=${s.flipX} onClick=${flip}>⇄ ${t('镜像花纹')} · F</button>
          <button aria-pressed=${s.mirror} onClick=${() => change({ mirror: !s.mirror })}>${t('左右镜像')}</button>
          <button disabled=${!s.draft.layout.props.length} onClick=${() => { if (s.draft.clearProps()) refresh(); }}>${t('清空摆件')}</button>
          <button disabled=${!s.draft.undo.length} title="Ctrl+Z" onClick=${() => step(false)}>↶ ${t('撤销')}</button>
          <button disabled=${!s.draft.redo.length} title="Ctrl+Y" onClick=${() => step(true)}>↷ ${t('重做')}</button>
        </div>
        <div class="line"><em>${label(a)} · ${size.width}×${size.height}</em>
          <small ref=${(el) => { coords = el; }}>100 × 42</small>
          <button aria-label=${t('缩小')} onClick=${() => zoom(0.8)}>−</button>
          <button aria-label=${t('放大')} onClick=${() => zoom(1.25)}>＋</button>
          <button onClick=${() => zoom(0)}>${t('全图')}</button>
        </div>
        <canvas class="map-board" ref=${attach} aria-label=${t('地图编辑器')}
          onPointerDown=${start} onPointerMove=${move} onPointerUp=${finish} onPointerCancel=${finish}
          onLostPointerCapture=${finish} onPointerLeave=${() => { if (!drag) { s.cursor = null; repaint(); } }}
          onContextMenu=${(e) => e.preventDefault()}
          onWheel=${(e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 0.83 : 1.2, e); }}></canvas>
        <small>${t('金框为设施区，蓝红框为士兵区。圆形为基地，方形为铳，黄点为宝箱。')}</small>
        <small>${t('拖动连刷，右键擦除，滚轮缩放，按住 Shift 拖动平移。走廊与备战席只能铺地砖。')}</small>
        <div class="line">
          <input hidden type="file" accept=".json,application/json" ref=${(el) => { input = el; }}
            onChange=${(e) => {
              const file = e.target.files[0];
              e.target.value = '';
              if (file) run(async () => {
                if (file.size > 2097152) throw new TypeError();
                s.draft.replace(JSON.parse(await file.text()));
              });
            }} />
          <button onClick=${() => input.click()}>${t('导入 JSON')}</button>
          <button onClick=${output}>${t('导出 JSON')}</button>
          <button onClick=${preview}>${t('3D 预览')} ↗</button>
          <button disabled=${!local} class="red" onClick=${() => save(true)}>${t('恢复默认地图')}</button>
          <button disabled=${!local || !s.draft.dirty} class="primary" onClick=${() => save(false)}>${t('保存地图')}</button>
        </div>
        <div role="status">${error || message || (busy ? t('加载中') : s.draft.dirty ? t('未保存') : t('已同步'))}</div>
      </section>
    </fieldset>`;
  }
  return { load, view, dirty: () => !!s.draft?.dirty };
}
