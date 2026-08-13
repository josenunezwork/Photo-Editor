/**
 * Deno-facing type surface for the generated
 * `hosted_agent_turn_core.mjs` bundle (built from
 * `src/lib/automation/provider/hostedAgentTurnCore.ts` by
 * `deno task bundle:agent-provider-turn`). Keep this declaration in lockstep
 * with that module's exports; `agent-provider-turn/vendor.test.ts` pins the
 * constants so a drifting declaration fails the function test suite.
 */

export const HOSTED_AGENT_TURN_MODEL: string;
export const HOSTED_AGENT_TURN_PROFILE: "agentic-reasoning-v1";
export const MAX_HOSTED_AGENT_TURN_REQUEST_BYTES: number;
export const MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN: number;
export const HOSTED_AGENT_TURN_DAILY_QUOTA_DEFAULT: number;
export const LOCAL_AGENT_PLAN_ARMED_HEADER: string;

export const HOSTED_AGENT_TURN_FAILURE_CODES: readonly [
  "invalid-request",
  "invalid-plan",
  "provider-request-failed",
  "provider-unavailable",
  "rate-limited",
  "timeout",
];
export type HostedAgentTurnFailureCode =
  (typeof HOSTED_AGENT_TURN_FAILURE_CODES)[number];

export interface HostedAgentTurnSuccessV1 {
  readonly ok: true;
  /** The strict Agent Run V1 response envelope, exactly as the companion returns it. */
  readonly proposal: Readonly<Record<string, unknown>>;
  readonly providerRequestCount: number;
}
export interface HostedAgentTurnFailureV1 {
  readonly ok: false;
  readonly code: HostedAgentTurnFailureCode;
  readonly providerRequestCount: number;
}
export type HostedAgentTurnResultV1 =
  | HostedAgentTurnSuccessV1
  | HostedAgentTurnFailureV1;

export interface HostedAgentTurnOptionsV1 {
  readonly apiKey: string;
  readonly fetcher?: typeof fetch;
  readonly planArmed?: boolean;
  readonly request: unknown;
  readonly signal?: AbortSignal;
}

export function runHostedAgentTurnV1(
  options: HostedAgentTurnOptionsV1,
): Promise<HostedAgentTurnResultV1>;
