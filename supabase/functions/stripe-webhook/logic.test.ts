import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import {
  applyEvent,
  eventSubscription,
  HANDLED_EVENT_TYPES,
  lookupMappedUserId,
  SUCCESSFUL_OUTCOMES,
} from "./logic.ts";
import type { NormalizedStripeSubscription } from "../_shared/stripe_subscription.ts";
import { assert, assertEquals } from "../_shared/test_helpers.ts";

const USER_A = "0f891cf0-cd5d-4f4a-8420-495e6fdabf70";
const USER_B = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const USER_C = "9f8e7d6c-5b4a-4938-8271-6a5b4c3d2e1f";

function subscription(
  overrides: Readonly<Record<string, unknown>> = {},
): Stripe.Subscription {
  return {
    id: "sub_test",
    customer: "cus_test",
    status: "active",
    metadata: {},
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

function stripeStub(sub: Stripe.Subscription): Stripe {
  return {
    subscriptions: {
      retrieve(_id: string) {
        return Promise.resolve(sub);
      },
    },
  } as unknown as Stripe;
}

function event(
  type: string,
  object: unknown,
  overrides: Readonly<Record<string, unknown>> = {},
): Stripe.Event {
  return {
    id: "evt_test",
    type,
    created: 1_700_000_500,
    livemode: false,
    data: { object },
    ...overrides,
  } as unknown as Stripe.Event;
}

interface AdminConfig {
  readonly runtimeConfigValue?: string;
  readonly lookups?: Readonly<Record<string, string>>;
  readonly lookupError?: string;
  readonly outcome?: string;
}

function mockAdmin(config: AdminConfig = {}): {
  client: SupabaseClient;
  captured: { rpcParams?: Record<string, unknown> };
} {
  const captured: { rpcParams?: Record<string, unknown> } = {};
  const client = {
    from(table: string) {
      let column = "";
      const builder = {
        select() {
          return builder;
        },
        eq(name: string, _value: unknown) {
          if (name !== "provider") column = name;
          return builder;
        },
        maybeSingle() {
          if (table === "runtime_config") {
            return Promise.resolve({
              data: config.runtimeConfigValue !== undefined
                ? { value: config.runtimeConfigValue }
                : null,
              error: null,
            });
          }
          if (config.lookupError) {
            return Promise.resolve({
              data: null,
              error: { message: config.lookupError },
            });
          }
          const userId = config.lookups?.[`${table}:${column}`];
          return Promise.resolve({
            data: userId ? { user_id: userId } : null,
            error: null,
          });
        },
      };
      return builder;
    },
    rpc(_name: string, params: Record<string, unknown>) {
      captured.rpcParams = params;
      return Promise.resolve({
        data: config.outcome ?? "applied",
        error: null,
      });
    },
  };
  return { client: client as unknown as SupabaseClient, captured };
}

Deno.test("HANDLED_EVENT_TYPES and SUCCESSFUL_OUTCOMES cover the documented contract", () => {
  assertEquals(HANDLED_EVENT_TYPES.has("checkout.session.completed"), true);
  assertEquals(HANDLED_EVENT_TYPES.has("invoice.paid"), false);
  assertEquals(SUCCESSFUL_OUTCOMES.has("applied"), true);
  assertEquals(SUCCESSFUL_OUTCOMES.has("ignored_missing_user"), true);
  assertEquals(SUCCESSFUL_OUTCOMES.has("rejected"), false);
});

Deno.test("eventSubscription resolves a completed subscription Checkout with its user hints", async () => {
  const stripe = stripeStub(subscription());
  const result = await eventSubscription(
    stripe,
    event("checkout.session.completed", {
      id: "cs_test",
      mode: "subscription",
      subscription: "sub_test",
      metadata: { supabase_user_id: USER_A },
      client_reference_id: USER_B,
    }),
  );
  assertEquals(result.subscription?.id, "sub_test");
  assertEquals(result.checkoutUserId, USER_A);
  assertEquals(result.checkoutSessionId, "cs_test");
});

Deno.test("eventSubscription falls back to client_reference_id when metadata is absent", async () => {
  const result = await eventSubscription(
    stripeStub(subscription()),
    event("checkout.session.completed", {
      id: "cs_test",
      mode: "subscription",
      subscription: "sub_test",
      metadata: {},
      client_reference_id: USER_B,
    }),
  );
  assertEquals(result.checkoutUserId, USER_B);
});

Deno.test("eventSubscription ignores a non-subscription Checkout", async () => {
  const result = await eventSubscription(
    stripeStub(subscription()),
    event("checkout.session.completed", { id: "cs_test", mode: "payment" }),
  );
  assertEquals(result.subscription, null);
  assertEquals(result.checkoutSessionId, null);
});

Deno.test("eventSubscription rejects a completed Checkout with no subscription id", async () => {
  try {
    await eventSubscription(
      stripeStub(subscription()),
      event("checkout.session.completed", {
        id: "cs_test",
        mode: "subscription",
        subscription: null,
      }),
    );
    throw new Error("Expected a missing subscription id to be rejected.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("missing a subscription ID"));
  }
});

Deno.test("eventSubscription re-reads the live subscription for subscription.* events", async () => {
  const result = await eventSubscription(
    stripeStub(subscription({ id: "sub_live" })),
    event("customer.subscription.updated", { id: "sub_delivered" }),
  );
  assertEquals(result.subscription?.id, "sub_live");
  assertEquals(result.checkoutUserId, null);
  assertEquals(result.checkoutSessionId, null);
});

Deno.test("eventSubscription returns an empty result for unhandled types", async () => {
  const result = await eventSubscription(
    stripeStub(subscription()),
    event("invoice.paid", {}),
  );
  assertEquals(result.subscription, null);
});

const NORMALIZED: NormalizedStripeSubscription = {
  userId: null,
  customerId: "cus_test",
  subscriptionId: "sub_test",
  status: "active",
  priceId: "price_paid",
  currentPeriodStart: "2023-11-14T22:13:20.000Z",
  currentPeriodEnd: "2023-12-14T22:13:20.000Z",
  cancelAtPeriodEnd: false,
  canceledAt: null,
};

Deno.test("lookupMappedUserId walks tables in priority order", async () => {
  const { client } = mockAdmin({
    lookups: { "subscriptions:provider_customer_id": USER_C },
  });
  assertEquals(await lookupMappedUserId(client, NORMALIZED), USER_C);
});

Deno.test("lookupMappedUserId returns null when no table maps the identity", async () => {
  const { client } = mockAdmin({});
  assertEquals(await lookupMappedUserId(client, NORMALIZED), null);
});

Deno.test("lookupMappedUserId surfaces a database error", async () => {
  const { client } = mockAdmin({ lookupError: "connection lost" });
  try {
    await lookupMappedUserId(client, NORMALIZED);
    throw new Error("Expected a lookup error to propagate.");
  } catch (error) {
    assert(error instanceof Error);
    assert(error.message.includes("Billing identity lookup failed"));
  }
});

Deno.test("applyEvent prefers the subscription metadata user id", async () => {
  Deno.env.set("STRIPE_PRICE_ID", "price_paid");
  const { client, captured } = mockAdmin({ runtimeConfigValue: "price_paid" });
  const outcome = await applyEvent(
    client,
    stripeStub(subscription({ metadata: { supabase_user_id: USER_A } })),
    event("customer.subscription.updated", { id: "sub_test" }),
  );
  assertEquals(outcome, "applied");
  assertEquals(captured.rpcParams?.p_user_id, USER_A);
  assertEquals(captured.rpcParams?.p_provider_subscription_id, "sub_test");
});

Deno.test("applyEvent falls back to the Checkout user id, then the table lookup", async () => {
  Deno.env.set("STRIPE_PRICE_ID", "price_paid");

  const checkout = mockAdmin({ runtimeConfigValue: "price_paid" });
  await applyEvent(
    checkout.client,
    stripeStub(subscription()),
    event("checkout.session.completed", {
      id: "cs_test",
      mode: "subscription",
      subscription: "sub_test",
      metadata: { supabase_user_id: USER_B },
    }),
  );
  assertEquals(checkout.captured.rpcParams?.p_user_id, USER_B);

  const mapped = mockAdmin({
    runtimeConfigValue: "price_paid",
    lookups: { "subscriptions:provider_subscription_id": USER_C },
  });
  await applyEvent(
    mapped.client,
    stripeStub(subscription()),
    event("customer.subscription.updated", { id: "sub_test" }),
  );
  assertEquals(mapped.captured.rpcParams?.p_user_id, USER_C);
});

Deno.test("applyEvent passes a null user id through for unhandled events", async () => {
  Deno.env.set("STRIPE_PRICE_ID", "price_paid");
  const { client, captured } = mockAdmin({ runtimeConfigValue: "price_paid" });
  const outcome = await applyEvent(
    client,
    stripeStub(subscription()),
    event("invoice.paid", {}),
  );
  assertEquals(outcome, "applied");
  assertEquals(captured.rpcParams?.p_user_id, null);
  assertEquals(captured.rpcParams?.p_provider_subscription_id, null);
});
