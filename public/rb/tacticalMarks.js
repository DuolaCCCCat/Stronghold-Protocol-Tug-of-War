import { ICONS } from '../js/ui/components.js';
import { GLYPHS } from '../js/ui/gameComponents.js';
import { makeCanvas, originiumCanvas } from '../js/render/textures.js';

const marks = {
  medical: [ICONS.plus.d, '#67f9b5'],
  shield: [ICONS.shield.d, '#8acbff'],
  aim: [GLYPHS.target, '#ffe48c'],
  speed: [ICONS.chevrons.d, '#9df3ff'],
};

// One cached plane material per mark. The transparent wash preserves the concrete grain.
export function tacticalCanvas(type) {
  if (type === 'originium') return originiumCanvas(256, false);
  const canvas = makeCanvas(128, 128), ctx = canvas.getContext('2d');
  const [path, color] = marks[type];
  ctx.translate(64, 64);
  const halo = ctx.createRadialGradient(0, 0, 18, 0, 0, 64);
  halo.addColorStop(0, '#10171bcc');
  halo.addColorStop(0.7, color + '55');
  halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo;
  ctx.fillRect(-64, -64, 128, 128);
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(-55, -32);
    ctx.lineTo(-55, -55);
    ctx.lineTo(-32, -55);
    ctx.stroke();
    ctx.rotate(Math.PI / 2);
  }
  ctx.scale(4, 4);
  ctx.translate(-12, -12);
  const glyph = new Path2D(path);
  ctx.fillStyle = color;
  if (type === 'medical') {
    ctx.lineWidth = 1.5;
    ctx.stroke(glyph);
  }
  ctx.fill(glyph, 'evenodd');
  return canvas;
}
