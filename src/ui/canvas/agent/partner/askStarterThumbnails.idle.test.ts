import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { ASK_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';

import {
  encodeAskStarterThumbnailUrlOffThread,
  renderAskStarterThumbnailsBatchV1,
  waitForAskThumbnailIdle,
} from './askStarterThumbnails';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubIdleCallback() {
  vi.stubGlobal('requestIdleCallback', vi.fn((callback: () => void) => setTimeout(callback, 0) as unknown as number));
  vi.stubGlobal('cancelIdleCallback', vi.fn((handle: number) => clearTimeout(handle)));
}

function makeInput(signal: AbortSignal, createSampler: () => null) {
  return {
    source: {
      document: createBlankDocument(400, 300),
      contentKey: 'k',
      renderer: {
        createDraftThumbnailSampler: createSampler,
        getSourceRevision: () => 1,
        resources: { getTexture: () => ({}), getMaskGeneration: () => 0 },
      },
    },
    starters: ASK_STARTERS.slice(0, 2),
    signal,
    encodePixels: () => 'data:image/test;',
    onLook: () => undefined,
  } as unknown as Parameters<typeof renderAskStarterThumbnailsBatchV1>[0];
}

describe('Ask look thumbnails wait for idle after edits', () => {
  it('a burst of five edits renders once, after the last one', async () => {
    vi.useFakeTimers();
    stubIdleCallback();
    const createSampler = vi.fn(() => null);
    const controllers: AbortController[] = [];
    const runs: Promise<void>[] = [];
    for (let edit = 0; edit < 5; edit += 1) {
      controllers.at(-1)?.abort();
      const controller = new AbortController();
      controllers.push(controller);
      runs.push(renderAskStarterThumbnailsBatchV1(makeInput(controller.signal, createSampler)));
      await vi.advanceTimersByTimeAsync(40);
    }
    // Nothing has started while edits keep arriving.
    expect(createSampler).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all(runs);
    // The final edit's batch is the only one that reached the renderer.
    expect(createSampler).toHaveBeenCalledTimes(1);
  });

  it('still renders once after the final edit (never stale)', async () => {
    vi.useFakeTimers();
    stubIdleCallback();
    const waited = waitForAskThumbnailIdle(new AbortController().signal);
    let settled = false;
    void waited.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(await waited).toBe(true);
  });

  it('abort during the wait resolves false and cancels the idle request', async () => {
    vi.useFakeTimers();
    stubIdleCallback();
    const controller = new AbortController();
    const waited = waitForAskThumbnailIdle(controller.signal);
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    expect(await waited).toBe(false);
  });
});

describe('Ask look thumbnail encode runs in a worker', () => {
  it('posts the pixels to the worker with a transferred buffer and returns its data URL', async () => {
    const posted: Array<{ message: { id: number; opaque: boolean; width: number }; transfer: unknown[] }> = [];
    class FakeWorker {
      onmessage: ((event: { data: { id: number; url: string | null } }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(message: { id: number; opaque: boolean; width: number }, transfer: unknown[]) {
        posted.push({ message, transfer });
        queueMicrotask(() => this.onmessage?.({ data: { id: message.id, url: `data:image/jpeg;worker=${message.opaque}` } }));
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    const data = new Uint8Array(2 * 2 * 4).fill(255);
    const url = await encodeAskStarterThumbnailUrlOffThread({ width: 2, height: 2, data } as never);
    expect(url).toBe('data:image/jpeg;worker=true');
    expect(posted).toHaveLength(1);
    expect(posted[0]!.transfer).toHaveLength(1);
    const alpha = new Uint8Array(2 * 2 * 4).fill(255);
    alpha[3] = 10;
    expect(await encodeAskStarterThumbnailUrlOffThread({ width: 2, height: 2, data: alpha } as never)).toBe('data:image/jpeg;worker=false');
  });
});
