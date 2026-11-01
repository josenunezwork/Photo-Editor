import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COLLECTION_DECODE_REVISION } from './collectionTypes';
import { createGeneralImageCollectionWorkerClient } from './collectionClient';

afterEach(() => vi.unstubAllGlobals());
describe('paired collection transport', () => {
  it('creates no request until explicit admission and keeps local source names out of the wire', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    const client = createGeneralImageCollectionWorkerClient(`http://127.0.0.1:48732#${'a'.repeat(64)}`);
    expect(fetcher).not.toHaveBeenCalled();
    const request = { version: GENERAL_IMAGE_PROTOCOL, collectionId: 'collection', manifestDigest: 'a'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', taskId: 'task', source: { id: 'source', name: 'PRIVATE_LOCAL_FILENAME.png', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' }, sourceIdentity: { originalSha256: 'b'.repeat(64), sourcePixelDigest: 'c'.repeat(64), width: 1, height: 1, encodedBytes: 4, decodeRevision: GENERAL_IMAGE_COLLECTION_DECODE_REVISION }, deadlineAt: 100 };
    await expect(client.admitItem(request, new AbortController().signal)).rejects.toThrow();
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:48732/v1/collection/item');
    expect(options.body).not.toContain('PRIVATE_LOCAL_FILENAME');
    expect(JSON.parse(options.body as string).source.name).toBe('Source');
    expect(options.credentials).toBe('omit');
    expect(options.redirect).toBe('error');
    expect(request.source.name).toBe('PRIVATE_LOCAL_FILENAME.png');
  });
});
