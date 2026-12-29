/**
 * Time and memory for a 24-megapixel Photoshop file with many layers: written by ag-psd, read by ag-psd, by the editor's
 * reader and by psd-tools, each in a process of its own so that every peak is its own.
 *
 *   npx vite-node scripts/bench/compat/photoshopLoad.ts [-- --python <python with psd-tools>] [--layers 5,30,100]
 *
 * One layer and the flattened picture cover the canvas; every other layer is 2000 by 1500. Files are deleted at the end.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { initializeCanvas, readPsd, writePsdUint8Array, type PixelData } from 'ag-psd';

import { parsePhotoshopBuffer } from '@/lib/project/photoshop';

const ROOT = resolve(import.meta.dirname, '../../..');
const OUT = join(ROOT, '.tmp/bench/photoshop-load');
const WIDTH = 6000, HEIGHT = 4000, PATCH_WIDTH = 2000, PATCH_HEIGHT = 1500;

/** Smooth areas and grain by turns, which PackBits packs about as well as it does a photo with a plain ground. */
function picture(width: number, height: number): PixelData {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const grain = (x >> 8) % 2 === 0 ? (seed >> 16) & 15 : 0;
      data[at] = (x >> 5) + grain; data[at + 1] = (y >> 5) + grain; data[at + 2] = 90 + grain; data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

function step(kind: string, file: string, layers: number): Record<string, unknown> {
  initializeCanvas(() => { throw new Error('No canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData);
  const bytes = kind === 'write' ? null : readFileSync(file);
  const whole = kind === 'write' ? picture(WIDTH, HEIGHT) : null, patch = whole ? picture(PATCH_WIDTH, PATCH_HEIGHT) : null;
  const started = performance.now();
  let error: string | undefined;
  try {
    if (whole && patch) {
      const children = Array.from({ length: layers }, (_, index) => (index === 0
        ? { name: 'Ground', left: 0, top: 0, right: WIDTH, bottom: HEIGHT, imageData: whole }
        : { name: `Part ${index.toString()}`, left: (index * 37) % 4000, top: (index * 23) % 2500, imageData: patch }));
      writeFileSync(file, writePsdUint8Array({ width: WIDTH, height: HEIGHT, children, imageData: whole }, { noBackground: true, generateThumbnail: false }));
    } else if (kind === 'ag-psd') readPsd(bytes!, { useImageData: true, skipThumbnail: true });
    else parsePhotoshopBuffer(new Uint8Array(bytes!.buffer, bytes!.byteOffset, bytes!.byteLength));
  } catch (caught) { error = String(caught); }
  return { ms: Math.round(performance.now() - started), peakMb: Math.round(process.resourceUsage().maxRSS / 1024), ...(error ? { error } : {}) };
}

const PYTHON = `
import json, resource, sys, time
from psd_tools import PSDImage
started = time.perf_counter()
psd = PSDImage.open(sys.argv[1])
opened = time.perf_counter()
for layer in psd.descendants():
    layer.numpy()
print(json.dumps({"ms": round((time.perf_counter() - started) * 1000), "openMs": round((opened - started) * 1000), "peakMb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1 << 20))}))
`;

const argument = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};

const only = argument('--step');
if (only) console.log(JSON.stringify(step(only, argument('--file')!, Number(argument('--count') ?? 0))));
else {
  mkdirSync(OUT, { recursive: true });
  const python = argument('--python');
  const rows: Record<string, unknown>[] = [];
  try {
    for (const layers of (argument('--layers') ?? '5,30,100').split(',').map(Number)) {
      const file = join(OUT, `load-${layers.toString()}.psd`);
      for (const kind of ['write', 'ag-psd', 'editor']) {
        const run = spawnSync('npx', ['vite-node', import.meta.filename, '--', '--step', kind, '--file', file, '--count', layers.toString()], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24 });
        const line = run.stdout.trim().split('\n').at(-1) ?? '';
        rows.push({ layers, by: kind, ...(line.startsWith('{') ? JSON.parse(line) as object : { error: run.stderr.slice(-300) }), fileMb: Math.round(statSync(file).size / 1048576) });
      }
      if (python) rows.push({ layers, by: 'psd-tools', ...JSON.parse(execFileSync(python, ['-c', PYTHON, file], { encoding: 'utf8' })) as object });
      rmSync(file, { force: true });
      console.log(rows.filter((row) => row.layers === layers).map((row) => JSON.stringify(row)).join('\n'));
    }
  } finally { rmSync(OUT, { recursive: true, force: true }); }
}
