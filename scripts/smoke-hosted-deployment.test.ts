import { describe, expect, it, vi } from 'vitest';
import {
  HOSTED_BUILD_MARKER,
  checkDeploymentResponse,
  smokeHostedDeployment,
} from './smoke-hosted-deployment';
import { smokeHostedFunctions } from './smoke-hosted-functions';
import { readFileSync } from 'node:fs';
import { checkStaticDeployment, smokeStaticDeployment } from './smoke-static-deployment';
import { PAGE_ROOT, stampServiceWorker } from './sw-build';

const environment = {
  DEPLOYMENT_URL: 'https://abcd1234.gimpshop-hosted.pages.dev',
  HOSTED_APP_URL: 'https://editor.gimpshop.app',
};

const healthyBody = `<!doctype html><html><head>${HOSTED_BUILD_MARKER}</head><body></body></html>`;

function healthyResponse(): Response {
  return new Response(healthyBody, {
    status: 200,
    headers: { 'Cache-Control': 'no-store, max-age=0, must-revalidate' },
  });
}

describe('checkDeploymentResponse', () => {
  const noStore = new Headers({ 'Cache-Control': 'no-store, max-age=0, must-revalidate' });

  it('accepts a 200 gated document served no-store', () => {
    expect(checkDeploymentResponse(200, noStore, healthyBody)).toEqual([]);
  });

  it('flags a non-200 status', () => {
    const errors = checkDeploymentResponse(404, noStore, healthyBody);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('HTTP 404');
  });

  it('flags a document missing the hosted-build marker', () => {
    const errors = checkDeploymentResponse(200, noStore, '<html><head></head></html>');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('boundary marker');
  });

  it('flags a cacheable document', () => {
    const errors = checkDeploymentResponse(
      200,
      new Headers({ 'Cache-Control': 'public, max-age=31536000, immutable' }),
      healthyBody,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Cache-Control');
  });

  it('flags an absent Cache-Control header', () => {
    const errors = checkDeploymentResponse(200, new Headers(), healthyBody);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('(absent)');
  });

  it('accumulates multiple failures in one report', () => {
    const errors = checkDeploymentResponse(500, new Headers(), '<html></html>');
    expect(errors).toHaveLength(3);
  });
});

describe('smokeHostedDeployment', () => {
  it('fetches every target and resolves when all are healthy', async () => {
    const fetchImplementation = vi.fn(
      async (_input: string | URL | Request) => healthyResponse(),
    );
    await expect(smokeHostedDeployment(environment, fetchImplementation)).resolves.toBeUndefined();
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
    expect(fetchImplementation.mock.calls.map(([url]) => (url as URL).href)).toEqual([
      'https://abcd1234.gimpshop-hosted.pages.dev/',
      'https://editor.gimpshop.app/',
    ]);
  });

  it('deduplicates identical deployment and app URLs', async () => {
    const fetchImplementation = vi.fn(async () => healthyResponse());
    await expect(
      smokeHostedDeployment(
        { DEPLOYMENT_URL: 'https://editor.gimpshop.app', HOSTED_APP_URL: 'https://editor.gimpshop.app' },
        fetchImplementation,
      ),
    ).resolves.toBeUndefined();
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it('throws when a target serves a broken document', async () => {
    const fetchImplementation = vi.fn(async () =>
      new Response('<html></html>', {
        status: 502,
        headers: { 'Cache-Control': 'public, max-age=60' },
      }),
    );
    await expect(smokeHostedDeployment(environment, fetchImplementation)).rejects.toThrow(
      'failed the live deployment smoke',
    );
  });

  it('rejects a non-HTTPS deployment URL before making a request', async () => {
    const fetchImplementation = vi.fn();
    await expect(
      smokeHostedDeployment({ ...environment, DEPLOYMENT_URL: 'http://insecure.pages.dev' }, fetchImplementation),
    ).rejects.toThrow('must use https:');
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it('rejects a missing app URL before making a request', async () => {
    const fetchImplementation = vi.fn();
    await expect(
      smokeHostedDeployment({ DEPLOYMENT_URL: environment.DEPLOYMENT_URL }, fetchImplementation),
    ).rejects.toThrow('HOSTED_APP_URL must be an absolute HTTPS URL');
    expect(fetchImplementation).not.toHaveBeenCalled();
  });
});

describe('smoke-hosted-functions', () => {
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
});

describe('smoke-static-deployment', () => {
  const SITE = new URL('https://editor.test/');
  const PAGE = '<html><head><script type="module" src="./assets/index-A.js"></script></head><body><div id="root"></div></body></html>';
  const bytes = (text: string) => new TextEncoder().encode(text);
  const WORKER = stampServiceWorker(
    readFileSync('public/sw.js', 'utf8'), 'gimpshop-a',
    new Map([['index.html', bytes(PAGE)], ['assets/index-A.js', bytes('app')]]), ['./', './index.html', './assets/index-A.js'],
  );

  function host(page: string | Response, worker = WORKER, type = 'text/javascript', script: () => Response = () => new Response('app')) {
    return vi.fn(async (url: URL, _init: RequestInit) => {
      if (url.pathname === '/sw.js') return new Response(worker, { headers: { 'Content-Type': type } });
      if (url.pathname === '/assets/index-A.js') return script();
      return typeof page === 'string' ? new Response(page) : page;
    });
  }

  describe('the live static deployment', () => {
    it('passes when the page is the one the worker was built with, asking as a browser would', async () => {
      const fetchPage = host(PAGE);
      expect(await checkStaticDeployment(SITE, fetchPage)).toBeNull();
      const headers = fetchPage.mock.calls.find(([url]) => url.pathname === '/')![1].headers as Record<string, string>;
      expect(headers['User-Agent']).toContain('Mozilla/5.0');
      expect(headers.Accept).toContain('text/html');
    });

    it.each<[string, ReturnType<typeof host>, RegExp]>([
      ['the host adds a script to the page', host(PAGE.replace('</body>', '<script src="/x.js"></script></body>')), /changes the page/],
      ['the page belongs to another build', host(PAGE.replace('index-A', 'index-B')), /not one sw\.js accepts/],
      ['the page names the scripts but has no app in it', host(PAGE.replace('id="root"', 'id="x"')), /not one sw\.js accepts/],
      ['the host minifies a script', host(PAGE, WORKER, undefined, () => new Response('a')), /index-A\.js is not the file/],
      ['a script is missing', host(PAGE, WORKER, undefined, () => new Response('', { status: 404 })), /index-A\.js answered HTTP 404/],
      ['the page and a script are both edited', host(PAGE.replace('</body>', ' </body>'), WORKER, undefined, () => new Response('a')), /no browser can install/],
      ['the page redirects', host(new Response(null, { status: 302, headers: { Location: '/login' } })), /HTTP 302/],
      ['the worker is an HTML page', host(PAGE, PAGE, 'text/html'), /not served as JavaScript/],
      ['the worker was never stamped', host(PAGE, readFileSync('public/sw.js', 'utf8')), /does not list/],
    ])('fails clearly when %s', async (_name, fetchPage, message) => {
      expect(await checkStaticDeployment(SITE, fetchPage)).toMatch(message);
      await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: fetchPage, attempts: 2, pauseMs: 0 })).rejects.toThrow(message);
    });

    it.each<[string, () => Response]>([
      ['drops the connection', () => { throw new TypeError('fetch failed'); }],
      ['answers with an error', () => new Response('', { status: 502 })],
      ['cuts the file short', () => new Response('ap')],
    ])('asks once more for a file when the host %s, without starting again', async (_name, fail) => {
      let asked = 0;
      const flaky = host(PAGE, WORKER, undefined, () => ++asked === 1 ? fail() : new Response('app'));
      await smokeStaticDeployment([SITE.href], { fetchImplementation: flaky, attempts: 1 });
      expect(flaky.mock.calls.map(([url]) => url.pathname).filter((path) => path !== '/assets/index-A.js')).toEqual(['/sw.js', '/']);

      const broken = host(PAGE, WORKER, undefined, fail);
      await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: broken, attempts: 1 })).rejects.toThrow();
      expect(broken.mock.calls.filter(([url]) => url.pathname === '/assets/index-A.js')).toHaveLength(2);
    });

    it('judges a page by the same root element as the worker does', () => {
      expect(readFileSync('public/sw.js', 'utf8')).toContain(`!${PAGE_ROOT.toString()}.test(text)`);
    });

    it('waits for the edges to agree, and refuses to pass without an address', async () => {
      let asked = 0;
      const settling = async (url: URL) => host(++asked <= 2 ? PAGE.replace('index-A', 'index-old') : PAGE)(url, {});
      await expect(smokeStaticDeployment([SITE.href], { fetchImplementation: settling, attempts: 3, pauseMs: 0 })).resolves.toBeUndefined();
      await expect(smokeStaticDeployment([])).rejects.toThrow('address');
    });
  });
});
