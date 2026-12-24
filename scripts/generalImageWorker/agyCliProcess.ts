/** Owns one pinned Antigravity CLI (`agy acp --stdio`) process group and removes its read-only workspace before returning. */
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import {
  PlannerExecutableChangedError,
  PlannerExecutableProfileError,
  recheckClaudeExecutable,
  verifyClaudeExecutable,
  type VerifiedClaudeExecutable,
} from './claudeCliProcess';
import { CLI_PLANNER_INACTIVITY_TIMEOUT_MS } from './cliPlannerRetry';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_EFFORT,
  AGY_ACP_ID_SET_MODEL,
  classifyAgyFailureText as classifyFailureDiagnostics,
  type AgyAcpExpectedIds,
  type AgyPromptBlock,
} from './agyCliProtocol';

export type { VerifiedClaudeExecutable } from './claudeCliProcess';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Profile and Process Helpers          — Pinned executable profile, process-group collection, and environment filtering.
//   2. Executable Verification and Types    — Version probing, argument building, ACP turn contracts, and diagnostic helpers.
//   3. Single-Turn ACP Runner               — Cold one-shot ACP stdio execution with read-only workspace isolation.
//   4. Warm ACP Server Runner               — Persistent ACP process, session reuse, LRU eviction, and teardown.
// Search for "── N." to jump.

// ── 1. Profile and Process Helpers ──────────────────────────────────────────
/** Abort a silent Antigravity CLI turn after this many ms with zero output activity; distinct from the overall turn timeout so slow streaming turns are never cut short. */
export const AGY_CLI_INACTIVITY_TIMEOUT_MS = CLI_PLANNER_INACTIVITY_TIMEOUT_MS;

export interface AgyCliExecutableProfile {
  readonly version: string;
  readonly versionLine: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** Pinned installed `agy` build (1.5.15); another build requires an explicit `--planner-executable-profile`. */
export const AGY_CLI_PROFILE: AgyCliExecutableProfile = Object.freeze({
  version: '1.5.15',
  versionLine: '1.5.15',
  bytes: 229_617_904,
  sha256: '8097b24de18aba93324ee24d0d3f060906c58ba58562f4f1bd66f380906056a2',
});

export const AGY_CLI_DEFAULT_EXECUTABLE = join(homedir(), '.local', 'bin', 'agy');
export const AGY_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'] as const);
export type AgyCliEffort = typeof AGY_CLI_EFFORTS[number];

const MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{1,80}$/;
const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_STDERR = 256 * 1024;

/** Resolves as soon as `promise` settles or `deadline` (performance.now() clock) arrives, clearing its timer immediately. */
function waitUntilOrSettled(promise: Promise<unknown>, deadline: number): Promise<void> {
  const remaining = deadline - performance.now();
  if (remaining <= 0) return Promise.resolve();
  return new Promise<void>(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, remaining);
    promise.then(finish, finish);
  });
}

/**
 * Waits event-driven for the child's `close` event up to `deadline`, then confirms the detached process group is absent.
 * Only when an orphan grandchild outlives the direct child does it check `groupAbsent` with a short bounded backoff.
 */
async function waitForChildCollection(
  isClosed: () => boolean,
  closePromise: Promise<void>,
  pid: number | null,
  deadline: number,
): Promise<boolean> {
  if (!isClosed()) {
    await waitUntilOrSettled(closePromise, deadline);
  }
  if (!isClosed()) return false;
  if (pid === null) return true;
  let stepMs = 2;
  while (!groupAbsent(pid)) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) return false;
    await new Promise<void>(resolve => setTimeout(resolve, Math.min(stepMs, remaining)));
    stepMs = Math.min(10, stepMs * 2);
  }
  return true;
}

function active(signal: AbortSignal, deadline: number): void {
  if (signal.aborted || performance.now() >= deadline) throw new Error('The planner operation was cancelled.');
}
function groupAbsent(pid: number): boolean {
  try { process.kill(-pid, 0); return false; } catch (error) { return isRecord(error) && error.code === 'ESRCH'; }
}
function killGroup(pid: number, signal: NodeJS.Signals): void {
  try { process.kill(-pid, signal); } catch (error) { if (!isRecord(error) || error.code !== 'ESRCH') throw new Error('The planner process group could not be collected.'); }
}

/**
 * Allow-listed environment: no provider API keys, no NODE_OPTIONS, no terminal colour codes,
 * and background auto-updates frozen so the pinned executable cannot mutate mid-run.
 */
export function agyCliEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const value: NodeJS.ProcessEnv = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']) {
    if (source[key] !== undefined) value[key] = source[key];
  }
  return { ...value, NO_COLOR: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
}

// ── 2. Executable Verification and Types ────────────────────────────────────
export class AgyCliCleanupUncertainError extends Error {
  constructor() {
    super('The planner version process could not be collected.');
    this.name = 'AgyCliCleanupUncertainError';
  }
}

export async function verifyAgyExecutable(
  path: string,
  signal: AbortSignal,
  deadline: number,
  profile: AgyCliExecutableProfile = AGY_CLI_PROFILE,
): Promise<VerifiedClaudeExecutable> {
  const verified = await verifyClaudeExecutable(path, signal, deadline, profile);
  await recheckClaudeExecutable(verified, signal, deadline);
  const now = performance.now();
  const probeDeadline = Math.min(deadline, now + 5000);
  const remaining = probeDeadline - now;
  if (signal.aborted || remaining < 100) throw new Error('The planner operation was cancelled.');
  const workEnd = Math.min(now + 4500, probeDeadline - Math.min(500, remaining / 2));
  const child = spawn(verified.path, ['--version'], { env: agyCliEnvironment(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let size = 0;
  let closed = false;
  let code: number | null = null;
  let failed = false;
  let resolveClose!: () => void;
  const closePromise = new Promise<void>(resolve => { resolveClose = resolve; });
  let resolveWork!: () => void;
  const workPromise = new Promise<void>(resolve => { resolveWork = resolve; });
  const onAbort = () => resolveWork();
  child.stdout.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size <= 1024) output += chunk.toString('utf8');
    else { failed = true; resolveWork(); }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > 1024) { failed = true; resolveWork(); }
  });
  child.once('error', () => {
    failed = true;
    if (child.pid === undefined) { closed = true; resolveClose(); }
    resolveWork();
  });
  child.once('close', value => {
    closed = true;
    code = value;
    resolveClose();
    resolveWork();
  });
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (!closed && !failed && !signal.aborted) {
      await waitUntilOrSettled(workPromise, workEnd);
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  const pid = child.pid ?? null;
  if (pid !== null && !groupAbsent(pid)) {
    try { killGroup(pid, 'SIGTERM'); } catch { failed = true; }
    const termEnd = Math.min(probeDeadline - 50, performance.now() + Math.min(250, Math.max(0, (probeDeadline - performance.now()) / 2)));
    await waitForChildCollection(() => closed, closePromise, pid, termEnd);
    if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { failed = true; }
  }
  const collected = await waitForChildCollection(() => closed, closePromise, pid, probeDeadline);
  if (!collected) throw new AgyCliCleanupUncertainError();
  if (failed || signal.aborted || performance.now() >= workEnd || code !== 0) throw new Error('The planner executable version is not approved.');
  if (output !== profile.versionLine + '\n') {
    throw new PlannerExecutableProfileError(
      'The planner executable version is not approved.',
      verified.path,
      profile.bytes,
      profile.sha256,
      ` It reports ${JSON.stringify(output.trim().slice(0, 80))}; approved is ${JSON.stringify(profile.versionLine)}.`,
    );
  }
  return Object.freeze({ ...verified, build: `${String(profile.bytes)}:${profile.sha256}:${profile.versionLine}` });
}

const AGY_ACP_ARGUMENTS = Object.freeze(['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry']);

/** Fixed argument vector: ACP stdio server with OS sandbox enabled, default customizations and telemetry off, and never --dangerously-skip-permissions. */
export function agyCliArguments(input: Readonly<{ model: string; effort: AgyCliEffort }>): string[] {
  if (!MODEL_PATTERN.test(input.model) || !AGY_CLI_EFFORTS.includes(input.effort)) {
    throw new Error('Invalid planner process configuration.');
  }
  return [...AGY_ACP_ARGUMENTS];
}

export interface AgyProcessReceipt {
  readonly pid: number | null;
  readonly exitCode: number | null;
  readonly seconds: number;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly signalFailures: number;
  readonly groupAbsent: boolean;
  readonly workspaceRemoved: boolean;
  readonly retainedWorkspace: string | null;
  readonly permissionDenials: number;
  readonly failure: 'spawn-error' | 'stdin-error' | 'output-limit' | 'aborted' | 'deadline' | 'inactivity' | 'protocol-error' | 'cleanup-uncertain' | 'executable-changed' | null;
  /** Sanitized diagnostic reason recorded only when `failure !== null` so protocol and transport errors carry their cause. */
  readonly errorDetail?: string;
}

export interface AgyProcessResult {
  readonly stdout: Uint8Array;
  readonly receipt: AgyProcessReceipt;
  readonly expectedIds?: AgyAcpExpectedIds;
  /** ACP sessionId that served this turn (set by the warm runner once a session is opened or reused). */
  readonly sessionId?: string;
  /** True when this turn reused an already-open warm ACP session rather than opening a fresh session/new. */
  readonly sessionReused?: boolean;
  readonly notSignedIn?: true;
  readonly usageLimited?: true;
  /** A used-up quota that waiting a moment will not cure; always set alongside `usageLimited`. */
  readonly quotaExhausted?: true;
  /**
   * This turn's OWN session/prompt was answered with an error before the turn received any reply, thought, tool or
   * permission frame: agy refused the prompt and no model turn ran. Never set from shared server diagnostics, so a
   * sibling failed by another turn's error never carries it.
   */
  readonly ownPromptRefused?: true;
  /** With `ownPromptRefused`: that turn's own prompt error (JSON, at most 512 chars), the only text its cause is read from. */
  readonly ownPromptError?: string;
  /**
   * Set only by a runner that knows this turn's session/prompt was never written to agy, so nothing of it left this
   * process. Absent means it may have been sent: a failure without this mark keeps its hold.
   */
  readonly promptNeverSent?: true;
}

/** Session updates that are session bookkeeping, not the start of a model reply. */
const NON_REPLY_SESSION_UPDATES: ReadonlySet<unknown> = new Set(['config_option_update', 'available_commands_update', 'current_mode_update']);

export interface AgyAcpRunner {
  runTurn(input: AgyProcessInput, signal: AbortSignal): Promise<AgyProcessResult>;
  /**
   * Starts the shared server and opens and closes one empty session, so the first turn finds both ready. Sends no prompt,
   * system text or image. Rejects on any failure; the next turn then starts its own server as if this never ran.
   */
  warmup?(executable: VerifiedClaudeExecutable, signal: AbortSignal, deadline: number): Promise<void>;
  /** Closes and evicts an idle warm ACP session for `key`, if one is open. */
  closeSession?(key: string): Promise<void>;
  /** Refuses every start until `resume`: a cleanup could not be proved, here or in the caller's own check of the program. */
  halt?(): void;
  /** Ends a halt, unless a process whose cleanup was not proved is still there; then it stays halted and returns false. */
  resume?(): boolean;
  /** Collects the server. Rejects while any process or workspace is not proved gone, however long ago that happened. */
  close(): Promise<void>;
}

export interface AgyProcessInput {
  readonly executable: VerifiedClaudeExecutable;
  readonly model: string;
  readonly effort: AgyCliEffort;
  readonly systemAppend: string;
  readonly promptBlocks: readonly AgyPromptBlock[];
  /** Optional warm-session scope key; turns sharing an idle key reuse one ACP session so prompt caching hits. */
  readonly sessionKey?: string;
  /** Session ID that `continuationPromptBlocks` was prepared against; mismatch falls back automatically to full `promptBlocks`. */
  readonly expectedSessionId?: string;
  /** Compact delta prompt blocks sent ONLY when reusing the live session matching `expectedSessionId`. */
  readonly continuationPromptBlocks?: readonly AgyPromptBlock[];
  /** performance.now() clock; work stops 4 s early so TERM/KILL collection and workspace removal fit inside it. */
  readonly deadline: number;
  /** Maximum silence on the ACP output stream before treating the turn as hung (default AGY_CLI_INACTIVITY_TIMEOUT_MS). */
  readonly inactivityTimeoutMs?: number;
  readonly onStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
}

function findConfigOption(configOptions: unknown, id: string): { currentValue?: string; values: string[] } | null {
  if (!Array.isArray(configOptions)) return null;
  for (const item of configOptions) {
    if (!isRecord(item) || item.id !== id) continue;
    const options = Array.isArray(item.options) ? item.options : [];
    const values = options.flatMap(opt => (isRecord(opt) && typeof opt.value === 'string' ? [opt.value] : []));
    return {
      currentValue: typeof item.currentValue === 'string' ? item.currentValue : undefined,
      values,
    };
  }
  return null;
}

function rejectPermissionResponse(id: unknown, params: unknown): string {
  const options = isRecord(params) && Array.isArray(params.options) ? params.options : [];
  let denyOptionId: string | null = null;
  for (const opt of options) {
    if (!isRecord(opt) || typeof opt.optionId !== 'string') continue;
    if (opt.kind === 'reject_always' || opt.kind === 'reject_once') {
      denyOptionId = opt.optionId;
      if (opt.kind === 'reject_once') break;
    }
  }
  const outcome = denyOptionId !== null
    ? { outcome: 'selected', optionId: denyOptionId }
    : { outcome: 'cancelled' };
  return JSON.stringify({ jsonrpc: '2.0', id, result: { outcome } }) + '\n';
}

function selectThoughtLevel(values: readonly string[], requested: AgyCliEffort): string | null {
  if (values.includes(requested)) return requested;
  const requestedRank = AGY_CLI_EFFORTS.indexOf(requested);
  const ranked = values
    .filter((v): v is AgyCliEffort => (AGY_CLI_EFFORTS as readonly string[]).includes(v))
    .sort((a, b) => AGY_CLI_EFFORTS.indexOf(a) - AGY_CLI_EFFORTS.indexOf(b));
  if (ranked.length === 0) return null;
  for (const candidate of ranked) {
    if (AGY_CLI_EFFORTS.indexOf(candidate) >= requestedRank) return candidate;
  }
  return ranked[ranked.length - 1]!;
}

async function removeWorkspaceBounded(workspace: string, deadline: number): Promise<boolean> {
  const remaining = Math.max(0, deadline - performance.now());
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chmod(workspace, 0o700)
        .catch(() => undefined)
        .then(() => rm(workspace, { recursive: true, force: false }))
        .then(() => true, () => false),
      new Promise<boolean>(resolve => { cleanupTimer = setTimeout(() => resolve(false), remaining); }),
    ]);
  } finally {
    if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
  }
}

function sanitizeErrorDetail(raw: string): string | undefined {
  const cleaned = raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '••••')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer ••••')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 240) : undefined;
}

// ── 3. Single-Turn ACP Runner ───────────────────────────────────────────────
/** Runs one closed ACP turn against an empty read-only workspace, denying any tool permission request immediately. */
export async function runAgyCliProcess(input: AgyProcessInput, signal: AbortSignal): Promise<AgyProcessResult> {
  active(signal, input.deadline);
  const inactivityTimeoutMs = input.inactivityTimeoutMs ?? AGY_CLI_INACTIVITY_TIMEOUT_MS;
  if (!Number.isSafeInteger(inactivityTimeoutMs) || inactivityTimeoutMs < 50 || inactivityTimeoutMs > 900_000) {
    throw new Error('Invalid planner process configuration.');
  }
  const args = agyCliArguments({ model: input.model, effort: input.effort });
  const start = performance.now();
  const workspace = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-'));
  let child: ReturnType<typeof spawn> | null = null;
  let pid: number | null = null;
  let exitCode: number | null = null;
  let closed = false;
  let absent = true;
  let removed = false;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let signalFailures = 0;
  let permissionDenials = 0;
  let failure: AgyProcessReceipt['failure'] = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  let promptDone = false;
  let protocolErrored = false;
  let sessionId: string | null = null;
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let errorText = '';
  let replyStarted = false;
  let ownPromptRefused = false;
  let ownPromptError = '';
  let resolveClose!: () => void;
  const closePromise = new Promise<void>(resolve => { resolveClose = resolve; });
  let resolveWork!: () => void;
  const workPromise = new Promise<void>(resolve => { resolveWork = resolve; });

  const clearInactivity = () => {
    if (inactivityTimer !== null) {
      clearTimeout(inactivityTimer);
      inactivityTimer = null;
    }
  };

  const sendCancelIfActive = () => {
    if (sessionId !== null && child?.stdin && !child.stdin.destroyed && !child.stdin.writableEnded) {
      try {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }) + '\n');
      } catch { /* Best-effort cancel before group teardown. */ }
    }
  };

  const stop = (reason: NonNullable<AgyProcessReceipt['failure']>) => {
    failure ??= reason;
    clearInactivity();
    if (reason === 'aborted' || reason === 'deadline' || reason === 'inactivity') sendCancelIfActive();
    if (pid !== null) try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
    resolveWork();
  };
  const armInactivity = () => {
    clearInactivity();
    if (failure === null && !promptDone && !protocolErrored) {
      inactivityTimer = setTimeout(() => stop('inactivity'), inactivityTimeoutMs);
    }
  };
  const abort = () => stop('aborted');
  const workEnd = input.deadline - 4000;

  try {
    // Empty workspace made read-only before launch so neither the agent nor any sandboxed helper can write into cwd.
    await chmod(workspace, 0o500);
    await recheckClaudeExecutable(input.executable, signal, workEnd);
    input.beforeDispatch?.();
    active(signal, workEnd);

    child = spawn(input.executable.path, args, { cwd: workspace, env: agyCliEnvironment(), detached: true, stdio: 'pipe' });
    pid = child.pid ?? null;
    absent = false;
    if (pid !== null) try { void Promise.resolve(input.onStart?.(pid)).catch(() => undefined); } catch { /* Observers do not control the child. */ }

    const sendJson = (payload: Record<string, unknown>) => {
      if (!child?.stdin || child.stdin.destroyed || child.stdin.writableEnded) return;
      child.stdin.write(JSON.stringify(payload) + '\n');
    };

    let lineBuffer = '';
    let latestConfigOptions: unknown = null;

    const sendPrompt = () => {
      if (sessionId === null) { protocolErrored = true; clearInactivity(); child?.stdin?.end(); resolveWork(); return; }
      sendJson({
        jsonrpc: '2.0',
        id: AGY_ACP_ID_PROMPT,
        method: 'session/prompt',
        params: {
          sessionId,
          prompt: input.promptBlocks,
        },
      });
    };

    const advanceAfterModel = () => {
      const thoughtOpt = findConfigOption(latestConfigOptions, 'thought_level');
      const targetEffort = thoughtOpt ? selectThoughtLevel(thoughtOpt.values, input.effort) : null;
      if (sessionId !== null && thoughtOpt && targetEffort !== null && thoughtOpt.currentValue !== targetEffort) {
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SET_EFFORT,
          method: 'session/set_config_option',
          params: { sessionId, configId: 'thought_level', value: targetEffort },
        });
      } else {
        sendPrompt();
      }
    };

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (!isRecord(msg)) return;

      if (msg.method === 'session/request_permission' && msg.id !== undefined) {
        permissionDenials += 1;
        replyStarted = true;
        if (child?.stdin && !child.stdin.destroyed && !child.stdin.writableEnded) {
          child.stdin.write(rejectPermissionResponse(msg.id, msg.params));
        }
        return;
      }

      if (msg.method === 'session/update' && isRecord(msg.params) && isRecord(msg.params.update)) {
        if (!NON_REPLY_SESSION_UPDATES.has(msg.params.update.sessionUpdate)) replyStarted = true;
        if (msg.params.update.sessionUpdate === 'config_option_update') {
          latestConfigOptions = msg.params.update.configOptions;
        }
        return;
      }

      if (msg.error !== undefined) {
        protocolErrored = true;
        if (msg.id === AGY_ACP_ID_PROMPT && !replyStarted) {
          ownPromptRefused = true;
          ownPromptError = JSON.stringify(msg.error).slice(0, 512);
        }
        clearInactivity();
        errorText += ` ${JSON.stringify(msg.error).slice(0, 512)}`;
        child?.stdin?.end();
        resolveWork();
        return;
      }

      if (msg.id === AGY_ACP_ID_INITIALIZE && isRecord(msg.result)) {
        // Pinned agy 1.5.13 parses _meta.disableBuiltInTools as a bool but logs that the default agent does not support
        // disabling built-in tools yet and keeps them; read-only isolation remains enforced by --sandbox, 0o500 cwd,
        // mcpServers: [], immediate permission denial, and stream admission rejecting any tool_call.
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SESSION_NEW,
          method: 'session/new',
          params: {
            cwd: workspace,
            mcpServers: [],
            _meta: {
              antigravity: {
                systemPrompt: { append: input.systemAppend },
              },
            },
          },
        });
        return;
      }

      if (msg.id === AGY_ACP_ID_SESSION_NEW && isRecord(msg.result)) {
        if (typeof msg.result.sessionId !== 'string' || !msg.result.sessionId) {
          protocolErrored = true;
          clearInactivity();
          child?.stdin?.end();
          resolveWork();
          return;
        }
        sessionId = msg.result.sessionId;
        latestConfigOptions = msg.result.configOptions;
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SET_MODEL,
          method: 'session/set_model',
          params: { sessionId, modelId: input.model },
        });
        return;
      }

      if (msg.id === AGY_ACP_ID_SET_MODEL) {
        // Do not switch into mode='plan': agy's /plan prompt tells the model to explore the workspace and ask questions,
        // directly conflicting with our JSON-only, zero-tool contract.
        advanceAfterModel();
        return;
      }

      if (msg.id === AGY_ACP_ID_SET_EFFORT) {
        sendPrompt();
        return;
      }

      if (msg.id === AGY_ACP_ID_PROMPT) {
        promptDone = true;
        clearInactivity();
        child?.stdin?.end();
        resolveWork();
      }
    };

    child.once('close', code => { exitCode = code; closed = true; clearInactivity(); resolveClose(); resolveWork(); });
    child.once('error', () => { if (pid === null) { closed = true; resolveClose(); } stop('spawn-error'); });
    child.stdin!.on('error', () => { if (!promptDone && !protocolErrored) stop('stdin-error'); });
    child.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.length > 0 && failure === null && !promptDone) armInactivity();
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT) { stop('output-limit'); return; }
      stdoutChunks.push(Buffer.from(chunk));
      lineBuffer += chunk.toString('utf8');
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    });
    child.stderr!.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > MAX_STDERR) { stop('output-limit'); return; }
      stderrChunks.push(Buffer.from(chunk));
    });

    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => stop('deadline'), Math.max(0, workEnd - performance.now()));
    armInactivity();

    if (signal.aborted) {
      abort();
    } else {
      sendJson({
        jsonrpc: '2.0',
        id: AGY_ACP_ID_INITIALIZE,
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: {} },
      });
    }

    if (!closed && !promptDone && !protocolErrored && failure === null) {
      await waitUntilOrSettled(workPromise, workEnd);
    }
    if ((promptDone || protocolErrored) && !closed && failure === null) {
      // Allow the stdio ACP server a brief window to exit cleanly on stdin EOF before group teardown.
      const graceEnd = Math.min(performance.now() + 500, workEnd);
      await waitUntilOrSettled(closePromise, graceEnd);
    }
    if (!closed && !promptDone && !protocolErrored && failure === null) stop('deadline');
  } catch {
    failure ??= signal.aborted ? 'aborted' : performance.now() >= workEnd ? 'deadline' : 'spawn-error';
  } finally {
    if (timer) clearTimeout(timer);
    clearInactivity();
    signal.removeEventListener('abort', abort);
    if (child) {
      if (pid !== null && !groupAbsent(pid)) {
        try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
        const termEnd = Math.min(performance.now() + 3000, input.deadline - 500);
        await waitForChildCollection(() => closed, closePromise, pid, termEnd);
        if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { signalFailures += 1; }
      }
      const collectEnd = Math.min(performance.now() + 500, input.deadline);
      absent = await waitForChildCollection(() => closed, closePromise, pid, collectEnd);
    }
    if (absent) {
      removed = await removeWorkspaceBounded(workspace, input.deadline);
    }
    if (!absent || !removed) failure = 'cleanup-uncertain';
    else if (signal.aborted) failure = 'aborted';
    else if (performance.now() >= input.deadline) failure ??= 'deadline';
    else if (protocolErrored && failure === null) failure = 'protocol-error';
  }

  // An ACP stdio server normally stays resident until stdin EOF or SIGTERM; once the prompt response arrived cleanly,
  // a signal-terminated shutdown (exitCode === null) is expected after group collection succeeds.
  const succeeded = failure === null && promptDone && (exitCode === 0 || exitCode === null);
  const combinedDiag = !succeeded
    ? `${errorText} ${Buffer.concat(stderrChunks).subarray(0, 16_384).toString('utf8')}`
    : '';
  const errorDetail = !succeeded ? sanitizeErrorDetail(combinedDiag) : undefined;
  const receipt: AgyProcessReceipt = Object.freeze({
    pid,
    exitCode: succeeded && exitCode === null ? 0 : exitCode,
    seconds: (performance.now() - start) / 1000,
    stdoutBytes,
    stderrBytes,
    signalFailures,
    groupAbsent: absent,
    workspaceRemoved: removed,
    retainedWorkspace: removed ? null : workspace,
    permissionDenials,
    failure,
    ...(errorDetail ? { errorDetail } : {}),
  });

  const { notSignedIn, usageLimited, quotaExhausted } = succeeded
    ? { notSignedIn: false, usageLimited: false, quotaExhausted: false }
    : classifyFailureDiagnostics(combinedDiag);

  return Object.freeze({
    stdout: succeeded ? Buffer.concat(stdoutChunks) : new Uint8Array(),
    receipt,
    ...(notSignedIn ? { notSignedIn: true as const } : {}),
    ...(usageLimited ? { usageLimited: true as const } : {}),
    ...(quotaExhausted ? { quotaExhausted: true as const } : {}),
    ...(!succeeded && ownPromptRefused ? { ownPromptRefused: true as const, ownPromptError } : {}),
  });
}

// ── 4. Warm ACP Server Runner ───────────────────────────────────────────────
interface PendingRpcEntry {
  readonly resolve: (value: Readonly<{ msg: Record<string, unknown>; rawLine: string }>) => void;
  readonly reject: (error: Error) => void;
  readonly onSync?: (msg: Record<string, unknown>, rawLine: string) => void;
}

interface WarmTurnState {
  readonly frames: string[];
  stdoutBytes: number;
  permissionDenials: number;
  sessionId: string | null;
  latestConfigOptions: unknown;
  promptDone: boolean;
  failure: AgyProcessReceipt['failure'];
  errorText: string;
  /** Any reply, thought, tool or permission frame arrived for this turn's session. */
  replyStarted: boolean;
  /** This turn's own session/prompt response was an error. */
  promptErrored: boolean;
  /** This turn's own session/prompt error (JSON, at most 512 chars). */
  promptErrorText: string;
  /** What agy wrote to stderr since this turn took the server, and since its start when this turn started it. */
  errorOutput: string;
  onActivity?: () => void;
  failTurn?: (reason: NonNullable<AgyProcessReceipt['failure']>) => void;
}

interface WarmAcpSession {
  readonly key: string;
  readonly sessionId: string;
  readonly sessionNewId: number;
  readonly sessionNewFrameLine: string;
  readonly setModelId: number;
  readonly setModelFrameLine: string;
  readonly setEffortId: number | null;
  readonly setEffortFrameLine: string | null;
  inFlight: boolean;
  lastUsedAt: number;
}

interface WarmAcpServer {
  readonly executable: VerifiedClaudeExecutable;
  readonly serverWorkspace: string;
  readonly child: ReturnType<typeof spawn>;
  readonly pid: number | null;
  readonly closePromise: Promise<void>;
  readonly resolveClose: () => void;
  exitCode: number | null;
  closed: boolean;
  broken: boolean;
  brokenReason: NonNullable<AgyProcessReceipt['failure']> | null;
  nextId: number;
  initFrameLine: string | null;
  stderrTail: string;
  stderrBytes: number;
  readonly pending: Map<number, PendingRpcEntry>;
  readonly sessions: Map<string, WarmTurnState>;
  readonly warmSessions: Map<string, WarmAcpSession>;
  readonly turns: Set<WarmTurnState>;
  /** Turns still collecting `errorOutput`. A turn stays here until its result is built, after `turns` has let it go: a dying agy's last line comes late. */
  readonly listening: Set<WarmTurnState>;
  /** Settles once, when the lifecycle owner has collected this server. */
  readonly collected: Promise<ServerCollection>;
  readonly resolveCollected: (value: ServerCollection) => void;
}

type ServerCollection = Readonly<{ groupAbsent: boolean; workspaceRemoved: boolean; signalFailures: number }>;

const WARM_SESSION_CLOSE_TIMEOUT_MS = 3500;
const MAX_STDERR_TAIL_CHARS = 16_384;
/** Maximum idle warm ACP sessions kept open concurrently per warm server before LRU eviction. */
const MAX_WARM_SESSIONS = 4;

/**
 * Keeps one warm `agy acp --stdio` server process per worker.
 * - Without `sessionKey`: runs an isolated ephemeral session (`session/new` -> `session/set_model` -> optional `thought_level` -> `session/prompt` -> `session/close`).
 * - With `sessionKey`: reuses one warm ACP session across sequential turns sharing that key so `agy`'s per-session KV prompt cache hits, while still isolating concurrent calls, evicting on any error/abort/tool attempt, and verifying every turn transcript through `admitAgyStream`.
 */
export function createAgyAcpWarmRunner(): AgyAcpRunner {
  let currentServer: WarmAcpServer | null = null;
  // One owner for start, replace, clean up and close: each runs alone, in order, inside `exclusive`. Only code running
  // there may start a process, collect one, or set `currentServer`, so none of them can miss what another is doing.
  let lifecycle: Promise<unknown> = Promise.resolve();
  /** No process starts while this is set. */
  let halted = false;
  /** Servers whose process or workspace was not proved gone. */
  let unproved: WarmAcpServer[] = [];
  let runnerClosed = false;
  const runnerAbort = new AbortController();

  const sendRaw = (server: WarmAcpServer, text: string): boolean => {
    if (server.closed || server.broken || !server.child.stdin || server.child.stdin.destroyed || server.child.stdin.writableEnded) {
      return false;
    }
    try {
      server.child.stdin.write(text);
      return true;
    } catch {
      return false;
    }
  };

  const failServer = (server: WarmAcpServer, reason: NonNullable<AgyProcessReceipt['failure']>, detail?: string) => {
    if (!server.broken) {
      server.broken = true;
      server.brokenReason = reason;
      if (detail) {
        server.stderrTail = `${detail} ${server.stderrTail}`.slice(0, MAX_STDERR_TAIL_CHARS);
      }
    }
    const err = new Error(`ACP server failed: ${reason}${detail ? ` (${detail})` : ''}`);
    for (const entry of server.pending.values()) entry.reject(err);
    server.pending.clear();
    for (const turn of server.turns) {
      if (detail && !turn.errorText) turn.errorText = detail;
      turn.failTurn?.(reason);
    }
  };

  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = lifecycle.then(work);
    lifecycle = run.catch(() => undefined);
    return run;
  };

  /** Only inside `exclusive`. Stops a server and proves it gone; when it cannot, nothing starts after it. */
  const collectServer = async (server: WarmAcpServer, deadline: number): Promise<void> => {
    server.broken = true;
    if (currentServer === server) currentServer = null;
    const outcome = await (async (): Promise<ServerCollection> => {
      let signalFailures = 0;
      const pid = server.pid;
      try {
        if (server.child.stdin && !server.child.stdin.destroyed && !server.child.stdin.writableEnded) {
          server.child.stdin.end();
        }
      } catch { /* Ignore stdin close error during teardown. */ }
      if (!server.closed && server.brokenReason !== 'output-limit') {
        const graceEnd = Math.min(performance.now() + 250, deadline - 1000);
        await waitUntilOrSettled(server.closePromise, graceEnd);
      }
      if (pid !== null && !groupAbsent(pid)) {
        try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
        const termEnd = Math.min(performance.now() + 2500, deadline - 500);
        await waitForChildCollection(() => server.closed, server.closePromise, pid, termEnd);
        if (!groupAbsent(pid)) {
          try { killGroup(pid, 'SIGKILL'); } catch { signalFailures += 1; }
        }
      }
      const collectEnd = Math.min(performance.now() + 500, deadline);
      const absent = await waitForChildCollection(() => server.closed, server.closePromise, pid, collectEnd);
      const workspaceRemoved = absent ? await removeWorkspaceBounded(server.serverWorkspace, Math.max(deadline, performance.now() + 500)) : false;
      return Object.freeze({ groupAbsent: absent, workspaceRemoved, signalFailures });
    })().catch((): ServerCollection => Object.freeze({ groupAbsent: false, workspaceRemoved: false, signalFailures: 0 }));
    const proved = outcome.groupAbsent && outcome.workspaceRemoved;
    if (!proved) { halted = true; unproved.push(server); }
    server.resolveCollected(outcome);
    if (!proved) throw new AgyCliCleanupUncertainError();
  };

  /** Has the owner collect a server in its turn. A replacement may collect it first; every caller sees the one outcome. */
  const retireServer = (server: WarmAcpServer, budgetMs: number, deadline = 0): Promise<ServerCollection> => {
    void exclusive(async () => {
      if (currentServer === server) await collectServer(server, Math.max(deadline, performance.now() + budgetMs));
    }).catch(() => undefined);
    return server.collected;
  };

  const sendRpc = (
    server: WarmAcpServer,
    method: string,
    params: Record<string, unknown>,
    options: Readonly<{ onSync?: (msg: Record<string, unknown>, rawLine: string) => void; timeoutMs?: number; signal?: AbortSignal }> = {},
  ): Readonly<{ id: number; promise: Promise<Readonly<{ msg: Record<string, unknown>; rawLine: string }>> }> => {
    const id = server.nextId++;
    const promise = new Promise<Readonly<{ msg: Record<string, unknown>; rawLine: string }>>((resolve, reject) => {
      if (server.broken || server.closed) {
        reject(new Error('ACP server is not running.'));
        return;
      }
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer !== null) { clearTimeout(timer); timer = null; }
        options.signal?.removeEventListener('abort', onAbort);
      };
      const finishResolve = (value: Readonly<{ msg: Record<string, unknown>; rawLine: string }>) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };
      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onAbort = () => {
        server.pending.delete(id);
        finishReject(new Error('aborted'));
      };
      if (options.signal) {
        if (options.signal.aborted) {
          finishReject(new Error('aborted'));
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => {
          server.pending.delete(id);
          finishReject(new Error('timeout'));
        }, Math.max(0, options.timeoutMs));
      }
      server.pending.set(id, { resolve: finishResolve, reject: finishReject, onSync: options.onSync });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      if (!sendRaw(server, payload)) {
        server.pending.delete(id);
        finishReject(new Error('stdin-error'));
      }
    });
    return { id, promise };
  };

  const spawnAndInitialize = async (
    executable: VerifiedClaudeExecutable,
    args: readonly string[],
    deadline: number,
    signal: AbortSignal,
  ): Promise<WarmAcpServer> => {
    const serverWorkspace = await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-srv-'));
    await chmod(serverWorkspace, 0o500);
    try {
      await recheckClaudeExecutable(executable, signal, deadline);
      if (runnerClosed) throw new Error('ACP runner is closed.');
    } catch (error) {
      await removeWorkspaceBounded(serverWorkspace, performance.now() + 500);
      throw error;
    }
    const child = spawn(executable.path, [...args], {
      cwd: serverWorkspace,
      env: agyCliEnvironment(),
      detached: true,
      stdio: 'pipe',
    });
    let resolveClose!: () => void;
    const closePromise = new Promise<void>(resolve => { resolveClose = resolve; });
    let resolveCollected!: (value: ServerCollection) => void;
    const collected = new Promise<ServerCollection>(resolve => { resolveCollected = resolve; });
    const server: WarmAcpServer = {
      executable,
      serverWorkspace,
      child,
      pid: child.pid ?? null,
      closePromise,
      resolveClose,
      exitCode: null,
      closed: false,
      broken: false,
      brokenReason: null,
      nextId: AGY_ACP_ID_INITIALIZE,
      initFrameLine: null,
      stderrTail: '',
      stderrBytes: 0,
      pending: new Map(),
      sessions: new Map(),
      warmSessions: new Map(),
      turns: new Set(),
      listening: new Set(),
      collected,
      resolveCollected,
    };

    let lineBuffer = '';
    const handleLine = (line: string) => {
      if (!line.trim()) return;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        failServer(server, 'protocol-error', `invalid-json-line: ${line.slice(0, 120)}`);
        return;
      }
      if (!isRecord(msg) || msg.jsonrpc !== '2.0') {
        failServer(server, 'protocol-error', `non-jsonrpc-frame: ${line.slice(0, 120)}`);
        return;
      }

      if (msg.method === 'session/request_permission' && msg.id !== undefined) {
        // Deny every permission request immediately, regardless of session state.
        sendRaw(server, rejectPermissionResponse(msg.id, msg.params));
        const sid = isRecord(msg.params) && typeof msg.params.sessionId === 'string' ? msg.params.sessionId : null;
        const turn = sid ? server.sessions.get(sid) : undefined;
        if (turn && !turn.promptDone) {
          turn.permissionDenials += 1;
          turn.replyStarted = true;
          const bytes = Buffer.byteLength(line) + 1;
          turn.stdoutBytes += bytes;
          if (turn.stdoutBytes > MAX_STDOUT) {
            turn.failTurn?.('output-limit');
          } else {
            turn.frames.push(line);
            turn.onActivity?.();
          }
        }
        return;
      }

      if (msg.method === 'session/update') {
        const params = isRecord(msg.params) ? msg.params : null;
        const sid = params && typeof params.sessionId === 'string' ? params.sessionId : null;
        // Strict session routing: updates are delivered only to the turn owning `params.sessionId`.
        const turn = sid ? server.sessions.get(sid) : undefined;
        if (!turn || turn.promptDone) return;
        if (!params || !isRecord(params.update) || !NON_REPLY_SESSION_UPDATES.has(params.update.sessionUpdate)) turn.replyStarted = true;
        const bytes = Buffer.byteLength(line) + 1;
        turn.stdoutBytes += bytes;
        if (turn.stdoutBytes > MAX_STDOUT) {
          turn.failTurn?.('output-limit');
          return;
        }
        turn.frames.push(line);
        turn.onActivity?.();
        if (params && isRecord(params.update) && params.update.sessionUpdate === 'config_option_update') {
          turn.latestConfigOptions = params.update.configOptions;
        }
        return;
      }

      if (typeof msg.method === 'string') {
        if (msg.id !== undefined) {
          sendRaw(server, JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not supported' } }) + '\n');
        }
        const sid = isRecord(msg.params) && typeof msg.params.sessionId === 'string' ? msg.params.sessionId : null;
        const turn = sid ? server.sessions.get(sid) : undefined;
        if (turn && !turn.promptDone) {
          turn.replyStarted = true;
          turn.frames.push(line);
          turn.failTurn?.('protocol-error');
        }
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = server.pending.get(msg.id);
        if (!entry) return;
        server.pending.delete(msg.id);
        entry.onSync?.(msg, line);
        entry.resolve({ msg, rawLine: line });
      }
    };

    child.once('close', code => {
      server.exitCode = code;
      server.closed = true;
      server.resolveClose();
      failServer(server, server.brokenReason ?? 'protocol-error', `server-closed(code=${String(code)})`);
    });
    child.once('error', () => {
      if (server.pid === null) {
        server.closed = true;
        server.resolveClose();
      }
      failServer(server, 'spawn-error');
    });
    child.stdin!.on('error', () => {
      if (!server.closed) failServer(server, 'stdin-error');
    });
    child.stdout!.on('data', (chunk: Buffer) => {
      lineBuffer += chunk.toString('utf8');
      if (Buffer.byteLength(lineBuffer) > MAX_STDOUT) {
        lineBuffer = '';
        failServer(server, 'output-limit');
        return;
      }
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    });
    child.stderr!.on('data', (chunk: Buffer) => {
      server.stderrBytes += chunk.length;
      const text = chunk.toString('utf8');
      server.stderrTail = (server.stderrTail + text).slice(-MAX_STDERR_TAIL_CHARS);
      for (const turn of server.listening) turn.errorOutput = (turn.errorOutput + text).slice(-MAX_STDERR_TAIL_CHARS);
    });

    try {
      // The file may have been swapped between the check above and the start. Unchanged now means the approved file is what
      // was started; anything else is stopped before it is sent a frame.
      await recheckClaudeExecutable(executable, signal, deadline);
      const initTimeout = Math.max(500, deadline - performance.now() - 4000);
      const initSignal = AbortSignal.any([signal, runnerAbort.signal]);
      const { promise } = sendRpc(
        server,
        'initialize',
        { protocolVersion: 1, clientCapabilities: {} },
        { timeoutMs: initTimeout, signal: initSignal },
      );
      const { msg, rawLine } = await promise;
      if (msg.error !== undefined || !isRecord(msg.result)) {
        const errText = msg.error !== undefined ? JSON.stringify(msg.error).slice(0, 512) : 'invalid initialize result';
        server.stderrTail = `${errText} ${server.stderrTail}`.slice(0, MAX_STDERR_TAIL_CHARS);
        failServer(server, 'protocol-error');
        throw new Error(`initialize:${errText}`);
      }
      // A script is read by its interpreter only after the start, so look once more before any request reaches it.
      await recheckClaudeExecutable(executable, signal, deadline);
      server.initFrameLine = rawLine;
      return server;
    } catch (error) {
      await collectServer(server, Math.max(deadline, performance.now() + 3000));
      if (error instanceof PlannerExecutableChangedError) throw error;
      const detail = error instanceof Error ? error.message : '';
      const combined = `${detail} ${server.stderrTail}`.trim();
      throw new Error(detail.startsWith('initialize:') ? `initialize:${combined.slice('initialize:'.length)}` : `boot:${combined}`);
    }
  };

  /**
   * The running server when it is the approved build, else a new one after the old is proved gone. `claim` runs before the
   * owner takes its next step, so a server handed to a turn is never seen as idle. A caller aborted before its turn came
   * is let go at once; one whose own start is under way waits for that start to be cleaned up.
   */
  const acquireServer = (
    executable: VerifiedClaudeExecutable,
    args: readonly string[],
    deadline: number,
    signal: AbortSignal,
    claim?: (server: WarmAcpServer, started: boolean) => void,
  ): Promise<WarmAcpServer> => new Promise((resolve, reject) => {
    let begun = false;
    const onAbort = () => { if (!begun) reject(new Error('aborted')); };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    exclusive(async () => {
      begun = true;
      signal.removeEventListener('abort', onAbort);
      if (signal.aborted) throw new Error('aborted');
      if (runnerClosed) throw new Error('ACP runner is closed.');
      if (halted) throw new AgyCliCleanupUncertainError();
      // A reinstall of the same build keeps the running process and its open turns: `executable` passed the full check as
      // that build, and the process was started from a file that passed the same check.
      const sameBuild = (running: VerifiedClaudeExecutable) =>
        running.identity === executable.identity || (executable.build !== undefined && running.build === executable.build);
      let server = currentServer;
      let started = false;
      if (server === null || server.broken || server.closed || !sameBuild(server.executable)) {
        if (server) await collectServer(server, Math.max(deadline, performance.now() + 3000));
        server = await spawnAndInitialize(executable, args, deadline, signal);
        currentServer = server;
        started = true;
        if (runnerClosed) {
          await collectServer(server, performance.now() + 3000);
          throw new Error('ACP runner is closed.');
        }
      }
      claim?.(server, started);
      return server;
    }).then(resolve, reject);
  });

  const closeRemoteSession = async (
    server: WarmAcpServer,
    sessionId: string,
    timeoutMs: number,
    fallbackFailure: NonNullable<AgyProcessReceipt['failure']> = 'protocol-error',
  ): Promise<void> => {
    if (server.broken || server.closed) return;
    try {
      const closeRpc = sendRpc(
        server,
        'session/close',
        { sessionId },
        { timeoutMs },
      );
      const closeRes = await closeRpc.promise;
      if (closeRes.msg.error !== undefined) {
        failServer(server, 'protocol-error', `session/close error: ${JSON.stringify(closeRes.msg.error).slice(0, 180)}`);
      }
    } catch (error) {
      // A warm server that hangs or fails on session/close is torn down and respawned on the next turn.
      failServer(server, fallbackFailure, `session/close failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const evictIdleWarmSessionsIfNeeded = async (server: WarmAcpServer, deadline: number): Promise<void> => {
    while (server.warmSessions.size >= MAX_WARM_SESSIONS && !server.broken && !server.closed) {
      let oldest: WarmAcpSession | null = null;
      for (const candidate of server.warmSessions.values()) {
        if (candidate.inFlight) continue;
        if (oldest === null || candidate.lastUsedAt < oldest.lastUsedAt) oldest = candidate;
      }
      if (!oldest) break;
      server.warmSessions.delete(oldest.key);
      const closeBudget = Math.min(WARM_SESSION_CLOSE_TIMEOUT_MS, Math.max(200, deadline - performance.now() - 500));
      await closeRemoteSession(server, oldest.sessionId, closeBudget);
    }
  };

  return {
    async runTurn(input: AgyProcessInput, signal: AbortSignal): Promise<AgyProcessResult> {
      active(signal, input.deadline);
      const inactivityTimeoutMs = input.inactivityTimeoutMs ?? AGY_CLI_INACTIVITY_TIMEOUT_MS;
      if (!Number.isSafeInteger(inactivityTimeoutMs) || inactivityTimeoutMs < 50 || inactivityTimeoutMs > 900_000) {
        throw new Error('Invalid planner process configuration.');
      }
      const args = agyCliArguments({ model: input.model, effort: input.effort });
      const start = performance.now();
      const workEnd = input.deadline - 4000;
      const sessionKey = input.sessionKey;
      // Warm sessions bind to the warm server's 0o500 empty workspace so cwd stays valid across turns;
      // unkeyed ephemeral turns keep an isolated per-turn 0o500 workspace.
      const turnWorkspace = sessionKey === undefined
        ? await mkdtemp(join(await realpath(tmpdir()), 'gia-agy-turn-'))
        : null;
      let server: WarmAcpServer | null = null;
      let pid: number | null = null;
      let removed = false;
      let groupOk = true;
      let signalFailures = 0;
      let expectedIds: AgyAcpExpectedIds | undefined;
      let turnTimer: ReturnType<typeof setTimeout> | null = null;
      let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
      let reusedSession: WarmAcpSession | null = null;
      let newWarmSessionCandidate: WarmAcpSession | null = null;
      let sessionReused = false;
      let promptWritten = false;
      const turnAbort = new AbortController();
      const turn: WarmTurnState = {
        frames: [],
        stdoutBytes: 0,
        permissionDenials: 0,
        sessionId: null,
        latestConfigOptions: null,
        promptDone: false,
        failure: null,
        errorText: '',
        replyStarted: false,
        promptErrored: false,
        promptErrorText: '',
        errorOutput: '',
      };

      const clearInactivity = () => {
        if (inactivityTimer !== null) {
          clearTimeout(inactivityTimer);
          inactivityTimer = null;
        }
      };

      const cancelTurn = (reason: NonNullable<AgyProcessReceipt['failure']>) => {
        clearInactivity();
        if (turn.failure === null) turn.failure = reason;
        if (turn.sessionId !== null && server && !server.broken && !server.closed) {
          sendRaw(server, JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: turn.sessionId } }) + '\n');
        }
        if (!turnAbort.signal.aborted) turnAbort.abort();
      };
      const armInactivity = () => {
        clearInactivity();
        if (turn.failure === null && !turn.promptDone && !turnAbort.signal.aborted) {
          inactivityTimer = setTimeout(() => cancelTurn('inactivity'), inactivityTimeoutMs);
        }
      };
      turn.failTurn = cancelTurn;
      turn.onActivity = armInactivity;
      const onSignalAbort = () => cancelTurn('aborted');

      try {
        if (turnWorkspace !== null) await chmod(turnWorkspace, 0o500);
        await recheckClaudeExecutable(input.executable, signal, workEnd);
        input.beforeDispatch?.();
        active(signal, workEnd);

        signal.addEventListener('abort', onSignalAbort, { once: true });
        turnTimer = setTimeout(() => cancelTurn('deadline'), Math.max(0, workEnd - performance.now()));
        armInactivity();

        try {
          server = await acquireServer(input.executable, args, input.deadline, turnAbort.signal, (acquired, started) => {
            acquired.turns.add(turn);
            acquired.listening.add(turn);
            if (started) turn.errorOutput = acquired.stderrTail;
          });
        } catch (bootErr) {
          const msg = bootErr instanceof Error ? bootErr.message : '';
          if (bootErr instanceof PlannerExecutableChangedError) {
            turn.failure ??= 'executable-changed';
          } else if (bootErr instanceof AgyCliCleanupUncertainError) {
            groupOk = false;
          } else if (msg.startsWith('initialize:')) {
            turn.errorText = msg.slice('initialize:'.length);
            turn.failure ??= 'protocol-error';
          } else {
            if (msg.startsWith('boot:')) turn.errorText = msg.slice('boot:'.length);
            turn.failure ??= signal.aborted ? 'aborted' : performance.now() >= workEnd ? 'deadline' : 'spawn-error';
          }
          throw bootErr;
        }

        pid = server.pid;
        if (pid !== null) {
          try { void Promise.resolve(input.onStart?.(pid)).catch(() => undefined); } catch { /* Observers do not control the child. */ }
        }
        const initLine = server.initFrameLine!;
        turn.frames.push(initLine);
        turn.stdoutBytes = Buffer.byteLength(initLine) + 1;

        const recordFrame = (rawLine: string) => {
          const bytes = Buffer.byteLength(rawLine) + 1;
          turn.stdoutBytes += bytes;
          if (turn.stdoutBytes > MAX_STDOUT) {
            cancelTurn('output-limit');
            return false;
          }
          turn.frames.push(rawLine);
          if (!turn.promptDone) armInactivity();
          return true;
        };

        const existingWarm = sessionKey !== undefined ? server.warmSessions.get(sessionKey) : undefined;
        let sessionNewId: number;
        let setModelId: number;
        let setEffortId: number | null = null;
        let activePromptBlocks: readonly AgyPromptBlock[] = input.promptBlocks;

        if (existingWarm && !existingWarm.inFlight) {
          // Reuse the warm ACP session so Gemini's per-session KV prompt cache hits across turns of the same task/review.
          reusedSession = existingWarm;
          sessionReused = true;
          existingWarm.inFlight = true;
          existingWarm.lastUsedAt = performance.now();
          turn.sessionId = existingWarm.sessionId;
          server.sessions.set(existingWarm.sessionId, turn);
          sessionNewId = existingWarm.sessionNewId;
          setModelId = existingWarm.setModelId;
          setEffortId = existingWarm.setEffortId;
          if (!recordFrame(existingWarm.sessionNewFrameLine) || !recordFrame(existingWarm.setModelFrameLine)) {
            throw new Error('output-limit');
          }
          if (existingWarm.setEffortFrameLine !== null && !recordFrame(existingWarm.setEffortFrameLine)) {
            throw new Error('output-limit');
          }
          // Send compact continuation blocks ONLY when the reused sessionId matches the state they were built against.
          if (input.continuationPromptBlocks !== undefined && input.expectedSessionId === existingWarm.sessionId) {
            activePromptBlocks = input.continuationPromptBlocks;
          }
        } else {
          // Cold session creation (either unkeyed, first turn for sessionKey, or concurrent collision on a busy key).
          const canKeepWarm = sessionKey !== undefined && existingWarm === undefined;
          if (canKeepWarm) {
            await evictIdleWarmSessionsIfNeeded(server, input.deadline);
            if (server.broken || server.closed) {
              turn.failure ??= 'protocol-error';
              throw new Error('ACP server closed during eviction');
            }
          }
          const sessionCwd = turnWorkspace ?? server.serverWorkspace;
          let sessionNewFrameLine = '';
          let setModelFrameLine = '';
          let setEffortFrameLine: string | null = null;

          // 1. session/new with 0o500 read-only workspace cwd and isolated session state.
          const newRpc = sendRpc(
            server,
            'session/new',
            {
              cwd: sessionCwd,
              mcpServers: [],
              _meta: {
                antigravity: {
                  systemPrompt: { append: input.systemAppend },
                },
              },
            },
            {
              signal: turnAbort.signal,
              timeoutMs: Math.max(1, workEnd - performance.now()),
              onSync: (msg, rawLine) => {
                sessionNewFrameLine = rawLine;
                recordFrame(rawLine);
                if (msg.error === undefined && isRecord(msg.result) && typeof msg.result.sessionId === 'string' && msg.result.sessionId.length > 0) {
                  turn.sessionId = msg.result.sessionId;
                  turn.latestConfigOptions = msg.result.configOptions;
                  server!.sessions.set(turn.sessionId, turn);
                }
              },
            },
          );
          sessionNewId = newRpc.id;
          const newRes = await newRpc.promise;
          if (newRes.msg.error !== undefined || turn.sessionId === null) {
            const detail = `session/new error: ${newRes.msg.error !== undefined ? JSON.stringify(newRes.msg.error).slice(0, 180) : 'missing sessionId'}`;
            turn.errorText += ` ${detail}`;
            turn.failure ??= 'protocol-error';
            failServer(server, 'protocol-error', detail);
            throw new Error('session/new failed');
          }

          // 2. session/set_model
          const setModelRpc = sendRpc(
            server,
            'session/set_model',
            { sessionId: turn.sessionId, modelId: input.model },
            {
              signal: turnAbort.signal,
              timeoutMs: Math.max(1, workEnd - performance.now()),
              onSync: (_msg, rawLine) => {
                setModelFrameLine = rawLine;
                recordFrame(rawLine);
              },
            },
          );
          setModelId = setModelRpc.id;
          const setModelRes = await setModelRpc.promise;
          if (setModelRes.msg.error !== undefined) {
            const detail = `session/set_model error: ${JSON.stringify(setModelRes.msg.error).slice(0, 180)}`;
            turn.errorText += ` ${detail}`;
            turn.failure ??= 'protocol-error';
            failServer(server, 'protocol-error', detail);
            throw new Error('session/set_model failed');
          }

          // 3. Optional thought_level config option (skipped when already matching).
          const thoughtOpt = findConfigOption(turn.latestConfigOptions, 'thought_level');
          const targetEffort = thoughtOpt ? selectThoughtLevel(thoughtOpt.values, input.effort) : null;
          if (thoughtOpt && targetEffort !== null && thoughtOpt.currentValue !== targetEffort) {
            const setEffortRpc = sendRpc(
              server,
              'session/set_config_option',
              { sessionId: turn.sessionId, configId: 'thought_level', value: targetEffort },
              {
                signal: turnAbort.signal,
                timeoutMs: Math.max(1, workEnd - performance.now()),
                onSync: (_msg, rawLine) => {
                  setEffortFrameLine = rawLine;
                  recordFrame(rawLine);
                },
              },
            );
            setEffortId = setEffortRpc.id;
            const setEffortRes = await setEffortRpc.promise;
            if (setEffortRes.msg.error !== undefined) {
              const detail = `session/set_config_option error: ${JSON.stringify(setEffortRes.msg.error).slice(0, 180)}`;
              turn.errorText += ` ${detail}`;
              turn.failure ??= 'protocol-error';
              failServer(server, 'protocol-error', detail);
              throw new Error('session/set_config_option failed');
            }
          }

          if (canKeepWarm) {
            newWarmSessionCandidate = {
              key: sessionKey,
              sessionId: turn.sessionId,
              sessionNewId,
              sessionNewFrameLine,
              setModelId,
              setModelFrameLine,
              setEffortId,
              setEffortFrameLine,
              inFlight: true,
              lastUsedAt: performance.now(),
            };
          }
        }

        // 4. session/prompt. Marked before the write: a write that fails half way may still have reached agy.
        promptWritten = true;
        const promptRpc = sendRpc(
          server,
          'session/prompt',
          { sessionId: turn.sessionId!, prompt: activePromptBlocks },
          {
            signal: turnAbort.signal,
            timeoutMs: Math.max(1, workEnd - performance.now()),
            onSync: (msg, rawLine) => {
              turn.promptDone = true;
              clearInactivity();
              recordFrame(rawLine);
              if (msg.error !== undefined) {
                turn.promptErrored = true;
                turn.promptErrorText = JSON.stringify(msg.error).slice(0, 512);
                turn.errorText += ` ${JSON.stringify(msg.error).slice(0, 512)}`;
              }
            },
          },
        );
        expectedIds = Object.freeze({
          initializeId: AGY_ACP_ID_INITIALIZE,
          sessionNewId,
          setModelId,
          setEffortId,
          promptId: promptRpc.id,
        });
        const promptRes = await promptRpc.promise;
        if (promptRes.msg.error !== undefined) {
          const detail = `session/prompt error: ${JSON.stringify(promptRes.msg.error).slice(0, 180)}`;
          turn.failure ??= 'protocol-error';
          failServer(server, 'protocol-error', detail);
        }
      } catch (error) {
        if (turn.failure === null) {
          turn.failure = error instanceof PlannerExecutableChangedError ? 'executable-changed' : signal.aborted
            ? 'aborted'
            : performance.now() >= workEnd
              ? 'deadline'
              : server?.brokenReason ?? 'protocol-error';
        }
      } finally {
        if (turnTimer !== null) clearTimeout(turnTimer);
        clearInactivity();
        signal.removeEventListener('abort', onSignalAbort);

        if (server) {
          const activeServer = server;
          // If the turn failed before receiving a sessionId or flooded stdout, tear down the warm server rather than leaking an orphaned session.
          if (turn.failure !== null && (turn.sessionId === null || turn.failure === 'output-limit')) {
            failServer(activeServer, turn.failure);
          }

          const keepSessionWarm = turn.failure === null
            && turn.promptDone
            && turn.permissionDenials === 0
            && !activeServer.broken
            && !activeServer.closed
            && !runnerClosed
            && (reusedSession !== null || (newWarmSessionCandidate !== null && !activeServer.warmSessions.has(newWarmSessionCandidate.key)));

          if (reusedSession !== null) {
            reusedSession.inFlight = false;
            reusedSession.lastUsedAt = performance.now();
            if (!keepSessionWarm) {
              if (activeServer.warmSessions.get(reusedSession.key) === reusedSession) {
                activeServer.warmSessions.delete(reusedSession.key);
              }
            }
          } else if (newWarmSessionCandidate !== null && keepSessionWarm) {
            newWarmSessionCandidate.inFlight = false;
            newWarmSessionCandidate.lastUsedAt = performance.now();
            activeServer.warmSessions.set(newWarmSessionCandidate.key, newWarmSessionCandidate);
          }

          // Close ephemeral sessions immediately and close any warm session that failed, aborted, or triggered a permission denial.
          if (!keepSessionWarm && turn.sessionId !== null && !activeServer.broken && !activeServer.closed) {
            const closeBudget = Math.min(WARM_SESSION_CLOSE_TIMEOUT_MS, Math.max(200, input.deadline - performance.now() - 500));
            await closeRemoteSession(activeServer, turn.sessionId, closeBudget, turn.failure ?? 'protocol-error');
          }
          if (turn.sessionId !== null) activeServer.sessions.delete(turn.sessionId);
          activeServer.turns.delete(turn);

          if (activeServer.broken || runnerClosed) {
            activeServer.warmSessions.clear();
            const torn = await retireServer(activeServer, 1500, input.deadline);
            groupOk = torn.groupAbsent && torn.workspaceRemoved;
            signalFailures += torn.signalFailures;
          }
        }

        if (groupOk) {
          removed = turnWorkspace === null
            ? true
            : await removeWorkspaceBounded(turnWorkspace, Math.max(input.deadline, performance.now() + 500));
        }
        if (!groupOk || !removed) turn.failure = 'cleanup-uncertain';
        else if (signal.aborted) turn.failure = 'aborted';
        else if (performance.now() >= input.deadline) turn.failure ??= 'deadline';
      }

      const succeeded = turn.failure === null && turn.promptDone;
      server?.listening.delete(turn);
      // Never the server's whole tail: a limit line from an earlier turn would name this turn's unrelated failure.
      const combinedDiag = !succeeded ? `${turn.errorText} ${turn.errorOutput}` : '';
      const errorDetail = !succeeded ? sanitizeErrorDetail(combinedDiag) : undefined;
      const receipt: AgyProcessReceipt = Object.freeze({
        pid,
        exitCode: succeeded ? 0 : (server?.exitCode ?? null),
        seconds: (performance.now() - start) / 1000,
        stdoutBytes: turn.stdoutBytes,
        stderrBytes: server?.stderrBytes ?? 0,
        signalFailures,
        groupAbsent: groupOk,
        workspaceRemoved: removed,
        retainedWorkspace: removed ? null : turnWorkspace,
        permissionDenials: turn.permissionDenials,
        failure: turn.failure,
        ...(errorDetail ? { errorDetail } : {}),
      });
      const { notSignedIn, usageLimited, quotaExhausted } = succeeded
        ? { notSignedIn: false, usageLimited: false, quotaExhausted: false }
        : classifyFailureDiagnostics(combinedDiag);

      return Object.freeze({
        stdout: succeeded ? Buffer.from(turn.frames.join('\n') + '\n', 'utf8') : new Uint8Array(),
        receipt,
        ...(expectedIds ? { expectedIds } : {}),
        ...(turn.sessionId !== null ? { sessionId: turn.sessionId } : {}),
        ...(sessionReused ? { sessionReused: true } : {}),
        ...(notSignedIn ? { notSignedIn: true as const } : {}),
        ...(usageLimited ? { usageLimited: true as const } : {}),
        ...(quotaExhausted ? { quotaExhausted: true as const } : {}),
        ...(!succeeded && turn.promptErrored && !turn.replyStarted ? { ownPromptRefused: true as const, ownPromptError: turn.promptErrorText } : {}),
        ...(promptWritten ? {} : { promptNeverSent: true as const }),
      });
    },

    async warmup(executable: VerifiedClaudeExecutable, signal: AbortSignal, deadline: number): Promise<void> {
      active(signal, deadline);
      await recheckClaudeExecutable(executable, signal, deadline);
      const server = await acquireServer(executable, AGY_ACP_ARGUMENTS, deadline, signal);
      try {
        const left = () => Math.max(1, deadline - performance.now());
        const opened = await sendRpc(server, 'session/new', { cwd: server.serverWorkspace, mcpServers: [] }, { signal, timeoutMs: left() }).promise;
        const sessionId = isRecord(opened.msg.result) ? opened.msg.result.sessionId : undefined;
        if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('The planner warm-up session was refused.');
        const closed = await sendRpc(server, 'session/close', { sessionId }, { signal, timeoutMs: Math.min(WARM_SESSION_CLOSE_TIMEOUT_MS, left()) }).promise;
        if (closed.msg.error !== undefined) throw new Error('The planner warm-up session was not closed.');
      } catch (error) {
        // A turn already using this server keeps it; otherwise the next turn starts clean.
        await exclusive(async () => {
          if (currentServer === server && server.turns.size === 0) await collectServer(server, performance.now() + 4000);
        });
        throw error;
      }
    },

    async closeSession(key: string): Promise<void> {
      const server = currentServer;
      if (!server || server.broken || server.closed) return;
      const sess = server.warmSessions.get(key);
      if (!sess || sess.inFlight) return;
      server.warmSessions.delete(key);
      await closeRemoteSession(server, sess.sessionId, WARM_SESSION_CLOSE_TIMEOUT_MS);
      if (server.broken) {
        server.warmSessions.clear();
        const torn = await retireServer(server, 3000);
        if (!torn.groupAbsent || !torn.workspaceRemoved) throw new AgyCliCleanupUncertainError();
      }
    },

    halt(): void { halted = true; },

    resume(): boolean {
      const running = (server: WarmAcpServer) => server.pid !== null && (!server.closed || !groupAbsent(server.pid));
      if (unproved.some(running)) return false;
      unproved = unproved.filter(server => existsSync(server.serverWorkspace));
      halted = false;
      return true;
    },

    async close(): Promise<void> {
      runnerClosed = true;
      if (!runnerAbort.signal.aborted) runnerAbort.abort();
      for (const turn of currentServer?.turns ?? []) turn.failTurn?.('aborted');
      await exclusive(async () => {
        const server = currentServer;
        if (!server) return;
        server.warmSessions.clear();
        for (const turn of server.turns) turn.failTurn?.('aborted');
        await collectServer(server, performance.now() + 4000);
      }).catch(error => { if (!(error instanceof AgyCliCleanupUncertainError)) throw error; });
      if (unproved.length > 0) throw new AgyCliCleanupUncertainError();
    },
  };
}
