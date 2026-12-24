// Assets are optional. The local importer and browser share this bounded part format.
export const modules = ['crane', 'pod', 'rack', 'rail'];
export const textures = ['sand', 'concrete', 'armor'];

export function validParts(parts) {
  return Array.isArray(parts) && parts.length > 0 && parts.length <= 160 &&
    parts.every((p) => Array.isArray(p) && p.length >= 7 && p.length <= 10 &&
      p.every((n, i) => Number.isFinite(n) && (i === 6 ?
        Number.isInteger(n) && n >= 0 && n <= 0xffffff :
        Math.abs(n) <= 8 && (i < 3 || i > 5 || n > 0))));
}

export async function loadDesertPack(load) {
  const base = '/assets/local/scene/tug_sandbox/';
  const art = {};
  try {
    const response = await fetch(base + 'pack.json', { cache: 'no-store' });
    if (!response.ok) return art;
    const pack = await response.json();
    for (const name of modules) if (validParts(pack[name])) art[name] = pack[name];
    await Promise.all(textures.map(async (name) => {
      if (pack[name] === true) art[name] = await load(base + name + '.png');
    }));
  } catch {
    // Offline or malformed packs leave the built-in kit available.
  }
  return art;
}
