import * as T from '/vendor/three.module.js';

export const PI = Math.PI, TAU = 2 * PI;
export const alloy = 0x636f79, steel = 0x4c5155, bevel = 0x94a1ac, gunmetal = 0x343941,
  recess = 0x1e2126, paint = 0xe99737, ink = 0xb8c6cd, white = 0xfff5c6;
const base = '/assets/local/scene/chernobog/';
export const BORE = 1.86;

// One indexed batch per material, including all the individually positioned
// industrial modules. Source normals are rebuilt after nonuniform scaling.
export async function cityKit() {
  const parts = await fetch(base + 'parts.json').then((r) => {
    if (!r.ok) throw Error('City modules unavailable');
    return r.json();
  });
  if (![695,494,158,19].every(id => parts?.[id])) return null;
  const textures = await Promise.allSettled(['atlas', 'emission', 'plant', 'common'].map(async (key) => {
    const map = await new T.TextureLoader().loadAsync(base + key + '.png');
    map.colorSpace = key === 'plant' ? T.SRGBColorSpace : T.LinearSRGBColorSpace;
    map.anisotropy = 4;
    return map;
  }));
  if (textures.some((r) => !r.value)) {
    for (const r of textures) r.value?.dispose();
    throw Error('City textures unavailable');
  }
  const [city, emission, plant, common] = textures.map((r) => r.value);
  return { city, emission, plant, common, parts };
}

// Clip only the slab pass. All positions are already in board space.
// No extra plane, alpha mask or square cutout across the original UV islands.
function cutDeck(shader) {
  shader.uniforms.cityBore = { value: BORE };
  const varying = 'varying vec2 cityXZ, slabUV; varying vec4 fracture; varying vec3 cityLimit;\n';
  shader.vertexShader = varying + 'attribute vec3 boundary; attribute vec2 slab; attribute vec4 crack;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', `#include <begin_vertex>
    cityXZ = position.xz;
    cityLimit = boundary;
    slabUV = slab;
    fracture = crack;`);
  shader.fragmentShader = varying + 'uniform float cityBore;\n' + shader.fragmentShader.replace(
    '#include <color_fragment>', `#include <color_fragment>
    float radius = length(cityXZ);
    float edge = min(cityLimit.x, cityLimit.y);
    if (cityLimit.z > 0.) edge = min(edge, cityLimit.z - radius);
    if (radius < cityBore || edge < 0.) discard;
    #ifdef USE_MAP
    // The surveyed crack tiles have a darker backing than the road.
    // Read only the fissure contrast, retaining the exact 0695 albedo
    // elsewhere. The taper spans the joint between neighbouring tiles.
    if (fracture.x > 0.) {
      float grain = texture2D(map, fracture.xy).g;
      float fissure = 1. - smoothstep(.008, .088, grain);
      float taper = 1. - smoothstep(.55, .98, max(abs(fracture.z), fracture.w));
      diffuseColor.rgb *= 1. - .77 * fissure * taper;
    }
    #endif
    // Preserve the narrow sun-facing chamfer when its projected width
    // falls below a pixel. Local coordinates also follow swept panels.
    vec2 footprint = max(fwidth(slabUV), vec2(.002));
    vec2 ramp = 1. - smoothstep(vec2(.003), vec2(.007) + footprint*.5, abs(slabUV + .489));
    vec2 glint = ramp * min(vec2(1.), .012 / footprint);
    diffuseColor.rgb *= 1. + .55 * max(glint.x,glint.y);
    diffuseColor.rgb *= mix(.71, 1., smoothstep(0., .55, edge));
    diffuseColor.rgb *= mix(.58, 1., smoothstep(cityBore, cityBore + .16, radius));`);
}

export function cityGeometry(kit) {
  const parts = kit?.parts;
  const colors = new Map();
  function color(hex) {
    if (typeof hex !== 'number') return hex;
    if (!colors.has(hex)) colors.set(hex, new T.Color(hex).toArray());
    return colors.get(hex);
  }
  function standard(opts = {}) {
    return new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide,
      roughness: .82, metalness: .085, ...opts });
  }
  const layers = [];
  function layer(name, material, cast = true) {
    const group = { name, material, cast, xyz: [], uv: [], colors: [], indices: [] };
    layers.push(group);
    return group;
  }
  const deck = layer('city-deck', standard(kit ? { map: kit.city, flatShading: true } : { color: 0x606569 }), false);
  deck.boundary = [];
  deck.slab = [];
  deck.crack = [];
  deck.material.onBeforeCompile = cutDeck;
  const covers = layer('service-covers', standard({ map: kit?.common ?? null }), false);
  const city = layer('city-modules', standard(kit ? { map: kit.city, emissiveMap: kit.emission,
    emissive: 0xff9847, emissiveIntensity: 1.45 } : {}));
  const machinery = layer('turbines', standard({ map: kit?.plant ?? null }));
  const metal = layer('frames', standard());
  const markings = layer('stencils', standard(), false);
  const lit = layer('pilot-lights', new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }), false);
  const makePart = (geom) => ({
    xyz: geom.attributes.position.array, uv: geom.attributes.uv.array, faces: geom.index.array,
  });
  const cube = makePart(new T.BoxGeometry());
  const tubes = new Map();
  const temp = new T.Vector3(), quat = new T.Quaternion(), up = new T.Vector3(0,1,0);

  function add(layer, m, x, y, z, sx, sy, sz, rotation, tint) {
    const { xyz, uv, indices, colors } = layer, n = xyz.length / 3;
    const rgb = color(tint);
    const cs = Math.cos(rotation || 0), sn = Math.sin(rotation || 0);
    for (let i = 0; i < m.xyz.length; i += 3) {
      const a = m.xyz[i] * sx, b = m.xyz[i+1] * sy, c = m.xyz[i+2] * sz;
      if (rotation === null) {
        temp.set(a,b,c).applyQuaternion(quat);
        xyz.push(x + temp.x, y + temp.y, z + temp.z);
      } else xyz.push(x + a*cs - c*sn, y + b, z + a*sn + c*cs);
      colors.push(rgb[0], rgb[1], rgb[2]);
      const j = i / 3 * 2;
      uv.push(m.uv[j], m.uv[j+1]);
    }
    for (const j of m.faces) indices.push(n + j);
  }
  function part(id, x, y, z, scale = 1, rotation = 0, tint = 0xffffff) {
    const m = parts?.[id];
    if (!m) return;
    const [w,h,d] = Array.isArray(scale) ? scale : [scale,scale,scale];
    add(id >= 490 ? city : machinery, m, x, y, z, w,h,d, rotation, tint);
  }
  function box(tint, x, y, z, w, h, d, rotation = 0, layer = metal) {
    add(layer, cube, x,y,z,w,h,d,rotation,tint);
  }
  function tube(sides) {
    if (!tubes.has(sides)) tubes.set(sides, makePart(new T.CylinderGeometry(1,1,1,sides)));
    return tubes.get(sides);
  }
  function rod(tint, from, to, radius, sides = 8) {
    const [x,y,z] = from, [X,Y,Z] = to;
    const length = temp.set(X-x,Y-y,Z-z).length();
    quat.setFromUnitVectors(up, temp.normalize());
    add(metal, tube(sides), (x+X)/2,(y+Y)/2,(z+Z)/2,radius,length,radius,null,tint);
  }
  function drum(tint, x, y, z, radius, height, sides = 64, layer = metal) {
    add(layer, tube(sides), x,y,z,radius,height,radius,0,tint);
  }
  const plainUV = [[0,1],[0,0],[1,0],[1,1]];
  function face(tint, a,b,c,d, layer = metal, uv = plainUV) {
    const n = layer.xyz.length / 3;
    const rgb = color(tint);
    let i = 0;
    for (const v of [a,b,c,d]) {
      layer.xyz.push(v[0],v[1],v[2]);
      layer.uv.push(...uv[i++]);
      layer.colors.push(rgb[0],rgb[1],rgb[2]);
    }
    // A mirrored bridge must still face up for the shadow normal bias.
    // DoubleSide alone would leave a stippled pattern on two of the spans.
    const ny = (b[2]-a[2])*(c[0]-a[0]) - (b[0]-a[0])*(c[2]-a[2]);
    if (ny < 0) layer.indices.push(n,n+2,n+1,n,n+3,n+2);
    else layer.indices.push(n,n+1,n+2,n,n+2,n+3);
  }
  function line(tint, x,z,w,d, y = .009, rotation = 0, layer = markings) {
    const a = Math.cos(rotation)/2, b = Math.sin(rotation)/2;
    const at = (u,v) => [x + a*u - b*v, y, z + b*u + a*v];
    face(tint, at(-w,-d),at(-w,d),at(w,d),at(w,-d),layer);
  }
  function arc(tint, z, r0, r1, y, a = 0, b = TAU, layer = markings, y1 = y) {
    const n = Math.ceil((b - a) * Math.max(16, r0/.12, r1/.12));
    const at = (i,r,h) => [Math.cos(i)*r,h,z + Math.sin(i)*r];
    for (let j = 0; j < n; j++) {
      const f = a + (b-a)*j/n, t = a + (b-a)*(j+1)/n;
      face(tint, at(f,r0,y), at(t,r0,y), at(t,r1,y1), at(f,r1,y1), layer);
    }
  }
  // The local meshes include the sides, bevel and top (18 triangles).
  // Only the vertices are swept along the bridge. UV0 stays on the source vertices.
  const fallback = { xyz: [-.5,0,-.5, -.5,0,.5, .5,0,.5, .5,0,-.5],
    faces: [0,1,2,0,2,3], extent: [1,0,1] };
  // The atlas orientation and vertex order differ between survey meshes.
  // Match top corners in local space rather than assuming equal vertex IDs.
  function crackCorners(detail) {
    const m = parts?.[detail.id];
    if (!m || m.extent[1] !== parts[695].extent[1]) return null;
    const corners = new Map();
    for (let i = 0; i < m.xyz.length; i += 3) {
      if (m.xyz[i+1] !== m.extent[1]) continue;
      const key = (m.xyz[i]*detail.turn > 0 ? 1 : 0) + (m.xyz[i+2]*detail.turn > 0 ? 2 : 0);
      corners.set(key, m.uv.slice(i/3*2,i/3*2+2));
    }
    if (corners.size !== 4) return null;
    if (detail.crop) for (const i of [0,1]) {
      const a = corners.get(i), b = corners.get(i+2);
      for (let j = 0; j < 2; j++) b[j] += (a[j]-b[j])*detail.crop;
    }
    return corners;
  }
  function panel(id, tint, project, bounds, wing = 0, reverse = false, detail = null) {
    const corners = detail && crackCorners(detail);
    const m = parts?.[id] ?? fallback;
    const n = deck.xyz.length/3;
    for (let i = 0; i < m.xyz.length; i += 3) {
      const [x,h,z] = project(m.xyz[i]*.993, m.xyz[i+1]-m.extent[1], m.xyz[i+2]*.993);
      deck.xyz.push(x,h,z);
      deck.slab.push(m.xyz[i],m.xyz[i+2]);
      if (corners) {
        const key = (m.xyz[i] > 0 ? 1 : 0) + (m.xyz[i+2] > 0 ? 2 : 0);
        deck.crack.push(...corners.get(key),2*(x-detail.centre)/detail.width,.5-Math.sign(z)*m.xyz[i+2]);
      } else deck.crack.push(0,0,0,0);
      // The original bevel is only .0075 wide. Darken the outer lip
      // and leave its sun-facing slope to the directional light.
      const lip = m.extent[1] < .2 && m.xyz[i+1] < m.extent[1]-.002 ? .6 : 1;
      deck.colors.push(tint[0]*lip,tint[1]*lip,tint[2]*lip);
      if (bounds) {
        const [l,r,t,b] = bounds;
        deck.boundary.push(Math.min(x-l,r-x), Math.min(z-t,b-z), wing);
      } else deck.boundary.push(1,1,wing);
    }
    if (m.uv) deck.uv.push(...m.uv);
    for (let i = 0; i < m.faces.length; i += 3) {
      deck.indices.push(n+m.faces[i],n+m.faces[i+(reverse ? 2 : 1)],n+m.faces[i+(reverse ? 1 : 2)]);
    }
  }
  function tile(x,z,level,shade,bounds,id = 695,wing = 0,turn = 1,detail = null) {
    panel(id,shade,(u,h,v) => [x+turn*u,level+h,z+turn*v],bounds,wing,false,detail);
  }
  // Inner bolted service plate in TX_Qcity_core_Common_A, excluding its hazard frame.
  function cover(x,z) {
    const a = 18/1024, b = 230/1024;
    face(0xc5cbd0,[x-.43,.008,z-.29],[x-.43,.008,z+.29],[x+.43,.008,z+.29],[x+.43,.008,z-.29],
      covers,[[a,1-a],[a,1-b],[b,1-b],[b,1-a]]);
  }
  // Chamfered stringer with a recessed steel channel.
  function armor(x,z,length,angle,y) {
    const at = (u,v,h) => [x+u*Math.cos(angle)-v*Math.sin(angle),y+h,z+u*Math.sin(angle)+v*Math.cos(angle)];
    box(gunmetal,...at(0,0,-.24),length,.47,.31,angle);
    for (const s of [-1,1]) {
      box(steel,...at(0,s*.125,-.014),length,.045,.062,angle);
      face(bevel,at(-length/2,s*.155,0),at(length/2,s*.155,0),
        at(length/2,s*.128,.024),at(-length/2,s*.128,.024));
    }
    line(recess,x,z,length,.197,y+.001,angle);
  }
  // Bake broad, oblique skylight into the static geometry. Warmer windows
  // break up the long spans, while the service yard falls into cool shadow.
  // The battle lights, units, fog and status colours are left independent.
  function daylight({ xyz, colors }) {
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i], y = xyz[i+1], z = xyz[i+2];
      const deep = Math.min(1, Math.max(0, -y*.43));
      const window = Math.cos((x-.63*z)*.389)*.5+.5;
      const sky = .94 + .23*window*window - .19*deep;
      const bounce = Math.exp(-.105*(x*x+(Math.abs(z)-13)**2));
      colors[i] *= sky + .24*bounce;
      colors[i+1] *= sky + .14*bounce + .028;
      colors[i+2] *= sky + .18*deep + .078;
    }
  }
  function build() {
    const root = new T.Group();
    for (const item of layers) {
      const { name, xyz, colors, uv, indices, material, cast } = item;
      if (!indices.length) { material.dispose(); continue; }
      if (item === deck || item === city || item === metal || item === machinery) daylight(item);
      const geo = new T.BufferGeometry();
      geo.setIndex(indices);
      geo.setAttribute('position', new T.Float32BufferAttribute(xyz,3));
      geo.setAttribute('color', new T.Float32BufferAttribute(colors,3));
      if (item === deck) {
        geo.setAttribute('boundary', new T.Float32BufferAttribute(deck.boundary,3));
        geo.setAttribute('crack', new T.Float32BufferAttribute(deck.crack,4));
        geo.setAttribute('slab', new T.Float32BufferAttribute(deck.slab,2));
      }
      if (material.map) geo.setAttribute('uv', new T.Float32BufferAttribute(uv,2));
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, material);
      mesh.name = name;
      mesh.castShadow = cast;
      mesh.receiveShadow = material.isMeshStandardMaterial === true;
      root.add(mesh);
    }
    return root;
  }
  return { parts, city, deck, armor, metal, lit, markings, layer, part, box, rod, drum, face,
    line, arc, tile, panel, cover, build };
}
