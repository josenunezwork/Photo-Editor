import { HttpError } from "../_shared/http.ts";
// @deno-types="./vendor/hosted_agent_turn_core.d.ts"
import type {
  HostedAgentTurnFailureCode,
} from "./vendor/hosted_agent_turn_core.mjs";

/**
 * The quota RPC this function consumes before any provider dispatch. It is an
 * atomic per-user fixed-window daily counter following the exact
 * `control_plane_enforce_rate_limit` pattern; its migration ships with the
 * separate owner/ops enablement decision (see docs/HOSTED_DEPLOYMENT.md,
 * "Optional: hosted Agent Run provider proxy"). Until that migration is
 * applied, the RPC is absent and every turn fails closed with 503 — the
 * function can never dispatch unmetered provider calls.
 */
export const AGENT_TURN_QUOTA_RPC = "consume_agent_provider_turn_quota";

/**
 * Turn-level failures reuse the local companion's body shape (`{ code,
 * ready: true }`) and status mapping so the browser-side classification the
 * workspace already performs holds unchanged. `invalid-request` is the one
 * addition: the companion refuses an unparseable body with 400 before
 * dispatch, and so does this proxy.
 */
export function agentTurnFailureStatus(
  code: HostedAgentTurnFailureCode,
): number {
  switch (code) {
    case "invalid-request":
      return 400;
    case "invalid-plan":
      return 422;
    case "rate-limited":
      return 429;
    case "timeout":
      return 504;
    case "provider-unavailable":
    case "provider-request-failed":
      return 502;
  }
}

function secondsUntilUtcMidnight(now: Date): number {
  const next = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/**
 * Fail-closed translation of quota RPC errors, mirroring the access lease
 * endpoint's `databaseFailure` idiom: the known quota and rate-limit denials
 * become 429s, and everything else — including a missing RPC — refuses the
 * turn with 503 rather than dispatching without a quota check.
 */
export function quotaFailure(message: string, now = new Date()): HttpError {
  if (message.includes("agent_turn_quota_exceeded")) {
    return new HttpError(
      429,
      "agent_turn_quota_exceeded",
      "The daily hosted Agent Run allowance is used up. It resets at midnight UTC.",
      { retryAfterSeconds: secondsUntilUtcMidnight(now) },
    );
  }
  if (message.includes("rate_limit_exceeded")) {
    return new HttpError(
      429,
      "rate_limit_exceeded",
      "Too many Agent Run turns were requested. Wait a minute and try again.",
    );
  }
  console.error(`agent turn quota database error: ${message}`);
  return new HttpError(
    503,
    "agent_turn_quota_unavailable",
    "Hosted Agent Run turns are unavailable. Try again in a moment.",
  );
}

/**
 * Counts-only observability. This is the ONLY log line the happy and failure
 * paths emit: a request ID, a closed outcome code, and a dispatch count.
 * Goal text, observations, proposals, and provider payloads never appear in
 * logs, matching the repo's privacy posture.
 */
export function agentTurnLogLine(
  requestId: string,
  outcome: "proposal" | HostedAgentTurnFailureCode,
  providerRequestCount: number,
): string {
  return `[${requestId}] agent-provider-turn outcome=${outcome} providerRequests=${providerRequestCount}`;
}
