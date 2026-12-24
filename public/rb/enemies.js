import { TIER_LABELS } from '/shared/rb_rules.js';
import { canonicalRole, roles } from '/shared/rb_roles.js';
import { t } from '/shared/i18n.js';
import { battleText } from '/shared/rb_abilityText.js';
import { localizeAnimated } from '/shared/rb_animated.js';
import { initLang } from '/js/ui/lang.js';

await initLang().catch(console.warn);
if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  const button = document.createElement('button');
  button.textContent = t('服务端管理');
  button.onclick = () => location.assign('/rb/admin.html');
  document.querySelector('.actions').prepend(button);
}
(() => {
  const finalTier = t('VI 阶名单');
  const rankLabel = (rank) => t('{tier}阶', { tier: TIER_LABELS[rank - 1] });
  const rows = globalThis.rbCatalog,
    el = (id) => document.getElementById(id);
  for (const r of rows) {
    if (r.battle) r.battle.text = battleText(r.battle);
    r.abilities = r.battle?.text ?? localizeAnimated(r.abilities);
  }
  for (const r of rows) r.role = canonicalRole(r.role);
  const tabs = {
    调配名单: (r) => !!r.nomination,
    待接入提名: (r) => r.nomination && !r.battle,
    保留单位: (r) => r.battle && !r.nomination,
    [finalTier]: (r) => picks[r.id]?.tier === 6,
    首领专属: (r) => r.mode === '首领专属',
    全部首领: (r) => r.boss,
    原项目: (r) => r.source,
    已接入原项目技能: (r) => r.mode === '原项目技能' && r.state === '可用',
    [t('3v3 可用')]: (r) => r.state === '可用',
    上版卡池: (r) => r.old,
    全部敌人: () => true,
    已排除: (r) => r.state === '排除',
    我的选择: (r) => !!picks[r.id],
  };
  let picks = Object.fromEntries(rows.filter((r) => r.nomination).map((r) => [r.id, { ...r.nomination, tier: r.tier }])),
    tab = '调配名单',
    page = 0;
  const key = 'rb-enemy-choices-3';
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) picks = saved;
  } catch {}
  for (const pick of Object.values(picks)) if (pick) pick.role = canonicalRole(pick.role);
  const add = (p, tag, s) => {
    const n = document.createElement(tag);
    if (s != null) n.textContent = s;
    p.append(n);
    return n;
  };
  for (const role of roles) add(el('role'), 'option', t(role)).value = role;
  const ranks = [1, 2, 3, 4, 5, 6];
  for (const rank of ranks) add(el('rank'), 'option', rankLabel(rank)).value = rank;
  const chosenTier = (r) => (picks[r.id] ? picks[r.id].tier : r.tier);
  el('view').onclick = () => {
    const compact = el('list').classList.toggle('gallery');
    el('view').setAttribute('aria-pressed', String(!compact));
    el('view').textContent = compact ? '批量调配' : '头像视图';
  };
  const chosenRole = (r) => picks[r.id]?.role || r.role;
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(picks));
    } catch {
      el('chosen').textContent = '本机存储不可用，请导出备份';
    }
  };
  function redraw() {
    const q = el('search').value.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        tabs[tab](r) &&
        (!el('rank').value || (chosenTier(r) ?? 0) === +el('rank').value) &&
        (!el('type').value || r.native === el('type').value) &&
        (!el('role').value || chosenRole(r) === el('role').value) &&
        (!el('state').value || r.state === el('state').value) &&
        [r.name, r.id, r.manner, r.kind, r.abilities, r.battle?.text, ...r.skills, r.reason]
          .join(' ')
          .toLowerCase()
          .includes(q),
    );
    const pages = Math.max(1, Math.ceil(filtered.length / 40));
    page = Math.min(page, pages - 1);
    function counts() {
      el('tabs').replaceChildren();
      for (const [k, f] of Object.entries(tabs)) {
        const b = add(el('tabs'), 'button', k + '　' + rows.filter(f).length);
        b.className = k === tab ? 'on' : '';
        b.onclick = () => {
          tab = k;
          page = 0;
          for (const id of ['search', 'role', 'rank', 'type', 'state']) el(id).value = '';
          redraw();
        };
      }
      el('chosen').textContent =
        '已选 ' +
        Object.keys(picks).length +
        '　' +
        roles.map((k) => t(k) + ' ' + Object.values(picks).filter((p) => p.role === k).length).join('　');
    }
    counts();
    el('count').textContent = '筛选结果 ' + filtered.length + ' 名';
    const list = el('list');
    list.replaceChildren();
    for (const r of filtered.slice(page * 40, page * 40 + 40)) {
      const item = add(list, 'article'),
        box = add(item, 'input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', '选择' + r.name);
      box.disabled = r.state === '排除';
      box.checked = !!picks[r.id];
      item.classList.toggle('picked', box.checked);
      if (r.icon) {
        const image = add(item, 'img');
        image.src = '../assets/' + r.icon + '.png';
        image.alt = r.name;
        image.loading = 'lazy';
      } else add(item, 'span', '无头像');
      const middle = add(item, 'div'),
        det = add(middle, 'details'),
        sum = add(det, 'summary', r.name);
      det.ontoggle = () => {
        if (!det.open || !list.classList.contains('gallery')) return;
        for (const other of list.querySelectorAll('details[open]')) if (other !== det) other.open = false;
        item.scrollIntoView({ block: 'nearest' });
      };
      item.onclick = (e) => {
        if (list.classList.contains('gallery') && !det.open && !e.target.closest('summary,img,input,select'))
          det.open = true;
      };
      add(
        det,
        'em',
        r.manner +
          ' · ' +
          r.kind +
          (r.tier ? ' · ' + rankLabel(r.tier) : r.oldTier ? ' · ' + t('原 {tier} 阶', { tier: TIER_LABELS[r.oldTier - 1] }) : ''),
      );
      add(det, 'code', r.id);
      add(
        det,
        'p',
        '原表生命 ' +
          (r.hp ?? '—') +
          '　攻击 ' +
          (r.atk ?? '—') +
          '　防御 ' +
          (r.def ?? '—') +
          '　法抗 ' +
          (r.res ?? '—') +
          '　间隔 ' +
          (r.bat ?? '—') +
          ' 秒',
      );
      if (r.battle) {
        const b = r.battle;
        add(
          det,
          'p',
          t('3v3 生命 {hp}　攻击 {atk}　防御 {def}　法抗 {res}　间隔 {bat} 秒', b),
        );
        if (b.range != null)
          add(det, 'p', '远程普攻射程　' + Number(b.priorRange.toFixed(2)) + ' → ' + b.range + ' 格');
        if (b.taunt != null)
          add(det, 'p', t('嘲讽') + ' ' + b.taunt + ' · ' + t('远距减伤上限') + ' ' + b.reduction + '%');
        if (b.elementGaugeMax) add(det, 'p', t('元素损伤爆条阈值') + ' ' + b.elementGaugeMax);
        if (b.text && b.text !== r.abilities) add(det, 'p', '原图鉴　' + (r.abilities || '未列特殊能力'));
      }
      if (r.skills.length) add(det, 'code', r.skills.join(' / '));
      const portrait = item.querySelector('img');
      if (portrait) {
        portrait.style.cursor = 'pointer';
        portrait.onclick = () => {
          det.open = !det.open;
        };
      }
      add(det, 'p', r.battle?.text || r.abilities || '图鉴未列特殊能力');
      const state = add(item, 'div');
      add(state, 'b', r.state + ' · ' + (r.mode || r.native)).className =
        r.state === '可用' ? 'live' : box.disabled ? 'lock' : '';
      add(
        state,
        'p',
        r.reason || (r.passive ? '无普通攻击' : r.mode ? '原项目 · ' + r.native : '待逐项核对'),
      );
      const choose = (values, value, desc) => {
        const s = add(item, 'select');
        s.setAttribute('aria-label', r.name + desc);
        for (const v of values) add(s, 'option', values === roles ? t(v) : v).value = v;
        s.value = value;
        s.disabled = box.disabled;
        return s;
      };
      const role = choose(roles, chosenRole(r), '职能'),
        tier = choose(
          [t('自动阶位'), ...ranks.map(rankLabel)],
          chosenTier(r) ? rankLabel(chosenTier(r)) : t('自动阶位'),
          t('阶位'),
        );
      const update = () => {
        if (box.checked)
          picks[r.id] = { id: r.id, name: r.name, role: role.value, tier: ranks[tier.selectedIndex - 1] ?? null };
        else delete picks[r.id];
        item.classList.toggle('picked', box.checked);
        counts();
        save();
        if (
          (tab === '我的选择' && !box.checked) ||
          tab === finalTier ||
          el('rank').value ||
          el('role').value
        )
          redraw();
      };
      box.onchange = update;
      role.onchange = tier.onchange = () => {
        box.checked = true;
        update();
      };
    }
    if (!filtered.length && tab === finalTier && !Object.values(picks).some((p) => p.tier === 6))
      add(list, 'p', t('尚未勾选 VI 阶候选。'));
    else if (!filtered.length) add(list, 'p', '没有匹配的敌人。请调整筛选条件。');
    el('prev').disabled = !page;
    el('next').disabled = page >= pages - 1;
    el('page').textContent = page + 1 + ' / ' + pages;
  }
  for (const k of ['role', 'rank', 'type', 'state', 'search'])
    el(k).oninput = () => {
      page = 0;
      redraw();
    };
  for (const k of ['prev', 'next'])
    el(k).onclick = () => {
      page += k === 'prev' ? -1 : 1;
      redraw();
      window.scrollTo(0, 0);
    };
  el('native').onclick = () => {
    for (const r of rows)
      if (r.mode === '原项目技能' && r.state === '可用')
        picks[r.id] ??= { id: r.id, name: r.name, role: r.role, tier: r.tier };
    save();
    tab = '我的选择';
    page = 0;
    for (const id of ['search', 'role', 'rank', 'type', 'state']) el(id).value = '';
    redraw();
  };
  el('save').onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ version: 1, enemies: Object.values(picks) }, null, 2)], {
        type: 'application/json',
      }),
    );
    const a = document.createElement('a');
    a.download = 'rb-enemy-selection.json';
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  el('file').onchange = async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(data.enemies)) throw Error();
      for (const v of data.enemies) {
        v.role = canonicalRole(v.role);
        const r = rows.find((d) => d.id === v.id && d.state !== '排除');
        if (r && roles.includes(v.role))
          picks[r.id] = {
            id: r.id,
            name: r.name,
            role: v.role,
            tier: ranks.includes(v.tier) ? v.tier : null,
          };
      }
      save();
      tab = '我的选择';
      page = 0;
      for (const id of ['search', 'role', 'rank', 'type', 'state']) el(id).value = '';
      redraw();
    } catch {
      el('chosen').textContent = '导入失败，请使用本页导出的 JSON 文件';
    }
    e.target.value = '';
  };
  redraw();
})();
