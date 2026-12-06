import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import type { Manifest } from 'vite';
import { headlessLaunchOptions } from './headlessBrowser/launchOptions.mjs';

export interface ChunkEvaluationOrder {
  readonly label: string;
  readonly files: readonly string[];
  readonly worker?: boolean;
}

/** Rejects static paths that lead from editor-core back to itself before a binding read makes them fatal. */
export function editorCoreImportCycle(manifest: Manifest): string[] | undefined {
  const core = Object.keys(manifest).find(key => /^assets\/editor-core-[^/]+\.js$/u.test(manifest[key].file));
  if (core === undefined) throw new Error('Expected an editor-core chunk in the production manifest.');
  const visited = new Set<string>();

  function pathToCore(key: string): string[] | undefined {
    const chunk = manifest[key];
    if (key === core) return [chunk.file];
    if (visited.has(key)) return undefined;
    visited.add(key);
    for (const dependency of chunk.imports ?? []) {
      const path = pathToCore(dependency);
      if (path) return [chunk.file, ...path];
    }
    return undefined;
  }

  for (const dependency of manifest[core].imports ?? []) {
    const path = pathToCore(dependency);
    if (path) return [manifest[core].file, ...path];
  }
  return undefined;
}

/** Importing each chunk first exercises both sides of cycles hidden by a warm module registry. */
export function chunkEvaluationOrders(manifest: Manifest): ChunkEvaluationOrder[] {
  // Ask's workers are emitted under agent-lazy/; any `.worker.ts` entry is evaluated as a worker, never as the app.
  const workerEntries = Object.values(manifest).filter(chunk => chunk.isEntry && (chunk.file.startsWith('worker-lazy/') || chunk.src?.endsWith('.worker.ts') === true)).map(chunk => chunk.file);
  const chunks = [...new Set(Object.values(manifest).map(chunk => chunk.file).filter(file => file.endsWith('.js') && !workerEntries.includes(file)))].sort();
  const entries = Object.values(manifest).filter(chunk => chunk.isEntry && !workerEntries.includes(chunk.file)).map(chunk => chunk.file);
  if (chunks.length === 0 || entries.length !== 1) throw new Error('Expected a production manifest with one application entry and JavaScript chunks.');
  const entry = entries[0]!;
  return [...chunks.flatMap(file => [
    { label: `cold ${file}`, files: [file] },
    ...(file === entry ? [] : [{ label: `entry then ${file}`, files: [entry, file] }]),
  ]), ...workerEntries.map(file => ({ label: `worker ${file}`, files: [file], worker: true }))];
}

/** Uses emitted bytes without the app's preload links, which would hide a first-import failure. */
export async function checkChunkEvaluation(dist: string): Promise<void> {
  const started = performance.now();
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  const cycle = editorCoreImportCycle(manifest);
  if (cycle) throw new Error(`Static editor-core import cycle\n${cycle.join(' → ')}`);
  const orders = chunkEvaluationOrders(manifest);
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
      return;
    }
    const file = resolve(dist, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(`${dist}${sep}`)) { response.writeHead(403).end(); return; }
    try {
      response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      response.end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Chunk evaluation server has no TCP address.');
  const origin = `http://127.0.0.1:${String(address.port)}`;
  const failures: string[] = [];
  try {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
    try {
      for (const order of orders) {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        try {
          // No evaluation probe may contact a provider or inherit another probe's local data.
          await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
          const page = await context.newPage();
          const errors = new Set<string>();
          page.on('pageerror', error => errors.add(error.stack ?? error.message));
          await page.goto(origin);
          try {
            // A string keeps vite-node from rewriting browser imports into its SSR loader.
            if (order.worker) {
              await page.evaluate(async (url) => {
                const bootstrap = URL.createObjectURL(new Blob([`import(${JSON.stringify(url)}).then(() => postMessage('ready')).catch(error => { throw error; });`], { type: 'text/javascript' }));
                const worker = new Worker(bootstrap, { type: 'module' });
                try {
                  await new Promise<void>((accept, reject) => {
                    const timer = setTimeout(() => reject(new Error('Worker evaluation exceeded 15s')), 15000);
                    worker.onmessage = () => { clearTimeout(timer); accept(); };
                    worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
                  });
                } finally { worker.terminate(); URL.revokeObjectURL(bootstrap); }
              }, `${origin}/${order.files[0]}`);
            } else await page.evaluate(`(async () => {
              let timer;
              try {
                await Promise.race([
                  (async () => { for (const file of ${JSON.stringify(order.files)}) await import('/' + file); })(),
                  new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Module evaluation exceeded 15s')), 15000); }),
                ]);
              } finally { clearTimeout(timer); }
            })()`);
          } catch (error) { errors.add(String(error)); }
          for (const error of errors) failures.push(`${order.label}: ${error}`);
        } finally { await context.close(); }
      }
    } finally { await browser.close(); }
  } finally { await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept())); }
  console.log(`Chunk evaluation: ${String(orders.length)} fresh-page import orders in ${((performance.now() - started) / 1000).toFixed(2)}s`);
  if (failures.length) throw new Error(`Production chunk evaluation failed:\n${failures.join('\n')}`);
}

if (!process.env.VITEST) {
  await checkChunkEvaluation(resolve(process.argv[2] ?? 'dist'));
}
