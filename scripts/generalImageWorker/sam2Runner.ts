import { createHash } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { SAM2_CHECKPOINT_SHA256, SAM2_MAX_WIRE_BYTES, SAM2_MODEL_ID, SAM2_VERSION, parseSam2Request, parseSam2Response, type Sam2Request, type Sam2Response, type Sam2Status } from '@/lib/segmentation/sam2Protocol';

const MUGGLED_SAM_TREE_SHA256 = 'd3e32dddf3a621756a3eae268da87e1d1a20d99923b73605dccd8bf85329cf79';
const SCRIPT = resolve(import.meta.dirname, 'sam2Native.py');
export type Sam2Spawn = (command: string, args: readonly string[], options: Readonly<{ env: NodeJS.ProcessEnv }>) => ChildProcessWithoutNullStreams;
export interface Sam2RunnerOptions { readonly python: string; readonly checkpoint: string; readonly codeRoot: string; readonly spawn?: Sam2Spawn }

/** Runs exactly the reviewed SAM child; requests can provide pixels and prompts, never code or paths. */
export class Sam2Runner {
  private readonly python: string; private readonly checkpoint: string; private readonly codeRoot: string; private readonly spawn: Sam2Spawn;
  private child: ChildProcessWithoutNullStreams | null = null; private buffer = ''; private pending: { resolve: (value: Sam2Response) => void; reject: (error: Error) => void } | null = null; private initialized: Promise<boolean> | null = null; private unavailable = false;
  constructor(options: Sam2RunnerOptions) {
    if (![options.python, options.checkpoint, options.codeRoot].every(value => value.startsWith('/') && !value.includes('\0'))) throw new TypeError('SAM requires absolute trusted configuration paths.');
    this.python = options.python; this.checkpoint = options.checkpoint; this.codeRoot = options.codeRoot;
    this.spawn = options.spawn ?? ((command, args, spawnOptions) => nodeSpawn(command, [...args], { shell: false, stdio: 'pipe', env: spawnOptions.env }));
  }
  async status(): Promise<Sam2Status> {
    const ready = await this.available();
    return { version: SAM2_VERSION, state: ready ? 'ready' : 'unavailable', modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: ready ? 'mps' : null };
  }
  async segment(value: Sam2Request, signal: AbortSignal): Promise<Sam2Response> {
    const request = parseSam2Request(value); if (!request || !(await this.available()) || !this.child || this.pending) throw new Error('sam-unavailable');
    if (createHash('sha256').update(Buffer.from(request.source.rgbaBase64, 'base64')).digest('hex') !== request.source.sha256) throw new Error('sam-source-digest');
    if (signal.aborted) throw new Error('sam-cancelled');
    return await new Promise<Sam2Response>((resolve, reject) => {
      const cancel = () => { this.stop(new Error('sam-cancelled')); };
      signal.addEventListener('abort', cancel, { once: true });
      this.pending = { resolve: result => { signal.removeEventListener('abort', cancel); resolve(result); }, reject: error => { signal.removeEventListener('abort', cancel); reject(error); } };
      this.child!.stdin.write(JSON.stringify(request) + '\n');
    });
  }
  async close(): Promise<void> { this.stop(new Error('sam-closed')); }
  private async available(): Promise<boolean> {
    if (this.unavailable) return false;
    if (!this.initialized) this.initialized = this.initialize();
    return await this.initialized;
  }
  private async initialize(): Promise<boolean> {
    try {
      await Promise.all([access(this.python), access(this.checkpoint), access(this.codeRoot), access(SCRIPT)]);
      const checkpoint = createHash('sha256').update(await readFile(this.checkpoint)).digest('hex');
      if (checkpoint !== SAM2_CHECKPOINT_SHA256 || await this.codeDigest() !== MUGGLED_SAM_TREE_SHA256) throw new Error('untrusted-sam');
      const child = this.spawn(this.python, ['-I', SCRIPT, '--checkpoint', this.checkpoint, '--code-root', this.codeRoot], { env: { PATH: '/usr/bin:/bin', LANG: 'C' } });
      this.child = child;
      child.stdout.on('data', chunk => this.receive(String(chunk)));
      child.stderr.on('data', () => undefined);
      child.once('error', () => this.stop(new Error('sam-child-failed')));
      child.once('close', () => this.stop(new Error('sam-child-closed')));
      return true;
    } catch { this.unavailable = true; return false; }
  }
  private async codeDigest(): Promise<string> {
    const root = resolve(this.codeRoot, 'muggled_sam'); const paths: string[] = [];
    const visit = async (directory: string): Promise<void> => { for (const entry of await readdir(directory, { withFileTypes: true })) { const path = resolve(directory, entry.name); if (entry.isDirectory()) await visit(path); else if (entry.isFile() && entry.name.endsWith('.py')) paths.push(path); } };
    await visit(root); const hash = createHash('sha256');
    for (const path of paths.sort()) { hash.update(path.slice(root.length + 1).replaceAll('\\', '/')); hash.update('\0'); hash.update(await readFile(path)); hash.update('\0'); }
    return hash.digest('hex');
  }
  private receive(data: string): void {
    this.buffer += data; if (this.buffer.length > SAM2_MAX_WIRE_BYTES) return this.stop(new Error('sam-output-too-large'));
    const line = this.buffer.indexOf('\n'); if (line < 0) return;
    const raw = this.buffer.slice(0, line); this.buffer = this.buffer.slice(line + 1);
    let parsed: Sam2Response | null = null; try { parsed = parseSam2Response(JSON.parse(raw) as unknown); } catch { /* rejected below */ }
    const pending = this.pending; this.pending = null;
    if (!pending) return this.stop(new Error('sam-protocol'));
    if (!parsed) { pending.reject(new Error('sam-invalid-output')); this.stop(new Error('sam-invalid-output')); return; }
    pending.resolve(parsed);
  }
  private stop(error: Error): void {
    const child = this.child; this.child = null; this.unavailable = true; this.initialized = null;
    const pending = this.pending; this.pending = null; pending?.reject(error);
    if (child && !child.killed) child.kill('SIGKILL');
  }
}
