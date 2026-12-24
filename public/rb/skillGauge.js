// Match the snapshot's sp / spMax / active / ammo contract, using only the RB simulation clock.
export function skillGauge(u, tick) {
  if (!(u.hp > 0) || u.waiting || u.preview || u.kind) return null;
  const s = u.casting;
  if (u.ammoMax && (u.nativeAmmo || (u.castUntil > tick && u.rounds > 0)))
    return { ammo: [u.rounds, u.ammoMax], active: true, sp: u.rounds, spMax: u.ammoMax };
  if (!s) {
    if (u.salvo) return charging(u.salvoReady, u.salvo.cd, tick);
    if (u.drumEvery) return gauge((u.beats || 0) % u.drumEvery, u.drumEvery - 1);
    return null;
  }
  if (u.lockUntil > tick) return gauge(u.lockUntil - tick, s.lockTicks, true);
  if (!s.ammo && u.castUntil > tick) {
    if (s.permanent) return gauge(1, 1, true);
    return gauge(Math.min(s.active, u.castUntil - tick), s.active, true);
  }
  if (s.channelled) return u.contactTick === null ? gauge(0, s.cooldown) : charging(u.castReady, s.cooldown, tick);
  if (s.type === 'phenxi' && u.castStart == null)
    return gauge(u.contactTick == null ? 0 : Math.min(30, tick - u.contactTick), 30);
  if (s.attackCost) return gauge(u.shieldSp || 0, s.attackCost);
  if ((s.type === 'calcification' || s.type === 'veil') && u.contactTick === null) return gauge(s.initialSp * 10, s.cooldown);
  if (s.recruit || s.type === 'veil' || s.type === 'oni' || s.type === 'calcification') return charging(u.castReady, s.cooldown, tick);
  if (s.type === 'bind' && u.castStart != null) return null;
  // A reactive skill spends a charge when hit. Charges refill on their own clock.
  if (s.charges) return charging(u.nextCharge, s.cooldown, tick);
  if (s.ammo && s.type !== 'dawn' && u.ammoMax)
    return charging(u.castReady, s.cooldown - s.active, tick);
  // In RB a normal cycle includes the casting time. Only its remaining ticks recharge SP.
  const spent = !s.ammo && u.castUntil > u.castStart ? u.castUntil - u.castStart : 0;
  return charging(u.castReady, s.cooldown - spent, tick);
}

function gauge(sp, spMax, active = false) {
  return { sp: Math.min(spMax, Math.max(0, sp)), spMax, active, ammo: null };
}
function charging(ready, cost, tick) {
  return cost > 0 ? gauge(cost - Math.max(0, (ready ?? tick) - tick), cost) : gauge(1, 1);
}
