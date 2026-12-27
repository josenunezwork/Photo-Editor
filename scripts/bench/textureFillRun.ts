/** One benchmark run in a process of its own, so its peak memory is its own. Bundled and started by textureFill.ts. */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import { FILL_HOLE, fillTexture } from '@/lib/fill/textureFill';
import { selectionFillMargin } from '@/ui/canvas/pixelOps/selectionFillWorkerProtocol';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import { drawScene, FILL_CASES } from './textureFillScenes';

interface Job { readonly name: string; readonly raw?: string; readonly rawWidth?: number; readonly out?: string; readonly wasm?: string }

const job = JSON.parse(process.argv[2]!) as Job;
const found = FILL_CASES.find((entry) => entry.name === job.name);
if (!found) throw new Error(`No such case: ${job.name}`);
const { width, height, selected } = found;
let photo: Uint8ClampedArray;
if (job.raw) {
  // The case's frame, cut from the top left of a larger decoded photo.
  const raw = readFileSync(job.raw);
  photo = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) photo.set(raw.subarray(y * job.rawWidth! * 4, (y * job.rawWidth! + width) * 4), y * width * 4);
} else photo = drawScene(width, height);

let x0 = width, y0 = height, x1 = -1, y1 = -1, count = 0;
for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (selected(x, y)) {
  x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); count += 1;
}
const margin = selectionFillMargin('texture', x1 - x0 + 1, y1 - y0 + 1);
x0 = Math.max(0, x0 - margin); y0 = Math.max(0, y0 - margin); x1 = Math.min(width, x1 + 1 + margin); y1 = Math.min(height, y1 + 1 + margin);
const w = x1 - x0, h = y1 - y0;
const data = new Uint8ClampedArray(w * h * 4), state = new Uint8Array(w * h);
for (let y = 0; y < h; y += 1) {
  data.set(photo.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + x0 + w) * 4), y * w * 4);
  for (let x = 0; x < w; x += 1) if (selected(x0 + x, y0 + y)) state[y * w + x] = FILL_HOLE;
}
photo = new Uint8ClampedArray(0);

const native = job.wasm ? await loadTextureFillWasm(readFileSync(job.wasm)) : null;
if (job.wasm && !native) throw new Error('fill.wasm did not load.');
const before = process.memoryUsage().rss;
const start = performance.now();
const cpu = process.cpuUsage();
const stages: [number, number][] = [];
const peaks: number[] = [];
const out = fillTexture({ width: w, height: h, data }, state, {
  native,
  onProgress: (fraction) => { const c = process.cpuUsage(cpu); stages.push([fraction, (c.user + c.system) / 1e6]); peaks.push(Math.round(process.resourceUsage().maxRSS / 1024)); },
});
const wall = (performance.now() - start) / 1000;
const used = process.cpuUsage(cpu);
if (!out) throw new Error('The fill found nothing to copy from.');
let hash = 0;
for (let k = 0; k < out.length; k += 1) hash = (Math.imul(hash, 31) + out[k]!) | 0;
if (job.out) {
  writeFileSync(`${job.out}.rgba`, out);
  writeFileSync(`${job.out}.state`, state);
  writeFileSync(`${job.out}.before.rgba`, data);
  writeFileSync(`${job.out}.json`, JSON.stringify({ w, h }));
}
process.stdout.write(`${JSON.stringify({
  name: job.name, peaks, w, h, selected: count, wall, cpu: (used.user + used.system) / 1e6, stages,
  peakMb: Math.round(process.resourceUsage().maxRSS / 1024), addedMb: Math.round(process.resourceUsage().maxRSS / 1024 - before / 1048576), hash,
})}\n`);
