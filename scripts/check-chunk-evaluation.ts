import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import type { Manifest } from 'vite';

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

/**
 * Static import cycles anywhere in the manifest: every strongly connected component of `imports` with more than
 * one chunk, as a shortest closed path from its alphabetically first file. Dynamic imports never form a cycle here.
 */
export function wholeManifestImportCycles(manifest: Manifest): string[][] {
  const keys = Object.keys(manifest);
  const edges = (key: string): string[] => (manifest[key]!.imports ?? []).filter(dependency => dependency in manifest);
  // Iterative Tarjan: a deep import chain must not overflow the stack.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;
  for (const root of keys) {
    if (index.has(root)) continue;
    const frames: { key: string; next: number }[] = [{ key: root, next: 0 }];
    index.set(root, counter); low.set(root, counter); counter++; stack.push(root); onStack.add(root);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const out = edges(frame.key);
      if (frame.next < out.length) {
        const dependency = out[frame.next++]!;
        if (!index.has(dependency)) {
          index.set(dependency, counter); low.set(dependency, counter); counter++; stack.push(dependency); onStack.add(dependency);
          frames.push({ key: dependency, next: 0 });
        } else if (onStack.has(dependency)) low.set(frame.key, Math.min(low.get(frame.key)!, index.get(dependency)!));
        continue;
      }
      frames.pop();
      const parent = frames[frames.length - 1];
      if (parent) low.set(parent.key, Math.min(low.get(parent.key)!, low.get(frame.key)!));
      if (low.get(frame.key) !== index.get(frame.key)) continue;
      const component: string[] = [];
      let member: string;
      do { member = stack.pop()!; onStack.delete(member); component.push(member); } while (member !== frame.key);
      if (component.length > 1) components.push(component);
    }
  }
  const cycles = components.map((component) => {
    const members = new Set(component);
    const start = [...component].sort((a, b) => manifest[a]!.file.localeCompare(manifest[b]!.file))[0]!;
    // Breadth-first inside the component, so the printed path is the shortest way back to the start.
    const previous = new Map<string, string>();
    const queue = [start];
    let closing = null as string | null;
    while (queue.length > 0 && closing === null) {
      const key = queue.shift()!;
      for (const dependency of edges(key)) {
        if (!members.has(dependency)) continue;
        if (dependency === start) { closing = key; break; }
        if (previous.has(dependency)) continue;
        previous.set(dependency, key);
        queue.push(dependency);
      }
    }
    const path = [start];
    for (let key = closing!; key !== start; key = previous.get(key)!) path.splice(1, 0, key);
    return [...path, start].map(key => manifest[key]!.file);
  });
  return cycles.sort((a, b) => a[0]!.localeCompare(b[0]!));
}

/** A chunk's name: its file stem without directory and Rollup's 8-character content hash. */
export function chunkName(file: string): string {
  const base = file.slice(file.lastIndexOf('/') + 1);
  return /^(.+)-[\w-]{8}\.js$/u.exec(base)?.[1] ?? base.replace(/\.js$/u, '');
}

/**
 * Static cycles on main that the full mode evaluates cold, and after the entry, without a ReferenceError
 * (2026-12-11, `npm run build` of e2c556629a: 573 orders green). Each entry is the exact set of chunk names
 * in one component, so a cycle that gains or loses a chunk fails again. Add one only with that evidence.
 */
export const EVALUATION_SAFE_IMPORT_CYCLES: readonly (readonly string[])[] = [
  ['agent-ask-draft', 'agent-run'],
  ['decodeWorkerClient', 'image-open'],
  ['drawableDifference', 'engine'],
  ['selectionMask8', 'worker-codec-core'],
  ['marketplace-batch', 'project-method'],
];

/** True when the cycle's chunk names are exactly one allow-listed set. */
export function isEvaluationSafeCycle(cycle: readonly string[], allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES): boolean {
  const names = [...new Set(cycle.map(chunkName))].sort();
  return allowList.some(entry => entry.length === names.length && [...entry].sort().every((name, index) => name === names[index]));
}

/** Reads only the emitted manifest; returns the chunk count and every static cycle. */
export function staticWholeManifestImportCycles(dist: string): { chunks: number; cycles: string[][] } {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  return { chunks: Object.keys(manifest).length, cycles: wholeManifestImportCycles(manifest) };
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

/**
 * Concurrent browser contexts. Serial by default: on a loaded machine the pool measured slower than serial
 * (2026-12-05, 508 contexts: 64 s serial vs 155-253 s pooled). Set CHUNK_EVAL_CONCURRENCY after a quiet-machine re-time.
 */
export function chunkEvaluationConcurrency(
  override: string | undefined = process.env.CHUNK_EVAL_CONCURRENCY,
): number {
  const trimmed = override?.trim();
  if (trimmed !== undefined && trimmed !== '') {
    if (!/^[1-9]\d*$/u.test(trimmed)) {
      throw new Error(`Invalid CHUNK_EVAL_CONCURRENCY value: ${JSON.stringify(override)}. Expected a positive integer.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`Invalid CHUNK_EVAL_CONCURRENCY value: ${JSON.stringify(override)}. Expected a positive integer.`);
    }
    return parsed;
  }
  return 1;
}

/** Runs probes through a bounded worker pool and returns failures in input order so reports stay deterministic. */
export async function evaluateChunkOrders(
  orders: readonly ChunkEvaluationOrder[],
  evaluateOrder: (order: ChunkEvaluationOrder) => Promise<readonly string[]>,
  concurrency: number = chunkEvaluationConcurrency(),
): Promise<string[]> {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error(`Invalid chunk evaluation concurrency: ${String(concurrency)}. Expected a positive integer.`);
  }
  if (orders.length === 0) return [];
  const perOrderFailures: string[][] = Array.from({ length: orders.length }, () => []);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, orders.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < orders.length) {
      const index = nextIndex++;
      const order = orders[index]!;
      try {
        const errors = await evaluateOrder(order);
        perOrderFailures[index] = [...new Set(errors)].map(error => `${order.label}: ${error}`);
      } catch (error) {
        perOrderFailures[index] = [`${order.label}: ${String(error)}`];
      }
    }
  }));
  return perOrderFailures.flat();
}

/** Uses emitted bytes without the app's preload links, which would hide a first-import failure. */
export async function checkChunkEvaluation(dist: string): Promise<void> {
  const started = performance.now();
  const distRoot = resolve(dist);
  const manifest = JSON.parse(readFileSync(resolve(distRoot, '.vite/manifest.json'), 'utf8')) as Manifest;
  const cycle = editorCoreImportCycle(manifest);
  if (cycle) throw new Error(`Static editor-core import cycle\n${cycle.join(' → ')}`);
  const orders = chunkEvaluationOrders(manifest);
  const concurrency = chunkEvaluationConcurrency();
  const fileCache = new Map<string, Buffer | null>();
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html><head></head><body><div id="root"></div></body></html>');
      return;
    }
    const file = resolve(distRoot, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(`${distRoot}${sep}`)) { response.writeHead(403).end(); return; }
    let body = fileCache.get(file);
    if (body === undefined) {
      try { body = readFileSync(file); } catch { body = null; }
      fileCache.set(file, body);
    }
    if (body === null) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
    response.end(body);
  });
  await new Promise<void>((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Chunk evaluation server has no TCP address.');
  const origin = `http://127.0.0.1:${String(address.port)}`;
  let failures: string[] = [];
  try {
    const { chromium } = await import('@playwright/test');
    // Keep Playwright's default headless shell without Metal flags: Metal is slower for short import-only contexts.
    const browser = await chromium.launch({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    try {
      failures = await evaluateChunkOrders(orders, async (order) => {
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
          return [...errors];
        } finally { await context.close(); }
      }, concurrency);
    } finally { await browser.close(); }
  } finally { await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept())); }
  console.log(`Chunk evaluation: ${String(orders.length)} fresh-page import orders (concurrency ${String(concurrency)}) in ${((performance.now() - started) / 1000).toFixed(2)}s`);
  if (failures.length) throw new Error(`Production chunk evaluation failed:\n${failures.join('\n')}`);
}

export interface ChunkEvaluationArgs {
  readonly staticOnly: boolean;
  /** `--whole-manifest`: implies static; set only when given, so the old modes parse exactly as before. */
  readonly wholeManifest?: true;
  readonly dist: string;
}

/** `--static-only` falls back to GIMPSHOP_BUILD_OUT_DIR; the full mode keeps its old `argv[2] ?? dist` resolution. */
export function parseChunkEvaluationArgs(argv: readonly string[], env: NodeJS.ProcessEnv): ChunkEvaluationArgs {
  let staticOnly = false;
  let wholeManifest = false;
  const positional: string[] = [];
  for (const arg of argv) {
    if (arg === '--static-only') staticOnly = true;
    else if (arg === '--whole-manifest') { staticOnly = true; wholeManifest = true; }
    else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}. Usage: check-chunk-evaluation.ts [--static-only | --whole-manifest] [dist]`);
    else positional.push(arg);
  }
  if (positional.length > 1) throw new Error(`Expected at most one dist directory, got ${String(positional.length)}.`);
  const fallback = staticOnly ? (env.GIMPSHOP_BUILD_OUT_DIR?.trim() || 'dist') : 'dist';
  const dist = resolve(positional[0] ?? fallback);
  return wholeManifest ? { staticOnly, wholeManifest: true, dist } : { staticOnly, dist };
}

/** Reads only the emitted manifest; no server and no browser. */
export function staticEditorCoreImportCycle(dist: string): string[] | undefined {
  const manifest = JSON.parse(readFileSync(resolve(dist, '.vite/manifest.json'), 'utf8')) as Manifest;
  return editorCoreImportCycle(manifest);
}

export async function runChunkEvaluationCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  deps: { full: (dist: string) => Promise<void>; log: (line: string) => void } = { full: checkChunkEvaluation, log: line => { console.log(line); } },
  allowList: readonly (readonly string[])[] = EVALUATION_SAFE_IMPORT_CYCLES,
): Promise<number> {
  const args = parseChunkEvaluationArgs(argv, env);
  if (!args.staticOnly) {
    await deps.full(args.dist);
    return 0;
  }
  if (args.wholeManifest) {
    const { chunks, cycles } = staticWholeManifestImportCycles(args.dist);
    const blocking = cycles.filter(cycle => !isEvaluationSafeCycle(cycle, allowList));
    if (blocking.length > 0) {
      deps.log(`Static import cycles across the manifest (${String(blocking.length)}):\n${blocking.map(cycle => cycle.join(' → ')).join('\n')}`);
      return 1;
    }
    const allowed = cycles.length > 0 ? ` (${String(cycles.length)} allow-listed evaluation-safe)` : '';
    deps.log(`Chunk evaluation (whole manifest): no static import cycle across ${String(chunks)} chunks${allowed} in ${args.dist}`);
    return 0;
  }
  const cycle = staticEditorCoreImportCycle(args.dist);
  if (cycle) {
    deps.log(`Static editor-core import cycle\n${cycle.join(' → ')}`);
    return 1;
  }
  deps.log(`Chunk evaluation (static only): no editor-core import cycle in ${args.dist}`);
  return 0;
}

if (!process.env.VITEST) {
  process.exitCode = await runChunkEvaluationCli(process.argv.slice(2), process.env);
}
