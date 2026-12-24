// [ASSUMED] One local cache per browser. A different match or seat falls
// back to a full packet. IndexedDB is optional and never blocks socket open.
export function recoveryStore(db = globalThis.indexedDB) {
  let opened, last = -Infinity;
  const ready = new Promise((resolve) => {
    if (!db) return resolve();
    const req = db.open('rb-recovery', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('match');
    req.onerror = req.onblocked = () => resolve();
    req.onsuccess = () => {
      opened = req.result;
      opened.onversionchange = () => opened.close();
      resolve(opened);
    };
  }).catch(() => null);
  return {
    async read() {
      try {
        const conn = await ready;
        if (!conn) return;
        const [view, checkpoint] = await new Promise((resolve, reject) => {
          const tx = conn.transaction('match'), store = tx.objectStore('match');
          const a = store.get('view'), b = store.get('safe');
          tx.oncomplete = () => resolve([a.result, b.result]);
          tx.onabort = reject;
        });
        if (!view?.id || !view.c || !view.pool) return;
        const saved = checkpoint?.id === view.id && checkpoint.slot === view.slot ? checkpoint.saved : null;
        return { ...view, saved, tick: saved?.tick ?? 0 };
      } catch { /* A disabled or incompatible store just costs a replay. */ }
    },
    save(g, capture, force = false, cutover = false) {
      const w = g.world;
      if (!opened || !g.matchId || !w || w.tick > g.tick || g.catching && !cutover ||
          !force && w.tick >= last && w.tick - last < 100) return;
      last = w.tick;
      try {
        const id = g.matchId, slot = g.slot, saved = capture(w, cutover);
        const tx = opened.transaction('match', 'readwrite'), store = tx.objectStore('match');
        // A visual snapshot may include native units. Never advance this
        // projection. Only the last safe checkpoint may resume simulation.
        const preview = !saved && { all: w.all, tick: w.tick, warnings: w.warnings,
          fields: w.fields, pollution: w.pollution, kitFx: w.kitFx, finale: w.finale };
        store.put({ id, slot, c: g.c, pool: g.pool, preview }, 'view');
        if (saved) store.put({ id, slot, saved }, 'safe');
      } catch { /* quota, shutdown or structured-clone failure */ }
    },
  };
}

export function reconnectState(stage, elapsed, done = 0, total = 0) {
  const ratio = total ? Math.max(0, Math.min(1, done / total)) : 0;
  const progress = { connect:5, sync:18, replay:25 + 65 * ratio, assets:90 + 9 * ratio };
  const percent = stage === 'ready' ? 100 : total > 0 && stage in progress ? Math.round(progress[stage]) : null;
  return { stage, elapsed, done, total, percent, timedOut: elapsed >= 15000 && stage !== 'ready' };
}

export function timed(promise, ms = 12000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('resource timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Only a completed application frame can schedule its successor. A simulation
// exception propagates to the browser and stops the loop.
export function frameLoop(frame, request = requestAnimationFrame) {
  let started = false;
  function tick(now) {
    let completed = false;
    try {
      frame(now);
      completed = true;
    } finally {
      if (completed) request(tick);
    }
  }
  return () => {
    if (started) return;
    started = true;
    request(tick);
  };
}

export function drawFrame(scene, game, time, shot, onError) {
  try {
    return scene.draw(game, time, shot);
  } catch (error) {
    onError(error);
    return false;
  }
}

// Only requested, visible models enter this queue. Deduplication belongs to
// the bridge's skeleton cache. A failure must free a slot for the next one.
export function loadQueue(limit = 12) {
  const queue = [];
  let running = 0;
  function pump() {
    while (queue.length && running < limit) {
      const { load, resolve, reject } = queue.shift();
      running++;
      Promise.resolve().then(load).then(resolve, reject).finally(() => { running--; pump(); });
    }
  }
  return (load) => new Promise((resolve, reject) => {
    queue.push({ load, resolve, reject });
    pump();
  });
}
