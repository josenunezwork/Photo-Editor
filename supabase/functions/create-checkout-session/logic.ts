import type Stripe from "stripe";
import { HttpError } from "../_shared/http.ts";
import { stripeObjectId } from "../_shared/stripe.ts";

export type ReusableCheckoutOutcome =
  | {
    readonly kind: "reuse";
    readonly url: string;
    readonly customerId: string;
  }
  | { readonly kind: "expired" };

// Decides what to do with the Stripe Checkout session that the persisted
// "reuse_open" attempt points at: hand the still-open hosted URL back to the
// caller, surface a completed-but-processing conflict, or signal that the
// expired attempt must be retired and reopened. Pure — no side effects.
export function reusableCheckoutOutcome(
  existing: Stripe.Checkout.Session,
  fallbackUrl: string | null,
): ReusableCheckoutOutcome {
  if (existing.status === "open") {
    const url = existing.url ?? fallbackUrl;
    if (!url) {
      throw new Error("Open Stripe Checkout is missing its hosted URL.");
    }
    const customerId = stripeObjectId(existing.customer);
    if (!customerId) {
      throw new Error("Open Stripe Checkout is missing its customer.");
    }
    return { kind: "reuse", url, customerId };
  }

  if (existing.status === "complete") {
    throw new HttpError(
      409,
      "checkout_processing",
      "Checkout is complete and the verified billing update is processing.",
      { retryable: true },
    );
  }

  if (existing.status !== "expired") {
    throw new Error("Stripe Checkout returned an unknown session state.");
  }

  return { kind: "expired" };
}

// Converts the attempt's ISO expiry into the integer Unix seconds Stripe
// requires, failing closed if the persisted value is not a safe integer.
export function checkoutExpiresAtUnix(iso: string): number {
  const expiresAt = Math.floor(new Date(iso).getTime() / 1000);
  if (!Number.isSafeInteger(expiresAt)) {
    throw new HttpError(
      503,
      "billing_service_unavailable",
      "Billing returned an invalid Checkout expiry.",
    );
  }
  return expiresAt;
}
