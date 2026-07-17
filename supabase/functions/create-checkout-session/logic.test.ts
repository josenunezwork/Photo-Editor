import type Stripe from "stripe";
import { checkoutExpiresAtUnix, reusableCheckoutOutcome } from "./logic.ts";
import { HttpError } from "../_shared/http.ts";
import { assert, assertEquals } from "../_shared/test_helpers.ts";

function session(
  overrides: Readonly<Record<string, unknown>> = {},
): Stripe.Checkout.Session {
  return {
    id: "cs_test",
    status: "open",
    url: "https://checkout.stripe.com/c/pay/cs_test",
    customer: "cus_test",
    expires_at: 1_700_000_000,
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

Deno.test("reusableCheckoutOutcome reuses an open session's hosted URL and customer", () => {
  const outcome = reusableCheckoutOutcome(session(), "https://fallback.test");
  assertEquals(outcome, {
    kind: "reuse",
    url: "https://checkout.stripe.com/c/pay/cs_test",
    customerId: "cus_test",
  });
});

Deno.test("reusableCheckoutOutcome falls back to the persisted URL when Stripe omits one", () => {
  const outcome = reusableCheckoutOutcome(
    session({ url: null }),
    "https://fallback.test",
  );
  assert(outcome.kind === "reuse");
  assertEquals(outcome.url, "https://fallback.test");
});

Deno.test("reusableCheckoutOutcome unwraps an expanded customer object", () => {
  const outcome = reusableCheckoutOutcome(
    session({ customer: { id: "cus_expanded" } }),
    null,
  );
  assert(outcome.kind === "reuse");
  assertEquals(outcome.customerId, "cus_expanded");
});

Deno.test("reusableCheckoutOutcome rejects an open session with no resolvable URL", () => {
  try {
    reusableCheckoutOutcome(session({ url: null }), null);
    throw new Error("Expected a URL-less open session to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("hosted URL"));
  }
});

Deno.test("reusableCheckoutOutcome rejects an open session missing its customer", () => {
  try {
    reusableCheckoutOutcome(session({ customer: null }), null);
    throw new Error("Expected a customerless open session to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("customer"));
  }
});

Deno.test("reusableCheckoutOutcome surfaces a completed session as a 409 processing conflict", () => {
  try {
    reusableCheckoutOutcome(session({ status: "complete" }), null);
    throw new Error("Expected a completed session to conflict.");
  } catch (error) {
    assert(error instanceof HttpError);
    assertEquals(error.status, 409);
    assertEquals(error.code, "checkout_processing");
    assertEquals(error.details?.retryable, true);
  }
});

Deno.test("reusableCheckoutOutcome signals that an expired session must be reopened", () => {
  assertEquals(
    reusableCheckoutOutcome(session({ status: "expired" }), null),
    { kind: "expired" },
  );
});

Deno.test("reusableCheckoutOutcome rejects an unknown Stripe session state", () => {
  try {
    reusableCheckoutOutcome(session({ status: "elsewhere" }), null);
    throw new Error("Expected an unknown session state to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("unknown session state"));
  }
});

Deno.test("checkoutExpiresAtUnix converts an ISO expiry to integer Unix seconds", () => {
  assertEquals(
    checkoutExpiresAtUnix("2023-11-14T22:13:20.000Z"),
    1_700_000_000,
  );
});

Deno.test("checkoutExpiresAtUnix fails closed on an unparseable expiry", () => {
  try {
    checkoutExpiresAtUnix("not-a-date");
    throw new Error("Expected an invalid expiry to be rejected.");
  } catch (error) {
    assert(error instanceof HttpError);
    assertEquals(error.status, 503);
    assertEquals(error.code, "billing_service_unavailable");
  }
});
