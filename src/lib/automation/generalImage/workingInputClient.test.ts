import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageWorkerClient } from './client';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import type { GeneralImageWorkingActivationRequest } from './workingInputTypes';
const hash = 'a'.repeat(64);
const request: GeneralImageWorkingActivationRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 1, width: 1, height: 1, sourceSha256: hash, protectionMaskSha256: null, serviceContextDigest: hash, goal: 'Continue the current result', userDirections: [], requirements: [{ id: 'req-1', text: 'Preserve earlier edits' }], outputId: 'output', acceptedReviewId: 'review', selectionRevision: 3, scopeDigest: hash };
const receipt = { ...request, activationId: 'activation', candidatePixelDigest: hash, expiresAt: 1000 };
afterEach(() => vi.unstubAllGlobals());

describe('paired one-use current-input activation transport', () => {
  it('uses one closed authenticated loopback endpoint and returns only the exact bound activation', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(receipt)));
    vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    expect(await worker.activateWorkingInput!(request, new AbortController().signal)).toEqual(receipt);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:48732/v1/working-input/activate');
    expect(JSON.parse(options.body as string)).toEqual(request);
    expect(options.credentials).toBe('omit'); expect(options.redirect).toBe('error');
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('rejects a serialized activation for a different host selection or source without retry', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ ...receipt, selectionRevision: 2 })));
    vi.stubGlobal('fetch', fetcher);
    const worker = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`);
    await expect(worker.activateWorkingInput!(request, new AbortController().signal)).rejects.toThrow('invalid activation');
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
