// Node 24. Frozen B baseline by default. Append --integrated for the current light economy.
// node tools/trace-lane-exit.mjs 88 BLUE mid 200 base wings
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
const integrated = process.argv.at(-1) === '--integrated';
if (integrated) process.argv.pop();
const frozen = existsSync(new URL('../r3-sha256.txt', import.meta.url));
assert.equal(frozen, !integrated, 'Use the B snapshot for historical runs, or --integrated at project root');
const [seedText = '88', side = 'BLUE', plan = 'mid', startText = '200',
  rule = 'base', rival = 'wings'] = process.argv.slice(2);
const seed = Number(seedText), start = Number(startText);
assert(['mid', 'one', 'post', 'clear', 'live', 'north', 'south'].includes(plan));
assert(['base', 'focus'].includes(rule) && ['live', 'wings'].includes(rival));
assert(['BLUE', 'RED'].includes(side) && start % 400 === 200 && start <= 16600);
const sign = u => u.side === 'BLUE' ? 1 : -1;
const progress = u => sign(u) * u.x;
const xy = u => u.x.toFixed(2) + '/' + u.y.toFixed(2);
const wing = u => u.task === 'main' && (u.lane === 'north' || u.lane === 'south');
const label = u => u.kind || (u.golem ? 'giant' : u.lane ? u.lane[0] + (u.task === 'main' ? '' : ':' + u.task) : '?');
const who = u => [label(u), u.unitId || u.structureKind || '-', u.id ?? '-', u.deployed ?? '-'].join('/');
const groups = new Map(), records = new Map(), sources = new WeakMap(), decisions = [];
const focus = { BLUE: 0, RED: 0 };
const options = { BLUE: [0, 0, 0], RED: [0, 0, 0] };
const group = u => groups.get(u.deployed + u.side + u.lane);
const stamp = u => w.tick + '@' + xy(u);
function contact(r, foe, event) {
  r.g.contact ??= stamp(r.u) + '/' + event + '/' + who(foe);
}
globalThis.r3b = {
  option(u, already, close) {
    options[u.side][already ? 0 : close ? 1 : 2]++;
  },
  deploy(all, offset) {
    for (let i = offset; i < all.length; i++) {
      const u = all[i];
      sources.set(u.outputLedger, u);
      if (u.minion || u.extra || u.air) continue;
      const g = group(u);
      if (!g) continue;
      const r = { g, u, last: 0 };
      records.set(u, r);
      (u.task === 'guard' ? g.guards : g.main).push(r);
    }
  },
  loss(v, credit, amount) {
    const u = sources.get(credit.outputLedger) ?? credit;
    const r = records.get(v), a = records.get(u);
    if (a && a.u.task === 'main') contact(a, v, 'out');
    if (!r || v.task !== 'main') return;
    contact(r, u, 'in');
    const g = r.g;
    g.hit ??= stamp(v) + '/' + who(u);
    if (wing(u)) {
      g[u.lane] += amount;
      if (build[v.side].statue.hp > 0) g.before += amount;
      else g.after += amount;
    }
    if (v.hp <= 0) r.kill = { t: w.tick, by: who(u), lane: label(u) };
  },
  shot(u, v) {
    const a = records.get(u), r = records.get(v);
    if (a && u.task === 'main') contact(a, v, 'fire');
    if (!r || v.task !== 'main') return;
    contact(r, u, 'target');
    r.g.fire ??= stamp(v) + '/' + who(u);
  },
  block(u, v) {
    const a = records.get(u);
    if (!a || u.task !== 'main') return;
    a.g[v ? v.side === u.side ? 'ally' : 'enemy' : 'edge']++;
    if (v && v.side !== u.side) a.g.block ??= stamp(u) + '/' + who(v);
  },
  chase(u, v) {
    if (u.task !== 'main' || !v || v.side === u.side || (v.x - u.x) * sign(u) >= -0.1) return;
    const a = records.get(u), r = records.get(v);
    if (a) a.g.back++;
    if (r && wing(u) && v.task === 'main') {
      r.g.pursued++;
      r.g.turn ??= stamp(u) + '/' + who(u);
    }
  },
  prefer(u, v, reach) {
    assert(v.side !== u.side && v.kind === 'statue' && v.hp > 0 && wing(u));
    assert((v.x - u.x) ** 2 + (v.y - u.y) ** 2 <= reach ** 2);
    focus[u.side]++;
  },
};

// Only the in-memory combat module sees this candidate. Leave engagement,
// targetReach, special casts, windups, damage and collision in engine hands.
registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (!/\/server\/sim_rb\/(combatSystem|laneMarch|combatStats|collision)\.js$/.test(url)) return mod;
    let source = mod.source.toString().replaceAll('\r\n', '\n');
    function inject(key, value) {
      assert.equal(source.split(key).length, 2, key);
      source = source.replace(key, value);
    }
    if (url.endsWith('/combatSystem.js')) {
      inject('u.targetId = first.id;\n    u.healTargets', 'u.targetId = first.id;\n    globalThis.r3b.shot(u, first);\n    u.healTargets');
      if (rule === 'focus') {
        // [ASSUMED] On the enemy deck at or beyond the shared junction.
        inject('let first,\n      blocker,', `const merged = u.task === 'main' && !u.minion && !u.extra &&
      (u.lane === 'north' || u.lane === 'south') && Math.abs(u.y) <= 5 - u.radius &&
      u.x * (u.side === 'BLUE' ? 1 : -1) >= 20;
    let statue, close = false;
    let first,
      blocker,`);
        inject('if (candidates) candidates.push(v);', `if (merged) {
        if (v.kind === 'statue' && !v.invulnerable && !v.engineImmune && v.visible) statue = v;
        if (!v.kind && (groundContact(u, v, false) || d <= square(u.radius + v.radius + 0.32))) close = true;
      }
      if (candidates) candidates.push(v);`);
        inject('if (blocker) first = blocker;', `if (statue) globalThis.r3b.option(u, first === statue, close || blocker);
    if (statue && !close && !blocker && first !== statue) {
      globalThis.r3b.prefer(u, statue, targetReach(u, reach, statue));
      first = statue;
    }
    if (blocker) first = blocker;`);
      }
    } else if (url.endsWith('/laneMarch.js')) {
      inject('placeFormation(w, start);', 'placeFormation(w, start); globalThis.r3b.deploy(w.all, start);');
      inject('if (follow) {', 'if (follow) { globalThis.r3b.chase(u, goal);');
    } else if (url.endsWith('/combatStats.js')) {
      inject('// A projectile or summon', 'globalThis.r3b.loss(target, credit, lost);\n  // A projectile or summon');
    } else {
      inject('const v = space.blocker;\n  // Recover', 'const v = space.blocker; globalThis.r3b.block(u, v);\n  // Recover');
    }
    return { ...mod, source };
  },
});
const { library } = await import('../server/match_rb/library.js');
const { WaveSyncHost } = await import('../server/match_rb/WaveSyncHost.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { teamPlan, reserveFront } = await import('../server/match_rb/laneStrategy.js');
const { RB_MSG: M } = await import('../shared/rb_protocol.js');
const { THREE_LANE, richAt, MINES, ROADS } = await import('../shared/rb_threeLane.js');
const { atMine } = await import('../server/sim_rb/laneMarch.js');
const { c, units } = library.get();
const slots = [0, 1, 3, 4], teams = ['BLUE', 'RED'];
const h = new WaveSyncHost(c, units, seed);
h.variant = THREE_LANE;
h.teamLimit = 2;
for (const slot of slots) h.seats[slot] = { ws: { readyState: 1, send() {} } };
h.start(0);
if (integrated) assert.deepEqual([h.c.lanes.economyVersion, h.c.structuresBlue.boss.atkIntervalSec,
  h.c.economy.baseIncome, h.c.golem.id, rule], [2, 0.8, 4.5, 'enemy_1092_mdgint', 'base']);
const w = new RbWorld(h.c, h.pool);
const build = {}, stats = {};
for (const team of teams) {
  build[team] = Object.fromEntries(w.all.filter(v => v.side === team).map(v => [v.kind, v]));
  stats[team] = { orders: [], streak: [0, 0], paid: [null, null], summons: [] };
}
function policy(team) {
  if (team !== side) return rival;
  return h.next >= start ? plan : 'mid';
}
const decide = h.botLane.bind(h);
h.botLane = p => {
  if (h.next - h.tick !== 20) return decide(p);
  const name = policy(p.side);
  if (h.lanePlans?.[p.side]?.tick !== h.tick) {
    if (p.side === side) decisions.push({
      t: h.tick, last: (h.lastOrders || []).filter(o => o.side !== side).map(o => o.lane[0]).join(''),
      mines: h.ledger.mines.join(''), rich: w.lanes.rich, confirmed: h.ledger.through,
      draws: h.players.filter(q => q?.side === side).map(q => q.draws),
    });
    if (name !== 'live') {
      const lanes = name === 'wings' ? [...MINES] : ['mid', 'mid'];
      if (name === 'one') lanes[1] = richAt(seed, Math.max(900, h.next + 350));
      if (name === 'clear' && h.next < start + 800) lanes.fill(richAt(seed, Math.max(900, start + 350)));
      if (MINES.includes(name) && h.next < start + 800) lanes.fill(name);
      h.lanePlans ??= {};
      const order = teamPlan(h, p.side);
      for (const q of h.players) if (q?.side === p.side) order.orders[q.slot] = lanes[q.slot % 3];
      h.lanePlans[p.side] = order;
    }
  }
  if (name === 'post' && !p.plotUnits.some(v => v.col >= 6)) {
    const front = reserveFront(p, h.defs);
    const spare = p.plotUnits.filter(v => v.col >= 0 && v.col < 6 && v !== front &&
      h.defs[v.unitId].tier < 5 && h.defs[v.unitId].roleGroup !== 'AIR')
      .sort((a, b) => h.defs[a.unitId].tier - h.defs[b.unitId].tier || a.id - b.id)[0];
    if (spare && p.plotUnits.length >= 2)
      h.act(p, { type: M.C2S_MOVE_PLOT_UNIT, plotUnitId: spare.id, col: 6, row: p.slot % 3 ? 2 : 0 });
  }
  return decide(p);
};
const wave = h.laneWave.bind(h);
h.laneWave = t => {
  if (t % 10 === 0) for (const slot of slots) h.bot(h.players[slot]);
  wave(t);
};
let history = 0, events = 0;
while (!h.winner && h.tick < h.c.lanes.limit) {
  h.step();
  const t = h.tick;
  while (history < h.history.length) {
    const packet = h.history[history++];
    w.enqueue(packet);
    if (!packet.seats) continue;
    assert.equal(packet.spawnTick, t);
    for (const team of teams) {
      const seats = packet.seats.filter(s => s.side === team);
      stats[team].orders.push(seats.map(s => s.lane[0]).join(''));
      for (const lane of ROADS) {
        const list = seats.flatMap(s => s.spawns).filter(u => u.lane === lane);
        const n = list.filter(u => u.task === 'main' && !u.extra && h.defs[u.unitId].roleGroup !== 'AIR').length;
        groups.set(t + team + lane, { t, team, lane, n, main: [], guards: [], posts: list.filter(u => u.task === 'guard').length,
          gate: null, zone: null, shots: 0, ally: 0, enemy: 0, edge: 0, back: 0, pursued: 0,
          before: 0, after: 0, north: 0, south: 0, lastAlive: t });
      }
    }
  }
  w.stepTick();
  for (const team of teams) {
    const b = build[team], s = stats[team];
    if (b.statue.hp <= 0) s.statue ??= t;
    if (b.outpost.hp <= 0) s.post ??= t;
    if (b.boss.hp < b.boss.maxHp) s.core ??= t;
    const last = w.lanes.siege.at(-1);
    if (last?.tick === t && last.side === team) s.summons.push(t);
    for (const [i, lane] of MINES.entries()) {
      const m = w.lanes[lane];
      if (t < start || m.paused || m.owner !== team) s.streak[i] = 0;
      else if (++s.streak[i] === 400) s.paid[i] ??= t;
    }
  }
  // Preserve the legacy shot predicate and iteration order for hash/sample checks.
  for (const u of w.all) {
    if (u.minion || u.extra || u.waiting || u.dead || u.hp <= 0) continue;
    const r = records.get(u);
    if (r) {
      r.last = t;
      if (u.task === 'guard' && atMine(u)) r.arrive ??= t;
      if (u.eligibleTicks >= 15) r.ready ??= t;
    }
    if (u.task !== 'main') continue;
    const g = group(u);
    if (!g) continue;
    if (!u.air) {
      g.lastAlive = t;
      if (progress(u) >= -12) g.gate ??= t;
      if (u.eligibleTicks >= 15) g.zone ??= t;
      if (progress(u) > (g.max ?? -100)) g.max = progress(u);
    }
    if (u.shot === t) {
      const v = w.all.find(v => v.id === u.targetId);
      if (v && v.side !== u.side) globalThis.r3b.shot(u, v);
      if (!wing(u) || progress(u) <= 10 || !v || v.side === u.side || v.task !== 'main' || v.air || v.extra || v.minion) continue;
      const target = group(v);
      if (target && !target.gate && progress(v) < -12) {
        target.shots++;
        target.flank ??= stamp(v) + '/' + who(u);
      }
    }
  }
  while (events < w.events.length) {
    const e = w.events[events++];
    if (e.event === 'LANE_INTERVAL') for (const slot of slots)
      h.report(slot, { type: M.C2S_BATTLE_MILESTONE, matchId: h.matchId, ...e });
  }
}
assert.equal(h.ledger.through, w.tick);
const rows = [];
for (const g of groups.values()) {
  const { main, guards, ...row } = g;
  if (!main.length && !guards.length && !g.posts && g.lane !== 'mid') continue;
  assert.equal(main.length, g.n);
  row.status = !g.n ? 'none' : w.tick - g.t < 1200 ? 'short' : g.gate ? 'pass' :
    g.lastAlive === w.tick ? 'open' : g.shots ? 'cut' : 'fail';
  row.kills = {};
  row.ends = main.map(({ u, last, kill }) => {
    const cause = u.dead && kill && kill.t >= last ? kill : null;
    const key = cause?.lane ?? (u.dead ? '?' : 'other');
    row.kills[key] = (row.kills[key] || 0) + 1;
    return [u.id, last, xy(u), cause ? cause.t + ':' + cause.by : key].join('/');
  });
  row.guards = guards.map(({ u, arrive, ready, last }) => [u.id, u.unitId, u.tier, arrive || '-', ready || '-', last, xy(u)].join('/'));
  rows.push(row);
}
for (const team of teams) {
  const s = stats[team], b = build[team].boss;
  s.damage = b.maxHp - Math.max(0, b.hp);
  s.focus = focus[team];
  if (rule === 'focus') {
    s.options = options[team];
    assert.equal(s.options[2], s.focus);
  }
  s.mines40 = s.paid.filter(Boolean).sort((a, b) => a - b)[0] ?? null;
  const mid = rows.filter(r => r.team === team && r.lane === 'mid');
  let run = 0;
  s.longest = 0;
  s.cuts = [];
  for (const r of mid) {
    if (r.status === 'cut') {
      s.cuts.push(r.t);
      if (++run > s.longest) {
        s.longest = run;
        s.end = r.t;
      }
    } else run = 0;
  }
  for (const key of ['gate', 'zone']) {
    const first = from => mid.filter(r => r.t >= from && r[key]).sort((a, b) => a[key] - b[key])[0]?.[key];
    s[key] = first(start);
    s[key + 'After'] = s.end && first(s.end + 400);
    s[key + '7800'] = first(7800);
  }
}
const hash = w.computeHash();
if (!integrated && seed === 88 && side === 'BLUE' && plan === 'mid' && rule === 'base' && rival === 'wings') {
  assert.equal(hash, 'b5f98b8f');
  assert.deepEqual(stats.BLUE.cuts, Array.from({ length: 20 }, (_, i) => 7800 + i * 400));
}
console.log(JSON.stringify({ seed, side, plan, start, rule, rival, tick: w.tick, winner: h.winner,
  hash, stats, decisions, rows }));
