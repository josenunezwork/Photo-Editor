/**
 * ADR 0029 shared bounds for the hosted `agent-provider-turn` Edge Function
 * proxy. Deliberately data-only (like `providerDefaults.ts`): the browser
 * transport imports these to refuse an oversized request before it is sent,
 * and the server core imports them to enforce the same bounds authoritatively.
 * Nothing here may import a transport, credential handling, or DOM code.
 */

import { AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1 } from '@/lib/automation/core/agentTurnWireBudget';

/** The deployed Supabase Edge Function name the hosted transport targets. */
export const HOSTED_AGENT_TURN_FUNCTION_NAME = 'agent-provider-turn';

/**
 * Maximum accepted request-body size in bytes, matching the local companion's
 * `LOCAL_AI_COMPANION_MAX_BODY_BYTES` (2.5 MiB — a maximal V1 turn request,
 * consented ≤1.4 MB preview data URL included, fits with room to spare). The
 * Edge Function enforces it before JSON parsing; the client transport enforces
 * it again before sending so an oversized request never leaves the browser.
 */
export const MAX_HOSTED_AGENT_TURN_REQUEST_BYTES = AGENT_TURN_MAX_REQUEST_WIRE_BYTES_V1;

/**
 * Hard per-turn provider-request cap, enforced by the server core around the
 * provider responder itself so no harness change can silently raise dispatch
 * volume. One collapsed turn is at most `maxRounds: 2` ordinary rounds plus
 * the single stateless corrective round `runAgentProviderTurnV1` allows
 * (`maxRepairAttempts: 1` — one taught retry per closed registry family, D2).
 */
export const MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN = 3;

/**
 * Documented default for the server-side per-user daily turn quota. The value
 * is generous on purpose: 200 turns/day is roughly ten full default-budget
 * Agent Runs (20 turns each) every day. The authoritative limit lives in the
 * database RPC (`runtime_config` key `agent_turn_daily_limit`, defaulting to
 * this constant) so operators can tune it without a function redeploy; this
 * export exists for docs, tests, and client-side messaging only.
 */
export const HOSTED_AGENT_TURN_DAILY_QUOTA_DEFAULT = 200;
