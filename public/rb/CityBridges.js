import { BRIDGE_HALF, HALF_WIDTH, HUB_RADIUS, MINE_DECK, MINE_Y, OUTER_APPROACH,
  TURN_RADIUS } from '/shared/rb_threeLane.js';
import { steel, recess, gunmetal, bevel, ink, white } from './CityGeometry.js';

const offsets = [-BRIDGE_HALF, -.6, .6, BRIDGE_HALF];
const outer = [];
let length = 0;
for (const p of OUTER_APPROACH) {
  const heading = Math.atan2(p.u.y, p.u.x);
  const extent = p.center ? TURN_RADIUS * (heading - Math.atan2(p.v.y, p.v.x)) :
    Math.hypot(p.b.x-p.a.x, p.b.y-p.a.y);
  outer.push({ ...p, heading, begin: length, end: length + extent });
  length += extent;
}

const join = (r, v) => Math.sqrt(r*r - v*v);
const start = HALF_WIDTH / outer[0].u.y;
const run = length - MINE_DECK - start;
const middle = MINE_Y - MINE_DECK - HUB_RADIUS;
const lerp = (a,b,t) => a + (b-a)*t;

// The first and last panels fan out to the exact street or circular cut.
// Both sides of a joint share precisely the same map at the same station.
export function bridgePoint(side, ns, s, v, h = 0) {
  if (!side) return [v, h, ns*lerp(join(HUB_RADIUS, v), MINE_Y - join(MINE_DECK, v), s/middle)];
  const edge = (HALF_WIDTH - outer[0].u.x*v)/outer[0].u.y;
  const shift = (edge-start)*Math.max(0,1-s/3) + (MINE_DECK-join(MINE_DECK,v))*Math.max(0,1-(run-s)/3);
  const t = start + s + shift;
  const p = outer.find((part) => t <= part.end);
  const d = t-p.begin;
  if (!p.center) return [-side*(p.a.x + d*p.u.x - v*p.u.y), h, ns*(p.a.y + d*p.u.y + v*p.u.x)];
  const angle = p.heading - d/TURN_RADIUS;
  return [-side*(p.center.x - (TURN_RADIUS+v)*Math.sin(angle)), h,
    ns*(p.center.y + (TURN_RADIUS+v)*Math.cos(angle))];
}

export function cityBridges(g) {
  const { face, box, rod, panel, metal, lit, markings } = g;
  function bridge(side, ns) {
    const end = side ? run : middle;
    const count = Math.round(end), pitch = end/count;
    const at = (s,v,h = 0) => bridgePoint(side, ns, s,v,h);
    const angle = (s,v) => {
      const p = at(s-.01,v), q = at(s+.01,v);
      return Math.atan2(q[2]-p[2],q[0]-p[0]);
    };
    function strip(col, lo, hi, a, b, y, h = y, layer = metal) {
      const n = Math.ceil((hi-lo)/.12);
      for (let i = 0; i < n; i++) {
        const s = lerp(lo,hi,i/n), t = lerp(lo,hi,(i+1)/n);
        face(col, at(s,a,y),at(s,b,h),at(t,b,h),at(t,a,y),layer);
      }
    }
    // Three courses of 1.2-wide, roughly one-tile-long street panels.
    strip(recess,0,end,-1.83,1.83,-.042);
    for (let j = 0; j < count; j++) for (let k = 0; k < 3; k++) {
      const shade = [.96,.98,1,.97,.99][(j*3+k*2+Math.floor(j/4))%5];
      panel(695,[shade*.92,shade*.98,shade*1.04],
        (u,h,v) => at((j+.5+u)*pitch,offsets[k]+(.5+v)*1.2,h),
        null,0,side ? side*ns > 0 : ns > 0);
    }
    const joints = [0];
    for (let j = 3; j < count-1; j += 4) joints.push(j*pitch);
    joints.push(end);
    for (const s of joints) {
      const center = Math.max(.063,Math.min(end-.063,s));
      strip(gunmetal,center-.06,center+.06,-1.8,1.8,.005,.005,markings);
      strip(bevel,center-.044,center-.018,-1.8,1.8,.009,.009,markings);
    }
    for (const sign of [-1,1]) {
      const band = (col, a,b, y, h = y, layer = metal, lo = 0, hi = end) =>
        strip(col,lo,hi,a*sign,b*sign,y,h,layer);
      for (let i = 0; i < count; i++)
        band(ink,1.504,1.536,.008,.008,markings,(i+.15)*pitch,(i+.85)*pitch);
      for (const s of [.14,end-.14]) band(ink,1.4,1.63,.012,.012,markings,s-.024,s+.024);
      band(steel,1.8,2.045,.018);
      band(gunmetal,1.81,1.935,.024);
      band(recess,1.8,1.8,0,-.9);
      band(steel,2.045,2.045,-.09,-1.15);
      band(bevel,2.045,2.045,.02,-.09);
      // Three service treads, all outside the 3.6-wide walkable surface.
      for (let i = 0; i < 3; i++) {
        const a = 2.045+i*.27, b = a+.27, y = -.16-i*.17;
        band(i === 1 ? steel : 0x687787,a,b,y);
        band(gunmetal,b,b,y,y-.205);
        band(bevel,b-.043,b,y+.005);
        for (let j = 1; j < count; j++) band(recess,a,b,y+.009,y+.009,markings,j*pitch-.015,j*pitch+.015);
      }
      const lamps = Math.max(1,Math.round((end-.5)/2));
      for (let i = 0; i <= lamps; i++) {
        const s = lerp(.24,end-.24,i/lamps);
        const [x, , z] = at(s,sign*1.965), yaw = angle(s,sign*1.965);
        box(gunmetal,x,.133,z,.25,.3,.21,yaw);
        box(steel,x,.283,z,.26,.042,.22,yaw);
        box(white,x,.314,z,.18,.025,.13,yaw,lit);
      }
      // The pipes meet the same openings as the bridge girder and continue
      // to the mineral drum. Collars are aligned with the support frames.
      for (let i = 0; i < 2; i++) {
        const v = sign*(2.15+i*.43), y = -1.18 - i*.1;
        for (let j = 0; j < count*2; j++) {
          const a = j*pitch/2, b = a + pitch/2;
          rod(i ? 0x816140 : steel,at(a,v,y),at(b,v,y),.176);
          if (j%6 === 2) rod(gunmetal, at(a,v,y),at(a+.14,v,y),.235);
        }
      }
    }
    for (let i = .95; i < end; i += 4*pitch) {
      const [x, ,z] = at(i,0);
      box(gunmetal,x,-1.62,z,.62,.49,5.78,angle(i,0));
      for (const k of [-1,1]) {
        const [u, ,v] = at(i,1.38*k);
        box(steel,u,-3.86,v,.71,4.58,.64,angle(i,0));
        if (i+1.8<end) rod(bevel,at(i,1.46*k,-3.7),at(i+1.8,1.46*k,-1.18),.104);
      }
    }
  }
  for (const ns of [-1,1]) for (const side of [-1,0,1]) bridge(side,ns);
}
