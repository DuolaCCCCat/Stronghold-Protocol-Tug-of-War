// Passive hooks for the four original-economy diagnostic runs only.
import assert from 'node:assert/strict';

export function observer(seed, ticks) {
  const [side, from, to] = seed === 85 ? ['BLUE', 7000, 16199]
    : seed === 77 ? ['RED', 5085, 8956] : ['RED', 9641, 10200];
  const sign = side === 'BLUE' ? 1 : -1;
  let w, core;
  const units = new Map(), actions = new Map(), projectiles = new WeakMap();
  const damage = [], lethal = [], incoming = [], shots = [], fire = [];
  const main = u => u.task === 'main' && !u.extra && !u.minion;
  const inWindow = () => w.tick >= from && w.tick <= to;
  const deep = u => u?.side === side && (main(u) || u.golem) && sign * u.x >= 24;
  const round = x => Number(x.toFixed(3));
  const distance = u => round(Math.hypot(core.x - u.x, core.y - u.y));
  const label = v => v?.kind || (v?.golem ? 'giant' : v?.minion ? 'minion' : v?.task || 'unknown');
  function unit(u) {
    if (!units.has(u.id)) units.set(u.id, {
      id: u.id, name: u.name || u.unitId, born: u.deployed, lane: u.lane, giant: !!u.golem,
      melee: !!u.melee && !u.air, range: u.range, entry: w.tick, closest: distance(u),
      legal: 0, chosen: 0, first: null, aim: null,
    });
    return units.get(u.id);
  }
  function action(u) {
    const key = u.id + '/' + w.tick;
    if (!actions.has(key)) actions.set(key, {
      t: w.tick, id: u.id, dist: distance(u), parts: [],
    });
    return actions.get(key);
  }
  // Markers are unique in the frozen sources. No fields attached to actors or attacks.
  function instrument(file, insert) {
    if (file === 'combatSystem.js') {
      insert("if (u.family === '1500' && groundContact", "if (v.kind === 'boss') globalThis.r3.legal(u, d, targetReach(u, reach, v));");
      insert('if (!u.kind) aims.set(u,', 'globalThis.r3.choose(u, first);');
      insert('u.shot = tick;', 'globalThis.r3.begin(u, first);');
      insert('if (d > square(targetReach(u, reach, v))', "if (v.kind === 'boss') globalThis.r3.test(u, d, targetReach(u, reach, v), reach);");
    }
    if (file === 'traits.js') insert('u.shot = tick;', 'globalThis.r3.heal(u);');
    if (file === 'attacks.js') {
      insert('if (shot.release === world.tick)', 'globalThis.r3.queue(u, v, shot);');
      insert('beforeLanding(a, v);', 'globalThis.r3.impact(a);');
      const invalidSource = 'continue;\n      // A target can move';
      insert(invalidSource, '{ globalThis.r3.cancel(a, !u || u.hp <= 0 ? "dead" : u.epoch !== a.epoch ? "epoch" : "control"); ' +
        'continue; }\n      // A target can move', true);
      const clone = '{ ...a, resolved: true, target: target.id }';
      insert(clone, 'globalThis.r3.copy(a, ' + clone + ', target)', true);
      const retry = 'else if (u.retryMelee && !a.followup && !u.extraTargets?.length) u.cd = 0;';
      insert(retry, 'else { globalThis.r3.cancel(a, "reach"); ' + retry.slice(5) + ' }', true);
      const gone = 'else if (!v || v.hp <= 0) continue;';
      insert(gone, 'else if (!v || v.hp <= 0) { globalThis.r3.cancel(a, "flightLost"); continue; }', true);
      insert('// No projectile was fired.', 'globalThis.r3.cancel(a, !v || v.hp <= 0 ? "targetDead" : "invalid");');
    }
  }
  globalThis.r3 = {
    test(u, d, reach, raw) {
      if (!inWindow() || !deep(u)) return;
      const r = unit(u);
      const margin = round(Math.sqrt(d) - (u.recruit ? Math.min(reach, raw) : reach));
      r.margin = Math.min(r.margin ?? margin, margin);
      r.tested = (r.tested || 0) + 1;
    },
    copy(a, b, target) {
      const part = projectiles.get(a);
      if (part) {
        const child = { id: target.id, target: label(target), kind: b.kind };
        (part.children ??= []).push(child);
        projectiles.set(b, child);
      }
      return b;
    },
    legal(u, d, reach) {
      if (!inWindow() || !deep(u)) return;
      const r = unit(u);
      r.legal++;
      r.first ??= [w.tick, round(Math.sqrt(d)), round(reach), u.cd];
    },
    choose(u, v) {
      if (!inWindow() || !deep(u) || v !== core) return;
      const r = unit(u);
      r.chosen++;
      r.aim ??= [w.tick, u.cd];
    },
    begin(u, v) {
      if (!inWindow()) return;
      if (u === core) fire.push([w.tick, v.id, distance(v)]);
      if (!deep(u)) return;
      unit(u);
      Object.assign(action(u), { target: label(v), targetId: v.id, targetBorn: v.deployed,
        targetLane: v.lane, targetDist: round(Math.hypot(v.x - u.x, v.y - u.y)) });
    },
    heal(u) {
      if (inWindow() && deep(u)) action(u).target = 'heal';
    },
    queue(u, v, a) {
      if (!inWindow() || !deep(u)) return;
      const part = { target: label(v), id: v.id, kind: a.kind, due: a.release };
      action(u).parts.push(part);
      projectiles.set(a, part);
    },
    impact(a) {
      const part = projectiles.get(a);
      if (part) part.hit = w.tick;
    },
    cancel(a, reason) {
      const part = projectiles.get(a);
      if (part) Object.assign(part, { stop: w.tick, reason });
    },
  };
  return {
    instrument,
    start(world, bases, flags) {
      for (const name of ['combatSystem', 'attacks', 'traits', 'combatStats']) assert(flags.has(name + '.js'));
      w = world;
      core = bases.find(v => v.side !== side);
      assert(!w.onLaunch);
      w.onLaunch = (u, v, kind, a) => {
        const part = projectiles.get(a);
        if (part) part.launch = w.tick;
      };
    },
    loss(v, credit, src, lost, type) {
      if (!inWindow()) return;
      if (v === core) damage.push([w.tick, src.id ?? null, credit.unitId, lost, type, v.hp]);
      if (!deep(v)) return;
      const by = credit.kind || credit.structureKind || (credit.golem ? 'giant' : credit.ownerId ? 'army' : 'unknown');
      if (by === 'boss') incoming.push([w.tick, v.id, lost, v.hp, type]);
      if (v.hp <= 0) lethal.push({ t: w.tick, id: v.id, by, phase: v.phase, actor: v });
    },
    frame() {
      if (!inWindow()) return;
      for (const u of w.all) {
        if (!deep(u) || !(u.hp > 0)) continue;
        const r = unit(u);
        r.closest = Math.min(r.closest, distance(u));
        r.last = w.tick;
        if (u.form && u.form !== r.forms?.at(-1)?.[1]) (r.forms ??= []).push([w.tick, u.form]);
        if (main(u) && u.shot === w.tick) {
          const a = action(u);
          a.audit = true;
          if (!a.target) a.target = u.healTargets?.length ? 'possibleHeal' : 'unknown';
          shots.push([w.tick, u.id, a.target]);
        }
      }
      for (let j = lethal.length - 1; j >= 0 && lethal[j].t === w.tick; j--) {
        const l = lethal[j], u = l.actor;
        l.result = u.dead ? 'dead' : u.form === 'husk' ? 'husk' : u.phase > l.phase || u.revived || u.recoverEnd > w.tick ? 'revive'
          : u.hp > 0 ? 'saved' : 'unknown';
        if (u.hp > 0) l.remaining = u.hp;
        delete l.actor;
      }
    },
    finish() {
      if (seed === 85) {
        assert.equal(shots.length, 327);
        assert.equal(damage.length, 0);
      }
      if (seed === 77) assert.equal(damage[0][0], 8956);
      if (seed === 84) assert.equal(damage[0][0], ticks === 8 ? 9799 : 9761);
      return { side, from, to, units: [...units.values()], actions: [...actions.values()],
        shots, fire, incoming, lethal, damage };
    },
  };
}
