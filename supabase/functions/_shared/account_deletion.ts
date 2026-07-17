import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "./http.ts";

export interface AccountDeletionRequest {
  readonly deletionRequestId: string;
  readonly state:
    | "requested"
    | "provider_cleaned"
    | "auth_deleting"
    | "completed";
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly providerCheckoutSessionIds: readonly string[];
}

interface RpcError {
  readonly code?: string;
  readonly message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deletionRpcError(error: RpcError): never {
  const message = `${error.code ?? ""} ${error.message}`.toLowerCase();
  if (message.includes("rate_limit_exceeded")) {
    throw new HttpError(
      429,
      "rate_limit_exceeded",
      "Too many account deletion requests. Wait a minute and try again.",
      { retryAfterSeconds: 60 },
    );
  }
  console.error(`account deletion database RPC failed: ${error.message}`);
  throw new HttpError(
    503,
    "account_deletion_unavailable",
    "Account deletion is temporarily unavailable. No provider changes were made.",
  );
}

function rowFromRpc(data: unknown): Record<string, unknown> | null {
  const value = Array.isArray(data) ? data[0] : data;
  return isRecord(value) ? value : null;
}

export async function beginAccountDeletion(
  admin: SupabaseClient,
  userId: string,
): Promise<AccountDeletionRequest> {
  const { data, error } = await admin.rpc("begin_account_deletion", {
    p_user_id: userId,
  });
  if (error) deletionRpcError(error);

  const row = rowFromRpc(data);
  const state = row?.state;
  const sessions = row?.provider_checkout_session_ids;
  if (
    typeof row?.deletion_request_id !== "string" ||
    !["requested", "provider_cleaned", "auth_deleting", "completed"].includes(
      String(state),
    ) ||
    (row.provider_customer_id !== null &&
      typeof row.provider_customer_id !== "string") ||
    (row.provider_subscription_id !== null &&
      typeof row.provider_subscription_id !== "string") ||
    !Array.isArray(sessions) ||
    !sessions.every((value) => typeof value === "string")
  ) {
    throw new HttpError(
      503,
      "account_deletion_unavailable",
      "Account deletion returned an invalid durable request.",
    );
  }

  return {
    deletionRequestId: row.deletion_request_id,
    state: state as AccountDeletionRequest["state"],
    providerCustomerId: row.provider_customer_id,
    providerSubscriptionId: row.provider_subscription_id,
    providerCheckoutSessionIds: sessions,
  };
}

async function stateTransition(
  admin: SupabaseClient,
  functionName:
    | "mark_account_deletion_provider_cleaned"
    | "mark_account_deletion_auth_deleting"
    | "complete_account_deletion",
  deletionRequestId: string,
): Promise<void> {
  const { error } = await admin.rpc(functionName, {
    p_deletion_request_id: deletionRequestId,
  });
  if (error) deletionRpcError(error);
}

export async function markProviderCleaned(
  admin: SupabaseClient,
  deletionRequestId: string,
): Promise<void> {
  await stateTransition(
    admin,
    "mark_account_deletion_provider_cleaned",
    deletionRequestId,
  );
}

export async function markAuthDeleting(
  admin: SupabaseClient,
  deletionRequestId: string,
): Promise<void> {
  await stateTransition(
    admin,
    "mark_account_deletion_auth_deleting",
    deletionRequestId,
  );
}

export async function markAccountDeleted(
  admin: SupabaseClient,
  deletionRequestId: string,
): Promise<void> {
  await stateTransition(admin, "complete_account_deletion", deletionRequestId);
}

export async function recordDeletionFailure(
  admin: SupabaseClient,
  deletionRequestId: string,
  stage: "billing_provider" | "auth_provider" | "finalization",
  errorCode: string,
): Promise<void> {
  const { error } = await admin.rpc("record_account_deletion_failure", {
    p_deletion_request_id: deletionRequestId,
    p_stage: stage,
    p_error_code: errorCode,
  });
  if (error) {
    // This is diagnostic-only. Preserve the primary failure and avoid logging
    // provider payloads or user attributes.
    console.error("Could not persist the account deletion failure code.");
  }
}

export function stripeCleanupErrorCode(error: unknown): string {
  if (!isRecord(error)) return "provider_request_failed";
  const code = error.code;
  if (typeof code === "string" && /^[a-z][a-z0-9_]{1,79}$/.test(code)) {
    return code;
  }
  const type = error.type;
  if (typeof type === "string" && /^[a-z][a-z0-9_]{1,79}$/.test(type)) {
    return type;
  }
  return "provider_request_failed";
}

export function isMissingStripeResource(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return error.code === "resource_missing" ||
    (error.statusCode === 404 && error.type === "StripeInvalidRequestError");
}

export function isMissingAuthUser(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return error.status === 404 || error.code === "user_not_found" ||
    error.code === "not_found";
}

async function ignoreMissing(operation: () => Promise<unknown>): Promise<void> {
  try {
    await operation();
  } catch (error) {
    if (!isMissingStripeResource(error)) throw error;
  }
}

async function expireOpenCheckoutSessions(
  stripe: Stripe,
  sessionIds: readonly string[],
): Promise<void> {
  for (const sessionId of new Set(sessionIds)) {
    await ignoreMissing(async () => {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.status === "open") {
        await stripe.checkout.sessions.expire(sessionId);
      }
    });
  }
}

async function cancelSubscription(
  stripe: Stripe,
  subscriptionId: string,
): Promise<void> {
  await ignoreMissing(async () => {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (!["canceled", "incomplete_expired"].includes(subscription.status)) {
      await stripe.subscriptions.cancel(subscriptionId);
    }
  });
}

async function cancelCustomerSubscriptions(
  stripe: Stripe,
  customerId: string,
): Promise<void> {
  let startingAfter: string | undefined;
  do {
    const page = await stripe.subscriptions.list({
      customer: customerId,
      status: "all",
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const subscription of page.data) {
      if (!["canceled", "incomplete_expired"].includes(subscription.status)) {
        await ignoreMissing(() => stripe.subscriptions.cancel(subscription.id));
      }
    }
    startingAfter = page.has_more ? page.data.at(-1)?.id : undefined;
    if (page.has_more && !startingAfter) {
      throw new Error("Stripe subscription pagination did not advance.");
    }
  } while (startingAfter);
}

export function requiresStripeCleanup(
  request: AccountDeletionRequest,
): boolean {
  return Boolean(
    request.providerCustomerId ||
      request.providerSubscriptionId ||
      request.providerCheckoutSessionIds.length,
  );
}

export async function cleanupStripeAccount(
  stripe: Stripe,
  request: AccountDeletionRequest,
): Promise<void> {
  await expireOpenCheckoutSessions(
    stripe,
    request.providerCheckoutSessionIds,
  );

  if (request.providerSubscriptionId) {
    await cancelSubscription(stripe, request.providerSubscriptionId);
  }

  if (request.providerCustomerId) {
    await ignoreMissing(async () => {
      const customer = await stripe.customers.retrieve(
        request.providerCustomerId!,
      );
      if (customer.deleted) return;
      await cancelCustomerSubscriptions(stripe, customer.id);
      await stripe.customers.del(customer.id);
    });
  }
}
