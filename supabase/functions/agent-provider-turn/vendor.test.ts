/**
 * Runtime pins for the generated vendor bundle: these tests execute the
 * bundled provider-turn core under the same Deno runtime that serves the
 * function, proving the closed-DTO fail-closed behavior and the shared
 * constants survive regeneration. If the bundle drifts from its declaration
 * file or its source, these fail before any deploy.
 */

import { assert, assertEquals } from "../_shared/test_helpers.ts";
// @deno-types="./vendor/hosted_agent_turn_core.d.ts"
import {
  HOSTED_AGENT_TURN_MODEL,
  HOSTED_AGENT_TURN_PROFILE,
  LOCAL_AGENT_PLAN_ARMED_HEADER,
  MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN,
  MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
  runHostedAgentTurnV1,
} from "./vendor/hosted_agent_turn_core.mjs";

function turnRequest(): Record<string, unknown> {
  return {
    allowRemoteContent: true,
    budget: { maxMutations: 4, maxTurns: 20, maxVisualObservations: 12 },
    goal: "Finish the run",
    journal: [],
    observation: {
      commandCatalogGeneration: "b".repeat(64),
      localBinding: null,
      observationDigest: "a".repeat(64),
      summary: {
        activeLayer: null,
        document: null,
        selection: null,
        structure: { groupCount: 0, layerCount: 0, visibleLayerCount: 0 },
      },
    },
    runId: "run-vendor-1",
    turn: 1,
    version: "agent-run-v1",
  };
}

Deno.test("vendor bundle pins the shared constants", () => {
  assertEquals(HOSTED_AGENT_TURN_PROFILE, "agentic-reasoning-v1");
  assertEquals(MAX_HOSTED_AGENT_TURN_REQUEST_BYTES, 2_621_440);
  assertEquals(MAX_HOSTED_AGENT_PROVIDER_REQUESTS_PER_TURN, 3);
  assertEquals(LOCAL_AGENT_PLAN_ARMED_HEADER, "x-gimpshop-agent-plan-armed");
  assert(HOSTED_AGENT_TURN_MODEL.length > 0);
});

Deno.test("an invalid request fails closed with zero provider dispatches", async () => {
  let calls = 0;
  const fetcher = (() => {
    calls += 1;
    return Promise.resolve(new Response("{}"));
  }) as typeof fetch;
  const result = await runHostedAgentTurnV1({
    apiKey: "test-key",
    fetcher,
    request: { not: "a turn request" },
  });
  assertEquals(result, {
    code: "invalid-request",
    ok: false,
    providerRequestCount: 0,
  });
  assertEquals(calls, 0);
});

Deno.test("a request with any field outside the closed DTO is rejected", async () => {
  const result = await runHostedAgentTurnV1({
    apiKey: "test-key",
    request: { ...turnRequest(), smuggled: true },
  });
  assertEquals(result, {
    code: "invalid-request",
    ok: false,
    providerRequestCount: 0,
  });
});

Deno.test("the bundle collapses a full provider turn under Deno", async () => {
  const endpoints: string[] = [];
  const fetcher: typeof fetch = (input) => {
    endpoints.push(String(input));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          candidates: [{
            content: {
              parts: [{
                functionCall: {
                  args: { outcomeCode: "completed" },
                  name: "gimpshop_finish_agent_run",
                },
              }],
            },
            finishReason: "STOP",
          }],
        }),
        { headers: { "content-type": "application/json" }, status: 200 },
      ),
    );
  };
  const result = await runHostedAgentTurnV1({
    apiKey: "test-key",
    fetcher,
    request: turnRequest(),
  });
  assert(result.ok, "expected a collapsed proposal");
  assertEquals(endpoints, [
    `https://generativelanguage.googleapis.com/v1/models/${HOSTED_AGENT_TURN_MODEL}:generateContent`,
  ]);
  assertEquals(result.providerRequestCount, 1);
  if (!result.ok) throw new Error("unreachable");
  assertEquals(result.proposal.proposal, {
    kind: "finish",
    outcomeCode: "completed",
  });
  assertEquals(result.proposal.model, HOSTED_AGENT_TURN_MODEL);
  assertEquals(result.proposal.runId, "run-vendor-1");
  // The provider key must never appear in anything the function could return.
  assert(!JSON.stringify(result).includes("test-key"));
});
