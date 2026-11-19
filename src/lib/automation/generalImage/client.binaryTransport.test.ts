import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerTransport } from './client';
import { decodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_RASTERS_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from './binaryTransport';
import { digestGeneralImagePixels } from './pixelDigest';
import { encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_LIMITS } from './types';
import { GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE, GeneralImageUnsentModelRequestError } from './errors';

vi.mock('./pixelPreparationClient', async () => {
  const { preparePixels } = await import('./pixelPreparation');
  return { canPreparePixelsInWorker: () => true, preparePixelsInWorker: preparePixels };
});
afterEach(() => vi.unstubAllGlobals());
const uri = `http://127.0.0.1:48732/#${'a'.repeat(64)}`;
describe('negotiated raster transport', () => {
  it('keeps old workers on their unchanged JSON wire', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}')); vi.stubGlobal('fetch', fetcher);
    const transport = createGeneralImageWorkerTransport(uri);
    await transport.request('status', null, new AbortController().signal);
    const body = { source: encodeGeneralImagePixels(1, 1, new Uint8Array([200, 100, 37, 1])) };
    await transport.request('experiment', body, new AbortController().signal);
    expect(fetcher.mock.calls[1]![1]!.body).toBe(JSON.stringify(body));
  });
  it('reuses an acknowledged returned raster as the next working source', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const pixels = encodeGeneralImagePixels(512, 512, new Uint8Array(512 * 512 * 4).fill(17))!;
    const id = await digestGeneralImagePixels(pixels);
    const cache = new ImagePacketCache(); cache.set(id, pixels.rgbaBase64);
    const sizes: number[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (!init.body) return new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION, [IMAGE_PACKET_RASTERS_HEADER]: id } });
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer()); sizes.push(bytes.length);
      expect(await decodeImagePacket(bytes, cache)).toEqual({ source: pixels });
      return new Response('{}');
    });
    const transport = createGeneralImageWorkerTransport(uri), signal = new AbortController().signal;
    const status = transport.statusRequest(signal);
    await status.read('raster-fixture-v1'); status.close();
    await transport.request('experiment', { source: pixels }, signal);
    expect(sizes[0]).toBeLessThan(1024);
  });
  it('keeps the original sharing and allowance snapshot when a missing raster is retried', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array([200, 100, 37, 1]))!;
    const id = await digestGeneralImagePixels(pixels);
    const body = { source: pixels, shareEvidence: false, maxCostMicros: 0 };
    let attempts = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (!init.body) return new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION, [IMAGE_PACKET_RASTERS_HEADER]: id } });
      if (++attempts === 1) {
        body.shareEvidence = true; body.maxCostMicros = 999;
        return new Response(JSON.stringify({ code: 'image-cache-miss' }), { status: 409 });
      }
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer());
      expect(await decodeImagePacket(bytes, new ImagePacketCache())).toEqual({ source: pixels, shareEvidence: false, maxCostMicros: 0 });
      return new Response('{}');
    });
    const transport = createGeneralImageWorkerTransport(uri), signal = new AbortController().signal;
    await transport.request('status', null, signal);
    await transport.request('experiment', body, signal);
    expect(attempts).toBe(2);
  });
  it('uses acknowledged references and retries a missing cache exactly once before dispatch', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const cache = new ImagePacketCache(); const sent: number[] = []; const received: unknown[] = [];
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      if (!init.body) return new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION } });
      expect((init.headers as Record<string, string>)['Content-Type']).toBe(IMAGE_PACKET_TYPE);
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer()); sent.push(bytes.length);
      try { received.push(await decodeImagePacket(bytes, cache)); return new Response('{}'); }
      catch { return new Response(JSON.stringify({ code: 'image-cache-miss' }), { status: 409 }); }
    }); vi.stubGlobal('fetch', fetcher);
    const transport = createGeneralImageWorkerTransport(uri), signal = new AbortController().signal;
    const body = { taskId: 'task', source: encodeGeneralImagePixels(512, 512, new Uint8Array(512 * 512 * 4)) };
    await transport.request('status', null, signal);
    await transport.request('experiment', body, signal);
    await transport.request('experiment', body, signal);
    expect(sent[1]).toBeLessThan(sent[0]! / 5);
    cache.clear(); await transport.request('experiment', body, signal);
    expect(sent).toHaveLength(4); expect(sent[2]).toBe(sent[1]); expect(sent[3]).toBe(sent[0]);
    expect(received).toEqual([body, body, body]);
  });
  it('treats a worker refusing the packet version as a local refusal, not a lost connection', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const onTransportFailure = vi.fn();
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => init.body
      ? new Response(JSON.stringify({ code: 'image-transport-mismatch' }), { status: 415 })
      : new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION } }));
    const transport = createGeneralImageWorkerTransport(uri, onTransportFailure), signal = new AbortController().signal;
    await transport.request('status', null, signal);
    const error = await transport.request('turn', { source: encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 4])) }, signal).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GeneralImageUnsentModelRequestError);
    expect(error).toMatchObject({ reason: 'transport-mismatch', message: GENERAL_IMAGE_TRANSPORT_MISMATCH_MESSAGE });
    expect(onTransportFailure).not.toHaveBeenCalled();
  });
  it('reports a network failure during the cache-miss retry as a transport failure', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const onTransportFailure = vi.fn();
    let posts = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (!init.body) return new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION } });
      if (++posts === 1) return new Response(JSON.stringify({ code: 'image-cache-miss' }), { status: 409 });
      throw new TypeError('Failed to fetch');
    });
    const transport = createGeneralImageWorkerTransport(uri, onTransportFailure), signal = new AbortController().signal;
    await transport.request('status', null, signal);
    const error = await transport.request('turn', { source: encodeGeneralImagePixels(1, 1, new Uint8Array([1, 2, 3, 4])) }, signal).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(GeneralImageUnsentModelRequestError);
    expect(posts).toBe(2);
    expect(onTransportFailure).toHaveBeenCalledOnce();
  });
  it('reuses cached rasters after 90 seconds without a 409 retry and stops referencing them after the task lifetime', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      const cache = new ImagePacketCache();
      const sent: number[] = [];
      let cacheMisses = 0;
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        if (!init.body) return new Response('{}', { headers: { [IMAGE_PACKET_HEADER]: IMAGE_PACKET_VERSION } });
        const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer());
        sent.push(bytes.length);
        try { await decodeImagePacket(bytes, cache); return new Response('{}'); }
        catch { cacheMisses += 1; return new Response(JSON.stringify({ code: 'image-cache-miss' }), { status: 409 }); }
      });
      const transport = createGeneralImageWorkerTransport(uri), signal = new AbortController().signal;
      const body = { taskId: 'task', source: encodeGeneralImagePixels(512, 512, new Uint8Array(512 * 512 * 4).fill(9)) };
      await transport.request('status', null, signal);
      await transport.request('experiment', body, signal);
      // After 90 s (longer than a slow model/image turn), the cached raster is reused with zero 409 retries.
      now.mockReturnValue(91_000);
      await transport.request('experiment', body, signal);
      expect(cacheMisses).toBe(0);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBeLessThan(sent[0]! / 5);
      // Past the task lifetime, client expiry matches worker expiry so it sends full bytes directly with zero 409.
      now.mockReturnValue(1_000 + GENERAL_IMAGE_LIMITS.taskTimeoutMs + 1);
      await transport.request('experiment', body, signal);
      expect(cacheMisses).toBe(0);
      expect(sent).toHaveLength(3);
      expect(sent[2]).toBe(sent[0]);
    } finally { now.mockRestore(); }
  });
});
