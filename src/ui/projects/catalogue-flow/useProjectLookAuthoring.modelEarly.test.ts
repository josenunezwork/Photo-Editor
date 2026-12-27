// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { ObjectSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';
import { fetchLookObjectModelEarly, useProjectLookAuthoring } from './useProjectLookAuthoring';

// The look proposal on the project page (real `useCatalogueLookProposal` driving the real authoring hook) starts the
// object model's download when it starts choosing samples. The page worker is stood in by a real
// ObjectSegmentationRuntime fed the worker's own messages; the network is a counted fake.

// A small "model" whose hash the runtime accepts, so the integrity check runs without the real 176 MB file.
const MODEL_BYTES = 64;
vi.mock('@/lib/segmentation/salientObjectModel', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/segmentation/salientObjectModel')>();
  return { ...actual, SALIENT_OBJECT_MODEL: { ...actual.SALIENT_OBJECT_MODEL, byteLength: 64 } };
});
vi.mock('@/lib/automation/core/digest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return { ...actual, sha256Bytes: async () => SALIENT_OBJECT_MODEL.sha256 };
});

const mocks = vi.hoisted(() => ({
  saved: vi.fn(), thumbnails: vi.fn(), learnBrandMarks: vi.fn(),
  worker: null as { warm(message: { kind: 'warm'; download?: true } | { kind: 'warm-stop' }): Promise<boolean> } | null,
  earlyCalls: 0,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: mocks.saved, localThumbnailDataUrls: mocks.thumbnails,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));
// The page client posts these two messages to its worker, whose handler passes them to `ObjectSegmentationRuntime.warm`.
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => {
    mocks.earlyCalls++;
    void mocks.worker?.warm({ kind: 'warm', download: true });
    return () => { void mocks.worker?.warm({ kind: 'warm-stop' }); };
  },
}));

function fakeLiteRt() {
  const answer = () => ({
    run: vi.fn(async () => [{ data: async () => new Float32Array(1024 * 1024).fill(0.7), delete: () => undefined }]),
    delete: vi.fn(),
  });
  return {
    loadLiteRt: vi.fn(async () => undefined),
    isWebGPUSupported: () => false,
    loadAndCompile: vi.fn(async () => answer()),
    Tensor: class { delete() {} },
  };
}

/** A network that counts model requests and answers each one when the test says so. */
function network() {
  const requests: { signal: AbortSignal | undefined; answer: (response: Response) => void; fail: (error: unknown) => void }[] = [];
  const fetch = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const signal = init?.signal ?? undefined;
    signal?.addEventListener('abort', () => reject(signal.reason));
    requests.push({ signal, answer: resolve, fail: reject });
  }));
  return { fetch, requests };
}

function pageWorker(options: { cached?: boolean } = {}) {
  const net = network();
  const cache = {
    match: vi.fn(async () => options.cached ? new Response(new Uint8Array(MODEL_BYTES)) : undefined),
    put: vi.fn(async () => undefined), delete: vi.fn(async () => true),
  };
  const progress = vi.fn();
  const module = fakeLiteRt();
  const runtime = new ObjectSegmentationRuntime({ loadModule: async () => module as never, wasmUrl: 'litert-wasm/',
    caches: { open: vi.fn(async () => cache as unknown as Cache) }, fetch: net.fetch as unknown as typeof fetch, onDownloadProgress: progress });
  mocks.worker = runtime;
  return { runtime, net, cache, progress };
}

const photo = { width: 3, height: 2, rgba: new Uint8Array(24).fill(128) };
const projectOf = (count: number) => ({ id: 'shop', createdAt: 1, documents: Array.from({ length: count }, (_, i) => ({ id: `p${i}`, title: `Photo ${i}`,
  width: 4, height: 4, source: { kind: 'snapshot', tileDocumentId: `p${i}` } })) }) as unknown as LibraryProject;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  mocks.earlyCalls = 0;
  mocks.saved.mockResolvedValue({ methods: [] });
  // Sample choosing waits on the thumbnails; they stay unread, so choosing has not resolved during the checks.
  mocks.thumbnails.mockImplementation(() => new Promise(() => undefined));
  mocks.learnBrandMarks.mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.worker = null; });

describe('the look proposal fetches the object model before sample choosing resolves', () => {
  it('starts the one download at once, and trial 1 asking meanwhile joins it (one fetch)', async () => {
    const { runtime, net, cache, progress } = pageWorker();
    renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
    expect(mocks.earlyCalls).toBe(1);
    // Sample choosing is still reading thumbnails: the download started before it resolved.
    expect(mocks.thumbnails).toHaveBeenCalled();
    expect(net.fetch.mock.calls[0]![0]).toBe(SALIENT_OBJECT_MODEL.url);
    expect(net.fetch.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors' });

    // Trial 1's subject evidence asks while the download is in flight.
    const trial1 = runtime.segment(photo);
    await tick();
    net.requests[0]!.answer(new Response(new Uint8Array(MODEL_BYTES)));
    expect((await trial1).alpha.length).toBeGreaterThan(0);
    expect(net.fetch).toHaveBeenCalledTimes(1);
    expect(net.requests[0]!.signal?.aborted).toBe(false);
    // Same cache, same progress line (which always ends with null).
    expect(cache.put).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith({ loaded: 0, total: MODEL_BYTES });
    expect(progress).toHaveBeenLastCalledWith(null);
    await runtime.segment(photo);
    expect(net.fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches nothing when the model is already cached', async () => {
    const { runtime, net, cache } = pageWorker({ cached: true });
    renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await waitFor(() => expect(mocks.earlyCalls).toBe(1));
    await waitFor(() => expect(cache.match).toHaveBeenCalled());
    await runtime.segment(photo);
    expect(net.fetch).not.toHaveBeenCalled();
  });

  it('asks for nothing on a project with a saved Look, with fewer than 3 photos, or while the proposal is not shown', async () => {
    const { net } = pageWorker();
    mocks.saved.mockResolvedValue({ methods: [{ methodId: 'look' }] });
    const onAvailability = vi.fn();
    renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn(), onAvailability }));
    await waitFor(() => expect(onAvailability).toHaveBeenCalledWith(false));
    cleanup();

    mocks.saved.mockResolvedValue({ methods: [] });
    renderHook(() => useCatalogueLookProposal({ project: projectOf(2), onStarted: vi.fn(), onAvailability }));
    await waitFor(() => expect(onAvailability).toHaveBeenCalledWith(true));
    cleanup();

    // Availability still being read: the proposal is not shown yet.
    mocks.saved.mockImplementation(() => new Promise(() => undefined));
    renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await tick(); await tick();
    cleanup();

    // The dialog's sample picker (a host that waits for the person's Try) leaves the download to its first trial.
    renderHook(() => useProjectLookAuthoring({ project: projectOf(6), selectedIds: [], view: 'samples', setView: vi.fn(), setMessage: vi.fn(),
      rereadSaved: async () => ({ methods: [] }), onLookSaved: vi.fn() }));
    await tick(); await tick();

    // Every non-rejected photo already edited (even with a placeholder present and no saved looks):
    // reports onAvailability(false), hides the suggestion, and fetches nothing.
    mocks.saved.mockResolvedValue({ methods: [] });
    const allEditedAvailability = vi.fn();
    const allEdited = {
      ...projectOf(6),
      documents: [
        ...projectOf(6).documents.map(doc => ({
          ...doc, layerCount: 3,
          versions: [{ id: 'v1', tileDocumentId: `old-${doc.id}`, savedAt: 2, estimatedBytes: 1, revisionAtSave: 1, title: doc.title, width: doc.width, height: doc.height, layerCount: 1 }],
        })),
        { id: 'placeholder-1', title: 'Missing', width: 4, height: 4, source: { kind: 'placeholder' } },
      ],
    } as unknown as LibraryProject;
    const { result } = renderHook(() => useCatalogueLookProposal({ project: allEdited, onStarted: vi.fn(), onAvailability: allEditedAvailability }));
    await waitFor(() => expect(allEditedAvailability).toHaveBeenCalledWith(false));
    await tick(); await tick();
    expect(allEditedAvailability).not.toHaveBeenCalledWith(true);
    expect(result.current.availability).toBe('unavailable');
    cleanup();

    expect(mocks.earlyCalls).toBe(0);
    expect(net.fetch).not.toHaveBeenCalled();
  });
});

it('the early download starts alongside the runtime module load, not after it', async () => {
  const net = network();
  let release!: () => void;
  const module = fakeLiteRt();
  const runtime = new ObjectSegmentationRuntime({ loadModule: () => new Promise(resolve => { release = () => resolve(module as never); }),
    wasmUrl: 'litert-wasm/', caches: null, fetch: net.fetch as unknown as typeof fetch });
  const warmed = runtime.warm({ kind: 'warm', download: true });
  await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
  const trial1 = runtime.segment(photo);
  release();
  net.requests[0]!.answer(new Response(new Uint8Array(MODEL_BYTES)));
  await expect(warmed).resolves.toBe(true);
  expect((await trial1).alpha.length).toBeGreaterThan(0);
  expect(net.fetch).toHaveBeenCalledTimes(1);
});

describe('a failed or stopped early fetch leaves trial 1 to fetch as before', () => {
  it('an early fetch that fails: trial 1, which had joined it, downloads on its own', async () => {
    const { runtime, net } = pageWorker();
    renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
    const trial1 = runtime.segment(photo);
    await tick();
    net.requests[0]!.answer(new Response(null, { status: 503 }));
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(2));
    net.requests[1]!.answer(new Response(new Uint8Array(MODEL_BYTES)));
    expect((await trial1).alpha.length).toBeGreaterThan(0);
  });

  it('leaving before trial 1 stops the download; a later trial 1 downloads on its own', async () => {
    const { runtime, net } = pageWorker();
    const { unmount } = renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
    unmount();
    await waitFor(() => expect(net.requests[0]!.signal?.aborted).toBe(true));
    const trial1 = runtime.segment(photo);
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(2));
    net.requests[1]!.answer(new Response(new Uint8Array(MODEL_BYTES)));
    expect((await trial1).alpha.length).toBeGreaterThan(0);
  });

  it('leaving after trial 1 joined does not stop the download it relies on', async () => {
    const { runtime, net } = pageWorker();
    const { unmount } = renderHook(() => useCatalogueLookProposal({ project: projectOf(6), onStarted: vi.fn() }));
    await waitFor(() => expect(net.fetch).toHaveBeenCalledTimes(1));
    const trial1 = runtime.segment(photo);
    unmount();
    await tick();
    expect(net.requests[0]!.signal?.aborted).toBe(false);
    net.requests[0]!.answer(new Response(new Uint8Array(MODEL_BYTES)));
    expect((await trial1).alpha.length).toBeGreaterThan(0);
    expect(net.fetch).toHaveBeenCalledTimes(1);
  });

  it('a stop before the client has loaded posts nothing', async () => {
    let resolve!: (client: { fetchPageObjectModelEarly: () => () => void }) => void;
    const fetchPageObjectModelEarly = vi.fn(() => vi.fn());
    const stop = fetchLookObjectModelEarly(() => new Promise(r => { resolve = r; }));
    stop();
    resolve({ fetchPageObjectModelEarly });
    await tick();
    expect(fetchPageObjectModelEarly).not.toHaveBeenCalled();
  });
});
