/** Owns one closed Claude CLI invocation and collects its process group before returning bytes. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, open, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { generalImageEngineProblemResetAt, type GeneralImageEngineProblem, type GeneralImageEngineProblemTool } from '@/lib/automation/generalImage/engineProblem';
import { currentGeneralImageProviderState, type GeneralImageProviderState } from '@/lib/automation/generalImage/providerState';
import { isRecord } from '@/lib/guards';
// These two modules import each other: use nothing from this one while either is still loading.
import { codexCliEnvironment } from './codexCliProcess';
import { CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS, diagnoseClaudeFailureStream, type ClaudeCliFailureDiagnostic } from './claudeCliProtocol';
import { CLAUDE_ALONE } from '../../desktop/src/claudeAlone';

export interface ClaudeCliExecutableProfile { readonly version: string; readonly bytes: number; readonly sha256: string }
/** The reviewed build: the only one approved where no signature is checked, and the lowest version where one is (claudeSignature.ts). */
export const CLAUDE_CLI_PROFILE: ClaudeCliExecutableProfile = Object.freeze({ version: '2.1.340', bytes: 309_636_336, sha256: '20acc3551e32efebaca0a3baba9902a3215545fe0b50fa692de593b3fb31b91f' });
export const CLAUDE_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high'] as const);
export type ClaudeCliEffort = typeof CLAUDE_CLI_EFFORTS[number];
const MAX_STDOUT = 1_048_576;
const MAX_STDERR = 65_536;
/** An option parser's refusal is the first thing the CLI writes; the rest of its stderr is only counted. */
const STDERR_HEAD = 2048;
/** argv carries the system prompt and schema; macOS ARG_MAX is 1 MiB including the environment. */
const MAX_ARGUMENT_BYTES = 262_144;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function active(signal: AbortSignal, deadline: number): void { if (signal.aborted || performance.now() >= deadline) throw new Error('The planner operation was cancelled.'); }
export function executableIdentity(value: Awaited<ReturnType<typeof stat>>): string { if (value === undefined) throw new Error('The planner executable identity is unavailable.'); return [value.dev, value.ino, value.size, value.mtimeMs, value.ctimeMs, value.mode].join(':'); }
export interface VerifiedClaudeExecutable {
  readonly path: string;
  readonly requestedPath: string;
  readonly identity: string;
  /** The approved build these bytes were verified as (size, sha256, version line); set only by a check that proved all three. */
  readonly build?: string;
  /** The version of a build approved by Anthropic's signature. */
  readonly signedVersion?: string;
}
/** A build other than the approved one. The message carries what was found and how to approve it at launch, so a routine CLI update is not a silent "provider unavailable". */
export class PlannerExecutableProfileError extends Error {
  constructor(what: string, readonly target: string, readonly observedBytes: number, readonly observedSha256: string | null, extra = '') {
    super(`${what} Found ${observedBytes} bytes at ${target}${observedSha256 ? `, sha256 ${observedSha256}` : ` (hash it with: shasum -a 256 '${target}')`}.${extra} To approve this build for one worker run, pass --planner-executable-profile <bytes>:<sha256>${extra ? ':<version line>' : ''}.`);
    this.name = 'PlannerExecutableProfileError';
  }
}

/** The verified file is no longer the one at its path (updated, reinstalled or removed); nothing was sent. Only a full verification may accept it again. */
export class PlannerExecutableChangedError extends Error {
  constructor() {
    super('The planner executable changed before dispatch.');
    this.name = 'PlannerExecutableChangedError';
  }
}

/**
 * A subscription tool's used-up plan, for the refused turn and for the status after it. `resetsAtMs` is the tool's own
 * time; one that is past, beyond the horizon or in another unit is left out, because it would hold the next send for nothing.
 */
export function plannerUsageLimit(tool: GeneralImageEngineProblemTool, resetsAtMs: number | null | undefined, now: number): Readonly<{ problem: GeneralImageEngineProblem; state: GeneralImageProviderState }> {
  const until = typeof resetsAtMs === 'number' ? generalImageEngineProblemResetAt({ kind: 'usage-limit', until: Math.round(resetsAtMs) }, now) : null;
  const known = until === null ? {} : { until };
  return Object.freeze({ problem: Object.freeze({ kind: 'usage-limit', tool, ...known }), state: Object.freeze({ kind: 'quota', since: now, ...known }) });
}
/** The remembered state worth reporting now: a used-up plan lapses at the time its tool gave, and without one stays until a clean turn. */
export function currentPlannerState(state: GeneralImageProviderState | null, now: number): GeneralImageProviderState | null {
  return state?.kind === 'quota' && state.until !== undefined && state.until <= now ? null : currentGeneralImageProviderState(state, now);
}

/** Pathname revalidation detects ordinary replacement; it cannot defeat a malicious same-account race. */
export async function verifyClaudeExecutable(path: string, signal: AbortSignal, deadline: number, profile: ClaudeCliExecutableProfile = CLAUDE_CLI_PROFILE): Promise<VerifiedClaudeExecutable> {
  if (!isAbsolute(path)) throw new Error('The planner executable path must be absolute.');
  active(signal, deadline);
  const target = await realpath(path);
  const file = await open(target, 'r');
  try {
    const before = await file.stat();
    if (!before.isFile() || (before.mode & 0o111) === 0) throw new Error('The planner executable is not an approved profile.');
    if (before.size !== profile.bytes) throw new PlannerExecutableProfileError('The planner executable is not an approved profile.', target, before.size, null);
    const digest = createHash('sha256'), buffer = Buffer.allocUnsafe(65536);
    let bytes = 0;
    for (;;) {
      active(signal, deadline);
      const next = await file.read(buffer, 0, buffer.length, null);
      active(signal, deadline);
      if (!next.bytesRead) break;
      bytes += next.bytesRead;
      if (bytes > profile.bytes) throw new Error('The planner executable changed.');
      digest.update(buffer.subarray(0, next.bytesRead));
    }
    const after = await file.stat(), observed = digest.digest('hex');
    if (bytes !== profile.bytes || executableIdentity(before) !== executableIdentity(after)) throw new Error('The planner executable differs from its approved profile.');
    if (observed !== profile.sha256) throw new PlannerExecutableProfileError('The planner executable differs from its approved profile.', target, bytes, observed);
    return Object.freeze({ path: target, requestedPath: path, identity: executableIdentity(after) });
  } finally { await file.close(); }
}
export async function recheckClaudeExecutable(value: VerifiedClaudeExecutable, signal: AbortSignal, deadline: number): Promise<void> {
  active(signal, deadline);
  let same = false;
  try { same = await realpath(value.requestedPath) === value.path && executableIdentity(await stat(value.path)) === value.identity; }
  catch (error) { if (!isRecord(error) || error.code !== 'ENOENT') throw error; }
  if (!same) throw new PlannerExecutableChangedError();
  active(signal, deadline);
}
function groupAbsent(pid: number): boolean { try { process.kill(-pid, 0); return false; } catch (error) { return isRecord(error) && error.code === 'ESRCH'; } }
function killGroup(pid: number, signal: NodeJS.Signals): void { try { process.kill(-pid, signal); } catch (error) { if (!isRecord(error) || error.code !== 'ESRCH') throw new Error('The planner process group could not be collected.'); } }
/**
 * Allow-listed environment: no provider keys, no NODE_OPTIONS, no inherited CLI configuration overrides but the folder of the sign-in.
 * MAX_STRUCTURED_OUTPUT_RETRIES is the CLI's cap on failed StructuredOutput calls, so it equals the attempt cap: the pinned
 * 2.1.314 ends error_max_structured_output_retries once failures reach it (at '1', after the first malformed answer). Wave 36
 * lost 9 of 14 expert reviews to that first failure; with three attempts every replay was admitted in two or three.
 * `executable` is the path the CLI was asked for by, whose folder goes first on PATH under codex's rule.
 */
function environment(maxOutputTokens: number, executable: string): NodeJS.ProcessEnv {
  const value: NodeJS.ProcessEnv = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'CLAUDE_CONFIG_DIR']) if (process.env[key] !== undefined) value[key] = process.env[key];
  const { PATH } = codexCliEnvironment(process.env, executable);
  if (PATH !== undefined) value.PATH = PATH;
  return { ...value, CLAUDE_CODE_MAX_RETRIES: '0', MAX_STRUCTURED_OUTPUT_RETRIES: String(CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens), CLAUDE_CODE_DISABLE_FAST_MODE: '1', DISABLE_AUTOUPDATER: '1', ...CLAUDE_ALONE };
}
export interface ClaudeProcessReceipt {
  readonly pid: number | null;
  readonly exitCode: number | null;
  readonly seconds: number;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly signalFailures: number;
  readonly groupAbsent: boolean;
  readonly workspaceRemoved: boolean;
  readonly retainedWorkspace: string | null;
  readonly failure: 'spawn-error' | 'stdin-error' | 'output-limit' | 'aborted' | 'deadline' | 'cleanup-uncertain' | null;
}
export interface ClaudeProcessResult { readonly stdout: Uint8Array; readonly receipt: ClaudeProcessReceipt; readonly failureDiagnostic?: ClaudeCliFailureDiagnostic }
export interface ClaudeProcessInput {
  readonly executable: VerifiedClaudeExecutable;
  readonly model: string;
  readonly effort: ClaudeCliEffort;
  readonly maxOutputTokens: number;
  readonly maxBudgetUsd: number;
  readonly system: string;
  readonly schemaText: string;
  readonly input: string;
  /** performance.now() clock; work stops 4 s early so TERM/KILL collection and workspace removal fit inside it. */
  readonly deadline: number;
  readonly captureFailureDiagnostic?: boolean;
  readonly onStart?: (pid: number) => unknown;
  readonly beforeDispatch?: () => void;
}

/**
 * The fixed argument vector: no tools, no MCP servers, no slash commands, no session file, one serialized answer.
 * --max-turns bounds model calls: after the n-th call is answered the pinned CLI makes call n + 1 only when n + 1 <= --max-turns,
 * and a successful StructuredOutput ends the loop before that check (a first-try answer reports num_turns 2 under --max-turns 1).
 * Three attempts therefore need --max-turns 3; the third reports num_turns 4.
 */
export function claudeCliArguments(input: Pick<ClaudeProcessInput, 'model' | 'effort' | 'maxBudgetUsd' | 'system' | 'schemaText'>): string[] {
  if (!/^claude-[a-z0-9-]{1,80}$/.test(input.model) || !CLAUDE_CLI_EFFORTS.includes(input.effort) || !Number.isFinite(input.maxBudgetUsd) || input.maxBudgetUsd <= 0 || input.maxBudgetUsd > 10) throw new Error('Invalid planner process configuration.');
  if (Buffer.byteLength(input.system) + Buffer.byteLength(input.schemaText) > MAX_ARGUMENT_BYTES) throw new Error('The planner arguments exceed their bound.');
  return ['--safe-mode', '--print', '--setting-sources', '', '--system-prompt', input.system, '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--no-session-persistence', '--no-chrome', '--prompt-suggestions', 'false', '--permission-mode', 'dontAsk', '--model', input.model, '--max-turns', String(CLAUDE_CLI_MAX_STRUCTURED_OUTPUT_ATTEMPTS), '--max-budget-usd', String(input.maxBudgetUsd), '--effort', input.effort, '--json-schema', input.schemaText, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
}

/** The CLI's option parser refused one of the options above, so this build is older than the arguments. */
function refusedOwnOption(stderr: string, args: readonly string[]): boolean {
  const option = /^error: unknown option '(--[a-z][a-z0-9-]{0,63})'/m.exec(stderr)?.[1];
  return option !== undefined && args.includes(option);
}

/** Internal transport accepts only the fixed serialization flags; executable admission is caller-owned. */
export async function runClaudeCliProcess(input: ClaudeProcessInput, signal: AbortSignal): Promise<ClaudeProcessResult> {
  active(signal, input.deadline);
  const args = claudeCliArguments(input);
  if (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens < 1 || input.maxOutputTokens > 32_000) throw new Error('Invalid planner process configuration.');
  const start = performance.now();
  const workspace = await mkdtemp(join(await realpath(tmpdir()), 'gia-claude-'));
  let child: ReturnType<typeof spawn> | null = null;
  let pid: number | null = null, exitCode: number | null = null;
  let closed = false, absent = true, removed = false, stdoutBytes = 0, stderrBytes = 0, signalFailures = 0;
  let failure = null as ClaudeProcessReceipt['failure'];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const chunks: Buffer[] = [];
  let stderrHead = Buffer.alloc(0);
  const stop = (reason: NonNullable<ClaudeProcessReceipt['failure']>) => {
    failure ??= reason;
    if (pid !== null) try { killGroup(pid, 'SIGTERM'); } catch { signalFailures += 1; }
  };
  const abort = () => stop('aborted');
  const workEnd = input.deadline - 4000;
  try {
    await chmod(workspace, 0o700);
    await recheckClaudeExecutable(input.executable, signal, workEnd);
    input.beforeDispatch?.();
    active(signal, workEnd);
    child = spawn(input.executable.path, args, { cwd: workspace, env: environment(input.maxOutputTokens, input.executable.requestedPath), detached: true, stdio: 'pipe' });
    pid = child.pid ?? null; absent = false;
    if (pid !== null) try { void Promise.resolve(input.onStart?.(pid)).catch(() => undefined); } catch { /* Observers do not control the child. */ }
    child.once('close', code => { exitCode = code; closed = true; });
    child.once('error', () => stop('spawn-error'));
    child.stdin!.on('error', () => stop('stdin-error'));
    child.stdout!.on('data', (chunk: Buffer) => { stdoutBytes += chunk.length; if (stdoutBytes > MAX_STDOUT) stop('output-limit'); else chunks.push(Buffer.from(chunk)); });
    child.stderr!.on('data', (chunk: Buffer) => {
      if (stderrHead.length < STDERR_HEAD) stderrHead = Buffer.concat([stderrHead, chunk.subarray(0, STDERR_HEAD - stderrHead.length)]);
      stderrBytes += chunk.length; if (stderrBytes > MAX_STDERR) stop('output-limit');
    });
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => stop('deadline'), Math.max(0, workEnd - performance.now()));
    if (signal.aborted) abort(); else child.stdin!.end(input.input);
    while (!closed && failure === null && performance.now() < workEnd) await sleep(10);
    if (!closed && failure === null) stop('deadline');
  } catch { failure ??= signal.aborted ? 'aborted' : performance.now() >= workEnd ? 'deadline' : 'spawn-error'; }
  finally {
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
      try { removed = await Promise.race([rm(workspace, { recursive: true, force: false }).then(() => true, () => false), new Promise<boolean>(resolve => { cleanupTimer = setTimeout(() => resolve(false), remaining); })]); }
      finally { if (cleanupTimer !== undefined) clearTimeout(cleanupTimer); }
    }
    if (!absent || !removed) failure = 'cleanup-uncertain';
    else if (signal.aborted) failure = 'aborted';
    else if (performance.now() >= input.deadline) failure ??= 'deadline';
  }
  const receipt: ClaudeProcessReceipt = Object.freeze({ pid, exitCode, seconds: (performance.now() - start) / 1000, stdoutBytes, stderrBytes, signalFailures, groupAbsent: absent, workspaceRemoved: removed, retainedWorkspace: removed ? null : workspace, failure });
  // An old CLI leaves without reading its request, so the write to it can fail before the exit is seen.
  const tooOld = (failure === null || failure === 'stdin-error') && exitCode !== 0 && stdoutBytes === 0 && refusedOwnOption(stderrHead.toString('utf8'), args);
  const failed = input.captureFailureDiagnostic === true && (tooOld || failure === null && exitCode !== null && exitCode !== 0)
    ? diagnoseClaudeFailureStream(Buffer.concat(chunks), input.model) : undefined;
  const failureDiagnostic = failed && tooOld ? Object.freeze({ ...failed, cliCause: 'too-old' as const }) : failed;
  return Object.freeze({ stdout: failure === null && exitCode === 0 ? Buffer.concat(chunks) : new Uint8Array(), receipt,
    ...(failureDiagnostic === undefined ? {} : { failureDiagnostic }) });
}
