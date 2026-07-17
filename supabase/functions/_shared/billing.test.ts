import {
  checkoutIdempotencyKey,
  subscriptionStatusBlocksCheckout,
  throwBillingRpcError,
} from "./billing.ts";
import { ConfigurationError } from "./env.ts";
import { HttpError } from "./http.ts";
import { assert, assertEquals } from "./test_helpers.ts";

const ATTEMPT_ID = "0f891cf0-cd5d-4f4a-8420-495e6fdabf70";

Deno.test("Checkout retry keys are derived only from the persisted attempt", () => {
  assertEquals(
    checkoutIdempotencyKey(ATTEMPT_ID),
    `gimpshop-checkout-${ATTEMPT_ID}`,
  );
});

Deno.test("Checkout retry keys reject non-database attempt identifiers", () => {
  try {
    checkoutIdempotencyKey("caller-supplied-idempotency-key");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("UUID"));
    return;
  }
  throw new Error("Expected a non-UUID Checkout attempt to be rejected.");
});

Deno.test("database rate limiting has a stable HTTP 429 contract", () => {
  try {
    throwBillingRpcError({ code: "P0001", message: "rate_limit_exceeded" });
  } catch (error) {
    assert(error instanceof HttpError);
    assertEquals(error.status, 429);
    assertEquals(error.code, "rate_limit_exceeded");
    assertEquals(error.details?.retryAfterSeconds, 60);
    return;
  }
  throw new Error("Expected rate limit translation to throw.");
});

Deno.test("runtime and environment Price drift fails as configuration", () => {
  try {
    throwBillingRpcError({ code: "P0001", message: "billing_price_mismatch" });
  } catch (error) {
    assert(error instanceof ConfigurationError);
    assert(error.message.includes("exactly match"));
    return;
  }
  throw new Error("Expected billing price drift to fail closed.");
});

Deno.test("only terminal Stripe subscriptions permit a new Checkout", () => {
  assertEquals(subscriptionStatusBlocksCheckout("active"), true);
  assertEquals(subscriptionStatusBlocksCheckout("trialing"), true);
  assertEquals(subscriptionStatusBlocksCheckout("incomplete"), true);
  assertEquals(subscriptionStatusBlocksCheckout("past_due"), true);
  assertEquals(subscriptionStatusBlocksCheckout("unpaid"), true);
  assertEquals(subscriptionStatusBlocksCheckout("paused"), true);
  assertEquals(subscriptionStatusBlocksCheckout("canceled"), false);
  assertEquals(subscriptionStatusBlocksCheckout("incomplete_expired"), false);
});
