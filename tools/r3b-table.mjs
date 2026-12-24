// Build the handoff table from one fresh batch without touching project docs.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { ids, read } from './r3b-batch.mjs';
const games = [], waves = [];
// Historical hashes from PVP-三路雪球样本.csv (mid/live vs wings)
// and PVP-三路第二轮样本.csv (AI+行军 live/live), BLUE first.
const expected = {
  77: ['43b69e66', '71b3eb20', 'ca2cbd71', '50f849ca', 'af94035'],
  81: ['7b605431', '608f89cc', 'fa2acd6', '9c7f315b', '56e185dd'],
  87: ['1198ef73', '81919227', '445c4b29', '24bdc498', 'c1d3d9ac'],
  88: ['b5f98b8f', 'af4abdcd', '4eb65086', '419207f7', '47d5cb05'],
};
const rowsFor = (r, team, lane) => r.rows.filter(g => g.team === team && g.lane === lane);
const longest = list => {
  let best = 0, run = 0, prev = -1;
  for (const g of list) {
    run = g.status === 'cut' ? (g.t === prev + 400 ? run + 1 : 1) : 0;
    best = Math.max(best, run);
    prev = g.t;
  }
  return best;
};
const count = (list, tag) => list.filter(g => g.status === tag).length;
const stage = (s, tick) => tick ? [s.post, s.statue].map(t => t && tick >= t ? '倒' : '在').join('') : '';
const first = list => list.filter(Boolean).sort((a, b) => a - b)[0];
let historical = 0, pairs = 0;
for (const id of ids) {
  const r = read(id);
  const { seed, side, plan, start, rule, rival, tick, hash, winner, stats, decisions } = r;
  assert.equal(id, [seed, side, plan, start, rule, rival].join('-'));
  const other = side === 'BLUE' ? 'RED' : 'BLUE';
  const s = stats[side], a = stats[other];
  const mid = rowsFor(r, side, 'mid');
  assert.equal(mid.length, s.orders.length);
  assert.equal(longest(mid), s.longest);
  const decision = decisions.find(d => d.t === start - 20);
  assert(decision && decision.confirmed < decision.t);
  if (rule === 'base' && start === 200) {
    const key = rival === 'live' ? 4 : (plan === 'mid' ? 0 : 2) + Number(side === 'RED');
    assert.equal(hash, expected[seed][key], id);
    historical++;
  }
  if (rule === 'focus') {
    const b = read(id.replace('-focus-', '-base-'));
    assert.deepEqual(b.decisions[0], decisions[0]);
    for (const team of [side, other]) assert.equal(stats[team].options[2], stats[team].focus);
    pairs++;
  }
  if (start > 200) {
    const b = read([seed, side, 'mid', 200, 'base', rival].join('-'));
    assert.deepEqual(decisions.slice(0, (start - 200) / 400 + 1), b.decisions.filter(d => d.t < start));
    assert(s.orders.slice(0, (start - 200) / 400).every(x => x === 'mm'));
  }
  const cuts = mid.filter(g => g.status === 'cut');
  if (id === '88-BLUE-mid-200-base-wings') {
    const total = fn => cuts.reduce((n, g) => n + fn(g), 0);
    assert.deepEqual([total(g => g.n), total(g => g.kills.n), total(g => g.kills.s)], [353, 168, 185]);
    assert.deepEqual([total(g => g.before), total(g => g.after)], [26800, 649842]);
    assert.equal(cuts.filter(g => g.after && !g.before).length, 19);
  }
  const common = { 局号: id, 种子: seed, 观察方: side, 策略: plan, 对手: rival, 规则: rule, 起波: start };
  const streaks = team => ['north', 'mid', 'south'].map(lane => longest(rowsFor(r, team, lane))).join('/');
  const startWaves = mid.filter(g => g.t >= start && g.status !== 'short');
  games.push({
    类别: '局', ...common, 下令: start - 20, 锁定: start - 15, 上波敌主攻: decision.last,
    矿况: decision.mines, 富矿: decision.rich, 已确认至: decision.confirmed, 两席抽数: decision.draws.join('/'),
    最长连截: s.longest, 最长段末波: s.end, 中路受截: cuts.length, 仅像前: cuts.filter(g => g.before && !g.after).length,
    跨倒像: cuts.filter(g => g.before && g.after).length, 仅像后: cuts.filter(g => !g.before && g.after).length,
    无侧扣血: cuts.filter(g => !g.before && !g.after).length,
    未出无侧起手: count(mid, 'fail'), 未选中路: s.orders.filter(x => !x.includes('m')).length,
    未派中地面: count(mid, 'none'), 中路短窗: count(mid, 'short'),
    中路待定: count(mid, 'open'), 中路通过: count(mid, 'pass'), 我北中南连截: streaks(side), 敌北中南连截: streaks(other),
    起波后出线: s.gate, 起波后中圈: s.zone, 连截后出线: s.gateAfter, 连截后中圈: s.zoneAfter,
    自7800出线: s.gate7800, 自7800中圈: s.zone7800, 起波后完整达圈波: startWaves.filter(g => g.zone).length,
    北矿40: s.paid[0], 南矿40: s.paid[1], 首矿40: s.mines40, 敌首矿40: a.mines40,
    我哨倒: s.post, 敌哨倒: a.post, 我像倒: s.statue, 敌像倒: a.statue, 首倒像: first([s.statue, a.statue]),
    我核首伤: s.core, 敌核首伤: a.core, 我核损: s.damage, 敌核损: a.damage,
    我选像: s.options?.join('/'), 敌选像: a.options?.join('/'), 我召唤: s.summons.join(' '), 敌召唤: a.summons.join(' '),
    胜方: winner, 胜因: tick < 16800 || Math.max(s.damage, a.damage) === 1400000 ? '击破' :
      winner === 'DRAW' ? '到时同血' : '到时余血', 终帧: tick, 哈希: hash,
    受截波帧: s.cuts.join(' '), 我指令: s.orders.join(' '), 敌指令: a.orders.join(' '),
  });
  for (const g of r.rows) {
    if (g.team !== side) continue;
    assert.equal(g.n, Object.values(g.kills).reduce((n, x) => n + x, 0));
    assert.equal(g.north + g.south, g.before + g.after);
    const d = decisions.find(v => v.t === g.t - 20);
    const last = g.ends.toSorted((u, v) => Number(v.split('/')[1]) - Number(u.split('/')[1]))[0];
    waves.push({
      类别: '波', ...common, 下令: d.t, 锁定: d.t + 5, 上波敌主攻: d.last, 矿况: d.mines, 富矿: d.rich,
      已确认至: d.confirmed, 两席抽数: d.draws.join('/'), 我指令: s.orders[(g.t - 200) / 400],
      敌指令: a.orders[(g.t - 200) / 400], 帧: g.t, 路: g.lane, 地面: g.n, 状态: g.status,
      出发哨像: stage(s, g.t), 接战哨像: stage(s, Number(g.contact?.split('@')[0])),
      首交火: g.contact, 首常规受瞄: g.fire, 首次失血: g.hit, 首侧击: g.flank, 侧起手数: g.shots,
      像前侧伤: g.before, 像后侧伤: g.after, 北伤: g.north, 南伤: g.south,
      击杀归属: Object.entries(g.kills).map(([k, n]) => k + '=' + n).join(' '),
      最后本体: last, 最远进度: g.max?.toFixed(2), 出线: g.gate, 圈资格: g.zone,
      敌挡: g.enemy, 友挡: g.ally, 地形: g.edge, 首敌挡: g.block, 逆追: g.back, 遭逆追: g.pursued, 首遭逆追: g.turn,
      驻防快照数: g.posts, 新驻军: g.guards.join(' '),
    });
  }
}
assert.equal(historical, 20);
assert.equal(pairs, 20);
const sweep = games.filter(g => g.种子 === 88 && g.观察方 === 'BLUE' && g.策略 === 'one');
assert.equal(sweep.length, 38);
assert.equal(Math.max(...sweep.filter(g => g.胜方 === 'BLUE').map(g => g.下令)), 5780);
assert.equal(Math.max(...sweep.filter(g => g.起波后中圈).map(g => g.下令)), 8180);
const table = [...games, ...waves];
const headers = [...new Set(table.flatMap(Object.keys))];
const escape = v => /[",\r\n]/.test(String(v)) ? '"' + String(v).replaceAll('"', '""') + '"' : v ?? '';
writeFileSync('PVP-三路出口复核.csv', [headers.join(','), ...table.map(row =>
  headers.map(k => escape(row[k])).join(','))].join('\n') + '\n');
console.log({ games: games.length, waves: waves.length, historical, pairs });
