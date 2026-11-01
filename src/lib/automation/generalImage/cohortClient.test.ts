import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageCohortWorkerClient } from './client';
import { GeneralImageImageServiceError, GeneralImageWorkerUpdateRequiredError } from './errors';

const pairing = `http://127.0.0.1:48732/#${'a'.repeat(64)}`;
afterEach(() => vi.unstubAllGlobals());
describe('closed cohort transport', () => {
  it('does not expose arbitrary path or region authority and refuses v9 worker', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: 'general-image-v9' }))));
    const client = createGeneralImageCohortWorkerClient(pairing);
    expect(Object.hasOwn(client, 'request')).toBe(false);
    expect(Object.hasOwn(client, 'region')).toBe(false);
    await expect(client.status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
  });
  it('exposes only an exact closed image failure and never echoes raw provider data', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'image-service-failed', kind: 'billing', dispatch: 'sent' }), { status: 402 })));
    const client = createGeneralImageCohortWorkerClient(pairing);
    await expect(client.imageEdit({} as never, new AbortController().signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'sent' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'image-service-failed', kind: 'billing', dispatch: 'sent', message: 'secret-provider-detail' }), { status: 402 })));
    const error = await client.imageEdit({} as never, new AbortController().signal).catch(value => value as Error);
    expect(error).not.toBeInstanceOf(GeneralImageImageServiceError);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('secret-provider-detail');
  });
});
