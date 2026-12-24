
const mq = (win, q) => { try { return !!win.matchMedia?.(q)?.matches; } catch { return false; } };

export function reducedMotion(win = globalThis) { return mq(win, '(prefers-reduced-motion: reduce)'); }
