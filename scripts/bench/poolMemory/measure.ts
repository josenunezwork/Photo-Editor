// Hand-run measurement behind the project-method pool's memory ceiling (not in any gate).
// Headless Chromium opens a page this script serves on 127.0.0.1 (no app, no photos). N dedicated workers each
// allocate and write the buffers one worker's estimate stands for (64 MiB + 64 B/px; a 4 MP photo is about 308 MiB,
// held as RGBA8 and Float32 planes), hold them 5 s and transfer one fresh 16 MiB buffer to the page each second, while
// the page records requestAnimationFrame gaps. Prints one table; numbers go to .tmp/bench/poolMemory/.
// Usage: npx vite-node scripts/bench/poolMemory/measure.ts [--runs 3] [--totals-mib 768,1024,1536,2048,3072]
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';

const MIB = 1024 ** 2;
const PIXELS = 4_000_000;
const WORKER_BYTES = 64 * MIB + 64 * PIXELS; // projectBatchWorkerPeakBytes(4 MP)
const PLANE_BYTES = 16 * MIB;
const HOLD_MS = 5_000;
const repoRoot = resolve(import.meta.dirname, '../../..');
const outDir = resolve(repoRoot, '.tmp/bench/poolMemory');

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : fallback;
}
const runs = Number(arg('runs', '3'));
const totalsMiB = arg('totals-mib', '768,1024,1536,2048,3072').split(',').map(Number);
if (!Number.isInteger(runs) || runs < 1 || totalsMiB.some(total => !Number.isFinite(total) || total <= 0)) {
  throw new Error('--runs must be a positive integer and --totals-mib positive numbers.');
}

const WORKER_JS = `
self.onmessage = async ({ data: { bytes, plane, holdMs } }) => {
  const held = [];
  try {
    // One RGBA8 frame and the rest as Float32 planes, every page written so it is resident.
    let left = bytes;
    held.push(new Uint8ClampedArray(Math.min(plane, left)).fill(7)); left -= held[0].byteLength;
    while (left > 0) { const n = Math.min(plane, left); const f = new Float32Array(n / 4); f.fill(0.5); held.push(f); left -= n; }
  } catch (error) { self.postMessage({ kind: 'alloc-failed', message: String(error) }); return; }
  self.postMessage({ kind: 'allocated', buffers: held.length });
  const started = performance.now();
  let sent = 0;
  while (performance.now() - started < holdMs) {
    await new Promise(r => setTimeout(r, 1000));
    try { const out = new Uint8ClampedArray(plane).fill(sent & 255); self.postMessage({ kind: 'result', buffer: out.buffer }, [out.buffer]); sent++; }
    catch (error) { self.postMessage({ kind: 'alloc-failed', message: String(error) }); return; }
  }
  let check = 0; for (const b of held) check += b[b.length - 1];
  self.postMessage({ kind: 'done', sent, check });
};`;

const PAGE_HTML = `<!doctype html><meta charset="utf-8"><title>pool memory</title><body><script>
window.measure = (workers, perWorker, plane, holdMs) => new Promise(resolve => {
  const gaps = []; let last = performance.now(); let running = true;
  const tick = now => { gaps.push(now - last); last = now; if (running) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  let allocated = 0, failed = 0, done = 0, received = 0, errors = 0; const messages = [];
  const pool = [];
  const finish = () => { running = false; pool.forEach(w => w.terminate()); resolve({ allocated, failed, done, received, errors, messages, gaps }); };
  for (let i = 0; i < workers; i++) {
    const w = new Worker('/worker.js'); pool.push(w);
    w.onerror = e => { errors++; messages.push(String(e.message)); if (done + failed + errors >= workers) finish(); };
    w.onmessage = ({ data }) => {
      if (data.kind === 'allocated') allocated++;
      else if (data.kind === 'result') { received++; new Uint8Array(data.buffer)[0]; }
      else if (data.kind === 'alloc-failed') { failed++; messages.push(data.message); }
      else if (data.kind === 'done') done++;
      if (data.kind !== 'allocated' && data.kind !== 'result' && done + failed + errors >= workers) finish();
    };
    w.postMessage({ bytes: perWorker, plane, holdMs });
  }
  setTimeout(() => { messages.push('timeout'); finish(); }, holdMs + 60000);
});
</script>`;

interface RunResult { totalMiB: number; run: number; workers: number; ok: boolean; crashed: boolean; failedAllocations: number;
  allocated: number; received: number; p95GapMs: number; worstGapMs: number; rendererPeakMiB: number; note: string }

/** Largest resident size among the renderer processes (the page and its workers live in one), in MiB. */
function rendererRssMiB(pids: readonly number[]): number {
  if (!pids.length) return 0;
  const out = execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')], { encoding: 'utf8' });
  return Math.max(0, ...out.trim().split('\n').map(line => Number(line.trim()) / 1024).filter(Number.isFinite));
}

function percentile(values: readonly number[], p: number): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
}

const server = createServer((request, response) => {
  if (request.url === '/worker.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(WORKER_JS); return; }
  response.writeHead(200, { 'content-type': 'text/html' }); response.end(PAGE_HTML);
});
await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

const results: RunResult[] = [];
try {
  for (const totalMiB of totalsMiB) {
    for (let run = 1; run <= runs; run++) {
      const totalBytes = totalMiB * MIB;
      const workers = Math.ceil(totalBytes / WORKER_BYTES);
      const perWorker = Math.ceil(totalBytes / workers / PLANE_BYTES) * PLANE_BYTES;
      const browser = await chromium.launch(headlessLaunchOptions());
      let crashed = false;
      let peak = 0;
      const page = await browser.newPage();
      page.on('crash', () => { crashed = true; });
      await page.goto(origin);
      const cdp = await browser.newBrowserCDPSession();
      const info = await cdp.send('SystemInfo.getProcessInfo') as { processInfo: { type: string; id: number }[] };
      const renderers = info.processInfo.filter(process => process.type === 'renderer').map(process => process.id);
      const sampler = setInterval(() => { try { peak = Math.max(peak, rendererRssMiB(renderers)); } catch { /* sampling only */ } }, 500);
      let outcome = null as null | { allocated: number; failed: number; done: number; received: number; errors: number; messages: string[]; gaps: number[] };
      try {
        outcome = await page.evaluate(([n, bytes, plane, hold]) => (window as unknown as {
          measure: (...a: number[]) => Promise<{ allocated: number; failed: number; done: number; received: number; errors: number; messages: string[]; gaps: number[] }>;
        }).measure(n!, bytes!, plane!, hold!), [workers, perWorker, PLANE_BYTES, HOLD_MS]);
      } catch (error) { crashed = true; outcome = null; void error; }
      clearInterval(sampler);
      await browser.close().catch(() => undefined);
      const gaps = outcome?.gaps.slice(1) ?? [];
      const failedAllocations = outcome ? outcome.failed + outcome.errors + (workers - outcome.allocated - outcome.failed - outcome.errors) : workers;
      const p95GapMs = percentile(gaps, 0.95);
      const ok = !crashed && failedAllocations === 0 && outcome?.done === workers && p95GapMs < 50;
      const result: RunResult = { totalMiB, run, workers, ok, crashed, failedAllocations, allocated: outcome?.allocated ?? 0,
        received: outcome?.received ?? 0, p95GapMs, worstGapMs: gaps.length ? Math.max(...gaps) : Number.NaN,
        rendererPeakMiB: Math.round(peak), note: outcome?.messages.slice(0, 2).join('; ') ?? 'page crashed' };
      results.push(result);
      console.error(`${totalMiB} MiB run ${run}: ${ok ? 'held' : 'FAILED'} (workers ${workers}, p95 ${p95GapMs.toFixed(1)} ms)`);
    }
  }
} finally {
  server.close();
}

const held = (total: number) => results.filter(r => r.totalMiB === total).every(r => r.ok);
const largestHeld = Math.max(0, ...totalsMiB.filter(held));
const ceilingMiB = Math.min(2048, largestHeld / 2);
const rows = ['total MiB | run | workers | held | failed allocs | crash | received | p95 gap ms | worst gap ms | renderer peak MiB',
  '---|---|---|---|---|---|---|---|---|---',
  ...results.map(r => [r.totalMiB, r.run, r.workers, r.ok ? 'yes' : 'NO', r.failedAllocations, r.crashed ? 'yes' : 'no', r.received,
    r.p95GapMs.toFixed(1), r.worstGapMs.toFixed(1), r.rendererPeakMiB].join(' | '))];
const summary = `largest total held in all runs: ${largestHeld} MiB -> ceiling (halved, max 2048): ${ceilingMiB} MiB`;
console.log([...rows, '', summary].join('\n'));
await mkdir(outDir, { recursive: true });
await writeFile(resolve(outDir, `measure-${Date.now()}.json`), JSON.stringify({ workerBytes: WORKER_BYTES, holdMs: HOLD_MS,
  launch: headlessLaunchOptions(), results, largestHeldMiB: largestHeld, ceilingMiB }, null, 2));
