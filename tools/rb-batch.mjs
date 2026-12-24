import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

// Use isolated simulations per worker. Return results in input order regardless
// of scheduling, including when the same candidate appears in the fixture.
export async function batch(url, data, jobs) {
  const result = [];
  let next = 0, done = 0;
  const count = Math.min(jobs.length, availableParallelism(), Math.max(1, Math.floor(Number(process.env.RB_WORKERS) || 8)));
  await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(url), { workerData: data, execArgv: [] });
    let index;
    function advance() {
      if (next >= jobs.length) return worker.terminate().then(resolve, reject);
      index = next++;
      worker.postMessage(jobs[index]);
    }
    worker.on('message', (value) => {
      result[index] = value;
      if (data.progress && ++done % 25 === 0) console.error(done + '/' + jobs.length);
      advance();
    });
    worker.on('error', reject);
    advance();
  })));
  return result;
}
