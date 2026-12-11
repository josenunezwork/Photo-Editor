// Hand-run measurement for trusted layer-source sandbox frames (not in any gate). Runs the real
// executeWorkerLayerSource through GeneralImageDockerRunner on the named source photos with synthetic masks, per CPU arm:
// a cold frame (new task, new container) then a warm frame (same task, parked container). Arms interleave per repeat.
// Prints medians of each cell and whether every arm returned byte-identical output; writes JSON to .tmp/bench/sandboxWarm/.
// Usage: npx vite-node scripts/bench/sandboxWarm/measure.ts -- --socket <docker.sock> --image <toolkit tag>
//          --source <png> [--source <png> ...] [--cpus 1,4] [--runs 3]
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import type { GeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GeneralImageDockerRunner } from '../../generalImageWorker/dockerRunner';
import { executeWorkerLayerSource } from '../../generalImageWorker/layerSourceExecutor';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from '../../generalImageWorker/pythonToolContext';
import { parseToolkitInspect, TOOLKIT_INSPECT_FORMAT } from '../../generalImageWorker/toolkitInspect';

const repoRoot = resolve(import.meta.dirname, '../../..');
const outDir = resolve(repoRoot, '.tmp/bench/sandboxWarm');
const values = (name: string): string[] => process.argv.flatMap((value, at) => value === `--${name}` && process.argv[at + 1] ? [process.argv[at + 1]!] : []);
const socket = values('socket')[0] ?? '/var/run/docker.sock';
const image = values('image')[0];
const sources = values('source');
const cpuArms = (values('cpus')[0] ?? '1,4').split(',').map(Number);
const runs = Number(values('runs')[0] ?? '3');
if (!image || sources.length === 0) throw new Error('--image and at least one --source are required.');
if (sources.some(path => /holdout|heldout/i.test(path))) throw new Error('Refusing a held-out path.');
if (!Number.isInteger(runs) || runs < 1 || cpuArms.some(cpus => !Number.isInteger(cpus) || cpus < 1 || cpus > 4)) throw new Error('Invalid --runs or --cpus.');

const inspect = parseToolkitInspect(execFileSync('docker', ['--host', `unix://${socket}`, 'image', 'inspect', '--format', TOOLKIT_INSPECT_FORMAT, image], { encoding: 'utf8' }));
const qualification = { imageId: inspect.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, ...(inspect.inpaintRegion ? { inpaintRegion: inspect.inpaintRegion } : {}) };

interface Rgba { readonly width: number; readonly height: number; readonly data: Uint8Array }
function crop(source: Rgba, x0: number, y0: number, width: number, height: number): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(source.data.subarray(((y0 + y) * source.width + x0) * 4, ((y0 + y) * source.width + x0 + width) * 4), y * width * 4);
  return { width, height, data };
}
function pixels(value: Rgba) {
  const encoded = encodeGeneralImagePixels(value.width, value.height, value.data);
  if (!encoded) throw new Error('Could not encode pixels.');
  return encoded;
}
function alpha(width: number, height: number, inside: (x: number, y: number) => boolean): string {
  const bytes = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bytes[y * width + x] = inside(x, y) ? 255 : 0;
  return Buffer.from(bytes).toString('base64');
}

type Case = Readonly<{ name: string; request: (taskId: string) => GeneralImageLayerSourceRequest }>;
// Saturated red/orange pixels (promotional text) grown by 2 px; a centred box when a photo has none.
function markMask(image: Rgba, x0: number, y0: number, width: number, height: number): (x: number, y: number) => boolean {
  const red = (x: number, y: number) => {
    const at = ((y0 + y) * image.width + x0 + x) * 4;
    return image.data[at]! - Math.max(image.data[at + 1]!, image.data[at + 2]!) > 50;
  };
  const grown = new Uint8Array(width * height);
  let count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!red(x, y)) continue;
    count++;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const gx = x + dx, gy = y + dy;
      if (gx >= 0 && gy >= 0 && gx < width && gy < height) grown[gy * width + gx] = 1;
    }
  }
  if (count < 64) return (x, y) => x > width * 0.4 && x < width * 0.6 && y > height * 0.45 && y < height * 0.55;
  return (x, y) => grown[y * width + x] === 1;
}

function casesFor(label: string, source: Rgba): Case[] {
  const side = Math.min(320, source.width, source.height);
  const cx = Math.floor((source.width - side) / 2), cy = Math.floor((source.height - side) / 2);
  const piece = crop(source, cx, cy, side, side);
  const mark = markMask(source, cx, cy, side, side);
  const roi = { x: Math.floor(source.width * 0.4), y: Math.floor(source.height * 0.4), width: 120, height: 60 };
  const donorMark = markMask(source, roi.x, roi.y, roi.width, roi.height);
  const base = { version: GENERAL_IMAGE_PROTOCOL } as const;
  return [
    { name: `${label}:remove-mark`, request: taskId => ({ ...base, taskId, kind: 'remove-mark', crop: pixels(piece), alpha8Base64: alpha(side, side, mark), inpaintQualified: false, ventGuard: false, lamaCompetes: true }) },
    { name: `${label}:remove-mark-inpaint`, request: taskId => ({ ...base, taskId, kind: 'remove-mark', crop: pixels(piece), alpha8Base64: alpha(side, side, mark), inpaintQualified: true, ventGuard: false }) },
    { name: `${label}:donor`, request: taskId => ({ ...base, taskId, kind: 'donor', fullPhoto: pixels(source), roi, alpha8Base64: alpha(roi.width, roi.height, donorMark) }) },
    { name: `${label}:recolor-surface`, request: taskId => ({ ...base, taskId, kind: 'recolor-surface', crop: pixels(piece), alpha8Base64: alpha(side, side, (x, y) => (x - side / 2) ** 2 + (y - side / 2) ** 2 < (side * 0.35) ** 2), targetRgb: [24, 44, 120], strength: 1, featherPx: 2, protectHardware: true, unmixEdges: true }) },
    { name: `${label}:ground-composite`, request: taskId => ({ ...base, taskId, kind: 'ground-composite', crop: pixels(piece), subjectAlpha8Base64: alpha(side, side, (x, y) => x > side * 0.25 && x < side * 0.75 && y > side * 0.15 && y < side * 0.8), floorAlpha8Base64: alpha(side, side, (_x, y) => y >= side * 0.8), harmonize: 0.5, contact: 0.5 }) },
  ];
}

async function frame(runner: GeneralImageDockerRunner, taskId: string, request: GeneralImageLayerSourceRequest) {
  const signal = new AbortController().signal;
  const started = performance.now();
  const result = await runner.withLayerSourceSession(taskId, signal, run => executeWorkerLayerSource(request, { ...runner, experiment: run, qualifiedPythonTools: () => runner.qualifiedPythonTools(), available: () => runner.available(), cancel: id => runner.cancel(id) }, signal));
  const ms = performance.now() - started;
  const digest = result.kind === 'pixels' ? createHash('sha256').update(Buffer.from(result.pixels.rgbaBase64, 'base64')).digest('hex').slice(0, 16) : `refused:${result.reason}`;
  return { ms, digest };
}

const loaded = await Promise.all(sources.map(async path => ({ label: path.split('/').at(-4) || path, pixels: await decodePngPixels(new Uint8Array(await readFile(path))) })));
const cases = loaded.flatMap(({ label, pixels: source }) => casesFor(label, source));
const runners = new Map(cpuArms.map(cpus => [cpus, new GeneralImageDockerRunner({ dockerSocket: socket, image, namespace: `bench-warm-${cpus}`, pythonToolQualification: qualification, layerSourceCpus: cpus })]));
for (const runner of runners.values()) if (!await runner.available()) throw new Error('Docker runtime unavailable.');

type Cell = { cold: number[]; warm: number[]; digests: Set<string> };
const cells = new Map<string, Cell>();
for (let rep = 0; rep < runs; rep++) {
  for (const testCase of cases) {
    for (const [cpus, runner] of runners) {
      const taskId = `bench-${randomBytes(6).toString('hex')}`;
      const cold = await frame(runner, taskId, testCase.request(taskId));
      const warm = await frame(runner, taskId, testCase.request(taskId));
      await runner.releaseTask(taskId);
      const key = `${testCase.name}@${cpus}`;
      const cell = cells.get(key) ?? { cold: [], warm: [], digests: new Set() };
      cell.cold.push(cold.ms); cell.warm.push(warm.ms); cell.digests.add(cold.digest).add(warm.digest);
      cells.set(key, cell);
      process.stderr.write(`${rep + 1}/${runs} ${key} cold ${cold.ms.toFixed(0)} ms warm ${warm.ms.toFixed(0)} ms ${cold.digest}\n`);
    }
  }
}
for (const runner of runners.values()) await runner.drain();

const median = (list: number[]) => { const sorted = [...list].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]!; };
const rows = cases.map(({ name }) => {
  const arms = cpuArms.map(cpus => ({ cpus, ...cells.get(`${name}@${cpus}`)! }));
  const digests = new Set(arms.flatMap(arm => [...arm.digests]));
  return { name, identical: digests.size === 1, digest: [...digests][0], arms: arms.map(arm => ({ cpus: arm.cpus, coldMs: Math.round(median(arm.cold)), warmMs: Math.round(median(arm.warm)) })) };
});
const recycles = [...runners].map(([cpus, runner]) => ({ cpus, memoryRecycles: runner.layerSourceStats().memoryRecycles }));
console.log(['case', ...cpuArms.flatMap(cpus => [`cold@${cpus}`, `warm@${cpus}`]), 'identical'].join('\t'));
for (const row of rows) console.log([row.name, ...row.arms.flatMap(arm => [arm.coldMs, arm.warmMs]), row.identical ? 'yes' : 'NO'].join('\t'));
const total = (pick: 'coldMs' | 'warmMs', cpus: number) => rows.reduce((sum, row) => sum + row.arms.find(arm => arm.cpus === cpus)![pick], 0);
for (const cpus of cpuArms) console.log(`total cpus=${cpus}: cold ${total('coldMs', cpus)} ms, warm ${total('warmMs', cpus)} ms`);
console.log(`memory-mark recycles: ${JSON.stringify(recycles)}; all identical: ${rows.every(row => row.identical)}`);
await mkdir(outDir, { recursive: true });
await writeFile(resolve(outDir, `measure-${Date.now()}.json`), JSON.stringify({ image, runs, cpuArms, rows, recycles }, null, 2));
