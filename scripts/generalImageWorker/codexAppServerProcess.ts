/** Owns private Codex app-server processes and one-turn ephemeral forks. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { recheckClaudeExecutable } from './claudeCliProcess';
import { createPhotoScratchFolder, sweepPhotoScratchFoldersAtStart } from './photoScratchFolder';
import {
  CODEX_CLI_DEFAULT_SERVICE_TIER, CODEX_CLI_INACTIVITY_TIMEOUT_MS, CODEX_CLI_MAX_IMAGES, CODEX_CLI_MIN_RETRY_WINDOW_MS,
  codexCliEnvironment, codexCliFeatureArguments, codexCliServiceTierValue, codexProviderStatusCause, createCodexSubscriptionHome,
  type CodexCliExecutableProfile, type CodexCliServiceTier, type CodexProcessInput, type CodexProcessReceipt,
} from './codexCliProcess';
import { CodexAppServerTurn, CodexAppServerTurnViolation, codexObject, codexWireId } from './codexAppServerTurn';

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
type RpcMethod = 'initialize' | 'account/read' | 'thread/start' | 'thread/fork' | 'turn/start' | 'thread/unsubscribe';
const TURN_NOTICES = [
  'error', 'turn/started', 'turn/completed', 'turn/moderationMetadata', 'item/started', 'item/completed',
  'item/agentMessage/delta', 'item/reasoning/summaryTextDelta', 'item/reasoning/summaryPartAdded',
  'item/reasoning/textDelta', 'thread/tokenUsage/updated', 'thread/readState/changed', 'app/list/updated',
  'model/rerouted', 'model/verification', 'model/safetyBuffering/updated',
  'modelProvider/authRecoveryStarted', 'modelProvider/authRecoveryCompleted',
] as const;
type ProtocolCategory = 'process-close' | 'malformed-frame' | 'rpc-error' | 'rpc-response' | 'server-request'
  | 'account-type' | 'thread-isolation' | 'fork-settings' | 'turn-identity' | 'turn-output' | 'tool-item'
  | 'unsubscribe-status' | 'dispatch-guard' | 'local-setup' | 'unknown-event' | typeof TURN_NOTICES[number];
const RETRYABLE_SERVER_ERRORS = [
  'serverOverloaded', 'internalServerError', 'httpConnectionFailed', 'responseStreamConnectionFailed',
  'responseStreamDisconnected', 'responseTooManyFailedAttempts',
] as const;
const SERVER_ERRORS = [
  ...RETRYABLE_SERVER_ERRORS, 'usageLimitExceeded', 'rateLimitExceeded', 'unauthorized', 'cyberPolicy',
  'misalignmentPolicyViolation', 'inferenceHookDenied', 'sessionBudgetExceeded',
] as const;
type RetryNotices = Partial<Record<typeof SERVER_ERRORS[number] | 'unclassified', number>>;
type ProtocolFailure = Readonly<{
  category: ProtocolCategory;
  rpc?: RpcMethod;
  rpcCode?: number;
  serverError?: typeof SERVER_ERRORS[number];
  httpStatus?: number;
  schemaRejected?: true;
  serverWillRetry?: boolean;
}>;

function turnNotice(method: unknown): ProtocolCategory {
  return TURN_NOTICES.find(notice => notice === method) ?? 'unknown-event';
}

interface CodexAppServerInput extends CodexProcessInput {
  readonly role: Role;
  readonly baseInstructions: string;
  readonly authFile: string;
  readonly restartAllowed?: boolean;
}

export interface CodexAppServerReceipt extends Omit<CodexProcessReceipt, 'groupAbsent' | 'workspaceRemoved' | 'failure'> {
  readonly transport: 'app-server';
  readonly dispatched: boolean;
  readonly cacheRouteReused: boolean;
  readonly groupAbsent: boolean | null;
  readonly workspaceRemoved: boolean | null;
  readonly failure: Failure | null;
  readonly protocolFailure: ProtocolFailure | null;
  readonly upstreamRetries: Readonly<RetryNotices>;
}

export interface CodexAppServerResult {
  readonly stdout: Uint8Array;
  readonly lastMessage: Uint8Array;
  readonly receipt: CodexAppServerReceipt;
  readonly restartAfter?: CodexAppServerReceipt;
  readonly usageLimited?: true;
  /** Set only for a used-up quota or billing stop; a transient rate limit sets usageLimited alone. */
  readonly quotaExhausted?: true;
  /** When the limit that stopped this turn comes back (epoch milliseconds), if this turn's own notices said so. */
  readonly quotaResetsAtMs?: number;
}

/** The plan's own limit. A notice without an id is about it, and it is the one limit Codex's stop sentence never names. */
const PLAN_LIMIT = 'codex';

/** One limit in one of Codex's notices. `name` is null when Codex gave none; `resetsAtMs` when it is not used up or has no time. */
type CodexLimitNotice = Readonly<{ id: string; name: string | null; usedUp: boolean; resetsAtMs: number | null }>;

/** Reads one `account/rateLimits/updated` notice (`resetsAt` is epoch seconds). A limit is back only when all its used-up windows are. */
export function codexLimitNotice(params: unknown): CodexLimitNotice {
  const limits = isRecord(params) && isRecord(params.rateLimits) ? params.rateLimits : {};
  const times = [limits.primary, limits.secondary].flatMap(window => isRecord(window) && typeof window.usedPercent === 'number' && window.usedPercent >= 100
    ? [typeof window.resetsAt === 'number' ? window.resetsAt * 1000 : NaN] : []);
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
  return { id: text(limits.limitId) ?? PLAN_LIMIT, name: text(limits.limitName), usedUp: times.length > 0,
    resetsAtMs: times.length > 0 && times.every(Number.isFinite) ? Math.max(...times) : null };
}

export function codexAppServerRefusalCause(result: CodexAppServerResult): GeneralImageModelRefusalCause | null {
  const { receipt } = result;
  if (result.quotaExhausted) return 'provider-quota';
  if (result.usageLimited) return 'provider-rate-limited';
  if (receipt.groupAbsent !== true || receipt.workspaceRemoved !== true) return null;
  if (receipt.failure === 'deadline') return 'turn-deadline';
  if (receipt.failure === 'inactivity' || receipt.failure === 'stdin-error') return 'provider-unavailable';
  const detail = receipt.protocolFailure;
  if (!detail) return null;
  if (detail.schemaRejected) return 'schema-rejected';
  const { serverError, httpStatus } = detail;
  if (serverError === 'unauthorized' || httpStatus === 401) return 'provider-auth';
  const retryable = serverError !== undefined && isRetryableServerError(serverError);
  // An explicit reconnect notice distinguishes a temporary handshake 403 from an authorization refusal.
  if (httpStatus === 403 && retryable && (detail.serverWillRetry === true || receipt.upstreamRetries[serverError] !== undefined)) return 'provider-unavailable';
  return codexProviderStatusCause(httpStatus)
    ?? (retryable || detail.category === 'process-close' ? 'provider-unavailable' : null);
}

function recoverableProtocolFailure(result: CodexAppServerResult): boolean {
  const { receipt, usageLimited } = result;
  if (usageLimited || receipt.groupAbsent !== true || receipt.workspaceRemoved !== true) return false;
  if (receipt.failure === 'stdin-error') return true;
  if (receipt.failure !== 'protocol-error') return false;
  const detail = receipt.protocolFailure;
  if (detail?.schemaRejected) return false;
  if (detail?.serverError && !isRetryableServerError(detail.serverError)) return false;
  if (isAuthOrRateLimit(detail?.httpStatus)) return false;
  switch (detail?.category) {
    case 'process-close':
    case 'malformed-frame':
    case 'rpc-error':
    case 'rpc-response':
    case 'turn-output':
    case 'turn/started':
    case 'item/started':
    case 'item/completed':
    case 'item/agentMessage/delta':
    case 'thread/tokenUsage/updated':
    case 'unsubscribe-status':
    case 'unknown-event':
      return true;
    case 'error':
    case 'turn/completed':
      return detail.serverWillRetry === true || detail.serverError !== undefined;
    default:
      return false;
  }
}

export function codexAppServerCanFallBack(result: CodexAppServerResult): boolean {
  if (result.usageLimited) return false;
  const { receipt } = result;
  return recoverableProtocolFailure(result) || (result.restartAfter !== undefined
    && receipt.groupAbsent === true && receipt.workspaceRemoved === true
    && (receipt.failure === 'deadline' || receipt.failure === 'inactivity'));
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
  constructor(readonly reason: Failure, readonly protocolFailure: ProtocolFailure | null = null) {
    super('The Codex app-server turn was refused.');
  }
}

function protocolFailure(category: ProtocolCategory, rpc?: RpcMethod, extra?: Omit<ProtocolFailure, 'category' | 'rpc'>): AppServerFailure {
  return new AppServerFailure('protocol-error', { category, ...(rpc ? { rpc } : {}), ...extra });
}

function isRetryableServerError(error: typeof SERVER_ERRORS[number]): boolean {
  return RETRYABLE_SERVER_ERRORS.some(category => category === error);
}

function isAuthOrRateLimit(status: number | undefined): boolean {
  return status === 401 || status === 403 || status === 429;
}

const SCHEMA_REJECTION_PATTERN = /invalid_json_schema|invalid schema for response_format|response_format.*json_schema/i;

function serverErrorDetails(error: unknown): Pick<ProtocolFailure, 'serverError' | 'httpStatus' | 'schemaRejected'> {
  const info = isRecord(error) ? error.codexErrorInfo ?? (isRecord(error.data) ? error.data.codexErrorInfo : null) : null;
  const serverError = SERVER_ERRORS.find(category => category === info || (isRecord(info) && Object.hasOwn(info, category)));
  const value = serverError && isRecord(info) ? info[serverError] : null;
  const nestedStatus = isRecord(value)
    ? value.httpStatusCode
    : isRecord(info)
      ? Object.values(info).find(entry => isRecord(entry) && typeof entry.httpStatusCode === 'number')
      : null;
  const message = isRecord(error)
    ? typeof error.message === 'string'
      ? error.message
      : isRecord(error.data) && typeof error.data.message === 'string'
        ? error.data.message
        : ''
    : '';
  const statusFromNested = isRecord(nestedStatus) ? nestedStatus.httpStatusCode : nestedStatus;
  const statusFromMessage = /(?:unexpected status|HTTP)\s+([45]\d\d)\b/i.exec(message)?.[1];
  const rawStatus = typeof statusFromNested === 'number' ? statusFromNested : statusFromMessage ? Number(statusFromMessage) : null;
  const httpStatus = typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus < 600 ? rawStatus : undefined;
  const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
  const schemaRejected = SCHEMA_REJECTION_PATTERN.test(message) || code === 'invalid_json_schema' ? true as const : undefined;
  return { serverError, httpStatus, ...(schemaRejected ? { schemaRejected } : {}) };
}

class AppServer {
  private closed = false;
  private damaged: AppServerFailure | null = null;
  private cleanup: Promise<{ groupAbsent: boolean; workspaceRemoved: boolean; signalFailures: number }> | null = null;
  private buffered = Buffer.alloc(0);
  private requestId = 0;
  private pending: { id: number; method: RpcMethod; reply: ReturnType<typeof deferred<unknown>> } | null = null;
  private running: { stream: CodexAppServerTurn; done: ReturnType<typeof deferred<void>> } | null = null;
  private readonly parents = new Map<Role, string>();
  private readonly dispatchedRoles = new Set<Role>();
  stdoutBytes = 0;
  stderrBytes = 0;
  onProgress: (() => void) | undefined;
  usageLimited = false;
  quotaExhausted = false;
  quotaResetsAtMs = null as number | null;
  /** This turn's newest notice of each limit, by id. Codex reports limits this turn never met too, used up or not. */
  private readonly limitNotices = new Map<string, CodexLimitNotice>();
  upstreamRetries: RetryNotices = {};

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    readonly workspace: string,
    readonly authFile: string,
    readonly executableIdentity: string,
  ) {
    child.once('error', () => this.fail('spawn-error'));
    child.once('close', () => { this.closed = true; this.fail('protocol-error', { category: 'process-close', rpc: this.pending?.method }); });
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
        catch (error) {
          this.fail('protocol-error', error instanceof AppServerFailure && error.protocolFailure
            ? error.protocolFailure
            : { category: 'malformed-frame', rpc: this.pending?.method });
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrBytes += chunk.length;
      if (this.stderrBytes > MAX_STDERR) this.fail('output-limit');
    });
  }

  get failedReason(): Failure | null { return this.damaged?.reason ?? null; }

  /** A warm server's next turn starts from nothing: a limit an earlier turn was told about did not stop this one. */
  beginTurn(): void {
    this.stdoutBytes = 0;
    this.stderrBytes = 0;
    this.upstreamRetries = {};
    this.limitNotices.clear();
  }

  hasCacheRoute(role: Role): boolean {
    return this.damaged === null && this.dispatchedRoles.has(role);
  }

  fail(reason: Failure, detail: ProtocolFailure | null = null): void {
    if (this.damaged !== null) return;
    const failure = this.damaged = new AppServerFailure(reason, detail);
    this.pending?.reply.reject(failure);
    this.pending = null;
    this.running?.done.reject(failure);
  }

  private receive(value: unknown): void {
    const event = codexObject(value);
    if ('id' in event) {
      if (event.method !== undefined) throw protocolFailure('server-request', this.pending?.method);
      if (!this.pending || event.id !== this.pending.id) throw protocolFailure('rpc-response', this.pending?.method);
      const pending = this.pending;
      this.pending = null;
      if ('error' in event || !('result' in event)) {
        this.checkUsageLimit(event.error);
        const code = isRecord(event.error) ? event.error.code : null;
        const rpcCode = typeof code === 'number' && Number.isInteger(code) && code >= -32768 && code < 0 ? code : undefined;
        pending.reply.reject(protocolFailure('error' in event ? 'rpc-error' : 'rpc-response', pending.method, {
          rpcCode, ...serverErrorDetails(event.error),
        }));
      } else {
        pending.reply.resolve(event.result);
      }
      return;
    }
    if (typeof event.method !== 'string') throw new Error('Invalid Codex app-server notification.');
    if (event.method === 'account/rateLimits/updated') { const notice = codexLimitNotice(event.params); this.limitNotices.set(notice.id, notice); }
    if (CONTROL_NOTICES.has(event.method)) return;
    try {
      const params = codexObject(event.params);
      if (event.method === 'error') {
        const { serverError } = serverErrorDetails(params.error);
        this.checkUsageLimit(params.error);
        // A WebSocket handshake rejection can be recoverable within the same Codex turn.
        if (params.willRetry === true && this.running && !this.usageLimited
          && (serverError === undefined || isRetryableServerError(serverError))) {
          this.running.stream.receive('error', params);
          const category = serverError ?? 'unclassified';
          this.upstreamRetries[category] = (this.upstreamRetries[category] ?? 0) + 1;
          return;
        }
        throw new Error('Codex app-server error.');
      }
      if (event.method === 'turn/completed' && isRecord(params.turn)) this.checkUsageLimit(params.turn.error);
      if (!this.running) throw new Error('Unexpected Codex app-server event.');
      if (this.running.stream.receive(event.method, params)) this.running.done.resolve();
    } catch (failure) {
      if (failure instanceof CodexAppServerTurnViolation) throw protocolFailure(failure.category, this.pending?.method);
      const params = isRecord(event.params) ? event.params : null;
      const error = event.method === 'error' ? params?.error : isRecord(params?.turn) ? params.turn.error : null;
      const serverWillRetry = event.method === 'error' && typeof params?.willRetry === 'boolean' ? params.willRetry : undefined;
      throw protocolFailure(turnNotice(event.method), this.pending?.method, { ...serverErrorDetails(error), serverWillRetry });
    }
  }

  /**
   * When the limit that stopped this turn comes back, or null when Codex's words and notices do not settle which one it
   * was. Its sentence names every limit but the plan's own ("… your usage limit for GPT-6.2-Mini. Switch to another model …").
   */
  private stoppedLimitResetsAtMs(message: string): number | null {
    const notices = [...this.limitNotices.values()], named = /hit your usage limit for (.+?)(?:\.\s|\.?$)/im.exec(message)?.[1].trim().toLowerCase();
    if (named !== undefined) return notices.find(({ id, name }) => id.toLowerCase() === named || name?.toLowerCase() === named)?.resetsAtMs ?? null;
    // Without a name it is the plan's own, unless another used-up limit had no name to give or the error has no words.
    if (notices.some(({ id, name, usedUp }) => usedUp && id !== PLAN_LIMIT && (name === null || message === ''))) return null;
    return this.limitNotices.get(PLAN_LIMIT)?.resetsAtMs ?? null;
  }

  private checkUsageLimit(value: unknown): void {
    const { serverError, httpStatus } = serverErrorDetails(value);
    const message = isRecord(value) && typeof value.message === 'string' ? value.message : '';
    const limit = serverError === 'usageLimitExceeded' || /hit your usage limit/i.test(message);
    // A billing or session-budget stop is a used-up quota too, but no limit's reset brings it back.
    const quota = limit || serverError === 'sessionBudgetExceeded' || httpStatus === 402;
    if (limit) this.quotaResetsAtMs = this.stoppedLimitResetsAtMs(message);
    if (quota) this.quotaExhausted = true;
    if (quota || serverError === 'rateLimitExceeded' || httpStatus === 429) this.usageLimited = true;
  }

  private send(value: unknown): void {
    if (this.damaged) throw this.damaged;
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  private async rpc(method: RpcMethod, params: unknown): Promise<Record<string, unknown>> {
    if (this.damaged) throw this.damaged;
    const reply = deferred<unknown>(), id = ++this.requestId;
    this.pending = { id, method, reply };
    try { this.send({ id, method, params }); }
    catch (error) { this.pending = null; throw error; }
    const result = await reply.promise;
    if (this.damaged) throw this.damaged;
    if (!isRecord(result)) throw protocolFailure('rpc-response', method);
    return result;
  }

  async initialize(): Promise<void> {
    await this.rpc('initialize', {
      clientInfo: { name: 'gimpshop_engine', version: '1' },
      capabilities: { experimentalApi: true },
    });
    this.send({ method: 'initialized' });
    const account = await this.rpc('account/read', { refreshToken: false });
    if (!isRecord(account.account) || account.account.type !== 'chatgpt') throw protocolFailure('account-type', 'account/read');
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
      || !isRecord(reply.sandbox) || reply.sandbox.type !== 'readOnly') throw protocolFailure('fork-settings', 'thread/fork');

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
    try { input.beforeDispatch?.(); }
    catch { throw protocolFailure('dispatch-guard'); }
    if (signal.aborted) throw new AppServerFailure('aborted');
    if (performance.now() >= input.deadline - CLEANUP_MS) throw new AppServerFailure('deadline');
    if (this.damaged) throw this.damaged;
    beforeSend(this.dispatchedRoles.has(input.role));
    this.dispatchedRoles.add(input.role);
    const turn = await this.rpc('turn/start', {
      threadId, input: [...images, { type: 'text', text: input.prompt, textElements: [] }],
      effort: input.effort, outputSchema, environments: [],
    });
    try { stream.bindTurn(codexObject(turn.turn).id); }
    catch { throw protocolFailure('turn-identity', 'turn/start'); }
    await done.promise;
    let output: ReturnType<CodexAppServerTurn['output']>;
    try { output = stream.output(); }
    catch { throw protocolFailure('turn-output'); }
    const unsubscribed = await this.rpc('thread/unsubscribe', { threadId });
    if (unsubscribed.status !== 'unsubscribed') throw protocolFailure('unsubscribe-status', 'thread/unsubscribe');
    this.running = null;
    await rm(attachments, { recursive: true });
    if (this.damaged) throw this.damaged;
    return output;
  }

  private checkThread(reply: Record<string, unknown>, ephemeral: boolean, parent?: string): string {
    const thread = reply.thread;
    if (!isRecord(thread) || !codexWireId(thread.id) || thread.ephemeral !== ephemeral || thread.path !== null
      || (parent !== undefined && thread.forkedFromId !== parent)
      || !Array.isArray(thread.turns) || thread.turns.length !== 0
      || !Array.isArray(reply.instructionSources) || reply.instructionSources.length !== 0) {
      throw protocolFailure('thread-isolation', ephemeral ? 'thread/fork' : 'thread/start');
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

  constructor(private readonly capacity: number) {
    void sweepPhotoScratchFoldersAtStart();
  }

  get available(): boolean { return !this.closed && !this.quarantined; }

  run(input: CodexAppServerInput, signal: AbortSignal): Promise<CodexAppServerResult> {
    if (!this.available) throw new AppServerFailure('protocol-error');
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
    const work = this.runWithRestart(selected, input, signal).finally(() => {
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

  private async runWithRestart(slot: Slot, input: CodexAppServerInput, signal: AbortSignal): Promise<CodexAppServerResult> {
    const first = await this.runInSlot(slot, input, signal);
    const now = performance.now(), remaining = input.deadline - now;
    if (input.restartAllowed === false || !recoverableProtocolFailure(first) || !this.available || signal.aborted
      || remaining <= CODEX_CLI_MIN_RETRY_WINDOW_MS) return first;
    // The failed process is collected. Leave part of the same turn deadline for the one-shot transport.
    const deadline = now + Math.max(CODEX_CLI_MIN_RETRY_WINDOW_MS, remaining / 2);
    const restarted = await this.runInSlot(slot, { ...input, deadline }, signal);
    return { ...restarted, restartAfter: first.receipt };
  }

  private async runInSlot(slot: Slot, input: CodexAppServerInput, signal: AbortSignal): Promise<CodexAppServerResult> {
    const start = performance.now(), workEnd = input.deadline - CLEANUP_MS;
    if (input.images.length > CODEX_CLI_MAX_IMAGES) throw new AppServerFailure('protocol-error');
    let reason: Failure | null = null;
    let detail: ProtocolFailure | null = null;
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
        workspace = await createPhotoScratchFolder('codex-app');
        const home = await createCodexSubscriptionHome(workspace, input.authFile);
        ensureActive();
        await recheckClaudeExecutable(input.executable, signal, workEnd);
        ensureActive();
        const child = spawn(input.executable.path, appServerArgs(input.serviceTier ?? CODEX_CLI_DEFAULT_SERVICE_TIER), {
          cwd: workspace, detached: true, stdio: 'pipe',
          env: { ...codexCliEnvironment(process.env, input.executable.requestedPath), CODEX_HOME: home, CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: '1' },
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
        server.beginTurn();
        server.onProgress = resetInactivity;
        resetInactivity();
      }
      ensureActive();
      output = await server.run(input, signal, reused => {
        ensureActive();
        dispatched = true;
        cacheRouteReused = reused;
      });
      ensureActive();
    } catch (error) {
      reason ??= error instanceof AppServerFailure ? error.reason : 'protocol-error';
      if (reason === 'protocol-error') detail = (error instanceof AppServerFailure ? error.protocolFailure : null) ?? { category: 'local-setup' };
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
      ...cleanup, retainedWorkspace: cleanup.workspaceRemoved === false ? server?.workspace ?? workspace : null,
      failure: reason, protocolFailure: detail, upstreamRetries: Object.freeze({ ...server?.upstreamRetries }),
    };
    return { ...(reason === null ? output : { stdout: new Uint8Array(), lastMessage: new Uint8Array() }), receipt, ...(server?.usageLimited ? { usageLimited: true as const } : {}), ...(server?.quotaExhausted ? { quotaExhausted: true as const, ...(server.quotaResetsAtMs === null ? {} : { quotaResetsAtMs: server.quotaResetsAtMs }) } : {}) };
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
