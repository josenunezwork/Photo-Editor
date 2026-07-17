import type { HostedAccessConfig } from '@/lib/hosted/config';
import {
  HostedApiError,
  type HostedAccountDeletionResponse,
  type HostedAccessDenialResponse,
  type HostedAccessGrant,
  type HostedApiErrorDetails,
  type HostedApiErrorBody,
  type HostedCapacityResponse,
  type HostedRedirectResponse,
  type HostedReleaseResponse,
} from '@/lib/hosted/types';

export interface HostedSessionAuth {
  accessToken: string;
}

export type AccessSessionRequest =
  | { action: 'claim'; clientInstanceId: string }
  | { action: 'heartbeat' | 'release'; leaseId: string };

type AccessSessionResponse = HostedAccessGrant | HostedAccessDenialResponse | HostedReleaseResponse;

const HOSTED_REQUEST_TIMEOUT_MS = 12_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export interface HostedRequestOptions {
  keepalive?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function boundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function validRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

function validIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 20
    && value.length <= 40
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function validLeaseExpiry(value: unknown): value is string {
  if (!validIsoTimestamp(value)) return false;
  const expiresAt = Date.parse(value);
  const now = Date.now();
  // The database caps leases at one hour. A small clock/transport margin keeps
  // legitimate maximum-TTL grants valid without trusting arbitrary far-future dates.
  return expiresAt > now - 5_000 && expiresAt <= now + 65 * 60_000;
}

function validSeatSnapshot(value: Record<string, unknown>): boolean {
  return boundedInteger(value.activeFreeSeats, 0, 100_000)
    && boundedInteger(value.freeSeatLimit, 1, 100_000)
    && value.activeFreeSeats <= value.freeSeatLimit
    && boundedInteger(value.heartbeatIntervalSeconds, 10, 3_600)
    && validRequestId(value.requestId);
}

export function isHostedAccessGrant(value: unknown): value is HostedAccessGrant {
  if (!isRecord(value)) return false;
  return value.granted === true
    && (value.access === 'free' || value.access === 'paid')
    && typeof value.leaseId === 'string'
    && UUID_PATTERN.test(value.leaseId)
    && validLeaseExpiry(value.expiresAt)
    && validSeatSnapshot(value);
}

export function isHostedAccessDenialResponse(value: unknown): value is HostedAccessDenialResponse {
  if (!isRecord(value)) return false;
  return value.granted === false
    && typeof value.reason === 'string'
    && /^[a-z][a-z0-9_]{0,63}$/.test(value.reason)
    && typeof value.checkoutRequired === 'boolean'
    && validSeatSnapshot(value);
}

export function isHostedCapacityResponse(value: unknown): value is HostedCapacityResponse {
  return isHostedAccessDenialResponse(value)
    && value.reason === 'free_capacity_reached'
    && value.checkoutRequired === true;
}

function isHostedReleaseResponse(value: unknown): value is HostedReleaseResponse {
  return isRecord(value) && value.released === true && validRequestId(value.requestId);
}

function isHostedRedirectResponse(value: unknown): value is HostedRedirectResponse {
  if (!isRecord(value) || typeof value.url !== 'string' || !validRequestId(value.requestId)) {
    return false;
  }

  try {
    const url = new URL(value.url);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isHostedAccountDeletionResponse(value: unknown): value is HostedAccountDeletionResponse {
  return isRecord(value)
    && value.deleted === true
    && typeof value.deletionRequestId === 'string'
    && UUID_PATTERN.test(value.deletionRequestId)
    && validRequestId(value.requestId);
}

function apiErrorDetails(value: unknown): HostedApiErrorDetails {
  if (!isRecord(value)) return {};
  const details: HostedApiErrorDetails = {};
  if (typeof value.deleted === 'boolean') details.deleted = value.deleted;
  if (typeof value.portalRequired === 'boolean') details.portalRequired = value.portalRequired;
  if (typeof value.retryable === 'boolean') details.retryable = value.retryable;
  if (typeof value.stage === 'string' && value.stage.length <= 64) details.stage = value.stage;
  return details;
}

function apiErrorBody(value: unknown): HostedApiErrorBody | null {
  if (!isRecord(value) || !isRecord(value.error)) return null;
  if (typeof value.error.code !== 'string' || typeof value.error.message !== 'string') return null;
  return {
    error: {
      code: value.error.code,
      details: apiErrorDetails(value.error.details),
      message: value.error.message,
    },
    requestId: typeof value.requestId === 'string' ? value.requestId : undefined,
  };
}

async function parseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HostedApiError({
      code: 'invalid_response',
      message: 'The hosted service returned an unreadable response.',
      status: response.status,
    });
  }
}

async function invokeHostedFunction(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  functionName: string,
  body: unknown,
  options: HostedRequestOptions = {},
): Promise<{ data: unknown; response: Response }> {
  let response: Response;
  let data: unknown;
  const abortController = new AbortController();
  let timeoutTriggered = false;
  const abortFromCaller = () => abortController.abort();
  options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  if (options.signal?.aborted) abortController.abort();
  const requestedTimeout = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
    ? options.timeoutMs
    : HOSTED_REQUEST_TIMEOUT_MS;
  const timeoutMs = Math.max(250, Math.min(requestedTimeout, 60_000));
  const timeout = globalThis.setTimeout(() => {
    timeoutTriggered = true;
    abortController.abort();
  }, timeoutMs);

  try {
    response = await fetch(`${config.supabaseUrl}/functions/v1/${functionName}`, {
      body: JSON.stringify(body),
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      keepalive: options.keepalive,
      method: 'POST',
      signal: abortController.signal,
    });
    data = await parseJson(response);
  } catch (error) {
    if (error instanceof HostedApiError) throw error;
    if (timeoutTriggered) {
      throw new HostedApiError({
        code: 'request_timeout',
        message: 'The hosted access service did not respond in time. Check your connection and try again.',
        status: 0,
      });
    }
    if (options.signal?.aborted) {
      throw new HostedApiError({
        code: 'request_canceled',
        message: 'The hosted request was canceled.',
        status: 0,
      });
    }
    throw new HostedApiError({
      code: 'network_unavailable',
      message: 'The hosted access service could not be reached. Check your connection and try again.',
      status: 0,
    });
  } finally {
    globalThis.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abortFromCaller);
  }

  if (!response.ok && !isHostedAccessDenialResponse(data)) {
    const error = apiErrorBody(data);
    throw new HostedApiError({
      code: error?.error.code ?? 'hosted_request_failed',
      details: error?.error.details,
      message: error?.error.message ?? `The hosted request failed (${response.status}).`,
      requestId: error?.requestId,
      status: response.status,
    });
  }

  return { data, response };
}

export async function accessSession(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  request: AccessSessionRequest,
  options?: HostedRequestOptions,
): Promise<AccessSessionResponse> {
  const { data } = await invokeHostedFunction(config, auth, 'access-session', request, options);

  if (isHostedAccessGrant(data) || isHostedAccessDenialResponse(data) || isHostedReleaseResponse(data)) {
    return data;
  }

  throw new HostedApiError({
    code: 'invalid_access_response',
    message: 'The hosted access service returned an unexpected response.',
    status: 502,
  });
}

async function billingRedirect(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  functionName: 'create-billing-portal' | 'create-checkout-session',
  returnUrl: string,
  options?: HostedRequestOptions,
): Promise<HostedRedirectResponse> {
  const { data } = await invokeHostedFunction(config, auth, functionName, { returnUrl }, options);
  if (isHostedRedirectResponse(data)) return data;

  throw new HostedApiError({
    code: 'invalid_billing_response',
    message: 'The billing service did not return a safe redirect.',
    status: 502,
  });
}

export function createCheckoutSession(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  returnUrl: string,
  options?: HostedRequestOptions,
): Promise<HostedRedirectResponse> {
  return billingRedirect(config, auth, 'create-checkout-session', returnUrl, options);
}

export function createBillingPortalSession(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  returnUrl: string,
  options?: HostedRequestOptions,
): Promise<HostedRedirectResponse> {
  return billingRedirect(config, auth, 'create-billing-portal', returnUrl, options);
}


export async function deleteHostedAccount(
  config: HostedAccessConfig,
  auth: HostedSessionAuth,
  confirmationEmail: string,
  options?: HostedRequestOptions,
): Promise<HostedAccountDeletionResponse> {
  const { data } = await invokeHostedFunction(
    config,
    auth,
    'delete-account',
    { confirmationEmail },
    options,
  );
  if (isHostedAccountDeletionResponse(data)) return data;

  throw new HostedApiError({
    code: 'invalid_account_deletion_response',
    message: 'The account service returned an unexpected deletion response.',
    status: 502,
  });
}
