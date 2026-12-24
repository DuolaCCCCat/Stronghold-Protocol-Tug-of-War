// Mobile leaders are independent of the victory structures. 10 simulation ticks per second.
// Only scalar ids and coordinates cross frames, including during phase changes.
import { aimBonus, cappedRange } from '../../shared/rb_rules.js';
import { inheritCredit } from './combatStats.js';
import { chill } from './expansionEffects.js';
import { canReceiveHealing, damage, dist2, local, restore, untargetable } from './traits.js';
import { attack } from './attacks.js';
import { rollKey } from './standardOrder.js';

function foes(w, u, r) {
  return w.all.filter(
    (v) => v.side !== u.side && !v.kind && !v.waiting && v.hp > 0 && v.visible && !untargetable(v) && dist2(u, v) <= r * r,
  );
}
function anim(w, u, clip, loop = false) {
  const duration = u.bossData.clips[clip];
  if (!duration) return;
  u.leaderPose = { start: w.tick, clip, loop, until: w.tick + duration };
  u.moving = false;
}
function blast(w, u, p, r, scale, type = 'ARTS') {
  const effect = p.token === 'tear' ? 'ripple' : u.leader === '1528' ? 'bombard' :
    type === 'ARTS' ? 'scorchBurst' : 'explode';
  w.onNativeFx?.(effect, { x: p.x, y: p.y, r }, p.token ? p.id : u.id);
  for (const v of w.all) {
    if (v.side === u.side || v.kind || v.waiting || v.hp <= 0 || !v.visible || dist2(v, p) > r * r) continue;
    if (damage(u, v, w.c, scale, type)) w.onImpact?.(u.id, v, type);
  }
}
function fire(w, u, v, scale, type, area = false) {
  attack(w, { ...u, cd: 1, windupTicks: 0, damageType: type }, v, scale, area);
}
function summon(w, u, key) {
  const d = u.bossData.token;
  if (!d) return;
  const hp = Math.round(u.maxHp * 0.23);
  const token = {
    ...d,
    id: ++w.serial,
    unitId: d.modelId,
    side: u.side,
    ownerId: u.ownerId,
    owner: u.id,
    token: key,
    role: '首领召唤物',
    supportOnly: true,
    abilityText: {
      tear: '每 3 秒为 5 格内的伊莎玛拉恢复 25 点能量，并在周围 1.4 格造成法术伤害。变身或存在超过 15 秒后消失。',
      machine: '接近敌人或经过 8 秒后引爆，在周围 1.5 格造成召唤者攻击力 75% 的物理伤害。',
      lotus: '短途前进，接触时减速至多 3 个敌人 2 秒。每次接触新目标后自身移动变慢。',
    }[key],
    x: u.x,
    y: u.y,
    radius: d.bodyRadius ?? 0.34,
    range: 0,
    atk: 0,
    def: 0,
    res: 0,
    hp,
    maxHp: hp,
    baseX: u.x,
    taunt: 1,
    born: w.tick,
    traits: [],
    fresh: true,
    minion: true,
    speed: key === 'tear' ? 0 : key === 'lotus' ? 1.6 : 0.7,
    air: false,
    cd: 0,
    interval: 10,
    tier: u.tier,
  };
  w.all.push(inheritCredit(token, u));
  return token.id;
}
export function moveToken(w, u) {
  const dir = u.side === 'BLUE' ? 1 : -1,
    age = w.tick - u.born;
  const owner = w.all.find((v) => v.id === u.owner && v.hp > 0);
  if (u.token === 'tear') {
    u.moving = false;
    u.rooted = true;
    if (!owner || owner.stage !== 1 || age > 150) {
      u.hp = 0;
      return;
    }
    if (age > 0 && age % 30 === 0 && local(u, owner)) {
      owner.charge = Math.min(owner.bossData.skills.change.cost, owner.charge + 25);
      w.onLaunch?.(u, owner, 'heal');
      blast(w, owner, u, 1.4, 0.3);
    }
    return;
  }
  if (!owner || age > 100) {
    u.hp = 0;
    return;
  }
  const touch = foes(w, u, 1.2);
  if (u.token === 'lotus') {
    u.loaded ??= [];
    for (const v of touch)
      if (u.loaded.length < 3 && !u.loaded.includes(v.id)) {
        u.loaded.push(v.id);
        w.onLaunch?.(u, v, 'pulse');
        v.slow = Math.max(v.slow || 0, 20);
      }
    if (age >= 60 || (u.x - u.baseX) * dir >= 5) {
      u.hp = 0;
      return;
    }
  } else if (touch.length || age >= 80) {
    blast(w, owner, u, 1.5, 0.75, 'PHYSICAL');
    u.hp = 0;
    return;
  }
  u.dx = dir * (u.token === 'lotus' ? 0.16 / (1 + u.loaded.length * 0.5) : 0.07 + age * 0.003);
  u.dy = 0;
  u.facing = dir;
  u.moving = true;
}
export function initLeader(u) {
  if (!u.leader) return;
  u.stage = 1;
  u.bossHits = [];
  if (u.leader === '2039') {
    u.charge = 0;
    u.originalHealth = u.maxHp;
  }
  if (u.leader === '1506') {
    u.march = { def: u.def, res: u.res, atk: u.atk };
    u.def = Math.round(u.def * (u.bossData.marchDefScale ?? 1.6));
    u.res = Math.min(60, u.res * 2);
  }
  u.phaseName = {
    2039: '伊莎玛拉',
    1503: '日冕',
    1506: '行军姿态',
    3002: '烈焚灼息',
    1528: '专注',
    2082: '圣城照护仪礼',
    2089: '入定',
  }[u.leader];
  if (u.leader === '2089') {
    u.range = 4.5 + aimBonus(u);
    u.fires = [];
    u.threshold = 0.75;
  }
  if (u.leader === '1528') {
    u.charge = 0;
    u.focusCount = 0;
    u.evasion = 0;
  }
}
function stage(u, n, name, idle, move, clip, range) {
  Object.assign(u, {
    stage: n,
    phaseName: name,
    idleClip: idle,
    moveClip: move,
    attackClip: clip,
    range,
    targetMask: range < 2 ? 'GROUND' : 'ALL',
    cd: 0,
    stun: 0,
    cold: 0,
    frozen: 0,
    bossHits: [],
    shot: undefined,
    leaderPose: null,
  });
}
export function revive(w, u) {
  if (u.golem) return false;
  if (u.leader === '1510' && u.stage === 1) {
    stage(u, 2, '冬痕', 'Idle', 'Move', 'Attack', u.range);
    u.atk = Math.round(u.atk * (1 + u.bossData.bb['reborn.atk']));
    u.recover = w.tick + 30;
    u.safeUntil = u.recover + 30;
    u.hp = u.maxHp;
    u.invulnerable = true;
    u.iceAt = u.recover + 10;
    anim(w, u, 'Skill_3');
    return true;
  }
  if (u.leader === '2039' && u.stage === 2) {
    stage(u, 1, '伊莎玛拉', 'Idle', 'Move', 'Attack', u.range);
    Object.assign(u, u.savedForm);
    u.nextTear = w.tick + u.bossData.skills.Corrupt.initial;
    u.changeReady = w.tick + u.bossData.skills.change.cooldown;
    u.safeUntil = w.tick + 50;
    u.invulnerable = true;
    u.charge = 0;
    u.hp = Math.max(1, Math.round(u.maxHp * u.bossData.bb['Reborn.hp_ratio']));
    return true;
  }
  if (u.leader === '1506' && u.stage === 1) {
    stage(u, 2, '重整', 'Idle_2', 'Move_2', 'Attack_2', 1.1);
    Object.assign(u, u.march);
    u.taunt = 0;
    u.hp = u.maxHp;
    u.recover = w.tick + 90;
    u.safeUntil = w.tick + 120;
    u.invulnerable = true;
    u.nextSpear = u.recover + u.bossData.skills['throwspear[Rage]'].initial;
    u.interval = Math.max(5, u.interval - 4);
    u.atk = Math.round(u.atk * 1.2);
    anim(w, u, 'revive_1');
    return true;
  }
  if (u.leader === '1528' && u.stage === 1) {
    stage(u, 2, '浮游炮再起', 'Die_Idle', 'Move_2', 'Attack_2', u.phaseRange ?? 4);
    u.unshielded = 0;
    u.recover = w.tick + Math.round(u.bossData.bb['Reborn.duration'] * 10);
    u.safeUntil = u.recover + Math.round(u.bossData.bb['Reborn.invincible'] * 10);
    anim(w, u, 'Die');
  } else if (u.leader === '2082' && u.stage === 1) {
    stage(u, 2, '自动导引仪礼', 'C2_Idle', 'C2_Move', 'C2_Attack', u.phaseRange ?? 4);
    // [ASSUMED] Protect the first second of the sweep, then retain the three-hit shield.
    u.safeUntil = w.tick + 50;
    u.sweep = w.tick + 40;
    u.deploy = w.tick + 200;
    u.hitShield = 3;
    anim(w, u, 'C1_Die');
  } else if (u.leader === '2089' && u.stage === 2) {
    stage(u, 3, '无忧觉', 'C_Idle', 'C_Move', 'C_Attack', 1.2);
    // [ASSUMED] Protect C_Revive and the short displacement, then allow counterplay.
    u.safeUntil = w.tick + 40;
    u.lotus = null;
    u.fires = [];
    u.combo = w.tick + 100;
    anim(w, u, 'C_Revive');
    // Local displacement replaces removing both armies and their deployment boards.
    for (const v of foes(w, u, 3)) {
      const dir = v.x >= u.x ? 1 : -1;
      v.tow = { x: v.x + dir * 2, y: v.y, until: w.tick + 10 };
    }
    // C_Revive already shows the transition. Keep displacement without a field-wide flash.
  } else return false;
  u.hp = u.maxHp;
  u.invulnerable = true;
  return true;
}
function charge(w, u, n) {
  u.charge += n;
  if (u.charge < 18) return;
  u.charge -= 18;
  u.shellAt = w.tick + 14;
  u.shell = { x: u.x, y: u.y };
  w.onNativeFx?.('bombardShell', { ...u.shell, r: 1.65, t: 1.4 }, u.id);
}
function manfred(w, u) {
  const t = w.tick,
    bb = u.bossData.bb;
  if (t === u.shellAt) {
    blast(w, u, u.shell, 1.65, 0.8, 'PHYSICAL');
    if (dist2(u, u.shell) <= 1.65 ** 2 && !u.recover) {
      u.unshielded = Math.round(bb['Shield.disable_duration'] * 10);
      u.stun = Math.round(bb['Shield[disable].stun'] * 10);
    }
  }
  if (u.unshielded > 0) u.unshielded--;
  if (u.recover) {
    if (t === u.recover - 50) anim(w, u, 'Revive');
    if (t >= u.recover) {
      u.recover = 0;
      u.idleClip = 'Idle_2';
      u.phaseName = '物法双击';
      return;
    }
    if ((u.recover - t) % Math.round(bb['Reborn.interval'] * 10) === 0) {
      const targets = foes(w, u, 7);
      if (targets.length) {
        const v = targets[(rollKey(u) * 17 + t * 31) % targets.length];
        fire(w, u, v, u.bossData.skills.Funnel_rage.bb.atk_scale, 'ARTS');
        charge(w, u, bb['Funnel_rage_charge.sp']);
      }
    }
  }
}
function kviol(w, u) {
  if (!u.entered) return;
  const t = w.tick,
    age = t - u.entered;
  if (u.stage === 1) {
    if (age >= 95) {
      stage(u, 2, '自在', 'B_Idle', 'B_Move', 'B_Attack', 1.2);
      anim(w, u, 'A_Revive');
      u.combo = t + 100;
      u.safeUntil = 0;
    } else if (age % 30 === 0) {
      const v = foes(w, u, 5)[0];
      if (v) u.fires.push({ x: v.x, y: v.y });
      if (age === 60) {
        anim(w, u, 'A_Skill');
        for (const p of u.fires) blast(w, u, p, 1.35, 0.6);
      }
    }
  }
  if (u.stage !== 2) return;
  if (age % 70 === 0) {
    const v = foes(w, u, 5)[0];
    if (v) {
      u.fires.push({ x: v.x, y: v.y });
      if (u.fires.length > 3) u.fires.shift();
    }
  }
  if (u.lotus && !w.all.some((v) => v.id === u.lotus && v.hp > 0 && !v.waiting)) u.lotus = null;
  if (!u.lotus && u.threshold > 0 && u.hp <= u.maxHp * u.threshold) {
    u.threshold -= 0.25;
    u.lotus = summon(w, u, 'lotus');
    anim(w, u, 'B_Skill_Begin');
  }
}
function sea(w, u) {
  if (u.stage !== 1) return;
  const t = w.tick,
    bb = u.bossData.bb;
  if (!u.entered && foes(w, u, cappedRange(u.range + 1)).length) u.entered = t;
  if (!u.entered) return;
  u.nextTear ??= u.entered + u.bossData.skills.Corrupt.initial;
  if (!u.raged && u.hp <= u.maxHp * bb['Berserk.hp_ratio']) {
    u.raged = true;
    u.atk = Math.round(u.atk * (1 + bb['Berserk.atk']));
    summon(w, u, 'tear');
    summon(w, u, 'tear');
  }
  const { cost } = u.bossData.skills.change;
  if (u.stun || u.leaderPose) return;
  if (u.charge < cost && t >= u.nextTear) {
    u.nextTear = t + u.bossData.skills.Corrupt.cd;
    summon(w, u, 'tear');
    anim(w, u, 'Skill');
  }
  if (u.charge >= cost && t >= (u.changeReady || 0)) {
    u.savedForm = {
      atk: u.atk,
      def: u.def,
      res: u.res,
      speed: u.speed,
      maxHp: u.maxHp,
      interval: u.interval,
      damageType: u.damageType,
      bat: u.bat,
    };
    const factor = (key) => 1 + bb['FetchAttributes.syskad_t[monster].' + key];
    stage(u, 2, '腐化之心', 'Idle_02', 'Move_02', 'Attack_02', u.range);
    u.hp = u.maxHp = Math.round(u.maxHp * factor('max_hp'));
    u.atk = Math.round(u.atk * factor('atk'));
    u.def = Math.round(u.def * factor('def'));
    u.res = Math.round(u.res * factor('magic_resistance'));
    u.speed *= factor('move_speed');
    u.bat += bb['FetchAttributes.syskad_t[monster].base_attack_time'];
    u.interval = Math.round(u.bat * 10);
    u.damageType = 'TRUE';
    u.charge = 0;
    anim(w, u, 'Start_02');
  }
}
function patriot(w, u) {
  if (u.stage !== 2) return;
  const t = w.tick;
  if (u.recover) {
    if (t < u.recover) {
      if (t === u.recover - 45) anim(w, u, 'revive_2');
      return;
    }
    u.recover = 0;
    u.phaseName = '毁灭姿态';
    anim(w, u, 'revive_3');
  }
  if (t % 8 === 0)
    for (const v of foes(w, u, 1.7)) damage(u, v, w.c, u.bossData.skills['Immo[Rage]'].bb.atk_scale, 'ARTS');
  if (t >= u.nextSpear && !u.leaderPose && !u.stun) {
    const target = foes(w, u, 7)
      .filter((v) => v.range >= 3)
      .sort((a, b) => dist2(u, b) - dist2(u, a) || a.id - b.id)[0];
    if (target) {
      const s = u.bossData.skills['throwspear[Rage]'];
      u.nextSpear = t + s.cd;
      anim(w, u, 'Skill');
      u.bossHits.push({ at: t + 5, target: target.id, type: 'PHYSICAL', scale: s.bb.atk_scale });
    }
  }
}
export function leaderTick(w, u) {
  const t = w.tick;
  if (u.duel > 0) u.duel--;
  if (u.dragon) {
    const d = u.dragon;
    if (t > d.until) u.dragon = null;
    else if ((t - d.start) % 10 === 0) {
      const seconds = (t - d.start) / 10;
      damage(
        { atk: d.power + Math.min(3, Math.floor(seconds / d.step)) * d.add, range: 0, traits: [] },
        u,
        w.c,
        1,
        'TRUE',
        false,
        null,
        d,
      );
    }
  }
  if (!u.leader || u.hp <= 0) return;
  if (t >= u.leaderPose?.until) u.leaderPose = null;
  if (u.leader === '1510') {
    if (t >= u.recover) u.recover = 0;
    if (t >= u.iceAt && !u.stun && !u.leaderPose && !u.recover) {
      const list = foes(w, u, u.iceRadius ?? 3);
      if (list.length) {
        const s = u.bossData.skills[u.stage === 1 ? 'IceBurst' : 'IceBurst[Reborn]'];
        u.iceAt = t + s.cd;
        anim(w, u, 'Skill_1');
        w.onNativeFx?.('frostNova', { x: u.x, y: u.y, r: u.iceRadius ?? 3 }, u.id);
        for (const v of list) {
          damage(u, v, w.c, s.bb.atk_scale * (v.frozen ? s.bb['frstar2_s.atk_scale'] : 1), 'ARTS');
          chill(v, s.bb.freeze);
        }
      }
    }
  }
  if (u.leader === '2039') sea(w, u);
  if (u.leader === '1506') patriot(w, u);
  if (
    u.leader === '1503' &&
    u.entered &&
    t >= u.corona &&
    !u.stun &&
    !u.leaderPose &&
    foes(w, u, u.bossData.skills.DanceFire.bb.range_radius).length
  ) {
    const s = u.bossData.skills[u.stage === 1 ? 'DanceFire' : 'DanceFire[Half]'];
    u.corona = t + s.cd;
    anim(w, u, 'Skill_2');
    blast(w, u, u, s.bb.range_radius, s.bb.atk_scale);
  }
  if (u.leader === '1528') manfred(w, u);
  if (u.leader === '2089') kviol(w, u);
  if (u.leader === '2082' && u.sweepStart) {
    if (t === u.sweepStart + 7) anim(w, u, 'C2_Skill_3_Loop');
    if (t === u.sweepStart + 27) {
      anim(w, u, 'C2_Skill_3_End');
      u.sweepStart = 0;
    }
  }
  if (u.leader === '2082' && u.entered && t >= u.deploy && !u.stun && !u.leaderPose) {
    summon(w, u, 'machine');
    u.deploy = t + u.bossData.skills[u.stage === 1 ? 'SpawnEnemy_S1' : 'SpawnEnemy_S2'].cd;
    anim(w, u, u.stage === 1 ? 'C1_Skill_1' : 'C2_Skill_1');
  }
  if (['1503', '3002'].includes(u.leader) && u.stage === 1 && u.hp * 2 < u.maxHp) {
    u.stage = 2;
    u.phaseName = '烈焚灼息 · 强化';
    u.def = Math.round(u.def * (1 + u.bossData.bb['halfhp.def']));
    u.res = Math.round(u.res * (1 + u.bossData.bb['halfhp.magic_resistance']));
    if (u.leader === '1503') u.corona = Math.min(u.corona ?? t, t + 150);
    u.nextBurn = Math.min(u.nextBurn ?? t, t + 100);
  }
  u.invulnerable = t < u.safeUntil || !!u.lotus;
  if (u.stun) {
    u.bossHits = [];
    u.leaderPose = null;
    u.sweepStart = 0;
  }
  while (u.bossHits.length && u.bossHits[0].at <= t) {
    const h = u.bossHits.shift(),
      v = w.all.find((x) => x.id === h.target);
    if (!v || v.hp <= 0 || v.waiting || !v.visible || untargetable(v) || dist2(u, v) > 49) continue;
    if (h.burn) {
      if (v.immuneDebuffs) continue;
      const bb = u.bossData.skills.DragonFire.bb;
      const ratio = u.atk / 600;
      w.onLaunch?.(u, v, 'burn');
      v.dragon = inheritCredit({
        start: v.dragon?.start ?? t,
        until: t + Math.round(bb['dragon_fire.duration'] * (v.leader ? 5 : 10)),
        step: bb['dragon_fire.addOnDuration'],
        power: bb['dragon_fire.baseDamage'] * ratio,
        add: bb['dragon_fire.addOnDamage'] * ratio,
      }, u);
      w.onNativeFx?.('explode', { x: v.x, y: v.y, r: 0.85 }, u.id);
    } else {
      fire(w, u, v, h.scale, h.type, h.area);
    }
    if (h.charge) charge(w, u, h.charge);
    if (h.ignite) for (const p of u.fires) blast(w, u, p, 1.35, 0.45);
  }
}
export function engage(w, u, v) {
  const t = w.tick,
    { bb, skills, clips, hits } = u.bossData;
  if (!u.entered) {
    u.entered = t;
    if (u.leader === '2082') u.deploy = t + skills.SpawnEnemy_S1.initial;
    if (u.leader === '2089') {
      u.safeUntil = t + 95;
      u.invulnerable = true;
      u.moving = false;
      return;
    }
    if (u.leader === '3002') u.nextBurn = t;
    if (u.leader === '1503') {
      u.nextBurn = t + skills.DragonFire.initial;
      u.corona = t + skills.DanceFire.initial;
    }
  }
  const queue = (dt, type, scale, extra = {}, target = v) =>
    u.bossHits.push({ at: t + dt, target: target.id, type, scale, ...extra });
  u.shot = t;
  u.targetId = v.id;
  if (u.leader === '1510') {
    u.iceAt ??= t + skills.IceBurst.initial;
    queue(u.windupTicks, 'ARTS', 1);
  } else if (u.leader === '2039') {
    queue(u.windupTicks, u.damageType, 1);
    if (u.stage === 1) {
      u.charge = Math.min(skills.change.cost, u.charge + (skills.Corrupt.attackCharge ?? 0));
      const list = w.all
        .filter(
          (a) =>
            a !== u &&
            a.side === u.side &&
            canReceiveHealing(a, t) &&
            a.hp < a.maxHp &&
            dist2(a, u) <= 9,
        )
        .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id);
      for (const a of list.slice(0, 3)) {
        w.onLaunch?.(u, a, 'heal');
        restore(a, Math.round(u.atk * 0.75), t, true, u);
      }
    } else
      for (const a of foes(w, u, u.range)
        .filter((a) => a !== v)
        .sort((a, b) => dist2(u, a) - dist2(u, b) || a.id - b.id)
        .slice(0, 2))
        queue(u.windupTicks, 'TRUE', 1, {}, a);
  } else if (u.leader === '1506' && u.stage === 1) {
    for (let i = 0; i < 4; i++) queue(u.windupTicks + i * 2, 'PHYSICAL', 0.52);
  } else if (['1503', '3002'].includes(u.leader) && !v.kind && t >= u.nextBurn) {
    anim(w, u, 'Skill_1');
    queue(10, 'TRUE', 1, { burn: true });
    u.nextBurn = t + skills[u.stage === 1 ? 'DragonFire' : 'DragonFire[Half]'].cd;
  } else if (u.leader === '1528') {
    const focus =
      u.stage === 1 && u.lastFocus === v.id && t - u.lastFocusAt <= bb['Funnel_common.attack@duration'] * 10;
    u.focusCount = focus ? Math.min(u.focusCount + 1, bb['Funnel_common.attack@max_stack_cnt']) : 0;
    u.lastFocus = v.id;
    u.lastFocusAt = t;
    u.cd = Math.round(u.cd / (1 + (u.focusCount * bb['Funnel_common.attack@attack_speed']) / 100));
    queue(u.windupTicks, 'ARTS', bb['Funnel_s1.attack@atk_scale'], {
      charge: bb[u.stage === 1 ? 'Funnel_s1_charge.sp' : 'Funnel_s2_charge.sp'],
    });
    if (u.stage === 2) queue(u.windupTicks, 'PHYSICAL', 1);
  } else if (u.leader === '2089') {
    if (t >= u.combo) {
      const clip = u.stage === 2 ? 'B_Skill_2' : 'C_Skill_1';
      anim(w, u, clip);
      for (const dt of hits[clip]) queue(dt, 'PHYSICAL', 1, { ignite: true });
      u.combo = t + skills.M1MultiAttack.cd;
      u.cd = Math.max(u.cd, clips[clip]);
    } else {
      queue(u.windupTicks, 'PHYSICAL', 1, { ignite: true });
      if (u.stage === 3) queue(u.windupTicks + 2, 'PHYSICAL', 1);
    }
  } else if (u.leader === '2082' && u.stage === 2 && t >= u.sweep) {
    const targets = foes(w, u, 6)
      .filter((x) => x.range >= 2)
      .slice(0, 6);
    if (targets.length) {
      anim(w, u, 'C2_Skill_3_Begin');
      u.sweepStart = t;
      targets.forEach((x, i) => queue(7 + i * 2, 'PHYSICAL', skills.Fire_S2.bb.atk_scale, { area: true }, x));
      u.sweep = t + skills.Fire_S2.cd;
    } else queue(u.windupTicks, 'PHYSICAL', 1, { area: true });
  } else queue(u.windupTicks, u.damageType, 1, { area: u.leader === '2082' && u.stage === 2 });
}
// The dodge accumulator is seeded by entity ID and persisted with all other battle state.
export function incoming(u, v, type, source) {
  if (v.invulnerable) return 0;
  let factor = (v.duel ? 1.5 : 1) * (u.duel ? 1.3 : 1);
  if (!v.leader || type === 'TRUE' || u.traits.includes('trueDamage')) return factor;
  const bb = v.bossData.bb;
  if (v.leader === '1528' && !v.unshielded) {
    v.evasion = (v.evasion * 1664525 + 1013904223 + rollKey(v)) >>> 0;
    if (v.evasion / 4294967296 < bb['Shield.prob']) return null;
  }
  if (v.leader === '2082' && source && dist2(source, v) > bb['Shield_S1.range_radius'] ** 2)
    factor *= 1 - bb['Shield_S1.damage_resistance'];
  if (v.leader === '2089') factor *= 1 - 0.12 * v.fires.length;
  return factor;
}
