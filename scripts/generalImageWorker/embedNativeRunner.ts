import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Frozen DINOv2 ViT-S/14 patch tokens from a warm local Python child (embedNative.py), for offline measures such as
 * the background departure E (scripts/engine-eval/backgroundDeparture.ts). Same contract and lifecycle as the native
 * LaMa runner (lamaNativeRunner.ts): NDJSON over stdio, a ready line naming the pinned weights, one request at a
 * time, timeouts, a restart back-off, `python -I` with a minimal environment and absolute paths only. Nothing in the
 * engine calls it yet.
 */
export const EMBED_NATIVE_VERSION = 'embed-native-v1';
export const EMBED_NATIVE_MODEL_ID = 'dinov2-vits14-lvd142m-v1';
/** sha256 of timm's `vit_small_patch14_dinov2.lvd142m` model.safetensors (Apache-2.0); the child refuses any other file before loading. */
export const EMBED_NATIVE_WEIGHTS_SHA256 = '04d27f3400d059fc0cfd7d17dd1909a75bf3ea8fb3eeb48b97cb99e57ee20081';
const SCRIPT = resolve(import.meta.dirname, 'embedNative.py');
const STARTUP_TIMEOUT_MS = 120_000;
const REQUEST_TIMEOUT_MS = 60_000;
const RESTART_DELAYS_MS = [1_000, 3_000, 8_000];
const HEALTHY_UPTIME_MS = 5 * 60_000;
const MAX_LINE_BYTES = 96 * 1024 * 1024;
const MAX_CROP_SIDE = 4096;
const BACKENDS = new Set(['mps', 'cpu']);

export type EmbedTokensResult =
  | Readonly<{ kind: 'tokens'; grid: number; dim: number; tokens: Float32Array; elapsedMs: number }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>;

export type EmbedNativeSpawn = (command: string, args: readonly string[], options: Readonly<{ env: NodeJS.ProcessEnv }>) => ChildProcessWithoutNullStreams;
export interface EmbedNativeRunnerOptions {
  /** Absolute path of a Python with torch, timm, safetensors and Pillow. */
  readonly python: string;
  /** Absolute path of the pinned model.safetensors. */
  readonly weights: string;
  readonly spawn?: EmbedNativeSpawn;
  readonly verifyRuntime?: () => Promise<void>;
  readonly onChildStarted?: (pid: number) => void;
  readonly requestTimeoutMs?: number;
  readonly restartDelaysMs?: readonly number[];
}

export interface EmbedNativeStats {
  readonly state: 'idle' | 'starting' | 'ready' | 'backoff' | 'unavailable';
  readonly backend: string | null;
  readonly embedded: number;
  readonly refused: number;
  readonly failures: number;
  readonly embedMs: number;
  /** Time from spawn to the ready line of the last child that became ready. */
  readonly startMs: number | null;
  readonly peakRssBytes: number | null;
}

interface Pending { readonly id: string; resolve(value: EmbedTokensResult): void }

/**
 * One warm child, one crop at a time. A failure makes the runner unavailable for a back-off (1 s, 3 s, 8 s by default);
 * the next request after it starts a new child. The fourth failure in a row, with no five healthy minutes between,
 * ends it for good, as does a ready line naming other weights, model or version.
 */
export class EmbedNativeRunner {
  private readonly spawn: EmbedNativeSpawn;
  private readonly requestTimeoutMs: number;
  private readonly restartDelaysMs: readonly number[];
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<boolean> | null = null;
  private ready: ((ok: boolean) => void) | null = null;
  private unavailable = false;
  private permanent = false;
  private closed = false;
  private failureCount = 0;
  private readyAt: number | null = null;
  private restartAt = 0;
  private isReady = false;
  private readonly staleIds = new Set<string>();
  private buffer = '';
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private sequence = 0;
  private embedded = 0;
  private refused = 0;
  private failures = 0;
  private embedMs = 0;
  private startMs: number | null = null;
  private backend: string | null = null;
  private peakRssBytes: number | null = null;
  private lastFailure: string | null = null;

  constructor(private readonly options: EmbedNativeRunnerOptions) {
    if (![options.python, options.weights].every(value => value.startsWith('/') && !value.includes('\0'))) throw new TypeError('The embedding child requires absolute trusted configuration paths.');
    this.spawn = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: spawnOptions.env }));
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.restartDelaysMs = options.restartDelaysMs ?? RESTART_DELAYS_MS;
  }

  stats(): EmbedNativeStats {
    const state = this.permanent ? 'unavailable' : this.unavailable ? 'backoff' : this.isReady ? 'ready' : this.starting ? 'starting' : 'idle';
    return { state, backend: this.backend, embedded: this.embedded, refused: this.refused, failures: this.failures,
      embedMs: Math.round(this.embedMs), startMs: this.startMs, peakRssBytes: this.peakRssBytes };
  }

  /** Why the runner last failed (for a CLI's error message); null when it has not. */
  failureReason(): string | null { return this.lastFailure; }

  /** Loads the model ahead of the first request; never throws. True when the child is ready. */
  warmup(): Promise<boolean> { return this.start(); }

  /** Tokens of one RGB crop (width*height*3 bytes) after `block` transformer blocks. */
  async embed(rgb: Uint8Array, width: number, height: number, block: number, signal?: AbortSignal): Promise<EmbedTokensResult> {
    if (![width, height, block].every(Number.isInteger) || width <= 0 || height <= 0 || width > MAX_CROP_SIDE || height > MAX_CROP_SIDE
      || block < 1 || rgb.length !== width * height * 3) return { kind: 'refused', reason: 'Invalid embedding request.' };
    if (signal?.aborted) return { kind: 'unavailable', reason: 'Embedding cancelled.' };
    const run = this.queue.then(() => this.runRequest(rgb, width, height, block, signal));
    this.queue = run.catch(() => undefined);
    if (!signal) return run;
    return Promise.race([run, new Promise<EmbedTokensResult>(resolveAbort => {
      const abort = () => resolveAbort({ kind: 'unavailable', reason: 'Embedding cancelled.' });
      signal.addEventListener('abort', abort, { once: true });
      void run.then(() => signal.removeEventListener('abort', abort), () => signal.removeEventListener('abort', abort));
    })]);
  }

  private async runRequest(rgb: Uint8Array, width: number, height: number, block: number, signal?: AbortSignal): Promise<EmbedTokensResult> {
    if (signal?.aborted) return { kind: 'unavailable', reason: 'Embedding cancelled.' };
    if (!await this.start() || !this.child) return { kind: 'unavailable', reason: 'The embedding child is unavailable.' };
    if (signal?.aborted) return { kind: 'unavailable', reason: 'Embedding cancelled.' };
    const id = `e${++this.sequence}`;
    const line = JSON.stringify({ id, width, height, block, rgbBase64: Buffer.from(rgb).toString('base64') }) + '\n';
    const result = await new Promise<EmbedTokensResult>(resolveRequest => {
      const abort = () => {
        if (this.pending?.id !== id) return;
        this.pending = null; this.staleIds.add(id);
        clearTimeout(timer); resolveRequest({ kind: 'unavailable', reason: 'Embedding cancelled.' });
      };
      const timer = setTimeout(() => this.fail('timeout'), this.requestTimeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      this.pending = { id, resolve: value => { clearTimeout(timer); signal?.removeEventListener('abort', abort); resolveRequest(value); } };
      this.child!.stdin.write(line, error => { if (error) this.fail('input-failed'); });
    });
    if (result.kind === 'tokens') { this.embedded++; this.embedMs += result.elapsedMs; }
    else if (result.kind === 'refused') this.refused++;
    return result;
  }

  private start(): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    if (this.unavailable) {
      if (this.permanent || Date.now() < this.restartAt) return Promise.resolve(false);
      this.unavailable = false; this.starting = null;
    }
    this.starting ??= (async () => {
      try {
        await (this.options.verifyRuntime ? this.options.verifyRuntime() : Promise.all([access(this.options.python), access(this.options.weights), access(SCRIPT)]));
        if (this.closed || this.unavailable) return false;
        const spawnedAt = Date.now();
        const child = this.spawn(this.options.python, ['-I', SCRIPT, '--weights', this.options.weights], { env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
        this.child = child;
        const current = () => this.child === child;
        child.stdout.on('data', (chunk: Buffer) => { if (current()) this.receive(chunk); });
        child.stderr.resume();
        child.once('close', () => { if (current()) this.fail('child-closed'); });
        child.once('error', () => { if (current()) this.fail('child-failed'); });
        child.stdin.on('error', () => { if (current()) this.fail('input-failed'); });
        if (child.pid !== undefined) this.options.onChildStarted?.(child.pid);
        const ok = await new Promise<boolean>(resolveReady => {
          const timer = setTimeout(() => this.fail('startup-timeout'), STARTUP_TIMEOUT_MS);
          this.ready = value => { clearTimeout(timer); resolveReady(value); };
        });
        this.isReady = ok && !this.unavailable;
        if (this.isReady) { this.readyAt = Date.now(); this.startMs = this.readyAt - spawnedAt; }
        return this.isReady;
      } catch {
        this.fail('startup-failed');
        return false;
      }
    })();
    return this.starting;
  }

  private receive(chunk: Buffer): void {
    if (this.unavailable) return;
    if (this.buffer.length + chunk.byteLength > MAX_LINE_BYTES) { this.fail('output-too-large'); return; }
    this.buffer += chunk.toString('latin1');
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0 && !this.unavailable) {
      const raw = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
      let value: Record<string, unknown>;
      try { value = JSON.parse(raw) as Record<string, unknown>; } catch { this.fail('invalid-output'); return; }
      if (this.ready) {
        const ok = value.kind === 'ready' && value.version === EMBED_NATIVE_VERSION && value.modelId === EMBED_NATIVE_MODEL_ID
          && value.weightsSha256 === EMBED_NATIVE_WEIGHTS_SHA256 && typeof value.backend === 'string' && BACKENDS.has(value.backend);
        // Other weights, model or backend (or the child's own digest refusal): a restart cannot fix it.
        if (!ok) { this.fail(value.kind === 'failed' && typeof value.reason === 'string' ? value.reason.slice(0, 80) : 'not-ready', false); return; }
        this.backend = value.backend as string;
        const ready = this.ready; this.ready = null; ready(true); continue;
      }
      if (typeof value.id === 'string' && this.staleIds.delete(value.id)) continue;
      const pending = this.pending;
      if (!pending || value.id !== pending.id) { this.fail('invalid-output'); return; }
      this.pending = null;
      if (typeof value.peakRssBytes === 'number') this.peakRssBytes = Math.max(this.peakRssBytes ?? 0, value.peakRssBytes);
      if (value.kind === 'refused') { pending.resolve({ kind: 'refused', reason: typeof value.reason === 'string' ? value.reason.slice(0, 200) : 'refused' }); continue; }
      pending.resolve(decodeTokens(value));
    }
  }

  private fail(reason: string, counted = true): void {
    if (this.unavailable) return;
    this.unavailable = true;
    this.isReady = false;
    this.lastFailure = reason;
    this.buffer = ''; this.staleIds.clear();
    if (counted) {
      this.failures++;
      if (this.readyAt !== null && Date.now() - this.readyAt >= HEALTHY_UPTIME_MS) this.failureCount = 0;
      const delayMs = this.restartDelaysMs[this.failureCount++];
      if (delayMs === undefined) this.permanent = true; else this.restartAt = Date.now() + delayMs;
    } else this.permanent = true;
    this.readyAt = null;
    const ready = this.ready; this.ready = null; ready?.(false);
    const pending = this.pending; this.pending = null;
    pending?.resolve({ kind: 'unavailable', reason: `Embedding child ${reason}.` });
    const child = this.child; this.child = null;
    if (child && child.exitCode === null && !child.killed) child.kill('SIGKILL');
  }

  /** Ends the child and returns once a start in flight has settled, so no child is alive after it. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const child = this.child;
    const starting = this.starting;
    const failure = this.lastFailure;
    this.fail('closed', false);
    this.lastFailure = failure;
    this.permanent = true;
    if (starting) await starting.catch(() => false);
    if (child && child.exitCode === null) await new Promise<void>(resolveExit => {
      const timer = setTimeout(resolveExit, 5000); timer.unref();
      child.once('close', () => { clearTimeout(timer); resolveExit(); });
    });
  }
}

function decodeTokens(value: Record<string, unknown>): EmbedTokensResult {
  const { grid, dim, tokensBase64 } = value;
  if (value.kind !== 'tokens' || !Number.isInteger(grid) || !Number.isInteger(dim) || typeof tokensBase64 !== 'string'
    || (grid as number) <= 0 || (dim as number) <= 0) return { kind: 'unavailable', reason: 'The embedding child returned no tokens.' };
  const bytes = Buffer.from(tokensBase64, 'base64');
  const count = (grid as number) * (grid as number) * (dim as number);
  if (bytes.byteLength !== count * 4) return { kind: 'unavailable', reason: 'The embedding child returned a token grid of the wrong size.' };
  // Copy into an aligned buffer and read little-endian explicitly.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tokens = new Float32Array(count);
  for (let k = 0; k < count; k++) tokens[k] = view.getFloat32(k * 4, true);
  return { kind: 'tokens', grid: grid as number, dim: dim as number, tokens, elapsedMs: typeof value.elapsedMs === 'number' ? value.elapsedMs : 0 };
}
