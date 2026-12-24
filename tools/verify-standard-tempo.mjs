import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createRng } from '../server/sim/rng.js';
import { RB_MSG as M } from '../shared/rb_protocol.js';
import { STANDARD } from '../shared/rb_threeLane.js';

// [ASSUMED] Test switches are confined to this process. Fail loudly on source drift.
let patches = 0;
const hooks = registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    let patch;
    if (url.endsWith('/server/match_rb/RbRoom.js')) patch =
      ['safePair(p, this.defs, 6, true)', 'safePair(p, this.defs, this.probeLimit(p), true)'];
    if (url.endsWith('/server/sim_rb/traits.js')) patch =
      ['v.operatorTick >= 10800', '!c.lanes.probeFlat && v.operatorTick >= 10800'];
    if (!patch) return mod;
    const source = mod.source.toString();
    assert.equal(source.split(patch[0]).length, 2);
    patches++;
    return { ...mod, source: source.replace(...patch) };
  },
});
const { WaveSyncHost } = await import('../server/match_rb/WaveSyncHost.js');
const { library } = await import('../server/match_rb/library.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
hooks.deregister();
assert.equal(patches, 2);
const { c, units } = library.get();
const slots = [0, 1, 3, 4], sides = ['BLUE', 'RED'];
const wire = x => JSON.parse(JSON.stringify(x));
const opt = (key, fallback) => process.argv.find(s => s.startsWith('--' + key + '='))?.split('=')[1] ?? fallback;
const modes = { book16: {}, book15: { sixth: 9000 }, live16: { live: true },
  live15: { live: true, sixth: 9000 }, pay80: { cut: true }, flat: { flat: true } };

function host(seed, { sixth = 9600, live, cut, flat }, offsets) {
  const h = new WaveSyncHost(c, units, seed);
  h.variant = STANDARD;
  h.teamLimit = 2;
  for (const slot of slots) h.setBot(slot, true);
  h.start();
  h.c.lanes.sixth = sixth;
  if (flat) h.c.lanes.probeFlat = true;
  const bookings = [], made = [], actions = [];
  h.probeLimit = p => {
    if (offsets) {
      // [ASSUMED] One visit per minute, two consecutive one-second bot decisions.
      const elapsed = h.tick % 600 - offsets[slots.indexOf(p.slot)] * 10;
      if (elapsed !== 0 && elapsed !== 10) return 3;
    }
    return live && h.tick < sixth ? 5 : 6;
  };
  const advance = h.advance.bind(h);
  h.advance = () => {
    advance();
    if (cut && h.tick > 12000 && h.tick < h.c.lanes.stop && h.tick % 100 === 0)
      for (const i of slots) h.players[i].funds -= 40;
  };
  const act = h.act.bind(h);
  h.act = (p, m) => {
    const tier = m.type === M.C2S_CONFIRM_MERGE ? p.offer.tier : null;
    const booked = tier === 5 && h.tick < sixth;
    const result = act(p, m);
    if (booked) {
      assert.ok(!live && p.reservation);
      bookings.push([p.slot, h.tick]);
    }
    if (tier === 5 && !booked) {
      assert.ok(p.plotUnits.some(u => h.defs[u.unitId].tier === 6));
      made.push([p.slot, h.tick]);
    }
    const redeemed = tier === 5 && !booked && bookings.some(([i]) => i === p.slot);
    if (m.type === M.C2S_DRAW_UNIT || (tier && !redeemed))
      actions.push([p.slot, h.tick, tier ?? 0]);
    return result;
  };
  try {
    const end = offsets ? sixth + 550 : h.c.lanes.stop;
    while (h.tick < end) h.step();
    for (const [slot] of bookings) assert.ok(made.some(([i, t]) => i === slot && t === sixth));
    assert.ok(made.every(([, t]) => t >= sixth));
    assert.equal(new Set(made.map(([s]) => s)).size, made.length);
    if (offsets) {
      const by = tick => slots.filter(slot => made.some(([i, t]) => slot === i && t <= tick));
      const wave = tick => h.history.find(p => p.spawnTick === tick).seats
        .filter(p => p.spawns.some(u => h.defs[u.unitId].tier === 6)).map(p => p.slot);
      return { offsets, bookings, made, ready: by(sixth + 235), second: by(sixth + 535),
        firstPacket: wave(sixth + 250), secondPacket: wave(sixth + 550) };
    }
    return { config: wire(h.c), pool: wire(h.pool), history: wire(h.history), bookings, made, actions };
  } finally {
    h.ledger.close();
  }
}

function load(actions, end) {
  const intervals = Math.floor((Math.min(14950, end) - 9850) / 300);
  const counts = Array.from({ length: Math.max(0, intervals) }, () => [0, 0, 0, 0]);
  let draws = 0, low = 0, high = 0;
  for (const [slot, t, tier] of actions) {
    if (t <= 9850 || t > 9850 + intervals * 300) continue;
    if (!tier) draws++;
    else if (tier < 3) low++;
    else {
      high++;
      counts[Math.floor((t - 9851) / 300)][slots.indexOf(slot)]++;
    }
  }
  return { draws, low, high, multiple: counts.flat().filter(n => n >= 2).length, windows: counts.length * 4 };
}

function play({ config, pool, history }) {
  const w = new RbWorld(config, pool, 1);
  const hp = kind => sides.map(side => Math.max(0, Math.round(w.all.find(u => u.side === side && u.kind === kind)?.hp || 0)));
  const back = {}, visits = new Map();
  let index = 0;
  while (!w.lanes.winner && w.tick < config.lanes.limit) {
    while (history[index]?.spawnTick === w.tick + 1) w.enqueue(history[index++]);
    w.stepTick();
    w.events.length = 0;
    if (w.tick < 9000) continue;
    if ([9000, 9600, 10800, 12000].includes(w.tick)) {
      const [b, r] = hp('boss'), [x, y] = hp('statue');
      const diff = b - r || x - y;
      if (diff) back[w.tick] = { side: diff < 0 ? 0 : 1 };
    }
    for (const point of Object.values(back)) {
      if (!w.lanes.counts.mid[point.side]) point.out ??= w.tick;
      else if (point.out) {
        point.returned ??= w.tick;
        if (!w.lanes.counts.mid[1 - point.side]) point.solo ??= w.tick;
      }
    }
    for (const u of w.all) if (u.tier === 6 && !u.minion && u.task === 'main' && !u.extra) {
      const a = visits.get(u.id) ?? { at: w.tick, slot: u.slot };
      if (u.hp < u.maxHp || u.outputLedger?.damage > 0) a.hit ??= w.tick;
      visits.set(u.id, a);
    }
  }
  assert.ok(w.lanes.winner);
  assert.equal(history.filter(p => p.spawnTick <= w.tick).length, index);
  return { tick: w.tick, winner: w.lanes.winner, cores: hp('boss'), towers: hp('statue'), hash: w.computeHash(),
    back, first: [...visits.values()][0]?.at ?? null, engaged: slots.map(s => [...visits.values()].filter(v => v.slot === s && v.hit).length) };
}

const cadence = process.argv.includes('--cadence');
for (const seed of opt('seeds', '77,83,97,105,119,131').split(',').map(Number)) {
  assert.ok(Number.isInteger(seed));
  const rng = createRng(seed ^ 0x2b2);
  const offsets = slots.map(() => rng.int(6) * 10);
  let base;
  for (const mode of opt('modes', Object.keys(modes).join(',')).split(',')) {
    const spec = modes[mode];
    assert.ok(Object.hasOwn(modes, mode));
    if (cadence) {
      if (!spec.cut && !spec.flat) console.log(JSON.stringify({ seed, mode, ...host(seed, spec, offsets) }));
      continue;
    }
    const sample = host(seed, spec);
    const start = spec.flat ? 10800 : spec.cut ? 12100 : spec.live ? 0 : 9000;
    const prefix = h => h.history.filter(p => p.spawnTick < start);
    if (base && start) assert.deepEqual(prefix(sample), prefix(base.sample));
    const reused = !!base && base.result.tick < start;
    const result = reused ? base.result : play(sample);
    if (mode === 'book16') base = { sample, result };
    const { bookings, made, actions, config } = sample;
    const valid = a => a.filter(([, t]) => t <= result.tick);
    console.log(JSON.stringify({ seed, mode, reused, ...result, bookings: valid(bookings), made: valid(made),
      ready: made.filter(([, t]) => t <= config.lanes.sixth + 235).length,
      actual: load(actions, result.tick), fixed: load(actions, 14950) }));
  }
}
