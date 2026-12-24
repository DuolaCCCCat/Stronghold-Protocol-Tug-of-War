import { t, N_ } from '../../shared/i18n.js';
import { seatName, seatFace, unitFace } from '../../shared/rb_profile.js';
import { CORE_MODELS, wavesSpawned } from '../../shared/rb_rules.js';
import { recruitName } from '../../shared/rb_recruits.js';
import { roomMode } from './roomMode.js';
import { ranks } from './records.js';

export const channels = [
  ['PHYSICAL', N_('物理'), 'phys'], ['ARTS', N_('法术'), 'arts'],
  ['TRUE', N_('真实'), 'true'], ['ELEMENT', N_('元素'), 'elem'],
];
export const number = (value) => Math.round(value).toLocaleString('en-US');
export const percent = (amount, total) => ((total ? amount / total : 0) * 100).toFixed(1) + '%';
export const tierName = (tier) => ranks[tier - 1]?.[1] || '—';
const sum = (rows) => rows.reduce((n, r) => n + r.damage, 0);

function metrics(rows, seconds) {
  const types = { PHYSICAL: 0, ARTS: 0, TRUE: 0, ELEMENT: 0 };
  const total = { damage: 0, healing: 0, bossDamage: 0, taken: 0, summonTaken: 0, types, takenTypes: { ...types } };
  for (const r of rows) {
    total.damage += r.damage;
    total.healing += r.healing;
    total.bossDamage += r.bossDamage;
    total.taken += r.taken ?? 0;
    total.summonTaken += r.summonTaken ?? 0;
    for (const [type] of channels) {
      total.types[type] += r.types[type];
      total.takenTypes[type] += r.takenTypes?.[type] ?? 0;
    }
  }
  total.dtps = (total.taken / seconds).toFixed(1);
  total.dps = (total.damage / seconds).toFixed(1);
  total.hps = (total.healing / seconds).toFixed(1);
  return total;
}

// The host starts simulating only at cutover. Replace the predicted finale
// with the authoritative one exactly once, including on reconnect.
export function settlementData(g) {
  const { stats, defs } = g.world;
  const { tick, winner } = g.settlement;
  const seconds = Math.max(1, tick) / g.c.sim.tickRateHz;
  const finale = g.finalStats;
  const sources = finale ? [...stats.regular, ...g.finalStats] : stats.kills?.[tick] ?? stats.snapshot();
  const start = g.world.finale?.start ?? g.c.finale.startSec * g.c.sim.tickRateHz;
  const finalSeconds = Math.max(1, tick - start + 1) / g.c.sim.tickRateHz;
  const finalRows = finale || stats.waveKills?.[tick] || stats.snapshot(true);
  const finalLabel = finale ? t('决战伤害') : t('末波伤害');
  const players = g.participants.filter(Boolean).map((p) => {
    const commander = p.commander || g.players?.[p.slot]?.commander;
    const rows = sources.filter((r) => r.ownerId === p.id);
    const totals = metrics(rows, seconds);
    const last = finalRows.find((r) => r.ownerId === p.id);
    const lastByUnit = new Map(last?.units.map((r) => [r.unitId, r]));
    const raw = rows.flatMap((r) => r.units);
    const ids = new Set([...p.units, ...raw.map((r) => r.unitId)]);
    const units = Array.from(ids, (id) => ({
      id, face: defs[id] ? unitFace(defs[id]) : seatFace(p),
      name: id === 'commander' ? t('指挥官技能') : defs[id] ? recruitName(defs[id]) : id, tier: defs[id]?.tier || 0,
      finalDamage: lastByUnit.get(id)?.damage ?? 0,
      finale: finale && lastByUnit.has(id) ? metrics([lastByUnit.get(id)], finalSeconds) : null,
      ...metrics(raw.filter((r) => r.unitId === id), seconds),
    })).sort((a, b) => b.damage - a.damage || b.healing - a.healing);
    const top = units.reduce((best, u) => !best || u.tier > best.tier ? u : best, null);
    const won = p.side === winner;
    return { ...p, commander, ...totals, finale: finale ? metrics(last ? [last] : [], finalSeconds) : null,
      finalDamage: last?.damage ?? 0, name: seatName(p), units, top, won,
      delta: p.isBot ? '—' : won ? '+1' : '0', self: p.slot === g.slot };
  });
  const teams = ['BLUE', 'RED'].map((side) => {
    const members = players.filter((p) => p.side === side);
    const damage = sum(members);
    // [ASSUMED] Highest effective damage, then seat order. No bonus trophies.
    const best = members.reduce((a, b) => !a || b.damage > a.damage ? b : a, null);
    if (best) best.badge = best.won ? 'MVP' : 'SVP';
    for (const p of members) {
      p.share = percent(p.damage, damage);
    }
    const finalDamage = members.reduce((n, p) => n + p.finalDamage, 0);
    return { side, damage, finalDamage, members, label: side === 'BLUE' ? t('蓝方阵营') : t('红方阵营') };
  });
  const me = players.find((p) => p.self);
  const base = t(CORE_MODELS[winner === 'BLUE' ? 'RED' : 'BLUE'].name);
  const draw = winner === 'DRAW';
  const limit = tick === g.c.lanes?.limit;
  const condition = limit ? t('到时比较核心生命') : draw ? t('双方核心同时失守') : finale ? t('决战分胜负') : me.won ? t('{name} 击破', { name: base }) : t('{name} 失守', { name: base });
  const mode = roomMode(g.c.rules);
  const wave = wavesSpawned(g.c, Math.min(tick, g.c.finale.startSec * g.c.sim.tickRateHz - 1));
  const duration = [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((n) => String(n).padStart(2, '0')).join(':');
  const peakDamage = Math.max(0, ...players.map((p) => p.damage));
  return { players, teams, peakDamage, finalLabel, total: sum(teams), me, mode, duration, wave: t('第 {n} 波', { n: wave }),
    condition, draw, result: draw ? t('平局') : me.won ? t('作战胜利') : limit ? t('失败') : t('防线失守') };
}

export function battleReport({ mode, result, duration, wave, condition, teams, me, finalLabel }) {
  return [
    [t('卫戍协议：拉锯战'), mode, duration, wave].join(' · '),
    [result, condition, t('奖杯变动') + ' ' + me.delta].join(' · '),
    teams.map((a) => a.label + ' ' + number(a.damage)).join('  vs  '),
    finalLabel + ' · ' + teams.map((a) => a.label + ' ' + number(a.finalDamage)).join('  vs  '),
    [me.name, t('总伤害') + ' ' + number(me.damage), me.share, finalLabel + ' ' + number(me.finalDamage), t('总治疗') + ' ' + number(me.healing),
      t('对 BOSS') + ' ' + number(me.bossDamage)].join(' · '),
  ].join('\n');
}
