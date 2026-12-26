// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import type { PromptMaskMath } from './promptSegmentationMath';
import type { PromptSegmentationReply, PromptSegmentationRequest } from './promptSegmentationProtocol';

// The real client talks to the real worker module and the real runtime; only LiteRT, the model bytes and the mask
// rules are stand-ins, so these tests count encodes and decodes on the path the product runs.

const counts = { compiles: 0, encodes: 0, decodes: 0, downloads: 0 };
const control = { webgpu: true, zoom: false };

vi.mock('./promptSegmentationRuntime', async importOriginal => {
  const real = await importOriginal<typeof import('./promptSegmentationRuntime')>();
  const t = PROMPT_OBJECT_MODEL.tensors;
  const tensor = () => ({ data: async () => new Float32Array(1), delete() {} });
  const module = {
    loadLiteRt: async () => undefined,
    isWebGPUSupported: () => control.webgpu,
    loadAndCompile: async (bytes: Uint8Array) => {
      if (bytes[0] === 1) {
        counts.compiles++;
        return { isFullyAccelerated: true, delete() {}, getInputDetails: () => [{ shape: t.encoderInput }], getOutputDetails: () => [{ shape: t.imageEmbedding }, { shape: t.highResFeature1 }, { shape: t.highResFeature0 }], run: async () => { counts.encodes++; return [tensor(), tensor(), tensor()]; } };
      }
      return {
        isFullyAccelerated: true, delete() {}, getInputDetails: () => [{ shape: t.imageEmbedding }, { shape: t.sparsePrompt }, { shape: t.highResFeature1 }, { shape: t.highResFeature0 }], getOutputDetails: () => [],
        run: async () => { counts.decodes++; await new Promise(resolve => setTimeout(resolve, 5)); return [{ data: async () => new Float32Array(3 * 256 * 256), delete() {} }, { data: async () => new Float32Array(3), delete() {} }]; },
      };
    },
    Tensor: class { delete() {} },
  };
  const math: PromptMaskMath = {
    parseConstants: bytes => bytes,
    sparsePrompt: () => new Float32Array(512),
    strokePoints: path => [...path],
    clickFollowUp: () => null,
    clickSeeds: () => [],
    resolve: (_mode, _decodes, width, height) => new Uint8Array(width * height).fill(255),
    zoomPlan: mode => (control.zoom && mode === 'click' ? [{ window: { x0: 0.5, y0: 0, x1: 1, y1: 1 }, prompts: [[{ x: 30, y: 10 }]] }] : []),
    resolveZoom: () => null,
  };
  class PromptSegmentationRuntime extends real.PromptSegmentationRuntime {
    constructor(options: ConstructorParameters<typeof real.PromptSegmentationRuntime>[0] = {}) {
      super({
        ...options, loadModule: async () => module, math,
        loadModelFiles: async ({ onProgress }) => {
          counts.downloads++;
          for (const loaded of [0, 40, 100]) onProgress?.({ loaded, total: 100 });
          return { encoder: new Uint8Array([1]), decoder: new Uint8Array([2]), promptConst: new Uint8Array(4) };
        },
      });
    }
    override isCached() { return Promise.resolve(counts.downloads > 0); }
  }
  return { ...real, PromptSegmentationRuntime };
});

/** Wires a client-side worker handle to the worker module's `self`, with structured copies both ways. */
async function connectedClient() {
  const sent: PromptSegmentationRequest[] = [];
  const handle = {
    onmessage: null as ((event: MessageEvent<PromptSegmentationReply>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    onmessageerror: null,
    terminate: vi.fn(),
    // `structuredClone` with the transfer list detaches moved buffers exactly as a real worker post does.
    postMessage: (message: PromptSegmentationRequest, transfer: Transferable[] = []) => {
      sent.push(message);
      const data = structuredClone(message, { transfer });
      setTimeout(() => workerSelf.onmessage?.({ data } as MessageEvent));
    },
  };
  const workerSelf = {
    location: new URL('http://localhost/'),
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (reply: PromptSegmentationReply) => { setTimeout(() => handle.onmessage?.({ data: structuredClone(reply) } as MessageEvent<PromptSegmentationReply>)); },
  };
  vi.stubGlobal('self', workerSelf);
  await import('./promptSegmentation.worker');
  const { PromptSegmentationClient } = await import('./promptSegmentationClient');
  const createWorker = vi.fn(() => handle);
  const client = new PromptSegmentationClient(createWorker as never, () => 'http://localhost/litert-wasm/');
  return { client, createWorker, handle, sent };
}

const frame = () => ({ width: 4, height: 2, rgba: new Uint8Array(32).fill(90) });
const output = { width: 40, height: 20 };

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.unstubAllGlobals(); vi.resetModules();
  Object.assign(counts, { compiles: 0, encodes: 0, decodes: 0, downloads: 0 }); control.webgpu = true; control.zoom = false;
});

describe('the object selector client', () => {
  it('starts no worker and fetches nothing when imported or created', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const Worker = vi.fn(); vi.stubGlobal('Worker', Worker);
    const { promptSegmentationClient } = await import('./promptSegmentationClient');
    promptSegmentationClient();
    await promptSegmentationClient().release();
    expect(Worker).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('downloads with progress, then encodes a photo once across a click and a stroke', async () => {
    const { client, createWorker } = await connectedClient();
    expect(await client.isCached()).toBe(false);
    const progress: number[] = [];
    const click = await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, onProgress: p => progress.push(p.loaded) });
    expect(click.ok && click.value.alpha.length).toBe(800);
    const stroke = await client.select({ sampleKey: 'photo-a', frame: () => { throw new Error('must not be read again'); }, points: [{ x: 1, y: 1 }, { x: 9, y: 9 }], mode: 'stroke', output });
    expect(stroke.ok && stroke.value.decodes).toBe(2);
    expect(progress).toEqual([0, 40, 100]);
    expect(counts).toEqual({ compiles: 1, encodes: 1, decodes: 3, downloads: 1 });
    expect(createWorker).toHaveBeenCalledOnce();
    expect(await client.isCached()).toBe(true);
  });

  it('tells the worker it may download only while the person’s yes is on record', async () => {
    const { client, sent } = await connectedClient();
    const { rememberPromptObjectModelYes, withdrawPromptObjectModelYes } = await import('@/lib/segmentation/promptObjectModelChoice');
    const ask = async () => { await client.prepare(); await client.encode({ sampleKey: 'photo-a', frame: frame() }); return sent.splice(0).map(message => 'download' in message); };
    expect(await ask()).toEqual([false, false]);
    rememberPromptObjectModelYes();
    expect(await ask()).toEqual([true, true]);
    withdrawPromptObjectModelYes();
    expect(await ask()).toEqual([false, false]);
  });

  it('reads the larger photo through the page only when a zoom window is encoded, once per photo', async () => {
    const { client, sent } = await connectedClient();
    const source = vi.fn((maxEdge: number) => ({ width: 8, height: 4, rgba: new Uint8Array(128).fill(maxEdge > 1024 ? 70 : 0) }));
    expect((await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, source })).ok).toBe(true);
    expect(source).not.toHaveBeenCalled();
    control.zoom = true;
    expect((await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, source })).ok).toBe(true);
    expect((await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 6, y: 5 }], mode: 'click', output, source })).ok).toBe(true);
    expect(source.mock.calls).toEqual([[3072]]);
    expect(sent.filter(message => message.kind === 'source').map(message => message.kind === 'source' && message.frame?.width)).toEqual([8]);
    // A reader that throws answers null: the click still gets its mask from the encoded frame.
    const failing = vi.fn(() => { throw new Error('no pixels'); });
    expect((await client.select({ sampleKey: 'photo-b', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, source: failing })).ok).toBe(true);
    expect(failing).toHaveBeenCalledOnce();
    expect(counts.encodes).toBe(4);
  });

  it('moves an owned whole-buffer frame to the worker and copies anything else', async () => {
    const { client } = await connectedClient();
    const owned = frame();
    expect((await client.select({ sampleKey: 'a', frame: () => owned, frameOwned: true, points: [{ x: 5, y: 5 }], mode: 'click', output })).ok).toBe(true);
    expect(owned.rgba.buffer.byteLength).toBe(0);
    // Not declared owned: the caller still reads it, so it is copied.
    const shared = frame();
    expect((await client.select({ sampleKey: 'b', frame: () => shared, points: [{ x: 5, y: 5 }], mode: 'click', output })).ok).toBe(true);
    expect(shared.rgba.buffer.byteLength).toBe(32);
    // Declared owned but a view into a larger buffer: copied, the rest of the buffer is not ours to move.
    const backing = new Uint8Array(64).fill(90);
    const view = { width: 4, height: 2, rgba: backing.subarray(8, 40) };
    expect((await client.select({ sampleKey: 'c', frame: () => view, frameOwned: true, points: [{ x: 5, y: 5 }], mode: 'click', output })).ok).toBe(true);
    expect(backing.buffer.byteLength).toBe(64);
  });

  it('moves a zoom source read to the worker only when it is a whole buffer', async () => {
    const { client } = await connectedClient();
    control.zoom = true;
    const read = { width: 8, height: 4, rgba: new Uint8Array(128).fill(70) };
    expect((await client.select({ sampleKey: 'a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, source: () => read })).ok).toBe(true);
    expect(read.rgba.buffer.byteLength).toBe(0);
    const backing = new Uint8Array(256).fill(70);
    const partial = { width: 8, height: 4, rgba: backing.subarray(16, 144) };
    expect((await client.select({ sampleKey: 'b', frame, points: [{ x: 5, y: 5 }], mode: 'click', output, source: () => partial })).ok).toBe(true);
    expect(backing.buffer.byteLength).toBe(256);
  });

  it('cancels one request without stopping the worker or losing the encoded photo', async () => {
    const { client, handle, sent } = await connectedClient();
    expect((await client.encode({ sampleKey: 'photo-a', frame: frame() })).ok).toBe(true);
    const controller = new AbortController();
    const cancelled = client.decode({ sampleKey: 'photo-a', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }], mode: 'stroke', output, signal: controller.signal });
    setTimeout(() => controller.abort(), 2);
    expect(await cancelled).toEqual({ ok: false, reason: 'cancelled' });
    expect(sent.some(message => message.kind === 'cancel')).toBe(true);
    const next = await client.decode({ sampleKey: 'photo-a', points: [{ x: 1, y: 1 }], mode: 'click', output });
    expect(next.ok).toBe(true);
    expect(handle.terminate).not.toHaveBeenCalled();
    expect(counts.compiles).toBe(1);
    expect(counts.encodes).toBe(1);
    // The cancelled stroke stopped between decodes: fewer than its three, plus the click.
    expect(counts.decodes).toBeLessThan(4);
  });

  it('returns typed reasons instead of throwing', async () => {
    control.webgpu = false;
    const { client } = await connectedClient();
    expect(await client.prepare()).toEqual({ ok: false, reason: 'cpu-only' });
    expect(await client.decode({ sampleKey: 'photo-a', points: [{ x: 1, y: 1 }], mode: 'click', output })).toEqual({ ok: false, reason: 'not-encoded' });
    expect(await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 1, y: 1 }], mode: 'click', output })).toEqual({ ok: false, reason: 'cpu-only' });
    expect(counts.downloads).toBe(0);
  });

  it('answers failed, not offline, when the worker could not start for another reason (a 404, a damaged file)', async () => {
    const { client, handle } = await connectedClient();
    const { modelStartError } = await import('@/lib/segmentation/modelStart');
    const pending = client.prepare();
    handle.onerror?.(new ErrorEvent('error', { message: modelStartError('failed', 'Failed to fetch dynamically imported module (HTTP 404)').message }));
    expect(await pending).toEqual({ ok: false, reason: 'failed' });
  });

  it('answers offline when the worker could not start offline, and starts a fresh worker for the next call', async () => {
    const { client, handle, createWorker } = await connectedClient();
    const { modelStartError } = await import('@/lib/segmentation/modelStart');
    const pending = client.prepare();
    handle.onerror?.(new ErrorEvent('error', { message: modelStartError('offline', 'Failed to fetch dynamically imported module').message }));
    expect(await pending).toEqual({ ok: false, reason: 'offline' });
    expect(handle.terminate).toHaveBeenCalledOnce();
    await client.isCached();
    expect(createWorker).toHaveBeenCalledTimes(2);
  });

  it('fails pending calls and starts a fresh worker after a worker crash', async () => {
    const { client, handle, createWorker } = await connectedClient();
    const pending = client.prepare();
    handle.onerror?.({} as ErrorEvent);
    expect(await pending).toEqual({ ok: false, reason: 'failed' });
    expect(handle.terminate).toHaveBeenCalledOnce();
    await client.isCached();
    expect(createWorker).toHaveBeenCalledTimes(2);
  });

  it('retires an idle worker after 180 s and transparently restarts on the next select', async () => {
    vi.useFakeTimers();
    const { PromptSegmentationClient, PROMPT_SEGMENTATION_IDLE_MS } = await import('./promptSegmentationClient');
    const workers: Array<{
      onmessage: ((event: MessageEvent<PromptSegmentationReply>) => void) | null;
      onerror: ((event: ErrorEvent) => void) | null;
      onmessageerror: ((event: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
      encodedKey: string | null;
    }> = [];
    const createWorker = vi.fn(() => {
      const w = {
        onmessage: null as ((event: MessageEvent<PromptSegmentationReply>) => void) | null,
        onerror: null as ((event: ErrorEvent) => void) | null,
        onmessageerror: null as ((event: MessageEvent) => void) | null,
        encodedKey: null as string | null,
        terminate: vi.fn(),
        postMessage: vi.fn((req: PromptSegmentationRequest) => {
          if (req.kind === 'encode') {
            w.encodedKey = req.sampleKey;
            queueMicrotask(() => w.onmessage?.({ data: { id: req.id, kind: 'encoded', sampleKey: req.sampleKey, encodeMs: 12, reused: false } } as MessageEvent<PromptSegmentationReply>));
          } else if (req.kind === 'decode') {
            queueMicrotask(() => {
              if (w.encodedKey !== req.sampleKey) {
                w.onmessage?.({ data: { id: req.id, kind: 'unavailable', reason: 'not-encoded' } } as MessageEvent<PromptSegmentationReply>);
              } else {
                w.onmessage?.({ data: { id: req.id, kind: 'mask', mask: { width: req.output.width, height: req.output.height, alpha: new Uint8Array(req.output.width * req.output.height).fill(255), decodes: 1, decodeMs: 5 } } } as MessageEvent<PromptSegmentationReply>);
              }
            });
          }
        }),
      };
      workers.push(w);
      return w;
    });
    const client = new PromptSegmentationClient(createWorker, () => 'http://localhost/litert-wasm/');

    const first = await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output });
    expect(first.ok && first.value.alpha.length).toBe(800);
    expect(createWorker).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(PROMPT_SEGMENTATION_IDLE_MS - 1);
    expect(workers[0]!.terminate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();

    // Next select transparently spawns a fresh worker, re-encodes, and returns the identical mask.
    const second = await client.select({ sampleKey: 'photo-a', frame, points: [{ x: 5, y: 5 }], mode: 'click', output });
    expect(second.ok && second.value.alpha).toEqual(first.ok ? first.value.alpha : null);
    expect(createWorker).toHaveBeenCalledTimes(2);
    client.dispose();
  });

  it('blocks retirement while a call is in flight and retires idle workers after 15 s hidden or on pagehide', async () => {
    vi.useFakeTimers();
    const {
      PromptSegmentationClient,
      PROMPT_SEGMENTATION_IDLE_MS,
      PROMPT_SEGMENTATION_HIDDEN_IDLE_MS,
    } = await import('./promptSegmentationClient');
    const workers: Array<{
      onmessage: ((event: MessageEvent<PromptSegmentationReply>) => void) | null;
      onerror: ((event: ErrorEvent) => void) | null;
      onmessageerror: ((event: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    }> = [];
    const client = new PromptSegmentationClient(() => {
      const w = {
        onmessage: null as ((event: MessageEvent<PromptSegmentationReply>) => void) | null,
        onerror: null as ((event: ErrorEvent) => void) | null,
        onmessageerror: null as ((event: MessageEvent) => void) | null,
        postMessage: vi.fn(),
        terminate: vi.fn(),
      };
      workers.push(w);
      return w;
    }, () => 'http://localhost/litert-wasm/');

    // Active call blocks idle, hidden, and pagehide retirement.
    const pending = client.prepare();
    const first = workers[0]!;
    const req = first.postMessage.mock.calls[0]![0] as { id: number };
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(PROMPT_SEGMENTATION_IDLE_MS * 2);
    window.dispatchEvent(new Event('pagehide'));
    expect(first.terminate).not.toHaveBeenCalled();

    // Once the call settles while hidden, the 15 s hidden timer retires it (and returning to visible cancels it).
    first.onmessage!({ data: { id: req.id, kind: 'ready' } } as MessageEvent<PromptSegmentationReply>);
    await expect(pending).resolves.toEqual({ ok: true, value: undefined });
    vi.advanceTimersByTime(PROMPT_SEGMENTATION_HIDDEN_IDLE_MS - 1000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(PROMPT_SEGMENTATION_HIDDEN_IDLE_MS);
    expect(first.terminate).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(PROMPT_SEGMENTATION_HIDDEN_IDLE_MS);
    expect(first.terminate).toHaveBeenCalledOnce();

    // Restart while visible, settle, then pagehide terminates immediately.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    const secondCall = client.prepare();
    const second = workers[1]!;
    second.onmessage!({ data: { id: (second.postMessage.mock.calls[0]![0] as { id: number }).id, kind: 'ready' } } as MessageEvent<PromptSegmentationReply>);
    await expect(secondCall).resolves.toEqual({ ok: true, value: undefined });
    window.dispatchEvent(new Event('pagehide'));
    expect(second.terminate).toHaveBeenCalledOnce();
  });

  it('caches and deduplicates concurrent things() calls across callers and notifies subscribers', async () => {
    const { PromptSegmentationClient } = await import('./promptSegmentationClient');
    const posted: PromptSegmentationRequest[] = [];
    const worker = {
      onmessage: null as ((event: MessageEvent<PromptSegmentationReply>) => void) | null,
      onerror: null as ((event: ErrorEvent) => void) | null,
      onmessageerror: null as ((event: MessageEvent) => void) | null,
      postMessage: vi.fn((req: PromptSegmentationRequest) => { posted.push(req); }),
      terminate: vi.fn(),
    };
    const client = new PromptSegmentationClient(() => worker, () => 'http://localhost/litert-wasm/');
    const seen: string[] = [];
    const unsubscribe = client.subscribeThings((key) => seen.push(key));

    const ac1 = new AbortController();
    const p1 = client.things({ sampleKey: 'photo-1', words: [], signal: ac1.signal });
    const p2 = client.things({ sampleKey: 'photo-1', words: [] });
    // Only one worker request is sent for both concurrent callers.
    expect(posted.filter((r) => r.kind === 'things')).toHaveLength(1);

    // Aborting one caller does not cancel the shared worker request while the other still waits.
    ac1.abort();
    await expect(p1).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(posted.some((r) => r.kind === 'cancel')).toBe(false);

    const found = { width: 16, height: 16, things: [] };
    const req = posted[0]! as { id: number };
    worker.onmessage!({ data: { id: req.id, kind: 'things', found } } as unknown as MessageEvent<PromptSegmentationReply>);
    await expect(p2).resolves.toEqual({ ok: true, value: found });
    expect(client.cachedThings('photo-1')).toBe(found);
    expect(seen).toEqual(['photo-1']);

    // Subsequent call hits cache without messaging the worker again.
    await expect(client.things({ sampleKey: 'photo-1', words: [] })).resolves.toEqual({ ok: true, value: found });
    expect(posted.filter((r) => r.kind === 'things')).toHaveLength(1);
    unsubscribe();
  });
});
