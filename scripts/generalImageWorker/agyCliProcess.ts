/** Owns one pinned Antigravity CLI (`agy acp --stdio`) process group and removes its read-only workspace before returning. */
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import {
  PlannerExecutableProfileError,
  recheckClaudeExecutable,
  verifyClaudeExecutable,
  type VerifiedClaudeExecutable,
} from './claudeCliProcess';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_EFFORT,
  AGY_ACP_ID_SET_MODEL,
  type AgyPromptBlock,
} from './agyCliProtocol';

export type { VerifiedClaudeExecutable } from './claudeCliProcess';

export interface AgyCliExecutableProfile {
  readonly version: string;
  readonly versionLine: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** Pinned installed `agy` build (1.5.13); another build requires an explicit `--planner-executable-profile`. */
export const AGY_CLI_PROFILE: AgyCliExecutableProfile = Object.freeze({
  version: '1.5.13',
  versionLine: '1.5.13',
  bytes: 227_120_336,
  sha256: '3f669d53b6a9807b161c327bf6ce33cdd24ecbf3026edcbb7347c004d1a2d9f2',
});

export const AGY_CLI_DEFAULT_EXECUTABLE = join(homedir(), '.local', 'bin', 'agy');
export const AGY_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'] as const);
export type AgyCliEffort = typeof AGY_CLI_EFFORTS[number];

const MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{1,80}$/;
const MAX_STDOUT = 4 * 1024 * 1024;
const MAX_STDERR = 256 * 1024;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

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
function environment(): NodeJS.ProcessEnv {
  const value: NodeJS.ProcessEnv = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']) {
    if (process.env[key] !== undefined) value[key] = process.env[key];
  }
  return { ...value, NO_COLOR: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
}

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
  const child = spawn(verified.path, ['--version'], { env: environment(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let size = 0;
  let closed = false;
  let code: number | null = null;
  let failed = false;
  child.stdout.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= 1024) output += chunk.toString('utf8'); else failed = true; });
  child.stderr.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 1024) failed = true; });
  child.on('error', () => { failed = true; });
  child.on('close', value => { closed = true; code = value; });
  while (!closed && !failed && !signal.aborted && performance.now() < workEnd) await sleep(10);
  const pid = child.pid ?? null;
  if (pid !== null && !groupAbsent(pid)) {
    try { killGroup(pid, 'SIGTERM'); } catch { failed = true; }
    const termEnd = Math.min(probeDeadline - 50, performance.now() + Math.min(250, Math.max(0, (probeDeadline - performance.now()) / 2)));
    while ((!closed || !groupAbsent(pid)) && performance.now() < termEnd) await sleep(10);
    if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { failed = true; }
  }
  while ((!closed || pid !== null && !groupAbsent(pid)) && performance.now() < probeDeadline) await sleep(10);
  if (!closed || pid !== null && !groupAbsent(pid)) throw new AgyCliCleanupUncertainError();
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
  return verified;
}

/** Fixed argument vector: ACP stdio server with OS sandbox enabled, default customizations and telemetry off, and never --dangerously-skip-permissions. */
export function agyCliArguments(input: Readonly<{ model: string; effort: AgyCliEffort }>): string[] {
  if (!MODEL_PATTERN.test(input.model) || !AGY_CLI_EFFORTS.includes(input.effort)) {
    throw new Error('Invalid planner process configuration.');
  }
  return ['acp', '--stdio', '--sandbox', '--include-default-customizations=false', '--disable-telemetry'];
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
  readonly failure: 'spawn-error' | 'stdin-error' | 'output-limit' | 'aborted' | 'deadline' | 'protocol-error' | 'cleanup-uncertain' | null;
}

export interface AgyProcessResult {
  readonly stdout: Uint8Array;
  readonly receipt: AgyProcessReceipt;
  readonly notSignedIn?: true;
  readonly usageLimited?: true;
}

export interface AgyProcessInput {
  readonly executable: VerifiedClaudeExecutable;
  readonly model: string;
  readonly effort: AgyCliEffort;
  readonly systemAppend: string;
  readonly promptBlocks: readonly AgyPromptBlock[];
  /** performance.now() clock; work stops 4 s early so TERM/KILL collection and workspace removal fit inside it. */
  readonly deadline: number;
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

/** Runs one closed ACP turn against an empty read-only workspace, denying any tool permission request immediately. */
export async function runAgyCliProcess(input: AgyProcessInput, signal: AbortSignal): Promise<AgyProcessResult> {
  active(signal, input.deadline);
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
  let promptDone = false;
  let protocolErrored = false;
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let errorText = '';

  const stop = (reason: NonNullable<AgyProcessReceipt['failure']>) => {
    failure ??= reason;
    if (pid !== null) try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
  };
  const abort = () => stop('aborted');
  const workEnd = input.deadline - 4000;

  try {
    // Empty workspace made read-only before launch so neither the agent nor any sandboxed helper can write into cwd.
    await chmod(workspace, 0o500);
    await recheckClaudeExecutable(input.executable, signal, workEnd);
    input.beforeDispatch?.();
    active(signal, workEnd);

    child = spawn(input.executable.path, args, { cwd: workspace, env: environment(), detached: true, stdio: 'pipe' });
    pid = child.pid ?? null;
    absent = false;
    if (pid !== null) try { void Promise.resolve(input.onStart?.(pid)).catch(() => undefined); } catch { /* Observers do not control the child. */ }

    const sendJson = (payload: Record<string, unknown>) => {
      if (!child?.stdin || child.stdin.destroyed || child.stdin.writableEnded) return;
      child.stdin.write(JSON.stringify(payload) + '\n');
    };

    let lineBuffer = '';
    let sessionId: string | null = null;
    let latestConfigOptions: unknown = null;

    const sendPrompt = () => {
      if (sessionId === null) { protocolErrored = true; child?.stdin?.end(); return; }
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

    const selectThoughtLevel = (values: readonly string[], requested: AgyCliEffort): string | null => {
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
        if (child?.stdin && !child.stdin.destroyed && !child.stdin.writableEnded) {
          child.stdin.write(rejectPermissionResponse(msg.id, msg.params));
        }
        return;
      }

      if (msg.method === 'session/update' && isRecord(msg.params) && isRecord(msg.params.update)) {
        if (msg.params.update.sessionUpdate === 'config_option_update') {
          latestConfigOptions = msg.params.update.configOptions;
        }
        return;
      }

      if (msg.error !== undefined) {
        protocolErrored = true;
        errorText += ` ${JSON.stringify(msg.error).slice(0, 512)}`;
        child?.stdin?.end();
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
          child?.stdin?.end();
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
        child?.stdin?.end();
      }
    };

    child.once('close', code => { exitCode = code; closed = true; });
    child.once('error', () => stop('spawn-error'));
    child.stdin!.on('error', () => { if (!promptDone && !protocolErrored) stop('stdin-error'); });
    child.stdout!.on('data', (chunk: Buffer) => {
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

    while (!closed && !promptDone && !protocolErrored && failure === null && performance.now() < workEnd) {
      await sleep(10);
    }
    if ((promptDone || protocolErrored) && !closed && failure === null) {
      // Allow the stdio ACP server a brief window to exit cleanly on stdin EOF before group teardown.
      const graceEnd = Math.min(performance.now() + 500, workEnd);
      while (!closed && performance.now() < graceEnd) await sleep(10);
    }
    if (!closed && !promptDone && !protocolErrored && failure === null) stop('deadline');
  } catch {
    failure ??= signal.aborted ? 'aborted' : performance.now() >= workEnd ? 'deadline' : 'spawn-error';
  } finally {
    if (timer) clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (child) {
      if (pid !== null && !groupAbsent(pid)) {
        try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
        const termEnd = Math.min(performance.now() + 3000, input.deadline - 500);
        while ((!closed || !groupAbsent(pid)) && performance.now() < termEnd) await sleep(10);
        if (!groupAbsent(pid)) try { killGroup(pid, 'SIGKILL'); } catch { signalFailures += 1; }
      }
      const collectEnd = Math.min(performance.now() + 500, input.deadline);
      while ((!closed || pid !== null && !groupAbsent(pid)) && performance.now() < collectEnd) await sleep(10);
      absent = closed && (pid === null || groupAbsent(pid));
    }
    if (absent) {
      const remaining = Math.max(0, input.deadline - performance.now());
      let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        removed = await Promise.race([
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
    if (!absent || !removed) failure = 'cleanup-uncertain';
    else if (signal.aborted) failure = 'aborted';
    else if (performance.now() >= input.deadline) failure ??= 'deadline';
    else if (protocolErrored && failure === null) failure = 'protocol-error';
  }

  // An ACP stdio server normally stays resident until stdin EOF or SIGTERM; once the prompt response arrived cleanly,
  // a signal-terminated shutdown (exitCode === null) is expected after group collection succeeds.
  const succeeded = failure === null && promptDone && (exitCode === 0 || exitCode === null);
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
  });

  const combinedDiag = !succeeded
    ? `${errorText} ${Buffer.concat(stderrChunks).subarray(0, 16_384).toString('utf8')}`
    : '';
  const notSignedIn = !succeeded && /authentication required|not logged in|unauthenticated|failed to authenticate|oauth/i.test(combinedDiag);
  const usageLimited = !succeeded && /usage limit|rate limit|quota|resource_exhausted/i.test(combinedDiag);

  return Object.freeze({
    stdout: succeeded ? Buffer.concat(stdoutChunks) : new Uint8Array(),
    receipt,
    ...(notSignedIn ? { notSignedIn: true as const } : {}),
    ...(usageLimited ? { usageLimited: true as const } : {}),
  });
}
