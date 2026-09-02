/**
 * ADR 0029. The provider-turn core the hosted `agent-provider-turn` Edge
 * Function executes, expressed once in src so the hosted proxy and the local
 * dev companion cannot drift: both run the very same
 * `runAgentProviderTurnV1` cognition layer over the very same closed
 * `AgentTurnRequestV1` DTO, and both collapse provider output into the same
 * `AgentTurnResponseV1` envelope before anything leaves the server.
 *
 * This module is the ONLY entry point bundled into
 * `supabase/functions/agent-provider-turn/vendor/` (regenerated, never
 * hand-edited — see the deno task `bundle:agent-provider-turn`). It is
 * environment-neutral on purpose: fetch/crypto/timers only, no Node builtins,
 * no `import.meta.env`, no DOM access at call time, so the identical bytes run
 * under the Vite dev server (Node) and Supabase Edge Functions (Deno).
 *
 * Credential rule (AGENTS.md): the provider key arrives as an argument from
 * the Edge Function's secret store and appears in no return value, no thrown
 * error, and no log. Browser/static code never imports this module's runtime —
 * the client transport (`hostedAgentTransport.ts`) speaks HTTP to the deployed
 * function instead.
 */

import {
  AGENT_RUN_PROFILE,
  parseAgentTurnRequestV1,
  type AgentTurnResponseV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AgentProviderTurnError,
  runAgentProviderTurnV1,
} from '@/lib/automation/agent/agentProviderTurn';
import { LOCAL_AGENT_PLAN_ARMED_HEADER } from './agentCompanion';
import {
  disposeGeminiNodeResponder,
  geminiNodeResponder,
} from './geminiNodeTransport';
import {
  MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN,
} from './hostedAgentTurnLimits';
import { GEMINI_AGENT_RUN_MODEL } from './providerDefaults';

export const HOSTED_AGENT_TURN_MODEL = GEMINI_AGENT_RUN_MODEL;
export const HOSTED_AGENT_TURN_PROFILE = AGENT_RUN_PROFILE;

/**
 * Single-sourced bounds and the ADR 0013 plan-arming header, re-exported so
 * the Edge Function reads them from this bundle rather than restating them.
 */
export {
  HOSTED_AGENT_TURN_DAILY_QUOTA_DEFAULT,
  MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN,
  MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
} from './hostedAgentTurnLimits';
export { LOCAL_AGENT_PLAN_ARMED_HEADER };

/**
 * Closed failure taxonomy, a strict subset of the local companion's
 * `AGENT_COMPANION_FAILURE_CODES` so the browser-side classification the
 * workspace already performs holds unchanged for hosted turns.
 */
export const HOSTED_AGENT_TURN_FAILURE_CODES = [
  'invalid-request',
  'invalid-plan',
  'provider-request-failed',
  'provider-unavailable',
  'rate-limited',
  'timeout',
] as const;
export type HostedAgentTurnFailureCode = typeof HOSTED_AGENT_TURN_FAILURE_CODES[number];

export interface HostedAgentTurnSuccessV1 {
  readonly ok: true;
  /** The strict protocol envelope; exactly what the companion returns as `proposal`. */
  readonly proposal: AgentTurnResponseV1;
  /** Counts only — safe to log. Never carries goal text or provider data. */
  readonly providerRequestCount: number;
}
export interface HostedAgentTurnFailureV1 {
  readonly ok: false;
  readonly code: HostedAgentTurnFailureCode;
  readonly providerRequestCount: number;
}
export type HostedAgentTurnResultV1 = HostedAgentTurnSuccessV1 | HostedAgentTurnFailureV1;

/**
 * Port of the dev companion's provider-error classification
 * (`localAiCompanionFailureForError` in `scripts/local-ai-companion-plugin.ts`,
 * which the Edge Function cannot import). At most an HTTP status is read from
 * an error message; provider text never crosses this boundary.
 */
function providerStatusFromError(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const match = /(?:Gemini(?: Interactions)? request failed:\s*|status\s+)([1-5]\d\d)\b/i.exec(error.message);
  const status = match ? Number(match[1]) : Number.NaN;
  return Number.isSafeInteger(status) ? status : undefined;
}

function failureCodeForError(error: unknown): HostedAgentTurnFailureCode {
  if (error instanceof AgentProviderTurnError) return 'invalid-plan';
  if (error instanceof ProviderRequestCapError) return 'provider-request-failed';
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout';
  }
  const status = providerStatusFromError(error);
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate-limited';
  if (status === 401 || status === 403 || status === 404 || (status !== undefined && status >= 500)) {
    return 'provider-unavailable';
  }
  return 'provider-request-failed';
}

class ProviderRequestCapError extends Error {
  constructor() {
    super('Hosted agent turn provider-request cap exceeded.');
    this.name = 'ProviderRequestCapError';
  }
}

export interface HostedAgentTurnOptionsV1 {
  /** Provider key from the Edge Function secret store. Never echoed anywhere. */
  readonly apiKey: string;
  readonly fetcher?: typeof fetch;
  /** ADR 0013 plan arming, carried exactly like the companion header bit. */
  readonly planArmed?: boolean;
  readonly request: unknown;
  readonly signal?: AbortSignal;
}

/**
 * Runs exactly one collapsed hosted provider turn. Fail closed everywhere:
 * an invalid request never dispatches, the dispatch counter is a hard cap,
 * and every error path returns a closed local code — provider text, IDs,
 * reasoning, and the API key are structurally absent from the result.
 */
export async function runHostedAgentTurnV1(options: HostedAgentTurnOptionsV1): Promise<HostedAgentTurnResultV1> {
  // Reject before any provider dispatch. `runAgentProviderTurnV1` re-parses
  // internally; this early parse exists so an invalid or extra-field request
  // is refused without ever constructing a provider transport.
  let parsed: ReturnType<typeof parseAgentTurnRequestV1>;
  try {
    parsed = parseAgentTurnRequestV1(options.request, requestAllowsPreview(options.request));
  } catch {
    parsed = null;
  }
  if (!parsed) return { code: 'invalid-request', ok: false, providerRequestCount: 0 };

  let providerRequestCount = 0;
  let responder: ((request: unknown) => Promise<unknown>) | null = null;
  try {
    const base = geminiNodeResponder({
      apiKey: options.apiKey,
      fetcher: options.fetcher,
      signal: options.signal,
      thinkingLevel: 'medium',
    });
    responder = base as unknown as (request: unknown) => Promise<unknown>;
    const cappedResponder = async (providerRequest: unknown): Promise<unknown> => {
      if (providerRequestCount >= MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN) {
        throw new ProviderRequestCapError();
      }
      providerRequestCount += 1;
      return responder!(providerRequest);
    };
    const proposal = await runAgentProviderTurnV1({
      planArmed: options.planArmed === true,
      request: options.request,
      responder: cappedResponder as Parameters<typeof runAgentProviderTurnV1>[0]['responder'],
      route: { model: HOSTED_AGENT_TURN_MODEL, profile: HOSTED_AGENT_TURN_PROFILE },
    });
    return { ok: true, proposal, providerRequestCount };
  } catch (error) {
    return { code: failureCodeForError(error), ok: false, providerRequestCount };
  } finally {
    if (responder !== null) {
      disposeGeminiNodeResponder(responder as Parameters<typeof disposeGeminiNodeResponder>[0]);
    }
  }
}

/** Mirror of the companion boundary's preview admission rule. */
function requestAllowsPreview(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const observation = (value as Record<string, unknown>).observation;
  if (observation === null || typeof observation !== 'object' || Array.isArray(observation)) return false;
  return Object.prototype.hasOwnProperty.call(observation, 'preview');
}
