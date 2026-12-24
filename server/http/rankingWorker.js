import { parentPort, workerData } from 'node:worker_threads';
import { report } from '../../tools/rb-samples.mjs';

parentPort.postMessage(report(workerData.root, workerData.options));
