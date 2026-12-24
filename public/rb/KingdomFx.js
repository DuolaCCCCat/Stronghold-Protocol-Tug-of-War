const RANGE = 'enemy_hlystp_skill01_range';
const END = 'enemy_hlystp_skill01_end';
const HIT = 'enemy_hlystp_skill02_hit';

// Optional client extraction. Use the existing texture, mesh and shader cache.
// Late loading never blocks the simulator or hides the perimeter.
let source;
export async function prepareKingdomFx(system) {
  const { lib } = system;
  try {
    if (!lib.has(RANGE)) {
      source ??= fetch('/rb/local-kingdom/source.json').then(r => r.ok ? r.json() : null);
      const data = await source;
      if (!data) return;
      lib.addSource('rb-kingdom', data);
    }
    await lib.preload([RANGE, END, HIT], { half:system.lite });
  } catch {
    // A missing optional pack still has the same four-cell coverage.
  }
}

const edges = [[0,-1], [1,0], [0,1], [-1,0]];
const key = (x,y) => x + '/' + y;

// This layer is under the units and the native particles and has the same fog
// mask. Trace the union once; the seams of overlapping fields are not borders.
function outline(g, cam, tiles, tick, native) {
  const pulse = 0.5 + 0.5 * Math.sin(tick * 0.26);
  for (const [x,y] of tiles.values()) {
    const points = [];
    for (const [dx,dy] of edges) {
      const p = cam.project(x + (dx + dy) / 2, y + (dy - dx) / 2, 0.012);
      points.push(p.x,p.y);
    }
    g.lineStyle(0);
    g.beginFill(0x9e2035, native ? 0.045 : 0.19 + pulse * 0.05);
    g.drawPolygon(points);
    g.endFill();
    for (const [i,[dx,dy]] of edges.entries()) {
      if (tiles.has(key(x+dx,y+dy))) continue;
      const j = 2 * ((i+1)%4);
      const width = Math.max(1,cam.scaleAt(x,y,0) * 0.022);
      for (const [size,tint,a] of [[width*3,0x9e2035,0.34],[width,0xffb99e,0.63+pulse*0.22]]) {
        g.lineStyle(size,tint,a);
        g.moveTo(points[i*2],points[i*2+1]);
        g.lineTo(points[j],points[j+1]);
      }
    }
  }
}

export function syncKingdomFx(battle, world, enabled) {
  const { fx, official:{system} } = battle;
  const fields = enabled && world.fields?.filter(a =>
    a.kind === 'domain' && world.tick >= a.start && world.tick < a.end);
  let state = battle.kingdomFx;
  const jumped = state && (state.world !== world || world.tick < state.tick ||
    world.tick > state.tick + 5 || state.tier !== system.tier);
  if (jumped || !fields?.length) {
    if (state) for (const [k,handle] of state.loops) {
      handle.kill();
      if (!jumped && enabled && system.active) {
        const [x,y] = state.tiles.get(k);
        system.spawn(END,{ pos:[x-10,y-9,0], groundZ:0 });
      }
    }
    state = battle.kingdomFx = null;
    if (!fields?.length) return;
  }
  if (!state) state = battle.kingdomFx = { world, tier:system.tier, loops:new Map() };
  state.tick = world.tick;
  const { loops } = state;
  const { walkableXBounds:[left,right], walkableYBounds:[lo,hi] } = world.c.map.corridor;
  const tiles = new Map();
  for (const a of fields) {
    const r = a.r - 0.5;
    for (let x=a.x-r; x<=a.x+r; x++) for (let y=a.y-r; y<=a.y+r; y++) {
      if (x < left || x > right || y < lo || y > hi) continue;
      tiles.set(key(x,-y),[x,-y]);
    }
  }
  // One 4×4 cast or three linked casts (4×10) at high detail.
  const rich = system.active && system.lod.level === 0 && tiles.size <= 40 && system.lib.has(RANGE);
  for (const [k,handle] of loops) if (!rich || !tiles.has(k) || !handle.alive) {
    handle.kill();
    if (rich && !tiles.has(k)) {
      const [x,y] = state.tiles.get(k);
      system.spawn(END,{ pos:[x-10,y-9,0], groundZ:0 });
    }
    loops.delete(k);
  }
  state.tiles = tiles;
  if (rich) for (const [k,[x,y]] of tiles) if (!loops.has(k)) {
    const handle = system.spawn(RANGE,{ pos:[x-10,y-9,0], groundZ:0 },{ loop:true });
    if (handle) loops.set(k,handle);
  }
  outline(fx.domainGfx, battle.cam, tiles, world.tick, loops.size === tiles.size);
}
