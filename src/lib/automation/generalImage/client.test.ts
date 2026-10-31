import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient, parseGeneralImagePairing } from './client';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { GENERAL_IMAGE_PROTOCOL } from './types';
const token = 'a'.repeat(64);
const uri = `http://127.0.0.1:48732#${token}`;
afterEach(() => vi.unstubAllGlobals());
describe('paired image worker transport', () => {
  it('admits only the fixed numeric loopback origin and fragment token', () => {
    expect(parseGeneralImagePairing(uri)?.token).toBe(token);
    for (const bad of [`https://remote.example/#${token}`, `http://localhost:48732#${token}`, `http://127.0.0.1:48732/path#${token}`, `http://user@127.0.0.1:48732#${token}`, `http://127.0.0.1:48732?token=${token}`]) expect(parseGeneralImagePairing(bad)).toBeNull();
  });
  it('does no request at construction and authenticates a metadata-only status request', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'unavailable', provider: 'gemini', model: 'configured', providerReady: false, imageService: null })));
    vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(uri);
    expect(fetcher).not.toHaveBeenCalled();
    expect((await client.status(new AbortController().signal)).runtime).toBe('unavailable');
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:48732/v1/status');
    expect(options.body).toBeNull(); expect(options.redirect).toBe('error'); expect(options.credentials).toBe('omit');
    expect(options.headers).toEqual({ Authorization: `Bearer ${token}` });
  });
  it('rejects malformed wire responses before returning to the controller', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"kind":"shell","command":"bad"}')));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toThrow('invalid response');
  });
  it.each(['general-image-v1', 'general-image-v2', 'general-image-v3', 'general-image-v4'])('refuses %s pairing responses with an explicit update requirement', async (version) => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version, workerId: 'worker' }))));
    await expect(createGeneralImageWorkerClient(uri).status(new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageWorkerUpdateRequiredError);
  });
});
