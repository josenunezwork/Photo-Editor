/** Owns private Codex app-server processes and one-turn ephemeral forks. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import { recheckClaudeExecutable } from './claudeCliProcess';
import {
  CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_INACTIVITY_TIMEOUT_MS, CODEX_CLI_MAX_IMAGES,
  codexCliEnvironment, codexCliFeatureArguments, codexCliServiceTierValue,
  type CodexCliExecutableProfile, type CodexCliServiceTier, type CodexProcessInput, type CodexProcessReceipt,
} from './codexCliProcess';
import { CodexAppServerTurn, codexObject, codexWireId } from './codexAppServerTurn';

export const CODEX_APP_SERVER_PROFILE: CodexCliExecutableProfile = Object.freeze({
  version: '0.169.0', versionLine: 'codex-cli 0.169.0', bytes: 280_704_736,
  sha256: '739cda86e15d30a6e2b40cf8dcbbfb988aaf48b305b27065573bb8e9fd41d002',
});

const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_STDERR = 256 * 1024;
const CLEANUP_MS = 4000;
const IDLE_MS = 120_000;
const PAUSE_MS = 20;
const CONTROL_NOTICES = new Set([
  'account/updated', 'account/rateLimits/updated', 'configWarning', 'deprecationNotice', 'warning',
  'remoteControl/status/changed',
  'thread/started', 'thread/status/changed', 'thread/settings/updated', 'thread/closed',
]);
type Role = 'planner' | 'critic';
type Failure = NonNullable<CodexProcessReceipt['failure']> | 'protocol-error';

interface CodexAppServerInput extends CodexProcessInput {
  readonly role: Role;
  readonly baseInstructions: string;
  readonly authFile: string;
}

export interface CodexAppServerReceipt extends Omit<CodexProcessReceipt, 'groupAbsent' | 'workspaceRemoved' | 'failure'> {
  readonly transport: 'app-server';
  readonly dispatched: boolean;
  readonly cacheRouteReused: boolean;
  readonly groupAbsent: boolean | null;
  readonly workspaceRemoved: boolean | null;
  readonly failure: Failure | null;
}

export interface CodexAppServerResult {
  readonly stdout: Uint8Array;
  readonly lastMessage: Uint8Array;
  readonly receipt: CodexAppServerReceipt;
  readonly usageLimited?: true;
}

/** Resolve the native file-store path using metadata only. The CLI owns auth loading and refresh. */
export async function codexAppServerAuthFile(): Promise<string | null> {
  const file = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json');
  try { return (await stat(file)).isFile() ? file : null; }
  catch (error) { if (isRecord(error) && error.code === 'ENOENT') return null; throw error; }
}

function appServerArgs(tier: CodexCliServiceTier): string[] {
  return [
    'app-server', '--stdio', '--strict-config',
    '-c', 'experimental_thread_store={type="in_memory",id="image-engine"}',
    '-c', 'cli_auth_credentials_store="file"', '-c', 'forced_login_method="chatgpt"',
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'include_environment_context=false', '-c', 'thread_unload_delay_secs=0',
    '-c', 'analytics.enabled=false', '-c', 'skills.bundled.enabled=false',
    '--enable', 'skip_host_skill_discovery', ...codexCliFeatureArguments(tier),
  ];
}

function groupAbsent(pid: number | undefined): boolean {
  if (pid === undefined) return true;
  try { process.kill(-pid, 0); return false; }
  catch (error) { return isRecord(error) && error.code === 'ESRCH'; }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

class AppServerFailure extends Error {
  constructor(readonly reason: Failure) { super('The Codex app-server turn was refused.'); }
}

class AppServer {
  private closed = false;
  private damaged: Failure | null = null;
  private cleanup: Promise<{ groupAbsent: boolean; workspaceRemoved: boolean; signalFailures: number }> | null = null;
  private buffered = Buffer.alloc(0);
  private requestId = 0;
  private pending: { id: number; reply: ReturnType<typeof deferred<unknown>> } | null = null;
  private running: { stream: CodexAppServerTurn; done: ReturnType<typeof deferred<void>> } | null = null;
  private readonly parents = new Map<Role, string>();
  private readonly dispatchedRoles = new Set<Role>();
  stdoutBytes = 0;
  stderrBytes = 0;
  onProgress: (() => void) | undefined;
  usageLimited = false;

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    readonly workspace: string,
    readonly authFile: string,
    readonly executableIdentity: string,
  ) {
    child.once('error', () => this.fail('spawn-error'));
    child.once('close', () => { this.closed = true; this.fail('protocol-error'); });
    child.stdin.on('error', () => this.fail('stdin-error'));
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.damaged) return;
      this.stdoutBytes += chunk.length;
      if (this.stdoutBytes > MAX_STDOUT) { this.fail('output-limit'); return; }
      this.onProgress?.();
      this.buffered = Buffer.concat([this.buffered, chunk]);
      for (let end = this.buffered.indexOf(10); end !== -1 && !this.damaged; end = this.buffered.indexOf(10)) {
        const line = this.buffered.subarray(0, end);
        this.buffered = this.buffered.subarray(end + 1);
        try { this.receive(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line))); }
        catch { this.fail('protocol-error'); }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrBytes += chunk.length;
      if (this.stderrBytes > MAX_STDERR) this.fail('output-limit');
    });
  }

  get failedReason(): Failure | null { return this.damaged; }

  hasCacheRoute(role: Role): boolean {
    return this.damaged === null && this.dispatchedRoles.has(role);
  }

  fail(reason: Failure): void {
    if (this.damaged !== null) return;
    this.damaged = reason;
    const failure = new AppServerFailure(reason);
    this.pending?.reply.reject(failure);
    this.pending = null;
    this.running?.done.reject(failure);
  }

  private receive(value: unknown): void {
    const event = codexObject(value);
    if ('id' in event) {
      if (event.method !== undefined || !this.pending || event.id !== this.pending.id) throw new Error('Unexpected Codex app-server RPC.');
      const pending = this.pending;
      this.pending = null;
      if ('error' in event || !('result' in event)) {
        this.checkUsageLimit(event.error);
        pending.reply.reject(new AppServerFailure('protocol-error'));
      } else {
        pending.reply.resolve(event.result);
      }
      return;
    }
    if (typeof event.method !== 'string') throw new Error('Invalid Codex app-server notification.');
    if (CONTROL_NOTICES.has(event.method)) return;
    const params = codexObject(event.params);
    if (event.method === 'error') {
      this.checkUsageLimit(params.error);
      throw new Error('Codex app-server error.');
    }
    if (event.method === 'turn/completed' && isRecord(params.turn)) this.checkUsageLimit(params.turn.error);
    if (!this.running) throw new Error('Unexpected Codex app-server event.');
    if (this.running.stream.receive(event.method, params)) this.running.done.resolve();
  }

  private checkUsageLimit(value: unknown): void {
    if (isRecord(value) && typeof value.message === 'string' && /hit your usage limit/i.test(value.message)) this.usageLimited = true;
  }

  private send(value: unknown): void {
    if (this.damaged) throw new AppServerFailure(this.damaged);
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  private async rpc(method: string, params: unknown): Promise<Record<string, unknown>> {
    if (this.damaged) throw new AppServerFailure(this.damaged);
    const reply = deferred<unknown>(), id = ++this.requestId;
    this.pending = { id, reply };
    try { this.send({ id, method, params }); }
    catch (error) { this.pending = null; throw error; }
    const result = await reply.promise;
    if (this.damaged) throw new AppServerFailure(this.damaged);
    return codexObject(result);
  }

  async initialize(): Promise<void> {
    await this.rpc('initialize', {
      clientInfo: { name: 'gimpshop_engine', version: '1' },
      capabilities: { experimentalApi: true },
    });
    this.send({ method: 'initialized' });
    const account = await this.rpc('account/read', { refreshToken: false });
    if (!isRecord(account.account) || account.account.type !== 'chatgpt') throw new AppServerFailure('protocol-error');
  }

  async run(input: CodexAppServerInput, signal: AbortSignal, beforeSend: (reused: boolean) => void) {
    const tier = codexCliServiceTierValue(input.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER);
    const settings = { model: input.model, modelProvider: 'openai', serviceTier: tier, cwd: this.workspace, approvalPolicy: 'never', sandbox: 'read-only' };
    let parent = this.parents.get(input.role);
    if (!parent) {
      // Codex forks reuse the parent's cache affinity. These anchors contain no turn, photo or reply.
      const started = await this.rpc('thread/start', {
        ...settings, baseInstructions: 'GIMPshop image engine cache anchor.', ephemeral: false, environments: [],
      });
      parent = this.checkThread(started, false);
      this.parents.set(input.role, parent);
    }
    const reply = await this.rpc('thread/fork', { ...settings, threadId: parent, ephemeral: true, excludeTurns: true, baseInstructions: input.baseInstructions });
    const threadId = this.checkThread(reply, true, parent);
    if (threadId === parent || reply.model !== input.model || reply.modelProvider !== 'openai'
      || reply.serviceTier !== tier || reply.cwd !== this.workspace || reply.approvalPolicy !== 'never'
      || !isRecord(reply.sandbox) || reply.sandbox.type !== 'readOnly') throw new AppServerFailure('protocol-error');

    const outputSchema: unknown = JSON.parse(input.schemaText);
    const attachments = await mkdtemp(join(this.workspace, 'turn-'));
    const images: { type: 'localImage'; path: string }[] = [];
    for (const image of input.images) {
      if (!/^image-\d{2}\.(png|jpg|webp)$/.test(image.name)) throw new AppServerFailure('protocol-error');
      const path = join(attachments, image.name);
      await writeFile(path, image.bytes, { mode: 0o600, flag: 'wx' });
      images.push({ type: 'localImage', path });
    }
    const stream = new CodexAppServerTurn(threadId), done = deferred<void>();
    // The server can refuse the turn before acknowledging turn/start.
    void done.promise.catch(() => undefined);
    this.running = { stream, done };
    input.beforeDispatch?.();
    if (signal.aborted) throw new AppServerFailure('aborted');
    if (performance.now() >= input.deadline - CLEANUP_MS) throw new AppServerFailure('deadline');
    if (this.damaged) throw new AppServerFailure(this.damaged);
    beforeSend(this.dispatchedRoles.has(input.role));
    this.dispatchedRoles.add(input.role);
    const turn = await this.rpc('turn/start', {
      threadId, input: [...images, { type: 'text', text: input.prompt, textElements: [] }],
      effort: input.effort, outputSchema, environments: [],
    });
    stream.bindTurn(codexObject(turn.turn).id);
    await done.promise;
    const output = stream.output();
    const unsubscribed = await this.rpc('thread/unsubscribe', { threadId });
    if (unsubscribed.status !== 'unsubscribed') throw new AppServerFailure('protocol-error');
    this.running = null;
    await rm(attachments, { recursive: true });
    if (this.damaged) throw new AppServerFailure(this.damaged);
    return output;
  }

  private checkThread(reply: Record<string, unknown>, ephemeral: boolean, parent?: string): string {
    const thread = codexObject(reply.thread);
    if (!codexWireId(thread.id) || thread.ephemeral !== ephemeral || thread.path !== null
      || (parent !== undefined && thread.forkedFromId !== parent)
      || !Array.isArray(thread.turns) || thread.turns.length !== 0
      || !Array.isArray(reply.instructionSources) || reply.instructionSources.length !== 0) {
      throw new AppServerFailure('protocol-error');
    }
    return thread.id;
  }

  dispose(deadline: number) {
    return this.cleanup ??= this.collect(deadline);
  }

  private async collect(deadline: number) {
    this.fail('protocol-error');
    this.child.stdin.destroy();
    let signalFailures = 0;
    const { pid } = this.child;
    const send = (signal: NodeJS.Signals) => {
      if (pid === undefined || groupAbsent(pid)) return;
      try { process.kill(-pid, signal); }
      catch (error) { if (!isRecord(error) || error.code !== 'ESRCH') signalFailures += 1; }
    };
    const wait = async (end: number) => {
      while ((!this.closed || !groupAbsent(pid)) && performance.now() < end) {
        await new Promise<void>(resolve => setTimeout(resolve, PAUSE_MS));
      }
    };
    send('SIGTERM');
    await wait(Math.min(deadline - 500, performance.now() + 1000));
    send('SIGKILL');
    await wait(deadline);
    const absent = this.closed && groupAbsent(pid);
    const workspaceRemoved = absent && await rm(this.workspace, { recursive: true }).then(() => true, () => false);
    return { groupAbsent: absent, workspaceRemoved, signalFailures };
  }
}

interface Slot {
  busy: boolean;
  server: AppServer | null;
  expiry: ReturnType<typeof setTimeout> | undefined;
}

export class CodexAppServerRunner {
  private readonly slots: Slot[] = [];
  private readonly active = new Set<Promise<CodexAppServerResult>>();
  private closed = false;
  private quarantined = false;

  constructor(private readonly capacity: number) {}

  run(input: CodexAppServerInput, signal: AbortSignal): Promise<CodexAppServerResult> {
    if (this.closed || this.quarantined) throw new AppServerFailure('protocol-error');
    let slot = this.slots.find(candidate => !candidate.busy && candidate.server?.hasCacheRoute(input.role))
      ?? this.slots.find(candidate => !candidate.busy);
    if (!slot) {
      if (this.slots.length >= this.capacity) throw new AppServerFailure('protocol-error');
      slot = { busy: false, server: null, expiry: undefined };
      this.slots.push(slot);
    }
    const selected = slot;
    selected.busy = true;
    clearTimeout(selected.expiry);
    const work = this.runInSlot(selected, input, signal).finally(() => {
      selected.busy = false;
      this.active.delete(work);
      if (selected.server && !this.closed) {
        const server = selected.server;
        selected.expiry = setTimeout(() => { void this.dispose(server); }, IDLE_MS);
        selected.expiry.unref();
      }
    });
    this.active.add(work);
    return work;
  }

  private async dispose(server: AppServer, deadline = performance.now() + CLEANUP_MS) {
    const cleanup = await server.dispose(deadline);
    if (!cleanup.groupAbsent || !cleanup.workspaceRemoved) this.quarantined = true;
    return cleanup;
  }

  private async runInSlot(slot: Slot, input: CodexAppServerInput, signal: AbortSignal): Promise<CodexAppServerResult> {
    const start = performance.now(), workEnd = input.deadline - CLEANUP_MS;
    if (input.images.length > CODEX_CLI_MAX_IMAGES) throw new AppServerFailure('protocol-error');
    let reason: Failure | null = null;
    let server: AppServer | null = null;
    let workspace: string | null = null;
    let inactivity: ReturnType<typeof setTimeout> | undefined;
    let dispatched = false, cacheRouteReused = false;
    let output: Pick<CodexAppServerResult, 'stdout' | 'lastMessage'> = { stdout: new Uint8Array(), lastMessage: new Uint8Array() };
    let cleanup: { groupAbsent: boolean | null; workspaceRemoved: boolean | null; signalFailures: number } =
      { groupAbsent: null, workspaceRemoved: null, signalFailures: 0 };
    const stop = (failure: Failure) => { reason ??= failure; server?.fail(failure); };
    const abort = () => stop('aborted');
    const ensureActive = () => {
      if (reason || this.closed || this.quarantined) throw new AppServerFailure(reason ?? 'protocol-error');
      if (signal.aborted) throw new AppServerFailure('aborted');
      if (performance.now() >= workEnd) throw new AppServerFailure('deadline');
    };
    const resetInactivity = () => {
      clearTimeout(inactivity);
      inactivity = setTimeout(() => stop('inactivity'), input.inactivityTimeoutMs ?? CODEX_CLI_INACTIVITY_TIMEOUT_MS);
    };
    const deadline = setTimeout(() => stop('deadline'), Math.max(0, workEnd - performance.now()));
    signal.addEventListener('abort', abort, { once: true });
    try {
      ensureActive();
      server = slot.server;
      try { await recheckClaudeExecutable(input.executable, signal, workEnd); }
      catch { throw new AppServerFailure('spawn-error'); }
      if (slot.server && (slot.server.failedReason || slot.server.authFile !== input.authFile
        || slot.server.executableIdentity !== input.executable.identity)) {
        await this.dispose(slot.server, input.deadline);
        slot.server = null;
      }
      ensureActive();
      server = slot.server;
      if (!server) {
        workspace = await mkdtemp(join(await realpath(tmpdir()), 'gia-codex-app-'));
        const home = join(workspace, 'home');
        await mkdir(home, { mode: 0o700 });
        // Use Codex's native file store through its supported symlink resolution. Its commit lock follows the same target.
        await symlink(input.authFile, join(home, 'auth.json'));
        ensureActive();
        await recheckClaudeExecutable(input.executable, signal, workEnd);
        ensureActive();
        const child = spawn(input.executable.path, appServerArgs(input.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER), {
          cwd: workspace, detached: true, stdio: 'pipe',
          env: { ...codexCliEnvironment(), CODEX_HOME: home, CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: '1' },
        });
        slot.server = server = new AppServer(child, workspace, input.authFile, input.executable.identity);
        server.onProgress = resetInactivity;
        resetInactivity();
        if (child.pid !== undefined) {
          try { void Promise.resolve(input.onStart?.(child.pid)).catch(() => undefined); }
          catch { /* Observers cannot direct the process. */ }
        }
        await server.initialize();
      } else {
        server.stdoutBytes = 0;
        server.stderrBytes = 0;
        server.onProgress = resetInactivity;
        resetInactivity();
      }
      ensureActive();
      output = await server.run(input, signal, reused => { dispatched = true; cacheRouteReused = reused; });
      ensureActive();
    } catch (error) {
      reason ??= error instanceof AppServerFailure ? error.reason : 'protocol-error';
    } finally {
      clearTimeout(deadline);
      clearTimeout(inactivity);
      if (server) server.onProgress = undefined;
      if (signal.aborted) reason = 'aborted';
      if (reason !== null) {
        if (server) {
          cleanup = await this.dispose(server, input.deadline);
          slot.server = null;
        } else if (workspace) {
          cleanup = { groupAbsent: true, workspaceRemoved: await rm(workspace, { recursive: true }).then(() => true, () => false), signalFailures: 0 };
          if (!cleanup.workspaceRemoved) this.quarantined = true;
        }
        if (cleanup.groupAbsent === false || cleanup.workspaceRemoved === false || this.quarantined) reason = 'cleanup-uncertain';
      }
      signal.removeEventListener('abort', abort);
    }
    const receipt: CodexAppServerReceipt = {
      transport: 'app-server', dispatched, cacheRouteReused, pid: server?.child.pid ?? null,
      exitCode: server?.child.exitCode ?? null, seconds: (performance.now() - start) / 1000,
      stdoutBytes: server?.stdoutBytes ?? 0, stderrBytes: server?.stderrBytes ?? 0, lastMessageBytes: reason === null ? output.lastMessage.length : 0,
      ...cleanup, retainedWorkspace: cleanup.workspaceRemoved === false ? server?.workspace ?? workspace : null, failure: reason,
    };
    return { ...(reason === null ? output : { stdout: new Uint8Array(), lastMessage: new Uint8Array() }), receipt, ...(server?.usageLimited ? { usageLimited: true as const } : {}) };
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const slot of this.slots) {
      clearTimeout(slot.expiry);
      slot.server?.fail('aborted');
    }
    await Promise.allSettled(this.active);
    await Promise.all(this.slots.map(async slot => { if (slot.server) await this.dispose(slot.server); }));
    if (this.quarantined) throw new Error('The Codex app-server process could not be collected.');
  }
}
