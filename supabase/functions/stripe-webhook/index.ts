import type { SupabaseClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { createAdminClient } from "../_shared/auth.ts";
import { assertRuntimeBillingPrice, paidPriceId } from "../_shared/billing.ts";
import {
  booleanEnv,
  ConfigurationError,
  integerEnv,
  requiredEnv,
} from "../_shared/env.ts";
import { HttpError, isRecord } from "../_shared/http.ts";
import {
  stripeClient,
  stripeObjectId,
  unixTimestamp,
} from "../_shared/stripe.ts";
import {
  type NormalizedStripeSubscription,
  normalizeStripeSubscription,
  validUserId,
} from "../_shared/stripe_subscription.ts";

const HANDLED_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

const SUCCESSFUL_OUTCOMES = new Set([
  "applied",
  "duplicate",
  "stale",
  "ignored_missing_user",
  "ignored_deleted_user",
  "ignored_unsupported",
]);

function response(
  status: number,
  body: Readonly<Record<string, unknown>>,
  requestId: string,
  headers?: HeadersInit,
): Response {
  return new Response(JSON.stringify({ ...body, requestId }), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function safeRequestId(request: Request): string {
  const supplied = request.headers.get("x-request-id")?.trim();
  if (supplied && /^[A-Za-z0-9._:-]{1,128}$/.test(supplied)) return supplied;
  return crypto.randomUUID();
}

async function rawBody(request: Request): Promise<string> {
  const maxBytes = integerEnv("STRIPE_WEBHOOK_MAX_BYTES", 1024 * 1024, {
    min: 1024,
    max: 4 * 1024 * 1024,
  });
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && Number(declaredLength) > maxBytes) {
    throw new HttpError(413, "body_too_large", "Webhook payload is too large.");
  }
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > maxBytes) {
    throw new HttpError(413, "body_too_large", "Webhook payload is too large.");
  }
  return body;
}

async function verifyEvent(request: Request): Promise<Stripe.Event> {
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    throw new HttpError(
      400,
      "missing_signature",
      "Stripe-Signature header is required.",
    );
  }

  const body = await rawBody(request);
  const webhookSecret = requiredEnv([
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_WEBHOOK_SIGNING_SECRET",
  ]);
  if (!webhookSecret.startsWith("whsec_")) {
    throw new ConfigurationError("STRIPE_WEBHOOK_SECRET is not valid.");
  }
  try {
    return await stripeClient().webhooks.constructEventAsync(
      body,
      signature,
      webhookSecret,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch (error) {
    if (error instanceof ConfigurationError) throw error;
    throw new HttpError(
      400,
      "invalid_signature",
      "The Stripe webhook signature is invalid.",
    );
  }
}

function assertExpectedMode(event: Stripe.Event): void {
  const secretKey = requiredEnv(["STRIPE_SECRET_KEY", "STRIPE_API_KEY"]);
  const expectedLiveMode = booleanEnv(
    "STRIPE_EXPECT_LIVEMODE",
    /^(?:sk|rk)_live_/.test(secretKey),
  );
  if (event.livemode !== expectedLiveMode) {
    throw new HttpError(
      400,
      "stripe_mode_mismatch",
      "The webhook event mode does not match this deployment.",
    );
  }
}

async function eventSubscription(event: Stripe.Event): Promise<{
  readonly subscription: Stripe.Subscription | null;
  readonly checkoutUserId: string | null;
  readonly checkoutSessionId: string | null;
}> {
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
      subscription: await stripeClient().subscriptions.retrieve(subscriptionId),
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
      // Stripe does not guarantee delivery order. Reading the current object
      // makes same-second retries and reordered events converge on Stripe's
      // latest state; the database RPC separately rejects older timestamps.
      subscription: await stripeClient().subscriptions.retrieve(delivered.id),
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

async function lookupMappedUserId(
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

async function applyEvent(
  admin: SupabaseClient,
  event: Stripe.Event,
): Promise<string> {
  const supported = HANDLED_EVENT_TYPES.has(event.type);
  const { subscription, checkoutUserId, checkoutSessionId } = supported
    ? await eventSubscription(event)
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

Deno.serve(async (request) => {
  const requestId = safeRequestId(request);
  if (request.method !== "POST") {
    return response(
      405,
      {
        error: {
          code: "method_not_allowed",
          message: "Only POST requests are supported.",
        },
      },
      requestId,
      { Allow: "POST" },
    );
  }

  try {
    const event = await verifyEvent(request);
    assertExpectedMode(event);
    const outcome = await applyEvent(createAdminClient(), event);
    console.log(`Stripe event ${event.id} (${event.type}): ${outcome}`);

    if (!SUCCESSFUL_OUTCOMES.has(outcome)) {
      throw new Error(`Billing event was rejected with outcome: ${outcome}`);
    }
    return response(200, { received: true, outcome }, requestId);
  } catch (error) {
    if (error instanceof HttpError) {
      return response(
        error.status,
        { error: { code: error.code, message: error.message } },
        requestId,
      );
    }
    if (error instanceof ConfigurationError) {
      console.error(
        `[${requestId}] webhook configuration error: ${error.message}`,
      );
      return response(
        503,
        {
          error: {
            code: error.code,
            message: "The Stripe webhook is not configured correctly.",
          },
        },
        requestId,
      );
    }

    const message = error instanceof Error ? error.message : String(error);
    console.error(`[${requestId}] Stripe webhook failed: ${message}`);
    return response(
      500,
      {
        error: {
          code: "webhook_processing_failed",
          message: "The Stripe event could not be processed.",
        },
      },
      requestId,
    );
  }
});
