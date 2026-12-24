import { controlTicks, dist2, groundContact, untargetable } from './traits.js';
import { applyElement, effectiveAtk } from './element.js';
import { area, blast, chill, disabled, hurt, live, nearest, stun, summon } from './expansionEffects.js';

// [ASSUMED] Corridor equivalents for stage effects. Test both the caster's
// envelope and the footprint, including jumps, overlapping fields and crosses.
const within = (a, b, r = 6.5) => dist2(a, b) <= r * r;
const cross = (a, b) => Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 0.5;
const point = (v) => ({ x: v.x, y: v.y });
const closeEnemies = (w, u, r) => w.all.filter((v) => live(v) && v.side !== u.side && within(u, v, r));
const dogOf = (w, u) => w.all.find((v) => v.parentId === u.id && live(v) && within(u, v));
function slowAttack(v, tick, ticks, speed) {
  if (!v || v.kind || v.immuneDebuffs) return;
  v.slowAttackUntil = tick + controlTicks(v, ticks);
  v.raidAttackSpeed = -speed;
}

// [ASSUMED] A 4×4 square is centred on the nearest grid intersection.
// Break exact x ties towards enemy territory, including on the red side.
const DOMAIN_RADIUS = 2;
const inset = DOMAIN_RADIUS - 0.5;
function kingdomCenter(w, u, v, spread) {
  const dir = u.side === 'BLUE' ? 1 : -1;
  const [left, right] = w.c.map.corridor.walkableXBounds;
  const [lo, hi] = w.c.map.corridor.walkableYBounds;
  const x = dir * (Math.floor(dir * v.x) + 0.5);
  const y = v.y > 0 ? Math.ceil(v.y) - 0.5 : Math.floor(v.y) + 0.5;
  return {
    x: Math.max(left + inset, Math.min(right - inset, x)),
    y: Math.max(lo + inset + spread, Math.min(hi - inset - spread, y)),
  };
}
const inDomain = (p, v) => Math.abs(v.x - p.x) <= (p.r ?? DOMAIN_RADIUS) &&
  Math.abs(v.y - p.y) <= (p.r ?? DOMAIN_RADIUS);
// Same non-stacking ASPD penalty as BlackFog. A
// half-open lifetime avoids a 141st tick. Field ownership survives the caster.
export function applyZone(w, a) {
  const cores = a.kind === 'smoke' && w.all.filter((v) =>
    v.kind === 'boss' && v.trueSight && v.hp > 0 && !v.dead && !v.hidden && !v.waiting && !v.engineHidden);
  for (const v of w.all) {
    if (!live(v)) continue;
    if (a.kind === 'domain') {
      if (v.side === a.side || !inDomain(a, v)) continue;
      v.domainTick = w.tick;
      if (!v.immuneDebuffs) v.fieldSlow = Math.max(v.fieldSlow || 0, 50);
    } else if (within(a, v, a.r)) {
      if (w.tick < a.lit) v.revealUntil = Math.max(v.revealUntil || 0, a.lit);
      // Smoke resolves after the regular visibility pass. Keep core detection live.
      v.visible = !v.engineHidden && (w.tick < v.revealUntil || cores.some((core) =>
        core.side !== v.side &&
        within(core, v, core.trueSightRadiusTiles)));
    }
  }
}

// [ASSUMED] Aim at an occupied enemy tile. Count the actual square footprint
// only when casting, with distance and stable entity id breaking ties.
function kingdomSpot(w, u, targets, spread = 0) {
  const survivors = targets.filter((v) => live(v) && v.visible && !untargetable(v));
  let best, count = 0;
  for (const v of survivors) {
    const tile = kingdomCenter(w, u, v, spread);
    let hits = 0;
    for (const other of survivors) {
      if (Math.abs(other.x - tile.x) <= DOMAIN_RADIUS &&
          Math.abs(other.y - tile.y) <= DOMAIN_RADIUS + spread) hits++;
    }
    if (hits > count) {
      best = tile;
      count = hits;
    }
  }
  return best;
}
function kingdom(w, u, spot) {
  area(w, u, 'domain', spot, DOMAIN_RADIUS, 140);
  applyZone(w, w.fields.at(-1));
}
function serpentDomains(w, u, enemies) {
  const spot = kingdomSpot(w, u, enemies.sort(nearest(u)), 3);
  if (!spot) return;
  u.pendingDomains = false;
  // Keep the three overlapping fields on the enemy line, including near a rail.
  for (const offset of [-3, 0, 3]) kingdom(w, u, { x: spot.x, y: spot.y + offset });
}
function fool(w, u, near, due, pose) {
  const t = w.tick, s = u.adapted.skills.SummonKingdom;
  u.coreGuard = w.all.some((v) => live(v) && v.side === u.side && within(u, v) && /殆因|惘核/.test(v.name));
  if (disabled(u)) return;
  const targets = near.filter((v) => within(u, v, 6));
  if (u.pendingDomains) serpentDomains(w, u, targets);
  if (targets.some((v) => v.visible) && due(w, u, 'kingdom', s.first, s.cd)) {
    targets.sort(nearest(u));
    const fallback = targets.find((v) => v.visible);
    pose(w, u, 'B_Skill_1', 10, false);
    for (const v of targets) hurt(w, u, v, s.atk_scale, 'ARTS');
    kingdom(w, u, kingdomSpot(w, u, targets) ?? kingdomCenter(w, u, fallback, 0));
    for (let i = -1; i <= 1; i++) summon(w, u, 0, { x: u.x + i * 0.8, y: u.y });
  }
  if (!u.pronounced && u.hp * 2 < u.maxHp) {
    u.pronounced = true;
    pose(w, u, 'B_Skill_2', 10, false);
    // Replace instant defeat with a resistible hit. Domain overlap never multiplies it.
    for (const v of near) if (v.domainTick === t) {
      hurt(w, u, v, 3, 'ARTS');
      w.onNativeFx?.('operator', { key: 'enemy_hlystp_skill02_hit', ...point(v), r: 0.5 }, u.id);
    }
  }
}

function bombard(w, u, near, pose) {
  // RB has no block slots. Prefer tanks, then mass. Armour loss stands in for block loss.
  const v = !u.program ? near[0] : near.sort((a, b) => Number(b.role === '坦克') - Number(a.role === '坦克') ||
    b.mass - a.mass || nearest(u)(a, b))[0];
  if (!v) return;
  pose(w, u, 'B_Skill_1', 6, false);
  for (const other of near) if (cross(v, other)) {
    hurt(w, u, other, u.program ? 1.7 : 0.4, 'ARTS');
    other.breakUntil = w.tick + 50;
    w.onNativeFx?.('scorchBurst', { ...point(other), r: 0.6 }, u.id);
  }
}
function deployDog(w, u) {
  const current = [...w.all, ...(w.pendingChildren || [])].find((v) => v.parentId === u.id && v.dogModule && live(v));
  const [lo, hi] = w.c.map.corridor.walkableXBounds;
  const r = u.reinforcements[0].bodyRadius;
  const spot = { x: Math.max(lo + r, Math.min(hi - r, u.x + (u.side === 'BLUE' ? 1 : -1) * 0.85)), y: u.y };
  if (current) {
    if (!within(u, current)) Object.assign(current, spot, { fresh: true });
    u.paired = current.id;
  } else u.paired = summon(w, u, 0, spot);
}
function mechanist(w, u, near, due, pose) {
  if (u.contactTick === null) return;
  const t = w.tick, dog = dogOf(w, u);
  if (!u.paired && near.length && !disabled(u)) deployDog(w, u);
  if (u.dogRepair && t >= u.dogRepair) {
    u.dogRepair = 0;
    if (!dog) deployDog(w, u);
  }
  if (u.linkBroken) {
    if (dog) stun(dog, 25);
    u.linkBroken = false;
  }
  if (dog && u.phase === 2 && !dog.advanced) {
    Object.assign(dog, { advanced: true, idleClip: 'A_Idle', moveClip: 'A_Move', attackClip: 'A_Attack' });
  }
  if (disabled(u)) return;
  if (due(w, u, 'shield', 10, u.phase === 1 ? 200 : 150)) {
    if (!dog && !u.dogRepair) deployDog(w, u);
    u.hitShield = 7;
  }
  if (u.phase === 2) {
    if (!u.halfProgram && u.hp * 2 <= u.maxHp) {
      u.halfProgram = true;
      u.program = 3;
      u.clocks.salvo = t;
    }
    const contact = dog && near.find((v) => groundContact(dog, v));
    if ((u.program || contact) && near.length && due(w, u, 'salvo', 0, u.program ? 20 : 15)) {
      bombard(w, u, u.program ? near : [contact, ...near.filter((v) => v !== contact && cross(v, contact))], pose);
      if (u.program) u.program--;
    }
  }
  const focus = u.adapted.skills.MultiAttack;
  if (near.length && due(w, u, 'focus', focus.first, focus.cd)) {
    if (!dog && !u.dogRepair) deployDog(w, u);
    pose(w, u, u.phase === 1 ? 'A_Skill_1' : 'B_Skill_2', 8, false);
    u.focus = { id: near.sort(nearest(u))[0].id, end: t + 12 };
  }
  if (t < u.focus?.end && (u.focus.end - t) % 4 === 0) {
    const target = near.find((v) => v.id === u.focus.id);
    if (!target) return;
    w.onNativeFx?.('explode', { ...point(target), r: 1.5 }, u.id);
    for (const v of near) if (within(target, v, focus.projectile_range)) hurt(w, u, v, focus.atk_scale, 'PHYSICAL');
  }
}

export function sixthTick(w, u, enemies, due, pose) {
  const f = u.family, t = w.tick, b = u.adapted.b;
  const near = enemies.filter((v) => within(u, v));
  const contact = near.find((v) => groundContact(u, v));
  u.inContact = !!contact;
  if (u.recoverEnd > t) {
    if (f === '8010' && u.phase === 1) {
      if (!dogOf(w, u)) secondForm(w, u);
      else u.hp = Math.ceil(u.maxHp * (1 - (u.recoverEnd - t) / 51));
    }
    return;
  }
  if (f === '1603') fool(w, u, near, due, pose);
  if (f === '8010') mechanist(w, u, near, due, pose);
  if (f === '1191' && (u.pushed || u.tow?.until > t || u.warp))
    hurt(w, u, u, u.maxHp * 0.025 / Math.max(1, u.atk), 'TRUE');
  if (f === '1103') u.haste += u.layers * 5;
  if (f === '1093') u.def = u.origin.def + (contact ? b['Def.def'] : 0);
  if (f === '1075' && (u.hp < u.maxHp || u.awake)) {
    u.awake = true;
    u.speed = u.origin.speed * 2;
  }
  if (f === '1375' && !contact && t % 10 === 0) u.layers = Math.min(30, u.layers + 1);
  if (f === '5511' && u.contactTick !== null) {
    const boost = 1 - ((t - u.contactTick - (u.skillPause || 0)) % 100) / 100;
    u.haste += Math.round(200 * boost);
    u.speed = u.origin.speed * (1 + 2 * boost);
  }
  if (f === '1377') {
    if (due(w, u, 'music', 1, 180)) {
      u.hitShield = 5;
      u.musicEnd = t + 80;
    }
    u.atk = Math.round(u.origin.atk * (t < u.musicEnd ? 1.5 : 1));
    if (t >= u.musicEnd) u.hitShield = 0;
    for (const id of u.reflect || []) {
      const v = near.find((v) => v.id === id);
      if (v) hurt(w, u, v, 0.2, 'PHYSICAL');
    }
    u.reflect = null;
  }
  if (f === '1224') for (const v of w.all)
    if (live(v) && v.side === u.side && ['1220', '1221', '1360'].includes(v.family) && within(u, v, 5))
      v.supplyTick = t;
  if (disabled(u)) return;
  if (f === '2032' && u.received >= 5) {
    u.received -= 5;
    summon(w, u);
  }
  // Drain all pairs from simultaneous hits without recursive counterattacks.
  const threshold = b['CircleDamage.take_damage_cnt'];
  while (f === '2125' && threshold > 0 && u.received >= threshold) {
    u.received -= threshold;
    pose(w, u, 'Down', 6, false);
    blast(w, u, u, b['CircleDamage.range_radius'], b['CircleDamage.atk_scale'], 'ARTS',
      (v) => stun(v, u.adapted.stunTicks ?? 30));
  }
  if (f === '1104') {
    const targets = near.filter((v) => v.visible && within(u, v, 6))
      .sort((a, b) => effectiveAtk(b) - effectiveAtk(a) || a.id - b.id).slice(0, u.weakenTargets ?? (u.seventh ? 1 : 3));
    const weaken = u.adapted.skills.AtkDesWeaken;
    if (targets.length && due(w, u, 'weaken', weaken.first, weaken.cd)) {
      pose(w, u, 'Skill_1', 8, false);
      for (const v of targets) if (!v.immuneDebuffs) v.suppressedUntil = t + weaken.duration * 10;
    }
  }
  if (f === '10163' && near.some((v) => !v.air && v.visible && within(u, v, 5) &&
      (v.x - u.x) * (u.side === 'BLUE' ? 1 : -1) > 0) && due(w, u, 'rush', 50, 100)) {
    u.chargeReady = true;
    u.chargeLeft = 5;
  }
  if (f === '1409') {
    const aim = near.find((v) => v.visible && cross(u, v));
    if (aim && due(w, u, 'cross', 20, 100)) {
      u.bombPoint = point(aim);
      u.secondShell = t + 3;
    }
    if (u.bombPoint && [0, 3].includes(u.secondShell - t)) {
      for (const v of near) if (within(v, u.bombPoint, 1.1)) hurt(w, u, v, 0.7, 'PHYSICAL');
      w.onNativeFx?.('explode', { ...u.bombPoint, r: 1.1 }, u.id);
    }
  }
  if (f === '2139') {
    if (due(w, u, 'smoke', 0, 200)) {
      area(w, u, 'smoke', u, 2, 200);
      applyZone(w, w.fields.at(-1));
    }
    const flare = u.adapted.skills.Shining;
    if (near.length && due(w, u, 'flare', flare.first, flare.cd)) {
      const aim = near.sort(nearest(u))[0];
      pose(w, u, 'Skill', 7, false);
      for (const a of w.fields || []) if (a.kind === 'smoke' && within(u, a, 4) && within(aim, a, a.r)) {
        a.lit = t + 40;
        applyZone(w, a);
      }
      for (const v of near) if (within(v, aim, flare.projectile_range)) {
        v.visible = true;
        v.revealUntil = t + 40;
        hurt(w, u, v, 1, 'PHYSICAL');
      }
      w.onNativeFx?.('explode', { ...point(aim), r: flare.projectile_range }, u.id);
    }
    if (contact && due(w, u, 'blink', 20, 100)) u.warp = {
      x: contact.x + (contact.x < u.x ? -1 : 1) * (contact.radius + u.radius + 0.1),
      y: contact.y, origin: point(u), limit: 2.8,
    };
  }
}

function secondForm(w, u) {
  u.phase = 2;
  u.dogRepair = 0;
  u.hp = u.maxHp;
  u.recoverEnd = w.tick + 20;
  u.attackClip = 'B_Attack_1';
  u.atk = Math.round(u.origin.atk * 1.5);
  u.program = 3;
  u.clocks.salvo = w.tick;
  if (!dogOf(w, u)) deployDog(w, u);
}

export function reviveSixth(w, u) {
  if (u.phase !== 1 || !['1104', '1394', '8010'].includes(u.family)) return false;
  u.epoch = (u.epoch || 0) + 1;
  u.invulnerable = true;
  u.recoverEnd = w.tick + 50;
  u.stun = u.frozen = u.cold = u.cd = 0;
  u.hp = u.maxHp;
  let clip = 'Skill_2';
  if (u.family === '8010') {
    clip = 'Revive_Loop';
    u.hitShield = 0;
    u.linkBroken = true;
    if (!u.repaired && dogOf(w, u)) {
      u.repaired = true;
      u.hp = 1;
    } else secondForm(w, u);
  } else {
    u.phase++;
    if (u.family === '1394') {
      clip = 'Revive_2';
      const n = w.all.filter((v) => live(v) && within(u, v, 3) && v.afflictions?.length).length;
      u.pollution = Math.min(3, 1 + n);
      u.def = Math.round(u.origin.def * (1 + 0.3 * u.pollution));
    }
  }
  u.leaderPose = { clip, start: w.tick, until: u.recoverEnd, loop: true };
  return true;
}
export function witness(w, v, fallen) {
  if (v.side !== fallen.side || !live(v) || !within(v, fallen, 5)) return;
  if (v.family === '1103') {
    v.layers = Math.min(10, v.layers + 1);
    v.atk = Math.round(v.origin.atk * (1 + v.layers * 0.1));
  }
  if (v.family === '1603' && /不死的黑蛇/.test(fallen.name) && !v.serpent) {
    v.serpent = true;
    v.atk = Math.round(v.atk * 1.5);
    v.pendingDomains = true;
    serpentDomains(w, v, closeEnemies(w, v, 6));
  }
}
export function leaveSixth(w, u) {
  const f = u.family, b = u.adapted.b;
  if (f === '1191' || f === '1385')
    blast(w, u, u, 1.6, b['boom.atk_scale'] || 1, 'ARTS', (v) => chill(v, f === '1191' ? 5 : 10), true);
  if (f === '1203') blast(w, u, u, 1.6, 1, 'ARTS', (v) => slowAttack(v, w.tick, 150, 50));
  if (f === '1437') {
    const roll = ((Math.imul(u.dodgeSeed, 1664525) + 1013904223) >>> 0) / 4294967296;
    summon(w, u, roll < 0.2 ? 0 : roll < 0.7 ? 1 : 2);
  } else if (u.reinforcements && !['8010', '1603', '2032'].includes(f)) {
    const count = f === '1207' ? Math.max(1, 4 - u.turns)
      : b['DeadSpawn.cnt'] || b['deathrattle.cnt'] || b['Summon.cnt'] || 1;
    for (let i = 0; i < count; i++) summon(w, u);
  }
}

export function releaseSixth(w, a, u, v, opening) {
  const p = a.payload, f = u.family;
  p.sixth = true;
  if (f === '1603' && v.domainTick === w.tick) a.scale *= 2.5;
  if (f === '1059' && v.kind) a.scale *= 1.8;
  if (f === '1229' || f === '1225') p.element = ['apoptosis', f === '1229' ? 0.37 : 0.3];
  if (f === '1225' && u.chainTargets) p.chainTargets = u.chainTargets;
  if (f === '1361') {
    // The shell lands at its original aim point even if the target leaves or dies.
    area(w, u, 'shell', v, 1.1, 40, 1);
    a.cancel = true;
    w.onLaunch?.(u, v, 'lob', a);
  }
  if (f === '1375') {
    a.scale *= 1 + u.layers * 30 / Math.max(1, u.adapted.rawAtk);
    u.layers = 0;
  }
  if (f === '1207' && u.turns <= 4) a.scale *= 1 + u.adapted.b['AtkUp.atk'];
  if (f === '1362' && u.turns % 3 === 0) for (const other of closeEnemies(w, u, 1.5)) stun(other, 40);
  if (f === '2032' && u.turns % 3 === 0) summon(w, u);
  if (f === '1394') p.pollution = u.pollution;
  if (f === '1388' && opening) {
    a.scale *= 1.5;
    p.snow = true;
    a.fxKind = 'iceSpike';
    Object.assign(u, { range: 0.8, melee: true, idleClip: 'B_Idle', moveClip: 'B_Move', attackClip: 'B_Attack', fxKind: 'smash' });
  }
}

export function landSixth(w, p, v) {
  if (p.family === '1095' && !v.kind && !v.immuneDebuffs) v.ripped = (v.ripped || 0) + 15;
  if (p.pollution) hurt(w, p, v, 0.1 * p.pollution, 'ARTS');
  if (p.snow) for (const other of closeEnemies(w, p, 6.5))
    if (other !== v && cross(other, v) && within(other, v, 1.6)) hurt(w, p, other, 1.5, 'PHYSICAL');
  if (p.family !== '1225') return;
  const seen = new Set([v]);
  let from = v;
  for (let i = 1; i < (p.chainTargets ?? 4); i++) {
    const next = closeEnemies(w, p, 6.5).filter((o) => !seen.has(o) && within(o, from, 1.6)).sort(nearest(from))[0];
    if (!next) break;
    const scale = 0.85 ** i;
    w.onLaunch?.(from, next, 'arts', { fxKind: 'lightning' });
    if (hurt(w, p, next, scale, 'ARTS') !== 0) applyElement(w, next, 'apoptosis', p.atk * 0.3 * scale, p);
    seen.add(next);
    from = next;
  }
}
