/**
 * Calling-thread cost of IndexedDbTileStore.saveDocument on a synthetic 24 MP layer,
 * inline vs a worker_threads stand-in for the browser worker.
 * Run: npx vite-node scripts/bench/tileEncode/measure.ts [widthxheight]
 * Metric: event-loop active ms (performance.eventLoopUtilization) of the calling
 * thread while the save runs, plus the longest single stall.
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';

import { build } from 'esbuild';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

import { configureTileEncodeClientForTests, type TileEncodeWorkerLike } from '../../../src/lib/platform/tileEncodeClient';
import { IndexedDbTileStore, type RasterTile } from '../../../src/lib/platform/tileStore';

const TILE = 256;
const [W, H] = (process.argv[2] ?? '6000x4000').split('x').map(Number) as [number, number];

function refuse(path: string): void {
  if (/holdout|heldout/i.test(path)) throw new Error(`Refusing path ${path}`);
}

function syntheticLayer(width: number, height: number): RasterTile[] {
  const tiles: RasterTile[] = [];
  let seed = 99;
  for (let row = 0; row * TILE < height; row += 1) {
    for (let column = 0; column * TILE < width; column += 1) {
      const w = Math.min(TILE, width - column * TILE);
      const h = Math.min(TILE, height - row * TILE);
      const data = new Uint8Array(w * h * 4);
      const kind = (column + row) % 3;
      for (let i = 0; i < data.length; i += 4) {
        if (kind === 0) { data[i] = 10; data[i + 1] = 20; data[i + 2] = 30; data[i + 3] = 255; }
        else if (kind === 1) {
          seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
          data[i] = seed >>> 24; data[i + 1] = (seed >>> 16) & 0xf0; data[i + 2] = seed >>> 8; data[i + 3] = 255;
        } else { const r = (i >> 9) & 1; data[i] = r ? 200 : 0; data[i + 1] = r ? 100 : 0; data[i + 3] = r ? 255 : 0; }
      }
      tiles.push({ column, row, width: w, height: h, data });
    }
  }
  return tiles;
}

async function buildWorkerBundle(dir: string): Promise<string> {
  const shim = join(dir, 'entry.mjs');
  const bundleIn = join(dir, 'inner.ts');
  writeFileSync(bundleIn, `import ${JSON.stringify(resolve('src/lib/platform/tileEncode.worker.ts'))};`);
  const inner = join(dir, 'inner.mjs');
  await build({ entryPoints: [bundleIn], outfile: inner, bundle: true, format: 'esm', platform: 'node', logLevel: 'error' });
  writeFileSync(shim, `import { parentPort } from 'node:worker_threads';
globalThis.self = { postMessage: (m, t) => parentPort.postMessage(m, t), onmessage: null };
await import(${JSON.stringify(inner)});
parentPort.on('message', (d) => globalThis.self.onmessage({ data: d }));
`);
  return shim;
}

function nodeWorker(entry: string): TileEncodeWorkerLike {
  const w = new Worker(entry);
  const adapter: TileEncodeWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m, t) => w.postMessage(m, t as never),
    terminate: () => { void w.terminate(); },
  };
  w.on('message', (data) => adapter.onmessage?.({ data } as never));
  w.on('error', (e) => adapter.onerror?.({ message: String(e) } as never));
  return adapter;
}

async function run(label: string, tiles: RasterTile[], useWorker: boolean, entry: string) {
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  let created = null as TileEncodeWorkerLike | null;
  configureTileEncodeClientForTests({
    factory: useWorker ? () => (created = nodeWorker(entry)) : () => { throw new Error('inline'); },
  });
  const store = new IndexedDbTileStore({ databaseName: label });
  // Warm the worker and the DB so startup cost is not attributed to the save.
  await store.saveDocument({ documentId: 'w', estimatedBytes: 0, payload: null, resourceIds: ['l'], savedAt: 0, sessionKey: 's', version: 1 },
    [{ checkpoint: { documentId: 'w', layerId: 'l', revision: 0, savedAt: 0, tileSize: TILE, width: TILE, height: TILE }, tiles: tiles.slice(0, 20), mode: 'replace' }]);
  const delay = monitorEventLoopDelay({ resolution: 1 });
  delay.enable();
  const elu0 = performance.eventLoopUtilization();
  const t0 = performance.now();
  const rssBefore = process.memoryUsage().rss;
  let peak = rssBefore;
  const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
  await store.saveDocument({ documentId: 'doc', estimatedBytes: 0, payload: null, resourceIds: ['layer'], savedAt: 1, sessionKey: 's', version: 1 },
    [{ checkpoint: { documentId: 'doc', layerId: 'layer', revision: 1, savedAt: 1, tileSize: TILE, width: W, height: H }, tiles, mode: 'replace' }]);
  clearInterval(timer);
  const wall = performance.now() - t0;
  const elu = performance.eventLoopUtilization(elu0);
  delay.disable();
  created?.terminate?.();
  configureTileEncodeClientForTests();
  console.log(JSON.stringify({
    label, wallMs: Math.round(wall), callingThreadActiveMs: Math.round(elu.active),
    maxStallMs: Math.round(delay.max / 1e6), peakRssDeltaMB: Math.round((peak - rssBefore) / 1048576),
  }));
  return elu.active;
}

const dir = mkdtempSync(join(tmpdir(), 'tile-encode-bench-'));
refuse(dir);
try {
  const entry = await buildWorkerBundle(dir);
  const tiles = syntheticLayer(W, H);
  console.log(`layer ${W}x${H} (${((W * H) / 1e6).toFixed(1)} MP), ${tiles.length} tiles`);
  const inline = await run('inline', tiles, false, entry);
  const worker = await run('worker', tiles, true, entry);
  console.log(`calling-thread active time cut: ${(100 * (1 - worker / inline)).toFixed(1)}%`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
