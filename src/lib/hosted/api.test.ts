import { afterEach, describe, expect, it, vi } from 'vitest';

import { accessSession, createCheckoutSession, deleteHostedAccount } from '@/lib/hosted/api';
import type { HostedAccessConfig } from '@/lib/hosted/config';
import { HostedApiError } from '@/lib/hosted/types';

const config: HostedAccessConfig = {
  enabled: true,
  supabaseUrl: 'https://example.supabase.co',
  supabaseAnonKey: 'example-anon-key-that-is-long-enough',
  turnstileSiteKey: '1x00000000000000000000AA',
  billingPriceLabel: '$9 / month',
  supportEmail: null,
  privacyUrl: 'https://example.com/privacy',
  termsUrl: 'https://example.com/terms',
};
const auth = { accessToken: 'access-token' };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('hosted API client', () => {
  it('accepts an atomic free-seat grant', async () => {
    const response = {
      granted: true,
      access: 'free',
      leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      activeFreeSeats: 4,
      freeSeatLimit: 10,
      heartbeatIntervalSeconds: 30,
      requestId: 'request-1',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 200 })));

    await expect(accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    })).resolves.toEqual(response);
  });

  it('returns capacity responses instead of flattening them into generic errors', async () => {
    const response = {
      granted: false,
      reason: 'free_capacity_reached',
      checkoutRequired: true,
      activeFreeSeats: 10,
      freeSeatLimit: 10,
      heartbeatIntervalSeconds: 30,
      requestId: 'request-2',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 402 })));

    await expect(accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    })).resolves.toEqual(response);
  });

  it('normalizes a non-capacity denial for the gate instead of treating it as a grant', async () => {
    const response = {
      granted: false,
      reason: 'lease_expired',
      checkoutRequired: false,
      activeFreeSeats: 3,
      freeSeatLimit: 10,
      heartbeatIntervalSeconds: 30,
      requestId: 'request-denied',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 409 })));

    await expect(accessSession(config, auth, {
      action: 'heartbeat',
      leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
    })).resolves.toEqual(response);
  });

  it('preserves stable server error codes and request IDs', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { code: 'unauthorized', message: 'Sign in again.' },
      requestId: 'request-3',
    }), { status: 401 })));

    const error = await accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(HostedApiError);
    expect(error).toMatchObject({ code: 'unauthorized', requestId: 'request-3', status: 401 });
  });

  it('preserves typed billing routing details without accepting arbitrary values', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: {
        code: 'subscription_already_exists',
        details: { portalRequired: true, unsafe: 'ignored' },
        message: 'Open billing settings.',
      },
      requestId: 'request-portal',
    }), { status: 409 })));

    const error = await createCheckoutSession(config, auth, 'https://app.example.com')
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      code: 'subscription_already_exists',
      details: { portalRequired: true },
      requestId: 'request-portal',
    });
  });

  it('rejects unsafe checkout redirect responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      url: 'javascript:alert(1)',
      requestId: 'request-4',
    }), { status: 200 })));

    await expect(createCheckoutSession(config, auth, 'https://app.example.com'))
      .rejects.toMatchObject({ code: 'invalid_billing_response' });
  });

  it('aborts hosted requests that do not settle before the safety timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      })
    )));

    const request = accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    });
    const assertion = expect(request).rejects.toMatchObject({ code: 'request_timeout', status: 0 });
    await vi.advanceTimersByTimeAsync(12_000);

    await assertion;
  });

  it('lets a session generation cancel an in-flight request', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })
    )));

    const request = accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    }, { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toMatchObject({ code: 'request_canceled', status: 0 });
  });

  it('rejects an otherwise valid grant with an implausibly distant expiry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      granted: true,
      access: 'paid',
      leaseId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf18',
      expiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
      activeFreeSeats: 0,
      freeSeatLimit: 10,
      heartbeatIntervalSeconds: 30,
      requestId: 'request-future',
    }), { status: 200 })));

    await expect(accessSession(config, auth, {
      action: 'claim',
      clientInstanceId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf19',
    })).rejects.toMatchObject({ code: 'invalid_access_response' });
  });

  it('accepts only explicit successful account-deletion responses', async () => {
    const response = {
      deleted: true,
      deletionRequestId: '02b2b048-11ff-4d0d-bdf8-d8d10688cf20',
      requestId: 'request-delete',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 200 })));
    await expect(deleteHostedAccount(config, auth, 'user@example.com')).resolves.toEqual(response);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      deleted: false,
      requestId: 'request-delete-2',
    }), { status: 202 })));
    await expect(deleteHostedAccount(config, auth, 'user@example.com'))
      .rejects.toMatchObject({ code: 'invalid_account_deletion_response' });
  });
});
