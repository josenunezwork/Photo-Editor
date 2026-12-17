/**
 * Why the engine cannot serve a request, in a closed form the page turns into words in one place (engineProblemCopy.ts).
 * It carries a kind, at most the id of the tool or service behind it, and at most a reset time: never provider text,
 * a path, a key or a token. It travels in a response header, on the status reply (before Send) and on a refused model
 * turn (with the failure), because older pages read both bodies as exact records and would treat a new key as no engine
 * or as an unrecognised refusal. A page that cannot read it keeps its old sentence.
 */
import type { GeneralImageModelRefusalCause } from './errors';
import type { GeneralImageProviderState } from './providerState';

export const GENERAL_IMAGE_ENGINE_PROBLEM_HEADER = 'X-Gimpshop-Engine-Problem';

export const GENERAL_IMAGE_ENGINE_PROBLEM_KINDS = Object.freeze([
  'cli-signed-out', 'cli-missing', 'usage-limit', 'key-missing', 'key-refused', 'sandbox-down', 'offline', 'provider-refused', 'timed-out',
] as const);
export type GeneralImageEngineProblemKind = typeof GENERAL_IMAGE_ENGINE_PROBLEM_KINDS[number];

/** Planner and critic providers the engine names; the same ids the status reports as `provider`. */
export const GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS = Object.freeze(['claude-cli', 'codex-cli', 'agy-cli', 'gemini', 'openai', 'anthropic'] as const);
export type GeneralImageEngineProblemTool = typeof GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS[number];

/** `until` is epoch milliseconds and is set only on `usage-limit`, when the tool said when its limit resets. */
export type GeneralImageEngineProblem = Readonly<{ kind: GeneralImageEngineProblemKind; tool?: GeneralImageEngineProblemTool; until?: number }>;

const CLI_TOOLS: ReadonlySet<GeneralImageEngineProblemTool> = new Set(['claude-cli', 'codex-cli', 'agy-cli']);
const validTime = (value: number) => Number.isSafeInteger(value) && value > 0;
const isKind = (value: unknown): value is GeneralImageEngineProblemKind => (GENERAL_IMAGE_ENGINE_PROBLEM_KINDS as readonly unknown[]).includes(value);

export function generalImageEngineProblemTool(provider: unknown): GeneralImageEngineProblemTool | undefined {
  return (GENERAL_IMAGE_ENGINE_PROBLEM_TOOLS as readonly unknown[]).includes(provider) ? provider as GeneralImageEngineProblemTool : undefined;
}

export function isGeneralImageCliTool(tool: GeneralImageEngineProblemTool | undefined): boolean {
  return tool !== undefined && CLI_TOOLS.has(tool);
}

function problem(kind: GeneralImageEngineProblemKind, tool: GeneralImageEngineProblemTool | undefined, until?: number): GeneralImageEngineProblem {
  return Object.freeze({ kind, ...(tool ? { tool } : {}), ...(kind === 'usage-limit' && until !== undefined && validTime(until) ? { until } : {}) });
}

/** `kind[;tool=<id>][;until=<ms>]`. Throws on anything outside the closed set, so nothing else can reach the header. */
export function formatGeneralImageEngineProblemHeader(value: GeneralImageEngineProblem): string {
  if (!isKind(value.kind) || (value.tool !== undefined && !generalImageEngineProblemTool(value.tool))
    || (value.until !== undefined && (value.kind !== 'usage-limit' || !validTime(value.until)))) throw new TypeError('Invalid engine problem.');
  return `${value.kind}${value.tool ? `;tool=${value.tool}` : ''}${value.until === undefined ? '' : `;until=${value.until}`}`;
}

/** Strict: anything but the exact format gives undefined, so a malformed header never fails a status read or a refusal. */
export function parseGeneralImageEngineProblemHeader(value: string | null | undefined): GeneralImageEngineProblem | undefined {
  if (typeof value !== 'string' || value.length > 80) return undefined;
  const match = /^([a-z-]+)(?:;tool=([a-z-]+))?(?:;until=([1-9][0-9]*))?$/.exec(value);
  if (!match || !isKind(match[1])) return undefined;
  const tool = match[2] === undefined ? undefined : generalImageEngineProblemTool(match[2]);
  if (match[2] !== undefined && tool === undefined) return undefined;
  const until = match[3] === undefined ? undefined : Number(match[3]);
  if (until !== undefined && (match[1] !== 'usage-limit' || !validTime(until))) return undefined;
  return problem(match[1], tool, until);
}

/**
 * A problem no request can get past until the person fixes it, so Send is not offered while it stands. A usage limit
 * blocks only while its known reset time is ahead; without one, Send stays (the limit may already have reset).
 * A timeout, a refused request or a network failure belongs to one request and never blocks the next.
 */
export function generalImageEngineProblemBlocksSend(value: GeneralImageEngineProblem | null | undefined, now: number): boolean {
  if (!value) return false;
  switch (value.kind) {
    case 'cli-signed-out': case 'cli-missing': case 'key-missing': case 'key-refused': case 'sandbox-down': return true;
    case 'usage-limit': return value.until !== undefined && value.until > now;
    default: return false;
  }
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
 */
export function generalImageEngineProblemForRefusal(
  named: GeneralImageEngineProblem | null | undefined, cause: GeneralImageModelRefusalCause | null | undefined, provider: unknown,
): GeneralImageEngineProblem | null {
  const tool = generalImageEngineProblemTool(provider);
  if (named) return problem(named.kind, named.tool ?? tool, named.until);
  switch (cause) {
    case 'provider-auth': return problem(isGeneralImageCliTool(tool) ? 'cli-signed-out' : 'key-refused', tool);
    case 'provider-quota': return problem('usage-limit', tool);
    case 'provider-rejected': return problem('provider-refused', tool);
    case 'turn-deadline': return problem('timed-out', tool);
    default: return null;
  }
}

/**
 * Engine side, for the status reply: what a backend named itself (a missing tool or key), then a remembered sign-out or
 * used-up quota, then a sandbox that is not running. A halt and a short rate limit keep their own provider-state words.
 */
export function generalImageEngineProblemForStatus(status: Readonly<{
  provider: string; modelRouting?: RoutingProviders | null; providerState?: GeneralImageProviderState; engineProblem?: GeneralImageEngineProblem;
}>, runtimeReady: boolean): GeneralImageEngineProblem | null {
  const tool = generalImageEngineSharedTool(status.provider, status.modelRouting);
  if (status.engineProblem) return problem(status.engineProblem.kind, status.engineProblem.tool ?? tool, status.engineProblem.until);
  // Which sign-in is missing follows the planner's kind of tool, even when the critic's differs and no name is given.
  const planner = generalImageEngineProblemTool(status.modelRouting ? status.modelRouting.plannerProvider : status.provider);
  if (status.providerState?.kind === 'signed-out') return problem(isGeneralImageCliTool(planner) ? 'cli-signed-out' : 'key-refused', tool);
  if (status.providerState?.kind === 'quota') return problem('usage-limit', tool, status.providerState.until);
  return runtimeReady ? null : problem('sandbox-down', undefined);
}
