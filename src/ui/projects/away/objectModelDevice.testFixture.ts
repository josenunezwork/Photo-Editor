import { MessageChannel } from 'node:worker_threads';
import { vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';

type Handler = (event: MessageEvent) => void;

let loading: Promise<Handler> | null = null;
/** The newest worker's queue: the module's load and every message handed to it. */
let handled: Promise<unknown> = Promise.resolve();
/** The worker's module, loaded once per test file; its message handler is taken off this page's scope. */
const loadWorker = () => loading ??= (async () => {
  await import('@/ui/canvas/segmentation-lazy/objectSegmentation.worker');
  const scope = globalThis as unknown as { onmessage: Handler | null };
  const handler = scope.onmessage!;
  scope.onmessage = null;
  return handler;
})();

/**
 * A device for the look model's tests: the real page client and the real model worker, run on this thread, with only
 * the network and the browser's cache faked. `modelRequests` is every request that left for the model file.
 */
export function objectModelDevice({ cached = false }: { readonly cached?: boolean } = {}) {
  const state = { cached };
  const requests: { readonly signal: AbortSignal | undefined; readonly answer: (response: Response) => void }[] = [];
  const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    if (String(url) !== SALIENT_OBJECT_MODEL.url) return Promise.reject(new Error(`No network in this test: ${String(url)}`));
    return new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? undefined;
      signal?.addEventListener('abort', () => reject(signal.reason));
      requests.push({ signal, answer: resolve });
    });
  });
  const held = async (url: unknown) => state.cached && url === SALIENT_OBJECT_MODEL.url ? new Response(new Uint8Array(64)) : undefined;
  const cache = { match: held, put: async () => { state.cached = true; }, delete: async () => { state.cached = false; return true; } };
  const running: ModelWorker[] = [];
  class ModelWorker extends EventTarget {
    onmessage: Handler | null = null;
    private queue: Promise<unknown>;
    constructor() {
      super();
      running.push(this);
      // One module stands in for every worker, so a new one starts from a worker's own defaults.
      this.queue = loadWorker().then(handle => {
        handle({ data: { kind: 'dispose' } } as MessageEvent);
        handle({ data: { kind: 'download-choice', allowed: false } } as MessageEvent);
      });
      handled = this.queue;
    }
    postMessage(data: unknown) { handled = this.queue = this.queue.then(loadWorker).then(handle => handle({ data } as MessageEvent)); }
    terminate() { running.splice(running.indexOf(this), 1); }
  }
  vi.stubGlobal('Worker', ModelWorker);
  vi.stubGlobal('MessageChannel', MessageChannel);
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('caches', { match: held, open: async () => cache });
  vi.stubGlobal('postMessage', (data: unknown) => { running.at(-1)?.onmessage?.({ data } as MessageEvent); });
  return { state, requests, modelRequests: () => requests.length };
}

/** Ends the page's model worker, so the next test starts its own. */
export async function closeObjectModelDevice(): Promise<void> {
  const { pageObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
  pageObjectSegmentation().close();
  window.dispatchEvent(new Event('pagehide'));
  // The worker's module writes to `self`, so nothing may still load or answer once the page is gone. This comes last:
  // asking for the page's client above starts a worker when the test had none.
  await Promise.allSettled([loading, handled]);
}

/** A near-black product on dark checked cloth: no plain-background route can answer it, so it asks for the model. */
export function photoThatNeedsTheModel(): Pick<LocalMethodSource, 'width' | 'height' | 'rgba'> {
  const width = 400, height = 320, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
    const inside = (x - 200) ** 2 / 90 ** 2 + (y - 160) ** 2 / 110 ** 2 <= 1;
    rgba.set(inside ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}

/** A studio photo: a smooth vignette backdrop and a product two levels above the tone it sits on. */
export function faintProductOnVignette(): Pick<LocalMethodSource, 'width' | 'height' | 'rgba'> {
  const width = 320, height = 320, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fall = 1 - 0.5 * Math.hypot((x - 160) / 160, (y - 160) / 160) ** 2;
    const lift = x >= 110 && x < 210 && y >= 90 && y < 240 ? 2 : 0;
    rgba.set([130 * fall + lift, 150 * fall + lift, 200 * fall + lift, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}
