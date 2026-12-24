import * as T from '/vendor/three.module.js';
import { parseObj } from '/js/render/board3d/obj.js';
import { boxProjectUV, objToBoard } from '/js/render/board3d/layout.js';
import { SURFACES } from '/js/render/board3d/atlas.js';
import { facilityGeometry } from './facilityModel.js';
import { assets, footprint } from '/shared/rb_map.js';

async function model(asset, loader) {
  const { source, width } = asset;
  const obj = asset.render === 'obj';
  const base = '/assets/local/';
  const folder = { blower: 's_wind_device', supply: 's_common_box_01' }[asset.id] || 'trap_110';
  const path = obj ? 'mesh/' + folder + '/' + source + '.obj' : 'rb/' + source + '.json';
  const response = await fetch(base + path);
  if (!response.ok) throw Error(source);
  let geo, file;
  if (obj) {
    let data = objToBoard(parseObj(await response.text()));
    if (asset.id === 'supply') data = boxProjectUV(data, SURFACES.crateTop, SURFACES.crateSide);
    geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(data.position, 3));
    geo.setAttribute('uv', new T.BufferAttribute(data.uv, 2));
    geo.setIndex(new T.BufferAttribute(data.index, 1));
    if (data.normal) geo.setAttribute('normal', new T.BufferAttribute(data.normal, 3));
    else geo.computeVertexNormals();
    // The original board is Z-up. RB and the sandbox meshes are Y-up.
    geo.rotateX(-Math.PI / 2);
    geo.center();
    const extent = geo.boundingBox.getSize(new T.Vector3());
    const scale = width * 0.94 / Math.max(extent.x, extent.z);
    geo.translate(0, extent.y / 2, 0);
    geo.scale(scale, scale, scale);
    file = { blower: 'map/common/TX_wind_device.webp', supply: 'map/autochess/TX_autochessi_D.webp' }[asset.id]
      || 'mesh/' + folder + '/TX_' + source + '.webp';
  } else {
    const data = await response.json();
    const key = { command: 'engineeringBay', extractor: 'pylon' }[asset.id] || 'ghostAcademy';
    geo = facilityGeometry(key, data);
    file = 'rb/' + data._MainTex;
  }
  const map = await loader.loadAsync(base + file);
  map.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshStandardMaterial({ map, side: T.DoubleSide, roughness: 0.72, emissive: 0x171717 });
  return { geo, mat };
}

// A single batch per distinct authored mesh, regardless of the number of placements.
export async function addMapModels(scene, placements, loader, groundY) {
  const groups = new Map();
  for (const p of placements) {
    if (assets.get(p.id).render === 'assembly') continue;
    if (!groups.has(p.id)) groups.set(p.id, []);
    groups.get(p.id).push(p);
  }
  await Promise.all([...groups].map(async ([id, items]) => {
    const asset = assets.get(id);
    let data;
    try {
      data = await model(asset, loader);
    } catch {
      data = {
        geo: new T.BoxGeometry(asset.width * 0.85, 1, asset.height * 0.85).translate(0, 0.5, 0),
        mat: new T.MeshBasicMaterial({ color: asset.color }),
      };
    }
    const mesh = new T.InstancedMesh(data.geo, data.mat, items.length);
    mesh.name = id;
    mesh.castShadow = mesh.receiveShadow = true;
    const matrix = new T.Matrix4();
    const mirror = new T.Matrix4().makeScale(-1, 1, 1);
    items.forEach((p, i) => {
      const { width, height } = footprint(p);
      matrix.makeRotationY(-p.rotation * Math.PI / 180);
      if (p.flipX) matrix.multiply(mirror);
      matrix.setPosition(p.x + width / 2, groundY, p.z + height / 2);
      mesh.setMatrixAt(i, matrix);
    });
    scene.add(mesh);
  }));
}
