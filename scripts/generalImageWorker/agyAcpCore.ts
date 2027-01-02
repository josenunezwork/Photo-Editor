import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { GeneralImageModelUsage } from '@/lib/automation/generalImage/types';

export const AGY_ACP_ID_INITIALIZE = 1;
export const AGY_ACP_ID_SESSION_NEW = 2;
export const AGY_ACP_ID_SET_MODEL = 3;
export const AGY_ACP_ID_SET_EFFORT = 5;
export const AGY_ACP_ID_PROMPT = 6;

export const AGY_CLI_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'] as const);
export type AgyCliEffort = typeof AGY_CLI_EFFORTS[number];

export const AGY_ACP_ARGUMENTS = Object.freeze([
  'acp',
  '--stdio',
  '--sandbox',
  '--include-default-customizations=false',
  '--disable-telemetry',
] as const);

export const AGY_MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{1,80}$/;
export const AGY_MAX_STDOUT = 4 * 1024 * 1024;
export const AGY_MAX_STDERR = 256 * 1024;
export const AGY_MAX_MESSAGE_BYTES = 262_144;

export const AGY_NO_TOOL_RULE = 'Do NOT call any tool, run any command, read or write any file, browse the web, search, or spawn subagents.';

export const NON_REPLY_SESSION_UPDATES: ReadonlySet<unknown> = new Set([
  'config_option_update',
  'available_commands_update',
  'current_mode_update',
]);

export type AgyPromptBlock =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image'; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string }>;

/**
 * Allow-listed environment: no provider API keys, tokens, secrets, NODE_OPTIONS, or terminal colour codes,
 * and background auto-updates frozen so the executable cannot mutate mid-run.
 */
export function agyCliEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const value: NodeJS.ProcessEnv = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']) {
    if (source[key] !== undefined) value[key] = source[key];
  }
  return { ...value, NO_COLOR: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' };
}

export function agyCliArguments(input: Readonly<{ model: string; effort: AgyCliEffort }>): string[] {
  if (!AGY_MODEL_PATTERN.test(input.model) || !AGY_CLI_EFFORTS.includes(input.effort)) {
    throw new Error('Invalid planner process configuration.');
  }
  return [...AGY_ACP_ARGUMENTS];
}

export function waitUntilOrSettled(promise: Promise<unknown>, deadline: number): Promise<void> {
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

export function groupAbsent(pid: number): boolean {
  try { process.kill(-pid, 0); return false; } catch (error) { return isRecord(error) && error.code === 'ESRCH'; }
}

export function killGroup(pid: number, signal: NodeJS.Signals): void {
  try { process.kill(-pid, signal); } catch (error) { if (!isRecord(error) || error.code !== 'ESRCH') throw new Error('The planner process group could not be collected.'); }
}

export async function waitForChildCollection(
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

export async function createIsolatedAgyWorkspace(prefix: string): Promise<string> {
  const workspace = await mkdtemp(join(await realpath(tmpdir()), prefix));
  await chmod(workspace, 0o500);
  return workspace;
}

export async function removeWorkspaceBounded(workspace: string, deadline: number, force = false): Promise<boolean> {
  const remaining = Math.max(0, deadline - performance.now());
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chmod(workspace, 0o700)
        .catch(() => undefined)
        .then(() => rm(workspace, { recursive: true, force }))
        .then(() => true, () => false),
      new Promise<boolean>(resolve => { cleanupTimer = setTimeout(() => resolve(false), remaining); }),
    ]);
  } finally {
    if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
  }
}

export function findConfigOption(configOptions: unknown, id: string): { currentValue?: string; values: string[] } | null {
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

export function rejectPermissionResponse(id: unknown, params: unknown): string {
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

export function selectThoughtLevel(values: readonly string[], requested: AgyCliEffort): string | null {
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

export function sanitizeErrorDetail(raw: string): string | undefined {
  const cleaned = raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/\bAQ\.[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '••••')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer ••••')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 240) : undefined;
}

export function agyCliModelUsage(rawUsage: unknown, _inputLimit?: number, _outputLimit?: number): GeneralImageModelUsage | null {
  if (!isRecord(rawUsage)) return null;
  const rawInput = rawUsage.inputTokens;
  const output = rawUsage.outputTokens;
  const cachedRead = rawUsage.cachedReadTokens ?? 0;
  const cachedWrite = rawUsage.cachedWriteTokens ?? 0;
  const rawThought = rawUsage.thoughtTokens ?? 0;
  const totalTokens = rawUsage.totalTokens;
  if (![rawInput, output, cachedRead, cachedWrite, rawThought].every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) {
    return null;
  }
  if (totalTokens !== undefined && (typeof totalTokens !== 'number' || !Number.isSafeInteger(totalTokens) || totalTokens < 0)) {
    return null;
  }
  const fresh = rawInput as number;
  const out = output as number;
  const cached = cachedRead as number;
  const written = cachedWrite as number;
  const inclusive = typeof totalTokens === 'number' && totalTokens === fresh + out && cached + written <= fresh;
  const inputTokens = inclusive ? fresh : fresh + cached + written;
  if (!Number.isSafeInteger(inputTokens) || cached + written > inputTokens) return null;
  return Object.freeze({ inputTokens, outputTokens: out, cachedInputTokens: cached, cacheWriteTokens: written, estimatedCostMicros: 0 });
}

export function agyThoughtTokens(rawUsage: unknown): number | null {
  if (!isRecord(rawUsage)) return null;
  const value = rawUsage.thoughtTokens;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function classifyAgyFailureText(combinedDiag: string): Readonly<{ notSignedIn: boolean; usageLimited: boolean; quotaExhausted: boolean }> {
  // Match explicit auth failures only; bare "oauth" matches benign ACP initialize authMethods listings.
  const notSignedIn = /authentication required|not logged in|unauthenticated|failed to authenticate|oauth token|re-authenticate/i.test(combinedDiag);
  const usageLimited = /usage limit|rate limit|quota|resource_exhausted/i.test(combinedDiag);
  const quotaExhausted = usageLimited && /usage limit|quota/i.test(combinedDiag)
    && !/per[ _-]?minute|rate[ _-]?limit|try again in|retry in/i.test(combinedDiag);
  return { notSignedIn, usageLimited, quotaExhausted };
}

/**
 * The wait in the last "Resets in 44h9m1s" of `text`, or null. The seconds are required, so a line cut short never gives
 * an earlier time. The wait counts from when agy wrote the line, so pass only text one turn was refused with: the warm
 * server's error output is shared by every turn, and an old line read there again would start the wait over.
 */
export function agyResetWaitMs(text: string): number | null {
  const found = [...text.matchAll(/\bresets in (?:(\d{1,4})h)?(?:(\d{1,2})m)?(\d{1,2}(?:\.\d{1,9})?)s(?!\w)/gi)].at(-1);
  return found ? Math.round((Number(found[1] ?? 0) * 3600 + Number(found[2] ?? 0) * 60 + Number(found[3])) * 1000) : null;
}

/** True for any agent-to-client JSON-RPC method other than `session/update` (permission requests, file ops, terminal/commands, tools). */
export function isAgyToolMethod(method: string): boolean {
  return method !== 'session/update';
}

const TOOL_UPDATE_KIND = /tool|command|terminal|file|fs|exec|shell|mcp/i;

/** True when an ACP `session/update` payload carries any sign of a tool call, file access, command, or non-text resource content. */
export function isAgyToolSessionUpdate(update: Record<string, unknown>): boolean {
  const kind = update.sessionUpdate;
  if (typeof kind !== 'string') return false;
  if (kind === 'available_commands_update') return false;
  if (kind === 'tool_call' || kind === 'tool_call_update' || kind.startsWith('tool_') || TOOL_UPDATE_KIND.test(kind)) return true;
  for (const field of ['toolCallId', 'toolCall', 'toolName', 'command', 'filePath', 'fsPath']) {
    if (update[field] !== undefined) return true;
  }
  if (kind === 'agent_message_chunk' && isRecord(update.content)) {
    const contentType = update.content.type;
    if (typeof contentType === 'string' && contentType !== 'text') return true;
  }
  return false;
}

export interface AgyModelSnapshot {
  readonly model: string | null;
  readonly thoughtLevel: string | null;
  readonly availableModels: readonly string[] | null;
}

const nonEmptyString = (value: unknown): string | null => (typeof value === 'string' && value.trim().length > 0 ? value.trim() : null);

export function readAgyModelSnapshot(source: unknown): AgyModelSnapshot {
  if (!isRecord(source)) return { model: null, thoughtLevel: null, availableModels: null };
  const models = isRecord(source.models) ? source.models : null;
  const meta = isRecord(source._meta) ? source._meta : null;
  const availableModels = models && Array.isArray(models.availableModels)
    ? models.availableModels.flatMap(entry => (isRecord(entry) && typeof entry.modelId === 'string' && entry.modelId.trim() ? [entry.modelId.trim()] : []))
    : null;
  const directModel = nonEmptyString(source.modelId)
    ?? nonEmptyString(source.currentModelId)
    ?? nonEmptyString(source.model)
    ?? (models ? nonEmptyString(models.currentModelId) : null)
    ?? (meta ? nonEmptyString(meta.modelId) ?? nonEmptyString(meta.model) : null);
  const configModel = findConfigOption(source.configOptions, 'model')?.currentValue ?? null;
  const configThought = findConfigOption(source.configOptions, 'thought_level')?.currentValue ?? null;
  return {
    model: directModel ?? (configModel && configModel.trim() ? configModel.trim() : null),
    thoughtLevel: configThought && configThought.trim() ? configThought.trim() : null,
    availableModels: availableModels && availableModels.length > 0 ? availableModels : null,
  };
}

export function mergeAgyModelSnapshot(base: AgyModelSnapshot, next: AgyModelSnapshot): AgyModelSnapshot {
  return {
    model: next.model ?? base.model,
    thoughtLevel: next.thoughtLevel ?? base.thoughtLevel,
    availableModels: next.availableModels ?? base.availableModels,
  };
}

/**
 * Verifies that `agy` actually confirmed the exact requested model and thinking level (not another model, and not silent).
 * Real `agy` emits `model: "gemini-helium"` + `thought_level: "low"` in `config_option_update` after `session/set_model("gemini-helium-low")`.
 */
export function verifyAgyModelAndEffort(
  requestedModel: string,
  requestedEffort: AgyCliEffort,
  initial: AgyModelSnapshot,
  afterSetModel: AgyModelSnapshot,
): { readonly ok: true } | { readonly ok: false; readonly why: 'no-model' | 'wrong-model'; readonly reportedModel?: string } {
  const family = requestedModel.endsWith(`-${requestedEffort}`) ? requestedModel.slice(0, -(requestedEffort.length + 1)) : null;
  const model = afterSetModel.model ?? initial.model;
  const thoughtLevel = afterSetModel.thoughtLevel ?? initial.thoughtLevel;
  if (model === null) return { ok: false, why: 'no-model' };
  const exactMatch = model === requestedModel && (thoughtLevel === null || thoughtLevel === requestedEffort);
  const familyMatch = family !== null && model === family && thoughtLevel === requestedEffort;
  if (exactMatch || familyMatch) return { ok: true };
  const reportedModel = thoughtLevel && !model.endsWith(`-${thoughtLevel}`) ? `${model} (thinking ${thoughtLevel})` : model;
  return { ok: false, why: 'wrong-model', reportedModel };
}
