// Node 24. Fixed boards isolate positioning and reinforcement effects from recruitment.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { writeStandardReport } from './standard-reports.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// [ASSUMED] Child process only. Substitute the 120-degree cone on direct shots
// and their initial contact queries. Keep melee, self-defence and buildings.
const fan = process.argv.includes('--fan');
if (fan) registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (!/\/sim_rb\/(combatSystem|standardField)\.js$/.test(url)) return mod;
    const code = String(mod.source);
    const source = code
      .replace('return !rear(u, v, d2);',
        'return d2 <= SELF2 || ((v.y-u.y)**2 <= 3*(v.x-u.x)**2 && !rear(u,v,d2));')
      .replace('!preferredRow(u, v) && !((straight || u.melee) && inRange)',
        '(straight ? d > 2.25 && dy*dy > 3*dx*dx : Math.abs(dy) > HALF_BAND && !(u.melee && inRange))');
    assert.notEqual(source, code, url);
    return { ...mod, source };
  },
});

const { library } = await import('../server/match_rb/library.js');
const { RbRoom } = await import('../server/match_rb/RbRoom.js');
const { standardConfig } = await import('../shared/rb_threeLane.js');
const { RB_MSG: M } = await import('../shared/rb_protocol.js');
const { RbWorld } = await import('../server/sim_rb/RbWorld.js');
const { buildWaveSpawnSnapshot } = await import('../server/sim_rb/spawnWave.js');
const { c: base, units } = library.get();
const tank = 'enemy_1006_shield', soldier = 'enemy_1002_nsabr', bow = 'enemy_1003_ncbow';
const rifle = 'enemy_10088_hlsnip_2', priest = 'enemy_10156_mncrer', bomb = 'enemy_1021_bslime';
const medic = 'enemy_1507_mephi', cannon = 'enemy_1508_faust', hammer = 'enemy_1076_bsthmr';
const scout = 'enemy_1020_obsv', stealth = 'enemy_1019_jshoot';
const slots = [0, 1, 3, 4], seed = 77, first = 6250;
const live = u => !u.dead && u.hp > 0;
const sec = ticks => ticks / 10;
const wire = data => JSON.parse(JSON.stringify(data));

function scene(boards, marks, circle = false) {
  const c = standardConfig(base, 2, seed, units);
  c.lanes.strip = !circle;
  c.lanes.doubleMark = marks === 2;
  const r = new RbRoom(c, units, seed);
  // Admit this fixture's units independent of the drawn pool.
  r.defs = Object.fromEntries(units.map(d => [d.id, d]));
  r.byId = new Map(Object.entries(r.defs));
  const w = new RbWorld(wire(c), { units });
  w.tick = first - 1;
  const assign = (p, i, second = false) => r.act(p, {
    type: M.C2S_ASSIGN_RANDOM_SPAWN, plotUnitId: p.plotUnits[i].id, second,
  });
  const players = slots.map((slot, seat) => {
    const p = r.players[slot];
    p.plotUnits = boards[seat].map(([unitId, row, col], i) => {
      assert.ok(r.defs[unitId].eligible && row >= 1 && row <= 8 && col >= 0 && col <= 5);
      return { id: i + 1, ownerId: p.id, row: row - 1, col, unitId };
    });
    assert.equal(new Set(p.plotUnits.map(u => u.row * 6 + u.col)).size, boards[seat].length);
    assert.ok(p.plotUnits.length <= p.capacity);
    if (marks) {
      r.tick = 5999;
      assign(p, 0);
      r.resolveStandard(p);
      assert.ok(!p.extraSlot);
      r.tick = 6000;
      r.resolveStandard(p);
      assert.equal(p.extraSlot, marks === 2);
      if (p.extraSlot) {
        assert.throws(() => assign(p, 0, true));
        assign(p, 1, true);
      }
    }
    return p;
  });
  function wave(spawnTick) {
    r.tick = spawnTick - 15;
    const seats = players.map(p => {
      const seat = buildWaveSpawnSnapshot(p, c, r.rng);
      if (marks === 'all') {
        // Stress-only synthetic extra marks, one per eligible card.
        for (const s of seat.spawns.slice())
          if (!s.extra && s.cardId !== 1 && r.defs[s.unitId].tier <= 2)
            seat.spawns.push({ ...s, extra: true, reinforcement: s.cardId - 1 });
      } else assert.equal(seat.spawns.length, p.plotUnits.length + marks);
      return seat;
    });
    w.enqueue(wire({ seats, spawnTick, version: c.lanes.version }));
  }
  return { w, r, wave, players, assign };
}

function formation(archerRow, tankRow, field, red, weapon) {
  const home = [[[tank, 4, 5], [bow, 5, 4], [tank, tankRow, 5]], [[weapon, archerRow, 3]]];
  const away = [[[tank, 4, 5], [bow, 5, 4]], [[soldier, 8, 5]]];
  const { w, wave } = scene(red ? [...away, ...home] : [...home, ...away], 0, field === 'circle');
  wave(first);
  const slot = red ? 3 : 0;
  let archer, guard, flank, tower, centre = 0, idle = 0, longest = 0;
  const shots = [], incoming = [], elapsed = () => sec(w.tick - first + 1);
  const out = { archerRow, tankRow, field, weapon, red, shots, incoming };
  w.onLaunch = (u, v) => {
    if (u === archer && v) shots.push([elapsed(), v.kind || v.row + 1]);
    if (u === flank && v) incoming.push([elapsed(), v === archer ? 'archer' : v === guard ? 'guard' : v.kind || v.row + 1]);
  };
  for (let t = 0; t < 300; t++) {
    w.stepTick();
    if (!t) {
      archer = w.all.find(u => u.slot === slot + 1);
      guard = w.all.find(u => u.slot === slot && u.cardId === 3);
      flank = w.all.find(u => u.slot === (red ? 1 : 4));
      tower = w.all.find(u => u.kind === 'statue' && u.side === archer.side);
    }
    if (live(flank)) {
      if (live(archer) && (flank.x - archer.x) ** 2 + (flank.y - archer.y) ** 2 <= 2.25)
        out.close ??= elapsed();
      if ((flank.x - tower.x) ** 2 + flank.y ** 2 <= 36) out.tower ??= elapsed();
    }
    if (live(archer) && !archer.moving && !archer.hold && !archer.cd && !archer.targetId) idle++;
    else idle = 0;
    longest = Math.max(longest, idle);
    centre += w.lanes.counts.mid[Number(red)];
  }
  return { ...out, guardLoss: guard.maxHp - Math.max(0, guard.hp), centre: sec(centre),
    points: sec(w.lanes.storm.points * (red ? 1 : -1)) || 0, idle: sec(longest),
    protected: shots.filter(([t]) => t < (incoming.find(([,who]) => who === 'archer')?.[0] ?? Infinity)).length };
}

function formations(field) {
  const rows = [];
  for (const [a, b, weapon] of [[4, 5, rifle], [7, 5, rifle], [7, 7, rifle], [7, 5, bow], [7, 7, bow]]) {
    const blue = formation(a,b,field,false,weapon), red = formation(a,b,field,true,weapon);
    const mirror = JSON.stringify({ ...red, red: false }) === JSON.stringify(blue);
    rows.push({ ...blue, mirror });
    if (!mirror) rows.push(red);
  }
  return rows;
}
if (fan) {
  console.log(JSON.stringify(formations('fan120')));
  process.exit(0);
}
const positions = [...formations('strip'), ...formations('circle'), ...JSON.parse(
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--fan'], { encoding: 'utf8' }))];
const lines = {
  priest: [priest, bow, soldier],
  explosion: [bomb, bow, hammer],
  heavy: [tank, rifle, cannon],
  healing: [tank, bow, medic],
  detection: [scout, bow, stealth],
};

function boardsFor(name) {
  const [front, back, special] = lines[name];
  return slots.map(slot => {
    const row = (slot % 3) ? 5 : 4;
    const other = (slot % 3) ? 4 : 5;
    const wing = (slot % 3) ? 7 : 2;
    return [[front,row,5],[back,row,2],[special,row,1],[soldier,other,4],
      [tank,wing,5],[bow,wing,3],[soldier,other,5],[bow,other,2],
      [soldier,other,3],[bow,other,1],[tank,wing,0],[soldier,wing,1],
      [soldier,other,0],[bow,row,0]];
  });
}

function audit(w, limit) {
  const keys = new Set(), sources = new Set(), dealt = [0,0];
  for (const u of w.all) {
    if (!live(u) || u.minion || !u.cardId) continue;
    assert.ok(Number.isFinite(u.x + u.y + u.hp));
    if (u.deployed === w.tick) dealt[Number(u.side === 'RED')]++;
    if (!u.extra) continue;
    const key = [u.slot,u.reinforcement].join('/');
    assert.ok(!keys.has(key), 'Duplicate clone ' + key);
    const source = [u.slot,u.cardId].join('/');
    assert.ok(!sources.has(source), 'Duplicate card ' + source);
    sources.add(source);
    assert.ok(u.tier <= 2);
    keys.add(key);
  }
  if (w.wave) assert.ok(dealt.every(n => n <= limit));
  return dealt;
}

function pressure(name, marks) {
  const { w, wave } = scene(boardsFor(name), marks);
  const result = { name, marks, waves: [], peak: 0, dead: 0, noShot: 0, preContactJam: 0,
    sidestep: 0, detours: 0, yield: {}, turns: 0, reverseInLock: 0, longestJam: 0, revealShots: 0 };
  const seen = new Map();
  w.onLaunch = (u, v) => {
    if (v?.unitId === stealth && v.visible && !v.spotted && u?.side !== v.side) result.revealShots++;
  };
  for (let t = 0; t < 900; t++) {
    if (!(t % 300)) wave(first + t);
    w.stepTick();
    w.events.length = 0;
    const born = audit(w, marks === 'all' ? 56 : 2 * (14 + marks));
    if (w.wave) {
      if (!t && marks !== 'all') assert.deepEqual(born, [28 + marks*2,28 + marks*2]);
      result.waves.push({ born });
    }
    const liveByTeam = [0,0];
    for (const u of w.all) {
      if (u.kind || !u.cardId || u.minion || !live(u)) continue;
      liveByTeam[Number(u.side === 'RED')]++;
      if (!seen.has(u)) seen.set(u, { n: 0, yields: 0 });
      const state = seen.get(u);
      if (u.sideStep?.last === w.tick) {
        result.sidestep++;
        if (u.sideStep.stuck) result.detours++;
      }
      if (u.yields > state.yields) {
        state.yields = u.yields;
        result.yield[u.blockedBy] = (result.yield[u.blockedBy] || 0) + 1;
      }
      if (u.fieldTurn?.tick === w.tick) {
        result.turns++;
        if (w.tick - state.turn < 25) result.reverseInLock++;
        state.turn = w.tick;
      }
      // [ASSUMED] A stalled march is a request to move without 0.2 tiles
      // of progress in successive half seconds. Exclude holders and attacks.
      if (!u.moving || u.hold || u.cd || u.targetId || u.rooted) state.n = state.stuck = 0;
      else {
        if (!state.n) { state.x = u.prevX; state.y = u.prevY; }
        if (++state.n < 5) continue;
        state.n = 0;
        const jam = (u.x - state.x) ** 2 + (u.y - state.y) ** 2 < 0.04;
        state.stuck = jam ? (state.stuck || 0) + 5 : 0;
        if (state.stuck === 15 && u.shot == null && u.hp === u.maxHp) result.preContactJam++;
        result.longestJam = Math.max(result.longestJam, sec(state.stuck));
      }
    }
    result.peak = Math.max(result.peak, ...liveByTeam);
    if (t % 300 === 299) result.waves.at(-1).alive = liveByTeam;
  }
  for (const u of seen.keys()) if (!live(u)) {
    result.dead++;
    if (u.shot == null) result.noShot++;
  }
  const stats = w.stats.snapshot();
  result.healing = Math.round(stats.reduce((sum,p) => sum + p.healing, 0));
  const focus = lines[name][0];
  const rows = stats.flatMap(p => p.units).filter(x => x.unitId === focus);
  result.frontDamage = Math.round(rows.reduce((sum,u) => sum + u.damage, 0));
  result.frontTaken = Math.round(rows.reduce((sum,u) => sum + u.taken, 0));
  return result;
}
// Retarget every seat 10 seconds into the first wave. Follow the old actor
// by object identity and the new one by its slot, mark and card together.
function retarget(name, marks, swap = false) {
  const boards = boardsFor(name);
  if (marks === 1) for (const b of boards) [b[0],b[1]] = [b[1],b[0]];
  const { w, r, wave, players, assign } = scene(boards, marks);
  const records = [];
  const change = first + 100;
  const sameCard = new Set();
  for (let t = 0; t < 1500; t++) {
    if (!(t % 300)) wave(first + t);
    w.stepTick();
    audit(w, 28 + marks * 2);
    w.events.length = 0;
    if (w.tick === change) {
      r.tick = w.tick;
      for (const p of players) {
        const mark = swap ? 0 : marks - 1;
        const old = w.all.find(u => u.extra && u.slot === p.slot && u.reinforcement === mark);
        assert.ok(old && live(old));
        assign(p, swap ? 1 : 3, mark === 1);
        records.push({ old, mark, slot: p.slot, change, missed: 0, idle: 0, maxIdle: 0, damage: 0, taken: 0 });
      }
      continue;
    }
    if (w.tick < change) continue;
    for (const row of records) {
      const { old, slot, mark } = row;
      const copies = w.all.filter(u => u.extra && u.slot === slot && live(u));
      if (new Set(copies.map(u => u.cardId)).size !== copies.length) sameCard.add(slot);
      if (row.spawn) continue;
      if (row.death == null) {
        const damage = old.outputLedger.damage;
        const taken = old.maxHp - Math.max(0,old.hp);
        if (damage !== row.damage || taken !== row.taken || old.shot === w.tick) row.idle = 0;
        else row.idle++;
        row.maxIdle = Math.max(row.maxIdle, row.idle);
        row.damage = damage;
        row.taken = taken;
        if (!live(old)) row.death = w.tick;
      }
      if (w.wave) {
        const next = copies.find(u => u.reinforcement === mark && u !== old);
        if (!next) row.missed++;
        else {
          assert.ok(row.death < w.tick);
          assert.equal(next.cardId, swap ? 2 : 4);
          row.spawn = w.tick;
        }
      }
    }
    if (records.every(row => row.spawn)) break;
  }
  return { name, marks, swap, sameCard: [...sameCard], end: w.tick,
    records: records.map(({ old, idle, ...r }) => ({ ...r, from: old.unitId })) };
}

const switches = [];
for (const name of ['heavy','healing']) for (const marks of [1,2])
  switches.push(retarget(name, marks));
switches.push(retarget('heavy', 2, true));
console.log(JSON.stringify(switches));
const pressureRuns = [];
for (const name of Object.keys(lines)) for (const marks of [1,2,'all']) {
  const result = pressure(name, marks);
  console.log(JSON.stringify(result));
  pressureRuns.push(result);
}
const report = { seed, first, positions, pressureRuns, switches };
if (process.argv.includes('--write')) writeStandardReport('standard-formations.json', JSON.stringify(report) + '\n');
