import { Worker } from 'node:worker_threads';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { FRONT, STORM_LIMIT, MINES, mineRate20 } from '../../shared/rb_threeLane.js';

// Vote on the actual ten frames, never on an amount or on open-ended ownership.
// 0 neutral, 1/2 producing blue/red, 3/4 occupied but contested.
export class LaneLedger {
  constructor() {
    this.through = 0;
    this.disputes = [];
    this.checking = null;
    this.mines = [0, 0];
    this.giant = null;
    this.pending = new Map();
    this.log = [];
    this.retried = new Set();
    this.replayedWaves = new Set();
  }
  report(room, slot, m) {
    const last = room.c.lanes.standard && m.tick === room.c.lanes.stop - 1;
    if (room.finalWorld) return;
    if (m.matchId !== room.matchId || !room.quorum || room.bots.has(slot) ||
        room.seats[slot]?.ws?.readyState !== 1 || !Number.isInteger(m.tick) ||
        m.tick <= this.through || m.tick > room.tick || m.tick > room.c.lanes.limit ||
        !['', 'BLUE', 'RED', 'DRAW'].includes(m.winner) || (!m.winner && m.tick % 10 && !last)) return;
    if (m.tick === room.c.lanes.limit && !m.winner) return;
    const n = (m.tick - 1) % 10 + 1;
    if (typeof m.frames !== 'string') return;
    if (room.c.lanes.front) {
      if (m.frames.length !== n || !/^[0-4]+$/.test(m.frames)) return;
    } else if (m.frames.length !== n * 3 || !/^([0-4][0-4][0-2])+$/.test(m.frames)) return;
    const start = m.tick - n;
    const ballot = this.pending.get(start) ?? new Map();
    this.pending.set(start, ballot);
    const key = m.frames + '/' + m.winner;
    ballot.set(slot, key);
    this.drain(room);
  }
  drain(room) {
    const before = this.through;
    while (!this.worker && room.quorum && !room.winner && this.pending.has(this.through)) {
      const ballot = this.pending.get(this.through);
      const counts = new Map();
      for (const [slot, key] of ballot) {
        if (room.seats[slot]?.ws?.readyState !== 1 || room.bots.has(slot)) {
          ballot.delete(slot);
          continue;
        }
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      // Disconnecting one camp must not turn its rival's disputed vote into consensus.
      const required = this.checking == null ? room.quorum : Math.max(room.quorum, this.retryQuorum);
      const agreement = [...counts].find(([, count]) => count >= required);
      if (!agreement) {
        if (counts.size > 1 && !this.retried.has(this.through)) this.retry(room, ballot);
        break;
      }
      if (this.checking != null) {
        clearTimeout(this.retryTimer);
        this.status(room, null);
      }
      const [frames, winner] = agreement[0].split('/');
      this.credit(room, { frames, winner });
    }
    // Coalesce contiguous confirmations. Terminal frames are sent by finish().
    if (this.through !== before && !room.winner) room.sendLaneIncome();
  }
  credit(room, { frames, winner }) {
    this.pending.delete(this.through);
    const front = room.c.lanes.front;
    for (let i = 0; i < frames.length; i += front ? 1 : 3) {
      this.through++;
      if (front) {
        // Standard pays only salary, never kill or capture bonuses.
        if (room.c.lanes.standard) continue;
        const code = Number(frames[i]);
        if (code === 0) continue;
        if (code <= 2) {
          const ready = this.supply ? this.supply.tick + FRONT.rest : FRONT.first;
          if (!this.giant && this.through >= ready + STORM_LIMIT / FRONT.capture - 1)
            this.giant = { side: code === 1 ? 'BLUE' : 'RED', tick: this.through };
        } else if (this.giant?.side === (code === 3 ? 'BLUE' : 'RED')) {
          const side = code === 3 ? 'RED' : 'BLUE';
          for (const p of room.players) if (p?.side === side) room.credit(p, FRONT.supply * 20);
          this.supply = { side, tick: this.through };
          this.giant = null;
        }
        continue;
      }
      const summon = frames[i + 2];
      if (summon !== '0') this.giant = { side: summon === '1' ? 'BLUE' : 'RED', tick: this.through };
      for (let j = 0; j < 2; j++) {
        const owner = frames[i + j];
        this.mines[j] = Number(owner);
        if (owner !== '1' && owner !== '2') continue;
        const amount = mineRate20(room.c.lanes, this.through, MINES[j]);
        for (const p of room.players)
          if (p?.side === (owner === '1' ? 'BLUE' : 'RED')) room.credit(p, amount);
      }
    }
    this.log.push({ tick: this.through, frames, winner });
    if (winner) room.finish(winner, this.through);
  }
  close() {
    clearTimeout(this.limitTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.timeout);
    this.worker?.terminate();
    this.worker = null;
    this.checking = null;
    this.pending.clear();
  }
  // [ASSUMED] A stalled last heartbeat also needs a bound, even when one
  // participant sends no further packets or all votes omit the winner.
  atLimit(room) {
    this.limitTimer = setTimeout(() => this.verify(room), 6000);
    this.limitTimer.unref();
  }
  status(room, tick) {
    this.checking = tick;
    room.broadcast({ type: M.S2C_LANE_CHECK, checking: tick });
  }
  retry(room, ballot) {
    this.retried.add(this.through);
    this.retryQuorum = room.quorum;
    room.hashMismatch = true;
    this.disputes.push({ from: this.through, initial: [...ballot] });
    this.status(room, this.through + 1);
    for (const slot of ballot.keys()) room.sync(slot);
    // [ASSUMED] Allow the full client replay to repair transient divergence.
    this.retryTimer = setTimeout(() => this.verify(room), 2000);
    this.retryTimer.unref();
  }
  verify(room) {
    if (room.winner || room.finalWorld || room.ledger !== this || this.worker || room.tick <= this.through) return;
    clearTimeout(this.retryTimer);
    clearTimeout(this.limitTimer);
    room.hashMismatch = true;
    const start = this.through, target = room.tick;
    const entry = { from: start, target, votes: [...(this.pending.get(start) || [])] };
    this.disputes.push(entry);
    this.status(room, start + 1);
    const abort = (reason) => {
      if (room.winner || room.ledger !== this || this.checking == null) return;
      entry.failure = reason;
      room.finish('INVALID', room.tick);
    };
    try {
      const worker = this.worker = new Worker(new URL('./laneReplay.js', import.meta.url), {
        workerData: { c: room.c, pool: room.pool, history: room.history, tick: target }, execArgv: [],
      });
      // [ASSUMED] Wall-clock bound. A failed audit cannot award a win or draw.
      this.timeout = setTimeout(() => abort('timeout'), 60000);
      worker.once('error', () => abort('worker-error'));
      worker.once('exit', () => { if (this.worker === worker) abort('worker-exit'); });
      worker.once('message', (verified) => {
        if (room.winner || room.ledger !== this || this.worker !== worker) return;
        const last = verified.at(-1);
        if (!last || last.tick <= start || (target === room.c.lanes.limit && !last.winner) ||
            this.log.some((v, i) => v.tick !== verified[i]?.tick || v.frames !== verified[i].frames ||
              v.winner !== verified[i].winner)) return abort('prefix-mismatch');
        clearTimeout(this.timeout);
        this.worker = null;
        entry.confirmed = last.tick;
        this.status(room, null);
        for (const v of verified.slice(this.log.length)) this.credit(room, v);
        if (room.winner) return;
        if (room.tick >= room.c.lanes.limit) this.atLimit(room);
        room.seats.forEach((s, i) => { if (s?.ws?.readyState === 1) room.sync(i); });
        this.drain(room);
      });
    } catch {
      abort('worker-start');
    }
  }
}
