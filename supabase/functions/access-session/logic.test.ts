import {
  accessAction,
  type AccessLeaseRow,
  databaseFailure,
  leaseResponse,
  leaseRow,
} from "./logic.ts";
import { HttpError } from "../_shared/http.ts";
import { assert, assertEquals } from "../_shared/test_helpers.ts";

const GRANTED_ROW: AccessLeaseRow = {
  granted: true,
  reason: null,
  lease_token: "0f891cf0-cd5d-4f4a-8420-495e6fdabf70",
  seat_consuming: true,
  expires_at: "2026-07-16T00:00:00.000Z",
  free_seats_used: 3,
  free_seat_limit: 10,
  heartbeat_interval_seconds: 30,
};

Deno.test("accessAction accepts only the three lease verbs", () => {
  assertEquals(accessAction({ action: "claim" }), "claim");
  assertEquals(accessAction({ action: "heartbeat" }), "heartbeat");
  assertEquals(accessAction({ action: "release" }), "release");
});

Deno.test("accessAction rejects anything else as a 400", () => {
  for (const action of ["renew", "", undefined, 1, null]) {
    try {
      accessAction({ action });
      throw new Error(`Expected ${JSON.stringify(action)} to be rejected.`);
    } catch (error) {
      assert(error instanceof HttpError);
      assertEquals(error.status, 400);
      assertEquals(error.code, "invalid_action");
    }
  }
});

Deno.test("leaseRow validates and unwraps single-row RPC results", () => {
  assertEquals(leaseRow([GRANTED_ROW]).lease_token, GRANTED_ROW.lease_token);
  assertEquals(leaseRow(GRANTED_ROW).granted, true);
});

Deno.test("leaseRow rejects a malformed RPC shape", () => {
  try {
    leaseRow({ ...GRANTED_ROW, free_seats_used: "3" });
    throw new Error("Expected a malformed lease row to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("invalid result"));
  }
});

Deno.test("databaseFailure maps rate limiting to 429 and everything else to 503", () => {
  const limited = databaseFailure("pgrst: rate_limit_exceeded on rpc");
  assertEquals(limited.status, 429);
  assertEquals(limited.code, "rate_limit_exceeded");

  const generic = databaseFailure("connection reset by peer");
  assertEquals(generic.status, 503);
  assertEquals(generic.code, "access_service_unavailable");
});

Deno.test("leaseResponse maps free-capacity denials to 402 with checkoutRequired", () => {
  for (
    const reason of [
      "capacity_reached",
      "free_capacity_reached",
      "free_seat_limit_reached",
    ]
  ) {
    const result = leaseResponse({
      ...GRANTED_ROW,
      granted: false,
      reason,
      lease_token: null,
    });
    assertEquals(result.status, 402);
    assertEquals(result.body.reason, "free_capacity_reached");
    assertEquals(result.body.checkoutRequired, true);
  }
});

Deno.test("leaseResponse maps other denials to a 409 access_denied", () => {
  const result = leaseResponse({
    ...GRANTED_ROW,
    granted: false,
    reason: null,
    lease_token: null,
  });
  assertEquals(result.status, 409);
  assertEquals(result.body.reason, "access_denied");
  assertEquals(result.body.checkoutRequired, false);
});

Deno.test("leaseResponse returns a granted body with free/paid seat classification", () => {
  assertEquals(leaseResponse(GRANTED_ROW).body.access, "free");
  assertEquals(
    leaseResponse({ ...GRANTED_ROW, seat_consuming: false }).body.access,
    "paid",
  );
  assertEquals(leaseResponse(GRANTED_ROW).status, undefined);
});

Deno.test("leaseResponse rejects a granted lease missing its token or expiry", () => {
  try {
    leaseResponse({ ...GRANTED_ROW, lease_token: null });
    throw new Error("Expected a tokenless granted lease to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("token, seat type, and expiry"));
  }
});
