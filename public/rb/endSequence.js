export function deathClips(animations, preferred, current = '') {
  const names = animations.map((a) => a.name);
  const form = (current ?? '').replace(/idle|move|attack/i, 'Die');
  const exact = names.find((n) => n === preferred) ??
    names.find((n) => /die/i.test(form) && n.toLowerCase() === form.toLowerCase()) ??
    names.find((n) => /^die$/i.test(n));
  if (exact) return [exact];
  const start = names.find((n) => /^(?:[a-z]\d?_)?die_begin$/i.test(n)) ??
    names.find((n) => /^(?:[a-z]\d?_)?die(?:_loop|_end)?$/i.test(n));
  if (!start) return names.filter((n) => /^(?:.*_)?(?:die|death|dead)/i.test(n)).slice(0, 1);
  if (!/_(begin|loop|end)$/i.test(start)) return [start];
  const base = start.slice(0, start.lastIndexOf('_')).toLowerCase();
  return ['begin', 'loop', 'end'].map((part) =>
    names.find((n) => n.toLowerCase() === base + '_' + part)).filter(Boolean);
}

// This clock belongs to the viewer. Neither the pan nor the exit steps the world.
const ease = (t) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export function startEnding(game, scene, now) {
  const side = game.winner === 'BLUE' ? 'RED' : 'BLUE';
  const [x, y] = game.c.structuresBlue.boss.position;
  const finale = !!game.finalStats;
  const fallen = game.world.lastFallen;
  const subject = finale ? (fallen?.side === side && fallen.skel ? fallen : null)
    : { kind: 'boss', side, x: side === 'BLUE' ? x : -x, y };
  const skin = finale ? subject : game.skins?.[side];
  if (skin?.skel) scene.bridge.requestModel(skin.skel);
  const from = { x: scene.x, z: scene.z, height: scene.viewHeight || scene.span };
  const travel = Math.min(1, Math.abs(from.x - (subject?.x || 0)) / 60);
  const altitude = subject?.air ? game.c.render3d.flyingAltitudeWorld : 0;
  return { subject, skin, from, altitude, travel, start: now, arrival: now + 1150 + 650 * travel };
}

export function endingFrame(end, bridge, now) {
  const { subject, skin, from, arrival, altitude } = end;
  const pan = ease((now - end.start - 220) / (arrival - end.start - 220));
  const boss = subject?.kind === 'boss';
  const targetHeight = subject ? Math.max(boss ? 7 : 2.9, (skin?.visualHeight || 1.6) * 1.96) : 22;
  const height = from.height + (targetHeight - from.height) * pan + 32 * end.travel * pan * (1 - pan);
  const z = subject ? subject.y - targetHeight * 0.28 - altitude * 0.675 : 0;
  const camera = {
    x: from.x + ((subject?.x || 0) - from.x) * pan,
    z: from.z + (z - from.z) * pan,
    height, span: height,
  };
  if (now >= arrival && end.exit == null) {
    const data = bridge.data.get(skin?.skel);
    if (data || !skin?.skel || now >= arrival + 600) {
      const animations = data?.animations || [];
      const names = deathClips(animations, skin?.dieClip, skin?.idleClip);
      end.clips = names.map((name) => animations.find((a) => a.name === name));
      const duration = end.clips.reduce((sum, clip) => sum + clip.duration, 0);
      end.exit = now;
      // Give short final falls a slow-motion beat before fading to black.
      end.duration = duration ? Math.min(4, Math.max(boss ? 1 : 1.45, duration)) : 0.85;
      end.rate = duration / end.duration;
    }
  }
  const seconds = end.exit == null ? 0 : (now - end.exit) / 1000;
  const finished = end.exit != null && seconds >= end.duration;
  let pose;
  let time = seconds * (end.rate || 0);
  for (const clip of end.clips || []) {
    pose = { clip: clip.name, start: 0, loop: false, seconds: Math.min(clip.duration, time) };
    if (time < clip.duration) break;
    time -= clip.duration;
  }
  return { camera, subject, skin, altitude, pan, finished, seconds, hud: 1 - ease((now - end.start) / 340),
    opacity: pose ? 1 : 1 - ease(seconds / 0.85), pose };
}
