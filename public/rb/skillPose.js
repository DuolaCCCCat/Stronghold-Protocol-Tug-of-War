// Interpolate height from the same tick for the skeleton, bars, particles and targeting markers.
export function elevation(u, tick, flight) {
  if (u.lift) {
    const age = tick - u.lift.start, left = u.lift.until - tick;
    const k = Math.max(0, Math.min(1, age / 3, left / 4));
    return k * k * (3 - 2 * k) * (flight + 0.12 * Math.sin(age * 0.45));
  }
  if (u.air) return flight;
  if (!u.operation) return 0;
  const type = u.casting.type;
  if (type === 'nearl2' && tick < u.effectAt)
    return 2.2 * (1 - ((tick - u.castStart) / u.casting.windup) ** 2);
  if (type === 'monstr' && tick < u.effectAt)
    return 1.4 * Math.sin(Math.PI * (tick - u.castStart) / u.casting.windup);
  if (type === 'yato2' && tick >= u.effectAt && tick < u.castUntil)
    return 0.85 * Math.sin(Math.PI * (tick - u.effectAt) / u.casting.active);
  if (type === 'aglna2' && tick >= u.castStart + 10 && tick < u.castUntil)
    return Math.max(0, Math.min(1, (tick - u.castStart - 10) / 8, (u.castUntil - tick) / 6));
  return 0;
}

// The interval sets when another shot can begin. It never stretches a short clip.
export function normalMotion(u, tick, moving) {
  if (!u.shot || moving || u.pose || u.skillShot === u.shot || !u.cd || u.lift || u.stun || u.frozen || u.engineStun || u.engineFrozen) return null;
  const elapsed = (tick - u.shot) / 10;
  const seconds = u.shot === u.nativeCast && u.nthTiming ? u.nthTiming.seconds : (u.attackSeconds ?? 0.8);
  return elapsed >= 0 && elapsed < Math.min(seconds, u.interval / 10) ? { elapsed, seconds } : null;
}

// Enemy casts (including both halves of a blink) use the same clock as
// operator casts. Pass the exact clip to Spine, even in shared-pose crowds.
export function combatPose(u, tick) {
  if (u.sword && tick < u.born + 6) return { clip: 'Start', start: u.born, loop: false };
  if (u.stun || u.frozen || u.engineStun || u.engineFrozen) return null;
  if (u.flyPulse && u.bombAt != null) {
    // Attack's OnAttack event is at 0.567 s. Match the three-tick descent
    // without stopping the flight animation's world-space translation.
    const start = u.bombAt - u.flyPulse.interval;
    if (tick >= start && tick < start + 7) return { clip: 'Attack', start, rate: 2, loop: false };
  }
  if (tick < u.spinEnd) return tick < u.spinStart + 4
    ? { clip: 'B_Skill_Begin', start: u.spinStart, loop: false }
    : { clip: 'B_Skill_Loop', start: u.spinStart + 4, loop: true };
  return u.enginePose || u.leaderPose || skillPose(u, tick);
}

// One shot clips use the simulation clock so the same frame can be restored after reconnect.
export function skillPose(u, tick) {
  const s = u.casting;
  if (!s || !(tick < u.poseUntil)) return null;
  let start = u.castStart;
  for (const p of s.intro || []) {
    if (tick < start + p.ticks) return { clip: p.clip, start, loop: false, ...(s.type === 'nearl2' && { rate: 2 }) };
    start += p.ticks;
  }
  const end = u.lastShotUntil || u.castUntil;
  if (tick >= end) return s.end ? { clip: s.end, start: end, loop: false } : null;
  if (s.idle || s.ammo) {
    const age = tick - u.skillShot;
    const interval = u.cd > 0 ? age + u.cd : s.interval;
    if (age < Math.min(s.cycle, interval) && u.skillShot >= u.effectAt)
      return { clip: u.oniClip || s.clip, start: u.skillShot, loop: false, rate: Math.max(1, s.cycle / interval) };
    if (u.moving && !['aglna2', 'closur', 'leizi2', 'monstr'].includes(s.type)) return null;
    return { clip: s.idle || 'Skill_3_Idle', start, loop: true };
  }
  if ((s.permanent || s.type === 'calcification') && u.moving) return null;
  return { clip: s.clip, start, loop: s.channelled || s.permanent || s.active > s.cycle };
}
