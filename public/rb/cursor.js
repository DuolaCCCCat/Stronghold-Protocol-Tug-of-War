import { settingsStore } from '../js/ui/settingsStore.js';

// Local PRTS atlas v2. Dimensions and hotspot are in source pixels.
const w = 151, h = 172, frames = 11;
export function fineDesktop(win) {
  const nav = win.navigator;
  return !!win.matchMedia?.('(pointer: fine)').matches && !win.matchMedia('(pointer: coarse)').matches &&
    !win.matchMedia('(forced-colors: active)').matches && !nav.userAgentData?.mobile &&
    !/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) &&
    !(nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

export function installCursor(win, store) {
  const doc = win.document;
  const root = doc.documentElement;
  let ready = false, enabled = false, image, canvas, ctx, point, motion, raf, geometry;
  let pose = 0, frame = -1;
  function hide() {
    root.classList.remove('rb-hand');
    if (canvas) canvas.hidden = true;
    if (raf) win.cancelAnimationFrame(raf);
    point = motion = raf = null;
    pose = 0;
  }
  function draw(now) {
    raf = null;
    if (!enabled || !ready || !point || doc.hidden || doc.pointerLockElement) return hide();
    const { x, y, hot } = point;
    if (!canvas) {
      canvas = doc.createElement('canvas');
      canvas.className = 'rb-hand-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      ctx = canvas.getContext('2d');
      if (!ctx) { ready = false; return hide(); }
      canvas.addEventListener('contextlost', () => { ready = false; hide(); });
      canvas.addEventListener('contextrestored', () => { ready = true; frame = -1; });
    }
    const host = doc.fullscreenElement || root;
    if (host.matches('canvas,video,iframe,img,input')) return hide();
    if (canvas.parentNode !== host) host.appendChild(canvas);
    const dpr = Math.min(4, Math.max(1, win.devicePixelRatio || 1));
    const rootRem = parseFloat(win.getComputedStyle(root).fontSize) ||
      Math.max(100, Math.min(win.innerWidth / 19.2, win.innerHeight / 10.8));
    const targetHeight = 0.48 * rootRem;
    const scale = targetHeight / h;
    if (geometry?.scale !== scale || geometry.dpr !== dpr) {
      geometry = { scale, dpr };
      canvas.width = Math.round(w * scale * dpr);
      canvas.height = Math.round(h * scale * dpr);
      canvas.style.width = canvas.width / dpr + 'px';
      canvas.style.height = canvas.height / dpr + 'px';
      ctx.imageSmoothingQuality = 'high';
      frame = -1;
    }
    if (motion) {
      const a = Math.min(1, Math.max(0, (now - motion.start) / motion.duration));
      pose = motion.from + (motion.to - motion.from) * a * a * (3 - 2 * a);
      if (a === 1) motion = null;
      else schedule();
    }
    const next = Math.round(pose * (frames - 1));
    if (frame !== next) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, next * w, 0, w, h, 0, 0, canvas.width, canvas.height);
      canvas.dataset.pose = frame = next;
    }
    const align = (v) => Math.round((v - 21 * scale) * dpr) / dpr;
    canvas.style.transform = `translate3d(${align(x)}px,${align(y)}px,0)`;
    canvas.classList.toggle('hot', hot);
    canvas.hidden = false;
    root.classList.add('rb-hand');
  }
  function schedule() {
    if (!raf && ready && point) raf = win.requestAnimationFrame(draw);
  }
  function sync() {
    enabled = store.get().rbCursor && fineDesktop(win);
    if (!enabled) return hide();
    if (image) return;
    image = new win.Image();
    image.decoding = 'async';
    image.onload = async () => {
      try { await image.decode?.(); } catch { return; }
      ready = image.naturalWidth === w * frames && image.naturalHeight === h;
      schedule();
    };
    image.src = '/assets/local/ui/cursor/prts_hand.png';
  }
  function mouse(e) {
    if (!enabled) return;
    if (e.pointerType !== 'mouse' || e.target.closest?.('textarea,input:not([type=range]),[contenteditable=true]')) return hide();
    point = { x: e.clientX, y: e.clientY, hot: !!e.target.closest?.('button:enabled,a,[role=button],tbody tr') };
    const to = e.buttons & 1;
    if ((motion?.to ?? pose) !== to) {
      if (store.get().rbReduceMotion) {
        pose = to;
        motion = null;
      } else motion = { start: win.performance.now(), from: pose, to, duration: to ? 1000 / 15 : 1000 / 6 };
    }
    schedule();
  }
  for (const event of ['pointermove', 'pointerover', 'pointerdown', 'pointerup'])
    doc.addEventListener(event, mouse, { capture: true, passive: true });
  for (const event of ['pointercancel', 'visibilitychange', 'pointerlockchange', 'contextmenu', 'dragstart', 'fullscreenchange'])
    doc.addEventListener(event, hide);
  root.addEventListener('pointerleave', hide);
  win.addEventListener('blur', hide);
  win.addEventListener('resize', schedule);
  for (const q of ['(pointer: fine)', '(pointer: coarse)', '(forced-colors: active)'])
    win.matchMedia?.(q).addEventListener?.('change', sync);
  store.subscribe(sync);
  sync();
}

if (typeof window !== 'undefined') installCursor(window, settingsStore);
