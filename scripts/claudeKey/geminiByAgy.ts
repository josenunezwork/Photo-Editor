/**
 * A question to Gemini Helium (`gemini-helium-low`, thinking low) over the person's own signed-in `agy` command (ACP over stdio),
 * used only when explicitly asked for on the CLI ladder (`--helium agy`). Never the default, never saved, never chosen by itself.
 * Every question gets its own empty read-only folder outside the repo and home, an allow-listed environment with no keys/tokens/secrets,
 * and immediate process-group termination on the first sign of any tool, timeout, size limit, Stop, or closed terminal.
 */
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import type { AnswerTokens } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { hasMacSandbox } from '../../desktop/scripts/pydesk/macSandbox';
import { spawnTied } from '../../desktop/src/spawnTied';
import {
  AGY_ACP_ID_INITIALIZE,
  AGY_ACP_ID_PROMPT,
  AGY_ACP_ID_SESSION_NEW,
  AGY_ACP_ID_SET_EFFORT,
  AGY_ACP_ID_SET_MODEL,
  AGY_MAX_MESSAGE_BYTES,
  AGY_MAX_STDERR,
  AGY_MAX_STDOUT,
  AGY_NO_TOOL_RULE,
  agyCliArguments,
  agyCliEnvironment,
  agyCliModelUsage,
  agyThoughtTokens,
  classifyAgyFailureText,
  createIsolatedAgyWorkspace,
  findConfigOption,
  groupAbsent,
  isAllowedAgyAgentMethod,
  isAllowedAgyNotificationEnvelope,
  isAllowedAgyResponseEnvelope,
  isAllowedPlainTextPromptResult,
  isAllowedPlainTextSessionUpdateParams,
  killGroup,
  mergeAgyModelSnapshot,
  readAgyModelSnapshot,
  rejectPermissionResponse,
  removeWorkspaceBounded,
  sanitizeErrorDetail,
  verifyAgyModelAndEffort,
  waitForChildCollection,
  waitUntilOrSettled,
  type AgyModelSnapshot,
  type AgyPromptBlock,
} from '../generalImageWorker/agyAcpCore';
import { CLI_PLANNER_INACTIVITY_TIMEOUT_MS } from '../generalImageWorker/cliPlannerRetry';
import type { KeyContent } from './claudeByKey';
import { lockedAgy } from './lockedAgy';

export const AGY_HELIUM_MODEL = 'gemini-helium-low';
export const AGY_HELIUM_EFFORT = 'low' as const;

export type AgyHeliumTrouble =
  | 'no-command'
  | 'no-sandbox'
  | 'not-signed-in'
  | 'plan-used-up'
  | 'tool-attempted'
  | 'wrong-model'
  | 'no-model'
  | 'timeout'
  | 'too-long'
  | 'cancelled'
  | 'failed';

export type AgyHeliumAnswer =
  | { readonly is: 'answer'; readonly text: string; readonly usd: 0; readonly model: string; readonly tokens?: AnswerTokens }
  | { readonly is: 'none'; readonly why: AgyHeliumTrouble; readonly usd: 0; readonly detail?: string; readonly reportedModel?: string };

export interface AgyHeliumQuestion {
  readonly system: string;
  readonly content: readonly KeyContent[];
}

export interface AgyHeliumOptions {
  /** Executable path or command name; defaults to locating `agy` on PATH or `$HOME/.local/bin/agy`. */
  readonly command?: string;
  /** Overall turn timeout in ms (default 240_000). */
  readonly timeoutMs?: number;
  /** Inactivity timeout in ms (default min(timeoutMs, CLI_PLANNER_INACTIVITY_TIMEOUT_MS)). */
  readonly inactivityTimeoutMs?: number;
  /** Max raw stdout bytes allowed from the ACP process (default 4 MiB). */
  readonly maxStdoutBytes?: number;
  /** Max accumulated reply text bytes allowed (default 256 KiB). */
  readonly maxAnswerBytes?: number;
  /** Source environment filtered through the strict allow-list (default process.env). */
  readonly env?: NodeJS.ProcessEnv;
  /** Override path to macOS `sandbox-exec` (for tests of missing sandbox refusal). */
  readonly sandboxExecPath?: string;
  /** Optional sanitized stderr line observer (never receives raw keys or tokens). */
  readonly onStderrLine?: (line: string) => void;
}

const DEFAULT_TIMEOUT_MS = 240_000;
const CLEANUP_BUDGET_MS = 3_000;
const AGY_ERROR_NOTICE = /^\s*(?:AGY_ERROR\b|\u26A0)/u;
const MAX_REFUSAL_NOTICE_BYTES = 2048;

const EMPTY_SNAPSHOT: AgyModelSnapshot = Object.freeze({ model: null, thoughtLevel: null, availableModels: null });

function isExecutableFile(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findAgyCommand(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    if (!folder) continue;
    const candidate = join(folder, 'agy');
    if (isExecutableFile(candidate)) return candidate;
  }
  if (env.HOME) {
    const fallback = join(env.HOME, '.local', 'bin', 'agy');
    if (isExecutableFile(fallback)) return fallback;
  }
  return null;
}

function toPromptBlocks(content: readonly KeyContent[]): readonly AgyPromptBlock[] | null {
  const blocks: AgyPromptBlock[] = [];
  for (const item of content) {
    if (item.type === 'text') {
      blocks.push({ type: 'text', text: item.text });
      continue;
    }
    const mime = item.source.media_type;
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') return null;
    blocks.push({ type: 'image', mimeType: mime, data: item.source.data });
  }
  return blocks;
}

function tokensFromUsage(rawUsage: unknown): AnswerTokens | undefined {
  const parsed = agyCliModelUsage(rawUsage);
  if (!parsed) return undefined;
  const thoughts = agyThoughtTokens(rawUsage);
  return {
    in: parsed.inputTokens,
    out: parsed.outputTokens,
    ...(parsed.cachedInputTokens ? { cached: parsed.cachedInputTokens } : {}),
    ...(thoughts ? { thoughts } : {}),
  };
}

export async function askHeliumByAgy(
  question: AgyHeliumQuestion,
  signal: AbortSignal,
  options: AgyHeliumOptions = {},
): Promise<AgyHeliumAnswer> {
  if (signal.aborted) return { is: 'none', why: 'cancelled', usd: 0 };
  if (!hasMacSandbox(options.sandboxExecPath)) return { is: 'none', why: 'no-sandbox', usd: 0 };
  const sourceEnv = options.env ?? process.env;
  const executable = options.command ?? findAgyCommand(sourceEnv);
  if (!executable) return { is: 'none', why: 'no-command', usd: 0 };

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const inactivityTimeoutMs = options.inactivityTimeoutMs ?? Math.min(timeoutMs, CLI_PLANNER_INACTIVITY_TIMEOUT_MS);
  const maxStdoutBytes = options.maxStdoutBytes ?? AGY_MAX_STDOUT;
  const maxAnswerBytes = options.maxAnswerBytes ?? AGY_MAX_MESSAGE_BYTES;
  const args = agyCliArguments({ model: AGY_HELIUM_MODEL, effort: AGY_HELIUM_EFFORT });
  const promptBlocks = toPromptBlocks(question.content);
  if (!promptBlocks) return { is: 'none', why: 'failed', usd: 0 };
  const systemAppend = question.system
    ? `${question.system}\n\nCRITICAL TOOL RULE: ${AGY_NO_TOOL_RULE}`
    : `CRITICAL TOOL RULE: ${AGY_NO_TOOL_RULE}`;

  const workspace = await createIsolatedAgyWorkspace('ask-agy-');
  const start = performance.now();
  const workEnd = start + timeoutMs;

  let child: ReturnType<typeof spawnTied<'pipe'>> | null = null;
  let pid: number | null = null;
  let closed = false;
  const runState: { failure: AgyHeliumTrouble | null } = { failure: null };
  let promptDone = false;
  let expectedResponseId: number | null = null;
  let sessionId: string | null = null;
  let setModelSent = false;
  let initialConfigOptions: unknown = null;
  let postSetModelConfigOptions: unknown = null;
  let initialSnapshot: AgyModelSnapshot = EMPTY_SNAPSHOT;
  let postSetModelSnapshot: AgyModelSnapshot = EMPTY_SNAPSHOT;
  let stopReason: string | null = null;
  let tokens: AnswerTokens | undefined;
  let reportedModel: string | undefined;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let answerBytes = 0;
  let errorText = '';
  const messageParts: string[] = [];
  const stderrChunks: Buffer[] = [];
  let stderrLineBuffer = '';
  let lineBuffer = '';
  let flushPendingStdout = () => undefined as void;
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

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

  const writeStdin = (line: string) => {
    if (!child?.stdin || child.stdin.destroyed || child.stdin.writableEnded) return;
    try { child.stdin.write(line); } catch { /* Closed during teardown. */ }
  };

  const sendJson = (payload: Record<string, unknown>) => {
    writeStdin(JSON.stringify(payload) + '\n');
  };

  const releaseTiedWatcher = () => {
    const watcher = child?.stdio[3];
    if (watcher && typeof watcher === 'object' && 'destroy' in watcher && typeof watcher.destroy === 'function') {
      try { watcher.destroy(); } catch { /* Already destroyed. */ }
    }
  };

  const stop = (reason: AgyHeliumTrouble) => {
    runState.failure ??= reason;
    clearInactivity();
    if (reason === 'tool-attempted' || reason === 'too-long' || reason === 'wrong-model' || reason === 'no-model') {
      messageParts.length = 0;
    }
    if (sessionId !== null && (reason === 'cancelled' || reason === 'timeout' || reason === 'tool-attempted' || reason === 'too-long')) {
      sendJson({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
    }
    try { child?.stdin?.end(); } catch { /* Already ended. */ }
    releaseTiedWatcher();
    if (pid !== null && !groupAbsent(pid)) {
      try { killGroup(pid, reason === 'tool-attempted' ? 'SIGKILL' : 'SIGTERM'); } catch { /* Group may already be gone. */ }
    }
    resolveWork();
  };

  const armInactivity = () => {
    clearInactivity();
    if (runState.failure === null && !promptDone) {
      inactivityTimer = setTimeout(() => stop('timeout'), inactivityTimeoutMs);
    }
  };

  const onAbort = () => stop('cancelled');

  try {
    const cleanEnv = agyCliEnvironment(sourceEnv);
    const locked = lockedAgy({
      executable,
      args,
      workspace,
      env: cleanEnv,
      ...(options.sandboxExecPath ? { sandboxExecPath: options.sandboxExecPath } : {}),
    });
    if (!locked.ok) {
      runState.failure = locked.why;
      return { is: 'none', why: locked.why, usd: 0 };
    }

    child = spawnTied(locked.launch.command, [...locked.launch.args], {
      cwd: workspace,
      env: cleanEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    pid = child.pid ?? null;

    const sendPrompt = () => {
      if (sessionId === null) { stop('failed'); return; }
      expectedResponseId = AGY_ACP_ID_PROMPT;
      sendJson({
        jsonrpc: '2.0',
        id: AGY_ACP_ID_PROMPT,
        method: 'session/prompt',
        params: { sessionId, prompt: promptBlocks },
      });
    };

    const advanceAfterModel = () => {
      const freshThought = findConfigOption(postSetModelConfigOptions, 'thought_level');
      const initialThought = findConfigOption(initialConfigOptions, 'thought_level');
      const needsEffort = postSetModelSnapshot.model !== AGY_HELIUM_MODEL && postSetModelSnapshot.thoughtLevel !== AGY_HELIUM_EFFORT;
      if (sessionId !== null && freshThought && freshThought.currentValue !== AGY_HELIUM_EFFORT) {
        if (!freshThought.values.includes(AGY_HELIUM_EFFORT)) {
          reportedModel = freshThought.currentValue ? `${postSetModelSnapshot.model ?? AGY_HELIUM_MODEL} (thinking ${freshThought.currentValue})` : undefined;
          stop('wrong-model');
          return;
        }
        expectedResponseId = AGY_ACP_ID_SET_EFFORT;
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SET_EFFORT,
          method: 'session/set_config_option',
          params: { sessionId, configId: 'thought_level', value: AGY_HELIUM_EFFORT },
        });
      } else if (sessionId !== null && needsEffort && !freshThought && initialThought?.values.includes(AGY_HELIUM_EFFORT)) {
        expectedResponseId = AGY_ACP_ID_SET_EFFORT;
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SET_EFFORT,
          method: 'session/set_config_option',
          params: { sessionId, configId: 'thought_level', value: AGY_HELIUM_EFFORT },
        });
      } else {
        sendPrompt();
      }
    };

    const handleLine = (line: string) => {
      if (runState.failure !== null || !line.trim()) return;
      if (promptDone) {
        stop('tool-attempted');
        return;
      }
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        stop('tool-attempted');
        return;
      }
      if (!isRecord(msg) || msg.jsonrpc !== '2.0') {
        stop('tool-attempted');
        return;
      }

      if (msg.method === 'session/request_permission') {
        if (msg.id !== undefined) writeStdin(rejectPermissionResponse(msg.id, msg.params));
        stop('tool-attempted');
        return;
      }

      if (typeof msg.method === 'string') {
        if (!isAllowedAgyAgentMethod(msg.method)) {
          if (msg.id !== undefined) {
            sendJson({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not supported' } });
          }
          stop('tool-attempted');
          return;
        }
        if (!isAllowedAgyNotificationEnvelope(msg) || !isAllowedPlainTextSessionUpdateParams(msg.params, sessionId)) {
          stop('tool-attempted');
          return;
        }
        const update = msg.params.update;
        const kind = update.sessionUpdate;
        if (kind === 'config_option_update') {
          if (setModelSent) {
            postSetModelConfigOptions = update.configOptions;
            postSetModelSnapshot = mergeAgyModelSnapshot(postSetModelSnapshot, readAgyModelSnapshot({ configOptions: update.configOptions }));
          } else {
            initialConfigOptions = update.configOptions;
            initialSnapshot = mergeAgyModelSnapshot(initialSnapshot, readAgyModelSnapshot({ configOptions: update.configOptions }));
          }
          return;
        }
        if (kind === 'agent_message_chunk') {
          const content = update.content as { readonly type: 'text'; readonly text: string };
          answerBytes += Buffer.byteLength(content.text);
          if (answerBytes > maxAnswerBytes) {
            stop('too-long');
            return;
          }
          messageParts.push(content.text);
          return;
        }
        return;
      }

      if (!isAllowedAgyResponseEnvelope(msg) || msg.id !== expectedResponseId) {
        stop('tool-attempted');
        return;
      }

      if (msg.error !== undefined) {
        const rawErr = JSON.stringify(msg.error).slice(0, 512);
        errorText += ` ${rawErr}`;
        const diag = classifyAgyFailureText(rawErr);
        if (diag.notSignedIn) stop('not-signed-in');
        else if (diag.usageLimited || diag.quotaExhausted) stop('plan-used-up');
        else if (msg.id === AGY_ACP_ID_SET_MODEL || msg.id === AGY_ACP_ID_SET_EFFORT) stop('wrong-model');
        else stop('failed');
        return;
      }

      if (msg.id === AGY_ACP_ID_INITIALIZE && isRecord(msg.result)) {
        expectedResponseId = AGY_ACP_ID_SESSION_NEW;
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SESSION_NEW,
          method: 'session/new',
          params: {
            cwd: workspace,
            mcpServers: [],
            _meta: {
              antigravity: {
                systemPrompt: { append: systemAppend },
              },
            },
          },
        });
        return;
      }

      if (msg.id === AGY_ACP_ID_SESSION_NEW && isRecord(msg.result)) {
        if (typeof msg.result.sessionId !== 'string' || !msg.result.sessionId) {
          stop('failed');
          return;
        }
        sessionId = msg.result.sessionId;
        initialConfigOptions = msg.result.configOptions;
        initialSnapshot = readAgyModelSnapshot(msg.result);
        if (initialSnapshot.availableModels && !initialSnapshot.availableModels.includes(AGY_HELIUM_MODEL)) {
          stop('wrong-model');
          return;
        }
        setModelSent = true;
        expectedResponseId = AGY_ACP_ID_SET_MODEL;
        sendJson({
          jsonrpc: '2.0',
          id: AGY_ACP_ID_SET_MODEL,
          method: 'session/set_model',
          params: { sessionId, modelId: AGY_HELIUM_MODEL },
        });
        return;
      }

      if (msg.id === AGY_ACP_ID_SET_MODEL && isRecord(msg.result)) {
        expectedResponseId = null;
        if (msg.result.configOptions !== undefined) postSetModelConfigOptions = msg.result.configOptions;
        postSetModelSnapshot = mergeAgyModelSnapshot(postSetModelSnapshot, readAgyModelSnapshot(msg.result));
        advanceAfterModel();
        return;
      }

      if (msg.id === AGY_ACP_ID_SET_EFFORT && isRecord(msg.result)) {
        expectedResponseId = null;
        if (msg.result.configOptions !== undefined) postSetModelConfigOptions = msg.result.configOptions;
        postSetModelSnapshot = mergeAgyModelSnapshot(postSetModelSnapshot, readAgyModelSnapshot(msg.result));
        sendPrompt();
        return;
      }

      if (msg.id === AGY_ACP_ID_PROMPT && isRecord(msg.result)) {
        expectedResponseId = null;
        if (!isAllowedPlainTextPromptResult(msg.result)) {
          stop('tool-attempted');
          return;
        }
        postSetModelSnapshot = mergeAgyModelSnapshot(postSetModelSnapshot, readAgyModelSnapshot(msg.result));
        stopReason = msg.result.stopReason as string;
        tokens = tokensFromUsage(msg.result.usage);
        promptDone = true;
        clearInactivity();
        try { child?.stdin?.end(); } catch { /* Already ended. */ }
        resolveWork();
        return;
      }

      stop('tool-attempted');
    };

    flushPendingStdout = () => {
      if (!lineBuffer) return;
      const trailing = lineBuffer;
      lineBuffer = '';
      if (runState.failure === null) handleLine(trailing);
    };

    const emitStderrLine = (rawLine: string) => {
      if (!options.onStderrLine) return;
      const clean = sanitizeErrorDetail(rawLine);
      if (clean) options.onStderrLine(clean);
    };

    child.stdout.on('end', flushPendingStdout);
    child.stderr.on('end', () => {
      if (stderrLineBuffer) {
        emitStderrLine(stderrLineBuffer);
        stderrLineBuffer = '';
      }
    });
    child.once('close', () => {
      flushPendingStdout();
      closed = true;
      clearInactivity();
      resolveClose();
      resolveWork();
    });
    child.once('error', (error: unknown) => {
      const code = isRecord(error) && typeof error.code === 'string' ? error.code : '';
      if (pid === null) { closed = true; resolveClose(); }
      stop(code === 'ENOENT' || code === 'EACCES' ? 'no-command' : 'failed');
    });
    child.stdin.on('error', () => {
      if (!promptDone && runState.failure === null) stop('failed');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      if (runState.failure !== null) return;
      if (chunk.length > 0 && !promptDone) armInactivity();
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) { stop('too-long'); return; }
      lineBuffer += chunk.toString('utf8');
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const line of lines) {
        if (runState.failure !== null) break;
        handleLine(line);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > AGY_MAX_STDERR) { stop('too-long'); return; }
      stderrChunks.push(Buffer.from(chunk));
      if (options.onStderrLine) {
        stderrLineBuffer += chunk.toString('utf8');
        const lines = stderrLineBuffer.split(/\r?\n/);
        stderrLineBuffer = lines.pop() ?? '';
        for (const line of lines) emitStderrLine(line);
      }
    });

    signal.addEventListener('abort', onAbort, { once: true });
    deadlineTimer = setTimeout(() => stop('timeout'), Math.max(0, workEnd - performance.now()));
    armInactivity();

    if (signal.aborted) {
      onAbort();
    } else {
      expectedResponseId = AGY_ACP_ID_INITIALIZE;
      sendJson({
        jsonrpc: '2.0',
        id: AGY_ACP_ID_INITIALIZE,
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: {} },
      });
    }

    if (!closed && !promptDone && runState.failure === null) {
      await waitUntilOrSettled(workPromise, workEnd);
    }
    if (promptDone && !closed && runState.failure === null) {
      await waitUntilOrSettled(closePromise, Math.min(performance.now() + 300, workEnd));
    }
    if (!closed && !promptDone && runState.failure === null) stop('timeout');
  } catch {
    runState.failure ??= signal.aborted ? 'cancelled' : performance.now() >= workEnd ? 'timeout' : 'failed';
  } finally {
    if (deadlineTimer !== null) clearTimeout(deadlineTimer);
    clearInactivity();
    signal.removeEventListener('abort', onAbort);
    const cleanupDeadline = performance.now() + CLEANUP_BUDGET_MS;
    releaseTiedWatcher();
    if (child) {
      if (pid !== null && !groupAbsent(pid)) {
        const sig: NodeJS.Signals = runState.failure === 'tool-attempted' ? 'SIGKILL' : 'SIGTERM';
        try { killGroup(pid, sig); } catch { /* Already gone. */ }
        if (sig === 'SIGTERM') {
          await waitForChildCollection(() => closed, closePromise, pid, Math.min(performance.now() + 400, cleanupDeadline - 500));
          if (!groupAbsent(pid)) {
            try { killGroup(pid, 'SIGKILL'); } catch { /* Already gone. */ }
          }
        }
      }
      await waitForChildCollection(() => closed, closePromise, pid, cleanupDeadline);
    }
    flushPendingStdout();
    await removeWorkspaceBounded(workspace, performance.now() + 1_000, true);
  }

  const finalFailure = runState.failure;
  if (finalFailure === 'tool-attempted') return { is: 'none', why: 'tool-attempted', usd: 0 };
  if (signal.aborted || finalFailure === 'cancelled') return { is: 'none', why: 'cancelled', usd: 0 };
  if (finalFailure === 'timeout') return { is: 'none', why: 'timeout', usd: 0 };
  if (finalFailure === 'too-long') return { is: 'none', why: 'too-long', usd: 0 };
  if (finalFailure === 'no-command') return { is: 'none', why: 'no-command', usd: 0 };
  if (finalFailure === 'no-sandbox') return { is: 'none', why: 'no-sandbox', usd: 0 };

  const stderrText = Buffer.concat(stderrChunks).subarray(0, 16_384).toString('utf8');
  const combinedDiag = `${errorText} ${stderrText}`;
  const detail = sanitizeErrorDetail(combinedDiag);

  if (finalFailure !== null || !promptDone) {
    const diag = classifyAgyFailureText(combinedDiag);
    if (diag.notSignedIn) return { is: 'none', why: 'not-signed-in', usd: 0, ...(detail ? { detail } : {}) };
    if (diag.usageLimited || diag.quotaExhausted) return { is: 'none', why: 'plan-used-up', usd: 0, ...(detail ? { detail } : {}) };
    if (finalFailure === 'wrong-model') return { is: 'none', why: 'wrong-model', usd: 0, ...(reportedModel ? { reportedModel } : {}), ...(detail ? { detail } : {}) };
    return { is: 'none', why: finalFailure ?? 'failed', usd: 0, ...(detail ? { detail } : {}) };
  }

  if (stopReason !== 'end_turn') {
    return { is: 'none', why: stopReason === 'max_tokens' ? 'too-long' : 'failed', usd: 0 };
  }

  const text = messageParts.join('');
  if (!tokens && Buffer.byteLength(text) <= MAX_REFUSAL_NOTICE_BYTES && AGY_ERROR_NOTICE.test(text)) {
    const diag = classifyAgyFailureText(text);
    if (diag.notSignedIn) return { is: 'none', why: 'not-signed-in', usd: 0 };
    if (diag.usageLimited || diag.quotaExhausted) return { is: 'none', why: 'plan-used-up', usd: 0 };
  }

  const checked = verifyAgyModelAndEffort(AGY_HELIUM_MODEL, AGY_HELIUM_EFFORT, initialSnapshot, postSetModelSnapshot);
  if (!checked.ok) {
    return { is: 'none', why: checked.why, usd: 0, ...(checked.reportedModel ? { reportedModel: checked.reportedModel } : {}) };
  }

  if (!text.trim()) return { is: 'none', why: 'failed', usd: 0 };
  return { is: 'answer', text, usd: 0, model: AGY_HELIUM_MODEL, ...(tokens ? { tokens } : {}) };
}
