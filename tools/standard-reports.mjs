import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, linked } from './deploy-paths.mjs';

const reports = '.cache/rb-reports';

export function writeStandardReport(file, data) {
  if (linked(ROOT, reports + '/' + file)) throw Error('Refusing to write a report through a link');
  mkdirSync(join(ROOT, reports), { recursive: true });
  writeFileSync(join(ROOT, reports, file), data);
}

export function standardSamples() {
  const path = process.argv.find(arg => arg.startsWith('--input='))?.slice(8) ||
    join(ROOT, reports, 'standard-2v2.jsonl');
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw Error('Missing ' + path + '. Pass --input=<file.jsonl> or run node tools/probe-standard-2v2-match.mjs --replay --save');
  }
  const samples = text.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse)
    .filter(r => r.tower === 12 && r.strip && r.sweep && r.mark === 1);
  if (!samples.length) throw Error('No matching standard 2v2 samples in ' + path);
  return samples;
}
