import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSam2Client } from './sam2Client';
import { SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, type Sam2Request } from '@/lib/segmentation/sam2Protocol';
const uri = `http://127.0.0.1:48732#${'a'.repeat(64)}`;
afterEach(() => vi.unstubAllGlobals());
describe('SAM paired transport boundary', () => {
  it('refuses default builds and non-exact recipients before any network request', () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    expect(() => createSam2Client(uri)).toThrow(); vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    for (const address of [uri.replace('127.0.0.1', 'localhost'), uri.replace('127.0.0.1', 'remote.example'), uri.replace('#', '/other#')]) expect(() => createSam2Client(address)).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('authenticates metadata only, omits cookies and refuses redirects', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: SAM2_VERSION, state: 'ready', modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps' })));
    vi.stubGlobal('fetch', fetcher); const client = createSam2Client(uri); expect(fetcher).not.toHaveBeenCalled();
    await client.status(new AbortController().signal);
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:48732/v1/sam/status', expect.objectContaining({ body: null, credentials: 'omit', redirect: 'error', cache: 'no-store' }));
  });
  it('cancels an oversized chunked response before reading the remainder', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true); const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(4097)); }, cancel: cancelled });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    await expect(createSam2Client(uri).status(new AbortController().signal)).rejects.toThrow('exceeds the limit');
    expect(cancelled).toHaveBeenCalledOnce();
  });
  it('rejects a valid mask attached to a different request', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const request: Sam2Request = { version: SAM2_VERSION, requestId: 'one', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[.5, .5]], background: [], box: null } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: SAM2_VERSION, requestId: 'other', sourceSha256: request.source.sha256, width: 1, height: 1, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', confidence: .9 }], elapsedMs: { encode: 1, decode: 1 } }))));
    await expect(createSam2Client(uri).segment(request, new AbortController().signal)).rejects.toThrow('invalid mask');
  });
});
