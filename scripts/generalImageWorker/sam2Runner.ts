import { createHash } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { SAM2_CHECKPOINT_SHA256, SAM2_MAX_WIRE_BYTES, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, parseSam2Response, type Sam2Request, type Sam2Response, type Sam2Status } from '@/lib/segmentation/sam2Protocol';

const MUGGLED_SAM_TREE_SHA256 = 'd3e32dddf3a621756a3eae268da87e1d1a20d99923b73605dccd8bf85329cf79';
const SCRIPT = resolve(import.meta.dirname, 'sam2Native.py');
export type Sam2Spawn = (command: string, args: readonly string[], options: Readonly<{ env: NodeJS.ProcessEnv }>) => ChildProcessWithoutNullStreams;
export interface Sam2RunnerOptions {
  readonly python: string;
  readonly checkpoint: string;
  readonly codeRoot: string;
  /** In-process test dependencies; neither is available through configuration or requests. */
  readonly spawn?: Sam2Spawn;
  readonly verifyRuntime?: () => Promise<void>;
}
interface Pending {
  readonly request: Sam2Request;
  resolve(value: Sam2Response): void;
  reject(error: Error): void;
}
interface Ready { resolve(): void; reject(error: Error): void }

/** An unconfirmed child exit keeps the broker closed to further compute. */
export class Sam2CleanupUncertainError extends Error {
  constructor() { super('sam-child-cleanup-uncertain'); this.name = 'Sam2CleanupUncertainError'; }
}

/** Owns one fixed native child from spawn through confirmed exit, including initialization. */
export class Sam2Runner {
  private readonly options: Sam2RunnerOptions;
  private readonly spawn: Sam2Spawn;
  private child: ChildProcessWithoutNullStreams | null = null;
  private exited: Promise<void> | null = null;
  private didExit = false;
  private buffer = '';
  private stderrBytes = 0;
  private pending: Pending | null = null;
  private ready: Ready | null = null;
  private initialized: Promise<boolean> | null = null;
  private unavailable = false;
  private modelReady = false;
  private shutdown: Promise<void> | null = null;

  constructor(options: Sam2RunnerOptions) {
    if (![options.python, options.checkpoint, options.codeRoot].every(value => value.startsWith('/') && !value.includes('\0'))) throw new TypeError('SAM requires absolute trusted configuration paths.');
    this.options = options;
    this.spawn = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: spawnOptions.env }));
  }

  /** Reads the last fixed child handshake without probing or taking cancellation authority. */
  snapshot(): Sam2Status {
    const ready = this.modelReady && !this.unavailable && !this.didExit && this.child !== null;
    return { version: SAM2_VERSION, state: ready ? 'ready' : 'unavailable', modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: ready ? 'mps' : null };
  }

  async status(_signal?: AbortSignal): Promise<Sam2Status> { return this.snapshot(); }

  /** Called only by the worker lifecycle while it holds the shared native permit. */
  async warmup(signal: AbortSignal): Promise<void> { await this.available(signal); }

  async segment(value: Sam2Request, signal: AbortSignal): Promise<Sam2Response> {
    const request = parseSam2Request(value);
    if (!request) throw new Error('sam-invalid-request');
    if (createHash('sha256').update(Buffer.from(request.source.rgbaBase64, 'base64')).digest('hex') !== request.source.sha256) throw new Error('sam-source-digest');
    if (!(await this.available(signal)) || !this.child || this.pending) throw new Error('sam-unavailable');
    if (signal.aborted) throw new Error('sam-cancelled');
    return await new Promise<Sam2Response>((resolveResult, rejectResult) => {
      const cancel = () => { this.fail(new Error('sam-cancelled')); };
      const timer = setTimeout(() => this.fail(new Error('sam-timeout')), 90_000);
      const clear = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); };
      signal.addEventListener('abort', cancel, { once: true });
      this.pending = {
        request,
        resolve: result => { clear(); resolveResult(result); },
        reject: error => { clear(); rejectResult(error); },
      };
      this.child!.stdin.write(JSON.stringify(request) + '\n', error => { if (error) this.fail(new Error('sam-input-failed')); });
    });
  }

  async close(): Promise<void> { await this.stop(new Error('sam-closed')); }

  private async available(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) throw new Error('sam-cancelled');
    const cancel = () => { this.fail(new Error('sam-cancelled')); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (this.unavailable) { await this.shutdown; return false; }
      this.initialized ??= this.initialize();
      const result = await this.initialized;
      if (this.shutdown) await this.shutdown;
      if (signal.aborted) throw new Error('sam-cancelled');
      return result && !this.unavailable;
    } finally { signal.removeEventListener('abort', cancel); }
  }

  private async initialize(): Promise<boolean> {
    try {
      await (this.options.verifyRuntime ? this.options.verifyRuntime() : this.verifyRuntime());
      if (this.unavailable) return false;
      const child = this.spawn(this.options.python, ['-I', SCRIPT, '--checkpoint', this.options.checkpoint, '--code-root', this.options.codeRoot], { env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
      this.child = child;
      this.exited = new Promise<void>(resolveExit => child.once('close', () => {
        this.didExit = true;
        resolveExit();
        this.fail(new Error('sam-child-closed'));
      }));
      child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        this.stderrBytes += chunk.byteLength;
        if (this.stderrBytes > 64 * 1024) this.fail(new Error('sam-diagnostics-too-large'));
      });
      child.once('error', () => this.fail(new Error('sam-child-failed')));
      child.stdin.on('error', () => this.fail(new Error('sam-input-failed')));
      await new Promise<void>((resolveReady, rejectReady) => {
        const timer = setTimeout(() => this.fail(new Error('sam-startup-timeout')), 90_000);
        this.ready = {
          resolve: () => { clearTimeout(timer); resolveReady(); },
          reject: error => { clearTimeout(timer); rejectReady(error); },
        };
      });
      this.modelReady = !this.unavailable;
      return this.modelReady;
    } catch {
      await this.stop(new Error('sam-startup-failed'));
      return false;
    }
  }

  private async verifyRuntime(): Promise<void> {
    const { python, checkpoint, codeRoot } = this.options;
    await Promise.all([access(python), access(checkpoint), access(codeRoot), access(SCRIPT)]);
    if (createHash('sha256').update(await readFile(checkpoint)).digest('hex') !== SAM2_CHECKPOINT_SHA256 || await this.codeDigest() !== MUGGLED_SAM_TREE_SHA256) throw new Error('untrusted-sam');
  }

  private async codeDigest(): Promise<string> {
    const root = resolve(this.options.codeRoot, 'muggled_sam'); const paths: string[] = [];
    const visit = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = resolve(directory, entry.name);
        if (entry.isSymbolicLink()) throw new Error('untrusted-sam-link');
        if (entry.isDirectory() && entry.name !== '__pycache__') await visit(path);
        else if (entry.isFile() && entry.name.endsWith('.py')) paths.push(path);
      }
    };
    await visit(root); const hash = createHash('sha256');
    for (const path of paths.sort()) { hash.update(path.slice(root.length + 1).replaceAll('\\', '/')); hash.update('\0'); hash.update(await readFile(path)); hash.update('\0'); }
    return hash.digest('hex');
  }

  private receive(chunk: Buffer): void {
    if (this.unavailable) return;
    // The child protocol is ASCII JSON; reject other bytes before accumulating text.
    if (chunk.some(byte => byte > 127) || this.buffer.length + chunk.byteLength > (this.ready ? 1024 : SAM2_MAX_WIRE_BYTES)) { this.fail(new Error('sam-output-too-large')); return; }
    this.buffer += chunk.toString('ascii');
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0 && !this.unavailable) {
      const raw = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
      let value: unknown;
      try { value = JSON.parse(raw) as unknown; } catch { this.fail(new Error('sam-invalid-output')); return; }
      if (this.ready) {
        const expected = { kind: 'ready', version: SAM2_VERSION, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps' };
        if (JSON.stringify(value) !== JSON.stringify(expected)) { this.fail(new Error('sam-child-not-ready')); return; }
        const ready = this.ready; this.ready = null; ready.resolve();
        continue;
      }
      const parsed = parseSam2Response(value); const pending = this.pending;
      if (!parsed || !pending || parsed.requestId !== pending.request.requestId || parsed.sourceSha256 !== pending.request.source.sha256 || parsed.width !== pending.request.source.width || parsed.height !== pending.request.source.height) { this.fail(new Error('sam-invalid-output')); return; }
      this.pending = null; pending.resolve(parsed);
    }
  }

  private fail(error: Error): void { void this.stop(error).catch(() => undefined); }

  private stop(error: Error): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.unavailable = true;
    const child = this.child; const pending = this.pending; const ready = this.ready;
    this.pending = null; this.ready = null; this.buffer = '';
    ready?.reject(error);
    this.shutdown = Promise.resolve().then(async () => {
      let failure = error;
      try {
        if (child && !this.didExit) {
          if (!child.killed) child.kill('SIGKILL');
          await new Promise<void>((resolveExit, rejectExit) => {
            const timer = setTimeout(() => rejectExit(new Sam2CleanupUncertainError()), 5000);
            void this.exited!.then(() => { clearTimeout(timer); resolveExit(); });
          });
        }
      } catch (cleanupError) {
        failure = cleanupError instanceof Error ? cleanupError : new Error('sam-child-cleanup-uncertain');
        throw failure;
      } finally { this.child = null; pending?.reject(failure); }
    });
    return this.shutdown;
  }
}
