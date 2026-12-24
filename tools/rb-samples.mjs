import { COMMANDERS } from '../shared/rb_commanders.js';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { balanceRoot, revision } from '../server/match_rb/balance.js';
import { library } from '../server/match_rb/library.js';
import { simulate } from '../server/match_rb/combatSample.js';
export { simulate, observeCombat } from '../server/match_rb/combatSample.js';

function row(tier, unit) {
  return { tier, ...(unit && { id: unit.id, name: unit.name, role: unit.role }),
    deployedMatches: 0, poolSeats: 0, deployedSeats: 0, spawns: 0, heldSeats: 0, heldCopies: 0, benchCopies: 0,
    wins: 0, combatSpawns: 0, damage: 0, healing: 0, bossDamage: 0, taken: 0, aliveSeconds: 0,
    summonMeasuredSpawns: 0, summonTaken: 0, summonHits: 0, summonPressure: 0, summonSeconds: 0,
    finaleDamage: 0, finaleHealing: 0 };
}

// Count a selected commander even if the player never gave an order.
// Separate confirmed casts from measured outcomes and unresolved orders.
function addCommands(groups, match, summary, seat) {
  const id = seat.commander;
  if (!id || !summary.commandLog) return;
  const name = COMMANDERS[id]?.name ?? id;
  const leaders = groups.commanders;
  if (!leaders.has(id)) leaders.set(id, { commander:id, name, seats:0, wins:0, draws:0, casts:0, sp:0 });
  const leader = leaders.get(id);
  leader.seats++;
  if (match.winner === seat.side) leader.wins++;
  if (match.winner === 'DRAW') leader.draws++;
  for (const o of summary.commandLog) {
    if (o.ownerId !== seat.id) continue;
    leader.casts++;
    leader.sp += o.cost;
    const key = id + '/' + o.action;
    if (!groups.skills.has(key)) groups.skills.set(key, { commander:id, name, action:o.action,
      skill:COMMANDERS[id]?.skills.find(s => s.action === o.action)?.name ?? o.action, casts:0, sp:0,
      measured:0, resolved:0, effective:0, recipients:0, damage:0, healing:0, funds:0, dual:0,
      forward:0, empty:0, blocked:0, teammates:0, distance:0, checked3s:0, alive3s:0, focusShots:0, partnerShots:0, absorbed:0 });
    const row = groups.skills.get(key);
    row.casts++;
    row.sp += o.cost;
    row.funds += o.funds ?? 0;
    if (!summary.commandsMeasured || o.orderId == null) continue;
    row.measured++;
    row.damage += o.damage;
    row.healing += o.healing;
    row.recipients += o.recipients;
    if (o.resolved) row.resolved++;
    if (o.resolved && o.recipients) row.effective++;
    if (o.healed && o.damaged) row.dual++;
    if (o.forward) row.forward++;
    if (o.candidates === 0) row.empty++;
    if (o.candidates && !o.recipients) row.blocked++;
    for (const field of ['teammates','distance','checked3s','alive3s','focusShots','partnerShots','absorbed']) row[field] += o[field] ?? 0;
  }
}

function addMatch(groups, match, summary, stats, seats) {
  const { units, deployments, finalStats } = summary;
  const deployed = new Set();
  for (const seat of seats) {
    addCommands(groups, match, summary, seat);
    const counts = deployments[seat.id] ?? {};
    const full = stats?.find(p => p.ownerId === seat.id)?.units;
    const last = finalStats?.find(p => p.ownerId === seat.id)?.units;
    const tiers = new Map();
    for (const unit of units) {
      const { id, tier } = unit;
      if (!groups.units.has(id)) groups.units.set(id, row(tier, unit));
      if (!groups.tiers.has(tier)) groups.tiers.set(tier, row(tier));
      if (!tiers.has(tier)) tiers.set(tier, { held: false, deployed: false });
      const seen = tiers.get(tier);
      const cards = seat.hand.filter(card => card.unitId === id);
      const combat = full?.find(u => u.unitId === id);
      const finale = last?.find(u => u.unitId === id);
      const spawns = combat?.landed ?? counts[id] ?? 0;
      for (const r of [groups.units.get(id), groups.tiers.get(tier)]) {
        if (counts[id]) deployed.add(r);
        if (r.id || !seen.pool) r.poolSeats++;
        if (counts[id] && (r.id || !seen.deployed)) r.deployedSeats++;
        if (cards.length && (r.id || !seen.held)) {
          r.heldSeats++;
          if (seat.side === match.winner) r.wins++;
        }
        r.heldCopies += cards.length;
        r.benchCopies += cards.filter(c => c.bench).length;
        r.spawns += spawns;
        if (stats) r.combatSpawns += spawns;
        for (const key of ['damage', 'healing', 'bossDamage', 'taken', 'aliveSeconds']) r[key] += combat?.[key] ?? 0;
        // Old combat snapshots have no summon measurements. Never treat those
        // deployments as zero absorption in a per-spawn average.
        if (combat?.summonPressure != null) {
          r.summonMeasuredSpawns += spawns;
          for (const key of ['summonTaken', 'summonHits', 'summonPressure', 'summonSeconds']) r[key] += combat[key];
        }
        r.finaleDamage += finale?.damage ?? 0;
        r.finaleHealing += finale?.healing ?? 0;
      }
      seen.pool = true;
      seen.held ||= cards.length > 0;
      seen.deployed ||= !!counts[id];
    }
  }
  for (const r of deployed) r.deployedMatches++;
}

const ratio = (n, d) => d ? +(n / d).toFixed(5) : null;
function rows(group, release, build) {
  return [...group.values()].map(r => ({ release, build, ...r,
    ...(!r.combatSpawns && { damage: null, healing: null, bossDamage: null, taken: null, aliveSeconds: null }),
    ...(!r.summonMeasuredSpawns && { summonTaken: null, summonHits: null, summonPressure: null, summonSeconds: null }),
    summonHitsPerSpawn: ratio(r.summonHits, r.summonMeasuredSpawns),
    summonPressurePerSpawn: ratio(r.summonPressure, r.summonMeasuredSpawns),
    combinedPerSpawn: r.summonMeasuredSpawns === r.combatSpawns ? ratio(r.taken + r.summonPressure, r.combatSpawns) : null,
    holdRate: ratio(r.heldSeats, r.poolSeats), winRate: ratio(r.wins, r.heldSeats),
    damagePerSpawn: ratio(r.damage, r.combatSpawns), healingPerSpawn: ratio(r.healing, r.combatSpawns),
    takenPerSpawn: ratio(r.taken, r.combatSpawns), secondsPerSpawn: ratio(r.aliveSeconds, r.combatSpawns),
  })).sort((a, b) => b.tier - a.tier || b.heldSeats - a.heldSeats || b.spawns - a.spawns);
}

function csv(list, header) {
  const keys = Object.keys(header);
  const quote = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return '\uFEFF' + [keys.join(','), ...list.map(r => keys.map(k => quote(r[k])).join(','))].join('\r\n') + '\r\n';
}

export function report(root, options = {}) {
  const current = revision(library.get());
  const { release = current.release, build = current.build, ai = 'all', mode, replay, since } = options;
  if (!['all', 'human', 'bot', 'pvp'].includes(ai)) throw Error('Use --ai all|human|bot|pvp');
  if (since && !Number.isFinite(Date.parse(since))) throw Error('Invalid --since date');
  if (replay && (release !== current.release || build !== current.build)) throw Error('Replay requires current build');
  const file = join(root, 'matches.sqlite');
  const result = { release, build, current, ai, mode, since, versions: [], matches: 0, seats: 0, bots: 0,
    finales: 0, simulated: 0, excluded: 0, errors: [], samples: [] };
  const groups = { tiers: new Map(), units: new Map(), commanders: new Map(), skills: new Map() };
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: !replay });
    try {
      db.exec('PRAGMA busy_timeout=5000');
      result.versions = db.prepare('SELECT release, build, count(*) AS matches FROM matches GROUP BY release, build').all();
      const ids = db.prepare(`SELECT id FROM matches WHERE release=? AND build=? AND endedAt>=?
        AND (? IS NULL OR mode=?) ORDER BY endedAt DESC`).all(release, build, since ? Date.parse(since) : 0, mode ?? null, mode ?? null);
      const get = db.prepare('SELECT * FROM matches WHERE id=?');
      for (const { id } of ids) {
        const m = get.get(id);
        const summary = JSON.parse(m.summary);
        if (m.mismatch || m.winner === 'INVALID' || summary.seats.some(s => !s.hand)) {
          result.excluded++;
          continue;
        }
        if (ai === 'pvp' && m.bots) continue;
        const seats = summary.seats.filter(s => ai === 'human' ? !s.isBot : ai === 'bot' ? s.isBot : true);
        if (!seats.length) continue;
        let stats = JSON.parse(m.combat);
        if (replay && (!stats || (summary.commandLog && !summary.commandsMeasured))) {
          try {
            const sample = JSON.parse(gunzipSync(readFileSync(join(root, m.replay))));
            if (sample.matchId !== id || sample.release !== release || sample.build !== build) throw Error('Wrong replay');
            const orders = sample.commandLog;
            stats = simulate(sample, orders);
            if (orders) Object.assign(summary,{ commandLog:orders, commandsMeasured:true });
            db.prepare('UPDATE matches SET combat=?, summary=? WHERE id=?').run(
              JSON.stringify(stats), JSON.stringify(summary), id);
          } catch (error) {
            result.errors.push({ id, message: error.message });
          }
        }
        addMatch(groups, m, summary, stats, seats);
        result.samples.push({ id, endedAt: m.endedAt, mode: m.mode, winner: m.winner, bots: m.bots,
          seconds: summary.seconds, waves: summary.waves,
          ...(summary.commandLog && { commanders:seats.map(({id,side,isBot,commander}) => ({id,side,isBot,commander})),
            commandsMeasured:!!summary.commandsMeasured,
            orders:summary.commandLog.filter(o => seats.some(s => s.id === o.ownerId)) }),
          finale: !!m.finale, simulated: !!stats, replay: m.replay });
        result.matches++;
        result.seats += seats.length;
        result.bots += seats.filter(s => s.isBot).length;
        result.finales += m.finale;
        if (stats) result.simulated++;
      }
    } finally {
      db.close();
    }
  }
  result.units = rows(groups.units, release, build);
  result.tiers = rows(groups.tiers, release, build);
  result.commanders = [...groups.commanders.values()].map(r => ({ release, build, ...r,
    winRate:ratio(r.wins,r.seats), castsPerSeat:ratio(r.casts,r.seats) }));
  result.skills = [...groups.skills.values()].map(r => ({ release, build, ...r,
    effectiveRate:ratio(r.effective,r.resolved),
    distancePerMove:r.action === 'relay' ? ratio(r.distance,r.recipients) : null,
    survival3s:ratio(r.alive3s,r.checked3s) }));
  if (options.dashboard) {
    const { samples, errors, ...summary } = result;
    return { ...summary, failed: errors.length };
  }
  const out = join(root, 'reports');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'balance.json'), JSON.stringify(result, null, 2));
  for (const key of ['units', 'tiers']) {
    const header = rows([row(0, key === 'units' ? {} : null)])[0];
    writeFileSync(join(out, key + '.csv'), csv(result[key], header));
  }
  for (const key of ['commanders','skills']) {
    const list = result[key];
    writeFileSync(join(out, key + '.csv'), csv(list, list[0] ?? { release, build, commander:'' }));
  }
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const string = { type: 'string' };
  const { values } = parseArgs({ options: { release: string, build: string, ai: string, mode: string,
    since: string, simulation: { type: 'boolean' }, replay: { type: 'boolean' } } });
  const { units, tiers, samples, ...summary } = report(values.simulation ? join(balanceRoot, 'ai') : balanceRoot, values);
  console.log(summary, join(balanceRoot, values.simulation ? 'ai' : '', 'reports'));
  if (summary.errors.length) process.exitCode = 1;
}
