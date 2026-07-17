import type Stripe from "stripe";

// Shapes the Stripe Billing Portal session request, attaching the optional
// portal configuration id only when one is configured so Stripe falls back to
// the account default otherwise.
export function portalSessionParams(
  customerId: string,
  returnUrl: string,
  configuration: string | undefined,
): Stripe.BillingPortal.SessionCreateParams {
  return {
    customer: customerId,
    return_url: returnUrl,
    ...(configuration ? { configuration } : {}),
  };
}
