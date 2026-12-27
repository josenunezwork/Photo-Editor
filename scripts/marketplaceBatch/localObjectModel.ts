// The on-device object model for command-line method runs: the same pinned LiteRT file the browser uses, cached once
// under ~/.cache/gimpshop/models/ and checked against its SHA-256 on every load, run on the same LiteRT WASM runtime
// by default. On macOS, setting `GIMPSHOP_OBJECT_MODEL_NATIVE=on` opts into the repository's read-only PyTorch MPS
// executor (`desktop/native/isnetNative.py`) wrapped over a float32 stdin/stdout bridge, falling back to LiteRT WASM
// whenever Python, torch, MPS, the runner or an inference call is unavailable or errors.
// The only network request is the first download of the model itself, which carries no photograph and no account.
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { endianness } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { LOCAL_SEGMENTATION_MODEL, createLocalSegmentationSelectionCandidate, preprocessRgba8ForLocalSegmentation, readLocalSegmentationSelectionCandidateAlpha8, softmaxSix } from '@/lib/automation/spatial/localSegmentation';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import {
  isNativeObjectModelEnabled, liteRtNodeThreads, loadLiteRtInNode, localModelCacheDirectory,
  resolveNativeObjectModelPython, resolveNativeObjectModelRunnerPath,
  type LiteRtNodeCompiledModel, type LiteRtNodeModule,
} from './liteRtNode';

export { localModelCacheDirectory };

export class LocalObjectModelCorruptError extends Error {
  constructor(message = 'The local object segmentation model failed its integrity check.') { super(message); this.name = 'LocalObjectModelCorruptError'; }
}

function digestOf(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }

export interface EnsureModelOptions {
  readonly directory?: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

/**
 * The model bytes, from the cache when they are intact, otherwise downloaded once from the pinned URL. A cached file
 * that fails its hash is deleted and fetched again; downloaded bytes that fail it are never written to the cache.
 */
export async function ensureSalientObjectModel(options: EnsureModelOptions = {}): Promise<Uint8Array> {
  const directory = options.directory ?? localModelCacheDirectory();
  const path = join(directory, SALIENT_OBJECT_MODEL.fileName);
  const intact = (bytes: Uint8Array) => bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength && digestOf(bytes) === SALIENT_OBJECT_MODEL.sha256;
  try {
    const cached = new Uint8Array(await readFile(path));
    if (intact(cached)) return cached;
    await rm(path, { force: true });
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const response = await (options.fetch ?? fetch)(SALIENT_OBJECT_MODEL.url, { method: 'GET', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', ...(options.signal ? { signal: options.signal } : {}) });
  if (!response.ok) throw new Error(`The local object segmentation model could not be downloaded (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!intact(bytes)) throw new LocalObjectModelCorruptError();
  await mkdir(directory, { recursive: true });
  const part = path + '.' + process.pid + '.part';
  await writeFile(part, bytes);
  await rename(part, path);
  return bytes;
}

/** The person model ships in the repository with the editor; its identity is the browser's own pinned descriptor. */
async function readPersonModel(): Promise<Uint8Array> {
  const path = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/models/selfie_multiclass_256x256.tflite');
  const bytes = new Uint8Array(await readFile(path));
  if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || digestOf(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) throw new LocalObjectModelCorruptError('The bundled person model failed its integrity check.');
  return bytes;
}

async function runOnce(module: LiteRtNodeModule, model: LiteRtNodeCompiledModel, input: Float32Array, shape: number[]): Promise<Float32Array> {
  const tensor = new module.Tensor(input, shape);
  let outputs: Awaited<ReturnType<LiteRtNodeCompiledModel['run']>> | null = null;
  try {
    outputs = await model.run(tensor);
    if (outputs.length !== 1) throw new Error('The local model returned an unexpected output count.');
    const values = await outputs[0]!.data();
    if (!(values instanceof Float32Array)) throw new Error('The local model returned an unexpected output type.');
    return values;
  } finally { outputs?.forEach(output => output.delete()); tensor.delete(); }
}

type Compiled = { module: LiteRtNodeModule; model: LiteRtNodeCompiledModel };
// The model bytes are copied into the runtime's memory by the compile; nothing here keeps the JS copy alive.
const compile = (bytes: () => Promise<Uint8Array>, threads: () => number) => async (): Promise<Compiled> => {
  const module = await loadLiteRtInNode();
  return { module, model: await module.loadAndCompile(await bytes(), { accelerator: 'wasm', cpuOptions: { numThreads: threads() } }) };
};

/** The two local models a command-line run uses: the object model (IS-Net) and the bundled person model. */
export type LocalModelName = 'object' | 'people';
/** Runs one preprocessed input through a local model and answers its raw output plane. */
export type LocalModelRun = (model: LocalModelName, input: Float32Array) => Promise<Float32Array>;

/** Minimal child-process contract for the native IS-Net runner; tests substitute an in-process fake. */
export interface NativeIsNetChildLike {
  readonly pid?: number;
  readonly stdin: {
    write(chunk: Uint8Array | string, callback?: (error?: Error | null) => void): boolean;
    end(): void;
    on(event: 'error', listener: (error: Error) => void): unknown;
  } | null;
  readonly stdout: { on(event: 'data', listener: (chunk: Buffer) => void): unknown } | null;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export type NativeIsNetSpawn = (
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
) => NativeIsNetChildLike;

export interface NativeObjectModelOptions {
  /** Override `process.env` (defaults to `process.env`). */
  readonly env?: NodeJS.ProcessEnv;
  /** Override `process.platform` (defaults to `process.platform`). */
  readonly platform?: NodeJS.Platform;
  /** Override the Python executable path (defaults to `resolveNativeObjectModelPython`). */
  readonly python?: string | null;
  /** Override the read-only `desktop/native/isnetNative.py` path. */
  readonly runnerPath?: string | null;
  /** Torch device passed to the bridge (defaults to `'mps'`). */
  readonly device?: 'mps' | 'cpu';
  /** Maximum ms to wait for child startup + warmup before falling back to WASM (default 30_000). */
  readonly startTimeoutMs?: number;
  /** Maximum ms to wait for one inference before falling back to WASM (default 30_000). */
  readonly requestTimeoutMs?: number;
  /** Test seam: substitute child spawn. */
  readonly spawn?: NativeIsNetSpawn;
  /** Optional observer invoked once when the native path falls back to LiteRT WASM. */
  readonly onFallback?: (reason: string) => void;
}

export interface LocalModelRunnerOptions extends EnsureModelOptions {
  readonly native?: NativeObjectModelOptions;
}

const NATIVE_START_TIMEOUT_MS = 30_000;
const NATIVE_REQUEST_TIMEOUT_MS = 30_000;
const NATIVE_STOP_GRACE_MS = 2_000;
const NATIVE_HEADER_LIMIT = 4096;
const NATIVE_CHILD_ENV = Object.freeze({ PATH: '/usr/bin:/bin', LANG: 'C' });
const HOLDOUT_PATH_RE = /held-?out|hold-?out/iu;
const DOUBLE_SIGMOID_CEILING = 1 / (1 + Math.exp(-1));

/**
 * CLI-side Python wrapper around the read-only `desktop/native/isnetNative.py`. Imports its `load`, `segment`,
 * `write`, `read_exact` and `Model.run` unchanged so the exact SHA-256/byte-length check and MPS operators run,
 * while accepting the CLI worker's preprocessed `[1, 3, 1024, 1024]` float32 tensor directly (no uint8 quantization)
 * and returning the raw `1024 * 1024` float32 output plane to `salientObjectProbability`.
 */
export const NATIVE_ISNET_BRIDGE_PY = [
  'import argparse, importlib.util, json, os, struct, sys',
  'import numpy as np',
  'import torch',
  'HEADER_LIMIT = 256',
  'def main():',
  '    p = argparse.ArgumentParser(add_help=False)',
  '    p.add_argument("--runner", required=True)',
  '    p.add_argument("--model", required=True)',
  '    p.add_argument("--device", default="mps", choices=["mps", "cpu"])',
  '    args = p.parse_args()',
  '    if not os.path.isabs(args.runner) or not os.path.isabs(args.model):',
  '        raise SystemExit(2)',
  '    if args.device == "mps" and not torch.backends.mps.is_available():',
  '        raise SystemExit(2)',
  '    spec = importlib.util.spec_from_file_location("isnet_native_runner", args.runner)',
  '    if spec is None or spec.loader is None:',
  '        raise SystemExit(2)',
  '    mod = importlib.util.module_from_spec(spec)',
  '    spec.loader.exec_module(mod)',
  '    try:',
  '        model = mod.load(args.model, torch.device(args.device))',
  '    except (OSError, ValueError, KeyError, IndexError, struct.error):',
  '        raise SystemExit(2)',
  '    mod.segment(model, np.full((8 * 8 * 4,), 128, dtype=np.uint8), 8, 8)',
  '    size = int(mod.SIZE)',
  '    expected_in = 3 * size * size * 4',
  '    expected_out = size * size',
  '    mod.write({"kind": "ready", "model": "isnet", "backend": args.device, "format": "f32", "size": size})',
  '    stdin = sys.stdin.buffer',
  '    while True:',
  '        header = stdin.readline(HEADER_LIMIT + 1)',
  '        if not header:',
  '            return',
  '        try:',
  '            req = json.loads(header)',
  '            rid = req["id"]',
  '            if set(req) != {"id", "format", "size"} or not isinstance(rid, int) or isinstance(rid, bool) or req["format"] != "f32" or req["size"] != size:',
  '                raise ValueError',
  '        except (ValueError, KeyError, TypeError):',
  '            raise SystemExit(3)',
  '        raw = mod.read_exact(stdin, expected_in)',
  '        try:',
  '            arr = np.array(np.frombuffer(raw, dtype="<f4").reshape(1, 3, size, size), copy=True)',
  '            x = torch.from_numpy(arr).to(model.device)',
  '            with torch.no_grad():',
  '                values = model.run(x).to("cpu").numpy().astype("<f4", copy=False)',
  '            if values.size != expected_out or not np.isfinite(values).all():',
  '                raise ValueError("output")',
  '        except (ValueError, RuntimeError):',
  '            mod.write({"id": rid, "ok": False, "code": "failed"})',
  '            continue',
  '        mod.write({"id": rid, "ok": True, "length": expected_out}, values.tobytes())',
  'if __name__ == "__main__":',
  '    try:',
  '        main()',
  '    except (EOFError, BrokenPipeError, KeyboardInterrupt):',
  '        pass',
].join('\n');

function isSafeAbsolutePath(value: string): boolean {
  return value.length > 0 && value.length <= 1024 && isAbsolute(value) && !value.includes('\0')
    && !HOLDOUT_PATH_RE.test(value) && normalize(value) === value;
}

function salientObjectOutputValid(values: Float32Array): boolean {
  if (values.length !== SALIENT_OBJECT_MODEL.size * SALIENT_OBJECT_MODEL.size) return false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v) || v < 0.4999 || v > DOUBLE_SIGMOID_CEILING + 1e-4) return false;
  }
  return true;
}

/** O(N) chunked byte queue so 4 MiB pipe replies do not trigger quadratic Buffer.concat copies. */
class ByteQueue {
  private chunks: Buffer[] = [];
  private offset = 0;
  private total = 0;

  get length(): number { return this.total; }

  push(chunk: Buffer): void {
    if (chunk.byteLength === 0) return;
    this.chunks.push(chunk);
    this.total += chunk.byteLength;
  }

  clear(): void {
    this.chunks = [];
    this.offset = 0;
    this.total = 0;
  }

  indexOfNewline(limit: number): number {
    let seen = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i]!;
      const start = i === 0 ? this.offset : 0;
      const available = chunk.byteLength - start;
      const span = Math.min(available, limit - seen);
      if (span <= 0) break;
      const at = chunk.indexOf(0x0a, start);
      if (at >= 0 && at - start < span) return seen + (at - start);
      seen += available;
      if (seen >= limit) break;
    }
    return -1;
  }

  private take(count: number): Buffer {
    if (count === 0) return Buffer.alloc(0);
    const first = this.chunks[0];
    if (first && first.byteLength - this.offset >= count) {
      const slice = first.subarray(this.offset, this.offset + count);
      this.offset += count;
      this.total -= count;
      if (this.offset === first.byteLength) { this.chunks.shift(); this.offset = 0; }
      return slice;
    }
    const out = Buffer.allocUnsafe(count);
    this.takeInto(out);
    return out;
  }

  takeInto(target: Uint8Array): void {
    let written = 0;
    while (written < target.byteLength) {
      const head = this.chunks[0]!;
      const avail = head.byteLength - this.offset;
      const take = Math.min(avail, target.byteLength - written);
      target.set(head.subarray(this.offset, this.offset + take), written);
      written += take;
      this.offset += take;
      this.total -= take;
      if (this.offset === head.byteLength) { this.chunks.shift(); this.offset = 0; }
    }
  }

  takeLine(newlineIndex: number): string {
    const line = this.take(newlineIndex).toString('utf8');
    this.take(1);
    return line;
  }
}

function defaultNativeSpawn(command: string, args: readonly string[], env: Readonly<Record<string, string>>): NativeIsNetChildLike {
  return nodeSpawn(command, [...args], { shell: false, stdio: ['pipe', 'pipe', 'ignore'], env: { ...env }, windowsHide: true }) as unknown as NativeIsNetChildLike;
}

/** One persistent Python child running `desktop/native/isnetNative.py` over the float32 stdin/stdout bridge. */
class NativeIsNetSession {
  private readonly child: NativeIsNetChildLike;
  private readonly queue = new ByteQueue();
  private ready = false;
  private closed = false;
  private nextId = 0;
  private expectFloats = null as number | null;
  private readyWaiter = null as { resolve(): void; reject(error: Error): void; timer: NodeJS.Timeout } | null;
  private active = null as { id: number; resolve(out: Float32Array): void; reject(error: Error): void; timer: NodeJS.Timeout } | null;
  private killTimer = null as NodeJS.Timeout | null;
  private readonly onParentExit: () => void;
  private readonly requestTimeoutMs: number;
  private readonly readyPromise: Promise<void>;

  constructor(params: {
    readonly python: string;
    readonly runnerPath: string;
    readonly modelPath: string;
    readonly device: 'mps' | 'cpu';
    readonly startTimeoutMs: number;
    readonly requestTimeoutMs: number;
    readonly spawn: NativeIsNetSpawn;
  }) {
    this.requestTimeoutMs = params.requestTimeoutMs;
    const args = ['-I', '-c', NATIVE_ISNET_BRIDGE_PY, '--runner', params.runnerPath, '--model', params.modelPath, '--device', params.device];
    this.child = params.spawn(params.python, args, NATIVE_CHILD_ENV);
    this.onParentExit = () => { try { this.child.kill('SIGTERM'); } catch { /* gone */ } };
    process.once('exit', this.onParentExit);
    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('native IS-Net startup timed out')), params.startTimeoutMs);
      timer.unref();
      this.readyWaiter = { resolve, reject, timer };
    });
    this.child.on('error', error => this.fail(new Error(`native IS-Net spawn error: ${error.message}`)));
    this.child.on('exit', (code, signal) => {
      this.clearKillTimer();
      process.removeListener('exit', this.onParentExit);
      this.fail(new Error(`native IS-Net exited (${signal ?? code ?? 'unknown'})`));
    });
    this.child.stdin?.on('error', error => this.fail(new Error(`native IS-Net stdin error: ${error.message}`)));
    this.child.stdout?.on('data', chunk => this.onData(chunk));
  }

  async run(input: Float32Array): Promise<Float32Array> {
    const size = SALIENT_OBJECT_MODEL.size;
    if (input.length !== 3 * size * size) throw new Error('Invalid input length for native IS-Net.');
    await this.readyPromise;
    if (this.closed || !this.child.stdin) throw new Error('native IS-Net is closed');
    if (this.active) throw new Error('native IS-Net accepts one request at a time');
    const id = ++this.nextId;
    return new Promise<Float32Array>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('native IS-Net request timed out')), this.requestTimeoutMs);
      timer.unref();
      this.active = { id, resolve, reject, timer };
      try {
        const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        this.child.stdin!.write(`${JSON.stringify({ id, format: 'f32', size })}\n`);
        this.child.stdin!.write(bytes);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    this.fail(new Error('native IS-Net closed'));
  }

  private clearKillTimer(): void {
    if (this.killTimer) { clearTimeout(this.killTimer); this.killTimer = null; }
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.queue.push(chunk);
    for (;;) {
      if (!this.ready) {
        const end = this.queue.indexOfNewline(NATIVE_HEADER_LIMIT + 1);
        if (end < 0) {
          if (this.queue.length > NATIVE_HEADER_LIMIT) this.fail(new Error('native IS-Net ready header too long'));
          return;
        }
        const line = this.queue.takeLine(end);
        let parsed: Record<string, unknown>;
        try {
          const value = JSON.parse(line) as unknown;
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object');
          parsed = value as Record<string, unknown>;
        } catch {
          this.fail(new Error('native IS-Net sent invalid ready header'));
          return;
        }
        if (parsed.kind !== 'ready' || parsed.model !== 'isnet' || parsed.format !== 'f32' || parsed.size !== SALIENT_OBJECT_MODEL.size) {
          this.fail(new Error('native IS-Net sent unexpected ready handshake'));
          return;
        }
        this.ready = true;
        const waiter = this.readyWaiter;
        this.readyWaiter = null;
        if (waiter) { clearTimeout(waiter.timer); waiter.resolve(); }
        continue;
      }
      const pending = this.active;
      if (!pending) {
        if (this.queue.length > 0) this.fail(new Error('native IS-Net sent unexpected output while idle'));
        return;
      }
      if (this.expectFloats === null) {
        const end = this.queue.indexOfNewline(NATIVE_HEADER_LIMIT + 1);
        if (end < 0) {
          if (this.queue.length > NATIVE_HEADER_LIMIT) this.fail(new Error('native IS-Net reply header too long'));
          return;
        }
        const line = this.queue.takeLine(end);
        let parsed: Record<string, unknown>;
        try {
          const value = JSON.parse(line) as unknown;
          if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object');
          parsed = value as Record<string, unknown>;
        } catch {
          this.fail(new Error('native IS-Net sent malformed reply header'));
          return;
        }
        if (parsed.id !== pending.id) { this.fail(new Error('native IS-Net reply id mismatch')); return; }
        if (parsed.ok === false) { this.fail(new Error(`native IS-Net reported failure (${String(parsed.code ?? 'failed')})`)); return; }
        const expected = SALIENT_OBJECT_MODEL.size * SALIENT_OBJECT_MODEL.size;
        if (parsed.ok !== true || parsed.length !== expected) { this.fail(new Error('native IS-Net sent unexpected reply length')); return; }
        this.expectFloats = expected;
        continue;
      }
      const needBytes = this.expectFloats * 4;
      if (this.queue.length < needBytes) return;
      const out = new Float32Array(this.expectFloats);
      this.queue.takeInto(new Uint8Array(out.buffer));
      this.expectFloats = null;
      if (!salientObjectOutputValid(out)) {
        this.fail(new Error('native IS-Net output outside valid probability range'));
        return;
      }
      this.active = null;
      clearTimeout(pending.timer);
      pending.resolve(out);
    }
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.queue.clear();
    this.expectFloats = null;
    process.removeListener('exit', this.onParentExit);
    const ready = this.readyWaiter;
    this.readyWaiter = null;
    if (ready) { clearTimeout(ready.timer); ready.reject(error); }
    const pending = this.active;
    this.active = null;
    if (pending) { clearTimeout(pending.timer); pending.reject(error); }
    try { this.child.stdin?.end(); } catch { /* already closed */ }
    try { this.child.kill('SIGTERM'); } catch { /* already gone */ }
    this.clearKillTimer();
    this.killTimer = setTimeout(() => {
      this.killTimer = null;
      try { this.child.kill('SIGKILL'); } catch { /* gone */ }
    }, NATIVE_STOP_GRACE_MS);
    this.killTimer.unref();
  }
}

/**
 * The local models, raw: a preprocessed input in, the model's output plane out. Each compiles on its first run: the
 * object model on the runtime's threads (`liteRtNodeThreadCount`), the person model, as before, on one. On macOS
 * when `GIMPSHOP_OBJECT_MODEL_NATIVE=on`, the object model runs first through `desktop/native/isnetNative.py` (PyTorch
 * MPS) without loading LiteRT WASM, and falls back to LiteRT WASM on any missing dependency or runtime error. The
 * caller runs one input at a time. A Method run's shared object-model child (`scripts/catalogue/sharedObjectModel.ts`)
 * serves its workers from one of these.
 */
export function openLocalModelRunner(options: LocalModelRunnerOptions = {}): { run: LocalModelRun; close(): void } {
  let object = null as Promise<Compiled> | null;
  let person = null as Promise<Compiled> | null;
  let nativeSession = null as NativeIsNetSession | null;
  const env = options.native?.env ?? process.env;
  const platform = options.native?.platform ?? process.platform;
  let nativeAllowed = isNativeObjectModelEnabled(env, platform);
  let fallbackLogged = false;
  let closed = false;

  const disableNative = (reason: string) => {
    nativeAllowed = false;
    nativeSession?.close();
    nativeSession = null;
    if (!fallbackLogged) {
      fallbackLogged = true;
      console.error(`Native IS-Net runner unavailable (${reason}); falling back to LiteRT WASM.`);
      options.native?.onFallback?.(reason);
    }
  };

  const directory = options.directory ?? localModelCacheDirectory(env);
  const ensureOptions = { ...options, directory };
  const objectReady = (prefetched?: Uint8Array | null) =>
    (object ??= compile(() => (prefetched ? Promise.resolve(prefetched) : ensureSalientObjectModel(ensureOptions)), liteRtNodeThreads)()
      .catch((error: unknown) => { object = null; throw error; }));
  const personReady = () => (person ??= compile(readPersonModel, () => 1)().catch((error: unknown) => { person = null; throw error; }));

  return {
    run: async (name, input) => {
      if (closed) throw new Error('The local object model runner is closed.');
      if (name === 'object') {
        let ensuredBytes = null as Uint8Array | null;
        if (nativeAllowed) {
          if (nativeSession) {
            try {
              return await nativeSession.run(input);
            } catch (error) {
              if (closed) throw error;
              disableNative((error instanceof Error ? error.message : String(error)).split('\n')[0] || 'unknown error');
            }
          } else {
            const modelPath = normalize(join(directory, SALIENT_OBJECT_MODEL.fileName));
            let resolved = null as { python: string; runnerPath: string } | null;
            try {
              if (endianness() !== 'LE') throw new Error('unsupported host endianness');
              const python = options.native && 'python' in options.native
                ? options.native.python ?? null
                : resolveNativeObjectModelPython(env, platform);
              if (!python || !isSafeAbsolutePath(python)) throw new Error('no configured Python');
              const runnerPath = options.native && 'runnerPath' in options.native
                ? options.native.runnerPath ?? null
                : resolveNativeObjectModelRunnerPath();
              if (!runnerPath || !isSafeAbsolutePath(runnerPath)) throw new Error('runner script missing');
              if (!options.native?.spawn) {
                if (!(await stat(python).then(info => info.isFile(), () => false))) throw new Error('Python executable missing');
                if (!(await stat(runnerPath).then(info => info.isFile(), () => false))) throw new Error('runner script missing');
              }
              if (!isSafeAbsolutePath(modelPath)) throw new Error('unsafe model path');
              resolved = { python, runnerPath };
            } catch (error) {
              if (closed) throw error;
              disableNative((error instanceof Error ? error.message : String(error)).split('\n')[0] || 'unknown error');
            }
            if (resolved) {
              let cachedRightSize = false;
              try {
                cachedRightSize = (await stat(modelPath)).size === SALIENT_OBJECT_MODEL.byteLength;
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
              }
              if (!cachedRightSize) ensuredBytes = await ensureSalientObjectModel(ensureOptions);
              if (closed) throw new Error('The local object model runner is closed.');
              try {
                nativeSession = new NativeIsNetSession({
                  python: resolved.python,
                  runnerPath: resolved.runnerPath,
                  modelPath,
                  device: options.native?.device ?? 'mps',
                  startTimeoutMs: options.native?.startTimeoutMs ?? NATIVE_START_TIMEOUT_MS,
                  requestTimeoutMs: options.native?.requestTimeoutMs ?? NATIVE_REQUEST_TIMEOUT_MS,
                  spawn: options.native?.spawn ?? defaultNativeSpawn,
                });
                return await nativeSession.run(input);
              } catch (error) {
                if (closed) throw error;
                disableNative((error instanceof Error ? error.message : String(error)).split('\n')[0] || 'unknown error');
              }
            }
          }
        }
        const { module, model } = await objectReady(ensuredBytes);
        const size = SALIENT_OBJECT_MODEL.size;
        return runOnce(module, model, input, [1, 3, size, size]);
      }
      const { module, model } = await personReady();
      return runOnce(module, model, input, [1, 256, 256, 3]);
    },
    close: () => {
      closed = true;
      nativeSession?.close();
      nativeSession = null;
      const pending = [object, person]; object = null; person = null;
      for (const compiled of pending) void compiled?.then(({ model }) => model.delete(), () => undefined);
    },
  };
}

export interface LocalObjectModelOptions extends LocalModelRunnerOptions {
  /**
   * Runs each model's preprocessed input somewhere else (a Method run's shared object-model child) and answers its
   * raw output. Without it this process compiles its own models. Preprocessing and everything computed from the
   * outputs (the probability plane, the person mask) happen here either way.
   */
  readonly runModel?: LocalModelRun;
}

/** The person model's own least confidence, and that of hair and skin together: lower, so a doubtful face or hand counts too. */
const PERSON = 0.55, BODY = 0.3;
/** Hair and bare skin as a share of the person the model found, from its raw answer: about none of a bag taken for clothes. */
function bodyShareOf(logits: Float32Array): number {
  let person = 0, body = 0;
  for (let offset = 0; offset < logits.length; offset += 6) {
    const [background, hair, bodySkin, faceSkin] = softmaxSix(logits, offset) as [number, number, number, number];
    if (1 - background >= PERSON) person += 1;
    if (hair + bodySkin + faceSkin >= BODY) body += 1;
  }
  return body / Math.max(1, person);
}

/**
 * Object and person models for one command-line run. Each loads on first use, so a batch whose photos all pass the
 * classical routes never downloads or compiles anything, and a batch that only needs the object model never
 * compiles the person model. The object model runs on the runtime's threads (`liteRtNodeThreadCount`); the person
 * model, as before, on one. Calls run one at a time on the shared runtime.
 */
export function openLocalObjectModel(options: LocalObjectModelOptions = {}): LocalObjectModelPorts & { close(): void } {
  const own = options.runModel ? null : openLocalModelRunner(options);
  const runModel = options.runModel ?? own!.run;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; };
  return {
    segmentObject: source => serial(async () => salientObjectProbability(await runModel('object', preprocessForSalientObject(source.rgba, source.width, source.height)))),
    segmentPeople: working => serial(async () => {
      const { input, preprocess } = preprocessRgba8ForLocalSegmentation(working.rgba, working.width, working.height);
      const logits = await runModel('people', input);
      const binding = { source: working, document: working, documentId: 'command-line', revision: 0, generation: 0, sourceDigest: await sha256Bytes(working.rgba), width: working.width, height: working.height };
      try {
        const candidate = await createLocalSegmentationSelectionCandidate({ binding, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits, rgba: working.rgba });
        return readLocalSegmentationSelectionCandidateAlpha8(candidate);
      } catch (error) {
        // An empty person mask is the ordinary answer for a product photograph, not a failure.
        if (error instanceof Error && /is empty/.test(error.message)) return null;
        throw error;
      }
    }),
    readBodyShare: working => serial(async () => bodyShareOf(await runModel('people', preprocessRgba8ForLocalSegmentation(working.rgba, working.width, working.height).input))),
    close: () => { own?.close(); },
  };
}
