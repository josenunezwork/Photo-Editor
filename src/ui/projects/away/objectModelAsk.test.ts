// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LOCAL_MODEL_CACHE } from '@/ui/canvas/segmentation-lazy/objectSegmentationRuntime';
import {
  allowObjectModelDownload, lookNeedsObjectModel, objectModelAllowed, objectModelMegabytes, objectModelOnDevice,
  objectModelReady, withdrawObjectModelDownload, OBJECT_MODEL_CANCEL_SETTLE_MS, OBJECT_MODEL_NO_PROGRESS_MS, useObjectModelAsk,
} from './objectModelAsk';

const client = vi.hoisted(() => ({ stop: vi.fn(), fetchEarly: vi.fn(), warm: vi.fn(), page: vi.fn() }));
vi.mock('@/ui/canvas/segmentation-lazy/objectSegmentationClient', () => ({
  fetchPageObjectModelEarly: () => { client.fetchEarly(); return client.stop; },
  warmPageObjectSegmentation: client.warm,
  pageObjectSegmentation: client.page,
}));

const KEY = 'gimpshop.objectModelAllowed.v1';
let held = false;
const match = vi.fn(async (url: string, options?: { cacheName?: string }) =>
  held && url === SALIENT_OBJECT_MODEL.url && options?.cacheName === LOCAL_MODEL_CACHE ? new Response('model') : undefined);
const fetchSpy = vi.fn(() => { throw new Error('no network in this test'); });

beforeEach(() => {
  held = false;
  withdrawObjectModelDownload();
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal('caches', { match });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  reportObjectModelDownload(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('is on the device only with the pinned file in the pinned cache, and never without a cache', async () => {
  expect(await objectModelOnDevice()).toBe(false);
  held = true;
  expect(await objectModelOnDevice()).toBe(true);
  expect(match).toHaveBeenLastCalledWith(SALIENT_OBJECT_MODEL.url, { cacheName: LOCAL_MODEL_CACHE });
  vi.stubGlobal('caches', undefined);
  expect(await objectModelOnDevice()).toBe(false);
  vi.stubGlobal('caches', { match: () => Promise.reject(new Error('blocked')) });
  expect(await objectModelOnDevice()).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('is ready on the device or with the yes on record, and not otherwise', async () => {
  for (const [onDevice, allowed, ready] of [[false, false, false], [true, false, true], [false, true, true], [true, true, true]] as const) {
    held = onDevice;
    localStorage.clear();
    if (allowed) localStorage.setItem(KEY, '1');
    expect(await objectModelReady(), `on device ${onDevice}, allowed ${allowed}`).toBe(ready);
  }
  // Storage that cannot be read is a no.
  vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); } });
  expect(objectModelAllowed()).toBe(false);
});

it('records the yes and starts the download exactly once, from the one allowed call', async () => {
  expect(objectModelAllowed()).toBe(false);
  const stop = allowObjectModelDownload();
  expect(objectModelAllowed()).toBe(true);
  await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));
  stop();
  expect(client.stop).toHaveBeenCalledTimes(1);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(client.fetchEarly).toHaveBeenCalledTimes(1);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it('writes the yes in one function only, and calls that function from the one allowed call only', () => {
  const source = readFileSync('src/ui/projects/away/objectModelAsk.ts', 'utf8');
  expect(source.match(/setItem\(/g)).toHaveLength(1);
  const writer = /function rememberYes\(\): void \{[\s\S]*?\n\}/.exec(source)?.[0] ?? '';
  expect(writer).toContain('setItem(ALLOWED_KEY');
  const calls = [...source.matchAll(/rememberYes\(\);/g)].map(found => source.lastIndexOf('export function', found.index));
  expect(calls).toHaveLength(1);
  expect(source.slice(calls[0], calls[0]! + 50)).toContain('export function allowObjectModelDownload');
  // The download is started from that function alone.
  expect(source.match(/fetchPageObjectModelEarly\(/g)).toHaveLength(1);
});

it('works out the size from the pinned length, in decimal MB', () => {
  expect(SALIENT_OBJECT_MODEL.byteLength).toBe(176_223_448);
  expect(objectModelMegabytes()).toBe(176);
  expect(objectModelMegabytes(80_600_000)).toBe(81);
});

it('names the model URL only through the segmentation root, so the page chunk that asks never carries it', () => {
  // Only segmentation-lazy may name the model it downloads (bundle guard); the page reads the size from a URL-free module.
  for (const file of ['src/ui/projects/away/objectModelAsk.ts', 'src/ui/projects/away/ObjectModelAskLine.tsx', 'src/lib/segmentation/salientObjectModelFacts.ts']) {
    const source = readFileSync(file, 'utf8');
    expect(source, file).not.toMatch(/^import [^;]*from '@\/lib\/segmentation\/salientObjectModel';/mu);
    expect(source, file).not.toContain('huggingface.co');
  }
});

it('tells a look that never asks for the model from one that can', async () => {
  const recipe = (helpers: readonly { op: string }[], checks: readonly { scope: string }[]) =>
    ({ schema: 'general-image-method-v6', artifact: { kind: 'recipe', helpers, checks } }) as unknown as GeneralImageMethodDefinition;
  expect(await lookNeedsObjectModel(recipe([{ op: 'measure-source' }, { op: 'reference-tone' }], [{ scope: 'whole' }]))).toBe(false);
  expect(await lookNeedsObjectModel(recipe([{ op: 'measure-source' }], [{ scope: 'subject' }]))).toBe(true);
  expect(await lookNeedsObjectModel(recipe([{ op: 'subject-matte' }], []))).toBe(true);
  expect(await lookNeedsObjectModel({ schema: 'general-image-method-v5', artifact: { kind: 'python', program: '' } } as unknown as GeneralImageMethodDefinition)).toBe(false);
});

it('mounts with an empty cache and no yes as a question, and downloads nothing', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  expect(result.current.state).toBe('unknown');
  await waitFor(() => expect(result.current.state).toBe('ask'));
  expect(result.current.ready).toBe(false);
  expect(result.current.megabytes).toBe(176);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(client.fetchEarly).not.toHaveBeenCalled();
  expect(client.warm).not.toHaveBeenCalled();
  expect(client.page).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(objectModelAllowed()).toBe(false);
});

it('asks nothing again once the yes is on record, and still starts nothing by itself', async () => {
  localStorage.setItem(KEY, '1');
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('allowed'));
  expect(result.current.ready).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(client.fetchEarly).not.toHaveBeenCalled();
});

it('says nothing when the model is already here', async () => {
  held = true;
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('on-device'));
  expect(result.current.ready).toBe(true);
});

it('downloads on the click, follows the progress, and ends on the device', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => result.current.download());
  expect(result.current.state).toBe('downloading');
  await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 40, total: 100 }));
  expect(result.current.progress).toEqual({ loaded: 40, total: 100 });
  held = true;
  act(() => reportObjectModelDownload(null));
  await waitFor(() => expect(result.current.state).toBe('on-device'));
});

it('fails after a download that ended without the model, and says when there was no connection', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => result.current.download());
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  act(() => reportObjectModelDownload(null));
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(result.current.offline).toBe(false);

  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  act(() => result.current.download());
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(result.current.offline).toBe(true);
  await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(2));
});

it('ends a click that never hears a byte as failed after the wait, not as downloading for ever', async () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useObjectModelAsk());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.state).toBe('ask');
  act(() => result.current.download());
  await act(async () => { await vi.advanceTimersByTimeAsync(OBJECT_MODEL_NO_PROGRESS_MS - 1); });
  expect(result.current.state).toBe('downloading');
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(result.current.state).toBe('failed');
  // A download that reports late moves the line back to its progress.
  act(() => reportObjectModelDownload({ loaded: 5, total: 100 }));
  expect(result.current.state).toBe('downloading');
});

it('lands on on-device without flashing failed when progress clears only after cache.put completes', async () => {
  const seenStates: string[] = [];
  const { result } = renderHook(() => {
    const ask = useObjectModelAsk();
    seenStates.push(ask.state);
    return ask;
  });
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => result.current.download());
  act(() => reportObjectModelDownload({ loaded: 176_223_448, total: 176_223_448 }));
  // Simulates cache.put completing before the worker clears progress and reports ready.
  held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await waitFor(() => expect(result.current.state).toBe('on-device'));
  expect(seenStates).not.toContain('failed');
});

it('reports a pre-first-byte HTTP 500 failure immediately without waiting 30 s, and keeps retry clean', async () => {
  vi.useFakeTimers();
  const { loadSalientObjectModelBytes } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationRuntime');
  const { result } = renderHook(() => useObjectModelAsk());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.state).toBe('ask');

  act(() => result.current.download());
  expect(result.current.state).toBe('downloading');
  await act(async () => {
    await expect(loadSalientObjectModelBytes({
      caches: null,
      fetch: (async () => new Response('error', { status: 500 })) as unknown as typeof fetch,
      onProgress: progress => { if (progress !== null) reportObjectModelDownload(progress); },
      onEnd: outcome => reportObjectModelDownload(null, outcome),
    })).rejects.toThrow('(500)');
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.state).toBe('failed');
  expect(result.current.offline).toBe(false);

  // Clicking Try Again must not immediately fail from the previous attempt's settlement.
  act(() => result.current.download());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.state).toBe('downloading');
});

it('says a download started on an earlier yes failed, instead of leaving the look to blame the photos', async () => {
  localStorage.setItem(KEY, '1');
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('allowed'));
  act(() => reportObjectModelDownload(null, 'failed'));
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(result.current.ready).toBe(false);
  expect(result.current.failures).toBe(1);
  act(() => result.current.download());
  expect(result.current.state).toBe('downloading');
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  act(() => reportObjectModelDownload(null, 'failed'));
  await waitFor(() => expect(result.current.failures).toBe(2));
  expect(result.current.state).toBe('failed');
});

it('keeps asking when a download nobody allowed here fails elsewhere', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => reportObjectModelDownload(null, 'failed'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(result.current.state).toBe('ask');
  expect(result.current.failures).toBe(0);
});

it('goes on when the model loaded but could not be stored, instead of asking for the download for ever', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => result.current.download());
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  act(() => reportObjectModelDownload(null, 'ready'));
  await waitFor(() => expect(result.current.state).toBe('allowed'));
  expect(result.current.ready).toBe(true);
});

it('cancels the download on every line at once: the yes is taken back and each asks again, with no failure', async () => {
  const dialog = renderHook(() => useObjectModelAsk());
  const page = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(dialog.result.current.state).toBe('ask'));
  await waitFor(() => expect(page.result.current.state).toBe('ask'));
  expect(dialog.result.current.cancellable).toBe(false);
  act(() => dialog.result.current.download());
  await vi.waitFor(() => expect(client.fetchEarly).toHaveBeenCalledTimes(1));
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  expect(page.result.current.cancellable).toBe(true);
  act(() => page.result.current.withdraw());
  expect(client.stop).toHaveBeenCalledTimes(1);
  expect(objectModelAllowed()).toBe(false);
  expect(await objectModelReady()).toBe(false);
  // The worker reports the stopped download as failed; it was the person's choice, so no line says it failed.
  act(() => reportObjectModelDownload(null, 'failed'));
  for (const { result } of [dialog, page]) {
    await waitFor(() => expect(result.current.state).toBe('ask'));
    expect(result.current.failures).toBe(0);
  }
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(dialog.result.current.state).toBe('ask');
  expect(client.fetchEarly).toHaveBeenCalledTimes(1);
});

it('cancels before the first byte too, and a fetch whose code has not loaded yet never starts', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => { result.current.download(); });
  act(() => { result.current.withdraw(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(result.current.state).toBe('ask');
  expect(client.fetchEarly.mock.calls.length).toBe(client.stop.mock.calls.length);
});

it('lands on the device when the download finished in spite of a late Cancel', async () => {
  const { result } = renderHook(() => useObjectModelAsk());
  await waitFor(() => expect(result.current.state).toBe('ask'));
  act(() => result.current.download());
  act(() => reportObjectModelDownload({ loaded: 100, total: 100 }));
  act(() => result.current.withdraw());
  held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await waitFor(() => expect(result.current.state).toBe('on-device'));
});

it('keeps the yes for this visit when the browser will not store it, until it is taken back', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } });
  allowObjectModelDownload();
  expect(objectModelAllowed()).toBe(true);
  withdrawObjectModelDownload();
  expect(objectModelAllowed()).toBe(false);
});

it('says a cancelled download goes on when other work had joined it, and lets nothing new start on it', async () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useObjectModelAsk());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => result.current.download());
  act(() => reportObjectModelDownload({ loaded: 10, total: 100 }));
  expect(result.current.ready).toBe(true);
  act(() => result.current.withdraw());
  expect(result.current).toMatchObject({ state: 'downloading', ready: false, cancellable: false, goesOn: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(OBJECT_MODEL_CANCEL_SETTLE_MS); });
  expect(result.current).toMatchObject({ state: 'downloading', ready: false, goesOn: true });
  expect(objectModelAllowed()).toBe(false);
  held = true;
  act(() => reportObjectModelDownload(null, 'ready'));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current).toMatchObject({ state: 'on-device', ready: true, goesOn: false });
});
