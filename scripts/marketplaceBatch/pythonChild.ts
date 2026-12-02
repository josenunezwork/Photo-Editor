// Client for the one long-lived `python3 -I marketplaceCutoutChild.py <helperDir>` process (lane B).
// The protocol is one JSON object per line in each direction, matched by `id`; the child works
// requests in order, so the client may keep several outstanding. A child that exits or breaks the
// protocol fails every outstanding and future request with one clear error: the run stops rather
// than continuing with a half-dead cutout stage.
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve } from 'node:path';
import { PHOTO_TIMEOUT_MS, photoDeadline } from '../catalogue/batchSupervisor';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';

export type ChildSpawn = (command: string, args: readonly string[]) => ChildProcessWithoutNullStreams;

export interface CutoutChildOptions {
  readonly python?: string;
  /** Directory that holds marketplaceCutoutChild.py and the helper files it loads. */
  readonly helperDir?: string;
  readonly spawn?: ChildSpawn;
}

export type ChildResponse = Readonly<Record<string, unknown>> & { readonly id: string; readonly ok: boolean; readonly error?: string };

interface Pending { resolve(value: ChildResponse): void; reject(error: Error): void }

export const DEFAULT_HELPER_DIR = resolve(import.meta.dirname, '..', 'generalImageWorker');
export const CHILD_SCRIPT_NAME = 'marketplaceCutoutChild.py';
const STDERR_TAIL = 4096;

export class CutoutChildError extends Error {
  constructor(message: string) { super(message); this.name = 'CutoutChildError'; }
}

export class CutoutChild {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, Pending>();
  private buffer = '';
  private stderr = '';
  private dead: Error | null = null;
  private sequence = 0;
  /** Revision reported by a `ready` line or the first response, recorded in the report. */
  revision: string | null = null;

  constructor(options: CutoutChildOptions = {}) {
    const helperDir = options.helperDir ?? DEFAULT_HELPER_DIR;
    const spawn = options.spawn ?? ((command, args) => nodeSpawn(command, [...args], { stdio: ['pipe', 'pipe', 'pipe'] }));
    // `-I` isolates the interpreter from the cwd, PYTHON* variables and user site; the helper
    // directory is an explicit argument, never inferred from the working directory.
    this.child = spawn(options.python ?? resolveIsolatedPython(), ['-I', resolve(helperDir, CHILD_SCRIPT_NAME), helperDir]);
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL); });
    this.child.on('error', error => this.fail('marketplace cutout child failed to start: ' + error.message));
    this.child.on('close', (code, signal) => this.fail('marketplace cutout child exited (code ' + String(code) + (signal ? ', signal ' + signal : '') + ')'));
    this.child.stdin.on('error', () => { /* reported through 'close' with the stderr tail */ });
  }

  get failed(): boolean { return this.dead !== null; }

  request(body: Readonly<Record<string, unknown>>): Promise<ChildResponse> {
    return photoDeadline('Marketplace cutout', () => this.send(body), () => {
      this.fail('marketplace cutout child timed out');
      this.child.kill('SIGKILL');
    }, body.op === 'hello' ? 15_000 : PHOTO_TIMEOUT_MS);
  }

  private send(body: Readonly<Record<string, unknown>>): Promise<ChildResponse> {
    if (this.dead) return Promise.reject(this.dead);
    this.sequence += 1;
    const id = 'r' + this.sequence;
    return new Promise<ChildResponse>((resolveResult, rejectResult) => {
      this.pending.set(id, { resolve: resolveResult, reject: rejectResult });
      this.child.stdin.write(JSON.stringify({ ...body, id }) + '\n');
    });
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null || !this.child.pid) return;
    const exited = new Promise<void>(done => this.child.once('close', () => done()));
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.onLine(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    let value: unknown;
    try { value = JSON.parse(line); } catch { this.fail('marketplace cutout child wrote a non-JSON line: ' + line.slice(0, 120)); this.child.kill('SIGKILL'); return; }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) { this.fail('marketplace cutout child wrote a non-object line'); this.child.kill('SIGKILL'); return; }
    const record = value as Record<string, unknown>;
    if (record.kind === 'ready') { if (typeof record.revision === 'string') this.revision = record.revision; return; }
    const id = record.id;
    const pending = typeof id === 'string' ? this.pending.get(id) : undefined;
    if (!pending || typeof id !== 'string') { this.fail('marketplace cutout child answered an unknown request id'); this.child.kill('SIGKILL'); return; }
    this.pending.delete(id);
    if (this.revision === null && typeof record.revision === 'string') this.revision = record.revision;
    pending.resolve({ ...record, id, ok: record.ok === true, ...(typeof record.error === 'string' ? { error: record.error } : {}) });
  }

  private fail(message: string): void {
    if (this.dead) return;
    const tail = this.stderr.trim();
    this.dead = new CutoutChildError(message + (tail ? ': ' + tail.split('\n').slice(-6).join(' | ') : ''));
    for (const pending of this.pending.values()) pending.reject(this.dead);
    this.pending.clear();
  }
}
