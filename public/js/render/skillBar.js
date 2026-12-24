// One Pixi HUD for the original battle and RB. The callers supply the projected HP bar centre and size.
import { COLORS, UNIT } from './style.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const AMMO_BAR = Object.freeze({ height: 0.85, minCell: 2 });

export function barWidth(s, boss) {
  return clamp(s * (boss ? UNIT.bossBarWidth : UNIT.barWidth), 24, boss ? 260 : 96);
}

export function barHeight(s, boss) {
  return clamp(s * (boss ? 0.12 : 0.075), 3, boss ? 12 : 7);
}

export function bar(P, parent, color, alpha = 1) {
  const s = new P.Sprite(P.Texture.WHITE);
  s.tint = color;
  s.alpha = alpha;
  s.anchor.set(0, 0.5);
  parent.addChild(s);
  return s;
}

export function initSkillBar(view, glow) {
  const P = view.P, h = view.hud;
  view.spBg = bar(P, h, COLORS.hpBack, 0.85);
  view.spFill = bar(P, h, COLORS.sp);
  view.spGlow = new P.Sprite(glow);
  view.spGlow.anchor.set(0.5);
  view.spGlow.tint = COLORS.spReady;
  view.spGlow.blendMode = P.BLEND_MODES.ADD;
  h.addChild(view.spGlow);
}

export function updateSkillBar(view, showSp, ammo, active, x0, cy, bw, bh, t) {
  view.spBg.visible = view.spFill.visible = showSp;
  const spH = Math.max(2, bh * (ammo ? AMMO_BAR.height : 0.6));
  let ready = false;
  let sy = 0;
  if (showSp) {
    const k = ammo ? ammo[0] / ammo[1] : clamp(view.sp / view.spMax, 0, 1);
    ready = !active && k >= 0.999;
    sy = cy + bh / 2 + spH / 2 + 1.5;
    view.spBg.position.set(x0 - 1, sy); view.spBg.width = bw + 2; view.spBg.height = spH + 2;
    view.spFill.position.set(x0, sy); view.spFill.width = bw * k; view.spFill.height = spH;
    view.spFill.tint = ammo ? COLORS.ammo : active ? COLORS.spActive : ready ? COLORS.spReady : COLORS.sp;
  }
  updateAmmoCuts(view, showSp && !!ammo, ammo, x0, sy, bw, spH);
  view.spGlow.visible = ready;
  if (ready) {
    const pulse = 0.55 + 0.35 * Math.sin(t * 6);
    view.spGlow.position.set(x0 + bw, sy);
    view.spGlow.scale.set((spH * 5) / 128);
    view.spGlow.alpha = pulse;
  }
  return spH;
}

/**
 * 设置「弹药数量」 (PR #552 by @IceCodeNew; off by default — the official HUD has no such number, the maintainer's decision
 * of 2026-10-13): the rounds left / the rounds in the magazine (b.snap `ammo`: the exact counts, 拉特兰's extra rounds
 * and refills included) centred at `x` under the ammo bar, its top at `top`, in the bar's yellow — readable even where the
 * cells are too narrow for their cuts. Built on first use, hidden otherwise (the skill over, the prep view, a death, an
 * older snapshot without the row). Returns the height it takes (0 while hidden) so the rows under the bars move down.
 */
export function updateAmmoCount(view, show, x, top, s) {
  let text = view.ammoText;
  if (!show) { if (text) text.visible = false; return 0; }
  if (!text) {
    text = view.ammoText = new view.P.Text('', { fontFamily: 'Bender, Oxanium, sans-serif', fontSize: 16, fontWeight: '700', fill: COLORS.ammo, stroke: '#0b0f0e', strokeThickness: 3 });
    text.anchor.set(0.5, 0);
    view.hud.addChild(text);
  }
  const label = `${view.ammo[0]}/${view.ammo[1]}`;
  if (text.text !== label) text.text = label;
  text.scale.set(clamp(s * 0.2, 10, 16) / 16);
  text.position.set(x, top + 3);
  text.visible = true;
  return text.height + 6;
}

/**
 * The thin dark separators between the ammo bar's cells (see _updateHud): one at every round boundary of the `n`-round
 * magazine across the bar `x0` … `x0 + bw` at height `y`, `h` tall; none while a cell would be under AMMO_BAR.minCell px
 * (the fill keeps its exact width). Sprites are built as the magazines need them and hidden when not in use.
 */
function updateAmmoCuts(view, show, ammo, x0, y, bw, h) {
  const cuts = view.ammoCuts;
  const n = show ? ammo[1] : 0;
  const step = n > 1 ? bw / n : 0;
  const want = step >= AMMO_BAR.minCell ? n - 1 : 0;
  while (cuts.length < want) cuts.push(bar(view.P, view.hud, COLORS.hpBack, 0.9));
  for (let i = 0; i < cuts.length; i++) {
    const c = cuts[i];
    c.visible = i < want;
    if (c.visible) { c.position.set(x0 + (i + 1) * step - 0.5, y); c.width = 1; c.height = h; }
  }
}
