import { FRONT, HALF_LENGTH, HALF_WIDTH, HUB_RADIUS, STORM_RADIUS, MINE_DECK, MINE_RADIUS,
  CORE_X, POST_X, STATUE_X, MINE_Y, OUTER_APPROACH } from '/shared/rb_threeLane.js';
import { PI, TAU, steel, gunmetal, recess, paint, ink, bevel, alloy,
  BORE, cityGeometry, cityKit } from './CityGeometry.js';
import { cityBridges } from './CityBridges.js';
import { workshops, cityBlocks } from './CityWorks.js';

const square = (x) => x*x;
function tone(x,z,scalar) {
  const q = Math.abs(x + .5), r = Math.abs(z + .5);
  const s = scalar * (1 + .012*Math.sin(q*8.7+r*1.53) + .009*Math.sin(q*1.34+r*6));
  return [s*.92,s*.98,s*1.04];
}

// Only the broken facade and the southern core abutment carry stress marks.
// Use the original top UVs on the ordinary road slab, with no separate mesh.
function shoulderCrack(x,z,half,core) {
  if (z === -half) {
    // The 0734 branch exits at 49% depth. Crop its lower edge so the
    // exit meets 0503 at 57% depth on the shared seam.
    if (x === -10) return { id: 734, turn: -1, centre: -9, width: 2, crop: .14 };
    if (x === -9) return { id: 503, turn: 1, centre: -9, width: 2 };
  }
  if (z === half-1 && x === core-4)
    return { id: 530, turn: -1, centre: x+.5, width: 1 };
}

// Clip only boundary panels. The street grid continues through the hub and
// meets the same bevel on all four approaches. No square overlay below it.
function pavement(g, front, { half, hub, end, tower, standard, core = FRONT.core }) {
  const shoulder = Math.sqrt(square(hub) - square(half));
  const { part, tile, box, line, lit } = g;
  for (const s of [-1,1]) {
    box(recess,s*(end+2)/2,-.64,0,end-2,1.2,2*half);
    box(recess,0,-.64,s*(half+2)/2,4,1.2,half-2);
  }
  for (let x = -end; x < end; x++) {
    for (let z = -half; z < half; z++) {
      const edge = Math.abs(z+.5), depot = Math.abs(x+.5) > (standard ? end : 26);
      const base = depot ? .88 : edge > half-1 && Math.abs(x+.5)>6 ? .92 : 1;
      if (Math.hypot(Math.abs(x+.5)+.5,edge+.5) < BORE) continue;
      const dx = Math.abs(x+.5);
      const stripe = standard && edge === half-.5 && dx >= end-5 && dx < end-2 && g.parts?.[496];
      tile(x+.5,z+.5,0,tone(x,z,base),[-end,end,...(dx<shoulder ? [-hub,hub] : [-half,half])],
        stripe ? 496 : 695,0,stripe && z < 0 ? -1 : 1,standard && shoulderCrack(x,z,half,core));
    }
  }
  // At the north and south wings the outer edge follows the hub cylinder.
  for (const sign of [-1,1]) for (let x = -Math.ceil(shoulder); x < shoulder; x++)
    for (let z = half; z < hub; z++) {
      if (Math.hypot(Math.min(Math.abs(x),Math.abs(x+1)),z) < hub)
        tile(x+.5,sign*(z+.5),0,tone(x,z,1),null,695,hub);
    }
  // Calculate both bridge jambs from the oblique tangent, including rail clearance.
  const { a, u } = OUTER_APPROACH[0];
  const split = -(a.x + HALF_WIDTH*u.x/u.y), clearance = 2.06/u.y;
  // Shift the rear duct inboard so it cannot cross the angled bridge mouth.
  const ducts = front ? [tower, core - .5] : [POST_X, STATUE_X, CORE_X].map((x) =>
    Math.floor(Math.min(x,split-clearance-1.54)-.5)+.5);
  for (const side of [-1,1]) {
    for (const ns of [-1,1]) {
      for (const [lo,hi] of (front ? [[shoulder,end]] : [[shoulder,split-clearance],[split+clearance,end]])) {
        const x = side*(lo+hi)/2, w = hi-lo, z = ns*half;
        g.armor(x,z+ns*.48,w,0,.064);
        box(steel,x,-.43,z+ns*.15,w,.83,.31);
        box(gunmetal,x,-.62,z+ns*.294,w,.24,.11);
        box(alloy,x,-.54,z+ns*.353,w,.063,.018);
        const cuts = [lo+.05,hi-.05];
        if (standard) {
          // Second step outside the continuous inner channel.
          box(gunmetal,x,-.53,z+ns*.79,w,.66,.45);
          box(alloy,x,-.31,z+ns*1.02,w,.057,.045);
          cuts.push(end-5,end-.06);
          for (let u = Math.ceil(lo)+.5; u < hi; u++) {
            const a = side*u, b = z+ns*.78;
            const corner = u >= hi-2, footing = Math.abs(u-tower)<1 || Math.abs(u-core)<1;
            if (corner || footing || u === 3.5) {
              part(514,a,-.134,b,[.97,.97,.74]);
              if (corner) part(720,a,.334,b,.86);
            } else if ((ns < 0 && a === -8.5) || (ns > 0 && a === core-3.5)) {
              part(721,a,-.72,b,[.99,1,.74]);
              part(527,a,.096,b,.74);
            } else if (u % 4 < 2) {
              part(1,a,-.195,b,[.9,.86,.97],PI/2);
            } else {
              part(u % 4 < 3 ? 492 : 495,a,-.676,b,[.98,1,.63]);
            }
          }
        }
        for (const pos of ducts) {
          if (pos > lo && pos < hi) cuts.push(pos-1.54,pos+1.54);
        }
        cuts.sort((a,b) => a-b);
        for (let i = 0; i < cuts.length; i += 2) {
          const a = cuts[i], b = cuts[i+1];
          for (let u = a; u < b; u += .94) {
            const length = Math.min(.67,b-u);
            // Leave the paint worn through at the two damaged curb joints.
            const worn = ns < 0 ? -8.24 : core-3.33;
            const centre = side*(u+length/2);
            if (standard && Math.abs(centre-worn) < .47) continue;
            line(ink,centre,ns*(half-.24),length,.032);
          }
        }
        for (let i = 0; i < Math.floor(w); i++) {
          const px = side*(lo+.52+i);
          if (i%4 === 0) {
            box(gunmetal,px,-.14,z+ns*.19,.7,.435,.36);
            line(bevel,px,z+ns*.19,.55,.18,.081);
            for (let j = 0; j < 3; j++) line(recess,px-.13+j*.13,z+ns*.19,.052,.18,.084,.31);
          } else if (i%4 === 2) {
            part(54,px,-.205,z+ns*.18,[.99,.85,.46], ns<0 ? PI : 0);
          }
        }
      }
      // Every emplacement gets one matched pair of cable ducts in the
      // shoulders. Expansion joints land on tile boundaries, and stop before
      // the walking lane instead of drawing arrows to empty space.
      for (const station of ducts) {
        const x = side*station, z = ns*(half-.5);
        for (const dir of [-1,1]) {
          const edge = x+dir*(Number.isInteger(station) ? 2 : 1.5);
          line(gunmetal,edge,ns*(half-1),.072,1.95,.003);
          line(bevel,edge+.033,ns*(half-1),.018,1.95,.005);
          line(steel,edge,ns*(half-1.83),.21,.32,.007);
          for (const k of [-1,1]) line(bevel,edge,ns*(half-1.83+k*.082),.101,.027,.011);
        }
        line(steel,x,z,2.84,.78,.004);
        line(gunmetal,x,z,2.76,.70,.006);
        for (let i = -1; i <= 1; i++) {
          const pos = x + i*.905;
          if (i) {
            line(recess,pos,z,.792,.552,.008);
            for (let k = -3; k <= 3; k++) line(alloy,pos+.106*k,z,.069,.507,.011,.17);
          } else {
            g.cover(pos,z);
            line(recess,pos,z,.73,.19,.011);
            for (let k = -1; k <= 1; k++)
              line(0xffbe65,pos+k*.195,z,.156,.055,.014,0,lit);
          }
        }
      }
      if (!front) for (const f of [-1,1]) {
        const x = side*(split+f*(clearance+.44)), z = ns*4.29;
        part(492,x,-.78,z,[.8,1,.55]);
        part(578,x,.071,z,.72);
      }
    }
    // The two support routes branch through the rear loading yard.
    box(gunmetal,side*(end+.29),-.32,0,.6,1,2*half+.28);
    for (let i = 1-half; i < half; i++) {
      part(9,side*(end+.28),-.16,i,[.96,.76,.59],PI/2);
      if (!standard) line(bevel,side*(end-.12),i,.13,.79);
    }
    g.armor(side*(end+.71),0,2*half,PI/2,.17);
    if (!front) for (const z of [-2.88,2.88]) {
      line(steel,side*split,z,2*clearance,.23,.005);
      line(bevel,side*split,z,2*clearance,.032,.009);
    }
  }
}

// Ring gaps are geometric. A bridge of constant width cuts progressively
// larger angles out of the smaller radii.
function rimSections(z,r,front,half) {
  const a = Math.asin((z ? 2.05 : half+.03)/r);
  const b = Math.asin(2.05/r);
  const arcs = [];
  for (const sign of [-1,1]) {
    if (front || z*sign > 0) arcs.push([a,PI-a]);
    else arcs.push([a,PI/2-b],[PI/2+b,PI-a]);
    if (sign<0) {
      for (const pair of arcs) [pair[0],pair[1]] = [-pair[1],-pair[0]];
    }
  }
  return arcs;
}

function turntable(g, z, front, street) {
  const { part, box, arc, line, drum, lit, metal, markings } = g;
  const mid = !z, radius = mid ? street.hub : MINE_DECK, capture = mid ? street.capture : MINE_RADIUS;
  const radial = (color,r,angle,w,d,y,layer = markings) =>
    line(color,r*Math.cos(angle),z+r*Math.sin(angle),w,d,y,angle,layer);
  // Buried bearing, structural supports and service access outside the road.
  if (mid) {
    drum(steel,0,-4.51,0,radius-.45,5.8,112);
    arc(gunmetal,0,radius,radius,-.04,0,TAU,metal,-.95);
    arc(alloy,0,radius+.014,radius+.014,-.73,0,TAU,metal,-.85);
    arc(recess,0,2,radius,-.038,0,TAU,metal);
  } else {
    drum(steel,0,-3.48,z,radius-.45,5.8,112);
    drum(gunmetal,0,-.495,z,radius,.91,144);
    drum(alloy,0,-.79,z,radius+.014,.125,144);
    drum(recess,0,-.125,z,radius,.173,144);
  }
  for (let i = 0; i < 24; i++) {
    const t = i*PI/12, x = (radius-.11)*Math.cos(t), v = z+(radius-.11)*Math.sin(t);
    box(steel,x,-3.58,v,.41,5.07,.53,t);
    box(gunmetal,x,-1.52,v,.58,.37,.74,t);
  }
  for (const [lo,hi] of rimSections(z,radius,front,street.half)) {
    arc(steel,z,radius-.12,radius+.24,.022,lo,hi,metal);
    arc(gunmetal,z,radius+.235,radius+.235,.022,lo,hi,metal,-.62);
    arc(alloy,z,radius-.08,radius+.005,.026,lo,hi);
    arc(bevel,z,radius+.24,radius+.43,-.19,lo,hi,metal);
    arc(steel,z,radius+.43,radius+.43,-.19,lo,hi,metal,-.44);
    const count = Math.max(2,Math.round(radius*(hi-lo)/.94));
    for (let i = 0; i < count; i++) {
      const t = lo + (hi-lo)*(i+.5)/count, r = radius+.165;
      const x = r*Math.cos(t), v = z + r*Math.sin(t);
      box(gunmetal,x,.103,v,.32,.19,.62,t);
      box(steel,x,.205,v,.298,.05,.59,t);
      radial(bevel,r,t,.048,.32,.235);
    }
  }
  if (!mid) {
    drum(0x747f8d,0,-.076,z,radius,.15,144);
    arc(0x586471,z,2.54,3.58,.001);
    for (let j = 0; j < 24; j++) {
      const a = j*PI/12;
      radial(steel,3.45,a,1.76,.026,.003);
      part(1,2.15*Math.cos(a),-.043,z+2.15*Math.sin(a),[.58,.22,.54],a);
      if (j%2 === 1) {
        radial(gunmetal,3.23,a,.29,.7,.005);
        radial(paint,3.23,a,.106,.51,.009);
      }
    }
    arc(gunmetal,z,2.43,2.58,.005);
    arc(ink,z,2.35,2.416,.006);
    // The two ends of the power line differ physically: radiators in the north,
    // parallel feeder bundles at the south end.
    const sign = Math.sign(z);
    box(gunmetal,0,-1.31,z+5.12*sign,5.5,1.51,2.56);
    if (sign < 0) for (let j = -2; j <= 2; j++) part(9,j,-.6,z-5.33,[.99,1.08,1.56]);
    else for (let i = -1; i <= 1; i++) part(143,i*1.23,-1.19,z+5.85,[1.1,.56,1.05]);
  }
  // An inset race in the tiled street, with open shoulder transitions.
  arc(recess,z,capture-.145,capture+.14,.005);
  arc(bevel,z,capture+.067,capture+.115,.009);
  arc(alloy,z,capture-.065,capture+.02,.011);
  const ticks = mid ? 32 : 24;
  for (let i = 0; i < ticks; i++) {
    const a = i*TAU/ticks;
    radial(i%4 ? steel : ink,capture-.24,a,i%4 ? .12 : .29,i%4 ? .047 : .085,.012);
    if (i%4 === 0) {
      for (const dir of [-1,1]) radial(bevel,capture,a+dir*.04,.21,.071,.014);
    }
  }
  if (mid) {
    // Segmented inspection covers at the four corners of the intersection.
    for (const [lo,hi] of rimSections(0,radius-.45,front,street.half)) {
      arc(gunmetal,0,radius-.52,radius-.24,.008,lo,hi);
      for (let i = 0; i < 5; i++) {
        const step = (hi-lo)/5;
        arc(i === 2 ? bevel : alloy,0,radius-.48,radius-.28,.012,
          lo+i*step+.009,lo+(i+1)*step-.009);
      }
    }
    if (!front) for (const ns of [-1,1]) for (const dir of [-1,1]) {
      const x = dir*1.52;
      line(ink,x,ns*5.19,.043,1.48,.009);
      line(paint,x,ns*4.45,.24,.042,.013);
    }
  }

  if (mid) return reactor(g);
  // Recesses hold the active machinery indicators even when powered down.
  const sockets = 6;
  for (let i = 0; i < sockets; i++)
    radial(recess,2.22,(i+.5)*TAU/sockets,.177,.568,.012);

  // Project the surveyed circular rotor through a flush access hatch. Its
  // highest point stays below the contact shadow and all targeting effects.
  const motor = 1.82;
  const rise = .009;
  drum(recess,0,-.02,z,motor+.19,.044,96);
  arc(steel,z,motor+.09,motor+.205,.007);
  arc(0xffb858,z,motor,motor+.054,.01,0,TAU,lit);
  part(158,0,.018-rise*6.1702,z,[motor/5,rise,motor/5]);
  drum(gunmetal,0,.012,z,motor*.37,.012);
  arc(0xffc879,z,motor*.26,motor*.31,.02,0,TAU,lit);
  for (let j = 0; j < 12; j++) radial(bevel,motor+.139,j*PI/6,.068,.1,.015);
}

// The two surveyed 14-16 rotor meshes are concentric. Set their heights
// from the top of each mesh so the blades never cross the picking plane.
function reactor(g) {
  const { arc, drum, part, metal, lit, parts } = g;
  const amber = 0xe5a963, cyan = 0x71ccd5;
  arc(gunmetal,0,BORE-.065,BORE+.014,-.028,0,TAU,metal,.002);
  arc(bevel,0,BORE-.038,BORE-.012,-.013,0,TAU,metal,-.002);
  arc(recess,0,BORE-.065,BORE-.065,-.028,0,TAU,metal,-1.6);
  drum(recess,0,-1.57,0,BORE,.05,112);
  if (parts) {
    const scale = 1.77 / (parts[158].extent[0]/2);
    for (const [id,top,rise] of [[158,-.074,.2],[19,-.34,.19]]) {
      part(id,0,top-parts[id].extent[1]*rise,0,[scale,rise,scale],0,[1.08,1.16,1.24]);
    }
  } else {
    drum(steel,0,-.22,0,1.75,.2);
    drum(gunmetal,0,-.15,0,1.48,.11);
  }
  for (let i = 0; i < 12; i++) {
    const a = i*TAU/12;
    arc(i%3 ? amber : cyan,0,1.765,1.787,-.066,a+.055,a+.39,lit);
    arc(cyan,0,.83,1.38,-.66,a+.06,a+.23,lit);
  }
  drum(gunmetal,0,-.28,0,.48,.24);
  arc(steel,0,.37,.48,-.136,0,TAU,metal,-.16);
  arc(amber,0,.317,.367,-.133,0,TAU,lit);
  drum(recess,0,-.154,0,.316,.024);
  arc(cyan,0,.142,.16,-.14,0,TAU,lit);
}

export async function loadCityDeck(plots, slot, config) {
  const kit = await cityKit().catch((err) => { console.warn(err); return null; });
  const g = cityGeometry(kit);
  const front = plots.some((p) => p.front);
  const standard = config?.lanes?.standard;
  const street = standard ? {
    standard, half: config.map.corridor.walkableYBounds[1], end: config.map.corridor.walkableXBounds[1],
    tower: config.lanes.tower, core: config.lanes.core,
    hub: config.map.corridor.walkableYBounds[1]+.75, capture: config.lanes.radius,
  } : { half: HALF_WIDTH, end: front ? FRONT.end : HALF_LENGTH, tower: FRONT.tower,
    hub: HUB_RADIUS, capture: STORM_RADIUS };
  pavement(g, front, street);
  if (!front) cityBridges(g);
  for (const z of front ? [0] : [-MINE_Y,0,MINE_Y]) turntable(g,z,front,street);
  cityBlocks(g,plots,slot,street);
  const root = g.build();
  root.userData.localCity = !!kit;
  const own = plots.find((p) => p.slot === slot);
  if (own) workshops(root,[own]);
  return root;
}
