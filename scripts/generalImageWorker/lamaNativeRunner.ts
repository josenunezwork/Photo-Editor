import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Big LaMa on Apple Silicon (MPS) in a warm local child, used by the inpaint:lama Source instead of a Docker tile
 * when it is configured and ready. Same pinned weights as the sandbox image (Dockerfile.lama), same crop geometry
 * (the child imports runtime/general-image-worker/lama_region.py); any failure falls back to the Docker tile.
 */
export const LAMA_NATIVE_VERSION = 'lama-native-v1';
export const LAMA_NATIVE_MODEL_ID = 'big-lama-local-v1';
/** The sha256 Dockerfile.lama pins for big-lama.safetensors; the child refuses any other file before loading. */
export const LAMA_NATIVE_WEIGHTS_SHA256 = '326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec';
const SCRIPT = resolve(import.meta.dirname, 'lamaNative.py');
const REGION_ROOT = resolve(import.meta.dirname, '..', '..', 'runtime', 'general-image-worker');
const STARTUP_TIMEOUT_MS = 120_000;
const TILE_TIMEOUT_MS = 60_000;
/** Same back-off as the SAM runner (sam31Runner.ts): one delay per consecutive failure, then unavailable for good. */
const RESTART_DELAYS_MS = [1_000, 3_000, 8_000];
/** A child that stayed ready this long clears the failure count. */
const HEALTHY_UPTIME_MS = 5 * 60_000;
const MAX_LINE_BYTES = 96 * 1024 * 1024;

export type LamaRunnerMode = 'native' | 'docker';
export type NativeLamaTileResult =
  | Readonly<{ kind: 'pixels'; rgba: Uint8Array; elapsedMs: number }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>;

/** The seam layerSourceExecutor calls per LaMa tile. */
export interface NativeLamaInpainter {
  inpaintTile(rgba: Uint8Array, mask: Uint8Array, width: number, height: number, signal: AbortSignal): Promise<NativeLamaTileResult>;
}

export type LamaNativeSpawn = (command: string, args: readonly string[], options: Readonly<{ env: NodeJS.ProcessEnv }>) => ChildProcessWithoutNullStreams;
export interface LamaNativeRunnerOptions {
  readonly python: string;
  readonly weights: string;
  readonly spawn?: LamaNativeSpawn;
  readonly verifyRuntime?: () => Promise<void>;
  readonly onChildStarted?: (pid: number) => void;
}

export interface LamaNativeStats {
  readonly state: 'idle' | 'starting' | 'ready' | 'backoff' | 'unavailable';
  readonly nativeTiles: number;
  readonly refusedTiles: number;
  readonly failures: number;
  readonly nativeMs: number;
  /** The child's own peak resident set (getrusage), from its last reply. */
  readonly peakRssBytes: number | null;
}

interface Pending { readonly id: string; resolve(value: NativeLamaTileResult): void }

/**
 * One warm child, one tile at a time. After a failure tiles go to Docker during a back-off (1 s, 3 s, 8 s); the next
 * tile after it starts a new child. The delays cover the first three failures in a row; the fourth, with no five healthy
 * minutes between, ends it for good.
 */
export class LamaNativeRunner implements NativeLamaInpainter {
  private readonly spawn: LamaNativeSpawn;
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<boolean> | null = null;
  private ready: ((ok: boolean) => void) | null = null;
  private unavailable = false;
  /** Set when the delays are spent or close() was called; never cleared. */
  private permanent = false;
  private closed = false;
  private failureCount = 0;
  private readyAt: number | null = null;
  private restartAt = 0;
  private isReady = false;
  /** Replies still owed for tiles whose caller cancelled; they are read and dropped, the warm model stays. */
  private readonly staleIds = new Set<string>();
  private buffer = '';
  private pending: Pending | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private sequence = 0;
  private nativeTiles = 0;
  private refusedTiles = 0;
  private failures = 0;
  private nativeMs = 0;
  private peakRssBytes: number | null = null;

  constructor(private readonly options: LamaNativeRunnerOptions) {
    if (![options.python, options.weights].every(value => value.startsWith('/') && !value.includes('\0'))) throw new TypeError('Native LaMa requires absolute trusted configuration paths.');
    this.spawn = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: spawnOptions.env }));
  }

  stats(): LamaNativeStats {
    const state = this.permanent ? 'unavailable' : this.unavailable ? 'backoff' : this.isReady ? 'ready' : this.starting ? 'starting' : 'idle';
    return { state, nativeTiles: this.nativeTiles, refusedTiles: this.refusedTiles, failures: this.failures, nativeMs: Math.round(this.nativeMs), peakRssBytes: this.peakRssBytes };
  }

  /** Loads the model ahead of the first tile; never throws, a failed start only routes tiles to Docker. */
  async warmup(_signal?: AbortSignal): Promise<void> { await this.start(); }

  async inpaintTile(rgba: Uint8Array, mask: Uint8Array, width: number, height: number, signal: AbortSignal): Promise<NativeLamaTileResult> {
    if (rgba.length !== width * height * 4 || mask.length !== width * height) return { kind: 'refused', reason: 'Invalid native LaMa tile.' };
    if (signal.aborted) return { kind: 'unavailable', reason: 'Native LaMa tile cancelled.' };
    const run = this.queue.then(() => this.runTile(rgba, mask, width, height, signal));
    this.queue = run.catch(() => undefined);
    // An abort while queued behind other tiles or a model load answers at once; the queued work then no-ops.
    return Promise.race([run, new Promise<NativeLamaTileResult>(resolveAbort => {
      const abort = () => resolveAbort({ kind: 'unavailable', reason: 'Native LaMa tile cancelled.' });
      signal.addEventListener('abort', abort, { once: true });
      void run.then(() => signal.removeEventListener('abort', abort), () => signal.removeEventListener('abort', abort));
    })]);
  }

  private async runTile(rgba: Uint8Array, mask: Uint8Array, width: number, height: number, signal: AbortSignal): Promise<NativeLamaTileResult> {
    if (signal.aborted) return { kind: 'unavailable', reason: 'Native LaMa tile cancelled.' };
    if (!await this.start() || !this.child) return { kind: 'unavailable', reason: 'Native LaMa is unavailable.' };
    if (signal.aborted) return { kind: 'unavailable', reason: 'Native LaMa tile cancelled.' };
    const id = `t${++this.sequence}`;
    const line = JSON.stringify({ id, width, height, rgbaBase64: Buffer.from(rgba).toString('base64'), maskBase64: Buffer.from(mask).toString('base64') }) + '\n';
    const result = await new Promise<NativeLamaTileResult>(resolveTile => {
      // A cancelled tile still owes its reply: it is dropped when it arrives, and the next tile queues behind it.
      const abort = () => {
        if (this.pending?.id !== id) return;
        this.pending = null; this.staleIds.add(id);
        clearTimeout(timer); resolveTile({ kind: 'unavailable', reason: 'Native LaMa tile cancelled.' });
      };
      const timer = setTimeout(() => this.fail('timeout'), TILE_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      this.pending = { id, resolve: value => { clearTimeout(timer); signal.removeEventListener('abort', abort); resolveTile(value); } };
      this.child!.stdin.write(line, error => { if (error) this.fail('input-failed'); });
    });
    if (result.kind === 'pixels') { this.nativeTiles++; this.nativeMs += result.elapsedMs; }
    else if (result.kind === 'refused') this.refusedTiles++;
    return result;
  }

  private start(): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    if (this.unavailable) {
      // During the back-off a tile never waits for the restart; once it has passed, the next tile starts a new child.
      if (this.permanent || Date.now() < this.restartAt) return Promise.resolve(false);
      this.unavailable = false; this.starting = null;
    }
    this.starting ??= (async () => {
      try {
        await (this.options.verifyRuntime ? this.options.verifyRuntime() : Promise.all([access(this.options.python), access(this.options.weights), access(SCRIPT), access(resolve(REGION_ROOT, 'lama_region.py'))]));
        // close() or a failure may have come while the check ran: nothing is spawned for a runner already finished.
        if (this.closed || this.unavailable) return false;
        const child = this.spawn(this.options.python, ['-I', SCRIPT, '--weights', this.options.weights, '--region-root', REGION_ROOT], { env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
        this.child = child;
        // Events from a replaced child are ignored, so a late close never fails its successor.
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
        if (this.isReady) this.readyAt = Date.now();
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
        const ok = value.kind === 'ready' && value.version === LAMA_NATIVE_VERSION && value.modelId === LAMA_NATIVE_MODEL_ID
          && value.weightsSha256 === LAMA_NATIVE_WEIGHTS_SHA256 && value.backend === 'mps';
        if (!ok) { this.fail('not-ready'); this.permanent = true; return; } // other weights or backend: a restart cannot fix it
        const ready = this.ready; this.ready = null; ready(true); continue;
      }
      if (typeof value.id === 'string' && this.staleIds.delete(value.id)) continue;
      const pending = this.pending;
      if (!pending || value.id !== pending.id) { this.fail('invalid-output'); return; }
      this.pending = null;
      if (typeof value.peakRssBytes === 'number') this.peakRssBytes = value.peakRssBytes;
      if (value.kind === 'refused') { pending.resolve({ kind: 'refused', reason: typeof value.reason === 'string' ? value.reason.slice(0, 200) : 'refused' }); continue; }
      const rgba = value.kind === 'pixels' && typeof value.rgbaBase64 === 'string' ? Buffer.from(value.rgbaBase64, 'base64') : null;
      if (!rgba) { pending.resolve({ kind: 'unavailable', reason: 'Native LaMa returned no pixels.' }); continue; }
      pending.resolve({ kind: 'pixels', rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), elapsedMs: typeof value.elapsedMs === 'number' ? value.elapsedMs : 0 });
    }
  }

  private fail(reason: string, counted = true): void {
    if (this.unavailable) return;
    this.unavailable = true;
    this.isReady = false;
    this.buffer = ''; this.staleIds.clear();
    if (counted) {
      this.failures++;
      if (this.readyAt !== null && Date.now() - this.readyAt >= HEALTHY_UPTIME_MS) this.failureCount = 0;
      const delayMs = RESTART_DELAYS_MS[this.failureCount++];
      if (delayMs === undefined) this.permanent = true; else this.restartAt = Date.now() + delayMs;
    } else this.permanent = true;
    this.readyAt = null;
    const ready = this.ready; this.ready = null; ready?.(false);
    const pending = this.pending; this.pending = null;
    pending?.resolve({ kind: 'unavailable', reason: `Native LaMa ${reason}.` });
    const child = this.child; this.child = null;
    if (child && child.exitCode === null && !child.killed) child.kill('SIGKILL');
  }

  /** Ends the child and returns once a start in flight has settled, so no child is alive after it. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const child = this.child;
    const starting = this.starting;
    this.fail('closed', false);
    this.permanent = true; // also when already in a back-off, where fail() returns early
    if (starting) await starting.catch(() => false);
    if (child && child.exitCode === null) await new Promise<void>(resolveExit => {
      const timer = setTimeout(resolveExit, 5000); timer.unref();
      child.once('close', () => { clearTimeout(timer); resolveExit(); });
    });
  }
}

export interface LamaNativeConfiguration { readonly python: string; readonly weights: string }

/**
 * `--lama-python` and `--lama-weights` (both absolute) opt a worker into native LaMa; `--lama-runner docker` keeps
 * every tile in the sandbox even when they are set. Returns null when the sandbox runs LaMa.
 */
export function lamaNativeConfiguration(value: (name: string) => string | null): LamaNativeConfiguration | null {
  const python = value('--lama-python'), weights = value('--lama-weights'), mode = value('--lama-runner');
  if (mode !== null && mode !== 'native' && mode !== 'docker') throw new Error('--lama-runner must be native or docker.');
  if ((python === null) !== (weights === null)) throw new Error('Native LaMa needs --lama-python and --lama-weights together.');
  if (python === null || weights === null) {
    if (mode === 'native') throw new Error('--lama-runner native needs --lama-python and --lama-weights.');
    return null;
  }
  if (!python.startsWith('/') || !weights.startsWith('/')) throw new Error('--lama-python and --lama-weights must be absolute paths.');
  return mode === 'docker' ? null : Object.freeze({ python, weights });
}
