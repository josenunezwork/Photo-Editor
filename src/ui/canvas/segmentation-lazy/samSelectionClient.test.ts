import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSamSelectionClient } from './samSelectionClient';
import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, type SamSelectionRequest } from '@/lib/segmentation/samSelectionProtocol';
import { METHOD_SAM_VERSION, type MethodSamRequest } from '@/lib/automation/generalImage/methodSamProtocol';
const uri = `http://127.0.0.1:48732#${'a'.repeat(64)}`;
afterEach(() => vi.unstubAllGlobals());
describe('SAM paired transport boundary', () => {
  it('refuses default builds and non-exact recipients before any network request', () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    expect(() => createSamSelectionClient(uri)).toThrow(); vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    for (const address of [uri.replace('127.0.0.1', 'localhost'), uri.replace('127.0.0.1', 'remote.example'), uri.replace('#', '/other#')]) expect(() => createSamSelectionClient(address)).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('authenticates metadata only, omits cookies and refuses redirects', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: SAM_SELECTION_VERSION, state: 'ready', modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps' })));
    vi.stubGlobal('fetch', fetcher); const client = createSamSelectionClient(uri); expect(fetcher).not.toHaveBeenCalled();
    await client.status(new AbortController().signal);
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:48732/v1/sam/status', expect.objectContaining({ body: null, credentials: 'omit', redirect: 'error', cache: 'no-store' }));
  });
  it('cancels an oversized chunked response before reading the remainder', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true); const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(4097)); }, cancel: cancelled });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    await expect(createSamSelectionClient(uri).status(new AbortController().signal)).rejects.toThrow('exceeds the limit');
    expect(cancelled).toHaveBeenCalledOnce();
  });
  it('rejects a valid mask attached to a different request', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const request: SamSelectionRequest = { version: SAM_SELECTION_VERSION, requestId: 'one', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, prompts: { foreground: [[.5, .5]], background: [], box: null } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: SAM_SELECTION_VERSION, requestId: 'other', sourceSha256: request.source.sha256, width: 1, height: 1, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps', masks: [{ alpha8Base64: '/w==', score: .9, scoreKind: 'predicted-iou' }], elapsedMs: { encode: 1, decode: 1 } }))));
    await expect(createSamSelectionClient(uri).segment(request, new AbortController().signal)).rejects.toThrow('invalid mask');
  });
  it('reads a saved look’s answer with all the engine’s SAM runner says, and still refuses any other field', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const request: MethodSamRequest = { version: METHOD_SAM_VERSION, requestId: 'one', source: { width: 1, height: 1, rgbaBase64: 'AAAAAA==', sha256: 'a'.repeat(64) }, mode: 'text', text: 'person' };
    const reply = { version: METHOD_SAM_VERSION, requestId: 'one', sourceSha256: request.source.sha256, width: 1, height: 1, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps', mode: 'text', masks: [{ alpha8Base64: '/w==', score: 0.9, scoreKind: 'detector-confidence' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } };
    const ask = (extra: object) => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...reply, ...extra }))));
      return createSamSelectionClient(uri).segmentSubject(request, new AbortController().signal);
    };
    const union = { acceptedUnion: { alpha8Base64: '/w==', instances: 1, minScore: 0.9, areaFraction: 1 }, acceptedBoxes: [{ box: [[0, 0], [1, 1]], score: 0.9 }] };
    for (const said of [{}, { encoder: 'mps' }, { encoder: 'coreml-fp16', ...union }]) expect(await ask(said)).toEqual(reply);
    await expect(ask({ encoder: 'mps', note: 'x' })).rejects.toThrow('invalid subject mask');
  });
});
