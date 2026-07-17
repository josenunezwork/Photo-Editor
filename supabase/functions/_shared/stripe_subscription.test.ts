import type Stripe from "stripe";
import { normalizeStripeSubscription } from "./stripe_subscription.ts";
import { assertEquals } from "./test_helpers.ts";

function subscription(
  overrides: Readonly<Record<string, unknown>> = {},
): Stripe.Subscription {
  return {
    id: "sub_test",
    customer: "cus_test",
    status: "active",
    metadata: {
      supabase_user_id: "0f891cf0-cd5d-4f4a-8420-495e6fdabf70",
    },
    cancel_at_period_end: false,
    canceled_at: null,
    items: {
      data: [{
        price: { id: "price_paid" },
        current_period_start: 1_700_000_000,
        current_period_end: 1_702_592_000,
      }],
    },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

Deno.test("Stripe subscriptions normalize item-level Basil periods", () => {
  const normalized = normalizeStripeSubscription(
    subscription(),
    "price_paid",
  );
  assertEquals(normalized?.customerId, "cus_test");
  assertEquals(normalized?.priceId, "price_paid");
  assertEquals(normalized?.currentPeriodStart, "2023-11-14T22:13:20.000Z");
  assertEquals(normalized?.currentPeriodEnd, "2023-12-14T22:13:20.000Z");
});

Deno.test("Stripe plan changes retain their actual price for fail-closed access", () => {
  assertEquals(
    normalizeStripeSubscription(subscription(), "price_unrelated")?.priceId,
    "price_paid",
  );
});
