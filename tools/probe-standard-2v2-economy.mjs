// Offline design study only. No room state, combat, selling or player latency.
// node tools/probe-standard-2v2-economy.mjs [number of shared 4-seat pools]
import assert from 'node:assert/strict';
import { library } from '../server/match_rb/library.js';
import { createRng } from '../server/sim/rng.js';
import { buildMatchPool, frontline, antiAir, rollDoubleMergeOptions } from '../server/sim_rb/merge.js';
import { drawRole } from '../shared/rb_roles.js';
import { threeLaneConfig } from '../shared/rb_threeLane.js';
import { tactics } from '../shared/rb_tactical.js';

const reviewFront = process.argv.includes('--front');
const reviewLate = process.argv.includes('--late');
const samples = Number(process.argv[2] ?? 1000);
assert.ok(Number.isInteger(samples) && samples > 0);
const { c, units } = library.get();
const base = threeLaneConfig(c, 2, 1, units).matchPool.tierCaps;
// [ASSUMED] Only the bottom two pool sizes vary. III–V stay at 5/4/3.
function poolFor(k, seed) {
  const caps = { ...base, 6: c.matchPool.tierCaps[6] };
  for (const t of [1, 2]) caps[t] = { ...base[t], total: k };
  return buildMatchPool(units, caps, createRng(seed));
}

// [ASSUMED] At 05:00/10:00 the last instalment of the old band is paid.
// 05:25 construction begins, 05:55 complete, 06:25 first delivery.
function budget(t, old, cart) {
  let total = 600;
  for (let sec = 10; sec <= t; sec += 10) total += old
    ? Math.min(200, 45 + 10 * Math.floor(sec / 40))
    : sec <= 300 ? 80 : sec <= 600 ? 100 : 120;
  return total + Math.max(0, Math.min(10, Math.floor((t - 355) / 30))) * cart;
}
const labels = [180, 300, 600, 720, 900, 960, 1200, 1490];
if (!reviewFront && !reviewLate) for (const old of [false, true]) console.log(JSON.stringify({ old, seconds: labels,
  draws: labels.map((t) => Math.floor(budget(t, old, 0) / 200)) }));
assert.equal(budget(900, false, 0), 9600);

function trial(pool, seed, { grace = true, named = false, keep = false,
  space = 20, gate = 900, cadence = 0, autoThrough = 2, checks = 1, skipFrom = Infinity,
  phase = 20, until = 1200 }, income, observe = null) {
  const rng = createRng(seed);
  const hand = [];
  let count = 0, misses = 0, first3 = Infinity, first5 = Infinity, double = Infinity;
  let protected2 = false, protected3 = false, vi = 0, manual = 0, overloaded = false;
  let early = false, ready = false, alt = false, field = 0, blocked = false, confirmations = 0;
  let maxMoves = 0, paused = 0, readyWithCore = false, firstWave = false, movesLeft = 0;
  let first3At = Infinity, first5At = Infinity, second5At = Infinity;
  const take = (d, fixed = false) => hand.push({ id: d.id ?? d.unitId, tier: d.tier, fixed });
  const of = (tier) => hand.filter((u) => u.tier === tier);
  const free = (tier) => of(tier).filter((u) => !u.fixed);

  function buy() {
    count++;
    const ones = free(1);
    let card;
    if (count <= 2) card = rng.pick(pool[1].filter(count === 1 ? frontline : antiAir));
    if (!card && misses >= c.rules.recruitPairPity - 1 && ones.length) {
      const candidates = pool[1].filter((d) => ones.some((u) => u.id === d.id));
      const singles = candidates.filter((d) => of(1).filter((u) => u.id === d.id).length === 1);
      card = rng.pick(singles.length ? singles : candidates);
    }
    card ??= drawRole(pool[1], rng);
    misses = ones.some((u) => u.id === card.id) ? 0 : misses + 1;
    take(card, count === 1); // Protect the assigned frontliner, including from auto-merge.
  }

  function merge(t) {
    // Resolve automated material tiers first, then prioritise the highest available choice.
    for (const tier of (autoThrough === 2 ? [1,2,5,4,3] : [1,2,3,5,4])) {
      if (tier > autoThrough && cadence && !movesLeft) continue;
      if (tier === 5 && (vi || t < gate)) continue;
      if (tier === 4 && of(5).length >= 4) continue;
      const open = free(tier);
      if (open.length < 2) continue;
      const same = tier <= 2 || (tier < 5 && named);
      const a = same ? open.find((u, i) => open.slice(i + 1).some((v) => v.id === u.id)) : open[0];
      if (!a) continue;
      const b = open.find((u) => u !== a && (!same || u.id === a.id));
      hand.splice(hand.indexOf(a), 1);
      hand.splice(hand.indexOf(b), 1);
      const byId = new Map(), byTier = {};
      for (const u of hand) {
        byId.set(u.id, 1 + (byId.get(u.id) || 0));
        byTier[u.tier] = 1 + (byTier[u.tier] || 0);
      }
      const { options } = rollDoubleMergeOptions({
        sourceTier: tier, sourceUnitId: a.id, postConsumeOwnedMap: byId, ownedByTier: byTier,
        matchPool: pool, upgradeRates: c.rules.mergeComposition.flexSlotUpgradeRates, rng,
      });
      const up = rng.pick(options.filter((o) => o.tier === tier + 1));
      assert.ok(up);
      const pairHelp = grace && tier === 1 && count >= 8 && first3 === Infinity && free(2)[0];
      const lock2 = keep && tier === 1 && !protected2 && first3 !== Infinity;
      const lock3 = keep && tier === 2 && !protected3;
      if (lock2) protected2 = true;
      if (lock3) protected3 = true;
      take(pairHelp || up, lock2 || lock3);
      if (tier > autoThrough) {
        manual++;
        if (cadence) movesLeft--;
      }
      if (tier === 2) {
        first3 = Math.min(first3, count);
        first3At = Math.min(first3At, t);
      }
      if (tier === 4) {
        first5 = Math.min(first5, count);
        first5At = Math.min(first5At, t);
        if (of(5).length === 2) {
          double = Math.min(double, count);
          second5At = Math.min(second5At, t);
        }
      }
      if (tier === 5) vi = t;
      return true;
    }
    return false;
  }

  for (let sec = 0; sec <= until; sec += 10) {
    const cap = income[sec / 10];
    const before = manual;
    // Stress case: watch the battle without confirming upgrades from skipFrom to the gate.
    const watching = sec >= skipFrom && sec < gate;
    movesLeft = cadence && !watching && sec % cadence === phase ? checks : 0;
    while (true) {
      if (merge(sec)) continue;
      if (count >= cap || hand.length >= space) break;
      buy();
    }
    maxMoves = Math.max(maxMoves, manual - before);
    if (count < cap) {
      if (sec < gate) blocked = true;
      if (sec >= 600) paused++;
    }
    if (sec === 180) early = first3 !== Infinity;
    if (sec === gate) {
      ready = second5At <= gate;
      readyWithCore = ready && (!keep || (protected2 && protected3));
      confirmations = manual;
      field = hand.length;
      overloaded = count < cap;
    }
    if (sec === gate + 20) firstWave = vi > 0;
    if (sec === gate + 60) alt = vi > 0;
    if (observe) observe(sec, hand, vi, cadence ? movesLeft : Infinity, manual, count);
    assert.equal(hand.reduce((sum, u) => sum + 2 ** (u.tier - 1), 0), count);
  }
  return { first3, first5, double, early, ready, alt, readyWithCore, blocked, field, confirmations,
    first3At, first5At, second5At, firstWave, overloaded, manual, maxMoves, paused };
}

function study(opts, pools) {
  const rows = [];
  let split = 0, four = 0, twoZero = 0, bothTeams = 0, firstWaveGap = 0;
  const income = Array.from({length:121}, (_, i) => Math.floor(budget(i * 10, opts.old, opts.cart || 0) / 200));
  for (let i = 0; i < samples; i++) {
    const team = [0, 1, 2, 3].map((slot) => trial(pools[i], 12345 + (i + 1) * 4 + slot, opts, income));
    rows.push(...team);
    const gap = (field) => Math.abs(team.reduce((sum, r, j) => sum + Number(r[field]) * (j < 2 ? 1 : -1), 0));
    if (gap('early') === 2) split++;
    if (gap('ready') === 2) twoZero++;
    if (gap('firstWave') === 2) firstWaveGap++;
    if (team.every((r) => r.ready)) four++;
    if (team.slice(0, 2).some((r) => r.ready) && team.slice(2).some((r) => r.ready)) bothTeams++;
  }
  const pct = (n, total = samples) => +(n * 100 / total).toFixed(2);
  const share = (key) => pct(rows.filter((r) => r[key]).length, rows.length);
  const stats = (key) => {
    const sorted = rows.map((r) => r[key]).sort((a,b) => a-b);
    return [.1,.5,.9].map((q) => sorted[Math.ceil(rows.length * q) - 1]);
  };
  console.log(JSON.stringify({ opts, samples, first3:stats('first3'), first5:stats('first5'),
    first3At:stats('first3At'), first5At:stats('first5At'), second5At:stats('second5At'), firstWave:share('firstWave'),
    pair5:stats('double'), gap3:pct(split), ready:share('ready'), plus60:share('alt'),
    gap6:pct(twoZero), firstWaveGap:pct(firstWaveGap), four:pct(four), bothTeams:pct(bothTeams), kept:share('readyWithCore'),
    block:share('blocked'), gateBlock:share('overloaded'), hand:stats('field'),
    picks:stats('confirmations'), picks20:stats('manual'), peak:stats('maxMoves'), paused:stats('paused') }));
}

// null in a percentile means that many participants did not reach it by 20:00.
if (reviewLate) {
  const { review } = await import('./probe-standard-2v2-late.mjs');
  review({ samples, poolFor, budget, trial });
} else if (reviewFront) {
  const { review } = await import('./probe-standard-2v2-front.mjs');
  review({ samples, poolFor, budget, trial, units, c });
} else for (const k of [6,8,16]) {
  const pools = Array.from({length:samples}, (_,i) => poolFor(k, i+1));
  const plans = k === 6 ? [
    {grace:false}, {}, {named:true}, {keep:true}, {keep:true,cart:20}, {keep:true,cart:60},
    {keep:true,gate:960}, {keep:true,space:17}, {old:true,gate:720}, {old:true,gate:960,keep:true},
    {keep:true,gate:960,cadence:30}, {keep:true,gate:960,cadence:60}, {keep:true,gate:960,cadence:60,space:17},
    {keep:true,gate:960,cadence:60,cart:20}, {keep:true,gate:960,cadence:60,cart:60},
    {keep:true,gate:960,cadence:60,autoThrough:3}, {keep:true,gate:960,cadence:60,checks:2},
    {keep:true,gate:960,cadence:60,checks:2,space:17}, {keep:true,gate:960,cadence:60,checks:2,cart:20},
    {keep:true,gate:960,cadence:60,checks:2,cart:60},
  ] : k === 8 ? [{}, {keep:true}] : [{old:true,gate:720,grace:false}];
  for (const plan of plans) study({k,...plan}, pools);
  if (k === 6) {
    for (const space of [17, 20])
      study({k, keep:true, gate:960, cadence:60, checks:2, space, skipFrom:720}, pools);
    const active = new Set(Object.keys(tactics).map((key) => 'rb_op_' + key));
    const roomsByActiveCount = Array.from({length: c.matchPool.tierCaps[6].total + 1}, () => 0);
    for (const pool of pools) roomsByActiveCount[pool[6].filter((u) => active.has(u.id)).length]++;
    console.log(JSON.stringify({k, samples, roomsByActiveCount}));
  }
}
