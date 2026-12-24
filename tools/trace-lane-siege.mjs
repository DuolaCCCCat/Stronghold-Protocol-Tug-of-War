// Node 24, run inside the frozen three-lane-r3-A copy only.
// [ASSUMED] Pair light.off under identical opening policies and native bot actions.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const self = fileURLToPath(import.meta.url);
assert.equal(process.versions.node.split('.')[0], '24');
assert.equal(self, resolve('tools/trace-lane-siege.mjs'));
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
assert.equal(sha('r3-sha256.txt'), '8caede675ab166049f0920166ef618841088c6c9671b603f806012168c526b05');
const refs = [[85, 8, 'f36f2cd2'], [77, 8, 'af94035'], [84, 8, 'f2f81762'], [84, 11, '7d9d327f']];
const sides = ['BLUE', 'RED'];
const [cmd = 'all', group, id, rate, mode] = process.argv.slice(2);

if (cmd !== 'run') {
  for (const line of readFileSync('r3-sha256.txt', 'utf8').trim().split(/\r?\n/)) {
    const [hash, name] = line.split('  ');
    assert.equal(sha(name), hash, name);
  }
  assert(['all', 'light', 'plain', 'trace', 'pressure', 'merge'].includes(cmd));
  const jobs = [];
  for (const [seed, ticks] of refs) {
    for (const key of ['plain', 'trace']) {
      if (cmd === key || cmd === 'all') jobs.push(['old', seed, ticks, key]);
    }
  }
  if (['all', 'light', 'pressure'].includes(cmd)) {
    for (const team of cmd === 'pressure' ? sides : ['live', ...sides]) {
      for (const seed of team === 'live' ? [77, 81, 84, 85, 89, 90, 91, 92] : [77, 88]) {
        for (const ticks of [8, 11]) jobs.push([team, seed, ticks, 'loss']);
      }
    }
  }
  let next = 0;
  const results = [];
  async function worker() {
    while (next < jobs.length) {
      const i = next++;
      const { stdout } = await promisify(execFile)(process.execPath, [self, 'run', ...jobs[i]], { maxBuffer: 32e6 });
      results[i] = JSON.parse(stdout);
      console.error(...jobs[i], results[i].row.hash);
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  if (cmd === 'merge') {
    const load = key => JSON.parse(readFileSync('r3a-' + key + '.json', 'utf8'));
    const light = load('light');
    const pressure = light.filter(x => sides.includes(x.row.plan));
    const complete = pressure.every(x => x.row.stats.every(a => Number.isFinite(a.openMine)));
    results.push(...load('plain'), ...load('trace'), ...light.filter(x => x.row.plan === 'live'),
      ...(complete ? pressure : load('pressure')));
  }
  if (cmd !== 'merge') writeFileSync('r3a-' + cmd + '.json', JSON.stringify(results));
  if (cmd === 'all' || cmd === 'merge') exportCsv(results);
} else {
  await run(group, Number(id), Number(rate), mode);
}

async function run(plan, seed, ticks, watch) {
  const old = plan === 'old';
  const pressure = sides.includes(plan);
  assert([8, 11].includes(ticks) && (old || pressure || plan === 'live'));
  const flags = new Set();
  let trace;
  if (watch === 'trace') trace = (await import('./r3a-observe.mjs')).observer(seed, ticks);
  if (watch !== 'plain') registerHooks({
    load(url, context, nextLoad) {
      const mod = nextLoad(url, context);
      if (!url.includes('/server/sim_rb/')) return mod;
      let src = mod.source.toString();
      const file = url.split('/').at(-1);
      function insert(marker, patch, replace = false) {
        assert.equal(src.split(marker).length, 2, file + ' ' + marker);
        src = src.replace(marker, replace ? patch : patch + '\n' + marker);
        flags.add(file);
      }
      if (file === 'combatStats.js') insert('if (target.golem && target.siegeStats) {',
        'globalThis.r3loss(target, credit, source, lost, type);');
      trace?.instrument(file, insert);
      return { ...mod, source: src };
    },
  });
  const { createBounty } = await import('./probe-lane-bounty.mjs');
  const { library } = await import('../server/match_rb/library.js');
  const { WaveSyncHost } = await import('../server/match_rb/WaveSyncHost.js');
  const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
  const { teamPlan } = await import('../server/match_rb/laneStrategy.js');
  const { RB_MSG: M } = await import('../shared/rb_protocol.js');
  const { THREE_LANE, richAt, rate20, MINES } = await import('../shared/rb_threeLane.js');
  const { c, units } = library.get();
  const slots = [0, 1, 3, 4];
  const h = new WaveSyncHost(c, units, seed);
  h.teamLimit = 2;
  h.variant = THREE_LANE;
  for (const slot of slots) h.seats[slot] = { ws: { readyState: 1, send() {} } };
  h.start(0);
  assert.deepEqual([h.c.lanes.limit, h.c.spawning.turnIntervalSec, h.c.golem.id, rate20(1)],
    [16800, 40, 'enemy_1092_mdgint', 8]);
  // Observe the final per-player deposits below the existing differential.
  const credit = h.credit.bind(h);
  const paid = Array(6).fill(0);
  const prices = new Set();
  const cut = Number(!old);
  h.credit = (p, n) => {
    if (n && n < 4) {
      assert([2 - cut, 3 - cut].includes(n));
      prices.add(n);
      paid[p.slot] += n;
    } else if (n) assert.equal(n, rate20(h.tick) + cut);
    return credit(p, n);
  };
  const economy = old ? null : createBounty('light.off');
  economy?.install(h);
  const w = new RbWorld(h.c, h.pool);
  const buildings = kind => sides.map(side => w.all.find(u => u.side === side && u.kind === kind));
  const core = buildings('boss'), statue = buildings('statue');
  for (const u of core) {
    assert.deepEqual([u.hp, u.atk, u.range, u.trueSightRadiusTiles, u.atkIntervalSec, u.interval],
      [1400000, 1500, 10, 10, 0.8, 8]);
    if (ticks === 11) {
      u.atkIntervalSec = 1.1;
      u.interval = 11;
    }
  }
  const stats = sides.map(() => ({
    shots: 0, exact: 0, short: 0, min: null, fireLoss: 0, fireLethal: 0,
    down: null, hit: null, idle: null, dry: 0, spans: 0, army: 0, giant: 0,
    other: 0, scans: 0, double: 0, orders: [], mine: 0,
  }));
  const index = u => Number(u.side === 'RED');
  globalThis.r3loss = (v, credit, src, lost, type) => {
    if (v.kind === 'boss') {
      const a = stats[index(v)];
      a[credit.golem ? 'giant' : credit.ownerId ? 'army' : 'other'] += lost;
    }
    if ((credit.kind || credit.structureKind) === 'boss') {
      const a = stats[index(credit)];
      a.fireLoss += lost;
      if (v.hp <= 0) a.fireLethal++;
    }
    trace?.loss(v, credit, src, lost, type);
  };
  if (pressure) {
    // probe-lane-pressure pivot / answer, only replace the plan's two lanes.
    const decide = h.botLane.bind(h);
    h.botLane = p => {
      if (h.next - h.tick === 20 && h.lanePlans?.[p.side]?.tick !== h.tick) {
        const pivot = h.next > 3600;
        const rich = richAt(seed, Math.max(900, h.next + 350));
        const center = ['mid', 'mid'];
        const lanes = p.side === plan ? (pivot ? center : MINES) : (pivot ? ['mid', rich] : center);
        const policy = teamPlan(h, p.side);
        for (const q of h.players) if (q?.side === p.side) policy.orders[q.slot] = lanes[q.slot % 3];
        h.lanePlans ??= {};
        h.lanePlans[p.side] = policy;
      }
      return decide(p);
    };
  }
  const wave = h.laneWave.bind(h);
  h.laneWave = t => {
    if (t % 10 === 0) for (const slot of slots) h.bot(h.players[slot]);
    wave(t);
  };
  trace?.start(w, core, flags);
  const last = [0, 0], prev = [1400000, 1400000], gap = [0, 0], wet = [false, false];
  let sent = 0, read = 0;
  while (!h.winner && h.tick < h.c.lanes.limit) {
    h.step();
    while (sent < h.history.length) {
      const msg = h.history[sent++];
      if (msg.action === 'scan') stats[index(msg)].scans++;
      w.enqueue(msg);
    }
    w.stepTick();
    const t = w.tick;
    trace?.frame();
    for (const [i, a] of stats.entries()) {
      const u = core[i];
      if (w.wave) {
        const seats = h.history.findLast(m => m.spawnTick === t).seats;
        a.orders.push(seats.filter(s => s.side === u.side).map(s => s.lane[0]).join(''));
      }
      if (u.shot === t) {
        if (last[i]) {
          const dt = t - last[i];
          a.min = Math.min(a.min ?? dt, dt);
          if (dt === ticks) a.exact++;
          if (dt < ticks) a.short++;
        }
        last[i] = t;
        a.shots++;
      }
      const mines = MINES.filter(l => w.lanes[l].owner === u.side && !w.lanes[l].paused);
      if (mines.length === 2) a.double++;
      for (const l of mines) a.mine += (l === w.lanes.rich ? 3 : 2) - cut;
      if (pressure && t === 3800) {
        a.openMine = a.mine / 20;
        a.openDouble = a.double;
      }
      if (statue[i].hp <= 0) a.down ??= t;
      if (a.down) {
        if (w.wave || a.down === t) {
          a.spans++;
          a.dry++;
          wet[i] = false;
        }
        if (u.hp < prev[i]) {
          a.hit ??= t;
          gap[i] = 0;
          if (!wet[i]) a.dry--;
          wet[i] = true;
        } else gap[i]++;
        a.idle = Math.max(a.idle ?? 0, gap[i]);
      }
      prev[i] = u.hp;
    }
    while (read < w.events.length) {
      const e = w.events[read++];
      if (e.event === 'LANE_INTERVAL') for (const slot of slots)
        h.report(slot, { type: M.C2S_BATTLE_MILESTONE, matchId: h.matchId, ...e });
    }
  }
  assert.equal(h.ledger.through, w.tick);
  const row = { plan, seed, ticks, watch, end: w.tick, winner: h.winner, hash: w.computeHash(), stats };
  if (old) assert.equal(row.hash, refs.find(([s, t]) => s === seed && t === ticks)[2]);
  if (economy) {
    assert.deepEqual(economy.inspect().paid, [0, 0]);
    assert.deepEqual(economy.inspect().total, stats.map(a => a.mine / 20));
    assert.deepEqual([...prices].sort(), [1, 2]);
  }
  for (const [i, a] of stats.entries()) {
    for (const slot of [3 * i, 3 * i + 1]) assert.equal(paid[slot], a.mine);
    a.mine /= 20;
    a.loss = 1400000 - Math.max(core[i].hp, 0);
    if (watch !== 'plain') assert.equal(a.loss, a.army + a.giant + a.other);
    if (pressure) {
      const pivot = plan === sides[i];
      assert(a.orders.slice(0, 9).every(v => v === (pivot ? 'ns' : 'mm')));
      assert(a.orders.slice(9).every(v => pivot ? v === 'mm' : /^m[ns]$/.test(v)));
    }
  }
  console.log(JSON.stringify({ row, detail: trace?.finish() }));
}

// Identical CSV order for one-shot and staged runs. One row per attack direction.
function exportCsv(results) {
  assert.equal(results.length, 32);
  const plain = results.filter(x => x.row.watch === 'plain');
  const rows = [];
  const seen = new Set();
  for (const { row: r, detail } of results) {
    if (r.watch === 'plain') continue;
    const { plan, seed, ticks, stats, winner, end, hash } = r;
    const key = [plan, seed, ticks].join('/');
    assert(!seen.has(key));
    seen.add(key);
    const old = plan === 'old';
    const pressure = sides.includes(plan);
    const control = plain.find(x => x.row.seed === seed && x.row.ticks === ticks)?.row;
    if (old) {
      const strip = ({ army, giant, other, fireLoss, fireLethal, ...rest }) => rest;
      assert.deepEqual([hash, end, winner, stats.map(strip)],
        [control.hash, control.end, control.winner, control.stats.map(strip)]);
    }
    const finish = winner === 'DRAW' ? '同血平局' : end < 16800 ? '提前击破' : '到时判胜';
    if (end < 16800) assert(stats.some(s => s.loss === 1400000));
    for (const [i, attacker] of stats.entries()) {
      const defender = stats[1 - i];
      const focus = detail?.side === sides[i] ? detail : null;
      const audit = focus?.actions.filter(a => a.audit);
      const starts = focus?.actions.filter(a => a.target === 'boss');
      const parts = starts?.flatMap(a => a.parts.flatMap(p => p.children ?? [p]));
      assert.equal(defender.short, 0);
      assert.equal(defender.other, 0);
      assert.equal(defender.loss, defender.army + defender.giant);
      if (pressure) assert(Number.isFinite(attacker.openMine));
      rows.push({
        组别: old ? '原经济复核' : pressure ? '双边转中' : seed >= 89 ? '原生未筛' : '原生诊断',
        种子: seed, 双边开局方: pressure ? plan : '', 进攻方: sides[i], 防守方: sides[1 - i],
        经济: old ? 'full.off' : 'light.off', 间隔秒: ticks / 10, 技能: '原生AI含扫描',
        终局帧: end, 哈希: hash, 无探针哈希: old ? control.hash : '', 胜方: winner, 结局: finish,
        蓝核心损血: stats[0].loss, 红核心损血: stats[1].loss,
        敌雕像倒下帧: defender.down, 拆像后首伤帧: defender.hit,
        拆像到首伤秒: defender.hit ? (defender.hit - defender.down) / 10 : null,
        最长无伤帧: defender.idle, 拆像后区间: defender.spans, 无伤区间: defender.dry,
        兵团伤核心: defender.army, 巨像伤核心: defender.giant,
        敌核心出手: defender.shots, 最短间隔帧: defender.min, 恰为设定间隔次数: defender.exact,
        敌核心有效输出: defender.fireLoss, 敌核心致命命中: defender.fireLethal,
        攻方扫描: attacker.scans, 攻方每席矿收: attacker.mine, 攻方双矿产出帧: attacker.double,
        压力组至3800帧每席矿收: attacker.openMine, 压力组至3800帧双矿产出帧: attacker.openDouble,
        攻方逐波选路: attacker.orders.join(' '),
        观察首帧: focus?.from, 观察末帧: focus?.to, 过像主攻及巨像数: focus?.units.length,
        执行核心距离检查数: focus?.units.filter(u => u.tested).length,
        核心合法单位数: focus?.units.filter(u => u.legal).length,
        选过核心单位数: focus?.units.filter(u => u.chosen).length,
        旧主攻出手: audit?.length, 其中治疗: audit?.filter(a => a.target === 'heal').length,
        其中瞄准主力: audit?.filter(a => a.target === 'main').length,
        其中瞄准召唤: audit?.filter(a => a.target === 'minion').length,
        其中瞄准核心: audit?.filter(a => a.target === 'boss').length,
        含巨像对核起手: starts?.length, 对核分段: parts?.length,
        对核发出段: parts?.filter(p => p.launch).length, 对核窗内落地段: parts?.filter(p => p.hit <= focus.to).length,
        窗内核心有效扣血次数: focus?.damage.length, 窗内核心损血: focus?.damage.reduce((n, x) => n + x[3], 0),
      });
    }
  }
  assert.equal(rows.length, 56);
  const csv = [Object.keys(rows[0]), ...rows.map(Object.values)]
    .map(row => row.map(v => {
      const s = String(v ?? '');
      assert(!/[,\r\n"]/.test(s));
      return s;
    }).join(',')).join('\r\n');
  writeFileSync('PVP-三路攻城归因.csv', csv + '\r\n');
}
