import { describe, expect, it, vi } from 'vitest';
import {
  HOSTED_BUILD_MARKER,
  checkDeploymentResponse,
  smokeHostedDeployment,
} from './smoke-hosted-deployment';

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
