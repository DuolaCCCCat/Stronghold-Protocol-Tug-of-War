import { h, render } from '/vendor/preact.module.js';
import htm from '/vendor/htm.module.js';
import { initLang } from '/js/ui/lang.js';
import { t } from '/shared/i18n.js';
import { roles } from '/shared/rb_roles.js';
import { TIER_LABELS } from '/shared/rb_rules.js';
import { fields, limits, validateGlobals, validatePatch, validateSelection } from '/shared/rb_balance.js';
import { bands, branchPanel, defaultBranches, defaultFalloff, defaultHealerAtkByTier, defaultHealingCurve, healingDraft, reductionPercent } from '/shared/rb_branches.js';
import { veilText } from '/shared/rb_veil.js';
import { recruitName, recruitDescription } from '/shared/rb_recruits.js';
import { teamLimit, tickLimit } from '/sim_rb/workbench.js';
import { createRankings } from './rankings.js';
import { createMapEditor } from './mapEditor.js';

await initLang().catch(console.warn);
const html = htm.bind(h);
const root = document.getElementById('app');
const tabs = [t('敌人编选'), t('快速调用工作台'), t('数值编辑器'), t('地图编辑器'), t('实战排行')];
const names = {
  hp: t('生命值'), atk: t('攻击力'), def: t('防御'), res: t('法抗'), bat: t('攻击间隔'),
  range: t('射程'), speed: t('移速'), tier: t('等阶'), role: t('职能'),
};
const sides = { blue: t('左方 · 蓝队'), red: t('右方 · 红队') };
const ranks = [1, 2, 3, 4, 5, 6];
const label = (v) => typeof v === 'number' ? TIER_LABELS[v - 1] : t(v);
const display = (k, v) => k === 'tier' || k === 'role' ? label(v) : v;
const filters = tabs.map(() => ({ q: '', tier: '', role: '', status: '', page: 0 }));
const perPage = 40;
let tab = 0, busy = '', note = '', error = '', log = '', dirty = false;
let overview, catalog, units, byId, picks, patches, selected, result, ticks = 600;
let branches, falloff, healerAtkByTier, healingCurve;
const teams = { blue: [], red: [] };
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const mapEditor = createMapEditor(api, local, draw, () => tab === 3);
const rankings = createRankings({ html, api, draw, local, face: u => face(u), find: id => byId?.get(id) });
function switchTab(i) {
  tab = i;
  if (tab === 3) mapEditor.load();
  if (tab === 4) rankings.load();
  draw();
}
const idOf = (u) => u.unitId || u.id;
const find = (id) => byId.get(id);
const defaults = (u) => {
  const pick = picks.get(u.unitId);
  const role = pick?.role ?? u.base.role;
  const patch = patches[u.unitId];
  const stats = branchPanel(u.basis, patch?.role ?? role, branches, healerAtkByTier,
    patch?.tier ?? pick?.tier ?? u.base.tier);
  return { ...u.base, ...stats, tier: pick?.tier ?? u.base.tier, role };
};
const draft = (u) => ({ ...defaults(u), ...patches[u.unitId] });
const selection = () => ({ version: 1, explicit: true, enemies: [...picks.values()] });
const count = (team) => team.reduce((n, u) => n + u.count, 0);
const face = (u) => {
  const src = u.unitId ? (u.operator ? 'char/avatar/' : 'local/rb/faces/') + u.modelId : u.icon;
  return src ? html`<img src=${'/assets/' + src + '.png'} alt="" loading="lazy" />` : html`<i>·</i>`;
};
const choose = (title, values, value, change, empty = false) => html`
  <select aria-label=${title} value=${value ?? ''} onChange=${(e) => change(e.target.value)}>
    ${empty && html`<option value="">${title}</option>`}
    ${values.map((v) => html`<option value=${v}>${label(v)}</option>`)}
  </select>`;

async function api(path, method = 'GET', data) {
  const res = await fetch('/api/rb-admin/' + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error);
  return value;
}
async function task(message, fn) {
  if (busy) return;
  busy = message;
  note = error = '';
  draw();
  try {
    await fn();
  } catch (err) {
    error = err.message;
  } finally {
    busy = '';
    draw();
  }
}
function loadPicks(data) {
  const records = new Map(catalog.map((u) => [u.id, u]));
  validateSelection(data, records);
  picks = new Map(data.enemies.map((u) => [u.id, { ...u, name: records.get(u.id).name }]));
  if (!data.explicit) for (const u of catalog) if (u.retained && !picks.has(u.id)) pick(u, true);
}
async function load() {
  let data, config;
  [overview, catalog, units, data, config] = await Promise.all(
    ['overview', 'catalog', 'units', 'selection', 'overrides'].map((k) => api(k)),
  );
  byId = new Map(units.map((u) => [u.unitId, u]));
  loadPicks(data);
  patches = config.units;
  healingCurve = healingDraft(config.healingCurve);
  healerAtkByTier = config.healerAtkByTier ?? [...defaultHealerAtkByTier];
  branches = config.branches ?? structuredClone(defaultBranches);
  falloff = config.falloff ?? structuredClone(defaultFalloff);
  selected = find(selected)?.unitId ?? units[0].unitId;
  for (const side of Object.keys(teams)) teams[side] = teams[side].filter((u) => find(u.unitId));
  if (!count(teams.blue) && !count(teams.red)) preset(1);
  dirty = false;
  result = null;
  document.title = t('服务端管理') + ' · ' + t('卫戍协议：拉锯战');
}
function save(rebuild) {
  task(rebuild ? t('重构建中') : t('保存中'), async () => {
    log = '';
    validateGlobals({ branches, falloff, healerAtkByTier, healingCurve });
    await api('selection', 'PUT', selection());
    await api('overrides', 'PUT', {
      version: 1, units: patches,
      healingCurve: Object.keys(defaultHealingCurve).every((k) => healingCurve[k] === defaultHealingCurve[k])
        ? undefined : healingCurve,
      healerAtkByTier: healerAtkByTier.every((n, i) => n === defaultHealerAtkByTier[i]) ? undefined : healerAtkByTier,
      branches: JSON.stringify(branches) === JSON.stringify(defaultBranches) ? undefined : branches,
      falloff: JSON.stringify(falloff) === JSON.stringify(defaultFalloff) ? undefined : falloff,
    });
    dirty = false;
    overview.pending = true;
    if (rebuild) {
      log = (await api('rebuild', 'POST', {})).log;
      await load();
      note = t('新房间已生效');
    } else note = t('已保存，等待重构建');
  });
}
function changed() {
  dirty = true;
  result = null;
  note = error = '';
  draw();
}
function pick(u, on) {
  if (!on) picks.delete(u.id);
  else if (!picks.has(u.id)) {
    const base = find(u.id)?.base ?? u;
    picks.set(u.id, { id: u.id, name: u.name, tier: base.tier, role: base.role });
  }
}
function exportFile() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(selection(), null, 2)], { type: 'application/json' }));
  a.download = 'rb-enemy-selection.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function matches(f, u) {
  const id = idOf(u), v = tab ? draft(u) : picks.get(id) || u;
  if (f.q && ![id, u.name, recruitName(u), recruitDescription(u), u.abilities || u.skill].join(' ').toLowerCase().includes(f.q.toLowerCase().trim())) return false;
  if ((f.tier && +f.tier !== v.tier) || (f.role && f.role !== v.role)) return false;
  if (tab) return !f.status || !!patches[id];
  return !f.status || [false, picks.has(id), !picks.has(id), u.reviewed, !u.reviewed][+f.status];
}
function list() {
  const f = filters[tab];
  const rows = (tab ? units : catalog).filter((u) => matches(f, u));
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  f.page = Math.min(f.page, pages - 1);
  function filter(k, v) {
    f[k] = v;
    f.page = 0;
    draw();
  }
  const bulk = (on) => {
    for (const u of rows) pick(u, on);
    changed();
  };
  const assign = (k, value) => {
    if (!value) return;
    for (const { id } of rows) {
      const pick = picks.get(id);
      if (pick) pick[k] = k === 'tier' ? +value : value;
    }
    changed();
  };
  return html`<section class="panel library">
    <div class="line"><h2>${tab ? t('角色库') : t('敌人编选')} <em>${rows.length}</em></h2>
      ${!tab && html`<b>${t('已勾选')} · ${picks.size}</b>`}</div>
    <div class="filters">
      <input type="search" placeholder=${t('搜索名称、ID 或技能')} value=${f.q} onInput=${(e) => filter('q', e.target.value)} />
      ${choose(t('全部等阶'), ranks, f.tier, (v) => filter('tier', v), true)}
      ${choose(t('全部职能'), roles, f.role, (v) => filter('role', v), true)}
      ${tab ? html`<label><input type="checkbox" checked=${!!f.status}
        onChange=${(e) => filter('status', e.target.checked)} />${t('仅看已修改')}</label>` :
        html`<select value=${f.status} onChange=${(e) => filter('status', e.target.value)}>
          <option value="">${t('全部状态')}</option><option value="1">${t('已勾选')}</option>
          <option value="2">${t('未勾选')}</option><option value="3">${t('已适配')}</option>
          <option value="4">${t('仅提名')}</option></select>`}
    </div>
    ${!tab && html`<div class="line">
      <button onClick=${() => bulk(true)}>${t('勾选筛选结果')}</button>
      <button onClick=${() => bulk(false)}>${t('取消勾选')}</button>
      ${choose(t('已勾选 · 改阶'), ranks, '', (v) => assign('tier', v), true)}
      ${choose(t('已勾选 · 改职能'), roles, '', (v) => assign('role', v), true)}
      <label class="button">${t('导入 JSON')}<input type="file" hidden accept=".json" onChange=${(e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (file) task(t('导入 JSON'), async () => {
          loadPicks(JSON.parse(await file.text()));
          changed();
        });
      }} /></label>
      <button onClick=${exportFile}>${t('导出 JSON')}</button>
      <small>${t('仅提名的敌人待适配后才能入池。数值编辑器的覆盖优先。')}</small>
    </div>`}
    <div class="scroll">
      ${rows.slice(f.page * perPage, (f.page + 1) * perPage).map((u) => {
        const id = idOf(u), p = picks.get(id);
        const v = tab ? draft(u) : p || u;
        const identity = html`<span class="identity"><strong>${recruitName(u)}</strong><small>${id}</small></span>`;
        const adjust = (k, value) => {
          pick(u, true);
          picks.get(id)[k] = value;
          changed();
        };
        return tab ? html`<button key=${id} class="entry" aria-pressed=${id === selected}
          onClick=${() => { selected = id; draw(); }}>
          ${face(u)}${identity}<small>${label(v.tier)} · ${t(v.role)}</small>${patches[id] && html`<em>●</em>`}
        </button>` : html`<div key=${id} class="entry">
          <label><input type="checkbox" checked=${!!p} onChange=${() => { pick(u, !p); changed(); }} />
            ${face(u)}${identity}</label>
          <small>${u.reviewed ? t('已适配') : t('仅提名')}</small>
          ${choose(names.tier, ranks, v.tier, (n) => adjust('tier', +n || null), !v.tier)}
          ${choose(names.role, roles, v.role, (r) => adjust('role', r))}
          ${u.abilities && html`<details><summary>${t('技能')}</summary>${u.abilities}</details>`}
        </div>`;
      })}
      ${!rows.length && html`<p>${t('无匹配角色')}</p>`}
    </div>
    <div class="line pager">
      <button disabled=${!f.page} onClick=${() => { f.page--; draw(); }}>‹</button>
      ${f.page + 1} / ${pages}
      <button disabled=${f.page + 1 >= pages} onClick=${() => { f.page++; draw(); }}>›</button>
    </div>
  </section>`;
}
function edit(u, k, value) {
  const id = u.unitId;
  const patch = { ...patches[id], [k]: value };
  try {
    validatePatch(patch);
  } catch {
    error = names[k] + ' · ' + limits[k].slice(0, 2).join(' – ');
    draw();
    return;
  }
  if (value === defaults(u)[k]) delete patch[k];
  if (Object.keys(patch).length) patches[id] = patch;
  else delete patches[id];
  changed();
}
function globalEditor() {
  const stats = { hp: t('生命倍率'), armor: t('双抗系数'), output: t('输出倍率'), taunt: t('嘲讽修正') };
  const labels = { tank: t('坦克'), assault: t('突击'), melee: t('近战输出') };
  function input(row, key, title, percent = false, locked = false) {
    const value = percent ? +(row[key] * 100).toFixed(4) : row[key];
    return html`<input type="number" aria-label=${title} value=${value} disabled=${locked}
      step=${percent || key === 'taunt' ? 1 : 0.01} onChange=${(e) => {
        const old = row[key];
        row[key] = e.target.valueAsNumber / (percent ? 100 : 1);
        try {
          validateGlobals({ branches, falloff, healerAtkByTier, healingCurve });
        } catch (err) {
          row[key] = old;
          e.target.value = value;
          error = err.message;
          draw();
          return;
        }
        changed();
      }} />`;
  }
  return html`<details class="panel globals" open>
    <summary>${t('全局分支与分阶衰减配置')}</summary>
    <div class="line"><h3>${t('分支补正')}</h3>
      <button onClick=${() => { branches = structuredClone(defaultBranches); changed(); }}>${t('重置分支')}</button>
    </div>
    <table><thead><tr><th>${t('职能')}</th>${Object.values(stats).map((name) => html`<th>${name}</th>`)}</tr></thead>
      <tbody>${roles.map((role) => html`<tr><td>${t(role)}</td>
        ${Object.keys(stats).map((k) => html`<td>${input(branches[role], k, t(role) + ' ' + stats[k],
          false, role === '治疗' && k === 'taunt')}</td>`)}</tr>`)}</tbody>
    </table>
    <small>${t('嘲讽与固有值叠加，治疗修正固定为 0。单角色覆盖优先。')}</small>
    <div class="line"><h3>${t('治疗攻击倍率')}</h3>
      <button onClick=${() => { healerAtkByTier = [...defaultHealerAtkByTier]; changed(); }}>${t('重置治疗倍率')}</button>
    </div>
    <div class="line">${TIER_LABELS.map((tier, i) => html`
      <label>${tier}${input(healerAtkByTier, i, t('治疗攻击倍率') + ' ' + tier)}</label>`)}</div>
    <div class="line"><h3>${t('治疗递减曲线')}</h3>
      <button onClick=${() => { healingCurve = healingDraft(); changed(); }}>${t('重置治疗曲线')}</button>
    </div>
    <div class="line">
      ${Object.entries({ soloMultiplier: t('单治疗倍率'), bonusDecay: t('少量治疗增益衰减系数'),
        teamScale: t('同阵营治疗人数系数'), floor: t('人数倍率下限') }).map(([key, title]) =>
        html`<label>${title}${input(healingCurve, key, title)}</label>`)}
    </div>
    <small>${t('单个目标的受疗量无上限。')} ${t('单治疗倍率可设为 1 至 2，额外增益随同阵营治疗人数增加而平滑减弱。')} ${t('人数倍率下限可设为 0 至 0.65，默认 0.45。启用时，V、VI 阶直接治疗每人每轮至少 100 点，再计算减疗和缺失生命。')} ${t('决战仅剩一名治疗时，自疗不享受单人加成。')}</small>
    <div class="line"><h3>${t('远距减伤上限')} · %</h3>
      <button onClick=${() => { falloff = structuredClone(defaultFalloff); changed(); }}>${t('重置衰减')}</button>
    </div>
    <div class="line">
      ${['start', 'full'].map((key, i) => {
        const title = i ? t('满额距离（格）') : t('起算距离（格）');
        return html`<label>${title}${input(falloff, key, title)}</label>`;
      })}
    </div>
    <table><thead><tr><th>%</th>${TIER_LABELS.map((tier) => html`<th>${tier}</th>`)}</tr></thead>
      <tbody>${bands.map((band) => html`<tr><td>${labels[band]}</td>
        ${TIER_LABELS.map((tier, i) => html`<td>${input(falloff[band], i, labels[band] + ' ' + tier, true)}</td>`)}
      </tr>`)}</tbody>
    </table>
    <small>${t('物理和法术伤害按距离线性衰减。各阶上限不得递减，坦克 ≥ 突击 ≥ 近战输出。')}</small>
  </details>`;
}
function profile(u) {
  const v = draft(u);
  return html`<section class="panel profile">
    <div class="line">${face(u)}<div><h2>${recruitName(u)}</h2><small>${u.unitId}</small></div>
      <em>${label(v.tier)} · ${t(v.role)}</em>
      <button onClick=${() => { tab = tab === 1 ? 2 : 1; draw(); }}>${tabs[tab === 1 ? 2 : 1]} ↗</button></div>
    <p>${u.recruit ? recruitDescription(u) : u.veil ? veilText(u.veil) : u.skillId === 'skchr_hsgma2_3'
      ? t('地狱变相') + ' · ' + t('生命上限 +100%，攻击力 +230%，最多对 3 名敌人二连击。首次受到致命伤时进入「我执」，锁血 11 秒，期间无法接受治疗并改为四连击，结束后阵亡。') : u.skill ? t(u.skill) : t('普通攻击')}</p>
    <div><small>${t('嘲讽')} ${u.taunt + branches[v.role].taunt} · ${t('远距减伤上限')}
      ${reductionPercent({ ...v, melee: u.melee }, falloff)}%</small></div>
    <small>${u.damageType} · ${u.targetMask} · ${t('攻击特效')} ${u.fxKind} · ${t('溅射')}
      ${u.splash?.shape || u.splash || '—'} ${u.skillRadius ? ' / ' + t('技能半径') + ' ' + u.skillRadius : ''}</small>
    ${tab === 1 ? html`<div class="stats">${fields.map((k) =>
      html`<div><small>${names[k]}</small><b>${display(k, v[k])}</b></div>`)}</div>
      <div class="line">${Object.keys(teams).map((s) => html`
        <button class=${s} onClick=${() => add(s, u.unitId)}>＋ ${sides[s]}</button>`)}</div>` :
      html`<div class="line"><h3>${t('默认校准 → 当前生效 → 草稿')}</h3>
        <button onClick=${() => { delete patches[u.unitId]; changed(); }}>${t('重置此角色')}</button></div>
        ${fields.map((k) => {
          const options = k === 'role' ? roles : k === 'tier' ? ranks : null;
          const [min, max, integer] = limits[k] || [];
          return html`<div key=${k} class="field">
            <span>${names[k]}</span><small>${display(k, u.base[k])} → ${display(k, u.current[k])}</small>
            ${options ? choose(names[k], options, v[k], (val) => edit(u, k, k === 'tier' ? +val : val)) :
              html`<input aria-label=${names[k]} type="number" min=${min} max=${max} step=${integer || 'any'} value=${v[k]}
                onChange=${(e) => edit(u, k, e.target.valueAsNumber)} />`}
            <div>${!options && [0.9, 1.2].map((ratio) => html`<button onClick=${() =>
              edit(u, k, +(v[k] * ratio).toFixed(integer ? 0 : 3))}>×${ratio}</button>`)}</div>
            <button disabled=${!Object.hasOwn(patches[u.unitId] || {}, k)}
              onClick=${() => edit(u, k, defaults(u)[k])}>↺</button>
          </div>`;
        })}
        <small>${t('攻隔以秒计，射程以格计。重置覆盖后沿用编选的等阶和职能。')}</small>
        <h3>${t('全部已改')} · ${Object.keys(patches).length}</h3>
        ${Object.entries(patches).map(([id, patch]) => html`<div class="line">
          <button disabled=${!find(id)} onClick=${() => { selected = id; draw(); }}>${recruitName(find(id)) || id}</button>
          <small>${Object.entries(patch).map(([k, v]) => names[k] + ' ' + display(k, v)).join(' · ')}</small>
          <button onClick=${() => { delete patches[id]; changed(); }}>↺</button></div>`)}
      `}
  </section>`;
}
function preset(n) {
  const a = n ? find(selected) : units.find((u) => u.melee && u.current.atk > 0);
  const b = units.find((u) => u.unitId !== a?.unitId && u.current.atk && !u.melee && u.current.range >= 2 &&
    u.roleGroup !== 'AIR' && u.current.role === '输出');
  teams.blue = [{ unitId: a?.unitId || selected, count: n || 3 }];
  teams.red = [{ unitId: b?.unitId || selected, count: n || 3 }];
  result = null;
  draw();
}
function add(side, unitId) {
  const team = teams[side];
  if (count(team) >= teamLimit) return;
  const row = team.find((r) => r.unitId === unitId);
  if (row) row.count++;
  else team.push({ unitId, count: 1 });
  result = null;
  draw();
}
function teamView(side) {
  const team = teams[side];
  return html`<div class=${side}><h3>${sides[side]} · ${count(team)} / ${teamLimit}</h3>
    ${team.map((r, i) => html`<div class="line">
      <button onClick=${() => { selected = r.unitId; draw(); }}>${recruitName(find(r.unitId))}</button>
      <button onClick=${() => {
        if (!--r.count) team.splice(i, 1);
        result = null;
        draw();
      }}>−</button>${r.count}<button onClick=${() => add(side, r.unitId)}>＋</button>
    </div>`)}
  </div>`;
}
function payload() {
  const data = { ticks, branches, falloff };
  for (const [key, team] of Object.entries(teams)) {
    data[key] = team.map((row) => {
      const u = find(row.unitId), v = draft(u);
      const overrides = Object.fromEntries(fields.filter((k) => u.current[k] !== v[k]).map((k) => [k, v[k]]));
      return { ...row, overrides };
    });
  }
  return data;
}
function scores() {
  const winner = result.winner === 'DRAW' ? t('平局') : sides[result.winner.toLowerCase()] + ' · ' + t('胜利');
  return html`<div class="scores"><h2>${winner} · ${result.seconds} s</h2>
    ${result.survivors.map((u) => html`<div class=${'line ' + u.side.toLowerCase()}>
      ${recruitName(find(u.unitId)) || u.name} <progress value=${u.hp} max=${u.maxHp} /> ${u.hp} / ${u.maxHp}
    </div>`)}
    <table><thead><tr><th>${t('角色')}</th><th>${t('伤害')}</th><th>DPS</th>
      <th>${t('承伤')}</th><th>${t('治疗量')}</th><th>${t('技能触发')}</th></tr></thead>
      <tbody>${result.stats.map((r) => html`<tr class=${r.side.toLowerCase()}>
        <td>${recruitName(find(r.unitId)) || r.name}</td><td>${r.damage}</td><td>${r.dps}</td><td>${r.taken}</td>
        <td>${r.healing}</td><td>${r.casts}</td></tr>`)}</tbody>
    </table><small>${t('技能按可观测施放计数，同一单位同帧合并。')}</small>
  </div>`;
}
function arena() {
  const ready = count(teams.blue) && count(teams.red) && ticks >= 1 && ticks <= tickLimit && Number.isInteger(ticks);
  return html`<section class="panel">
    <div class="line"><h2>${t('快速对打')}</h2>
      <button onClick=${() => preset(1)}>1v1</button><button onClick=${() => preset(3)}>3v3</button>
      <button onClick=${() => preset(0)}>${t('近战 vs 远程靶场')}</button>
      <button onClick=${() => { teams.blue = []; teams.red = []; result = null; draw(); }}>${t('清空')}</button></div>
    <div class="teams">${teamView('blue')}${teamView('red')}</div>
    <small>${t('使用当前草稿，不写入服务器。10 ticks = 1 秒。')}</small>
    <div class="line">
      <label>ticks <input type="number" min="1" max=${tickLimit} value=${ticks}
        onInput=${(e) => { ticks = e.target.valueAsNumber; result = null; draw(); }} /></label>
      <button class="primary" disabled=${!ready || !local} onClick=${() => task(t('模拟中'), async () => {
        result = await api('workbench/simulate', 'POST', payload());
      })}>${t('开始快速对打模拟')}</button>
      <button disabled=${!ready} onClick=${() => window.open('/rb/preview.html#' +
        encodeURIComponent(JSON.stringify(payload())), '_blank', 'noopener')}>${t('战场预览')} ↗</button>
    </div>
    ${result && scores()}
  </section>`;
}
function draw() {
  render(html`<header>
    <div class="line"><b class="brand">RB <span> / </span> ${t('服务端管理')}</b>
      ${overview && html`<small>${t('敌人')} ${overview.enemies}　${t('干员')} ${overview.operators}　
        ${t('生效覆盖')} ${overview.overrides}　${new Date(overview.builtAt).toLocaleString()}</small>`}
      <a href="/rb/admin.html?catalog">${t('图鉴')} ↗</a></div>
    <nav>${tabs.map((title, i) => html`<button aria-pressed=${tab === i} onClick=${() => switchTab(i)}>
      <small>0${i + 1}</small> ${title}</button>`)}
      ${tab === 4 ? null : tab === 3 ? html`<span>${!local ? t('仅限本机写入') : mapEditor.dirty() ? t('未保存') : ''}</span>
        <a href="/rb/" target="_blank" rel="noopener">${t('进入对局')} ↗</a>` : html`
      <span role="status">${busy || (!local ? t('仅限本机写入') : dirty ? t('未保存') :
        note || (overview?.pending ? t('等待重构建') : t('已同步')))}</span>
      <button disabled=${!!busy || !overview || !local} onClick=${() => save(false)}>${t('保存')}</button>
      <button disabled=${!!busy || !overview || !local} class="primary" onClick=${() => save(true)}>${t('保存并重构建')}</button>`}
    </nav>
    ${tab < 3 && error && html`<pre role="alert">${error}</pre>`}
  </header>
  ${tab < 3 && log && html`<details><summary>${t('构建日志')}</summary><pre>${log}</pre></details>`}
  ${tab === 4 ? rankings.view() : tab === 3 ? mapEditor.view() : overview && html`<fieldset disabled=${!!busy} class=${tab ? 'layout' : ''}>
    ${list()}${!!tab && html`<div class="stack">${tab === 2 && globalEditor()}${profile(find(selected))}${tab === 1 && arena()}</div>`}
  </fieldset>`}`, root);
}
window.addEventListener('beforeunload', (e) => {
  if (dirty || mapEditor.dirty()) { e.preventDefault(); e.returnValue = ''; }
});
await task(t('加载中'), load);

