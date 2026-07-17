import { createAdminClient, requireUser } from "../_shared/auth.ts";
import {
  assertNoLiveStripeSubscription,
  beginBillingCheckoutAttempt,
  billingRecordForUser,
  billingRedirectUrl,
  callBillingProvider,
  checkoutOptions,
  ensureStripeCustomer,
  expireBillingCheckoutAttempt,
  paidPriceId,
  recordBillingCheckoutOpen,
} from "../_shared/billing.ts";
import {
  handleJsonEndpoint,
  HttpError,
  readOptionalJsonObject,
} from "../_shared/http.ts";
import { stripeClient, stripeObjectId } from "../_shared/stripe.ts";

Deno.serve((request) =>
  handleJsonEndpoint(request, async (currentRequest) => {
    await readOptionalJsonObject(currentRequest);
    const { user } = await requireUser(currentRequest);
    const admin = createAdminClient();
    const priceId = paidPriceId();
    // This database reservation is the first side effect. It atomically checks
    // runtime_config price equality, throttles the account, and returns the one
    // active attempt and its server-owned Stripe idempotency key.
    let attempt = await beginBillingCheckoutAttempt(admin, user.id, priceId);
    const stripe = stripeClient();

    if (
      attempt.outcome === "reuse_open" &&
      attempt.providerCheckoutSessionId
    ) {
      const existing = await callBillingProvider(() =>
        stripe.checkout.sessions.retrieve(attempt.providerCheckoutSessionId!)
      );
      if (existing.status === "open") {
        const url = existing.url ?? attempt.checkoutUrl;
        if (!url) {
          throw new Error("Open Stripe Checkout is missing its hosted URL.");
        }
        const existingCustomerId = stripeObjectId(existing.customer);
        if (!existingCustomerId) {
          throw new Error("Open Stripe Checkout is missing its customer.");
        }
        await recordBillingCheckoutOpen(admin, {
          userId: user.id,
          attemptId: attempt.attemptId,
          customerId: existingCustomerId,
          checkoutSessionId: existing.id,
          checkoutUrl: url,
          expiresAt: new Date(existing.expires_at * 1000).toISOString(),
        });
        return { body: { url, reused: true } };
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

      await expireBillingCheckoutAttempt(admin, {
        userId: user.id,
        attemptId: attempt.attemptId,
        checkoutSessionId: existing.id,
      });
      attempt = await beginBillingCheckoutAttempt(admin, user.id, priceId);
    }

    const record = await billingRecordForUser(admin, user.id);
    const customerId = await ensureStripeCustomer(stripe, admin, user, record);
    await assertNoLiveStripeSubscription(stripe, customerId);
    const options = checkoutOptions();
    const expiresAt = Math.floor(new Date(attempt.expiresAt).getTime() / 1000);
    if (!Number.isSafeInteger(expiresAt)) {
      throw new HttpError(
        503,
        "billing_service_unavailable",
        "Billing returned an invalid Checkout expiry.",
      );
    }
    const session = await callBillingProvider(() =>
      stripe.checkout.sessions.create(
        {
          mode: "subscription",
          customer: customerId,
          client_reference_id: user.id,
          line_items: [{ price: priceId, quantity: 1 }],
          success_url: billingRedirectUrl("success"),
          cancel_url: billingRedirectUrl("canceled"),
          expires_at: expiresAt,
          allow_promotion_codes: options.allowPromotionCodes,
          automatic_tax: { enabled: options.automaticTax },
          billing_address_collection: "auto",
          customer_update: { address: "auto", name: "auto" },
          metadata: { supabase_user_id: user.id },
          subscription_data: { metadata: { supabase_user_id: user.id } },
        },
        { idempotencyKey: attempt.serverIdempotencyKey },
      )
    );

    if (!session.url) {
      throw new Error("Stripe did not return a Checkout URL.");
    }
    await recordBillingCheckoutOpen(admin, {
      userId: user.id,
      attemptId: attempt.attemptId,
      customerId,
      checkoutSessionId: session.id,
      checkoutUrl: session.url,
      expiresAt: new Date(session.expires_at * 1000).toISOString(),
    });
    return { body: { url: session.url, reused: false } };
  })
);
