
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : d));

function pairOf(v) {
  if (Array.isArray(v)) return [num(v[0]), num(v[1])];
  if (v && typeof v === 'object') return [num(v.row ?? v.r), num(v.col ?? v.c)];
  return null;
}

export function normalizeRoute(r) {
  if (!r) return null;
  const m = String(r.motion ?? r.m ?? 'W').toUpperCase();
  const motion = m.startsWith('F') ? 'FLY' : 'WALK';
  const start = pairOf(r.start ?? r.s ?? r.startPosition);
  const end = pairOf(r.end ?? r.e ?? r.endPosition);
  const cps = [];
  if (Array.isArray(r.steps) && r.steps.length) {
    for (const st of r.steps) {
      const t = String(st.t ?? st.type ?? 'move').toUpperCase();
      cps.push({ type: normCpType(t), pos: pairOf(st.p ?? st.pos) ?? [0, 0], time: num(st.s ?? st.time, 0) });
    }
    portalAppear(cps);
    return { motion, start, end, checkpoints: cps };
  }
  for (const cp of r.checkpoints ?? r.cp ?? []) {
    if (Array.isArray(cp) && typeof cp[0] === 'number') {
      cps.push({ type: 'MOVE', pos: [num(cp[0]), num(cp[1])], time: 0 });
    } else if (Array.isArray(cp)) {
      const [type, a, b, t] = cp;
      cps.push({ type: normCpType(type), pos: [num(a), num(b)], time: num(t, 0) });
    } else if (cp && typeof cp === 'object') {
      cps.push({ type: normCpType(cp.type), pos: pairOf(cp.pos ?? cp.position ?? [cp.row, cp.col]) ?? [0, 0], time: num(cp.time ?? cp.t, 0) });
    }
  }
  portalAppear(cps);
  return { motion, start, end, checkpoints: cps };
}

function portalAppear(cps) {
  for (let i = 0; i < cps.length; i++) {
    if (cps[i].type !== 'DISAPPEAR') continue;
    let j = i + 1;
    while (j < cps.length && cps[j].type === 'WAIT') j++; // loop-cap: checkpoint index
    if (cps[j] && cps[j].type === 'MOVE') cps.splice(j, 0, { type: 'APPEAR', pos: cps[j].pos.slice(), time: 0 });
  }
}

function normCpType(t) {
  const s = String(t ?? 'MOVE').toUpperCase();
  if (s.includes('DISAPPEAR')) return 'DISAPPEAR';
  if (s.includes('APPEAR')) return 'APPEAR';
  if (s.includes('WAIT')) return 'WAIT';
  return 'MOVE';
}
