import {
  type AccountDeletionRequest,
  cleanupStripeAccount,
  isMissingAuthUser,
  isMissingStripeResource,
  requiresStripeCleanup,
  stripeCleanupErrorCode,
} from "./account_deletion.ts";
import type Stripe from "stripe";
import { assertEquals } from "./test_helpers.ts";

const EMPTY_REQUEST: AccountDeletionRequest = {
  deletionRequestId: "0f891cf0-cd5d-4f4a-8420-495e6fdabf70",
  state: "requested",
  providerCustomerId: null,
  providerSubscriptionId: null,
  providerCheckoutSessionIds: [],
};

Deno.test("provider cleanup is skipped only when no Stripe mapping exists", () => {
  assertEquals(requiresStripeCleanup(EMPTY_REQUEST), false);
  assertEquals(
    requiresStripeCleanup({
      ...EMPTY_REQUEST,
      providerCheckoutSessionIds: ["cs_test_open"],
    }),
    true,
  );
  assertEquals(
    requiresStripeCleanup({
      ...EMPTY_REQUEST,
      providerCustomerId: "cus_test",
    }),
    true,
  );
});

Deno.test("account deletion cleans provider state before deleting the customer", async () => {
  const calls: string[] = [];
  const statuses = new Map([
    ["sub_primary", "active"],
    ["sub_other", "past_due"],
  ]);
  const stripe = {
    checkout: {
      sessions: {
        retrieve(sessionId: string) {
          calls.push(`checkout.retrieve:${sessionId}`);
          return Promise.resolve({ id: sessionId, status: "open" });
        },
        expire(sessionId: string) {
          calls.push(`checkout.expire:${sessionId}`);
          return Promise.resolve({ id: sessionId, status: "expired" });
        },
      },
    },
    subscriptions: {
      retrieve(subscriptionId: string) {
        calls.push(`subscription.retrieve:${subscriptionId}`);
        return Promise.resolve({
          id: subscriptionId,
          status: statuses.get(subscriptionId),
        });
      },
      cancel(subscriptionId: string) {
        calls.push(`subscription.cancel:${subscriptionId}`);
        statuses.set(subscriptionId, "canceled");
        return Promise.resolve({ id: subscriptionId, status: "canceled" });
      },
      list() {
        calls.push("subscription.list");
        return Promise.resolve({
          data: [...statuses].map(([id, status]) => ({ id, status })),
          has_more: false,
        });
      },
    },
    customers: {
      retrieve(customerId: string) {
        calls.push(`customer.retrieve:${customerId}`);
        return Promise.resolve({ id: customerId, deleted: false });
      },
      del(customerId: string) {
        calls.push(`customer.delete:${customerId}`);
        return Promise.resolve({ id: customerId, deleted: true });
      },
    },
  } as unknown as Stripe;

  await cleanupStripeAccount(stripe, {
    ...EMPTY_REQUEST,
    providerCustomerId: "cus_test",
    providerSubscriptionId: "sub_primary",
    providerCheckoutSessionIds: ["cs_open"],
  });

  assertEquals(calls, [
    "checkout.retrieve:cs_open",
    "checkout.expire:cs_open",
    "subscription.retrieve:sub_primary",
    "subscription.cancel:sub_primary",
    "customer.retrieve:cus_test",
    "subscription.list",
    "subscription.cancel:sub_other",
    "customer.delete:cus_test",
  ]);
});

Deno.test("replayed provider cleanup tolerates already-deleted resources", () => {
  assertEquals(isMissingStripeResource({ code: "resource_missing" }), true);
  assertEquals(
    isMissingStripeResource({
      statusCode: 404,
      type: "StripeInvalidRequestError",
    }),
    true,
  );
  assertEquals(isMissingStripeResource({ statusCode: 500 }), false);
});

Deno.test("concurrent deletion treats an already-removed Auth user as success", () => {
  assertEquals(isMissingAuthUser({ status: 404 }), true);
  assertEquals(isMissingAuthUser({ code: "user_not_found" }), true);
  assertEquals(isMissingAuthUser({ status: 503 }), false);
});

Deno.test("provider failure persistence stores only bounded machine codes", () => {
  assertEquals(
    stripeCleanupErrorCode({ code: "resource_missing" }),
    "resource_missing",
  );
  assertEquals(
    stripeCleanupErrorCode({
      code: "Card declined for person@example.test with secret details",
    }),
    "provider_request_failed",
  );
});
