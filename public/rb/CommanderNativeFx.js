import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { BOMB_RADIUS, COMMANDERS, MAELSTROM_TICKS, spAt } from '../../shared/rb_commanders.js';
import { plotX } from './plotLayout.js';

// [ASSUMED] Visual mounts in tiles, durations in simulation ticks. A command
// moves from the network queue to a cloned object at triggerTick. Keep the
// same handles through that transition, including while the game is paused.
// enemy_5076_izdoc/material/star02 → star_61, white RGB with straight alpha.
// Resolve once per bridge. Only draw a decoded texture, never Pixi's empty quad.
export function doctorStar(scene) {
  const bridge = scene.bridge;
  if (!scene.commandModels?.doctor?.star || !bridge.P.Assets) return;
  if (!bridge.starPending) {
    bridge.starPending = true;
    bridge.P.Assets.load('/assets/local/rb/doctor/star.png').then(texture => {
      if (!bridge.disposed && texture.valid) bridge.doctorStar = texture;
    }).catch(() => {});
  }
  return bridge.doctorStar;
}

export function syncCommanderFx(battle, scene, game) {
  const { system } = battle.official;
  const world = game?.world;
  const enabled = system.active && world && !world.finale && scene.fxQuality !== 'low';
  let state = battle.commandFx;
  if (state && (!enabled || state.world !== world || state.tier !== system.tier ||
      world.tick < state.tick || world.tick > state.tick + 5)) {
    for (const { handle } of state.live.values()) handle?.kill();
    state = battle.commandFx = null;
  }
  if (!enabled) return;
  if (!state) state = battle.commandFx = {
    world, tier: system.tier, live: new Map(), energy: game.self.energy,
  };
  const { live } = state;
  const alpha = scene.bridge.alpha ?? 0;
  const t = world.tick + alpha;
  state.tick = world.tick;
  for (const item of live.values()) item.keep = false;

  // Match BattleFx's Unity board frame. The shared system projects into
  // Pixi's current FBO and applies the same feathered fog as unit attacks.
  function play(id, key, at, start, end, scale = 1, height = 0, loop = false, yaw = 0) {
    if (!at || !(t >= start && t < end)) return;
    const tag = id + '/' + key;
    let item = live.get(tag);
    const place = { pos: [at.x-10, -at.y-9, -height], groundZ: 0, rootScale: scale, yaw };
    if (!item || (loop && !item.handle?.alive)) {
      if (!loop && t-start > 5) return;
      const handle = system.spawn(key, place, { loop, important: true, skip: loop ? 0 : (t-start)/10 });
      if (!handle) return;
      item = { handle };
      live.set(tag,item);
    } else if (loop) item.handle.place(place);
    item.keep = true;
  }

  function position(id) {
    const u = scene.fog.units.get(id);
    if (!u) return null;
    const x = u.x + ((u.prevX ?? u.x)-u.x)*(1-alpha);
    const y = u.y + ((u.prevY ?? u.y)-u.y)*(1-alpha);
    return u.side === game.self.side || scene.fog.point(x,y) ? { x,y } : u;
  }

  function draw(p) {
    const { tick, triggerTick: start, impact, doneTick: hit, action, r } = p;
    if (tick > t || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !(r > 0)) return;
    const id = p.orderId ?? p.slot + ':' + tick + ':' + action;
    const end = hit ?? impact;
    if (action === 'arrow' || action === 'spear') {
      const arrow = action === 'arrow', dir = p.side === 'BLUE' ? -1 : 1;
      const yaw = dir < 0 ? 0 : Math.PI;
      const offset = arrow ? 6 : 1.6, height = arrow ? 2 : 6;
      const flight = Math.max(0, Math.min(1,(impact-t)/5));
      const origin = { x: p.x + dir*offset, y: p.y };
      if (arrow) play(id,'faust_skill_01_range',p,tick,end,r/.9);
      else play(id,'patrt_skill_01_buff',p,start,end,.9,0,true);
      play(id,arrow ? 'faust_skill_01_start' : 'patrt_attack_02_start',
        origin,impact-5,end,1,height,false,yaw);
      if (arrow) {
        play(id,'faust_skill_01_trail',{ x: p.x + dir*offset*flight, y: p.y },
          impact-5,end,1,height*flight,true,yaw);
        if (hit != null) play(id,'faust_skill_01_hit',position(p.actualHits?.[0]) ?? p,
          hit,hit+5,p.actualHits?.length ? 1 : .36);
      } else if (hit != null) {
        play(id,'patrt_attack_02_hit',p,hit,hit+5,r/1.5);
        for (const target of p.actualHits ?? []) play(id+':'+target,'patrt_skill_01_hit',
          position(target),hit,hit+5,1,.35,true);
      }
    } else if (action === 'cold') {
      play(id,'frstar2_skill_02_range',p,start,start+60,r/2);
      play(id,'frostd_buff_01_range',p,start,start+60,r/2,0,true);
      for (const pulse of [0,20,40]) play(id+':'+pulse,'frstar2_buff_01_start',p,
        start+pulse,start+pulse+16,.7);
    } else if (action === 'freeze') {
      play(id,'frstar2_skill_03_start',p,tick,end,1,0,true);
      play(id,'frstar2_skill_03_range',p,tick,end,r/3);
      if (hit != null) play(id,'frstar2_skill_03_range_02',p,hit,hit+5,r/3);
    } else if (action === 'rally') {
      play(id,'patrt_buff_03_range',p,tick,end,r/2.25,0,true);
      if (hit != null) play(id,'patrt_buff_03_start',p,hit,hit+5,1,0,true);
    } else if (action === 'mine') {
      const until = hit ?? start+350;
      play(id,'cqbw_skill_02_birth',p,start,Math.min(start+10,until));
      play(id,'cqbw_skill_02_buff',p,start,until,1,0,true);
      if (hit != null) play(id,p.expired ? 'cqbw_skill_02_die_01' : 'cqbw_skill_02_hit_01',
        p,hit,hit+5,r/1.25);
    } else if (action === 'bomb') {
      play(id,'cqbw_skill_03_start',p,tick,start);
      play(id,'cqbw_skill_03_range',p,tick,start,r/1.8);
      for (const target of p.carriers ?? []) play(id+':'+target,'cqbw_skill_03_buff',
        position(target),start,impact,1,.55,true);
      if (hit != null) p.bombs?.forEach((at,i) => play(id+':'+i,'cqbw_skill_03_hit',at,hit,hit+5,BOMB_RADIUS/1.45));
    } else if (action === 'relay') {
      play(id,'kalts2_skill_03_range_01',p,tick,end,.66);
      if (hit != null && p.actualHits?.length !== 0) play(id,'kalts2_skill_03_teleport_end_01',p.to,hit,hit+5);
    } else if (action === 'denial') {
      play(id,'kalts2_skill_03_range_01',p,impact,impact+5,.62);
    } else if (action === 'maelstrom') {
      // projectile_chr_glady_s3_2 uses two reached layers and a one-second
      // VortexMultiHit cast. Keep them at the public order point, never on
      // victims, so the particles reveal no hidden units or hit counts.
      if (system.lod?.level >= 2 || world.tick < impact) return;
      const until = impact + MAELSTROM_TICKS;
      const scale = r / 2.7;
      play(id,'glady_skill_03_range',p,impact,until,scale,0,true);
      play(id,'glady_skill_03_range_02',p,impact,until,scale,0,true);
      const pulse = Math.floor((world.tick-impact)/10);
      if (t < until+5 && (system.tier !== 'lite' || world.tick >= until)) {
        const at = impact + 10*pulse;
        play(id+':'+at,'glady_skill_03_range_03',p,at,at+5,t>=until ? scale : .72*scale);
      }
    } else if (action === 'hook' && hit != null) {
      for (const target of p.actualHits ?? [])
        play(id+':'+target,'glady_skill_01_hit',position(target),hit,hit+5,1,.35);
    } else if (action === 'barrier') {
      play(id,'closur_skill_01_shied_01',p,start,start+60,r/.85,.22,true);
      play(id,'closur_skill_03_buff_01',p,start,start+60,r,.45,true);
    }
  }
  for (const p of world.queue ?? []) if (p.type === M.S2C_COMMAND) draw(p);
  for (const p of world.commands ?? []) draw(p);
  for (const u of scene.fog.units.values()) {
    if (u.commandRallyUntil > t) play('unit:'+u.id,'patrt_buff_01_start',position(u.id),
      u.commandRallyUntil-60,u.commandRallyUntil,1,0,true);
  }

  // Pay and calibration are private roster changes, never public casts.
  const { self } = game;
  const energy = self.energy;
  if (energy && energy.tick !== state.energy?.tick) {
    const cost = spAt({ energy: state.energy },energy.tick) - energy.sp;
    state.energy = energy;
    const plot = scene.plots[game.slot];
    const card = self.plotUnits.find(u => u.id === self.calibration?.id);
    if (self.commander === 'faust' && cost === COMMANDERS.faust.skills[1].cost && card) {
      state.local = { key: 'faust_attack_01_start', tick: energy.tick,
        x: plotX(plot,card.col), y: plot.originY+card.row+.5 };
    } else if (self.commander === 'closure' && cost === COMMANDERS.closure.skills[0].cost) {
      state.local = { key: 'closur_skill_02_buff_01', tick: energy.tick, x: plot.cx, y: plot.cz };
    }
  }
  const local = state.local;
  if (local) play('local:'+local.tick,local.key,local,local.tick,local.tick+12,1,.4,true);
  for (const [tag,item] of live) if (!item.keep) {
    item.handle.kill();
    live.delete(tag);
  }
}
