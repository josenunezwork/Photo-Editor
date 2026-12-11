import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { liteRtNodeThreadCount, liteRtWasmDirectory, localModelCacheDirectory, threadedLoaderScript } from './liteRtNode';

const here = fileURLToPath(new URL('.', import.meta.url));
const liteRtNodeFile = join(here, 'liteRtNode.ts');
const personModelFile = join(here, '../../src/assets/models/selfie_multiclass_256x256.tflite');
const objectModelFile = join(localModelCacheDirectory(), SALIENT_OBJECT_MODEL.fileName);
const objectModelCached = existsSync(objectModelFile);
const roots: string[] = [];
// Removed once, after the file: the concurrent cases below each leave a child script here.
afterAll(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function temporary() { const path = await mkdtemp(join(tmpdir(), 'gimpshop-litert-')); roots.push(path); return path; }

interface ChildResult { code: number | null; stdout: string; stderr: string; exitAfterDoneMs: number }

/**
 * Runs `body` in a fresh Node process (LiteRT is one runtime per process) with `loadLiteRtInNode` and friends in
 * scope. Node runs `liteRtNode.ts` directly: it imports only Node built-ins and the package.
 */
function child(body: string, env: NodeJS.ProcessEnv = {}): Promise<ChildResult> {
  const script = `
    const { loadLiteRtInNode, liteRtNodeThreads } = await import(${JSON.stringify(liteRtNodeFile)});
    const { readFileSync } = await import('node:fs');
    const { createHash } = await import('node:crypto');
    const seeded = (seed, length) => { const out = new Float32Array(length); let s = seed >>> 0 || 1; for (let i = 0; i < length; i += 1) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; out[i] = (s >>> 8) / 16777216 * 2 - 1; } return out; };
    const run = async (module, model, input, shape) => { const tensor = new module.Tensor(input, shape); const outputs = await model.run(tensor); const data = await outputs[0].data(); const digest = createHash('sha256').update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)).digest('hex'); outputs.forEach(o => o.delete()); tensor.delete(); return digest; };
    ${body}
    process.stderr.write('DONE\\n');
  `;
  return temporary().then(directory => new Promise<ChildResult>((resolve, reject) => {
    const file = join(directory, 'child.mjs');
    writeFileSync(file, script);
    const started = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', doneAt = 0;
    started.stdout.on('data', chunk => { stdout += String(chunk); });
    started.stderr.on('data', chunk => { stderr += String(chunk); if (!doneAt && stderr.includes('DONE\n')) doneAt = performance.now(); });
    started.on('error', reject);
    started.on('close', code => resolve({ code, stdout, stderr: stderr.replace('DONE\n', ''), exitAfterDoneMs: doneAt ? performance.now() - doneAt : Number.POSITIVE_INFINITY }));
  }));
}

/** Hashes of the person model on `count` seeded inputs and, when `objectCount` > 0, the object model on the first `objectCount`, one runtime per call. */
function outputHashes(threads: number, count: number, objectCount: number) {
  return child(`
    const module = await loadLiteRtInNode({ threads: ${threads} });
    const n = liteRtNodeThreads();
    const person = await module.loadAndCompile(new Uint8Array(readFileSync(${JSON.stringify(personModelFile)})), { accelerator: 'wasm', cpuOptions: { numThreads: n } });
    const object = ${objectCount > 0} ? await module.loadAndCompile(new Uint8Array(readFileSync(${JSON.stringify(objectModelFile)})), { accelerator: 'wasm', cpuOptions: { numThreads: n } }) : null;
    const hashes = [];
    for (let seed = 1; seed <= ${count}; seed += 1) {
      hashes.push(await run(module, person, seeded(seed, 256 * 256 * 3), [1, 256, 256, 3]));
      if (object && seed <= ${objectCount}) hashes.push(await run(module, object, seeded(1000 + seed, 3 * 1024 * 1024), [1, 3, 1024, 1024]));
    }
    console.log(JSON.stringify({ threads: n, hashes }));
  `);
}

describe('threads for the command-line LiteRT runtime', () => {
  it('uses a quarter of the cores, at least 1 and at most 4, unless GIMPSHOP_OBJECT_MODEL_THREADS says otherwise', () => {
    expect([1, 3, 4, 7, 8, 12, 18, 64].map(cores => liteRtNodeThreadCount({}, cores))).toEqual([1, 1, 1, 1, 2, 3, 4, 4]);
    expect(liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: '6' }, 8)).toBe(6);
    expect(liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: '99' }, 8)).toBe(16);
    expect(liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: 'off' }, 64)).toBe(0);
    expect(liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: '0' }, 64)).toBe(0);
    expect(liteRtNodeThreadCount({ GIMPSHOP_OBJECT_MODEL_THREADS: 'many' }, 8)).toBe(2);
  });

  it('keeps the threaded loader as a checked .cjs copy of the package file and rewrites a tampered one', async () => {
    const cache = await temporary();
    const path = threadedLoaderScript(cache);
    expect(path.endsWith('.cjs')).toBe(true);
    const original = await readFile(join(liteRtWasmDirectory(), 'litert_wasm_threaded_internal.js'));
    expect((await readFile(path)).equals(original)).toBe(true);
    await writeFile(path, 'tampered');
    expect(threadedLoaderScript(cache)).toBe(path);
    expect((await readFile(path)).equals(original)).toBe(true);
  });

  // The fallback and the parity case start their children together; the exit-time case below stays alone because it
  // measures a wall-clock gap.
  it.concurrent('falls back to the single-thread build, with one stderr line, when the thread workers cannot start', async () => {
    // The package's own ES-module-scoped loader is exactly the script that fails in a Node worker.
    const result = await child(`
      const module = await loadLiteRtInNode({ threads: 4, workerScript: ${JSON.stringify(join(liteRtWasmDirectory(), 'litert_wasm_threaded_internal.js'))} });
      const person = await module.loadAndCompile(new Uint8Array(readFileSync(${JSON.stringify(personModelFile)})), { accelerator: 'wasm' });
      console.log(JSON.stringify({ threads: liteRtNodeThreads(), digest: await run(module, person, seeded(1, 256 * 256 * 3), [1, 256, 256, 3]) }));
    `);
    expect(result.code).toBe(0);
    expect(result.stderr.trim().split('\n')).toEqual([expect.stringMatching(/^LiteRT threads did not start \(.*require is not defined.*\); using the single-thread build\.$/)]);
    expect(JSON.parse(result.stdout).threads).toBe(1);
  }, 300_000);

  // 20 seeded inputs on the person model and 5 on the 1024x1024 object model (each of those costs far more than a
  // person run, and a thread count either reproduces the single-thread bytes or it does not), single-thread build (main's
  // runtime) against the threaded build at 1 and 4 threads. Without the cached object model (as in CI) only the bundled
  // person model is compared.
  it.concurrent(`computes identical outputs on the single-thread build and at 1 and 4 threads${objectModelCached ? '' : ' (person model only: the object model is not cached)'}`, async () => {
    const [off, one, four] = await Promise.all([0, 1, 4].map(threads => outputHashes(threads, 20, objectModelCached ? 5 : 0)));
    const parsed = [off, one, four].map(result => { expect(result.stderr).toBe(''); return JSON.parse(result.stdout) as { threads: number; hashes: string[] }; });
    expect(parsed.map(result => result.threads)).toEqual([1, 1, 4]);
    expect(parsed[0]!.hashes).toHaveLength(objectModelCached ? 25 : 20);
    expect(new Set(parsed[0]!.hashes).size).toBe(parsed[0]!.hashes.length);
    expect(parsed[1]!.hashes).toEqual(parsed[0]!.hashes);
    expect(parsed[2]!.hashes).toEqual(parsed[0]!.hashes);
  }, 600_000);

  it('lets a process that ran a threaded inference exit within 2 s', async () => {
    const result = await child(`
      const module = await loadLiteRtInNode({ threads: 4 });
      if (liteRtNodeThreads() !== 4) throw new Error('threads did not start');
      const person = await module.loadAndCompile(new Uint8Array(readFileSync(${JSON.stringify(personModelFile)})), { accelerator: 'wasm', cpuOptions: { numThreads: 4 } });
      await run(module, person, seeded(1, 256 * 256 * 3), [1, 256, 256, 3]);
    `);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.exitAfterDoneMs).toBeLessThan(2000);
  }, 60_000);

});

describe('the command-line object model', () => {
  it.skipIf(!objectModelCached)('compiles the person model only when segmentPeople first needs it', async () => {
    vi.resetModules();
    const compiled: { bytes: number; threads: number | undefined }[] = [];
    vi.doMock('./liteRtNode', async original => ({
      ...await original<typeof import('./liteRtNode')>(),
      liteRtNodeThreads: () => 3,
      loadLiteRtInNode: async () => ({
        Tensor: class { delete() { /* nothing to free */ } },
        loadAndCompile: async (bytes: Uint8Array, options: { cpuOptions?: { numThreads?: number } }) => {
          compiled.push({ bytes: bytes.byteLength, threads: options.cpuOptions?.numThreads });
          const size = bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength ? SALIENT_OBJECT_MODEL.size ** 2 : 256 * 256 * 6;
          return { delete() { /* nothing to free */ }, run: async () => [{ delete() { /* nothing to free */ }, data: async () => new Float32Array(size).fill(0.5) }] };
        },
      }),
    }));
    const { openLocalObjectModel } = await import('./localObjectModel');
    const model = openLocalObjectModel();
    const source = { rgba: new Uint8Array(32 * 32 * 4).fill(200), width: 32, height: 32 };
    await model.segmentObject(source as never);
    await model.segmentObject(source as never);
    expect(compiled).toEqual([{ bytes: SALIENT_OBJECT_MODEL.byteLength, threads: 3 }]);
    await model.segmentPeople(source as never).catch(() => null);
    expect(compiled).toHaveLength(2);
    expect(compiled[1]!.threads).toBe(1);
    expect(compiled[1]!.bytes).not.toBe(SALIENT_OBJECT_MODEL.byteLength);
    model.close();
    vi.doUnmock('./liteRtNode');
  });
});
