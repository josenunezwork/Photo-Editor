import { assert, assertEquals } from "../_shared/test_helpers.ts";
import {
  agentTurnFailureStatus,
  agentTurnLogLine,
  quotaFailure,
} from "./logic.ts";

Deno.test("agentTurnFailureStatus mirrors the companion status mapping", () => {
  assertEquals(agentTurnFailureStatus("invalid-request"), 400);
  assertEquals(agentTurnFailureStatus("invalid-plan"), 422);
  assertEquals(agentTurnFailureStatus("rate-limited"), 429);
  assertEquals(agentTurnFailureStatus("timeout"), 504);
  assertEquals(agentTurnFailureStatus("provider-unavailable"), 502);
  assertEquals(agentTurnFailureStatus("provider-request-failed"), 502);
});

Deno.test("quotaFailure maps the daily quota denial to 429 with a UTC-midnight retry", () => {
  const now = new Date("2026-08-13T22:00:00Z");
  const error = quotaFailure(
    "rpc raised: agent_turn_quota_exceeded",
    now,
  );
  assertEquals(error.status, 429);
  assertEquals(error.code, "agent_turn_quota_exceeded");
  assertEquals(error.details?.retryAfterSeconds, 2 * 60 * 60);
});

Deno.test("quotaFailure maps the per-minute rate limit to 429", () => {
  const error = quotaFailure("rate_limit_exceeded");
  assertEquals(error.status, 429);
  assertEquals(error.code, "rate_limit_exceeded");
});

Deno.test("quotaFailure fails closed on any other error, including a missing RPC", () => {
  const error = quotaFailure(
    "function public.consume_agent_provider_turn_quota() does not exist",
  );
  assertEquals(error.status, 503);
  assertEquals(error.code, "agent_turn_quota_unavailable");
});

Deno.test("the log line carries counts only — no goal text or payloads", () => {
  const line = agentTurnLogLine("req-123", "proposal", 2);
  assertEquals(
    line,
    "[req-123] agent-provider-turn outcome=proposal providerRequests=2",
  );
  // The signature admits only a request ID, a closed code, and a number; a
  // goal can never reach it. Pin the exact format so a future edit that adds
  // fields must consciously revisit the privacy posture.
  const failureLine = agentTurnLogLine("req-9", "rate-limited", 0);
  assert(failureLine.endsWith("outcome=rate-limited providerRequests=0"));
});
