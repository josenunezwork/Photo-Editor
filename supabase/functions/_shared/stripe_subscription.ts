import type Stripe from "stripe";
import { stripeObjectId, unixTimestamp } from "./stripe.ts";

const USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface NormalizedStripeSubscription {
  readonly userId: string | null;
  readonly customerId: string;
  readonly subscriptionId: string;
  readonly status:
    | "incomplete"
    | "incomplete_expired"
    | "trialing"
    | "active"
    | "past_due"
    | "canceled"
    | "unpaid"
    | "paused";
  readonly priceId: string;
  readonly currentPeriodStart: string;
  readonly currentPeriodEnd: string;
  readonly cancelAtPeriodEnd: boolean;
  readonly canceledAt: string | null;
}

export function validUserId(value: string | null | undefined): string | null {
  return value && USER_ID_PATTERN.test(value) ? value : null;
}

export function normalizeStripeSubscription(
  subscription: Stripe.Subscription,
  preferredPriceId: string,
): NormalizedStripeSubscription | null {
  // Prefer this application's price, but retain another current price so a
  // portal plan change revokes access instead of leaving a stale paid row.
  const item = subscription.items.data.find(
    (candidate) => candidate.price.id === preferredPriceId,
  ) ?? subscription.items.data[0];
  if (!item) return null;

  const customerId = stripeObjectId(subscription.customer);
  if (!customerId) {
    throw new Error("Stripe subscription is missing its customer.");
  }

  const currentPeriodStart = unixTimestamp(item.current_period_start);
  const currentPeriodEnd = unixTimestamp(item.current_period_end);
  if (!currentPeriodStart || !currentPeriodEnd) {
    throw new Error("Stripe subscription is missing its billing period.");
  }

  return {
    userId: validUserId(subscription.metadata.supabase_user_id),
    customerId,
    subscriptionId: subscription.id,
    status: subscription.status,
    priceId: item.price.id,
    currentPeriodStart,
    currentPeriodEnd,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    canceledAt: unixTimestamp(subscription.canceled_at),
  };
}
