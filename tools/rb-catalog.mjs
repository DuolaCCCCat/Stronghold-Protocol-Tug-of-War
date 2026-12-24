import { seventh } from '../shared/rb_seventh.js';
import { sixth, spineAlias } from '../shared/rb_sixth.js';
import fs from 'node:fs';
import { linked } from './deploy-paths.mjs';
import { originals as original, edition, sourceType } from './rb-sources.mjs';
import { parseSkel } from './assets/skel.mjs';
import { roster, passiveEnemies, specialActions, bosses } from '../shared/rb_roster.js';
import { nominations } from './rb-assignment.mjs';
import { canonicalRole, roleFor } from '../shared/rb_roles.js';
import { legacyHealingBonus, reductionPercent } from '../shared/rb_branches.js';
import { newPicks } from '../shared/rb_expansion.js';
import { summonedUnits } from '../shared/rb_animated.js';
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const { tierValuation: valuation, sim, matchPool } = read('data/rb_config.json');
const rank = (tier) => valuation.tierLabels[tier]?.code ?? '自动';
const hb = read('.cache/gamedata/excel/enemy_handbook_table.json').enemyData;
const db = new Map(
  read('.cache/gamedata/levels/enemydata/enemy_database.json').enemies.map((e) => [
    e.Key,
    e.Value[0]?.enemyData,
  ]),
);
const eligible = read('data/rb_units_all.json').filter((u) => u.eligible);
const available = eligible.filter(u => !matchPool.tierCaps[u.tier].excludedIds?.includes(u.id));
const suspended = eligible.filter(u => matchPool.tierCaps[u.tier].excludedIds?.includes(u.id));
const current = eligible.filter((u) => !u.charId);
const { calibration, tiers, selection } = read('data/rb_units_report.json');
const prior = fs.existsSync('.cache/rb_before_native.json') ? read('.cache/rb_before_native.json') : current;
const old = new Map(prior.filter((u) => !u.charId && u.eligible).map((u) => [u.id, u]));
const live = new Map(current.map((u) => [u.id, u]));
const animatedTokens = new Map(current.flatMap(summonedUnits)
  .filter((u) => u.animatedLoss).map((u) => [u.modelId, u.abilityText]));
const ids = new Set([...Object.keys(original), ...Object.keys(hb), ...db.keys()]);
const children = new Set(
  Object.values(original).flatMap((e) => (e.summons || []).map((s) => s.key || s.enemyKey || s)),
);
function asset(id, key) {
  for (const base of [id, key, spineAlias[id]].filter(Boolean))
    for (const sub of ['', 'local/']) {
      const dir = 'public/assets/' + sub + 'spine/enemy/' + base;
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const file of files.filter((f) => f.endsWith('.skel'))) {
        const atlas = dir + '/' + file.replace('.skel', '.atlas');
        if (!fs.existsSync(atlas)) continue;
        const pages = fs
          .readFileSync(atlas, 'utf8')
          .split(/\r?\n/)
          .filter((p) => p.endsWith('.png'));
        if (!pages.length || pages.some((p) => !files.includes(p))) continue;
        try {
          const meta = parseSkel(fs.readFileSync(dir + '/' + file));
          const has = (re) => meta.animations.some((n) => re.test(n) && meta.durations[n] > 0);
          return [
            has(/^(?:[a-z]\d*_)?(?:move|walk|run)/i),
            passiveEnemies.has(id) ||
              specialActions.has(id) ||
              (id === 'enemy_1074_dbskar' && has(/^Skill_Attack$/)) ||
              has(/^(?:[a-z]\d*_)?attack/i),
            has(/^(?:[a-z]\d*_)?(?:idle|default)/i),
          ];
        } catch {
          continue;
        }
      }
    }
  return [false, false, false];
}
const rows = [];
for (const id of ids) {
  const b = hb[id] || {},
    e = original[id],
    d = db.get(id);
  const name = (b.name || e?.name || d?.name?.m_value || id).trim();
  const f = id.split('_')[1];
  const abilities = (b.abilityList || e?.abilities || [])
    .map((a) => a.text?.replace(/<([一-鿿][^<>]*)>/g, '「$1」').replace(/<[^>]*>/g, ''))
    .filter(Boolean)
    .join(' · ');
  const skills = (e?.skills || d?.skills || []).map((a) => a.prefabKey).filter(Boolean);
  const stats = d?.attributes;
  const attr = (k) => stats?.[k]?.m_value;
  const ranged = ['RANGED', 'ALL'].includes(e?.applyWay || d?.applyWay?.m_value);
  const aerial = (e?.stats.motion || d?.motion?.m_value) === 'FLY';
  const type = b.damageType?.[0] || e?.stats.dmgType;
  const manner = (aerial ? '空中' : '地面') + (ranged ? '远程' : '近战');
  const kind =
    {
      PHYSIC: '物理',
      MAGIC: '法术',
      HEAL: '治疗',
      NO_DAMAGE: '无伤害',
      TRUE: '真实',
      phys: '物理',
      arts: '法术',
    }[type] ||
    type ||
    '未标注';
  const native = sourceType(id);
  const blocked = [];
  if (e?.tokenOnly || children.has(id) || /^90\d\d$/.test(f) || /破胄之锤|斩胄之剑|刺胄之弹/.test(name))
    blocked.push('衍生物或特殊实体');
  if (
    ['1314', '1315', '1316', '2028'].includes(f) ||
    /密探|假想敌|岗哨|训练用|测试用|装配刀片|冲击式施术单元/.test(name)
  )
    blocked.push('关卡机制');
  if (b.hideInHandbook || b.isInvalidKilled || e?.notCountInTotal || d?.notCountInTotal?.m_value)
    blocked.push('隐藏或不计击杀');
  if (!(attr('moveSpeed') > 0 || e?.stats.moveSpeed > 0)) blocked.push('无移动数据');
  if (!(attr('atk') > 0 || e?.stats.atk > 0 || type === 'HEAL')) blocked.push('无主动攻击');
  if (['enemy_2090_skzjbc', 'enemy_2068_skzirn'].includes(id)) blocked.push('仅限首领召唤');
  if (roster.has(id)) blocked.length = 0;
  const liveUnit = live.get(id);
  const [walk, atk, idle] = liveUnit?.adapted
    ? [liveUnit.moveClip, liveUnit.attackClip, liveUnit.idleClip]
    : asset(id, d?.prefabKey?.m_value);
  const icon = ['local/rb/faces/' + id, 'enemy/icon/' + id, 'enemy/icon/' + e?.iconId].find((p) =>
    fs.existsSync('public/assets/' + p + '.png'),
  );
  const gaps = [!walk && '移动', !atk && '攻击', !idle && '待机', !icon && '头像'].filter(Boolean);
  const active = live.get(id);
  const nomination = nominations.get(id);
  const proposed = active || nomination || roster.get(id) || old.get(id);
  const role =
    canonicalRole(proposed?.role) ||
    roleFor({
      family: f,
      name,
      healOnly: type === 'HEAL',
      roleGroup: attr('def') >= 600 && !ranged ? 'TANK' : '',
      range: ranged ? 3 : 0.8,
    });
  const state = blocked.length
    ? '排除'
    : active?.nativeMode
      ? '可用'
      : gaps.length
        ? '缺素材'
        : native === '专属逻辑'
          ? '待接入'
          : '待审核';
  const battle = active
    ? {
        range: calibration.byId[id]?.src.range == null ? null : active.range,
        priorRange: calibration.byId[id]?.src.range,
        shellRadius: active.native?.shellRadius,
        ...(active.roleGroup === 'AIR' && active.supportOnly
          ? { family: active.family, auraRange: active.auraRange, physicalAura: active.physicalAura }
          : {}),
        hp: active.hp,
        atk: active.atk,
        def: active.def,
        res: active.res,
        bat: active.bat,
        taunt: (active.taunt ?? 0) + sim.branches[active.role].taunt,
        reduction: reductionPercent(active, sim.falloff),
        elementGaugeMax: sim.elementGaugeMax,
        ...(active.sixth && { sixth: true }),
        ...(active.seventh && { seventh: true }),
        ...(active.laneEffect && { laneEffect: true }),
        ...(active.family === '1350' && { family: active.family }),
        text: active.abilityText,
      }
    : null;
  rows.push({
    battle,
    nomination,
    boss: !!bosses[id] || b.enemyLevel === 'BOSS' || e?.rank === 'BOSS',
    id,
    name,
    role,
    kind,
    manner,
    // Present one RB rule for admitted units. Unreleased candidates only
    // describe their original map, never a working RB battlefield effect.
    abilities: battle?.text ?? animatedTokens.get(id) ?? (/全场|全图|无限范围/.test(abilities)
      ? abilities.split(' · ').map((line) => /全场|全图|无限范围/.test(line)
        ? '原关卡范围机制尚未适配，未在 RB 开放。' : line).join(' · ') : abilities),
    skills,
    native,
    source: !!e,
    edition: edition[id],
    old: old.has(id),
    state,
    icon,
    reason: blocked.join('、') || (!active && gaps.length ? '缺' + gaps.join('、') : ''),
    tier: active?.tier ?? nomination?.tier ?? roster.get(id)?.tier ?? null,
    oldTier: old.get(id)?.tier,
    mode: active?.nativeMode,
    passive: passiveEnemies.has(id),
    rank: b.enemyLevel || e?.rank,
    hp: attr('maxHp') || e?.stats.maxHp,
    atk: attr('atk') ?? e?.stats.atk,
    def: attr('def') ?? e?.stats.def,
    res: attr('magicResistance') ?? e?.stats.magicResistance,
    bat: attr('baseAttackTime') || e?.stats.bat,
  });
}
const order = ['可用', '待接入', '待审核', '缺素材', '排除'];
rows.sort(
  (a, b) =>
    order.indexOf(a.state) - order.indexOf(b.state) ||
    Number(b.source) - Number(a.source) ||
    Number(b.native === '专属逻辑') - Number(a.native === '专属逻辑') ||
    a.id.localeCompare(b.id, 'en', { numeric: true }),
);
if (linked('.', '.cache/rb-reports') || linked('.', 'docs')) throw Error('Refusing to write reports through a directory link');
fs.mkdirSync('.cache/rb-reports', { recursive: true });
fs.writeFileSync('.cache/rb-catalog.js', 'globalThis.rbCatalog=' + JSON.stringify(rows) + ';');
const byId = new Map(rows.map((r) => [r.id, r]));
const assigned = [...nominations.values()];
const pending = assigned.filter((a) => !byId.get(a.id)?.battle);
const currentBatch = new Set(
  '1415_mmkabi_2 10043_sailor 10124_uashld_2 2124_dyjsfg 1363_spnshd 1409_bdguad_3 1413_mmstck 1213_mtrsnp 1214_mtrmgc 1376_ltndru 2135_shkrbt 10147_nsbomb 10229_agactr_2 10196_ubba 10123_uareap_2'
    .split(' ')
    .map((k) => 'enemy_' + k),
);
const added = current
  .filter((u) => currentBatch.has(u.id))
  .sort((a, b) => b.tier - a.tier || a.id.localeCompare(b.id, 'en'));
const origin = (u) => {
  if (u.engine?.raw.effectRef) return '赛季变体 ' + u.engine.raw.effectRef;
  if (u.engine) return '赛季首领技能';
  if (u.kitId) return '冲锋逻辑 ' + u.kitId + '，追加伤害改为法术';
  if (u.nativeMode === '原项目基础') return '默认表基础行为';
  return u.edition ? '赛季数据与 RB 适配' : '本体数据与 RB 适配';
};
fs.writeFileSync(
  '.cache/rb-reports/RB-跨版本接入.md',
  [
    '# 跨版本补入的敌人',
    '',
    '本轮新增 ' +
      added.length +
      ' 名。原项目把部分敌人交给通用战斗逻辑执行，仅查专属技能注册表会漏掉它们。现已同时读取默认表、全部本地赛季表和独立首领注册表。同编号优先取默认表，赛季数据补缺。原始分阶与职能见[调配名单](RB-调配名单.md)。',
    '',
    '矩兽阵亡仅对周围 5.5 格内的对手造成 380% 物理伤害，不清除本人、队友或此前波次的任何部队。温顺的武装大驮兽不触发摔倒和误伤。',
    '',
    '表中按本模式暂定的参数包括破城者·Ⅱ型的 3 枚飞弹、1.1 格溅射半径，搏命养家者的 3 格光环、5 秒警戒和 6 格追击距离，残党乐团鼓手的 1.6 格攻击范围。寻路者狙击手与术师按原表各携带 1 发弹药。赏金猎人沿用穿刺手的速度上限和伤害折算。所有角色仍按阶位与职能校准面板。',
    '',
    '| 阶位 | 单位 | 职能 | 来源 | RB 战斗表现 |',
    '|---|---|---|---|---|',
    ...added.map((u) => ['', rank(u.tier), u.name, u.role, origin(u), u.abilityText, ''].join(' | ').trim()),
    '',
  ].join('\n'),
);
const gapsReport = [
  '# 已选敌人接入缺项',
  '',
  '每一行对应新版选择表的一个编号。表内条目均未开放抽取。「未登记」指本地默认表、赛季表与技能注册表中都没有同编号记录。仍可逐项判断其他同类机制能否借用。详见[本轮跨版本接入清单](RB-跨版本接入.md)。',
  '',
];
if (!pending.length) gapsReport.splice(2, 1, '本次编选的 ' + assigned.length + ' 名敌人均已接入，无待审核或缺素材条目。');
for (const label of ['缺素材', '待接入', '待审核']) {
  const list = pending.map((a) => byId.get(a.id)).filter((r) => r?.state === label);
  if (!list.length) continue;
  gapsReport.push(
    '## ' + label + ' · ' + list.length + ' 名',
    '',
    '| 阶位 | 单位 | 原项目实现或缺失素材 | 图鉴机制 | 编号 |',
    '|---|---|---|---|---|',
  );
  for (const r of list.sort((a, b) => (b.tier ?? 0) - (a.tier ?? 0))) {
    gapsReport.push(
      '| ' +
        [
          rank(r.tier),
          r.name,
          r.reason ||
            (r.edition && r.edition !== '默认' ? r.edition + ' · ' + r.native : null) ||
            (r.native === '专属逻辑' ? '原项目已有，等待适配' : r.native),
          (r.abilities || r.skills.join(' / ') || '待核对基础攻击和特性')
            .replaceAll('|', '／')
            .replaceAll('\n', ' '),
          r.id,
        ].join(' | ') +
        ' |',
    );
  }
  gapsReport.push('');
}
fs.writeFileSync('.cache/rb-reports/RB-已选敌人缺项.md', gapsReport.join('\n'));
const covered = eligible
  .filter((u) => u.engine)
  .sort((a, b) => b.tier - a.tier || a.id.localeCompare(b.id, 'en', { numeric: true }));
fs.writeFileSync(
  '.cache/rb-reports/RB-复用明细.md',
  [
    '# RB 接入原项目战斗事件的敌人',
    '',
    '本批共 ' +
      covered.length +
      ' 名，其中 ' +
      covered.filter((u) => u.engine.raw.effectRef).length +
      ' 名共用同系列变体的技能代码。表内只记录代码接入方式，实战表现待统一验证。详见[适配说明](../../docs/UPSTREAM_REUSE.md)。',
    '',
    '| 阶位 | 单位 | 单位编号 | 技能代码编号 | 机制与适配 |',
    '|---|---|---|---|---|',
    ...covered.map((u) =>
      [
        '',
        rank(u.tier),
        u.name,
        u.id,
        u.engine.raw.effectRef || u.id,
        (u.abilityText || '').replaceAll('|', '／').replaceAll('\n', ' '),
        '',
      ]
        .join(' | ')
        .trim(),
    ),
    '',
  ].join('\n'),
);
const assignmentList = [
  '# RB 敌人调配记录',
  '',
  '来自 [原始名单](../../data/rb_enemy_selection.json)，按提交顺序排列。共 ' +
    assigned.length +
    ' 名，已开放 ' +
    (assigned.length - pending.length) +
    ' 名，待接入 ' +
    pending.length +
    (selection?.explicit ? ' 名。仅列出的已适配敌人入池。' : ' 名。清单外的基础保留单位继续入池。') +
    'VI 阶已开放，首批包含六名干员和伊莎玛拉。',
  '',
  '[逐项缺口与图鉴机制](RB-已选敌人缺项.md)。\n\n「待接入」表示原项目有同编号技能，仍需适配 RB。「待审核」需要确认基础属性或机制能否直接使用。「缺素材」具体列出未匹配的动作或头像。',
  '',
  '| 名称 | 职能 | 指定阶位 | 状态 | 实现或缺项 | 完整 ID |',
  '|---|---|---|---|---|---|',
];
for (const a of assigned) {
  const r = byId.get(a.id);
  assignmentList.push(
    '| ' +
      [
        a.name,
        a.role,
        rank(r?.battle ? r.tier : a.tier),
        r?.state ?? '未匹配',
        r?.mode || r?.reason || r?.native || '待核对',
        a.id,
      ].join(' | ') +
      ' |',
  );
}
assignmentList.push(
  '',
  '## 未列入新表的保留单位',
  '',
  ...rows
    .filter((r) => r.battle && !r.nomination)
    .map((r) => '- ' + r.name + ' · ' + rank(r.tier) + ' 阶 · ' + r.role + ' · ' + r.id),
);
fs.writeFileSync('.cache/rb-reports/RB-调配名单.md', assignmentList.join('\n') + '\n');
const arrivals = current.filter((u) => sixth[u.id]).sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id, 'en'));
const sixthReport = [
  '# RB 第六版编选接入明细',
  '',
  '第六版初次编选时，旧导出 347 项与当时的 324 项重合 304 个完整编号，追加 43 名。§37.532 破城者·Ⅱ型降至 III 阶，基础版退出敌人池。详见[调配名单](RB-调配名单.md)和[分阶校准](../../docs/TIER_CALIBRATION.md)。',
  '',
  '当前可用 ' + available.filter(u => !u.charId).length + ' 名敌人、' + available.filter(u => u.charId).length +
    ' 名干员。I 至 VI 阶候选数为 ' + Object.values(Object.groupBy(available, u => u.tier)).map(g => g.length).join(' / ') +
    '。每局抽 77 种。' + (suspended.length ? suspended.map(u => u.name).join('、') + '暂不参与新对局抽取。' : '') +
    '可露希尔普攻 0.8 秒，S3 攻隔 0.4 秒，射程 6 → 8 格。',
  '',
  '## 局域化与伤害结算',
  '',
  '资料来自本地 enemy_database、enemy_handbook_table、各版本 prefab 和 Spine。模拟只读参考原项目 leaders.js 中的黑雾与 zones.js 中的 domainField。下列走廊换算均为 [ASSUMED]。',
  '',
  '- “左手”泰特斯·白杨在第 4 秒首次压制，此后每 10 秒在 6 格内选可见的攻击最高三人，攻击减半 25 秒。重生后物法减伤 25%。沸血骑士团精锐只统计 5 格内友军倒下，改装补给车只强化 5 格内重生造物。骸骨卫士长反制 6 格内攻击者。家族恫吓者的血债仅传给 5 格内友方弩手。',
  '- 最后的圣愚沿用同名本体的 SummonKingdom 时钟和倍率。15 秒就绪，30 秒冷却，6 格内法术播撒 120%，召唤三只向前飞行的惘核。[ASSUMED] 在 6 格内可见存活敌人最近的格线交点中选择覆盖人数最多的位置，固定 4×4 国度维持 14 秒，敌方攻速减 50，域内圣愚普攻倍率 2.5。6.5 格内友方惘核或殆因使其物法减伤 65%。黑蛇在 5 格内倒下时增攻并向敌阵横铺三块国度，无目标时等待。',
  '- 唯一的强制致命机制是丧亡的赐告。首次低于半血时对 6.5 格内处于国度的敌人各造成一次 300% 攻击力法伤。可被护盾、法抗与距离减伤抵消，重叠区域只结算一次。',
  '- Mechanist 首次接敌召唤结构性原理，护盾及聚焦时补召或召回，至多一只且不占位。仅在 6.5 格内与结构性原理联动、选择轰炸和十字打击目标。护盾抵挡 7 次物理或法术攻击，破盾联动眩晕，双方各允许一次局域修复。机械犬一阶段受击减伤、连续攻击加速并附带侵蚀，二阶段奔跑蓄速。双倒或耗尽修复后进入二阶段，涅槃优先坦克及高质量单位，十字线减防代替减阻挡。半血再施放，搭档接敌引发流星雨。',
  '- 汉科的烟雾半径 2 格，对双方生效。照明弹仅选 6.5 格内敌人，驱散附近烟雾 4 秒，闪身沿用碰撞落点。近卫连炮、链术师跳跃均限定在 6.5 格内。小八界每受击 2 次在 3.5 格内造成攻击力 50% 的法术伤害和 0.2 秒眩晕。',
  '- 召唤物在本体身边生成，每个来源最多同时维持 6 个，化物按受击次数计血。重生造物按 90% 物法减伤折算生命，分形在母体附近可继续召唤。冰原卫法者与御法者受推移时按最大生命的 2.5% 自损。地图不生成供暖器、束流、田地或剧场开关。鄙瘴按 3 格内持续伤害状态折算污染，大提琴家周期进入沉郁变奏，管乐家按未接敌时长蓄力，冲锋按地面接触与碰撞结算。',
  '',
  '## 资源与面板',
  '',
  '本批 ' + arrivals.length + ' 名全部有本地头像、骨骼、贴图和逐单位特效映射。最后的圣愚、Mechanist 和附属结构性原理复用下表列出的同族骨骼，其余使用自身编号。技能与头像保留变体编号。没有原表比例时采用标准 1×1，按待机动作采样测量高度和碰撞半径。小八界不普攻，Down 用于受击触发。',
  '',
  ...Object.entries(spineAlias).map(([id, model]) => '- ' + id + ' → ' + model),
  '',
  '| 阶位 | 名称 | 职能 | 生命 / 攻击 / 防御 / 法抗 | 攻隔秒 / 射程格 | 机制 | 特效 | prefab X/Y | 高度 / 半径 | 编号 |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...arrivals.map((u) => ['', rank(u.tier), u.name, u.role, [u.hp, u.atk, u.def, u.res].join(' / '),
    u.family === '2125' ? '受击触发' : u.bat + ' / ' + u.range, u.abilityText, u.fxKind,
    u.modelScale + '/' + u.modelScaleY + (original[u.id] ? '' : ' 标准'),
    u.visualHeight.toFixed(2) + ' / ' + u.bodyRadius.toFixed(2), u.id, ''].join(' | ').trim()),
];
fs.writeFileSync('.cache/rb-reports/RB-第六版编选.md', sixthReport.join('\n') + '\n');

const seventhReport = [
  '# 第七版增量编选与司霆惊蛰',
  '',
  '以下为构建后的实战面板，技能说明采用走廊适配值。原有单位保留调平面板。',
  '',
  '| 阶位 | 名称 | 职能 | 生命 / 攻击 / 防御 / 法抗 | 攻隔秒 / 射程格 | 机制 | 特效 | 编号 |',
  '|---|---|---|---|---|---|---|---|',
  ...eligible.filter((u) => u.seventh || u.id === 'rb_op_leizi2').map((u) =>
    ['', rank(u.tier), u.name, u.role, [u.hp, u.atk, u.def, u.res].join(' / '),
      u.casting ? (u.casting.interval / 10) + ' / ' + (u.range + u.casting.rangeBonus) + '（技能中）' : u.bat + ' / ' + u.range,
      u.casting ? u.casting.name + ' · ' + u.casting.hint : u.abilityText, u.fxKind, u.id, ''].join(' | ').trim()),
];
fs.writeFileSync('.cache/rb-reports/RB-第七版编选.md', seventhReport.join('\n') + '\n');

const batch = current.filter((u) => u.adapted && !sixth[u.id] && !seventh[u.id]);
const report = [
  '# RB 第五版编选接入明细',
  '',
  '按完整编号核对[调配名单](RB-调配名单.md)与[分阶校准](../../docs/TIER_CALIBRATION.md)。面板依次为生命、攻击、防御、法抗。攻隔按秒，射程和待机高度按格。数值不包含战斗中临时增益、额外生命和召唤物。',
  '',
  '## 清单和定阶',
  '',
  '原清单 281 名，取消“肇事者”试做型和果冻小子，两者之前均未开放。新增 25 名，另补完 68 名。保留清单外 20 名现役敌人。普通沼泽探照车和炮手仍在基础池的 I、II 阶，卢西恩按 III 阶抽取，使用 IV 阶校准样本。',
  '',
  '导出表与上一份清单相比，原有编号中 18 项阶位字段有变动（含 3 项补定阶），2 项职能有变动。圣堂保育员从 IV 阶突击改为 III 阶治疗，萨卡兹悖谬暴虐兵长改为 IV 阶输出。已开放单位与导出表的指定阶位和职能一致。',
  '',
  '[ASSUMED] 七名未填阶位的单位按以下定位编入。',
  '',
  '- II 阶源石畸变体α以慢速法术近战承伤。深溟喷溅者有三目标攻击，走廊中没有溟痕扩展射程。',
  '- III 阶传奇战争幽灵靠攻防两类无人机支援前线。',
  '- IV 阶锈锤战士有首次接敌保护和远程高倍率弩箭，定位与浮士德相近。',
  '- V 阶弗莱蒙特有多阶段复起与凋亡齐射。“墓碑”使 6 格内敌军攻防减半，首次接敌及之后每 12 秒刷新最大生命 100% 的屏障。荷谟伊勇士高嘲讽，自身 5 格内削防，受伤触发 5 格真伤箭雨，持续 7 秒，结束后冷却 6 秒。卡德霍行进时每 5 秒闪现最多 9 格，优先突袭 6 格内可见地面敌人。',
  '',
  '## RB 适配范围',
  '',
  '[ASSUMED] 独立关卡的道路、再部署、设备和资源没有移入走廊。狂躁爆发折算成一层麻痹。狂躁异质裂兽的转场用短暂恢复代替。放逐的黑棺缺少本地骨架和头像，弗莱蒙特以阵亡计数、短暂封印和复起回血结算。“绝对安保”试做型的助手用定点攻击效果结算。每名召唤者同时保留至多 6 名直接召唤物。',
  '',
  '数据来自本地 enemy_database、enemy_handbook_table 和各赛季 enemies 表。尺寸沿用项目的 prefab 校准规则。未收录的倍率按双轴 1 处理，实测本地 Spine 待机包围盒。特效列为 RB 基础映射，技能、治疗、变形和弹药状态可切换表现。',
];
for (const fresh of [true, false]) {
  const group = batch.filter((u) => !!newPicks[u.id] === fresh)
    .sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id, 'en'));
  report.push('', '## ' + (fresh ? '本次新增' : '此前待补') + '（' + group.length + '）', '',
    '| 阶位 | 名称 | 职能 | 生命 / 攻击 / 防御 / 法抗 | 攻隔 | 射程 | 核心机制 | 基础特效 | 待机高度 | unitId |',
    '|---|---|---|---|---|---|---|---|---|---|');
  for (const u of group) report.push(['', rank(u.tier), u.name, u.role, [u.hp, u.atk, u.def, u.res].join(' / '),
    u.bat, u.range, u.abilityText, u.fxKind, u.visualHeight.toFixed(2), u.id, ''].join(' | ').trim());
}
fs.writeFileSync('.cache/rb-reports/RB-第五版编选.md', report.join('\n') + '\n');
console.log(
  '提名待接入',
  Object.fromEntries(
    Object.entries(Object.groupBy(pending, (a) => byId.get(a.id)?.state)).map(([k, g]) => [k, g.length]),
  ),
);
const { curve, operatorHpMultiplier, operatorAtkMultiplier, healerAtkByTier, longRangeStretch } =
  valuation.balance;
const detail = [
  '# RB 分阶校准',
  '',
  '## 分支与距离衰减',
  '',
  '[ASSUMED] IV–VI 阶突击在单卡倍率后按原移速 v 增加 0.34 / (1 + (v / 0.98)⁶) 格/秒。静止角色维持原值，管理员的单卡移速覆盖优先。',
  '',
  `RB 五类元素损伤独立积累，任一达到 ${sim.elementGaugeMax} 点后清空各条，爆发期间免疫再次积累。`,
  '',
  '物理和法术命中在 ' + sim.falloff.start + ' 格内不衰减，线性递增至 ' + sim.falloff.full + ' 格。嘲讽修正叠加固有值。',
  '',
  '| 职能 | 生命倍率 | 双抗系数 | 输出倍率 | 嘲讽修正 | I 至 VI 阶远距减伤上限 |',
  '|---|---|---|---|---|---|',
  ...Object.entries(valuation.balance.roleMultipliers).map(([key, stats]) => {
    const role = key.replace(/^近战/, '');
    const pct = Array.from({ length: 6 }, (_, i) => {
      const u = { role, tier: i + 1, melee: key !== role };
      return reductionPercent(u, sim.falloff) + '%';
    });
    return '| ' + [key, ...stats.map((n) => +n.toFixed(4)), sim.branches[role].taunt, pct.join(' / ')].join(' | ') + ' |';
  }),
  '',
  '## 基础面板与技能成本',
  '',
  '入池数按实际抽取阶位统计。校准样本按原面板阶位分组。波次调阶的敌人保留原均值样本归属，使用新阶面板预算。开局随机抽取不会改变面板。生命、防御和法抗取同阶原始均值。秒伤按原表攻击除以攻击间隔计算，排除无输出的被动敌人。干员以最后精英阶段满级的基础属性参与统计。远程射程取本模式原先的普攻距离，单位为格。',
  '',
  '设某项来源值为 x，同阶均值为 m，曲线强度为 k。校准系数为 1 + k × (x − m) / (x + m)。均值为零时取 1。生命、秒伤、防御、法抗的 k 依次为 ' +
    ['hp', 'dps', 'def', 'res'].map((k) => curve[k]).join('、') +
    '。',
  '',
  `[ASSUMED] 远程普攻保留原射程的 ${curve.range * 100}%，其余取本阶射程基准。超过 5 格的部分再增加 ${longRangeStretch * 100}%。普攻和技能直接攻击一般最远 7 格，可露希尔 S3 与予愿安洁莉娜 S2 分别为 8 格与 7.5 格。纯烬艾雅法拉 S2 在攻击范围内群疗一次并提供共享元素损伤屏障。`,
  '',
  `[ASSUMED] 干员生命另乘 ${operatorHpMultiplier}，非治疗干员攻击另乘 ${operatorAtkMultiplier}。治疗攻击按 I–VI 阶独立乘 ${healerAtkByTier.join(' / ')}，无固定攻击上限。取消单目标受疗上限。单治疗倍率为 ${sim.healingCurve.soloMultiplier ?? 1}，额外增益衰减系数为 ${sim.healingCurve.bonusDecay ?? legacyHealingBonus.bonusDecay}，同阵营治疗人数系数为 ${sim.healingCurve.teamScale}，人数倍率下限为 ${sim.healingCurve.floor}。启用下限时，V、VI 阶直接治疗每名患者每轮至少 100 点，再计算减疗和缺血限制。`,
  '',
  '[ASSUMED] 碎骨按 IV 阶输出计算，技能成本除数 ' + valuation.balance.skillCost[1500] + '。以下机制倍率在取整前应用一次。',
  '',
  ...Object.entries(valuation.balance.mechanism).flatMap(([key, m]) => {
    const names = eligible.filter((u) => u.id === key ||
      (u.family === key && !valuation.balance.mechanism[u.id])).map((u) => u.name);
    if (!names.length) return [];
    const params = [];
    if (m.skillCost != null) params.push('技能成本除数 ' + m.skillCost);
    if (m.statTier != null && live.has(key)) params.push(rank(live.get(key).tier) + ' 阶入池，沿用 ' + rank(m.statTier) + ' 阶面板校准');
    if (m.hp != null) params.push('生命 ×' + m.hp);
    if (m.atk != null) params.push('攻击 ×' + m.atk);
    if (m.bat != null) params.push('攻击间隔 ×' + m.bat);
    if (m.speed != null) params.push('移速 ×' + m.speed);
    if (m.range != null) params.push('射程 ' + m.range + ' 格');
    if (m.shellRadius != null) params.push('炮击半径 ' + m.shellRadius + ' 格');
    if (m.fixedPanel) params.push('保留生命 / 攻击 / 防御 / 法抗 ' + Object.values(m.fixedPanel).join(' / '));
    if (m.maxRange != null) params.push('射程上限 ' + m.maxRange + ' 格');
    return '- ' + names.join('、') + ' ' + params.join('，');
  }),
  '',
  '[ASSUMED] 各阶统一使用基础生命阶梯。下列分阶段单位按复起比例、触发条件和保护机制折算。',
  '',
  ...Object.entries(valuation.balance.phaseHp).map(([family, ratio]) =>
    '- ' + eligible.filter((u) => u.id === family || u.family === family).map((u) => u.name).join('、') + ' 每管生命另乘 ' + ratio),
  '',
  '生命按阶位基准、倍率、职能系数及校准系数相乘，整体生命倍率为 ' + valuation.balance.hpMultiplier +
    '。攻击间隔补正在单次攻击力校准后生效。敌人按职能和技能成本分配秒伤，干员在各自技能预算上应用职能攻击调整。多发普攻平分攻击预算。防御、法抗按职能和校准系数换算后受同阶上限约束。临时状态、复活、额外伤害和群体效果另计。',
  '',
  '| 阶位 | 入池数 | 校准样本 | 原生命均值 | 原秒伤均值 | 原防御均值 | 原法抗均值 | 原射程均值 | 生命基准 | 秒伤基准 | 倍率 | 射程基准 |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|',
];
for (const [t, { size, mean }] of Object.entries(calibration.tiers)) {
  const v = valuation.tierStatTargets[t];
  detail.push(
    '| ' +
      [
        rank(t),
        tiers[t].total,
        size,
        ...['hp', 'dps', 'def', 'res', 'range'].map((k) => (size ? +mean[k].toFixed(2) : '—')),
        v.hp,
        v.dps,
        v.multiplier,
        v.rangedReach,
      ].join(' | ') +
      ' |',
  );
}
detail.push(
  '',
  '各阶近战额外获得 13% 生命、12% 防御和 10% 法抗补正，保留本阶双防上限。表中攻击为面板值，治疗和辅助的攻击可用于技能。射程仅列远程普攻，未纳入专属技能、光环、治疗、建筑和阶段切换。',
  '',
  '| 阶位 | 职能 | 单位 | 近战补正 | 生命（原→新） | 攻击 | 间隔（秒） | 防御（原→新） | 法抗（原→新） | 远程射程调整（格） |',
  '|---|---|---|---|---|---|---|---|---|---|',
);
for (const u of eligible.sort((a, b) => a.tier - b.tier || a.role.localeCompare(b.role, 'zh-CN'))) {
  const { src } = calibration.byId[u.id],
    range = src.range;
  detail.push(
    '| ' +
      [
        rank(u.tier),
        u.role,
        u.name,
        u.melee ? '是' : '—',
        src.hp + ' → ' + u.hp,
        u.atk,
        u.bat,
        src.def + ' → ' + u.def,
        src.res + ' → ' + u.res,
        range == null ? '—' : +range.toFixed(2) + ' → ' + u.range,
      ].join(' | ') +
      ' |',
  );
}
fs.writeFileSync('docs/TIER_CALIBRATION.md', detail.join('\n') + '\n');
const list = [
  '# 卫戍协议：拉锯战 · RB 敌人选编',
  '',
  '固定主基地不参与抽取。左侧蓝方为假想敌：胄（`enemy_9013_acstmk`），右侧红方为假想敌：械（`enemy_9029_acfnc`）。双方均为 2,100,000 生命，普攻与脉冲均造成真实伤害。',
  '',
  '“可用”表示已开放抽取。每局从各阶抽出部分敌人。数值与调整依据见[分阶校准](TIER_CALIBRATION.md)。在[管理控制台](../public/rb/admin.html)可查看完整图鉴和头像、提名敌人或导出名单。',
  '',
];
for (const mode of ['首领专属', '原项目技能', '原项目基础', '本体数据']) {
  const group = rows
    .filter((r) => r.state === '可用' && r.mode === mode)
    .sort((a, b) => a.tier - b.tier || a.id.localeCompare(b.id));
  list.push(
    '## ' + mode + ' · ' + group.length + ' 名',
    '',
    '| 阶位 | 职能 | 敌人 | RB 效果 | 完整 ID |',
    '|---|---|---|---|---|',
  );
  for (const r of group)
    list.push(
      '| ' + [rank(r.tier), r.role, r.name, r.battle.text || r.manner + ' · ' + r.kind, r.id].join(' | ') + ' |',
    );
  list.push('');
}
list.push(
  '## 待接入的原项目候选',
  '',
  '以下为原项目有对应代码、素材预筛通过的条目。仍需人工排查衍生物、场景依赖及重复变体。',
  '',
  '| 敌人 | 图鉴机制 | 完整 ID |',
  '|---|---|---|',
);
for (const r of rows.filter((r) => r.source && r.state === '待接入'))
  list.push('| ' + [r.name, r.abilities || r.manner + ' · ' + r.kind, r.id].join(' | ') + ' |');
fs.writeFileSync('docs/ENEMY_CATALOG.md', list.join('\n') + '\n');
console.log('敌人总数', rows.length, '原表', rows.filter((r) => r.source).length, '上版', old.size);
console.log(
  '来源',
  Object.fromEntries(
    Object.entries(
      Object.groupBy(
        rows.filter((r) => r.state === '可用'),
        (r) => r.mode,
      ),
    ).map(([k, v]) => [k, v.length]),
  ),
);
for (const key of order) console.log(key, rows.filter((r) => r.state === key).length);
