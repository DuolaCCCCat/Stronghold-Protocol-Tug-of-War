import * as T from '/vendor/three.module.js';
import { ROADS, MINES, MINE_RADIUS, STORM_RADIUS, mineY, mineDisplay } from '/shared/rb_threeLane.js';
import { plotX, standardForecast } from './plotLayout.js';
import { COL_PITCH, ROW_PITCH } from '/shared/rb_standardFormation.js';

// Inlay the only progress arc into the inspection groove. It always starts
// at twelve o'clock. One segment represents about half a percentage point.
function capture(scene, lane, amount, side, paused = false) {
  const arcs = scene.captureArcs ??= {};
  if (!arcs[lane]) {
    const r = lane === 'mid' ? (scene.c.lanes.radius ?? STORM_RADIUS) : MINE_RADIUS;
    const geo = new T.RingGeometry(r-.11,r+.075,192,1,Math.PI/2).rotateX(-Math.PI/2);
    const mesh = new T.Mesh(geo,new T.MeshBasicMaterial({ toneMapped:false }));
    mesh.position.set(0,.022,lane === 'mid' ? 0 : mineY(lane));
    mesh.name = 'capture-' + lane;
    scene.scene.add(mesh);
    arcs[lane] = mesh;
  }
  const arc = arcs[lane];
  arc.visible = amount > 0;
  arc.geometry.setDrawRange(0,Math.ceil(192*Math.min(1,amount))*6);
  arc.scale.x = side === 'RED' ? -1 : 1;
  arc.material.color.setHex(paused ? 0xf5ab3b : lampColor(side));
}

const lampColor = (side) => side === 'BLUE' ? 0x49dfff : 0xff6253;

// Only hatch the preferred forward rows, clipped to the owner's board.
function formationDecal(scene) {
  const plot = scene.plots[scene.slot];
  const mesh = new T.Mesh(new T.PlaneGeometry(plot.cols,plot.rows).rotateX(-Math.PI/2),
    new T.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { path: { value: new T.Vector3() }, field: { value: new T.Vector2() } },
      vertexShader: `
        varying vec2 ground;
        void main() {
          ground = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }`,
      fragmentShader: `
        varying vec2 ground;
        uniform vec3 path;
        uniform vec2 field;
        void main() {
          vec2 d = (ground-path.xy)*vec2(path.z*${COL_PITCH},${ROW_PITCH});
          float px = max(fwidth(d.x), fwidth(d.y));
          float edge = max(length(d)-field.x,max(abs(d.y)-field.y,-d.x));
          float phase = (d.x-d.y)/max(.54,px*9.0);
          float stripe = smoothstep(.42,.58,fract(phase));
          float hatch = mix(.16,.42,stripe)*(1.0-smoothstep(-px,0.0,edge));
          float rim = .89*(1.0-smoothstep(.45*px,1.45*px,abs(edge)));
          gl_FragColor = vec4(1.0,.58+.3*rim,.1+.42*rim,max(hatch,rim));
        }`,
    }));
  mesh.name = 'standard-shooting-field';
  mesh.renderOrder = 8;
  mesh.position.set(plot.originX+plot.cols/2,.055,plot.originY+plot.rows/2);
  scene.scene.add(mesh);
  return mesh;
}

function standardMarks(scene, g, showPriority) {
  const forecast = showPriority && standardForecast(g, scene.plots[scene.slot]);
  if (forecast?.band) {
    const decal = scene.formation ??= formationDecal(scene);
    const { x, y, sign, range, band } = forecast;
    decal.material.uniforms.path.value.set(x-decal.position.x,y-decal.position.z,sign);
    decal.material.uniforms.field.value.set(range,band);
    decal.visible = true;
  } else if (scene.formation) scene.formation.visible = false;

  const chosen = scene.fog.units.get(g.inspect);
  const range = chosen?.range;
  for (const side of ['BLUE','RED']) {
    const tower = g.world.all.find((u) => u.kind === 'statue' && u.side === side && !u.dead && u.hp > 0);
    const rims = scene.towerRims ??= {};
    if (!tower) {
      if (rims[side]) rims[side].visible = false;
      continue;
    }
    if (!rims[side]) {
      const r = tower.range;
      const geo = new T.RingGeometry(r-.055,r,144).rotateX(-Math.PI/2);
      const mat = new T.MeshBasicMaterial({
        color: lampColor(side), transparent: true, depthWrite: false, toneMapped: false,
      });
      const rim = rims[side] = new T.Mesh(geo, mat);
      rim.name = 'standard-tower-' + side;
      rim.position.set(tower.x, .032, tower.y);
      scene.scene.add(rim);
    }
    const rim = rims[side];
    rim.visible = true;
    rim.material.opacity = g.inspect === tower.id || (range > tower.range && !chosen?.healOnly && !chosen?.supportOnly)
      ? .7 : .19;
  }
}

// These markers belong to the local formation. Project the actual corners
// so the outline fits the cell even at the far edge of the tilted view.
export function formationBadge(scene, g, unit, project, x, z, px, copies) {
  const bars = scene.bridge.bars;
  if (!bars) return;
  const pair = g.self.reservation?.materialIds;
  const index = pair ? pair.indexOf(unit.id) : -1;
  const flag = unit.id === g.self.randomSpawnTargetPlotUnitId ? 0 : unit.id === g.self.secondTarget ? 1 : -1;
  if (index === 0 && g.action === 'move' && pair.includes(g.movingId)) {
    // Only draw the link while one of the two cards is being dragged.
    const plot = scene.plots[scene.slot];
    const from = g.self.plotUnits.find(u => u.id === pair[1]);
    const moving = g.movingId === unit.id ? unit : from;
    const pos = u => {
      const hover = g.hover;
      const at = !g.valid || !hover ? u : u === moving ? hover :
        hover.col === u.col && hover.row === u.row ? moving : u;
      return project(plotX(plot,at.col), plot.originY+at.row+.5, .06);
    };
    if (from) {
      const [a,b] = pos(from), [c,d] = pos(unit);
      const len = Math.hypot(c-a,d-b);
      if (len > px*.8) {
        const dx = (c-a)/len, dy = (d-b)/len;
        const tipX = c - dx*px*.33, tipY = d - dy*px*.33;
        const w = Math.max(4,px*.21);
        bars.lineStyle(Math.max(1,px*.043),0xffcf61,.94)
          .moveTo(a+dx*px*.27,b+dy*px*.27).lineTo(tipX,tipY)
          .lineTo(tipX-dx*w+dy*w*.6,tipY-dy*w-dx*w*.6).moveTo(tipX,tipY)
          .lineTo(tipX-dx*w-dy*w*.6,tipY-dy*w+dx*w*.6).lineStyle(0);
      }
    }
  }
  const active = copies.find(v => v.cardId === unit.id);
  if (index < 0 && flag < 0) {
    if (active) {
      const [cx,cy] = project(x-.3,z+.27,.06);
      const tint = active.reinforcement ? 0x87dcff : 0x8cffe1;
      bars.beginFill(0x0f1a26,.9).drawCircle(cx,cy,Math.max(3,px*.12)).endFill();
      bars.beginFill(tint,.86).drawCircle(cx,cy,Math.max(2,px*.08)).endFill();
    }
    return;
  }
  const copy = copies.find(v => (v.reinforcement ?? 0) === flag);
  const pending = (copy && copy !== active) || (active && active !== copy);
  const tint = index === 0 ? 0xffce55 : index === 1 ? 0xffeab7 : flag === 0 ? 0x8cffe1 : 0x87dcff;
  const dashed = index === 1 || pending;
  const corners = [[-.45,-.45],[.45,-.45],[.45,.45],[-.45,.45]];
  const weight = Math.max(1,Math.min(2.5,.047*px));
  bars.lineStyle(weight,tint,.97);
  for (let i=0; i<4; i++) {
    const [a,b] = corners[i], [c,d] = corners[(i+1)%4];
    const point = (t) => project(x+a+(c-a)*t,z+b+(d-b)*t,.06);
    const count = dashed ? 3 : 1;
    for (let j=0; j<count; j++)
      bars.moveTo(...point(j/count)).lineTo(...point((j+(dashed ? .62 : 1))/count));
  }
  bars.lineStyle(0);
  if (index === 1) return;
  const [u,v] = project(x-.25,z+.27,.06);
  const h = Math.max(4.5,Math.min(9,px*.2));
  bars.beginFill(0x0f1a26,.98).drawRoundedRect(u-h*1.26,v-h,h*2.52,h*2,h*.31).endFill();
  // A solid up arrow identifies the VI destination. A double chevron
  // indicates a second body. The old body keeps the slot until it dies.
  if (index === 0) {
    bars.beginFill(tint).drawPolygon([u,v-.8*h,u+.78*h,v,u+.32*h,v,u+.32*h,v+.7*h,
      u-.32*h,v+.7*h,u-.32*h,v,u-.78*h,v]).endFill();
  } else {
    const dir = g.self.side === 'BLUE' ? 1 : -1;
    for (const a of [-.4,.4]) {
      const left = u+(a-.26)*dir*h, right = u+(a+.26)*dir*h;
      bars.lineStyle(Math.max(1.4,.31*h),tint).moveTo(left,v-.61*h).lineTo(right,v).lineTo(left,v+.61*h);
    }
    bars.lineStyle(0);
    if (copy && !pending) bars.beginFill(tint).drawCircle(u+1.1*h,v-.82*h,.31*h).endFill();
  }
}

// Lamps sit inside the painted sockets. They use the public objective
// state only and never query hidden units or drive a simulation update.
function panelLights(scene, z, radius, count, color) {
  for (let i = 0; i < count; i++) {
    const t = (i+.5)*2*Math.PI/count;
    scene.batch('box', radius*Math.cos(t), z+radius*Math.sin(t), .103,.004,.49,
      color, z ? .017 : -.007, false, -t);
  }
}

export function laneMarks(scene, g, showPriority) {
  const { lanes, tick } = g.world;
  const ring = (x, y, r, color) => scene.batch('marker', x, y, r * 2, 1, r * 2, color, 0.025, false);
  const { mines, rich } = mineDisplay(g);
  if (!g.c.lanes.front) for (const lane of MINES) {
    const { progress } = lanes[lane];
    const owner = mines[lane]?.side ?? lanes[lane].owner;
    const paused = mines[lane] ? !mines[lane].rate : lanes[lane].paused;
    const side = owner || (progress.BLUE > progress.RED ? 'BLUE' : 'RED');
    const tied = !owner && progress.BLUE === progress.RED;
    capture(scene, lane, owner ? 1 : progress[side]/50, side, paused);
    if (tied && !paused) scene.captureArcs[lane].material.color.setHex(0xadbfc8);
    panelLights(scene, mineY(lane), 3.23, 12, lane === rich ? 0xffdb55 : 0x957049);
    if (owner) panelLights(scene, mineY(lane), 2.22, 6, paused ? 0xffab31 : lampColor(side));
  }
  const { points, ready } = lanes.storm;
  const leader = points < 0 ? 'BLUE' : 'RED';
  capture(scene,'mid',Math.abs(points)/(g.c.lanes.points ?? 1000),leader);
  if (g.c.lanes.standard) standardMarks(scene, g, showPriority);
  if (!lanes.storm.active && ready <= tick) panelLights(scene, 0, 1.65, 8, points ? lampColor(leader) : 0xffdc8b);
  for (const s of lanes.scans) if (s.side === g.self.side) ring(s.x, s.y, 5, 0x84ffbc);
  for (let j = g.world.events.length - 1; j >= 0; j--) {
    const e = g.world.events[j];
    if (tick - e.tick > 7) break;
    if (e.event === 'RECALL' && scene.fog.point(e.x, e.y)) ring(e.x, e.y, 0.25 + (tick - e.tick) / 8, 0x8effe9);
  }
}

// Offset the controls toward the inside rim. The camera projects them in
// the same draw pass as the units. Keep the centre free for inspection.
export function placeLaneOrders(scene, screen, width, height) {
  const { top = 0, bottom = height } = scene.orderBounds || {};
  // At the edge of a small viewport, nudge by at most one button height.
  // Keep off-screen orders off the field instead of pinning them to the HUD.
  const margin = width <= 760 ? 14 : 16;
  for (const lane of ROADS) {
    const el = scene.laneOrders?.[lane];
    if (!el) continue;
    const z = lane === 'mid' ? 2.96 : mineY(lane)-Math.sign(mineY(lane))*2.68;
    const [x, projected] = screen(0, z);
    const y = Math.min(bottom - margin, Math.max(top + margin, projected));
    const offscreen = x < 0 || x > width || Math.abs(y - projected) > 2 * margin;
    const pos = offscreen ? 'translate(-200vw,-200vh)' :
      'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-50%)';
    if (el.style.transform !== pos) el.style.transform = pos;
  }
}

