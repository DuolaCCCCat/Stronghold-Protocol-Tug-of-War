import * as T from '/vendor/three.module.js';

// Tileable value noise. Generate once per scene, never in the render loop.
function hash(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, period) {
  const a = Math.floor(x), b = Math.floor(y);
  const smooth = (t) => t * t * (3 - 2 * t);
  const u = smooth(x - a), v = smooth(y - b);
  const row = (j) => hash(a % period, j % period) * (1 - u) + hash((a + 1) % period, j % period) * u;
  return (1 - v) * row(b) + v * row(b + 1);
}
// Four concrete casts. Pack relief and roughness into R/G of one linear map.
export function deckConcrete() {
  const n = 512, size = n/2;
  const albedo = new Uint8ClampedArray(n*n*4), relief = new Uint8ClampedArray(n*n*4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i%size, v = j%size, k = (j*n+i)*4;
    const edge = Math.min(u,v,size-1-u,size-1-v);
    const lip = Math.min(1,edge/6);
    const dust = noise(i/39,j/39,16), grit = noise(i/4,j/4,128), salt = hash(i,j);
    const stain = Math.max(0,.52-dust-.14*grit);
    const pits = salt < .024 ? 45 : 0;
    const value = (133 + 15*(dust-.5) + 23*(grit-.5) + 48*(salt-.5) - 32*stain - pits)
      * (.39+.61*lip) + (edge === 6 ? 19 : 0);
    albedo.set([value+4,value+1,value-5-20*stain,255],k);
    relief.set([23+181*lip+24*(salt-.5)+21*(grit-.5)-pits,165+70*dust+22*salt,0,255],k);
  }
  function texture(data) {
    const map = new T.DataTexture(new Uint8Array(data.buffer),n,n);
    map.generateMipmaps = true;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.magFilter = T.LinearFilter;
    map.anisotropy = 4;
    map.needsUpdate = true;
    return map;
  }
  const map = texture(albedo), bumpMap = texture(relief);
  map.colorSpace = T.SRGBColorSpace;
  return { map, bumpMap, roughnessMap: bumpMap, bumpScale: .013, roughness: .94 };
}

export function grain(kind) {
  const n = kind === 'sand' ? 512 : 256;
  const data = new Uint8ClampedArray(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i / n, y = j / n, grit = hash(i, j);
    const wide = noise(x * 5, y * 5, 5), mid = noise(x * 19, y * 19, 19);
    const fine = noise(x * 86, y * 86, 86);
    const k = (j * n + i) * 4;
    if (kind === 'sand') {
      const dune = Math.sin(6.283 * (10 * y + 4 * x + wide + 0.4 * mid));
      const shale = Math.max(0, (mid + fine - 1.28) * 90);
      const value = (wide - 0.5) * 69 + dune * 9 + (fine - 0.5) * 23 + (grit - 0.5) * 31 - shale;
      data[k] = 200 + value;
      data[k + 1] = 156 + value;
      data[k + 2] = 113 + value;
    } else if (kind === 'dust') {
      data[k] = wide * 255;
      data[k + 1] = mid * 255;
      data[k + 2] = (fine + grit) * 127;
    } else {
      const v = 216 + hash(0, j) * 13 + grit * 23 - (grit < 0.035 ? 85 : 0);
      data[k] = data[k + 1] = data[k + 2] = v;
    }
    data[k + 3] = 255;
  }
  const tex = new T.DataTexture(new Uint8Array(data.buffer), n, n);
  tex.name = kind;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  if (kind !== 'dust') tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Deck bounds travel with each quad. UV rotation, mirrored atlas sampling
// and surfaces spanning more than one cell remain independent of weathering.
export function weatherDeck(mesh, decks, dust, printed) {
  const { geometry, material } = mesh;
  const p = geometry.attributes.position;
  const ink = new Float32Array(p.count);
  const bounds = new Float32Array(4 * p.count);
  for (let i = 0; i < p.count; i += 4) {
    const x = (p.getX(i) + p.getX(i + 2)) / 2, z = (p.getZ(i) + p.getZ(i + 2)) / 2;
    const d = decks.find((a) => Math.abs(x - a.cx) < a.width / 2 && Math.abs(z - a.cz) < a.rows / 2);
    if (!d) continue;
    const workshop = d.facilityCols && x < d.originX;
    const id = printed?.get(i);
    const printedTile = material.map && ((workshop && id === 'concreteRed') || (!d.facilityCols && id === 'concreteArrow'));
    ink.fill(printedTile ? 2 : workshop ? 1 : 0, i, i + 4);
    for (let j = 0; j < 4; j++) bounds.set([d.cx, d.cz, d.width / 2, d.rows / 2], (i + j) * 4);
  }
  geometry.setAttribute('deckInk', new T.BufferAttribute(ink, 1));
  geometry.setAttribute('deckRect', new T.BufferAttribute(bounds, 4));
  mesh.userData.deck = true;
  mesh.receiveShadow = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rbDust = { value: dust };
    const vary = 'varying vec2 rbXZ; varying vec4 rbRect; varying float rbInk;\n';
    shader.vertexShader = vary + 'attribute vec4 deckRect; attribute float deckInk;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      rbXZ = (modelMatrix * vec4(position, 1.0)).xz;
      rbRect = deckRect;
      rbInk = deckInk;
    `);
    shader.fragmentShader = vary + 'uniform sampler2D rbDust;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 dust = texture2D(rbDust, rbXZ / 16.0).rgb;
        vec2 edgeDistance = rbRect.zw - abs(rbXZ - rbRect.xy);
        float cavity = rbRect.z > 0.0 ? 1.0 - smoothstep(0.0, 0.55, min(edgeDistance.x, edgeDistance.y)) : 0.0;
        vec2 cell = fract(rbXZ + 0.5) - 0.5;
        vec2 bevel = 1.0 - smoothstep(vec2(0.003), vec2(0.024) + fwidth(rbXZ) * 0.35, abs(cell));
        float joint = max(bevel.x, bevel.y);
        vec3 grit = texture2D(rbDust, rbXZ * 0.32).rgb;
        float coverage = 0.5 * smoothstep(0.08, 0.34, grit.b);
        #ifdef USE_MAP
          if (rbInk > 1.5) {
            // The original red/arrow tile contains a full opaque print. Blend
            // it over the plain concrete region, preserving its authored UVs.
            vec2 slabUV = vec2(0.126, 0.626) + fract(rbXZ * vec2(1.0, -1.0)) * 0.123;
            diffuseColor.rgb = mix(texture2D(map, slabUV).rgb, diffuseColor.rgb, coverage);
          }
        #else
          // Fine aggregate, fasteners and a narrow brushed lip on bare slabs.
          vec2 rim = abs(cell);
          float border = min(rim.x, rim.y);
          float detail = 1.0 - smoothstep(0.02, 0.055, max(fwidth(rbXZ.x), fwidth(rbXZ.y)));
          float bolt = 1.0 - smoothstep(0.012, 0.023, length(rim - 0.079));
          float groove = 1.0 - smoothstep(0.001, 0.01, abs(border - 0.043));
          diffuseColor.rgb *= 0.9 + 0.19 * grit.b - detail * (0.43 * bolt + 0.26 * groove);
        #endif
        if (rbInk > 0.5 && rbInk < 1.5) {
          float stripe = abs(fract((rbXZ.x + rbXZ.y) * 1.45) - 0.5);
          float mask = 1.0 - smoothstep(0.15, 0.21, stripe);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.045, 0.024), coverage * mask);
        }
        float sand = smoothstep(0.45, 0.85, dot(dust, vec3(0.52, 0.31, 0.17)));
        diffuseColor.rgb *= (0.76 + 0.29 * dust.r + 0.16 * (dust.b - 0.5));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.57, 0.37, 0.20), sand * 0.23);
        diffuseColor.rgb *= (1.0 - 0.52 * cavity) * (1.0 - 0.47 * joint);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + 0.24 * joint + 0.17 * (dust.g - 0.5), 0.25, 1.0);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 slope = sign(cell) * bevel * 0.28 + (dust.gb - 0.5) * 0.055;
        normal = normalize(normal - mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y));
      `);
  };
  material.addEventListener('dispose', () => dust.dispose());
}

export function wornPaint(material) {
  material.transparent = true;
  material.depthWrite = false;
  material.opacity = 0.5;
  material.fog = false;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec2 rbPaint;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        rbPaint = (instanceMatrix * vec4(position, 1.0)).xz;
      #else
        rbPaint = position.xz;
      #endif
    `);
    shader.fragmentShader = 'varying vec2 rbPaint;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 seed = fract(floor(rbPaint.xyx * 74.0) * vec3(0.1031, 0.1030, 0.0973));
      seed += dot(seed, seed.yzx + 33.33);
      float wear = fract((seed.x + seed.y) * seed.z);
      diffuseColor.a *= mix(0.13, 1.0, smoothstep(0.02, 0.13, wear));
    `);
  };
  return material;
}
