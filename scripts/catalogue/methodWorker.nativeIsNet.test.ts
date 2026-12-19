import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { SALIENT_OBJECT_MODEL, SALIENT_OBJECT_SIZE, salientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { OBJECT_MODEL_NATIVE_ENV } from '../marketplaceBatch/liteRtNode';
import type { NativeIsNetChildLike, NativeIsNetSpawn } from '../marketplaceBatch/localObjectModel';
import { openCatalogueSubjectSupport } from './localMethod';
import { methodSubjectAdmission } from './methodSubjectAdmission';
import {
  createMethodWorker, serveMethodWorker, type executeMethodWork, type MethodWorkResult,
  type MethodWorkerChild, type MethodWorkerParent,
} from './methodWorker';
import {
  openSharedObjectModel, serveSharedObjectModel, type SharedObjectModelChild, type SharedObjectModelParent,
} from './sharedObjectModel';

const OUTPUT_FLOATS = SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const REAL_RUNNER = join(REPO_ROOT, 'desktop', 'native', 'isnetNative.py');

const roots: string[] = [];
beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-worker-native-isnet-'));
  roots.push(root);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'missing-engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'on');
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock('../marketplaceBatch/liteRtNode');
  vi.resetModules();
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

function syntheticScene(width: number, height: number, seed: number) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const inside = Math.hypot(x - width / 2, y - height / 2) < Math.min(width, height) * 0.28;
      rgba[p] = inside ? 40 + (seed * 17) % 120 : 238;
      rgba[p + 1] = inside ? 90 : 236;
      rgba[p + 2] = inside ? 150 : 234;
      rgba[p + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function fakeNativeSpawn(fillValue: number): { spawn: NativeIsNetSpawn; calls: number } {
  const state = { calls: 0 };
  const spawn: NativeIsNetSpawn = () => {
    state.calls += 1;
    const events = new EventEmitter();
    const stdout = new EventEmitter();
    const stdinEvents = new EventEmitter();
    let dead = false;
    let inBuf: Buffer = Buffer.alloc(0);
    let need = 0;
    let id = 0;
    setImmediate(() => {
      if (!dead) stdout.emit('data', Buffer.from(JSON.stringify({ kind: 'ready', model: 'isnet', backend: 'mps', format: 'f32', size: SALIENT_OBJECT_SIZE }) + '\n'));
    });
    const die = () => {
      if (dead) return;
      dead = true;
      setImmediate(() => events.emit('exit', 0, null));
    };
    const drain = () => {
      for (;;) {
        if (dead) return;
        if (need === 0) {
          const nl = inBuf.indexOf(0x0a);
          if (nl < 0) return;
          const req = JSON.parse(inBuf.subarray(0, nl).toString('utf8')) as { id: number; size: number };
          inBuf = inBuf.subarray(nl + 1);
          id = req.id;
          need = 3 * req.size * req.size * 4;
        }
        if (inBuf.byteLength < need) return;
        inBuf = inBuf.subarray(need);
        need = 0;
        const plane = new Float32Array(OUTPUT_FLOATS).fill(fillValue);
        const header = Buffer.from(JSON.stringify({ id, ok: true, length: OUTPUT_FLOATS }) + '\n');
        const payload = Buffer.from(plane.buffer, plane.byteOffset, plane.byteLength);
        setImmediate(() => { if (!dead) stdout.emit('data', Buffer.concat([header, payload])); });
      }
    };
    return {
      pid: 43000 + state.calls,
      stdin: {
        write(chunk: Uint8Array | string) {
          if (dead) return false;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
          inBuf = inBuf.byteLength === 0 ? buf : Buffer.concat([inBuf, buf]);
          drain();
          return true;
        },
        end: die,
        on: (event, listener) => stdinEvents.on(event, listener),
      },
      stdout: { on: (event, listener) => stdout.on(event, listener) },
      on: (event, listener) => events.on(event, listener),
      kill: () => { die(); return true; },
    } as NativeIsNetChildLike;
  };
  return { spawn, get calls() { return state.calls; } };
}

function inProcessSharedChild(runner: { run: (model: 'object' | 'people', input: Float32Array) => Promise<Float32Array>; close(): void }): () => SharedObjectModelChild {
  return () => {
    const toParent = new EventEmitter();
    const toChild = new EventEmitter();
    let connected = true;
    const stop = () => {
      if (!connected) return;
      connected = false;
      toChild.emit('disconnect');
      setImmediate(() => toParent.emit('exit'));
    };
    const parent: SharedObjectModelParent = {
      get connected() { return connected; },
      send(message, callback) {
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toParent.emit('message', copy); });
        callback(null);
        return true;
      },
      on: (event, listener) => toChild.on(event, listener),
      once: (event, listener) => toChild.once(event, listener),
    };
    serveSharedObjectModel(parent, { runner, exit: () => undefined });
    return {
      get connected() { return connected; },
      send(message, callback) {
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toChild.emit('message', copy); });
        callback(null);
        return true;
      },
      disconnect: stop,
      kill: () => { stop(); return true; },
      on: (event: string, listener: (...args: unknown[]) => void) => toParent.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => toParent.once(event, listener),
    } as SharedObjectModelChild;
  };
}

const askObject: typeof executeMethodWork = async (work, _decoder, subjectSupport) => {
  const support = await subjectSupport!();
  const [width, height, seed] = new TextDecoder().decode(work.bytes).split(',').map(Number) as [number, number, number];
  const prob = await support.objectModel!.segmentObject(syntheticScene(width, height, seed));
  const digest = createHash('sha256').update(prob.alpha).digest('hex');
  return { status: 'checks-passed', receipt: { digest }, outputs: [] } as unknown as MethodWorkResult;
};

function inProcessWorkerFork(): () => MethodWorkerChild {
  return () => {
    const toParent = new EventEmitter();
    const toWorker = new EventEmitter();
    let connected = true;
    const kill = () => {
      if (!connected) return;
      connected = false;
      toWorker.emit('disconnect');
      toParent.emit('disconnect');
      toParent.emit('exit');
    };
    const parent: MethodWorkerParent = {
      get connected() { return connected; },
      send(message, callback) {
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toParent.emit('message', copy); });
        callback(null);
        return true;
      },
      disconnect: kill,
      on: (event, listener) => toWorker.on(event, listener),
      once: (event, listener) => toWorker.once(event, listener),
    };
    serveMethodWorker(parent, { execute: askObject, exit: () => undefined });
    return {
      get connected() { return connected; },
      pid: 1,
      send(message, callback) {
        const copy = structuredClone(message);
        setImmediate(() => { if (connected) toWorker.emit('message', copy); });
        callback(null);
        return true;
      },
      disconnect: kill,
      on: (event: string, listener: (...args: unknown[]) => void) => toParent.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => toParent.once(event, listener),
    } as MethodWorkerChild;
  };
}

it('serves Method workers through the shared object-model child using the native runner when opted in on macOS', async () => {
  const dir = roots[0]!;
  const modelPath = join(dir, SALIENT_OBJECT_MODEL.fileName);
  await writeFile(modelPath, '');
  await truncate(modelPath, SALIENT_OBJECT_MODEL.byteLength);
  vi.resetModules();
  let wasmLoads = 0;
  vi.doMock('../marketplaceBatch/liteRtNode', async original => ({
    ...await original<typeof import('../marketplaceBatch/liteRtNode')>(),
    loadLiteRtInNode: async () => { wasmLoads += 1; throw new Error('unexpected wasm load'); },
  }));
  const { openLocalModelRunner } = await import('../marketplaceBatch/localObjectModel');
  const nativeFake = fakeNativeSpawn(0.67);
  const runner = openLocalModelRunner({
    directory: dir,
    native: {
      env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
      platform: 'darwin',
      python: '/opt/venv/bin/python',
      runnerPath: REAL_RUNNER,
      spawn: nativeFake.spawn,
    },
  });
  const shared = openSharedObjectModel({ fork: inProcessSharedChild(runner) });
  const method = await localMethodFixture();
  const parentSupport = await openCatalogueSubjectSupport({ method });
  const context = { run: { method, parameters: {} }, subjectAdmission: methodSubjectAdmission(parentSupport.support) };
  const worker = createMethodWorker({ objectModel: shared, fork: inProcessWorkerFork() });
  try {
    const r1 = (await worker.execute({ bytes: new TextEncoder().encode('64,48,1') }, context)).receipt as unknown as { digest: string };
    const r2 = (await worker.execute({ bytes: new TextEncoder().encode('64,48,2') }, context)).receipt as unknown as { digest: string };
    const expected = createHash('sha256').update(salientObjectProbability(new Float32Array(OUTPUT_FLOATS).fill(0.67)).alpha).digest('hex');
    expect(r1.digest).toBe(expected);
    expect(r2.digest).toBe(expected);
    expect(nativeFake.calls).toBe(1);
    expect(wasmLoads).toBe(0);
  } finally {
    await Promise.all([worker.close(), shared.close(), parentSupport.close()]);
  }
});

it('falls back to LiteRT WASM inside the shared object-model child when the native runner is absent', async () => {
  const dir = roots[0]!;
  const modelPath = join(dir, SALIENT_OBJECT_MODEL.fileName);
  await writeFile(modelPath, '');
  await truncate(modelPath, SALIENT_OBJECT_MODEL.byteLength);
  const fallbacks: string[] = [];
  const stderrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.resetModules();
  let wasmLoads = 0;
  vi.doMock('../marketplaceBatch/liteRtNode', async original => ({
    ...await original<typeof import('../marketplaceBatch/liteRtNode')>(),
    loadLiteRtInNode: async () => { wasmLoads += 1; throw new Error('wasm-fallback-reached'); },
  }));
  const { openLocalModelRunner } = await import('../marketplaceBatch/localObjectModel');
  const runner = openLocalModelRunner({
    directory: dir,
    native: {
      env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
      platform: 'darwin',
      python: '/opt/venv/bin/python',
      runnerPath: null,
      onFallback: reason => fallbacks.push(reason),
    },
  });
  const shared = openSharedObjectModel({ fork: inProcessSharedChild(runner) });
  try {
    await expect(shared.run('object', new Float32Array(3 * SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE))).rejects.toThrow('wasm-fallback-reached');
    expect(fallbacks).toEqual(['runner script missing']);
    expect(wasmLoads).toBe(1);
  } finally {
    await shared.close();
    stderrSpy.mockRestore();
  }
});
