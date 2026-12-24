import { timed } from './reconnect.js';
import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { COMMANDERS, MAELSTROM_TICKS } from '../../shared/rb_commanders.js';

// Use the measured rig and pose names even if the unit isn't in this match's pool.
const actors = {
  faust: 'enemy_1508_faust', frost: 'enemy_1510_frstar2', patriot: 'enemy_1506_patrt',
  w: 'enemy_1504_cqbw', closure: 'rb_op_closur', kalts2: 'rb_op_kalts2', glady: 'rb_op_glady',
};
// The mobile operator definitions normally defer idle selection to the bridge.
// Use their front rigs for the stationary seats.
const stagePoses = {
  kalts2: { idleClip:'Idle', attackClip:'Skill_2_Attack' },
  glady: { idleClip:'Idle', attackClip:'Skill_1_Begin' },
};
// Timings follow the local front rigs at 10 Hz. Keep the loop through the
// channel and let the recovery finish even after the effect has cleared.
const sequences = {
  focus: [[13,'Attack_1']],
  deploy: [[13,'Attack_3']],
  relay: [[14,'Skill_3_Attack'],[5,'Skill_3_End']],
  denial: [[7,'Skill_2_Begin'],[12,'Skill_2_Attack'],[7,'Skill_2_End']],
  hook: [[6,'Skill_1_Begin'],[13,'Skill_1_Loop'],[12,'Skill_1_End']],
  maelstrom: [[6,'Skill_3_Begin'],[13,'Skill_3_Chant'],[5,'Skill_3_Startup'],[MAELSTROM_TICKS,'Skill_3_Loop',true],[12,'Skill_3_End']],
};

export function seatPose(order, tick) {
  if (!order || order.tick > tick) return null;
  let start = order.tick;
  for (const [duration,clip,loop=false] of sequences[order.action] ?? []) {
    if (tick < start + duration) return {clip,start,loop};
    start += duration;
  }
  return null;
}

export async function loadCommanders() {
  // Probe the optional local pack alongside the table, before heavy scene loads.
  const pack = timed(fetch('/assets/local/rb/doctor/available.json', { cache: 'no-store' })
    .then(r => r.ok && r.json()), 7000).catch(() => null);
  const response = await fetch('/data/rb_units_all.json');
  if (!response.ok) throw Error('Commander table: ' + response.status);
  const units = await response.json();
  if (!Array.isArray(units)) throw Error('Invalid commander table');
  const models = Object.fromEntries(Object.entries(actors).map(([id, key]) => {
    const actor = units.find(d => d.id === key);
    if (typeof actor?.skel !== 'string' || !actor.skel.trim() ||
        ![actor.visualHeight, actor.visualWidth].every(n => Number.isFinite(n) && n > 0))
      throw Error('Invalid rig: ' + key);
    return [id, stagePoses[id] ? { ...actor, ...stagePoses[id] } : actor];
  }));
  // Optional local art. A missing pack must never invalidate the seven base rigs.
  const local = await pack;
  if (local?.rig === true) models.doctor = {
    id: 'enemy_5076_izdoc', skel: '/assets/local/rb/doctor/enemy_5076_izdoc.skel',
    idleClip: 'Idle', attackClip: 'Attack_1', visualHeight: .86, visualWidth: .74, mirrorX: true,
    star: local.star === true,
  };
  return models;
}

export function prepareCommanders(scene) {
  if (scene.disposed || scene.commandModels || scene.commandRequest) return scene.commandRequest;
  scene.commandError = null;
  const active = () => !scene.disposed && scene.commandRequest === request;
  const request = timed(loadCommanders()).then(models => {
    if (active()) scene.commandModels = models;
  }).catch(error => {
    if (active()) scene.commandError = error;
  }).finally(() => {
    if (active()) scene.commandRequest = null;
  });
  scene.commandRequest = request;
  return request;
}

// Public casts are queued before impact. Private actions only animate for
// the local player. Never infer a hidden board change from the opponent.
export function commanderCast({ world, self, slot }, index) {
  let start = slot === index ? self.energy?.tick : undefined;
  for (const list of [world.queue, world.commands]) for (const order of list ?? []) {
    if (order.type === M.S2C_COMMAND && order.slot === index && order.tick <= world.tick)
      start = Math.max(start ?? -1, order.tick);
  }
  return start != null && world.tick >= start && world.tick < start + 13 ? start : null;
}

function doctor(scene, slot) {
  const { bridge } = scene;
  const { P, root, generation } = bridge;
  if (!P?.Sprite) return;
  if (!scene.doctorTexture && !scene.doctorPending && !scene.doctorError) {
    const active = () => !scene.disposed && scene.bridge === bridge && !bridge.disposed &&
      bridge.ready && bridge.generation === generation;
    scene.doctorPending = true;
    const src = COMMANDERS.doctor.face;
    const url = scene.doctorAttempt ? src + '?retry=' + scene.doctorAttempt : src;
    timed(Promise.resolve().then(() => P.Assets.load(url))).then(texture => {
      if (!texture?.valid) throw Error('Invalid doctor texture');
      if (active()) scene.doctorTexture = texture;
    }).catch(error => {
      if (active()) scene.doctorError = error;
    }).finally(() => {
      if (active()) scene.doctorPending = false;
    });
  }
  if (!scene.doctorTexture?.valid) return;
  const seats = scene.doctorSeats ??= new Map();
  if (!seats.has(slot)) {
    const sprite = new P.Sprite(scene.doctorTexture);
    sprite.anchor.set(.5, 1);
    root.addChild(sprite);
    seats.set(slot, sprite);
  }
  return seats.get(slot);
}

export function drawCommanders(scene, game, screen, tilePixels, delta, shadows) {
  if (scene.disposed) return;
  if (scene.castWorld !== game.world) {
    scene.castWorld = game.world;
    scene.seatOrders = [];
  }
  const { world } = game;
  for (const list of [world.queue, world.commands]) for (const order of list ?? []) {
    if (order.type === M.S2C_COMMAND && sequences[order.action] && order.tick <= world.tick)
      scene.seatOrders[order.slot] = order;
  }
  const { bridge } = scene;
  if (scene.seatBridge !== bridge || scene.seatGeneration !== bridge?.generation) {
    for (const sprite of scene.doctorSeats?.values() ?? []) sprite.parent?.removeChild(sprite);
    scene.doctorSeats?.clear();
    scene.doctorPending = false;
    scene.doctorTexture = scene.doctorError = null;
    scene.seatFailures = new Map();
    scene.seatBridge = bridge;
    scene.seatGeneration = bridge?.generation;
  }
  for (const sprite of scene.doctorSeats?.values() ?? []) sprite.visible = false;
  const ready = bridge?.ready && Number.isInteger(bridge.generation) && !bridge.disposed && bridge.renderer && bridge.P && bridge.root;
  for (const seat of scene.commandSeats) {
    const { slot, x, z, level } = seat;
    const player = game.slot === slot ? game.self : game.players[slot];
    if (!player?.commander) continue;
    const cast = commanderCast(game, slot);
    const tint = cast == null ? 0x54edd6 : 0xffffff;
    if (ready && !scene.seatFailures.has(slot)) {
      try {
        if (drawSeat(scene, seat, player.commander, cast, screen, tilePixels, delta, shadows)) continue;
      } catch (error) {
        scene.seatFailures.set(slot, error);
        console.warn('Commander', slot, error);
      }
    }
    scene.batch('gem', x, z, .72, 1.18, .72, tint, level + .63, false);
    scene.batch('ring', x, z, 1.5, 1, 1.5, tint, level + .03, false);
  }
}

function drawSeat(scene, { slot, x, z, level, flip }, id, start, screen, tilePixels, delta, shadows) {
  if (id === 'doctor' && !scene.commandModels?.doctor) {
    const sprite = doctor(scene, slot);
    if (!sprite) return false;
    const [sx, sy] = screen(x, z, level + .06);
    const lit = start != null;
    sprite.position.set(sx, sy);
    sprite.width = sprite.height = tilePixels(z, level) * (lit ? 1.45 : 1.32);
    sprite.alpha = lit ? 1 : .83;
    sprite.zIndex = sy;
    sprite.visible = true;
    scene.batch('ring', x, z, 1.5, 1, 1.5, lit ? 0xffffff : 0x54edd6, level + .03, false);
    return true;
  }
  const d = scene.commandModels?.[id];
  if (!d) return false;
  const [sx, sy] = screen(x, z, level);
  const scale = Math.min(1.53 / d.visualHeight, 2.38 / d.visualWidth);
  const pose = seatPose(scene.seatOrders[slot], scene.castWorld.tick) ??
    (start == null ? null : { clip:d.attackClip, start, loop:false });
  if (shadows) scene.batch('shadow', x, z, 1.48, 1, .68, 0xffffff, level + .024, false);
  return scene.bridge.draw('commander-' + slot, d, {}, sx, sy, tilePixels(z, level) * scale,
    flip, delta, 0, pose, true);
}
