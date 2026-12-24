import { lstatSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));

// lstat each component, including dangling junctions. existsSync follows links.
export function linked(root, relative) {
  let path = root;
  for (const part of relative.split('/')) {
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
  }
  return false;
}

export function present(root, file) {
  const stat = statSync(join(root, file), { throwIfNoEntry: false });
  return !!stat?.isFile() && stat.size > 0;
}
