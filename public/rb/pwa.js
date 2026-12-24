export function isAppleMobile(nav) {
  return /iPad|iPhone|iPod/.test(nav.userAgent) ||
    ((nav.platform === 'MacIntel' || /Macintosh/.test(nav.userAgent)) && nav.maxTouchPoints > 1);
}

export function createInstall(win) {
  const nav = win.navigator;
  const media = ['(display-mode: standalone)', '(display-mode: fullscreen)'].map((q) => win.matchMedia(q));
  const mobile = isAppleMobile(nav) || nav.userAgentData?.mobile || /Android|Mobile/i.test(nav.userAgent);
  let installed = false, prompt = null, busy = false;
  const listeners = new Set();
  const visible = () => !!mobile && !installed && !nav.standalone && !media.some((m) => m.matches);
  const update = () => listeners.forEach((fn) => fn(visible()));
  const done = () => { installed = true; prompt = null; update(); };
  win.addEventListener('beforeinstallprompt', (e) => {
    if (!visible() || typeof e.prompt !== 'function') return;
    e.preventDefault();
    prompt = e;
  });
  win.addEventListener('appinstalled', done);
  for (const m of media) m.addEventListener?.('change', update);
  return {
    visible,
    subscribe(fn) {
      listeners.add(fn);
      update();
      return () => listeners.delete(fn);
    },
    async request(guide) {
      if (!visible() || busy) return;
      if (!prompt) return guide();
      const event = prompt;
      busy = true;
      prompt = null;
      try {
        const result = await event.prompt();
        const choice = event.userChoice ? await event.userChoice : result;
        if (choice?.outcome === 'accepted') done();
      } catch {
        if (visible()) guide();
      } finally {
        busy = false;
      }
    },
  };
}

// Capture a one-shot prompt even while the lobby is loading its translations.
export const install = typeof window === 'undefined' ? null : createInstall(window);
