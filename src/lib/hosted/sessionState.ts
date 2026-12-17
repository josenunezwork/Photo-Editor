import type {
  HostedAccessDenialResponse,
  HostedAccessGrant,
  HostedCapacityResponse,
} from '@/lib/hosted/types';

export type HostedBillingReturnState = 'canceled' | 'return' | 'success' | null;

export interface HostedSessionIdentity {
  accessToken: string;
  generation: number;
  userId: string;
}

export interface HostedGrantBinding {
  generation: number;
  grant: HostedAccessGrant;
  userId: string;
}

export function parseHostedBillingReturn(url: string): HostedBillingReturnState {
  try {
    const state = new URL(url).searchParams.get('billing');
    return state === 'success' || state === 'canceled' || state === 'return' ? state : null;
  } catch {
    return null;
  }
}

export function urlWithoutHostedBillingReturn(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.delete('billing');
  parsed.searchParams.delete('checkout_session_id');
  return parsed.toString();
}

export function sessionIdentityMatches(
  current: HostedSessionIdentity | null,
  expected: HostedSessionIdentity,
): boolean {
  return current !== null
    && current.generation === expected.generation
    && current.userId === expected.userId
    && current.accessToken === expected.accessToken;
}

export function grantIsCurrent(
  binding: HostedGrantBinding | null,
  session: HostedSessionIdentity | null,
  now = Date.now(),
): binding is HostedGrantBinding {
  return binding !== null
    && session !== null
    && binding.generation === session.generation
    && binding.userId === session.userId
    && Date.parse(binding.grant.expiresAt) > now;
}

export function isCapacityDenial(
  denial: HostedAccessDenialResponse,
): denial is HostedCapacityResponse {
  return denial.reason === 'free_capacity_reached' && denial.checkoutRequired;
}

export function denialMessage(denial: HostedAccessDenialResponse): string {
  if (denial.reason === 'lease_expired') {
    return 'Your hosted access lease expired. Reconnect to continue.';
  }
  if (denial.reason === 'invalid_lease' || denial.reason === 'lease_not_found' || denial.reason === 'access_denied') {
    return 'This browser no longer has an active hosted lease. Reconnect to continue.';
  }
  return 'Hosted access was denied. Try again or contact support with the request ID.';
}

export function billingReturnNotice(state: HostedBillingReturnState): string | null {
  if (state === 'success') return 'Payment received. Confirming your subscription…';
  if (state === 'canceled') return 'Checkout was canceled. No subscription change was made.';
  if (state === 'return') return 'Billing settings closed. Plan changes apply once your access is confirmed.';
  return null;
}
