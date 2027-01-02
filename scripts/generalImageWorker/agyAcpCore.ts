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

const hasOnlyKeys = (record: Record<string, unknown>, allowed: ReadonlySet<string>): boolean =>
  Object.keys(record).every(key => allowed.has(key));
const isOptionalString = (value: unknown): boolean => value === undefined || value === null || typeof value === 'string';
const isNonNegNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isNonNegInt = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const ALLOWED_NOTIFICATION_ENVELOPE_KEYS: ReadonlySet<string> = new Set(['jsonrpc', 'method', 'params']);
const ALLOWED_RESPONSE_RESULT_KEYS: ReadonlySet<string> = new Set(['jsonrpc', 'id', 'result']);
const ALLOWED_RESPONSE_ERROR_KEYS: ReadonlySet<string> = new Set(['jsonrpc', 'id', 'error']);
const ALLOWED_SESSION_UPDATE_PARAM_KEYS: ReadonlySet<string> = new Set(['sessionId', 'update']);
const ALLOWED_SESSION_UPDATE_KEYS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  agent_message_chunk: new Set(['sessionUpdate', 'content', 'messageId']),
  agent_thought_chunk: new Set(['sessionUpdate', 'content', 'messageId']),
  config_option_update: new Set(['sessionUpdate', 'configOptions']),
  available_commands_update: new Set(['sessionUpdate', 'availableCommands']),
  current_mode_update: new Set(['sessionUpdate', 'currentModeId']),
  session_info_update: new Set(['sessionUpdate', 'title', 'updatedAt']),
  usage_update: new Set(['sessionUpdate', 'used', 'size', 'cost', '_meta']),
});
const ALLOWED_TEXT_CONTENT_KEYS: ReadonlySet<string> = new Set(['type', 'text']);
const ALLOWED_AVAILABLE_COMMAND_KEYS: ReadonlySet<string> = new Set(['name', 'description', 'input']);
const ALLOWED_AVAILABLE_COMMAND_INPUT_KEYS: ReadonlySet<string> = new Set(['hint']);
const ALLOWED_CONFIG_OPTION_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'category', 'type', 'currentValue', 'options', 'description']);
const ALLOWED_CONFIG_OPTION_VALUE_KEYS: ReadonlySet<string> = new Set(['value', 'name', 'description']);
const ALLOWED_CONFIG_OPTION_GROUP_KEYS: ReadonlySet<string> = new Set(['group', 'name', 'options']);
const ALLOWED_USAGE_COST_KEYS: ReadonlySet<string> = new Set(['amount', 'currency']);
const ALLOWED_PROMPT_RESULT_KEYS: ReadonlySet<string> = new Set(['stopReason', 'usage', 'model', 'modelId', 'currentModelId', 'configOptions']);
const ALLOWED_PROMPT_USAGE_KEYS: ReadonlySet<string> = new Set(['inputTokens', 'outputTokens', 'cachedReadTokens', 'cachedWriteTokens', 'thoughtTokens', 'totalTokens']);
const TURN_NOTE_KEYS: ReadonlySet<string> = new Set(['antigravity']), TURN_NOTE_OWN_KEYS: ReadonlySet<string> = new Set(['turnUsage']);
const ALLOWED_PROMPT_STOP_REASONS: ReadonlySet<string> = new Set(['end_turn', 'max_tokens']);

const isAllowedConfigOptionValue = (item: unknown): boolean =>
  isRecord(item) && hasOnlyKeys(item, ALLOWED_CONFIG_OPTION_VALUE_KEYS)
  && typeof item.value === 'string' && isOptionalString(item.name) && isOptionalString(item.description);

const isAllowedConfigOptionEntry = (item: unknown): boolean =>
  isAllowedConfigOptionValue(item)
  || (isRecord(item) && hasOnlyKeys(item, ALLOWED_CONFIG_OPTION_GROUP_KEYS)
    && typeof item.group === 'string' && isOptionalString(item.name)
    && Array.isArray(item.options) && item.options.every(isAllowedConfigOptionValue));

const isAllowedConfigOptions = (list: unknown): boolean =>
  Array.isArray(list) && list.every(opt =>
    isRecord(opt) && hasOnlyKeys(opt, ALLOWED_CONFIG_OPTION_KEYS)
    && typeof opt.id === 'string'
    && isOptionalString(opt.name) && isOptionalString(opt.category) && isOptionalString(opt.type)
    && isOptionalString(opt.currentValue) && isOptionalString(opt.description)
    && (opt.options === undefined || (Array.isArray(opt.options) && opt.options.every(isAllowedConfigOptionEntry))),
  );

const isAllowedUsageCost = (cost: unknown): boolean =>
  cost === undefined || cost === null
  || (isRecord(cost) && hasOnlyKeys(cost, ALLOWED_USAGE_COST_KEYS) && isNonNegNumber(cost.amount) && typeof cost.currency === 'string');

const isAllowedPromptUsage = (usage: unknown): boolean =>
  usage === undefined || usage === null
  || (isRecord(usage) && hasOnlyKeys(usage, ALLOWED_PROMPT_USAGE_KEYS) && Object.values(usage).every(v => v === undefined || isNonNegInt(v)));

/** The one note that agy adds to a count: the tokens of this turn, as numbers and nothing else. */
const isTurnUsageNote = (meta: unknown): boolean => {
  if (meta === undefined) return true;
  const own = isRecord(meta) && hasOnlyKeys(meta, TURN_NOTE_KEYS) ? meta.antigravity : null;
  return isRecord(own) && hasOnlyKeys(own, TURN_NOTE_OWN_KEYS) && isRecord(own.turnUsage) && isAllowedPromptUsage(own.turnUsage);
};

/** Only `session/update` is allowed from the agent during a plain-text answer. */
export function isAllowedAgyAgentMethod(method: string): boolean {
  return method === 'session/update';
}

/** Validates the top-level JSON-RPC 2.0 notification envelope (no `id` or extra keys). */
export function isAllowedAgyNotificationEnvelope(msg: Record<string, unknown>): boolean {
  return msg.jsonrpc === '2.0' && hasOnlyKeys(msg, ALLOWED_NOTIFICATION_ENVELOPE_KEYS) && msg.method === 'session/update';
}

/** Validates the top-level JSON-RPC 2.0 response envelope (no extra keys). */
export function isAllowedAgyResponseEnvelope(msg: Record<string, unknown>): boolean {
  if (msg.jsonrpc !== '2.0' || msg.id === undefined) return false;
  return (msg.result !== undefined && hasOnlyKeys(msg, ALLOWED_RESPONSE_RESULT_KEYS))
    || (msg.error !== undefined && hasOnlyKeys(msg, ALLOWED_RESPONSE_ERROR_KEYS));
}

/** Deep allow-list of ACP `session/update` payload kinds and nested fields needed for a plain-text answer. Everything else is refused. */
export function isAllowedPlainTextSessionUpdate(update: Record<string, unknown>): boolean {
  const kind = update.sessionUpdate;
  if (typeof kind !== 'string' || !Object.hasOwn(ALLOWED_SESSION_UPDATE_KEYS, kind)) return false;
  if (!hasOnlyKeys(update, ALLOWED_SESSION_UPDATE_KEYS[kind]!)) return false;
  if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
    const content = update.content;
    return (update.messageId === undefined || typeof update.messageId === 'string')
      && isRecord(content) && hasOnlyKeys(content, ALLOWED_TEXT_CONTENT_KEYS) && content.type === 'text' && typeof content.text === 'string';
  }
  if (kind === 'config_option_update') {
    return isAllowedConfigOptions(update.configOptions);
  }
  if (kind === 'available_commands_update') {
    return Array.isArray(update.availableCommands) && update.availableCommands.every(cmd =>
      isRecord(cmd) && hasOnlyKeys(cmd, ALLOWED_AVAILABLE_COMMAND_KEYS)
      && typeof cmd.name === 'string' && isOptionalString(cmd.description)
      && (cmd.input === undefined || cmd.input === null
        || (isRecord(cmd.input) && hasOnlyKeys(cmd.input, ALLOWED_AVAILABLE_COMMAND_INPUT_KEYS) && typeof cmd.input.hint === 'string')),
    );
  }
  if (kind === 'current_mode_update') {
    return typeof update.currentModeId === 'string';
  }
  if (kind === 'session_info_update') {
    return isOptionalString(update.title) && isOptionalString(update.updatedAt);
  }
  if (kind === 'usage_update') {
    return (update.used === undefined || isNonNegNumber(update.used))
      && (update.size === undefined || isNonNegNumber(update.size))
      && isAllowedUsageCost(update.cost) && isTurnUsageNote(update._meta);
  }
  return false;
}

/** Validates the full `session/update` params envelope, including exact session binding and the strict update allow-list. */
export function isAllowedPlainTextSessionUpdateParams(
  params: unknown,
  expectedSessionId: string | null,
): params is Readonly<{ sessionId: string; update: Record<string, unknown> }> {
  if (!isRecord(params) || !hasOnlyKeys(params, ALLOWED_SESSION_UPDATE_PARAM_KEYS)) return false;
  if (expectedSessionId === null || params.sessionId !== expectedSessionId) return false;
  return isRecord(params.update) && isAllowedPlainTextSessionUpdate(params.update);
}

/** Deep allow-list of `session/prompt` result fields, nested usage/configOptions, and stop reasons needed for a plain-text answer. */
export function isAllowedPlainTextPromptResult(result: Record<string, unknown>): boolean {
  if (!hasOnlyKeys(result, ALLOWED_PROMPT_RESULT_KEYS)) return false;
  return typeof result.stopReason === 'string' && ALLOWED_PROMPT_STOP_REASONS.has(result.stopReason)
    && isOptionalString(result.model) && isOptionalString(result.modelId) && isOptionalString(result.currentModelId)
    && isAllowedPromptUsage(result.usage)
    && (result.configOptions === undefined || isAllowedConfigOptions(result.configOptions));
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
  const modelChanged = next.model !== null && next.model !== base.model;
  return {
    model: next.model ?? base.model,
    thoughtLevel: modelChanged ? next.thoughtLevel : (next.thoughtLevel ?? base.thoughtLevel),
    availableModels: next.availableModels ?? base.availableModels,
  };
}

/**
 * Verifies that `agy` actually confirmed the exact requested model and thinking level (not another model, and not silent).
 * A model named anew after `session/set_model` must itself confirm `requestedEffort` rather than inheriting a prior model's thought level.
 */
export function verifyAgyModelAndEffort(
  requestedModel: string,
  requestedEffort: AgyCliEffort,
  initial: AgyModelSnapshot,
  afterSetModel: AgyModelSnapshot,
): { readonly ok: true } | { readonly ok: false; readonly why: 'no-model' | 'wrong-model'; readonly reportedModel?: string } {
  const family = requestedModel.endsWith(`-${requestedEffort}`) ? requestedModel.slice(0, -(requestedEffort.length + 1)) : null;
  const model = afterSetModel.model ?? initial.model;
  if (model === null) return { ok: false, why: 'no-model' };
  const namedAnew = afterSetModel.model !== null;
  const thoughtLevel = namedAnew ? afterSetModel.thoughtLevel : (afterSetModel.thoughtLevel ?? initial.thoughtLevel);
  const exactMatch = model === requestedModel && (thoughtLevel === null || thoughtLevel === requestedEffort);
  const familyMatch = family !== null && model === family && thoughtLevel === requestedEffort;
  if (exactMatch || familyMatch) return { ok: true };
  const reportedModel = thoughtLevel && !model.endsWith(`-${thoughtLevel}`) ? `${model} (thinking ${thoughtLevel})` : model;
  return { ok: false, why: 'wrong-model', reportedModel };
}
