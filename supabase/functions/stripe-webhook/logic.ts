import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { assertRuntimeBillingPrice, paidPriceId } from "../_shared/billing.ts";
import { isRecord } from "../_shared/http.ts";
import { stripeObjectId, unixTimestamp } from "../_shared/stripe.ts";
import {
  type NormalizedStripeSubscription,
  normalizeStripeSubscription,
  validUserId,
} from "../_shared/stripe_subscription.ts";

export const HANDLED_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

export const SUCCESSFUL_OUTCOMES = new Set([
  "applied",
  "duplicate",
  "stale",
  "ignored_missing_user",
  "ignored_deleted_user",
  "ignored_unsupported",
]);

export interface EventSubscription {
  readonly subscription: Stripe.Subscription | null;
  readonly checkoutUserId: string | null;
  readonly checkoutSessionId: string | null;
}

// Resolves the current Stripe subscription (and any Checkout-derived user id)
// for a handled event. Reads the live subscription so reordered or same-second
// retries converge on Stripe's latest state; the database RPC separately
// rejects older timestamps.
export async function eventSubscription(
  stripe: Stripe,
  event: Stripe.Event,
): Promise<EventSubscription> {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.mode !== "subscription") {
      return {
        subscription: null,
        checkoutUserId: null,
        checkoutSessionId: null,
      };
    }
    const subscriptionId = stripeObjectId(session.subscription);
    if (!subscriptionId) {
      throw new Error(
        "Completed subscription Checkout is missing a subscription ID.",
      );
    }
    return {
      subscription: await stripe.subscriptions.retrieve(subscriptionId),
      checkoutUserId: validUserId(session.metadata?.supabase_user_id) ??
        validUserId(session.client_reference_id),
      checkoutSessionId: session.id,
    };
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted"
  ) {
    const delivered = event.data.object as Stripe.Subscription;
    return {
      subscription: await stripe.subscriptions.retrieve(delivered.id),
      checkoutUserId: null,
      checkoutSessionId: null,
    };
  }
  return {
    subscription: null,
    checkoutUserId: null,
    checkoutSessionId: null,
  };
}

// Fourth link of the user-id fallback chain: map a Stripe subscription or
// customer id back to a Supabase user via the subscriptions and
// account-deletion tables, in priority order.
export async function lookupMappedUserId(
  admin: SupabaseClient,
  normalized: NormalizedStripeSubscription,
): Promise<string | null> {
  for (
    const [table, column, value] of [
      ["subscriptions", "provider_subscription_id", normalized.subscriptionId],
      ["subscriptions", "provider_customer_id", normalized.customerId],
      [
        "account_deletion_requests",
        "provider_subscription_id",
        normalized.subscriptionId,
      ],
      [
        "account_deletion_requests",
        "provider_customer_id",
        normalized.customerId,
      ],
    ] as const
  ) {
    const { data, error } = await admin
      .from(table)
      .select("user_id")
      .eq("provider", "stripe")
      .eq(column, value)
      .maybeSingle();
    if (error) {
      throw new Error(`Billing identity lookup failed: ${error.message}`);
    }
    if (isRecord(data) && typeof data.user_id === "string") {
      return validUserId(data.user_id);
    }
  }
  return null;
}

// Routes a verified event through the price guard, subscription
// normalization, and the four-way user-id fallback, then applies it via the
// idempotent database RPC. Returns the RPC's outcome string.
export async function applyEvent(
  admin: SupabaseClient,
  stripe: Stripe,
  event: Stripe.Event,
): Promise<string> {
  const supported = HANDLED_EVENT_TYPES.has(event.type);
  const { subscription, checkoutUserId, checkoutSessionId } = supported
    ? await eventSubscription(stripe, event)
    : {
      subscription: null,
      checkoutUserId: null,
      checkoutSessionId: null,
    };
  const configuredPriceId = paidPriceId();
  await assertRuntimeBillingPrice(admin, configuredPriceId);
  const normalized = subscription
    ? normalizeStripeSubscription(subscription, configuredPriceId)
    : null;
  const userId = normalized
    ? (normalized.userId ?? checkoutUserId ??
      await lookupMappedUserId(admin, normalized))
    : null;

  const { data, error } = await admin.rpc("apply_stripe_billing_event", {
    p_provider_event_id: event.id,
    p_event_type: event.type,
    p_event_created_at: unixTimestamp(event.created),
    p_livemode: event.livemode,
    p_user_id: userId,
    p_provider_checkout_session_id: checkoutSessionId,
    p_provider_customer_id: normalized?.customerId ?? null,
    p_provider_subscription_id: normalized?.subscriptionId ?? null,
    p_status: normalized?.status ?? null,
    p_price_id: normalized?.priceId ?? null,
    p_current_period_start: normalized?.currentPeriodStart ?? null,
    p_current_period_end: normalized?.currentPeriodEnd ?? null,
    p_cancel_at_period_end: normalized?.cancelAtPeriodEnd ?? null,
    p_canceled_at: normalized?.canceledAt ?? null,
  });
  if (error) {
    throw new Error(`Billing event transaction failed: ${error.message}`);
  }
  if (typeof data !== "string") {
    throw new Error("Billing event transaction returned an invalid outcome.");
  }
  return data;
}
