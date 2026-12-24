import * as T from '/vendor/three.module.js';

// Front faces +Z. Bake quarter turns into the geometry so portraits, both
// islands and construction previews all use exactly the same orientation.
export const facilities = {
  pylon: { file: 'pylon', turns: 1, size: 0.94 },
  engineeringBay: { file: 'engineeringBay', turns: 0, size: 1.84 },
  converter: { file: 'converter639', fallback: converterGeometry, turns: -1, size: 1.82 },
  ghostAcademy: { file: 'ghostAcademy609', turns: -1, size: 1.82 },
};

export function facilityGeometry(key, data) {
  const { turns, size } = key === 'scanner' ? { ...facilities.pylon, size: 1.6 } : facilities[key];
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(data.positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(data.uv, 2));
  geo.setIndex(data.indices);
  if (data.normals) geo.setAttribute('normal', new T.Float32BufferAttribute(data.normals, 3));
  else geo.computeVertexNormals();
  geo.scale(-1, 1, 1);
  // The Unity handedness conversion reverses the winding. Without this
  // correction DoubleSide lights the outside of the mesh as a back face.
  const index = geo.index.array;
  for (let i = 0; i < index.length; i += 3) {
    const first = index[i];
    index[i] = index[i + 1];
    index[i + 1] = first;
  }
  geo.rotateY(turns * Math.PI / 2);
  geo.center();
  const bounds = geo.boundingBox.getSize(new T.Vector3());
  geo.translate(0, bounds.y / 2, 0);
  const scale = size / Math.max(bounds.x, bounds.z);
  return geo.scale(scale, scale, scale);
}

// Fallback pulse generator. Bake the emitter, coils and housing into one
// instanced mesh. Its coloured surfaces also work in the workshop portrait.
function converterGeometry() {
  const positions = [], colors = [];
  const frame = 0x182435, casing = 0x45566a, ceramic = 0xc1cace, copper = 0xe89843;
  const light = 0x4deaff;
  function part(geometry, tint, x = 0, y = 0, z = 0) {
    geometry.translate(x, y, z);
    const flat = geometry.toNonIndexed();
    const color = new T.Color(tint).multiplyScalar(tint === light ? 2.8 : 1).toArray();
    positions.push(...flat.attributes.position.array);
    for (let i = 0; i < flat.attributes.position.count; i++) colors.push(...color);
    flat.dispose();
    geometry.dispose();
  }
  const plate = (x, y, z, w, h, d, tint) => part(new T.BoxGeometry(w, h, d), tint, x, y, z);
  const drum = (y, bottom, top, h, tint) => part(new T.CylinderGeometry(top, bottom, h, 12), tint, 0, y, 0);
  plate(0, .075, 0, 1.82, .15, 1.62, frame);
  plate(0, .175, 0, 1.69, .11, 1.51, casing);
  drum(.31, .72, .57, .18, frame);
  drum(.42, .58, .57, .06, copper);
  drum(.75, .32, .28, .62, light);
  for (const y of [.51, .71, .91]) {
    drum(y, .5, .45, .1, casing);
    drum(y + .05, .46, .46, .04, copper);
  }
  drum(1.08, .46, .39, .13, ceramic);
  drum(1.16, .31, .31, .06, frame);
  drum(1.2, .22, .2, .04, light);
  for (const side of [-1, 1]) {
    const x = side * .677;
    plate(x, .62, 0, .24, .83, .48, frame);
    plate(x, .81, .25, .12, .37, .04, light);
    plate(x, 1.05, 0, .28, .13, .54, ceramic);
    plate(x, .98, 0, .31, .04, .54, copper);
    for (const end of [-1, 1]) {
      plate(x, .3, end * .53, .29, .24, .34, ceramic);
      plate(x, .43, end * .53, .17, .035, .18, frame);
    }
  }
  for (let i = -2; i <= 2; i++) plate(i * .15, .16, .79, .095, .06, .06, copper);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

export function lightDeck(scene) {
  // [ASSUMED] Retain the facility key/rim directions from §37.507, with
  // the cooler concrete and less ambient fill of the original RB board.
  const key = new T.DirectionalLight(0xfff3dd, 2.15);
  key.position.set(-5, 9, 7);
  const rim = new T.DirectionalLight(0xb0eaff, 0.95);
  rim.position.set(6, 4, -7);
  scene.add(key, rim, new T.HemisphereLight(0xeef7ff, 0x8796b0, 1.55));
}
