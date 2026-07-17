import Stripe from "stripe";
import { createAdminClient } from "../_shared/auth.ts";
import {
  booleanEnv,
  ConfigurationError,
  integerEnv,
  requiredEnv,
} from "../_shared/env.ts";
import { HttpError } from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { applyEvent, SUCCESSFUL_OUTCOMES } from "./logic.ts";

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
    const outcome = await applyEvent(
      createAdminClient(),
      stripeClient(),
      event,
    );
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
