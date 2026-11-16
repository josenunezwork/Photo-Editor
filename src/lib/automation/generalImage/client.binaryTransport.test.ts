import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerTransport } from './client';
import { decodeImagePacket, ImagePacketCache, IMAGE_PACKET_HEADER, IMAGE_PACKET_TYPE, IMAGE_PACKET_VERSION } from './binaryTransport';
import { encodeGeneralImagePixels } from './pixels';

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
});
