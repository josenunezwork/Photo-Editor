import { describe, expect, it, vi } from 'vitest';
import { smokeHostedFunctions } from './smoke-hosted-functions';

const environment = {
  VITE_SUPABASE_URL: 'https://abcde12345fghij67890.supabase.co',
  HOSTED_APP_URL: 'https://editor.gimpshop.app',
};

function preflightHeaders(origin?: string): HeadersInit {
  return {
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, idempotency-key',
  };
}

describe('hosted function smoke', () => {
  it('verifies authenticated CORS boundaries, auth enforcement, and webhook availability', async () => {
    const fetchImplementation = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = init?.method ?? 'GET';
      const origin = new Headers(init?.headers).get('origin');
      if (url.pathname.endsWith('/stripe-webhook')) {
        return Response.json({ error: { code: 'missing_signature' } }, { status: 400 });
      }
      if (method === 'POST') {
        return Response.json({ error: { code: 'authentication_required' } }, { status: 401 });
      }
      if (origin === 'https://cors-probe.invalid') {
        return Response.json({ error: { code: 'origin_not_allowed' } }, {
          status: 403,
          headers: preflightHeaders(),
        });
      }
      return new Response(null, {
        status: 204,
        headers: preflightHeaders('https://editor.gimpshop.app'),
      });
    });

    await expect(smokeHostedFunctions(environment, fetchImplementation)).resolves.toBeUndefined();
    // 4 preflights + 4 unauthenticated-POST probes + 1 denied preflight + 1 webhook probe.
    expect(fetchImplementation).toHaveBeenCalledTimes(10);
  });

  it('fails when an authenticated endpoint accepts an unauthenticated POST', async () => {
    for (const acceptedStatus of [200, 403, 500]) {
      const fetchImplementation = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        const method = init?.method ?? 'GET';
        if (url.pathname.endsWith('/stripe-webhook')) {
          return Response.json({ error: { code: 'missing_signature' } }, { status: 400 });
        }
        if (method === 'POST') {
          return new Response(null, { status: acceptedStatus });
        }
        return new Response(null, {
          status: 204,
          headers: preflightHeaders('https://editor.gimpshop.app'),
        });
      });

      await expect(smokeHostedFunctions(environment, fetchImplementation)).rejects.toThrow(
        'accepted an unauthenticated POST',
      );
    }
  });

  it('fails when an authenticated endpoint omits the configured origin', async () => {
    const fetchImplementation = vi.fn(async () => new Response(null, {
      status: 204,
      headers: preflightHeaders(),
    }));

    await expect(smokeHostedFunctions(environment, fetchImplementation)).rejects.toThrow(
      'did not allow the configured production origin',
    );
  });

  it('rejects non-origin application URLs before making a request', async () => {
    const fetchImplementation = vi.fn();
    await expect(smokeHostedFunctions({
      ...environment,
      HOSTED_APP_URL: 'https://editor.gimpshop.app/preview',
    }, fetchImplementation)).rejects.toThrow('canonical HTTPS origin');
    expect(fetchImplementation).not.toHaveBeenCalled();
  });
});
