/**
 * ADR 0029 — hosted Agent Run provider proxy.
 *
 * Accepts exactly the bounded Agent Run V1 turn-request DTO the local dev
 * companion accepts, and runs the identical collapsed provider turn (the
 * vendored bundle is built from the same `runAgentProviderTurnV1` source the
 * companion loads), so ONLY goal text and bounded observations ever cross —
 * never pixels, files, names, or local identifiers. The Gemini key lives in
 * this function's secret store and appears in no response or log.
 *
 * This function changes transport, not authority: every proposal it returns
 * is re-validated, reviewed, budgeted, and consented in the browser exactly
 * like a local companion proposal. Deployment (and the quota migration it
 * requires) is a separate owner/ops decision; see docs/HOSTED_DEPLOYMENT.md.
 */

import { requireUser } from "../_shared/auth.ts";
import { requiredEnv } from "../_shared/env.ts";
import { handleJsonEndpoint, readJsonObject } from "../_shared/http.ts";
import {
  AGENT_TURN_QUOTA_RPC,
  agentTurnFailureStatus,
  agentTurnLogLine,
  quotaFailure,
} from "./logic.ts";
// @deno-types="./vendor/hosted_agent_turn_core.d.ts"
import {
  LOCAL_AGENT_PLAN_ARMED_HEADER,
  MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
  runHostedAgentTurnV1,
} from "./vendor/hosted_agent_turn_core.mjs";

Deno.serve(async (request) => {
  const response = await handleJsonEndpoint(request, async (
    currentRequest,
    context,
  ) => {
    // Authenticate before touching the (large) body: an unauthenticated
    // caller is refused without buffering up to 2.5 MiB.
    const { supabase } = await requireUser(currentRequest);

    const body = await readJsonObject(
      currentRequest,
      MAX_HOSTED_AGENT_TURN_REQUEST_BYTES,
    );

    // Consume the per-user daily quota atomically before any provider
    // dispatch. A missing or failing quota RPC refuses the turn (503) —
    // this function can never dispatch unmetered provider calls.
    const { error } = await supabase.rpc(AGENT_TURN_QUOTA_RPC);
    if (error) throw quotaFailure(error.message);

    const apiKey = requiredEnv(["GEMINI_API_KEY", "GOOGLE_API_KEY"]);
    // ADR 0013: the plan-arming gesture rides a one-bit header, never the
    // body — the identical carriage the local companion uses. A forged
    // header grants nothing; the browser re-checks the gesture locally.
    const planArmed =
      currentRequest.headers.get(LOCAL_AGENT_PLAN_ARMED_HEADER) === "1";
    const autopilotTurn = body.interactionMode === "autopilot";

    const result = await runHostedAgentTurnV1({
      apiKey,
      planArmed,
      request: body,
    });

    // Counts only — no goal text, no payloads, no provider data.
    console.log(agentTurnLogLine(
      context.requestId,
      result.ok ? "proposal" : result.code,
      result.providerRequestCount,
    ));

    if (!result.ok) {
      return {
        body: autopilotTurn
          ? {
            code: result.code,
            providerRequestCount: result.providerRequestCount,
            ready: true,
          }
          : { code: result.code, ready: true },
        status: agentTurnFailureStatus(result.code),
      };
    }
    return {
      body: autopilotTurn
        ? {
          proposal: result.proposal,
          providerRequestCount: result.providerRequestCount,
        }
        : { proposal: result.proposal },
    };
  });

  // The shared CORS preset allows only the Supabase SDK headers; the ADR 0013
  // plan-arming request header must also survive preflight.
  const allowHeaders = response.headers.get("Access-Control-Allow-Headers");
  if (
    allowHeaders !== null &&
    !allowHeaders.includes(LOCAL_AGENT_PLAN_ARMED_HEADER)
  ) {
    response.headers.set(
      "Access-Control-Allow-Headers",
      `${allowHeaders}, ${LOCAL_AGENT_PLAN_ARMED_HEADER}`,
    );
  }
  return response;
});
