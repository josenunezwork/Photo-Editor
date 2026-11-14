import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { parseGeneralImagePhotoWarmupRequest, parseGeneralImagePhotoWarmupResult } from './photoWarmup';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AQID/w==' };
const body = { version: GENERAL_IMAGE_PROTOCOL, source };
const result = { version: GENERAL_IMAGE_PROTOCOL, ready: true, sourceSha256: createHash('sha256').update(Buffer.from([1, 2, 3, 255])).digest('hex'), width: 1, height: 1 };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('selected-photo warmup', () => {
  it('accepts one exact source and rejects extra authority or malformed bytes', () => {
    expect(parseGeneralImagePhotoWarmupRequest(body)).toEqual(body);
    for (const value of [{ ...body, taskId: 'task' }, { ...body, source: { ...source, role: 'mask' } }, { ...body, source: { ...source, width: 2 } }]) expect(parseGeneralImagePhotoWarmupRequest(value)).toBeNull();
    expect(parseGeneralImagePhotoWarmupResult(result, source)).toEqual(result);
    for (const value of [{ ...result, ready: false }, { ...result, width: 2 }, { ...result, sourceSha256: 'bad' }, { ...result, regions: [] }]) expect(parseGeneralImagePhotoWarmupResult(value, source)).toBeNull();
  });
  it('sends only on explicit invocation through the paired local transport', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(result))); vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await client.prewarmPhoto!(source, new AbortController().signal)).toEqual(result);
    expect(fetcher.mock.calls[0]).toMatchObject(['http://127.0.0.1:48732/v1/sam/prewarm', { method: 'POST', body: JSON.stringify(body), redirect: 'error', credentials: 'omit' }]);
    await expect(client.prewarmPhoto!({ ...source, role: 'reference' }, new AbortController().signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ ...result, sourceSha256: 'a'.repeat(64) })));
    await expect(client.prewarmPhoto!(source, new AbortController().signal)).rejects.toThrow('different photo');
  });
});
