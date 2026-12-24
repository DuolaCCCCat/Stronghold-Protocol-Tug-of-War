import { RB_MSG as M } from '../../shared/rb_protocol.js';
import { BOMB_RADIUS, FOCUS_TICKS, MAELSTROM_TICKS, RELAY_DISTANCE, orderBounds } from '../../shared/rb_commanders.js';
import { elevation } from './skillPose.js';
import { doctorStar } from './CommanderNativeFx.js';
import { headTiles } from './modelGeometry.js';

// Command telegraphs are part of the controls. Keep them even at minimum FX.
// Only the impact particles, falling snow and projectile trails are optional.
const TAU = 2 * Math.PI;
const WHITE = 0xfff9e9, INK = 0x101922;
const accents = {
  arrow: 0xd395ff, spear: 0xffb157, cold: 0x82e3ff, freeze: 0xcaf8ff,
  bomb: 0xff9037, mine: 0xffaa4b, rally: 0xffde77, barrier: 0xffd765,
  relay: 0x6dffd3, denial: 0x98ffd4, focus: 0xffb453, deploy: 0x64e6ff, hook: 0x61c8ff, maelstrom: 0x639eff,
};
const team = side => side === 'BLUE' ? 0x4adeff : 0xff6358;
const unit = x => Math.max(0, Math.min(1, x));
const stroke = (g, x1, y1, x2, y2) => g.moveTo(x1, y1).lineTo(x2, y2);

function layers(bridge) {
  const make = z => {
    const layer = new bridge.P.Graphics();
    layer.zIndex = z;
    bridge.root.addChild(layer);
    return layer;
  };
  return { ground: make(-9000), over: make(99000), labels: [], count: 0, surfaces: [], used: 0 };
}

// screen() returns a reused tuple. Consume both values before projecting
// another point, including at the far edge of the tilted panorama.
function arc(g, screen, x, y, r, ratio = 1, start = -Math.PI / 2) {
  const n = Math.max(1, Math.ceil(160 * ratio));
  for (let i = 0; i <= n; i++) {
    const a = start + TAU * ratio * i / n;
    const [sx, sy] = screen(x + r * Math.cos(a), y + r * Math.sin(a), .052);
    if (i) g.lineTo(sx, sy);
    else g.moveTo(sx, sy);
  }
  return g;
}

// The shared Pixi renderer has MSAA off. Rasterise only the bounds of
// each projected sight at 2x and reuse the textures between orders.
function surface(bridge, fx, x, y, w, h, z) {
  if (!bridge.P.Sprite) return null;
  const i = fx.used++;
  let entry = fx.surfaces[i];
  if (!entry) {
    const canvas = document.createElement('canvas');
    const sprite = new bridge.P.Sprite(bridge.P.Texture.from(canvas));
    sprite.scale.set(.5);
    bridge.root.addChild(sprite);
    entry = fx.surfaces[i] = { sprite, canvas, c: canvas.getContext('2d') };
  }
  const { sprite, canvas, c } = entry;
  const width = Math.ceil(w/16)*32, height = Math.ceil(h/16)*32;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  sprite.position.set(x,y);
  sprite.visible = true;
  sprite.zIndex = z;
  c.setTransform(2,0,0,2,0,0);
  c.clearRect(0,0,width/2,height/2);
  c.translate(-x,-y);
  return c;
}

const css = tint => '#' + tint.toString(16).padStart(6,'0');

function timer(bridge, fx, x, y, tint, seconds) {
  const index = fx.count++;
  let label = fx.labels[index];
  if (!label) {
    label = fx.labels[index] = new bridge.P.Text('', {
      fontFamily: 'monospace', fontWeight: 'bold', fontSize: 32, fill: WHITE,
    });
    label.anchor.set(.5);
    label.scale.set(.5);
    label.zIndex = 100003;
    bridge.root.addChild(label);
  }
  const text = (Math.max(1, Math.ceil(seconds * 10)) / 10).toFixed(1);
  if (label.text !== text) label.text = text;
  label.position.set(Math.round(x), Math.round(y));
  label.visible = true;
  const c = surface(bridge, fx, Math.round(x)-25, Math.round(y)-14, 50, 28, 100002);
  if (!c) return;
  c.beginPath();
  c.roundRect(x-23,y-12,46,24,12);
  c.fillStyle = '#07141ff2';
  c.fill();
  c.lineWidth = 1.5;
  c.strokeStyle = css(tint);
  c.stroke();
}

function sight(ctx, p, progress, tint, accent, radius = p.r, field = false) {
  const { bridge, fx, screen, px } = ctx;
  const { x, y } = p;
  const [sx,sy] = screen(x,y,.052);
  const [tx,ty] = screen(x,y-radius,.052);
  const [bx,by] = screen(x,y+radius,.052);
  const pad = Math.ceil(radius*px(y+radius,.052)) + 14;
  const left = Math.floor(Math.min(tx,bx)-pad);
  const width = 2*pad+Math.abs(bx-tx);
  const view = bridge.renderer?.screen;
  if (view && (left > view.width || left+width < 0 || ty > view.height || by < 0)) return;
  const c = surface(bridge, fx, left, Math.floor(ty)-14, width, by-ty+28, 99001);
  if (!c) return;
  function ring(r, width, color, ratio = 1) {
    c.beginPath();
    arc(c, screen, x,y,r,ratio);
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  }
  c.lineCap = 'round';
  if (field) {
    ring(radius,1.7,css(tint));
    if (progress != null) ring(radius*progress,1.5,'#f1fcff88');
    return;
  }
  ring(radius,4,'#09192773');
  ring(radius,1.8,css(tint));
  ring(radius*.915,1.3,'#f0fcff88');
  if (progress != null) ring(radius*.915,2.8,css(accent),1-progress);
  c.strokeStyle = '#ecfcffdd';
  c.lineWidth = 1.5;
  c.beginPath();
  const ticks = pad > 130 ? 48 : 24;
  for (let i = 0; i < ticks; i++) {
    const a = TAU*i/ticks, major = i%(ticks/4) === 0;
    const [ex,ey] = screen(x+radius*Math.cos(a),y+radius*Math.sin(a),.052);
    const d = Math.hypot(ex-sx,ey-sy) || 1;
    const dx = (ex-sx)/d, dy = (ey-sy)/d;
    const length = major ? 8 : i%3 ? 2 : 4;
    c.moveTo(ex+dx*length,ey+dy*length);
    c.lineTo(ex+dx,ey+dy);
  }
  c.stroke();
  c.translate(sx,sy);
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.moveTo(8,0);
    c.lineTo(14,0);
    c.moveTo(5,0);
    c.lineTo(0,5);
    c.rotate(Math.PI/2);
  }
  c.lineWidth = 4;
  c.strokeStyle = '#07172699';
  c.stroke();
  c.lineWidth = 1.8;
  c.strokeStyle = '#f5feff';
  c.stroke();
}

function selectionArea({ scene, ground, screen, position, bridge, fx }, g) {
  const { action, r } = g.currentOrder;
  if (!r) return;
  const { minX, maxX, y } = orderBounds(scene.c, action, g.self.side);
  const red = 0xff615b;
  const point = (x, y) => [...screen(x, y, .05)];
  function rect(l, b, r, t) {
    return [...point(l,b), ...point(r,b), ...point(r,t), ...point(l,t)];
  }
  const end = scene.c.lanes.end;
  for (const [x, edge] of [[minX,-end],[maxX,end]]) {
    if (x === edge) continue;
    ground.lineStyle(0).beginFill(red, .17).drawPolygon(rect(x,-y,edge,y)).endFill();
    ground.lineStyle(3,red,.93);
    for (let j = -6; j < 6; j++) stroke(ground,...point(x,j),...point(x,j+.69));
  }
  ground.lineStyle(1.5,WHITE,.75).beginFill(accents[action],.055).drawPolygon(rect(minX,-y,maxX,y)).endFill();
  const from = g.relayOrigin, to = g.aimCommand;
  if (action !== 'relay') return;
  for (const id of (from ?? to)?.ids ?? []) {
    const v = position(id);
    if (v) arc(ground.lineStyle(2,WHITE), screen,v.x,v.y,.38);
  }
  if (!from) return;
  const l = Math.max(minX,from.x - RELAY_DISTANCE);
  const h = Math.min(maxX,from.x + RELAY_DISTANCE);
  const b = Math.max(-y,from.y-RELAY_DISTANCE), top = Math.min(y,from.y+RELAY_DISTANCE);
  const vertices = [point(l,b),point(l,top),point(h,top),point(h,b)];
  const xs = vertices.map(v=>v[0]), ys = vertices.map(v=>v[1]);
  const left = Math.min(...xs), up = Math.min(...ys);
  const c = surface(bridge,fx,left-2,up-2,Math.max(...xs)-left+4,Math.max(...ys)-up+4,-8999);
  if (c) {
    c.save();
    c.beginPath();
    c.moveTo(...vertices[0]);
    for (const v of vertices.slice(1)) c.lineTo(...v);
    c.closePath();
    c.clip();
    c.beginPath();
    arc(c,screen,from.x,from.y,RELAY_DISTANCE);
    c.closePath();
    c.fillStyle = '#6dffd345';
    c.fill();
    c.strokeStyle = '#a7ffdfcc';
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }
  arc(ground.lineStyle(2,accents.relay),screen,from.x,from.y,r);
  if (to && Number.isFinite(to.x) && Number.isFinite(to.y))
    pointer(ground, point(from.x,from.y), point(to.x,to.y), to.invalid ? red : WHITE);
}

function pointer(ground, [x,y], [tx,ty], color) {
  stroke(ground.lineStyle(2,color),x,y,tx,ty);
  const a = Math.atan2(ty-y,tx-x);
  for (const d of [-.5,.5]) stroke(ground,tx,ty,tx-12*Math.cos(a+d),ty-12*Math.sin(a+d));
}

function reticle(ctx, p, aim, deadline) {
  const { ground, t, screen, bridge, fx } = ctx;
  const { x, y, action, r } = p;
  const tint = p.invalid ? 0xff574d : aim ? WHITE : team(p.side);
  const accent = p.invalid ? 0xff574d : accents[action];
  const progress = aim ? null : unit((t-p.tick)/Math.max(1,deadline-p.tick));
  arc(ground.lineStyle(0).beginFill(accent,.14),screen,x,y,r).endFill();
  sight(ctx,p,progress,tint,accent);
  if (action === 'mine') sight(ctx,p,null,WHITE,accent,.7,true);
  if (!aim) {
    const [tx,ty] = screen(x,y-r,.052);
    timer(bridge,fx,tx,ty-23,tint,(deadline-t)/10);
  }
}

// A bolt cuts across the street. A lance descends from high above the ring.
function projectile({ screen, over, t }, p) {
  const left = p.impact - t;
  if (left < 0 || left > 5) return;
  const arrow = p.action === 'arrow', k = left/5;
  const dir = p.side === 'BLUE' ? -1 : 1;
  const point = f => screen(p.x + dir*(arrow ? 6 : 1.6)*f, p.y, (arrow ? 2 : 6)*f);
  const [x,y] = point(k);
  const [tx,ty] = point(k+.32);
  stroke(over.lineStyle(7,accents[p.action],.42),x,y,tx,ty);
  stroke(over.lineStyle(2,WHITE,.9),x,y,tx,ty);
}

function impact({ ground, over, screen, t, px, rich }, p, at, radius) {
  const k = unit((t - p.doneTick) / 5), fade = 1 - k;
  const color = accents[p.action];
  const [x, y] = screen(at.x, at.y, .08);
  arc(ground.lineStyle(5 * fade + 1, color, fade).beginFill(color, .36 * fade),
    screen, at.x, at.y, radius * (.28 + .90 * Math.sqrt(k))).endFill();
  if (!rich) return;
  const size = radius * px(at.y);
  over.lineStyle(0).beginFill(WHITE, .75 * fade).drawCircle(x, y, size * .32 * fade).endFill();
  const frost = p.action === 'freeze';
  for (let i = 0; i < (frost ? 18 : 11); i++) {
    const a = 2.4 * i, length = size * (.35 + (i % 5) * .16);
    const start = .14 + k * .7;
    const dx = length * Math.cos(a), dy = length * Math.sin(a) * .76;
    stroke(over.lineStyle(1 + (i % 3), i % 2 ? WHITE : color, fade),
      x + dx * start, y + dy * start, x + dx * (start + .28), y + dy * (start + .28) - size * .15);
  }
}

function active(ctx, p) {
  const { scene, ground, over, screen, px, t, bridge, fx, rich } = ctx;
  const { action, x, y, r } = p;
  const tint = team(p.side), color = accents[action], age = t - p.triggerTick;
  const [sx, sy] = screen(x, y, .08);
  if (action === 'bomb') {
    for (const id of p.carriers || []) {
      const v = ctx.position(id);
      if (!v) continue;
      arc(ground.lineStyle(0).beginFill(color,.09),screen,v.x,v.y,BOMB_RADIUS).endFill();
      sight(ctx,v,unit(age/30),tint,color,BOMB_RADIUS);
      const [tx, ty] = screen(v.x, v.y, v.top);
      timer(bridge, fx, tx, ty - 23, tint, (p.impact - t) / 10);
      over.lineStyle(1, INK).beginFill(color).drawPolygon([tx, ty - 4, tx - 5, ty - 12, tx + 5, ty - 12]).endFill();
    }
  } else if (action === 'mine') {
    const blink = .65 + .34 * Math.sin(age * .6);
    const s = Math.max(5, Math.min(13, px(y) * .27));
    sight(ctx,p,null,tint,color,.7,true);
    ground.lineStyle(1.7, tint).beginFill(INK, .94).drawEllipse(sx, sy, s, s * .74).endFill();
    ground.lineStyle(0).beginFill(color, blink).drawCircle(sx, sy - 1, s * .43).endFill();
  } else if (action === 'barrier') {
    // The tactical point is ground cover. Reuse terrain batches for the
    // collidable drum and the six industrial perimeter bumpers.
    const h = .47 * Math.min(1, (age + 1) / 3, (60 - age) / 3);
    if (h <= 0) return;
    scene.batch('hex', x, y, 2 * r, h, 2 * r, 0x283139, h / 2);
    scene.batch('hex', x, y, 1.6 * r, .035, 1.6 * r, 0x616974, h);
    scene.batch('hex', x, y, .61, .04, .61, tint, h + .04, false);
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6;
      scene.batch('box', x + r * Math.sin(a) * .86, y + r * Math.cos(a) * .86,
        .43, h + .15, .18, i % 2 ? 0xf8b754 : 0x353837, (h + .15) / 2, true, a);
    }
    arc(ground.lineStyle(2, tint, 1), screen, x, y, r, unit(1 - age / 60));
  } else if (action === 'maelstrom') {
    const id = p.orderId ?? p.slot + ':' + p.tick + ':' + action;
    const native = rich && bridge.fx?.commandFx?.live.get(id+'/glady_skill_03_range_02')?.handle?.effect;
    arc(ground.lineStyle(1,tint,.52).beginFill(color,native ? .055:.13),screen,x,y,r).endFill();
    arc(ground.lineStyle(2,tint),screen,x,y,r,unit(1-(t-p.impact)/MAELSTROM_TICKS));
    if (native) return;
    for (let i = 0; i < 3; i++)
      arc(ground.lineStyle(2,color,.86),screen,x,y,r*(.3+i*.22),.55,i*2.1-t*.28);
  } else if (action === 'cold') {
    arc(ground.lineStyle(0).beginFill(color,.14),screen,x,y,r).endFill();
    sight(ctx,p,(age%20)/20,tint,color,r,true);
    if (rich) for (let i = 0; i < 17; i++) {
      const a = 2.4 * i + age * .025, length = Math.sqrt((i + .5) / 17) * r;
      const [fx, fy] = screen(x + length * Math.cos(a), y + length * Math.sin(a), 1 - ((age + 7 * i) % 15) / 15);
      over.lineStyle(0).beginFill(WHITE, .8).drawCircle(fx, fy, i % 2 + 1).endFill();
    }
  }
}

// [ASSUMED] Reproject the star particles on the seat, using game time so a
// paused cast stays still. Reuse sprites across casts and overlay frames.
const spectrum = [0xff6396, 0xffce52, 0x75ffad, 0x59ddff, 0xc28aff];
function doctorCast(scene, fx, screen, px, seat, age) {
  const { bridge } = scene;
  const { x, z, level } = seat;
  const [sx, sy] = screen(x, z, level + .68);
  const r = px(z, level) * 1.32;
  const texture = doctorStar(scene);
  const fade = Math.sin(Math.PI * age);
  for (let i = 0; i < 10; i++) {
    const color = spectrum[i % 5];
    const a = TAU * (i / 10 + age * .23);
    const dx = Math.cos(a) * r, dy = Math.sin(a) * r * .72;
    const k = .54 + age * .67 + (i % 2) * .18;
    const cx = sx + dx * k, cy = sy + dy * k - r * age * .5;
    for (const width of [6, 1.5])
      stroke(fx.over.lineStyle(width, color, fade * (width > 2 ? .18 : .92)), cx - dx * .24, cy - dy * .24, cx, cy);
    const size = Math.max(6, r * (.38 + .17 * (i % 2))) * fade;
    if (texture) {
      const j = fx.starsUsed++;
      let star = fx.stars[j];
      if (!star) {
        star = fx.stars[j] = new bridge.P.Sprite(texture);
        star.anchor.set(.5);
        star.zIndex = 99001;
        bridge.root.addChild(star);
      }
      star.visible = true;
      star.position.set(cx, cy);
      star.width = star.height = size * 1.6;
      star.rotation = a;
      star.tint = color;
      star.alpha = fade;
    } else {
      const d = size * .48;
      fx.over.lineStyle(0).beginFill(color, fade).drawPolygon([cx,cy-d,cx+d*.32,cy-d*.32,
        cx+d,cy,cx+d*.32,cy+d*.32,cx,cy+d,cx-d*.32,cy+d*.32,cx-d,cy,cx-d*.32,cy-d*.32]).endFill();
    }
  }
}

export function drawCommanderFx(scene, g, screen, px, alpha, rich, ending = false) {
  const { world, aimCommand } = g, { bridge, fog } = scene;
  if (!bridge.root || !bridge.P || !scene.c.lanes?.standard) return;
  const fx = bridge.commandsFx ??= layers(bridge);
  const { ground, over } = fx;
  fx.stars ??= [];
  fx.starsUsed = 0;
  for (const star of fx.stars) star.visible = false;
  ground.clear();
  over.clear();
  for (const label of fx.labels) label.visible = false;
  for (const { sprite } of fx.surfaces) sprite.visible = false;
  fx.used = fx.count = 0;
  if (ending || world.finale) return;
  const t = world.tick + alpha;
  for (const seat of scene.commandSeats ?? []) {
    const order = scene.seatOrders?.[seat.slot];
    if (order && (order.action === 'focus' || order.action === 'deploy') && t >= order.tick && t < order.tick + 13)
      doctorCast(scene, fx, screen, px, seat, (t - order.tick) / 13);
  }
  const ctx = { scene, ground, over, bridge, fx, px, screen, t, rich,
    position(id) {
      const u = fog.units.get(id);
      if (!u) return null;
      const x = u.x + ((u.prevX ?? u.x) - u.x) * (1 - alpha);
      const y = u.y + ((u.prevY ?? u.y) - u.y) * (1 - alpha);
      const visible = u.side === g.self.side || fog.point(x, y);
      return { x: visible ? x : u.x, y: visible ? y : u.y,
        top: elevation(u, t, bridge.flight) + headTiles(u) };
    } };
  function draw(p) {
    if (world.tick < p.tick || !accents[p.action] || !(p.r > 0) ||
        !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.expired) return;
    const deadline = p.action === 'bomb' ? p.triggerTick : p.impact;
    if (p.doneTick != null) {
      if (p.action !== 'cold' && p.action !== 'barrier' && t < p.doneTick + 5) {
        if (p.action === 'arrow') {
          // A miss leaves only a small mark on the road. Do not draw the
          // entire targeting radius as splash damage from a single bolt.
          const id = p.actualHits?.[0];
          impact(ctx, p, ctx.position(id) ?? p, id == null ? .15 : .56);
        } else if (p.action === 'bomb') {
          for (const at of p.bombs || []) impact(ctx, p, at, BOMB_RADIUS);
        } else if (p.action === 'relay' && p.to) {
          impact(ctx,p,p,p.r);
          if (p.actualHits?.length) impact(ctx,p,p.to,p.r);
        } else {
          impact(ctx, p, p.landing ?? p, p.r);
          for (const h of p.healed ?? []) {
            const v = ctx.position(h.id);
            if (!v) continue;
            const [x,y] = screen(v.x,v.y,v.top+.1);
            stroke(over.lineStyle(3, accents.denial),x-5,y,x+5,y);
            stroke(over,x,y-5,x,y+5);
          }
        }
        if (p.action === 'hook') for (const id of p.actualHits ?? []) {
          const v = ctx.position(id);
          if (!v) continue;
          const [tx,ty] = screen(v.x,v.y,.4);
          const [sx,sy] = screen(v.x+(p.side === 'BLUE'? -1 : 1)*1.5,v.y,.3);
          stroke(over.lineStyle(2,accents.hook,unit(1-(t-p.doneTick)/5)),sx,sy,tx,ty);
        }
      }
    } else if (world.tick < deadline) {
      reticle(ctx, p, false, deadline);
      if (p.action === 'relay' && p.to) {
        const [x,y] = screen(p.x,p.y,.05);
        const [tx,ty] = screen(p.to.x,p.to.y,.05);
        pointer(ground,[x,y],[tx,ty],accents.relay);
        arc(ground,screen,p.to.x,p.to.y,p.r);
      }
      if (rich && (p.action === 'arrow' || p.action === 'spear')) projectile(ctx, p);
    } else active(ctx, p);
  }
  for (const p of world.queue || []) if (p.type === M.S2C_COMMAND) draw(p);
  for (const p of world.commands || []) draw(p);
  if (g.currentOrder) selectionArea(ctx,g);
  for (const v of g.relayPreview ?? []) {
    const at = ctx.position(v.id);
    if (!at) continue;
    const tint = fog.units.get(v.id)?.ownerId === g.self.id ? WHITE : accents.relay;
    arc(ground.lineStyle(2,tint),screen,at.x,at.y,.38);
    arc(ground.lineStyle(2,v.moved ? tint : 0xff654d).beginFill(tint,.16),screen,v.x,v.y,.32).endFill();
  }
  if (g.focusPreview) {
    const { target, shooters } = g.focusPreview;
    arc(ground.lineStyle(3,accents.focus),screen,target.x,target.y,.42);
    for (const u of shooters) arc(ground.lineStyle(2,WHITE,.9),screen,u.x,u.y,.32);
  }
  if (aimCommand?.r > 0 && accents[aimCommand.action] &&
      Number.isFinite(aimCommand.x) && Number.isFinite(aimCommand.y)) reticle(ctx, aimCommand, true);
  for (let i = 0; i < fx.used; i++) fx.surfaces[i].sprite.texture.update();
  for (const u of fog.units.values()) {
    if (!(u.commandRallyUntil > t || u.commandColdUntil > t || u.focusUntil > t || u.decoy || u.denialUntil > t)) continue;
    const v = ctx.position(u.id);
    const [x, y] = screen(v.x, v.y, v.top);
    if (u.focusUntil > t) {
      const s = Math.max(6,px(v.y)*.16);
      over.lineStyle(2,INK).beginFill(accents.focus,.96)
        .drawPolygon([x-s,y-2*s,x,y-1.6*s,x+s,y-2*s,x,y-.65*s]).endFill();
      arc(ground.lineStyle(2,accents.focus),screen,v.x,v.y,.46,unit((u.focusUntil-t)/FOCUS_TICKS));
    }
    if (u.decoy) {
      timer(bridge,fx,x,y-22,accents.deploy,(u.retireAt-t)/10);
      if (u.deployGuardUntil > t)
        arc(ground.lineStyle(3,accents.deploy),screen,v.x,v.y,.48,unit((u.deployGuardUntil-t)/10));
    }
    if (u.denialUntil > t) arc(ground.lineStyle(2,accents.denial),screen,v.x,v.y,.33,unit((u.denialUntil-t)/25));
    if (u.commandRallyUntil > t) {
      over.lineStyle(2, accents.rally, 1);
      for (const d of [14, 18]) over.moveTo(x - 5, y - d).lineTo(x, y - d - 4).lineTo(x + 5, y - d);
    }
    if (u.commandColdUntil > t)
      over.lineStyle(1, WHITE).beginFill(accents.cold).drawPolygon([x + 9, y - 22, x + 12, y - 17,
        x + 9, y - 12, x + 6, y - 17]).endFill();
  }
}
