import type Stripe from "stripe";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  appUrl,
  booleanEnv,
  ConfigurationError,
  optionalEnv,
  requiredEnv,
} from "./env.ts";
import { HttpError } from "./http.ts";

export interface BillingRecord {
  readonly id: string;
  readonly user_id: string;
  readonly provider_customer_id: string | null;
  readonly provider_subscription_id: string | null;
  readonly status: string;
  readonly current_period_end: string | null;
}

export type BillingRateLimitAction = "checkout" | "portal";

export interface BillingCheckoutAttempt {
  readonly attemptId: string;
  readonly outcome: "create_or_reconcile" | "reuse_open";
  readonly serverIdempotencyKey: string;
  readonly providerCheckoutSessionId: string | null;
  readonly checkoutUrl: string | null;
  readonly expiresAt: string;
}

interface BillingRpcError {
  readonly code?: string;
  readonly message: string;
}

function rpcErrorMessage(error: BillingRpcError): string {
  return `${error.code ?? ""} ${error.message}`.toLowerCase();
}

export function throwBillingRpcError(error: BillingRpcError): never {
  const message = rpcErrorMessage(error);
  if (message.includes("rate_limit_exceeded")) {
    throw new HttpError(
      429,
      "rate_limit_exceeded",
      "Too many billing requests. Wait a minute and try again.",
      { retryAfterSeconds: 60 },
    );
  }
  if (message.includes("billing_price_mismatch")) {
    throw new ConfigurationError(
      "STRIPE_PRICE_ID does not exactly match runtime_config.stripe_paid_price_id.",
    );
  }
  if (message.includes("subscription_already_exists")) {
    throw new HttpError(
      409,
      "subscription_already_exists",
      "This account already has a managed subscription. Open billing settings to manage it.",
      { portalRequired: true },
    );
  }
  if (message.includes("account_deletion_in_progress")) {
    throw new HttpError(
      409,
      "account_deletion_in_progress",
      "Account deletion is already in progress.",
    );
  }

  console.error(`billing database RPC failed: ${error.message}`);
  throw new HttpError(
    503,
    "billing_service_unavailable",
    "Billing is temporarily unavailable. Try again in a moment.",
  );
}

function checkoutAttemptRow(data: unknown): Record<string, unknown> | null {
  const value = Array.isArray(data) ? data[0] : data;
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function beginBillingCheckoutAttempt(
  admin: SupabaseClient,
  userId: string,
  priceId: string,
): Promise<BillingCheckoutAttempt> {
  const { data, error } = await admin.rpc("begin_billing_checkout_attempt", {
    p_user_id: userId,
    p_price_id: priceId,
  });
  if (error) throwBillingRpcError(error);

  const row = checkoutAttemptRow(data);
  const outcome = row?.outcome;
  if (
    typeof row?.attempt_id !== "string" ||
    (outcome !== "create_or_reconcile" && outcome !== "reuse_open") ||
    typeof row.server_idempotency_key !== "string" ||
    row.server_idempotency_key !== checkoutIdempotencyKey(row.attempt_id) ||
    typeof row.expires_at !== "string" ||
    (row.provider_checkout_session_id !== null &&
      typeof row.provider_checkout_session_id !== "string") ||
    (row.checkout_url !== null && typeof row.checkout_url !== "string")
  ) {
    throw new HttpError(
      503,
      "billing_service_unavailable",
      "Billing returned an invalid Checkout attempt.",
    );
  }

  return {
    attemptId: row.attempt_id,
    outcome,
    serverIdempotencyKey: row.server_idempotency_key,
    providerCheckoutSessionId: row.provider_checkout_session_id,
    checkoutUrl: row.checkout_url,
    expiresAt: row.expires_at,
  };
}

export async function recordBillingCheckoutOpen(
  admin: SupabaseClient,
  values: {
    readonly userId: string;
    readonly attemptId: string;
    readonly customerId: string;
    readonly checkoutSessionId: string;
    readonly checkoutUrl: string;
    readonly expiresAt: string;
  },
): Promise<void> {
  const { error } = await admin.rpc("record_billing_checkout_open", {
    p_user_id: values.userId,
    p_attempt_id: values.attemptId,
    p_provider_customer_id: values.customerId,
    p_provider_checkout_session_id: values.checkoutSessionId,
    p_checkout_url: values.checkoutUrl,
    p_expires_at: values.expiresAt,
  });
  if (error) throwBillingRpcError(error);
}

export async function expireBillingCheckoutAttempt(
  admin: SupabaseClient,
  values: {
    readonly userId: string;
    readonly attemptId: string;
    readonly checkoutSessionId: string;
  },
): Promise<void> {
  const { error } = await admin.rpc("expire_billing_checkout_attempt", {
    p_user_id: values.userId,
    p_attempt_id: values.attemptId,
    p_provider_checkout_session_id: values.checkoutSessionId,
  });
  if (error) throwBillingRpcError(error);
}

export async function enforceBillingRateLimit(
  admin: SupabaseClient,
  userId: string,
  action: BillingRateLimitAction,
): Promise<void> {
  const { error } = await admin.rpc("control_plane_enforce_rate_limit_for", {
    p_user_id: userId,
    p_action: action,
  });
  if (error) throwBillingRpcError(error);
}

export async function assertRuntimeBillingPrice(
  admin: SupabaseClient,
  priceId: string,
): Promise<void> {
  const { data, error } = await admin
    .from("runtime_config")
    .select("value")
    .eq("key", "stripe_paid_price_id")
    .maybeSingle();
  if (error) {
    console.error(
      `billing price configuration lookup failed: ${error.message}`,
    );
    throw new HttpError(
      503,
      "billing_service_unavailable",
      "Billing configuration is temporarily unavailable.",
    );
  }
  const configured = data?.value;
  if (typeof configured !== "string" || configured !== priceId) {
    throw new ConfigurationError(
      "STRIPE_PRICE_ID does not exactly match runtime_config.stripe_paid_price_id.",
    );
  }
}

export function paidPriceId(): string {
  const priceId = requiredEnv(["STRIPE_PRICE_ID"]);
  if (!/^price_[A-Za-z0-9]+$/.test(priceId)) {
    throw new ConfigurationError(
      "STRIPE_PRICE_ID is not a valid Stripe Price ID.",
    );
  }
  return priceId;
}

export function checkoutOptions(): {
  readonly allowPromotionCodes: boolean;
  readonly automaticTax: boolean;
} {
  return {
    allowPromotionCodes: booleanEnv("STRIPE_ALLOW_PROMOTION_CODES", false),
    automaticTax: booleanEnv("STRIPE_AUTOMATIC_TAX", false),
  };
}

export async function callBillingProvider<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ConfigurationError || error instanceof HttpError) {
      throw error;
    }
    const candidate = error && typeof error === "object" && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
    const safeCode = typeof candidate === "string" &&
        /^[a-z][a-z0-9_]{1,79}$/.test(candidate)
      ? candidate
      : "provider_request_failed";
    console.error(`Stripe API request failed (${safeCode}).`);
    throw new HttpError(
      502,
      "billing_provider_unavailable",
      "The billing provider is temporarily unavailable. Try again in a moment.",
    );
  }
}

export function billingRedirectUrl(
  state: "success" | "canceled" | "return",
): string {
  const target = appUrl();
  target.searchParams.set("billing", state);
  if (state === "success") {
    target.searchParams.set("checkout_session_id", "{CHECKOUT_SESSION_ID}");
  }
  return target.toString().replace(
    "%7BCHECKOUT_SESSION_ID%7D",
    "{CHECKOUT_SESSION_ID}",
  );
}

export function portalConfigurationId(): string | undefined {
  const configuration = optionalEnv([
    "STRIPE_BILLING_PORTAL_CONFIGURATION_ID",
  ]);
  if (configuration && !/^bpc_[A-Za-z0-9]+$/.test(configuration)) {
    throw new ConfigurationError(
      "STRIPE_BILLING_PORTAL_CONFIGURATION_ID is not valid.",
    );
  }
  return configuration;
}

export async function billingRecordForUser(
  admin: SupabaseClient,
  userId: string,
): Promise<BillingRecord | null> {
  const { data, error } = await admin
    .from("subscriptions")
    .select(
      "id,user_id,provider_customer_id,provider_subscription_id,status,current_period_end",
    )
    .eq("provider", "stripe")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error(`billing record lookup failed: ${error.message}`);
    throw new HttpError(
      503,
      "billing_service_unavailable",
      "Billing is temporarily unavailable. Try again in a moment.",
    );
  }
  return data as BillingRecord | null;
}

export function hasManagedSubscription(record: BillingRecord | null): boolean {
  return Boolean(
    record?.provider_subscription_id &&
      !["canceled", "incomplete_expired"].includes(record.status),
  );
}

export function subscriptionStatusBlocksCheckout(status: string): boolean {
  return !["canceled", "incomplete_expired"].includes(status);
}

/**
 * Stripe is the billing system of record. Before creating a new subscription
 * Checkout, confirm that a delayed/missed webhook has not left a live provider
 * subscription absent from the local projection. This is deliberately
 * provider-side and fail-closed: database drift must never become a second
 * charge.
 */
export async function assertNoLiveStripeSubscription(
  stripe: Stripe,
  customerId: string,
): Promise<void> {
  let startingAfter: string | undefined;

  do {
    const page = await callBillingProvider(() =>
      stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      })
    );
    if (
      page.data.some((subscription) =>
        subscriptionStatusBlocksCheckout(subscription.status)
      )
    ) {
      throw new HttpError(
        409,
        "subscription_reconciliation_required",
        "Stripe already has a subscription for this account. Open billing settings or contact support before starting another checkout.",
        { portalRequired: true, retryable: true },
      );
    }

    startingAfter = page.has_more ? page.data.at(-1)?.id : undefined;
    if (page.has_more && !startingAfter) {
      throw new HttpError(
        503,
        "billing_service_unavailable",
        "Billing reconciliation could not advance safely.",
      );
    }
  } while (startingAfter);
}

async function saveCustomerMapping(
  admin: SupabaseClient,
  userId: string,
  customerId: string,
  record: BillingRecord | null,
): Promise<void> {
  const operation = record
    ? admin
      .from("subscriptions")
      .update({ provider_customer_id: customerId })
      .eq("id", record.id)
    : admin.from("subscriptions").insert({
      user_id: userId,
      provider: "stripe",
      provider_customer_id: customerId,
      status: "incomplete",
      provider_payload: { source: "checkout_customer_creation" },
    });
  const { error } = await operation;
  if (!error) return;

  // A concurrent checkout may have inserted the same deterministic customer mapping.
  const current = await billingRecordForUser(admin, userId);
  if (current?.provider_customer_id === customerId) return;

  console.error(`billing customer mapping failed: ${error.message}`);
  throw new HttpError(
    503,
    "billing_service_unavailable",
    "Billing is temporarily unavailable. Try again in a moment.",
  );
}

export async function ensureStripeCustomer(
  stripe: Stripe,
  admin: SupabaseClient,
  user: User,
  record: BillingRecord | null,
): Promise<string> {
  if (record?.provider_customer_id) return record.provider_customer_id;

  const customer = await callBillingProvider(() =>
    stripe.customers.create(
      {
        ...(user.email ? { email: user.email } : {}),
        metadata: { supabase_user_id: user.id },
      },
      { idempotencyKey: `gimpshop-customer-${user.id}` },
    )
  );
  await saveCustomerMapping(admin, user.id, customer.id, record);
  return customer.id;
}

export function checkoutIdempotencyKey(attemptId: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(attemptId)
  ) {
    throw new Error("Checkout attempt ID is not a UUID.");
  }
  return `gimpshop-checkout-${attemptId.toLowerCase()}`;
}
