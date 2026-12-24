import { beforeCombat, objectives, settleLanes } from './laneObjectives.js';
import { executeOrder, landWave } from './laneMarch.js';
import { tactics } from '../../shared/rb_tactical.js';
import { advanceSupport, resolveTactic } from './tactical.js';
import { advanceFirewalls, yuHealth } from './firewall.js';
import { armOpening, startContact } from './firstContact.js';
import { CombatStats, recordLoss } from './combatStats.js';
import { defaultBranches } from '../../shared/rb_branches.js';
import { canonicalRole } from '../../shared/rb_roles.js';
import { kitDigest } from './stronghold.js';
import { initLeader } from './leaders.js';
import { initNative } from './nativeEnemy.js';
import { aimBonus, calibrationBonus, shieldDamage } from '../../shared/rb_rules.js';
import { structures, summonPatrol, hitCore, checkCore } from './structures.js';
import { beginFinale, settleFinale } from './finale.js';
import { tickCommands } from './commanderEffects.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { oniRescue } from './operatorSkills.js';
import { combat } from './combatSystem.js';
import { deploymentId, formationOrder, orderActors, rollKey } from './standardOrder.js';
import { blazeRescue, dist2, square } from './traits.js';

export class RbWorld {
  constructor(c, pool, selfId) {
    this.treasureClaims = {};
    this.stats = new CombatStats(selfId);
    this.c = c;
    this.defs = Object.fromEntries(
      Object.values(pool)
        .flat()
        .map((d) => [d.id, d]),
    );
    if (c.tacticalSummon) this.defs.enemy_9012_acloon ??= c.tacticalSummon;
    if (c.lanes) {
      this.lanes = objectives(c.lanes.front);
      if (c.lanes.standard) {
        this.commands = [];
        this.lanes.storm.ready = c.lanes.first;
        this.lanes.dealt = Array(c.rules.slotSpan * 2).fill(0);
      }
      this.defs[c.golem.id] = c.golem;
    }
    this.all = structures(c);
    for (const target of this.all) this.stats.observe(target);
    this.serial = this.all.length;
    this.tick = 0;
    this.queue = [];
    this.attacks = [];
    this.warnings = [];
    this.pollution = [];
    this.events = [];
  }
  enqueue(packet) {
    if (this.lanes) {
      const tick = packet.spawnTick ?? packet.triggerTick;
      if (tick <= this.tick || (packet.seats && packet.version !== this.c.lanes.version)) return;
      if (this.queue.some((p) => packet.orderId != null ? p.orderId === packet.orderId :
          p.type === packet.type && p.spawnTick === packet.spawnTick &&
          p.triggerTick === packet.triggerTick && p.ownerId === packet.ownerId && p.action === packet.action &&
          p.lane === packet.lane && p.skill === packet.skill)) return;
    }
    this.queue.push(packet);
  }
  spawn(wave) {
    const b = wave.buffs;
    const { spawnBoard, corridor } = this.c.map;
    const origin = wave.side === 'BLUE' ? spawnBoard.blueOrigin : spawnBoard.redOrigin;
    const [low, high] = corridor.walkableYBounds;
    // [ASSUMED] Allow lateral room for copies instead of forcing every body
    // from a reinforced tile into single file. The centre still follows its row.
    const pitch = (high - low - 1.2) / spawnBoard.rows;
    const standard = this.c.lanes?.standard === true;
    for (const s of standard ? formationOrder(wave) : wave.spawns) {
      const d = this.defs[s.unitId],
        role = canonicalRole(d.role),
        hp = Math.round(d.hp * b.hpMult);
      this.all.push({
        ...d,
        ...s,
        id: standard ? deploymentId(this, wave, s) : ++this.serial,
        ...(standard && { standard: true }),
        side: wave.side,
        ownerId: wave.ownerId,
        role,
        branchTaunt: (this.c.sim.branches ?? defaultBranches)[role]?.taunt ?? 0,
        hp,
        maxHp: hp,
        atk: Math.round(d.atk * b.atkMult),
        def: Math.round(d.def * b.defMult),
        res: d.res + b.resFlatBonus,
        air: d.roleGroup === 'AIR',
        cd: 0,
        outputLedger: { damage: 0 },
        fresh: true,
        radius:
          d.bodyRadius ??
          Math.min(
            0.5,
            this.c.sim.collisionRadius + (d.roleGroup === 'TANK' ? 0.08 : 0) + (d.tier >= 4 ? 0.05 : 0),
          ),
        interval: Math.max(1, Math.round(d.bat * 10)),
      });
      const unit = this.all.at(-1);
      if (!this.lanes && !this.finale && s.x >= origin.x && s.x < origin.x + spawnBoard.cols &&
          s.y >= origin.y && s.y < origin.y + spawnBoard.rows) {
        const row = Math.floor(s.y - origin.y) + 0.5;
        const lateral = (s.y - origin.y - row) * 3;
        unit.marchY = Math.max(low + unit.radius, Math.min(high - unit.radius, low + 0.6 + row * pitch + lateral));
      }
      if (d.tier === 6) delete unit.tactical;
      if (unit.supportOnly && unit.auraRange && unit.calibrated) {
        unit.auraRange += calibrationBonus(unit);
        if (unit.chalice) unit.chalice = { ...unit.chalice, radius: unit.auraRange };
        // Native aura kits capture the radius and are cached by definition.
        // Isolate this deployment from unmarked copies in either spawn order.
        if (unit.native) {
          unit.native = { ...unit.native };
          if (unit.family === '1042')
            unit.native.talent = { ...unit.native.talent, 'defup.range_radius': unit.auraRange };
        }
      }
      if (unit.tactical === 'aim') {
        unit.melee ??= unit.range < 2;
        unit.range += aimBonus(unit);
      }
      if (unit.tactical === 'speed') unit.speed *= 1.2;
      if (unit.tactical === 'originium') unit.atk = Math.round(unit.atk * 1.15);
      if (unit.tactical === 'medical' || unit.tactical === 'originium')
        unit.tilePulse = this.tick + this.c.sim.tickRateHz;
      if (unit.casting?.type === 'leizi2') {
        unit.air = true;
        unit.stormSeed = Math.imul(rollKey(unit), 2654435761) >>> 0;
      }
      if (unit.casting?.attackCost) unit.shieldSp = unit.casting.initialSp ?? 0;
      else if (unit.casting?.initialSp != null)
        unit.castReady = this.tick + Math.max(0, unit.casting.cooldown - unit.casting.initialSp * 10);
      if (unit.casting?.reactive) {
        unit.charges = 3;
        unit.nextCharge = this.tick + unit.casting.cooldown;
      }
      if (unit.casting?.type === 'reprisal') unit.traits = [...unit.traits, 'multiTarget'];
      this.stats.observe(unit);
      armOpening(unit);
      initNative(this, unit);
      initLeader(this.all.at(-1));
    }
  }
  detonate(p) {
    const n = this.c.tech.ghostAcademy.nuke,
      d = n.powerUpgrade;
    for (const v of this.all) {
      const r = dist2(p, v);
      if (
        (this.lanes && (v.golem || v.kind)) ||
        v.engineImmune ||
        v.waiting ||
        v.invulnerable ||
        p.side === v.side ||
        r > square(n.outerRadiusTiles)
      )
        continue;
      const base = (r <= square(n.innerRadiusTiles) ? d.innerTrueDamageByLevel : d.outerTrueDamageByLevel)[
        p.level
      ];
      if (v.contactTick === null) startContact(v, this.tick);
      const before = v.hp;
      const amount = v.engineHits ? 1 : Math.round(shieldDamage(v, base * (n.structureDamageMultipliers[v.kind] ?? 1)));
      if (v.kind === 'boss') hitCore(v, amount, this.c, this.tick);
      else {
        v.hp -= amount;
        blazeRescue(v, this.tick);
        if (v.hp <= 0) oniRescue(v, this.tick);
      }
      recordLoss(v, before, p, 'TRUE', v.engineHits ? base : amount);
    }
  }
  stepTick() {
    if (this.finale?.winner || this.lanes?.winner) return;
    this.tick++;
    this.wave = false;
    const standard = this.c.lanes?.standard === true;
    if (standard) orderActors(this.all);
    const start = this.queue.find((p) => p.type === M.S2C_FINALE && p.spawnTick === this.tick);
    if (start) beginFinale(this, start);
    this.queue = this.queue.filter((p) => {
      if ((p.spawnTick ?? p.triggerTick) !== this.tick) return true;
      if (p.spawnTick) {
        this.stats.beginWave(this.tick);
        if (p.seats) {
          const plan = standard ? { ...p, seats: p.seats.slice().sort((a,b) => a.slot - b.slot) } : p;
          landWave(this, plan);
        }
        if (p.blueWave) this.spawn(p.blueWave);
        if (p.redWave) this.spawn(p.redWave);
        this.wave = true;
      } else if (standard && p.type === M.S2C_COMMAND && !this.finale) {
        this.commands.push({ ...p });
      } else if (p.type === M.S2C_LANE_ORDER) {
        executeOrder(this, p);
      } else if (p.type === M.S2C_TACTICAL_SKILL_SCHEDULED) {
        if (!this.finale || p.skill !== 'nearl2')
          this.warnings.push({ ...p, end: p.triggerTick + tactics[p.skill].warning });
      } else
        this.warnings.push({ ...p, end: p.triggerTick + this.c.tech.ghostAcademy.nuke.warningDelaySec * 10 });
      return false;
    });
    if (standard && this.wave) orderActors(this.all);
    if (this.all.some((u) => u.retireAt <= this.tick)) this.all = this.all.filter((u) => !(u.retireAt <= this.tick));
    for (const p of this.warnings) if (p.end === this.tick) {
      if (p.skill) resolveTactic(this, p);
      else this.detonate(p);
    }
    this.warnings = this.warnings.filter((p) => p.end + 6 > this.tick);
    advanceSupport(this);
    advanceFirewalls(this);
    for (const u of this.all) {
      if (u.hp <= 0) continue;
      if (u.yuBonus && this.tick >= u.castUntil) yuHealth(u, false);
      if (u.casting?.type === 'nearl2' && this.tick >= u.castUntil) u.hitShield = 0;
    }
    if (this.lanes && !this.finale) beforeCombat(this);
    if (this.commands?.length && !this.finale) tickCommands(this);
    if (standard) this.impactQueue = [];
    combat(this);
    if (standard) this.impactQueue = null;
    advanceFirewalls(this);
    const reinforcements = [];
    const beforeRemoval = this.all;
    this.all = this.all.filter((u) => {
      if (u.kind === 'boss') {
        checkCore(u, this.c, this.tick);
        while ((u.shieldReported || 0) < u.shieldStage) {
          u.shieldReported = (u.shieldReported || 0) + 1;
          this.events.push({
            event: 'CORE_SHIELD', side: u.side, tick: this.tick,
            threshold: u.shieldReported === 1 ? '2/3' : '1/3',
          });
        }
      }
      if (!u.dead) return true;
      if (u.kind === 'boss') {
        (this.stats.kills ??= {})[this.tick] ??= this.stats.snapshot();
        (this.stats.waveKills ??= {})[this.tick] ??= this.stats.snapshot(true);
      }
      if (u.kind === 'outpost')
        this.events.push({ event: 'OUTPOST_DESTROYED', side: u.side, tick: this.tick });
      if (u.kind === 'treasure' && u.destroyedBy) {
        this.treasureClaims[u.id] = u.destroyedBy;
        this.events.push({ event: 'TREASURE_DESTROYED', treasureId: u.id, side: u.destroyedBy, tick: this.tick });
      }
      if (u.kind === 'statue' || u.kind === 'boss')
        this.events.push({
          event: u.kind === 'statue' ? 'STATUE_DESTROYED' : 'BOSS_DESTROYED',
          side: u.side,
          tick: this.tick,
        });
      if (!this.lanes && u.kind === 'statue') {
        const patrol = summonPatrol(this.c, u, ++this.serial);
        this.stats.observe(patrol);
        reinforcements.push(patrol);
      }
      return false;
    });
    this.all.push(...reinforcements);
    if (this.finale) {
      settleFinale(this, beforeRemoval);
      if (standard && this.finale.winner) this.lanes.winner = this.finale.winner;
    } else if (this.lanes) settleLanes(this);
  }
  computeHash() {
    const data = JSON.stringify([
      this.tick,
      this.serial,
      this.all,
      this.warnings,
      ...(this.supportZones?.length ? [this.supportZones] : []),
      this.attacks,
      this.pollution,
      ...(this.firewalls?.length ? [this.firewalls] : []),
      this.fields,
      this.recruitEffects,
      ...(this.lanes ? [this.lanes] : []),
      ...(this.commands?.length ? [this.commands] : []),
      this.treasureClaims,
      this.finale,
      kitDigest(this),
    ]);
    let hash = 2166136261;
    for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16);
  }
}
