import * as T from '/vendor/three.module.js';
import { t } from '/shared/i18n.js';
import { initLang } from '/js/ui/lang.js';
import { mapGrid, validateMap } from '/shared/rb_map.js';
import { loadMap, buildTerrain } from './RbTerrain.js';
import { battleLighting } from './battleLighting.js';
import { layoutPlots } from './plotLayout.js';

const output = document.querySelector('output');
const fit = document.getElementById('fit');

async function start() {
  await initLang().catch(console.warn);
  document.title = t('3D 预览') + ' · ' + t('卫戍协议：拉锯战');
  output.textContent = t('加载中');
  const c = await (await fetch('/data/rb_config.json', { cache: 'no-store' })).json();
  const draft = location.hash === '#draft';
  const layout = draft ? validateMap(JSON.parse(localStorage.getItem('rbMapPreview')), mapGrid(c)) : await loadMap(c);
  const scene = new T.Scene();
  const renderer = new T.WebGLRenderer({ antialias: true });
  const rig = battleLighting(scene, renderer);
  // Show all six decks without opening a room or reading any player data.
  await buildTerrain(scene, [], layoutPlots(c.map.plot), layout);
  rig.ready();
  const canvas = renderer.domElement;
  document.getElementById('field').append(canvas);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 300);
  let x = 0, z = 0, zoom = 1, unit, drag;
  const tilt = 0.83;
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    unit = zoom * Math.min(w / 104, h / 46);
    x = Math.max(-50, Math.min(50, x));
    z = Math.max(-21, Math.min(21, z));
    camera.right = w / (2 * unit);
    camera.left = -camera.right;
    camera.top = h / (2 * unit);
    camera.bottom = -camera.top;
    camera.position.set(x, 100 * tilt, z + 100 * Math.sqrt(1 - tilt * tilt));
    camera.lookAt(x, 0, z);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  function resize() {
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    draw();
  }
  window.addEventListener('resize', resize);
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = e;
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onpointermove = (e) => {
    if (drag?.pointerId !== e.pointerId) return;
    x -= (e.clientX - drag.clientX) / unit;
    z -= (e.clientY - drag.clientY) / (unit * tilt);
    drag = e;
    draw();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    const next = Math.min(16, Math.max(1, zoom * (e.deltaY > 0 ? 0.8 : 1.25)));
    const delta = (1 - zoom / next) / unit;
    x += (e.clientX - canvas.clientWidth / 2) * delta;
    z += (e.clientY - canvas.clientHeight / 2) * delta / tilt;
    zoom = next;
    draw();
  };
  output.textContent = draft ? t('地图草稿') : t('已保存的地图');
  fit.hidden = false;
  fit.textContent = t('全图');
  fit.onclick = () => {
    zoom = 1;
    x = z = 0;
    draw();
  };
  resize();
}
start().catch((error) => {
  console.warn(error);
  output.textContent = t('地图预览失败，请检查草稿和 3D 支持');
});
