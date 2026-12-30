/**
 * Why the engine cannot serve a request, in a closed form the page turns into words in one place (engineProblemCopy.ts).
 * It carries a kind, at most the id of the tool or service behind it, at most a reset time, and whether the engine
 * checked it just now: never provider text, a path, a key or a token. It travels in a response header, on the status
 * reply (before Send) and on a refused model turn (with the failure), because older pages read both bodies as exact
 * records and would treat a new key as no engine or as an unrecognised refusal. A page that cannot read it keeps its
 * old sentence.
 */
import type { GeneralImageModelRefusalCause } from './errors';
import type { GeneralImageProviderState } from './providerState';

export const GENERAL_IMAGE_ENGINE_PROBLEM_HEADER = 'X-Gimpshop-Engine-Problem';

export const GENERAL_IMAGE_ENGINE_PROBLEM_KINDS = Object.freeze([
  'cli-signed-out', 'cli-missing', 'usage-limit', 'key-missing', 'key-refused', 'sandbox-down', 'sandbox-recovering', 'offline', 'provider-refused', 'timed-out', 'cli-updated', 'cli-not-accepted', 'cli-not-signed', 'cli-answer-unknown',
] as const);
export type GeneralImageEngineProblemKind = typeof GENERAL_IMAGE_ENGINE_PROBLEM_KINDS[number];

/** Planner and critic providers the engine names; the same ids the status reports as `provider`. */
export const GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS = Object.freeze(['claude-cli', 'codex-cli', 'agy-cli', 'gemini', 'openai', 'anthropic'] as const);
export type GeneralImageEngineProblemTool = typeof GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS[number];

/** Which side's fixed version refused the installed tool: the model that plans, or the one that reviews. */
export type GeneralImageEnginePinSide = 'planner' | 'critic';
/**
 * What a copied start or restart command does with the settings typed for this start and never saved. `carry` holds those
 * it repeats, as `flag:value` pairs: only a time limit, reasoning efforts, an `installed` version and "no image service".
 * `omits` names the kinds it leaves out: an image service or limit (the person did not save that spending), or anything
 * else; `models` alone says a start with the saved settings would be another engine, so no command is offered. Absent,
 * there was nothing of the kind.
 */
export type GeneralImageEngineRestart = Readonly<{ carry?: string; omits?: 'image' | 'other' | 'image,other' | 'models' }>;
const CARRIED = '(?:planner-turn-timeout-sec:[1-9][0-9]{0,2}|(?:routine|repair|critic|expert-critic)-reasoning-effort:(?:default|none|low|medium|high|xhigh|max)|(?:planner|critic)-executable-profile:installed|image-provider:none)';
const CARRY = new RegExp(`^${CARRIED}(?:,${CARRIED}){0,7}$`);
export const isGeneralImageEngineCarry = (value: unknown): value is string => typeof value === 'string' && CARRY.test(value);
export function isGeneralImageEngineRestart(value: Readonly<{ carry?: unknown; omits?: unknown }>): value is GeneralImageEngineRestart {
  return (value.carry === undefined || isGeneralImageEngineCarry(value.carry)) && (value.omits === undefined || value.omits === 'image' || value.omits === 'other' || value.omits === 'image,other' || value.omits === 'models');
}
const isPinSide = (value: unknown): value is GeneralImageEnginePinSide => value === 'planner' || value === 'critic';

/**
 * `until` is epoch milliseconds and is set only on `usage-limit`, when the tool said when its limit resets.
 * `pin` is set only on `cli-not-accepted`, and only when accepting the installed build on that side surely clears it and
 * leaves the other side as it is; without it the page offers no command.
 * `checked` is set only when the engine found the problem by a check it repeats on every status read (a missing or
 * updated tool, a missing key, a stopped sandbox), so it stops the moment the person fixes it. Anything the engine
 * only remembers from an earlier turn (a refused sign-in or key, a used-up quota) is never `checked`: it may already be
 * fixed, and only a turn can tell.
 */
export type GeneralImageEngineProblem = Readonly<{ kind: GeneralImageEngineProblemKind; tool?: GeneralImageEngineProblemTool; until?: number; pin?: GeneralImageEnginePinSide; checked?: true } & GeneralImageEngineRestart>;

/** A reset further away than this (weekly limits are the longest) or already past says nothing a person can use. */
export const GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS = 8 * 86_400_000;

const CLI_TOOLS: ReadonlySet<GeneralImageEngineProblemTool> = new Set(['claude-cli', 'codex-cli', 'agy-cli']);
/** The kinds a status read can find by itself, so only they can be `checked`. */
const CHECKABLE: ReadonlySet<GeneralImageEngineProblemKind> = new Set(['cli-missing', 'cli-updated', 'cli-not-accepted', 'cli-not-signed', 'cli-answer-unknown', 'key-missing', 'sandbox-down', 'sandbox-recovering']);
const validTime = (value: number) => Number.isSafeInteger(value) && value > 0;
const isKind = (value: unknown): value is GeneralImageEngineProblemKind => (GENERAL_IMAGE_ENGINE_PROBLEM_KINDS as readonly unknown[]).includes(value);

export function generalImageEngineProblemTool(provider: unknown): GeneralImageEngineProblemTool | undefined {
  return (GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS as readonly unknown[]).includes(provider) ? provider as GeneralImageEngineProblemTool : undefined;
}

export function isGeneralImageCliTool(tool: GeneralImageEngineProblemTool | undefined): boolean {
  return tool !== undefined && CLI_TOOLS.has(tool);
}

function problem(kind: GeneralImageEngineProblemKind, tool: GeneralImageEngineProblemTool | undefined, until?: number, checked = false, { pin, carry, omits }: Pick<GeneralImageEngineProblem, 'pin' | 'carry' | 'omits'> = {}): GeneralImageEngineProblem {
  return Object.freeze({
    kind, ...(tool ? { tool } : {}), ...(kind === 'usage-limit' && until !== undefined && validTime(until) ? { until } : {}),
    ...(kind === 'cli-not-accepted' && isPinSide(pin) ? { pin } : {}),
    ...(isGeneralImageEngineRestart({ carry, omits }) ? { ...(carry ? { carry } : {}), ...(omits ? { omits } : {}) } : {}),
    ...(checked && CHECKABLE.has(kind) ? { checked: true as const } : {}),
  });
}

/** The reset time worth saying: ahead of now and within the horizon, else null (unknown). */
export function generalImageEngineProblemResetAt(value: GeneralImageEngineProblem, now: number): number | null {
  const until = value.until;
  return until !== undefined && until > now && until - now <= GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS ? until : null;
}

/** `kind[;tool=<id>][;until=<ms>][;pin=<side>][;carry=<flag:value,…>][;omits=<kinds>][;checked]`. Throws on anything outside the closed set, so nothing else can reach the header. */
export function formatGeneralImageEngineProblemHeader(value: GeneralImageEngineProblem): string {
  if (!isKind(value.kind) || (value.tool !== undefined && !generalImageEngineProblemTool(value.tool))
    || (value.until !== undefined && (value.kind !== 'usage-limit' || !validTime(value.until)))
    || (value.pin !== undefined && (value.kind !== 'cli-not-accepted' || !isPinSide(value.pin))) || !isGeneralImageEngineRestart(value)
    || (value.checked !== undefined && (value.checked !== true || !CHECKABLE.has(value.kind)))) throw new TypeError('Invalid engine problem.');
  return `${value.kind}${value.tool ? `;tool=${value.tool}` : ''}${value.until === undefined ? '' : `;until=${value.until}`}${value.pin ? `;pin=${value.pin}` : ''}${value.carry ? `;carry=${value.carry}` : ''}${value.omits ? `;omits=${value.omits}` : ''}${value.checked ? ';checked' : ''}`;
}

/** Strict: anything but the exact format gives undefined, so a malformed header never fails a status read or a refusal. */
export function parseGeneralImageEngineProblemHeader(value: string | null | undefined): GeneralImageEngineProblem | undefined {
  if (typeof value !== 'string' || value.length > 512) return undefined;
  const match = /^([a-z-]+)(?:;tool=([a-z-]+))?(?:;until=([1-9][0-9]*))?(?:;pin=(planner|critic))?(?:;carry=([a-z0-9:,-]+))?(?:;omits=([a-z,]+))?(;checked)?$/.exec(value);
  if (!match || !isKind(match[1])) return undefined;
  const tool = match[2] === undefined ? undefined : generalImageEngineProblemTool(match[2]);
  if (match[2] !== undefined && tool === undefined) return undefined;
  const until = match[3] === undefined ? undefined : Number(match[3]);
  if (until !== undefined && (match[1] !== 'usage-limit' || !validTime(until))) return undefined;
  const pin = isPinSide(match[4]) ? match[4] : undefined, restart = { carry: match[5], omits: match[6] };
  if ((pin !== undefined && match[1] !== 'cli-not-accepted') || !isGeneralImageEngineRestart(restart)) return undefined;
  if (match[7] !== undefined && !CHECKABLE.has(match[1])) return undefined;
  return problem(match[1], tool, until, match[7] !== undefined, { pin, ...restart });
}

/**
 * Send is withheld only for what the engine checked just now and will check again on the next status read, so the
 * block lifts by itself once the person fixes it. Remembered news (a sign-in or key refused by an earlier turn, a used-up
 * quota) is said as a warning and Send stays: the person may already have fixed it, and only a turn can tell.
 */
export function generalImageEngineProblemBlocksSend(value: GeneralImageEngineProblem | null | undefined): boolean {
  return value?.checked === true;
}

const timedOut = (error: unknown): boolean => {
  for (let current = error, depth = 0; typeof current === 'object' && current !== null && depth < 4; current = (current as { cause?: unknown }).cause, depth += 1) {
    if ((current as { name?: unknown }).name === 'TimeoutError') return true;
  }
  return false;
};

/**
 * Engine side, for a model request that failed before a usable reply: out of time (its own timeout fired, or the turn's
 * deadline has passed) is `timed-out`; any other failure before the service answered is `offline`; a failure after it
 * answered names nothing.
 */
export function generalImageNoReplyProblem(error: unknown, deadlineAt: number | undefined, answered = false, now: number = Date.now()): GeneralImageEngineProblem | null {
  if (timedOut(error) || (deadlineAt !== undefined && now >= deadlineAt)) return problem('timed-out', undefined);
  return answered ? null : problem('offline', undefined);
}

/** Engine side: a command-line tool whose path does not exist is `cli-missing`; any other failed check (an unapproved build) names none. */
export function generalImageMissingCommandProblem(error: unknown, tool: GeneralImageEngineProblemTool): GeneralImageEngineProblem | null {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT' ? problem('cli-missing', tool) : null;
}

type RoutingProviders = Readonly<{ plannerProvider: string; critic: Readonly<{ provider?: string }>; 'expert-critic'?: Readonly<{ provider?: string }> }>;

/** The tool to name for the whole engine: the planner's, when the critic uses the same one; otherwise none is named. */
export function generalImageEngineSharedTool(provider: unknown, routing: RoutingProviders | null | undefined): GeneralImageEngineProblemTool | undefined {
  const planner = routing ? routing.plannerProvider : provider;
  if (routing && ![routing.critic.provider, routing['expert-critic']?.provider].every(entry => (entry ?? planner) === planner)) return undefined;
  return generalImageEngineProblemTool(planner);
}

/**
 * Engine side, for a refused model turn: the problem a provider named itself, or the one its closed cause implies for the
 * tool that served the turn. Causes that say nothing a person can fix (a busy service, an oversized request) give null.
 * Never `checked`: it is what one turn met.
 */
export function generalImageEngineProblemForRefusal(
  named: GeneralImageEngineProblem | null | undefined, cause: GeneralImageModelRefusalCause | null | undefined, provider: unknown,
): GeneralImageEngineProblem | null {
  const tool = generalImageEngineProblemTool(provider);
  if (named) return problem(named.kind, named.tool ?? tool, named.until, false, named);
  switch (cause) {
    case 'provider-auth': return problem(isGeneralImageCliTool(tool) ? 'cli-signed-out' : 'key-refused', tool);
    case 'provider-quota': return problem('usage-limit', tool);
    case 'provider-rejected': return problem('provider-refused', tool);
    case 'turn-deadline': return problem('timed-out', tool);
    default: return null;
  }
}

/**
 * Engine side, for the status reply: what a backend found by its own check on this read (a missing tool or key:
 * `checked`), then a remembered sign-out or used-up quota (never `checked`), then a sandbox that is not running
 * (`checked`: the runtime is probed on every read), or one the engine is checking after a slow step and will reopen itself. A halt and a short rate limit keep their own provider-state words.
 */
export function generalImageEngineProblemForStatus(status: Readonly<{
  provider: string; modelRouting?: RoutingProviders | null; providerState?: GeneralImageProviderState; engineProblem?: GeneralImageEngineProblem;
}>, runtimeReady: boolean, now: number = Date.now(), sandboxRecovering = false): GeneralImageEngineProblem | null {
  const tool = generalImageEngineSharedTool(status.provider, status.modelRouting);
  if (status.engineProblem) return problem(status.engineProblem.kind, status.engineProblem.tool ?? tool, status.engineProblem.until, true, status.engineProblem);
  // Which sign-in is missing follows the planner's kind of tool, even when the critic's differs and no name is given.
  const planner = generalImageEngineProblemTool(status.modelRouting ? status.modelRouting.plannerProvider : status.provider);
  if (status.providerState?.kind === 'signed-out') return problem(isGeneralImageCliTool(planner) ? 'cli-signed-out' : 'key-refused', tool);
  if (status.providerState?.kind === 'quota') {
    const until = status.providerState.until;
    return problem('usage-limit', tool, until !== undefined && until > now && until - now <= GENERAL_IMAGE_ENGINE_RESET_HORIZON_MS ? until : undefined);
  }
  return runtimeReady ? null : problem(sandboxRecovering ? 'sandbox-recovering' : 'sandbox-down', undefined, undefined, true);
}
