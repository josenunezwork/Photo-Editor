import { isAscii } from 'node:buffer';
import { createHash } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { access, lstat, readFile, readdir } from 'node:fs/promises';
import { homedir, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { SAM31_CHECKPOINT_SHA256, SAM31_MAX_RESPONSE_BYTES, SAM31_MODEL_ID, SAM31_VERSION, isVerifiedSam31Source, parseSam31Request, parseSam31Response, type Sam31Encoder, type Sam31Request, type Sam31Source, type Sam31Response, type Sam31Status, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { LineBuffer } from './lineBuffer';
import { SamCleanupUncertainError } from './samCleanup';
import { currentWorkerRequestId, recordWorkerStage } from './requestReceipt';

const MUGGLED_SAM_TREE_SHA256 = 'd3e32dddf3a621756a3eae268da87e1d1a20d99923b73605dccd8bf85329cf79';
const MUGGLED_SAM31_BPE_SHA256 = '0a2832453002b600dbf349ffed3ac7ed43b404da059b9229f2138313f473839b';
const SCRIPT = resolve(import.meta.dirname, 'sam31Native.py');
const RESTART_DELAYS_MS = [1_000, 3_000, 8_000];
const HEALTHY_UPTIME_MS = 5 * 60_000;
export type Sam31Spawn = (command: string, args: readonly string[], options: Readonly<{ env: NodeJS.ProcessEnv }>) => ChildProcessWithoutNullStreams;
/** `sam31-coreml`: `auto` (default) encodes with the compiled Core ML model when one is set up; `off` always uses MPS. */
export type Sam31CoremlSetting = 'auto' | 'off';
export interface Sam31RunnerOptions {
  readonly python: string; readonly checkpoint: string; readonly codeRoot: string; readonly spawn?: Sam31Spawn; readonly verifyRuntime?: () => Promise<void>; readonly onChildStarted?: (pid: number) => void;
  /** The worker's `--sam31-coreml`; GIMPSHOP_SAM31_COREML overrides it, and without either the saved setting applies. */
  readonly coreml?: Sam31CoremlSetting;
  /** Defaults to SAM31_COREML_CACHE_ROOT. */
  readonly coremlCacheRoot?: string;
}

/** Where sam31CoremlConvert.py writes `<key>/{encoder.mlmodelc,manifest.json}` (regenerable, about 0.9 GB per key). */
export const SAM31_COREML_CACHE_ROOT = join(homedir(), 'Library', 'Caches', 'GIMPshop Web', 'sam31-coreml');

/** GIMPSHOP_SAM31_COREML wins, then the saved `sam31-coreml` engine setting, then `auto`; any other value means off. */
export function resolveSam31CoremlSetting(environment: NodeJS.ProcessEnv): Sam31CoremlSetting {
  const value = environment.GIMPSHOP_SAM31_COREML ?? savedEngineSettings(environment)['sam31-coreml'] ?? 'auto';
  return value === 'auto' ? 'auto' : 'off';
}

function savedEngineSettings(environment: NodeJS.ProcessEnv): Record<string, unknown> {
  // The same file engineSettings.ts reads; read synchronously and leniently here, because a run binds its encoder before
  // any child starts and an unreadable file only means "no saved choice".
  try {
    const value = JSON.parse(readFileSync(environment.GIMPSHOP_ENGINE_SETTINGS || join(homedir(), '.config', 'gimpshop', 'engine.json'), 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

/**
 * The cache root to hand the child, or null for MPS: a compiled model must exist for this checkpoint and OS, built by
 * the exact coremltools version installed beside `python` (a venv's `bin/python`). The child checks the manifest and
 * digest again and falls back to MPS on anything it cannot load.
 */
export function sam31CoremlCache(python: string, cacheRoot = SAM31_COREML_CACHE_ROOT, platform: NodeJS.Platform = process.platform, osRelease = release()): string | null {
  if (platform !== 'darwin') return null;
  const prefix = `sam31-${SAM31_CHECKPOINT_SHA256.slice(0, 16)}-ct`, suffix = `-darwin${osRelease.split('.')[0]}`;
  const venvLib = join(dirname(dirname(python)), 'lib');
  try {
    const sitePackages = readdirSync(venvLib).filter(name => /^python3\.\d+$/.test(name)).map(name => join(venvLib, name, 'site-packages'));
    for (const name of readdirSync(cacheRoot)) {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
      const version = name.slice(prefix.length, -suffix.length);
      if (!/^[0-9][0-9A-Za-z.+-]{0,40}$/.test(version) || !existsSync(join(cacheRoot, name, 'manifest.json')) || !existsSync(join(cacheRoot, name, 'encoder.mlmodelc'))) continue;
      if (sitePackages.some(path => existsSync(join(path, `coremltools-${version}.dist-info`)))) return cacheRoot;
    }
  } catch { return null; }
  return null;
}

/** The encoder a run started now would use, before any child starts: what a Method run binds into run.json. */
export function configuredSam31Encoder(environment: NodeJS.ProcessEnv = process.env, cacheRoot = SAM31_COREML_CACHE_ROOT): Sam31Encoder {
  const python = savedEngineSettings(environment)['sam31-python'];
  return resolveSam31CoremlSetting(environment) === 'auto' && typeof python === 'string' && python.startsWith('/') && sam31CoremlCache(python, cacheRoot) ? 'coreml-fp16' : 'mps';
}
interface Pending {
  readonly requests: readonly Sam31Request[];
  /** The same line with the full pixels, resent once if the child reports a cache miss for a sourceRef. */
  readonly fullLine: string;
  retried: boolean;
  readonly responses: Sam31Response[];
  resolve(value: readonly Sam31Response[]): void;
  reject(error: Error): void;
}
/** Replies still owed by the warm child for requests whose caller has already gone; they are read and dropped. */
interface Stale { remaining: number; readonly timer: NodeJS.Timeout; readonly done: Promise<void>; finish(): void }
interface Ready { resolve(): void; reject(error: Error): void }

/** Each replacement repeats qualification and waits for the previous child to exit. */
export class Sam31Runner {
  private readonly spawn: Sam31Spawn;
  private child: ChildProcessWithoutNullStreams | null = null;
  private exited: Promise<void> | null = null;
  private didExit = false;
  private readonly buffer = new LineBuffer();
  private stderrBytes = 0;
  private pending: Pending | null = null;
  private stale: Stale | null = null;
  private encodedSourceKey: string | null = null;
  /** The one source whose base64 length and sha256 were already checked; later requests carrying the same bytes skip both. */
  private verifiedSource: Sam31Source | null = null;
  private ready: Ready | null = null;
  private initialized: Promise<boolean> | null = null;
  private unavailable = false;
  private closed = false;
  private failureCount = 0;
  private nextRestartDelayMs: number | null = 0;
  private readyAt: number | null = null;
  private requestSequence = 0;
  private requestRecovery: (() => void) | undefined;
  private modelReady = false;
  private shutdown: Promise<void> | null = null;
  /** Set per child: whether it was handed the Core ML cache, and which encoder its ready line reported. */
  private coremlOffered = false;
  private childEncoder: Sam31Encoder | null = null;
  constructor(private readonly options: Sam31RunnerOptions) {
    if (![options.python, options.checkpoint, options.codeRoot].every(value => value.startsWith('/') && !value.includes('\0'))) throw new TypeError('SAM requires absolute trusted configuration paths.');
    this.spawn = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: spawnOptions.env }));
  }
  get failed(): boolean { return this.unavailable; }
  /** The serving child's encoder (null before the first ready line). */
  get encoder(): Sam31Encoder | null { return this.modelReady ? this.childEncoder : null; }
  /** Reads the last fixed child handshake without probing or taking cancellation authority. */
  snapshot(): Sam31Status {
    const ready = this.modelReady && !this.unavailable && !this.didExit && this.child !== null;
    return { version: SAM31_VERSION, state: ready ? 'ready' : 'unavailable', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: ready ? 'mps' : null, capabilities: ['interactive', 'text'] };
  }

  async status(_signal?: AbortSignal): Promise<Sam31Status> { return this.snapshot(); }

  childProcessId(): number | undefined { return this.child?.pid; }
  onRecoveryNeeded(request: () => void): void { this.requestRecovery = request; }

  /** Called only by the worker lifecycle while it holds the shared native permit. */
  async warmup(signal: AbortSignal): Promise<void> { await this.available(signal); }

  /** Once a warmup starts, finish under the native permit; changing photos must not kill the shared child. */
  async prewarmPhoto(source: Sam31Source, signal: AbortSignal, shutdownSignal = new AbortController().signal): Promise<void> {
    signal.throwIfAborted();
    const request: Sam31Request = { version: SAM31_VERSION, requestId: 'photo-warmup', source, mode: 'interactive', prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
    if (!parseSam31Request(request, { verifiedSource: this.verifiedSource })) throw new Error('sam31-invalid-source');
    this.verifySourceDigest(source, 'sam31-invalid-source');
    if (this.snapshot().state === 'ready' && this.encodedSourceKey === `${source.sha256}:${source.width}x${source.height}`) return;
    await this.segment(request, shutdownSignal);
  }

  /** Hashes the source once; a repeat of the last verified source (same bytes, size and digest) is accepted without hashing. */
  private verifySourceDigest(source: Sam31Source, failure: string): void {
    if (isVerifiedSam31Source(source, this.verifiedSource)) return;
    if (createHash('sha256').update(Buffer.from(source.rgbaBase64, 'base64')).digest('hex') !== source.sha256) throw new Error(failure);
    this.verifiedSource = source;
  }

  async segmentShared(value: Sam31Request, signal: AbortSignal, shutdownSignal: AbortSignal): Promise<Sam31Response> {
    const joined = AbortSignal.any([signal, shutdownSignal]);
    try {
      return await this.segment(value, joined);
    } catch (error) {
      if (!(error instanceof SamCleanupUncertainError)) joined.throwIfAborted();
      throw error;
    }
  }

  async segment(value: Sam31Request, signal: AbortSignal): Promise<Sam31Response> {
    return (await this.send([value], signal))[0]!;
  }

  async segmentTextBatch(values: readonly Sam31TextRequest[], signal: AbortSignal): Promise<readonly Sam31Response[]> {
    if (values.length < 1 || values.length > 24) throw new Error('sam31-invalid-request');
    return this.send(values, signal);
  }

  private async send(values: readonly Sam31Request[], signal: AbortSignal): Promise<readonly Sam31Response[]> {
    const first = parseSam31Request(values[0], { verifiedSource: this.verifiedSource });
    if (!first) throw new Error('sam31-invalid-request');
    const source = first.source;
    const requests = [first];
    for (const value of values.slice(1)) {
      if (value.source !== values[0]!.source || value.mode !== 'text' || first.mode !== 'text') throw new Error('sam31-invalid-request');
      const parsed = parseSam31Request(value, { verifiedSource: this.verifiedSource });
      if (!parsed || requests.some(request => request.requestId === parsed.requestId)) throw new Error('sam31-invalid-request');
      requests.push(parsed);
    }
    this.verifySourceDigest(source, 'sam31-source-digest');
    const correlationId = currentWorkerRequestId();
    const wireRequests = correlationId
      ? requests.map(request => ({ ...request, requestId: `${correlationId}-${++this.requestSequence}` }))
      : requests;
    const encode = (wireSource: unknown): string => JSON.stringify(wireRequests.length === 1 ? { ...wireRequests[0]!, source: wireSource } : {
      mode: 'text-batch', source: wireSource,
      prompts: wireRequests.map(request => {
        if (request.mode !== 'text') throw new Error('sam31-invalid-request');
        return { requestId: request.requestId, text: request.text };
      }),
    }) + '\n';
    if (wireRequests.length > 1 && wireRequests.some(request => request.mode !== 'text')) throw new Error('sam31-invalid-request');
    if (!(await this.available(signal)) || !this.child) throw new Error('sam31-unavailable');
    // A cancelled request leaves the warm child finishing its answer; wait for it instead of killing the model.
    if (this.stale) await this.stale.done;
    if (!this.child || this.pending || this.unavailable) throw new Error('sam31-unavailable');
    if (signal.aborted) throw new Error('sam31-cancelled');
    const key = `${source.sha256}:${source.width}x${source.height}`;
    const fullLine = encode(source);
    const line = this.encodedSourceKey === key ? encode({ sourceRef: { sha256: source.sha256, width: source.width, height: source.height } }) : fullLine;
    const responses = await new Promise<readonly Sam31Response[]>((resolveResult, rejectResult) => {
      const cancel = () => this.cancelRequest();
      const timer = setTimeout(() => this.fail(new Error('sam31-timeout')), 90_000);
      const clear = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); };
      signal.addEventListener('abort', cancel, { once: true });
      this.pending = {
        requests: wireRequests,
        fullLine,
        retried: line === fullLine,
        responses: [],
        resolve: result => { clear(); resolveResult(result); },
        reject: error => { clear(); rejectResult(error); },
      };
      const child = this.child!;
      child.stdin.write(line, error => {
        if (error && child === this.child) this.fail(new Error('sam31-input-failed'));
      });
    });
    recordWorkerStage('sam-encode', responses.reduce((total, response) => total + response.elapsedMs.encode, 0));
    recordWorkerStage('sam-decode', responses.reduce((total, response) => total + response.elapsedMs.decode, 0));
    return correlationId ? responses.map((response, index) => ({ ...response, requestId: requests[index]!.requestId })) : responses;
  }
  async close(): Promise<void> {
    this.closed = true;
    await this.stop(new Error('sam31-closed'), 'requested');
  }
  private async available(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) throw new Error('sam31-cancelled');
    const cancel = () => this.cancelRequest();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (this.unavailable) {
        const stopped = this.shutdown;
        await stopped;
        if (signal.aborted) throw new Error('sam31-cancelled');
        const backoff = this.nextRestartDelayMs;
        if (this.closed || backoff === null) return false;
        if (this.shutdown === stopped) {
          // Initialization may still be returning from verification. It must see the old
          // generation as unavailable before a new generation can clear that state.
          await this.initialized;
          if (this.closed || signal.aborted) return false;
          if (this.shutdown === stopped) {
            this.unavailable = false;
            this.shutdown = null;
            this.didExit = false;
            this.stderrBytes = 0;
            this.initialized = this.initialize(backoff, signal);
          }
        }
      }
      this.initialized ??= this.initialize();
      const result = await this.initialized;
      if (this.shutdown) await this.shutdown;
      if (signal.aborted) throw new Error('sam31-cancelled');
      return result && !this.unavailable;
    } finally { signal.removeEventListener('abort', cancel); }
  }
  private async initialize(backoffMs = 0, signal?: AbortSignal): Promise<boolean> {
    try {
      if (backoffMs) await delay(backoffMs, undefined, { signal });
      if (this.unavailable || this.closed) return false;
      await (this.options.verifyRuntime ? this.options.verifyRuntime() : this.verifyRuntime());
      if (this.unavailable) return false;
      const coremlCache = (process.env.GIMPSHOP_SAM31_COREML === undefined ? this.options.coreml ?? resolveSam31CoremlSetting(process.env) : resolveSam31CoremlSetting(process.env)) === 'auto' ? sam31CoremlCache(this.options.python, this.options.coremlCacheRoot) : null;
      this.coremlOffered = coremlCache !== null; this.childEncoder = null;
      const child = this.spawn(this.options.python, ['-I', SCRIPT, '--checkpoint', this.options.checkpoint, '--code-root', this.options.codeRoot, ...(coremlCache ? ['--coreml-cache', coremlCache] : [])], { env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
      this.child = child;
      this.exited = new Promise<void>(resolveExit => child.once('close', () => { this.didExit = true; resolveExit(); this.fail(new Error('sam31-child-closed')); }));
      child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
      child.stderr.on('data', (chunk: Buffer) => { this.stderrBytes += chunk.byteLength; if (this.stderrBytes > 64 * 1024) this.fail(new Error('sam31-diagnostics-too-large')); });
      child.once('error', () => this.fail(new Error('sam31-child-failed')));
      child.stdin.on('error', () => this.fail(new Error('sam31-input-failed')));
      if (child.pid !== undefined) this.options.onChildStarted?.(child.pid);
      await new Promise<void>((resolveReady, rejectReady) => {
        const timer = setTimeout(() => this.fail(new Error('sam31-startup-timeout')), 90_000);
        this.ready = { resolve: () => { clearTimeout(timer); resolveReady(); }, reject: error => { clearTimeout(timer); rejectReady(error); } };
      });
      this.modelReady = !this.unavailable;
      if (this.modelReady) {
        this.readyAt = performance.now();
        this.nextRestartDelayMs = 0;
      }
      return this.modelReady;
    } catch { await this.stop(new Error('sam31-startup-failed')); return false; }
  }
  private async verifyRuntime(): Promise<void> {
    await Promise.all([access(this.options.python), access(this.options.checkpoint), access(this.options.codeRoot), access(SCRIPT)]);
    // The 3.3 GiB checkpoint is hashed once, by sam31Native.py immediately before it loads the weights; a mismatch
    // exits the child before the ready line, so it can never serve a request.
    const vocabulary = resolve(this.options.codeRoot, 'muggled_sam', 'v3p1_sam', 'resources', 'samv3_bpe_vocab_table.txt.lzma');
    const vocabularyStat = await lstat(vocabulary);
    if (vocabularyStat.isSymbolicLink() || !vocabularyStat.isFile() || await this.fileDigest(vocabulary) !== MUGGLED_SAM31_BPE_SHA256 || await this.codeDigest() !== MUGGLED_SAM_TREE_SHA256) throw new Error('untrusted-sam31');
  }
  private async fileDigest(path: string): Promise<string> {
    const hash = createHash('sha256');
    await new Promise<void>((resolveDigest, rejectDigest) => {
      const stream = createReadStream(path);
      stream.on('data', chunk => hash.update(chunk));
      stream.once('end', resolveDigest); stream.once('error', rejectDigest);
    });
    return hash.digest('hex');
  }
  private async codeDigest(): Promise<string> {
    const root = resolve(this.options.codeRoot, 'muggled_sam'); const paths: string[] = [];
    const visit = async (directory: string): Promise<void> => { for (const entry of await readdir(directory, { withFileTypes: true })) { const path = resolve(directory, entry.name); if (entry.isSymbolicLink()) throw new Error('untrusted-sam31-link'); if (entry.isDirectory() && entry.name !== '__pycache__') await visit(path); else if (entry.isFile() && entry.name.endsWith('.py')) paths.push(path); } };
    await visit(root); const hash = createHash('sha256'); for (const path of paths.sort()) { hash.update(path.slice(root.length + 1).replaceAll('\\', '/')); hash.update('\0'); hash.update(await readFile(path)); hash.update('\0'); } return hash.digest('hex');
  }
  private receive(chunk: Buffer): void {
    if (this.unavailable) return;
    if (!isAscii(chunk) || this.buffer.length + chunk.byteLength > (this.ready ? 1024 : SAM31_MAX_RESPONSE_BYTES)) { this.fail(new Error('sam31-output-too-large')); return; }
    this.buffer.push(chunk); let raw: string | null;
    while ((raw = this.buffer.next()) !== null && !this.unavailable) {
      let value: unknown;
      try { value = JSON.parse(raw) as unknown; } catch { this.fail(new Error('sam31-invalid-output')); return; }
      if (this.ready) {
        // The child names its encoder; Core ML only when this runner offered the compiled model. A line without one is MPS.
        const encoder = typeof value === 'object' && value !== null ? (value as { encoder?: unknown }).encoder : undefined;
        const expected = { kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', ...(encoder === undefined ? {} : { encoder }), capabilities: ['interactive', 'text'] };
        if (JSON.stringify(value) !== JSON.stringify(expected) || !(encoder === undefined || encoder === 'mps' || (encoder === 'coreml-fp16' && this.coremlOffered))) { this.fail(new Error('sam31-child-not-ready')); return; }
        this.childEncoder = encoder === 'coreml-fp16' ? 'coreml-fp16' : 'mps';
        const ready = this.ready; this.ready = null; ready.resolve(); continue;
      }
      if (this.stale) { this.consumeStale(value); continue; }
      if (typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'cache-miss') {
        const missed = this.pending;
        if (!missed || missed.retried || missed.responses.length > 0) { this.fail(new Error('sam31-invalid-output')); return; }
        missed.retried = true; this.encodedSourceKey = null;
        const child = this.child;
        child?.stdin.write(missed.fullLine, error => { if (error && child === this.child) this.fail(new Error('sam31-input-failed')); });
        continue;
      }
      const parsed = parseSam31Response(value);
      const pending = this.pending;
      const request = pending?.requests[pending.responses.length];
      if (!parsed || !pending || !request || parsed.requestId !== request.requestId || parsed.sourceSha256 !== request.source.sha256 || parsed.width !== request.source.width || parsed.height !== request.source.height || parsed.mode !== request.mode || ((parsed.encoder ?? 'mps') === 'coreml-fp16' && this.childEncoder !== 'coreml-fp16')) { this.fail(new Error('sam31-invalid-output')); return; }
      // A Core ML predict failure moves the child to MPS for the rest of its life (one stderr line); never back.
      if ((parsed.encoder ?? 'mps') === 'mps') this.childEncoder = 'mps';
      pending.responses.push(parsed);
      if (pending.responses.length === pending.requests.length) {
        this.encodedSourceKey = `${request.source.sha256}:${request.source.width}x${request.source.height}`;
        this.pending = null;
        pending.resolve(pending.responses);
      }
    }
  }
  /** Reads one reply the cancelled request still owes; a cache-miss line answers a whole line. */
  private consumeStale(value: unknown): void {
    const stale = this.stale!;
    stale.remaining = typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'cache-miss' ? 0 : stale.remaining - 1;
    if (stale.remaining <= 0) { clearTimeout(stale.timer); this.stale = null; stale.finish(); }
  }
  /** A cancelled request detaches its caller and keeps the warm model resident; only a child that is not serving is stopped. */
  private cancelRequest(): void {
    if (!this.modelReady || this.unavailable || !this.child || this.didExit) {
      if (!this.modelReady) void this.stop(new Error('sam31-cancelled'), 'requested').catch(() => undefined);
      return;
    }
    const pending = this.pending;
    if (!pending) return;
    this.pending = null; this.encodedSourceKey = null;
    let finish!: () => void;
    const done = new Promise<void>(resolveDone => { finish = resolveDone; });
    // The child answers a cancelled request within seconds; one that never does is replaced like any hung child.
    const timer = setTimeout(() => this.fail(new Error('sam31-timeout')), 90_000);
    this.stale = { remaining: pending.requests.length - pending.responses.length, timer, done, finish };
    pending.reject(new Error('sam31-cancelled'));
  }
  private fail(error: Error): void { void this.stop(error).catch(() => undefined); }
  private stop(error: Error, cause: 'failure' | 'requested' = 'failure'): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.unavailable = true;
    if (this.readyAt !== null && performance.now() - this.readyAt >= HEALTHY_UPTIME_MS) this.failureCount = 0;
    // A cancelled startup preserves any backoff already owed to an earlier failure.
    if (cause === 'failure') this.nextRestartDelayMs = RESTART_DELAYS_MS[this.failureCount++] ?? null;
    this.readyAt = null;
    this.modelReady = false;
    this.encodedSourceKey = null; this.verifiedSource = null;
    const child = this.child; const pending = this.pending; const ready = this.ready;
    this.pending = null; this.ready = null; this.buffer.clear();
    if (this.stale) { clearTimeout(this.stale.timer); this.stale.finish(); this.stale = null; }
    ready?.reject(error);
    this.shutdown = Promise.resolve().then(async () => {
      let failure = error;
      try {
        if (child && !this.didExit) {
          if (!child.killed) child.kill('SIGKILL');
          await new Promise<void>((resolveExit, rejectExit) => { const timer = setTimeout(() => rejectExit(new SamCleanupUncertainError()), 5000); void this.exited!.then(() => { clearTimeout(timer); resolveExit(); }); });
        }
      } catch (cleanupError) { failure = cleanupError instanceof Error ? cleanupError : new Error('sam31-child-cleanup-uncertain'); throw failure; }
      finally { this.child = null; pending?.reject(failure); }
    });
    void this.shutdown.then(() => {
      if (!this.closed && this.nextRestartDelayMs !== null) this.requestRecovery?.();
    }, () => undefined);
    return this.shutdown;
  }
}
