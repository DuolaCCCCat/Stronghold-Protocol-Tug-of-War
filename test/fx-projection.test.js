import test from 'node:test';
import assert from 'node:assert/strict';
import { boardViewProj, OfficialFx } from '../public/js/render/vfx/system.js';
import { FxGL } from '../public/js/render/vfx/gl.js';

const screen = { width: 1280, height: 720 };
const crop = { x: 115.5, y: 60, width: 957, height: 580 };
const cam = {
  cx: 640, cy: 360, scale: 90, dist: 20, tilt: 30,
  position: () => ({ x: 0, y: -10, z: 10 * Math.sqrt(3) }),
};

function pixel(m, x, y, z, frame, dpr) {
  const row = i => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12];
  const u = row(0) / row(3), v = row(1) / row(3);
  if (!frame) return [(1 + u) * 640, (1 - v) * 360];
  // Filter input is a padded texture. Only the viewport inside it is sampled.
  const uv = [(1 + u) / 2 * frame.width * dpr / 2048, (1 + v) / 2 * frame.height * dpr / 2048];
  return [frame.x + uv[0] * 2048 / dpr, frame.y + uv[1] * 2048 / dpr];
}

test('off-centre marks stay upright through a cropped Pixi filter', () => {
  for (const y of [2.5, -2.5]) {
    for (const frame of [null, crop, { x: 0, y: 0, ...screen }]) {
      const m = boardViewProj(cam, 1280, 720, 0.5, 80, undefined, frame);
      for (const dpr of [1, 1.5, 2]) {
        const [x0, y0] = pixel(m, 1, y, 0, frame, dpr);
        const scale = 1800 / (20 + y / 2);
        assert.ok(Math.abs(x0 - (640 + scale)) < 0.0001);
        assert.ok(Math.abs(y0 - (360 - y * Math.sqrt(3) / 2 * scale)) < 0.0001);
        assert.ok(pixel(m, 1, y, 1, frame, dpr)[1] < y0);
      }
    }
  }
});

test('same-frame target switches update Unity projection, winding and depth availability', () => {
  const calls = [], draws = [], program = {};
  let winding, cull, depth;
  const gl = {
    CW: 1, CCW: 2, getParameter: () => bits,
    BACK: 3, FRONT: 4, DEPTH_TEST: 5,
    frontFace(face) { winding = face; },
    cullFace(face) { cull = face; },
    enable(flag) { if (flag === this.DEPTH_TEST) depth = true; },
    disable(flag) { if (flag === this.DEPTH_TEST) depth = false; },
    bindVertexArray() {}, useProgram() {}, blendFuncSeparate() {}, blendEquationSeparate() {}, depthFunc() {},
    uniformMatrix4fv(loc, transpose, vp) {
      calls.push(pixel(vp, -9, -6.5, 0, rt.current && crop, 2).map(Math.round));
    },
    drawElements() { draws.push([winding, cull, depth]); },
    depthMask() {}, colorMask() {},
  };
  let bits = 0, prepasses = 0;
  const rt = { current: {}, sourceFrame: crop };
  const renderer = { screen, renderTexture: rt, gl, batch: { flush() {}, reset() {} } };
  const fx = {
    active: true, effects: [{}], frameNo: 3, prepared: 3, needDepth: true,
    vpB: new Float32Array(16), vpU: new Float32Array(16), ctx: { cam: () => cam },
    glr: Object.assign(Object.create(FxGL.prototype), {
      gl, stats: { tris: 0, draws: 0 }, hasDepth: true, depthPrepass() { prepasses++; },
      program: () => program, _plan: () => ({ tex: [], f: [], v: [] }),
    }),
  };
  const items = ['Back', 'Front'].map(cull => ({ mat: { state: { cull, zTest: 4 } }, count: 3, first: 0 }));
  const pass = name => OfficialFx.prototype.renderPass.call(fx, name, renderer, items);
  pass('over');
  rt.current = null;
  pass('unitBack');
  bits = 24;
  rt.current = {};
  pass('over');
  assert.equal(prepasses, 2);
  assert.deepEqual(calls, [[725, 177], [725, 177], [725, 177]]);
  assert.deepEqual(draws, [
    [gl.CCW, gl.BACK, false], [gl.CCW, gl.FRONT, false],
    [gl.CW, gl.BACK, true], [gl.CW, gl.FRONT, true],
    [gl.CCW, gl.BACK, true], [gl.CCW, gl.FRONT, true],
  ]);
});
