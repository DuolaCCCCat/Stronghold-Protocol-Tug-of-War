// Node 24. A failed worker never leaves a partly written result.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
assert(existsSync('r3-sha256.txt'));
const cases = [];
function add(seed, side, plan, t = 200, rule = 'base', rival = 'wings') {
  cases.push([seed, side, plan, t, rule, rival].join('-'));
}
const blue = (...args) => add(88, 'BLUE', ...args);
blue('mid');
blue('mid', 200, 'focus');
for (const t of [7800, 7400, 8200, 7000, 8600, 6600, 9000, 6200])
  for (const plan of ['one', 'post', 'clear']) blue(plan, t);
for (const t of [7800, 8200]) blue('south', t); // clear already sends both north
for (const seed of [88, 77, 81, 87]) for (const side of ['BLUE', 'RED']) {
  for (const rule of ['base', 'focus']) add(seed, side, 'mid', 200, rule);
  add(seed, side, 'live');
  for (const plan of ['one', 'post', 'clear']) add(seed, side, plan, 7800);
}
for (const name of ['post', 'clear']) blue(name, 600);
for (let t = 600; t <= 15400; t += 400)
  if (t < 6200 || t > 9000) blue('one', t);
for (const seed of [88, 77, 81, 87]) {
  for (const side of ['BLUE', 'RED']) add(seed, side, 'live', 200, 'focus');
  for (const rule of ['base', 'focus']) add(seed, 'BLUE', 'live', 200, rule, 'live');
}
for (const seed of [88, 77, 81, 87]) for (const side of ['BLUE', 'RED']) {
  if (seed !== 88 || side !== 'BLUE') for (const plan of ['one', 'post', 'clear']) add(seed, side, plan, 600);
}
export const ids = [...new Set(cases)];
export const read = id => JSON.parse(readFileSync('runs/' + id + '.json', 'utf8'));
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync('runs', { recursive: true });
  const workers = Number(process.argv[2] || 4);
  assert(Number.isSafeInteger(workers) && workers > 0);
  const jobs = ids.filter(id => process.argv[3] !== '--resume' || !existsSync('runs/' + id + '.json'));
  async function worker() {
    while (jobs.length) {
      const id = jobs.shift();
      const { stdout } = await promisify(execFile)(process.execPath, ['tools/trace-lane-exit.mjs', ...id.split('-')],
        { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
      const r = JSON.parse(stdout);
      writeFileSync('runs/' + id + '.json', stdout);
      console.log(id, r.hash, r.stats[r.side].longest, r.stats[r.side].zone7800, r.winner);
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
}
