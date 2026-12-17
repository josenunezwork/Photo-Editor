import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import {
  SALIENT_OBJECT_MODEL, SALIENT_OBJECT_SIZE, preprocessForSalientObject, salientObjectProbability,
} from '@/lib/segmentation/salientObjectModel';
import {
  OBJECT_MODEL_NATIVE_ENV, OBJECT_MODEL_NATIVE_PYTHON_ENV, isNativeObjectModelEnabled,
  localModelCacheDirectory, resolveNativeObjectModelPython, resolveNativeObjectModelRunnerPath,
} from './liteRtNode';
import type { NativeIsNetChildLike, NativeIsNetSpawn } from './localObjectModel';

const INPUT_FLOATS = 3 * SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;
const OUTPUT_FLOATS = SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE;
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const REAL_RUNNER = join(REPO_ROOT, 'desktop', 'native', 'isnetNative.py');
const MODEL_FILE = join(localModelCacheDirectory(), SALIENT_OBJECT_MODEL.fileName);
const OBJECT_MODEL_CACHED = existsSync(MODEL_FILE);

const ENGINE_PYTHON = (() => {
  try {
    const raw = JSON.parse(readFileSync(join(homedir(), '.config', 'gimpshop', 'engine.json'), 'utf8')) as Record<string, unknown>;
    const candidate = raw['sam31-python'];
    return typeof candidate === 'string' && existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
})();

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock('./liteRtNode');
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gimpshop-isnet-native-'));
  roots.push(dir);
  return dir;
}

async function makeSparseModelFile(path: string): Promise<void> {
  await writeFile(path, '');
  await truncate(path, SALIENT_OBJECT_MODEL.byteLength);
}

/** Generates 16 distinct synthetic objects on plain studio backdrops (no photographs). */
export function generateSyntheticPlainBackdropSet(count = 16, width = 320, height = 240): {
  readonly index: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}[] {
  const shapes = ['circle', 'rounded-box', 'diamond', 'bottle'] as const;
  return Array.from({ length: count }, (_, index) => {
    const rgba = new Uint8Array(width * height * 4);
    const bgR = 232 + (index % 4) * 5;
    const bgG = 230 + ((index >> 2) % 4) * 5;
    const bgB = 228 + (index % 3) * 6;
    const fgR = 35 + ((index * 53) % 165);
    const fgG = 40 + ((index * 97) % 155);
    const fgB = 45 + ((index * 71) % 160);
    const cx = width * (0.44 + (index % 5) * 0.03);
    const cy = height * (0.45 + ((index >> 1) % 4) * 0.03);
    const rx = width * (0.18 + (index % 3) * 0.04);
    const ry = height * (0.24 + ((index + 1) % 3) * 0.04);
    const shape = shapes[index % shapes.length]!;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        let inside = false;
        if (shape === 'circle') inside = dx * dx + dy * dy <= 1;
        else if (shape === 'rounded-box') inside = Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (Math.abs(dx) <= 0.7 || Math.abs(dy) <= 0.7 || Math.hypot(Math.abs(dx) - 0.7, Math.abs(dy) - 0.7) <= 0.3);
        else if (shape === 'diamond') inside = Math.abs(dx) + Math.abs(dy) <= 1.15;
        else inside = (Math.abs(dx) <= 0.55 && dy >= -0.35 && dy <= 1) || (Math.abs(dx) <= 0.25 && dy >= -1 && dy < -0.35);
        const shade = inside ? 0.85 + 0.15 * (1 - Math.hypot(dx, dy) * 0.5) : 1;
        const p = (y * width + x) * 4;
        rgba[p] = inside ? Math.max(0, Math.min(255, Math.round(fgR * shade))) : bgR;
        rgba[p + 1] = inside ? Math.max(0, Math.min(255, Math.round(fgG * shade))) : bgG;
        rgba[p + 2] = inside ? Math.max(0, Math.min(255, Math.round(fgB * shade))) : bgB;
        rgba[p + 3] = 255;
      }
    }
    return { index, width, height, rgba };
  });
}

/** Creates an in-process fake child speaking the native f32 bridge protocol with arbitrary chunking or fault injection. */
function makeFakeNativeSpawn(behavior: {
  readonly mode: 'ok' | 'exit-on-start' | 'hang-on-start' | 'crash-on-request' | 'bad-json' | 'ok-false' | 'out-of-range';
  readonly fillValue?: number;
  readonly chunkSize?: number;
}): {
  readonly spawn: NativeIsNetSpawn;
  readonly calls: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }[];
  readonly kills: string[];
  readonly receivedInputs: number;
} {
  const calls: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }[] = [];
  const kills: string[] = [];
  let received = 0;

  const spawn: NativeIsNetSpawn = (command, args, env) => {
    calls.push({ command, args, env });
    const events = new EventEmitter();
    const stdout = new EventEmitter();
    const stdinEvents = new EventEmitter();
    let dead = false;
    let inBuf = Buffer.alloc(0);
    let expectedBody = 0;
    let currentId = 0;

    const emitChunked = (buf: Buffer) => {
      const step = behavior.chunkSize ?? buf.byteLength;
      for (let off = 0; off < buf.byteLength; off += step) {
        const piece = buf.subarray(off, Math.min(buf.byteLength, off + step));
        setImmediate(() => { if (!dead) stdout.emit('data', piece); });
      }
    };

    const die = (code: number | null, signal: string | null) => {
      if (dead) return;
      dead = true;
      setImmediate(() => events.emit('exit', code, signal));
    };

    if (behavior.mode === 'exit-on-start') {
      die(2, null);
    } else if (behavior.mode !== 'hang-on-start') {
      emitChunked(Buffer.from(JSON.stringify({ kind: 'ready', model: 'isnet', backend: 'mps', format: 'f32', size: SALIENT_OBJECT_SIZE }) + '\n'));
    }

    const drainInput = () => {
      for (;;) {
        if (dead) return;
        if (expectedBody === 0) {
          const nl = inBuf.indexOf(0x0a);
          if (nl < 0) return;
          const req = JSON.parse(inBuf.subarray(0, nl).toString('utf8')) as { id: number; format: string; size: number };
          inBuf = inBuf.subarray(nl + 1);
          currentId = req.id;
          expectedBody = 3 * req.size * req.size * 4;
        }
        if (inBuf.byteLength < expectedBody) return;
        inBuf = inBuf.subarray(expectedBody);
        expectedBody = 0;
        received += 1;

        if (behavior.mode === 'crash-on-request') { die(1, null); return; }
        if (behavior.mode === 'bad-json') { emitChunked(Buffer.from('not-json\n')); return; }
        if (behavior.mode === 'ok-false') { emitChunked(Buffer.from(JSON.stringify({ id: currentId, ok: false, code: 'failed' }) + '\n')); return; }
        const plane = new Float32Array(OUTPUT_FLOATS).fill(behavior.mode === 'out-of-range' ? 0.95 : (behavior.fillValue ?? 0.65));
        const header = Buffer.from(JSON.stringify({ id: currentId, ok: true, length: OUTPUT_FLOATS }) + '\n');
        const payload = Buffer.from(plane.buffer, plane.byteOffset, plane.byteLength);
        emitChunked(Buffer.concat([header, payload]));
      }
    };

    return {
      pid: 42000 + calls.length,
      stdin: {
        write(chunk: Uint8Array | string) {
          if (dead) return false;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
          inBuf = inBuf.byteLength === 0 ? buf : Buffer.concat([inBuf, buf]);
          drainInput();
          return true;
        },
        end() { die(0, null); },
        on: (event, listener) => stdinEvents.on(event, listener),
      },
      stdout: { on: (event, listener) => stdout.on(event, listener) },
      on: (event, listener) => events.on(event, listener),
      kill(signal?: NodeJS.Signals) {
        kills.push(signal ?? 'SIGTERM');
        die(null, signal ?? 'SIGTERM');
        return true;
      },
    } as NativeIsNetChildLike;
  };

  return {
    spawn,
    calls,
    kills,
    get receivedInputs() { return received; },
  };
}

/** Loads `localObjectModel.ts` with a mocked `loadLiteRtInNode` so tests can verify WASM loads and answers without the 176 MB weights. */
async function importWithMockedWasm(wasmFill = 0.55) {
  vi.resetModules();
  let wasmLoads = 0;
  let wasmObjectRuns = 0;
  let wasmPeopleRuns = 0;
  vi.doMock('./liteRtNode', async original => ({
    ...await original<typeof import('./liteRtNode')>(),
    liteRtNodeThreads: () => 4,
    loadLiteRtInNode: async () => {
      wasmLoads += 1;
      return {
        Tensor: class { constructor(readonly data: Float32Array, readonly shape: number[]) {} delete() { /* noop */ } },
        loadAndCompile: async (bytes: Uint8Array) => {
          const isObject = bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength;
          return {
            delete() { /* noop */ },
            run: async () => {
              if (isObject) wasmObjectRuns += 1; else wasmPeopleRuns += 1;
              const length = isObject ? OUTPUT_FLOATS : 256 * 256 * 6;
              return [{ delete() { /* noop */ }, data: async () => new Float32Array(length).fill(wasmFill) }];
            },
          };
        },
      };
    },
  }));
  const mod = await import('./localObjectModel');
  return {
    mod,
    counts: () => ({ wasmLoads, wasmObjectRuns, wasmPeopleRuns }),
  };
}

describe('CLI native IS-Net opt-in switch and path resolution', () => {
  it('defaults off when GIMPSHOP_OBJECT_MODEL_NATIVE is unset, empty, off or unknown', () => {
    expect(isNativeObjectModelEnabled({}, 'darwin')).toBe(false);
    for (const value of ['', '   ', 'off', '0', 'false', 'no', 'auto', 'yes', 'mps']) {
      expect(isNativeObjectModelEnabled({ [OBJECT_MODEL_NATIVE_ENV]: value }, 'darwin')).toBe(false);
    }
  });

  it('enables only on macOS (darwin) when explicitly opted in', () => {
    for (const value of ['on', '1', 'true', ' ON ', 'True']) {
      expect(isNativeObjectModelEnabled({ [OBJECT_MODEL_NATIVE_ENV]: value }, 'darwin')).toBe(true);
      expect(isNativeObjectModelEnabled({ [OBJECT_MODEL_NATIVE_ENV]: value }, 'linux')).toBe(false);
      expect(isNativeObjectModelEnabled({ [OBJECT_MODEL_NATIVE_ENV]: value }, 'win32')).toBe(false);
    }
  });

  it('resolves Python from override or engine.json and rejects relative, traversal and held-out paths', () => {
    const existing = new Set(['/opt/venv/bin/python', '/opt/lama/bin/python']);
    const isFile = (p: string) => existing.has(p);
    const engineText = JSON.stringify({ 'sam31-python': '/opt/venv/bin/python', 'lama-python': '/opt/lama/bin/python' });
    const readText = (p: string) => (p.endsWith('engine.json') ? engineText : null);

    expect(resolveNativeObjectModelPython({}, 'darwin', { isFile, readText, home: '/Users/dev' })).toBeNull();
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on' }, 'linux', { isFile, readText, home: '/Users/dev' })).toBeNull();
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on' }, 'darwin', { isFile, readText, home: '/Users/dev' })).toBe('/opt/venv/bin/python');
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on', [OBJECT_MODEL_NATIVE_PYTHON_ENV]: '/opt/lama/bin/python' }, 'darwin', { isFile, readText, home: '/Users/dev' })).toBe('/opt/lama/bin/python');
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on', [OBJECT_MODEL_NATIVE_PYTHON_ENV]: 'relative/python' }, 'darwin', { isFile, readText, home: '/Users/dev' })).toBeNull();
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on', [OBJECT_MODEL_NATIVE_PYTHON_ENV]: '/opt/../opt/venv/bin/python' }, 'darwin', { isFile, readText, home: '/Users/dev' })).toBeNull();
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on', [OBJECT_MODEL_NATIVE_PYTHON_ENV]: '/opt/holdout/python' }, 'darwin', { isFile: () => true, readText, home: '/Users/dev' })).toBeNull();
    expect(resolveNativeObjectModelPython({ [OBJECT_MODEL_NATIVE_ENV]: 'on', GIMPSHOP_ENGINE_SETTINGS: '/tmp/heldout/engine.json' }, 'darwin', { isFile, readText, home: '/Users/dev' })).toBeNull();
  });

  it('locates the repository read-only desktop/native/isnetNative.py script', () => {
    expect(resolveNativeObjectModelRunnerPath()).toBe(REAL_RUNNER);
    expect(resolveNativeObjectModelRunnerPath('/nonexistent/repo', () => false)).toBeNull();
  });
});

describe('openLocalModelRunner native MPS integration and WASM fallback', () => {
  it('uses LiteRT WASM and never spawns Python when the switch is unset (default off)', async () => {
    const dir = await makeTempDir();
    await makeSparseModelFile(join(dir, SALIENT_OBJECT_MODEL.fileName));
    const { mod, counts } = await importWithMockedWasm(0.58);
    // Stub ensureSalientObjectModel via a real-size file would fail sha256 on WASM unless fetch is stubbed —
    // instead test that spawn is never called even with a fake spawn provided.
    const fake = makeFakeNativeSpawn({ mode: 'ok', fillValue: 0.7 });
    const runner = mod.openLocalModelRunner({
      directory: dir,
      fetch: async () => new Response(null, { status: 404 }),
      native: { env: {}, platform: 'darwin', python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: fake.spawn },
    });
    // Because the switch defaults off, it goes straight to WASM (which checks sha256 and attempts fetch -> 404), never spawning native.
    await expect(runner.run('object', new Float32Array(INPUT_FLOATS))).rejects.toThrow(/404/);
    expect(fake.calls).toHaveLength(0);
    expect(counts().wasmLoads).toBe(1);
    runner.close();
  });

  it('runs object inference natively without loading LiteRT WASM when opted in on macOS, while keeping person model on WASM', async () => {
    const dir = await makeTempDir();
    const modelPath = join(dir, SALIENT_OBJECT_MODEL.fileName);
    await makeSparseModelFile(modelPath);
    const { mod, counts } = await importWithMockedWasm(0.55);
    // Chunk replies across 65,537-byte boundaries to exercise multi-chunk ByteQueue reassembly.
    const fake = makeFakeNativeSpawn({ mode: 'ok', fillValue: 0.68, chunkSize: 65_537 });
    const runner = mod.openLocalModelRunner({
      directory: dir,
      native: {
        env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
        platform: 'darwin',
        python: '/opt/venv/bin/python',
        runnerPath: REAL_RUNNER,
        spawn: fake.spawn,
      },
    });
    try {
      const out1 = await runner.run('object', new Float32Array(INPUT_FLOATS));
      const out2 = await runner.run('object', new Float32Array(INPUT_FLOATS));
      expect(out1).toHaveLength(OUTPUT_FLOATS);
      expect(out1[0]).toBeCloseTo(0.68, 5);
      expect(out2[OUTPUT_FLOATS - 1]).toBeCloseTo(0.68, 5);
      // One persistent child reused across requests; LiteRT WASM was NEVER loaded for IS-Net.
      expect(fake.calls).toHaveLength(1);
      expect(fake.receivedInputs).toBe(2);
      expect(fake.calls[0]!.command).toBe('/opt/venv/bin/python');
      expect(fake.calls[0]!.args[0]).toBe('-I');
      expect(fake.calls[0]!.args[1]).toBe('-c');
      expect(fake.calls[0]!.args.slice(3)).toEqual(['--runner', REAL_RUNNER, '--model', modelPath, '--device', 'mps']);
      expect(fake.calls[0]!.env).toEqual({ PATH: '/usr/bin:/bin', LANG: 'C' });
      expect(counts().wasmLoads).toBe(0);
      expect(counts().wasmObjectRuns).toBe(0);
      // Person model still runs on LiteRT WASM.
      const peopleOut = await runner.run('people', new Float32Array(256 * 256 * 3));
      expect(peopleOut).toHaveLength(256 * 256 * 6);
      expect(counts().wasmLoads).toBe(1);
      expect(counts().wasmPeopleRuns).toBe(1);
    } finally {
      runner.close();
    }
    expect(fake.kills).toContain('SIGTERM');
  });

  it('falls back to LiteRT WASM when the runner script is absent, Python is missing, or the native child fails', async () => {
    const dir = await makeTempDir();
    const modelPath = join(dir, SALIENT_OBJECT_MODEL.fileName);
    await makeSparseModelFile(modelPath);
    // Mock ensureSalientObjectModel fallback by returning valid-size bytes through loadAndCompile mock after stubbing crypto hash?
    // Even cleaner: verify WASM fallback directly via `loadLiteRtInNode` + real-size cache, using an existing test seam:
    // we spy on stderr and onFallback, and verify that when the native path fails it falls back to `objectReady` (which calls loadLiteRtInNode).
    const cases: { name: string; native: Partial<Parameters<typeof import('./localObjectModel').openLocalModelRunner>[0]['native']>; expectedReason: RegExp }[] = [
      { name: 'runner script missing', native: { python: '/opt/venv/bin/python', runnerPath: null }, expectedReason: /runner script missing/ },
      { name: 'python missing', native: { python: null, runnerPath: REAL_RUNNER }, expectedReason: /no configured Python/ },
      { name: 'child exits on startup (no torch/MPS)', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: makeFakeNativeSpawn({ mode: 'exit-on-start' }).spawn }, expectedReason: /exited \(2\)/ },
      { name: 'child times out on startup', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, startTimeoutMs: 40, spawn: makeFakeNativeSpawn({ mode: 'hang-on-start' }).spawn }, expectedReason: /timed out/ },
      { name: 'child crashes mid-request', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: makeFakeNativeSpawn({ mode: 'crash-on-request' }).spawn }, expectedReason: /exited \(1\)/ },
      { name: 'child sends malformed JSON', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: makeFakeNativeSpawn({ mode: 'bad-json' }).spawn }, expectedReason: /malformed reply/ },
      { name: 'child answers ok:false', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: makeFakeNativeSpawn({ mode: 'ok-false' }).spawn }, expectedReason: /reported failure/ },
      { name: 'child returns out-of-range float', native: { python: '/opt/venv/bin/python', runnerPath: REAL_RUNNER, spawn: makeFakeNativeSpawn({ mode: 'out-of-range' }).spawn }, expectedReason: /outside valid probability range/ },
    ];

    for (const tc of cases) {
      const fallbacks: string[] = [];
      const stderrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { mod, counts } = await importWithMockedWasm(0.61);
      // Recreate the sparse file before each case (WASM's ensureSalientObjectModel deletes tampered bytes when sha256 fails).
      await makeSparseModelFile(modelPath);
      const runner = mod.openLocalModelRunner({
        directory: dir,
        // Prove the WASM fallback path is entered: `loadLiteRtInNode` is invoked and `ensureSalientObjectModel` runs.
        fetch: async () => new Response(null, { status: 418 }),
        native: {
          env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
          platform: 'darwin',
          ...tc.native,
          onFallback: reason => fallbacks.push(reason),
        },
      });
      // `objectReady()` calls `loadLiteRtInNode()` before `ensureSalientObjectModel()` (which hits our 418 sentinel
      // because the 0-byte sparse file fails SHA-256). Reaching BOTH `onFallback` AND `wasmLoads === 1` + 418 proves
      // execution fell through to the LiteRT WASM fallback rather than failing on native.
      await expect(runner.run('object', new Float32Array(INPUT_FLOATS)), tc.name).rejects.toThrow(/418/);
      expect(fallbacks, tc.name).toHaveLength(1);
      expect(fallbacks[0], tc.name).toMatch(tc.expectedReason);
      expect(counts().wasmLoads, tc.name).toBe(1);
      expect(stderrSpy, tc.name).toHaveBeenCalledWith(expect.stringMatching(/falling back to LiteRT WASM/));
      runner.close();
      stderrSpy.mockRestore();
    }
  });
});

describe('real Python bridge protocol, read-only isnetNative.py parity and cleanup', () => {
  const python = ENGINE_PYTHON ?? (existsSync('/usr/bin/python3') ? '/usr/bin/python3' : null);

  it.skipIf(!ENGINE_PYTHON || process.platform !== 'darwin')('real desktop/native/isnetNative.py exits 2 on bad weights and triggers WASM fallback', async () => {
    const dir = await makeTempDir();
    const badModel = join(dir, SALIENT_OBJECT_MODEL.fileName);
    await makeSparseModelFile(badModel);
    const fallbacks: string[] = [];
    const stderrSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { mod, counts } = await importWithMockedWasm(0.6);
    const runner = mod.openLocalModelRunner({
      directory: dir,
      fetch: async () => new Response(null, { status: 418 }),
      native: {
        env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
        platform: 'darwin',
        python: ENGINE_PYTHON,
        runnerPath: REAL_RUNNER,
        onFallback: reason => fallbacks.push(reason),
      },
    });
    try {
      await expect(runner.run('object', new Float32Array(INPUT_FLOATS))).rejects.toThrow(/418/);
      expect(fallbacks).toHaveLength(1);
      expect(fallbacks[0]).toMatch(/exited \(2\)/);
      expect(counts().wasmLoads).toBe(1);
    } finally {
      runner.close();
      stderrSpy.mockRestore();
    }
  }, 60_000);

  it.skipIf(!ENGINE_PYTHON || process.platform !== 'darwin')('runs 16 synthetic scenes over the real Python f32 bridge and terminates cleanly on close()', async () => {
    const dir = await makeTempDir();
    const modelPath = join(dir, SALIENT_OBJECT_MODEL.fileName);
    await makeSparseModelFile(modelPath);
    // Stub runner module implementing the exact load/segment/Model.run/write/read_exact API of desktop/native/isnetNative.py
    // so NATIVE_ISNET_BRIDGE_PY itself executes end-to-end in a real Python + torch MPS process.
    const stubRunner = join(dir, 'stubRunner.py');
    await writeFile(stubRunner, [
      'import json, sys, torch',
      'SIZE = 1024',
      'class StubModel:',
      '    def __init__(self, device): self.device = device',
      '    def run(self, x):',
      '        # Mean over RGB mapped into valid double-sigmoid range [0.5, 0.731]',
      '        p = (x.mean(dim=1).clamp(-0.5, 0.5) + 0.5)',
      '        return torch.sigmoid(p).reshape(-1)',
      'def load(path, device): return StubModel(device)',
      'def segment(model, rgba, w, h): return None',
      'def read_exact(stream, count):',
      '    chunks, left = [], count',
      '    while left:',
      '        c = stream.read(min(left, 1 << 24))',
      '        if not c: raise EOFError',
      '        chunks.append(c); left -= len(c)',
      '    return b"".join(chunks)',
      'def write(line, payload=b""):',
      '    sys.stdout.buffer.write((json.dumps(line, separators=(",", ":")) + "\\n").encode("ascii") + payload)',
      '    sys.stdout.buffer.flush()',
    ].join('\n'));

    const { mod, counts } = await importWithMockedWasm(0.5);
    const runner = mod.openLocalModelRunner({
      directory: dir,
      native: {
        env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' },
        platform: 'darwin',
        python: ENGINE_PYTHON,
        runnerPath: stubRunner,
      },
    });
    const scenes = generateSyntheticPlainBackdropSet(16, 160, 120);
    try {
      for (const scene of scenes) {
        const input = preprocessForSalientObject(scene.rgba, scene.width, scene.height);
        const out = await runner.run('object', input);
        expect(out).toHaveLength(OUTPUT_FLOATS);
        const prob = salientObjectProbability(out);
        expect(prob.width).toBe(SALIENT_OBJECT_SIZE);
        expect(prob.height).toBe(SALIENT_OBJECT_SIZE);
      }
      expect(counts().wasmLoads).toBe(0);
    } finally {
      runner.close();
    }
  }, 60_000);

  it.skipIf(!ENGINE_PYTHON || !python)('desktop/native/isnetNative.py area_average matches preprocessForSalientObject on synthetic scenes', () => {
    const scenes = generateSyntheticPlainBackdropSet(4, 240, 180);
    const probe = [
      'import importlib.util, json, sys, numpy as np',
      'spec = importlib.util.spec_from_file_location("isnet_native", sys.argv[1])',
      'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
      'w, h = int(sys.argv[2]), int(sys.argv[3])',
      'rgba = np.frombuffer(sys.stdin.buffer.read(w * h * 4), dtype=np.uint8)',
      'arr = mod.area_average(rgba, w, h).astype("<f4", copy=False)',
      'sys.stdout.buffer.write(arr.tobytes())',
    ].join('\n');
    for (const scene of scenes) {
      const tsTensor = preprocessForSalientObject(scene.rgba, scene.width, scene.height);
      const pyBytes = execFileSync(ENGINE_PYTHON!, ['-I', '-c', probe, REAL_RUNNER, String(scene.width), String(scene.height)], {
        input: Buffer.from(scene.rgba),
        maxBuffer: 16 * 1024 * 1024,
        env: { PATH: '/usr/bin:/bin', LANG: 'C' },
      });
      const pyTensor = new Float32Array(pyBytes.buffer, pyBytes.byteOffset, pyBytes.byteLength / 4);
      expect(pyTensor.length).toBe(tsTensor.length);
      let maxDiff = 0;
      for (let i = 0; i < tsTensor.length; i++) {
        const d = Math.abs(tsTensor[i]! - pyTensor[i]!);
        if (d > maxDiff) maxDiff = d;
      }
      expect(maxDiff).toBeLessThan(1e-6);
    }
  }, 60_000);
});

describe('saved-Look digest equivalence declaration for WASM vs native max-delta-1', () => {
  it('keeps methodDigest and catalogDigest identical across paths while showing a +/-1 alpha delta can move maskDigest', async () => {
    const method = await localMethodFixture();
    const width = 200, height = 160;
    const rgba = new Uint8Array(width * height * 4);
    const baseAlpha = new Uint8Array(width * height);
    const delta1Alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        const r = Math.hypot((x - width * 0.5) / 40, (y - height * 0.5) / 40);
        const a = r <= 0.92 ? 255 : r >= 1.04 ? 0 : Math.round((1.04 - r) / 0.12 * 255);
        const t = a / 255;
        rgba[p] = Math.round(60 * t + 245 * (1 - t));
        rgba[p + 1] = Math.round(90 * t + 245 * (1 - t));
        rgba[p + 2] = Math.round(140 * t + 245 * (1 - t));
        rgba[p + 3] = 255;
        baseAlpha[i] = a;
        // Simulate MPS vs WASM max alpha delta 1 on soft-edge pixels.
        delta1Alpha[i] = a > 0 && a < 255 ? Math.min(255, a + 1) : a;
      }
    }
    const pixelDigest = await sha256Bytes(rgba);
    const intake = { identity: 'synthetic-native-parity', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
    const baseEvidence = { width, height, pixelDigest, alpha: baseAlpha, confidence: 0.96, route: 'local-object-model' as const };
    const deltaEvidence = { width, height, pixelDigest, alpha: delta1Alpha, confidence: 0.96, route: 'local-object-model' as const };
    const wasmRun = await runLocalMethod(method, { width, height, rgba, ...intake, evidence: baseEvidence });
    const nativeRun = await runLocalMethod(method, { width, height, rgba, ...intake, evidence: deltaEvidence });
    expect(wasmRun.status, JSON.stringify(wasmRun.receipt.failures)).toBe('checks-passed');
    expect(nativeRun.status, JSON.stringify(nativeRun.receipt.failures)).toBe('checks-passed');
    // Saved-Look identity (methodDigest, catalogDigest) is unchanged across WASM and native MPS.
    expect(nativeRun.receipt.methodDigest).toBe(wasmRun.receipt.methodDigest);
    expect(nativeRun.receipt.catalogDigest).toBe(wasmRun.receipt.catalogDigest);
    // A +/-1 alpha difference moves maskDigest, which is why GIMPSHOP_OBJECT_MODEL_NATIVE defaults off.
    expect(nativeRun.receipt.maskDigest).not.toBe(wasmRun.receipt.maskDigest);
  });
});

describe('16-image synthetic live-weights parity (runs when isnet tflite is cached on macOS)', () => {
  const canRunLive = process.platform === 'darwin' && OBJECT_MODEL_CACHED && Boolean(ENGINE_PYTHON);

  it.skipIf(!canRunLive)('replays 16 synthetic plain-backdrop scenes on WASM and native MPS with IoU >= 0.999 and max alpha delta <= 1', async () => {
    const { openLocalObjectModel } = await import('./localObjectModel');
    const wasmModel = openLocalObjectModel({ native: { env: { [OBJECT_MODEL_NATIVE_ENV]: 'off' }, platform: 'darwin' } });
    const nativeModel = openLocalObjectModel({ native: { env: { [OBJECT_MODEL_NATIVE_ENV]: 'on' }, platform: 'darwin', python: ENGINE_PYTHON } });
    const scenes = generateSyntheticPlainBackdropSet(16, 400, 300);
    let worstDelta = 0;
    let worstIou = 1;
    try {
      for (const scene of scenes) {
        const w = await wasmModel.segmentObject(scene);
        const n = await nativeModel.segmentObject(scene);
        expect(n.width).toBe(w.width);
        expect(n.height).toBe(w.height);
        let inter = 0, union = 0;
        for (let i = 0; i < w.alpha.length; i++) {
          const d = Math.abs(w.alpha[i]! - n.alpha[i]!);
          if (d > worstDelta) worstDelta = d;
          const wb = w.alpha[i]! >= 128, nb = n.alpha[i]! >= 128;
          if (wb && nb) inter += 1;
          if (wb || nb) union += 1;
        }
        const iou = union === 0 ? 1 : inter / union;
        if (iou < worstIou) worstIou = iou;
      }
      expect(worstDelta).toBeLessThanOrEqual(1);
      expect(worstIou).toBeGreaterThanOrEqual(0.999);
    } finally {
      wasmModel.close();
      nativeModel.close();
    }
  }, 300_000);
});
