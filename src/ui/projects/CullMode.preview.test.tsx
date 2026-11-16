// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

const loadComposite = vi.hoisted(() => vi.fn());
const ensureReadPermission = vi.hoisted(() => vi.fn());

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: loadComposite }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission }));

import { CullMode } from './CullMode';
import { CullPreviewCache } from './cullPreviewCache';
import { CULL_PREVIEW_LOAD_LABEL, CULL_PREVIEW_PERMISSION_DENIED, CULL_PREVIEW_RETRY_LABEL, CULL_PREVIEW_UNAVAILABLE } from './cullPreviewCopy';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });
const putImageData = vi.fn();
Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
  value: () => ({
    drawImage: () => undefined,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    putImageData,
  }),
  configurable: true,
});
class TestImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}
vi.stubGlobal('ImageData', TestImageData);

function snapshot(id: string, tileDocumentId: string): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 1,
    height: 1,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId },
    addedAt: 1,
  };
}

function handleDocument(id: string): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 1,
    height: 1,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'handle', handle: { getFile: vi.fn(async () => new File(['x'], 'photo.png')) } as unknown as FileSystemFileHandle },
    addedAt: 1,
  };
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: 'project', name: 'Cull', createdAt: 1, updatedAt: 1, documents };
}

function pixels(bytes = 4): PixelBuffer {
  return { width: 1, height: 1, data: new Uint8Array(bytes) };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const initialLibrary = useLibraryStore.getState();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  loadComposite.mockReset();
  ensureReadPermission.mockReset();
  putImageData.mockReset();
  useLibraryStore.setState(initialLibrary);
});

/**
 * `documentIds` defaults to every seeded document in seeded order, matching a
 * Cull press with no filter on. Pass an explicit list to model a narrowed or
 * re-sorted grid, and `[]` to model a request that captured no set.
 */
function open(documents: LibraryDocumentRef[], documentIds = documents.map((ref) => ref.id)) {
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0, documentIds },
  });
  return render(<CullMode />);
}

function openStrict(documents: LibraryDocumentRef[]) {
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0, documentIds: documents.map((ref) => ref.id) },
  });
  return render(<StrictMode><CullMode /></StrictMode>);
}

describe('CullMode preview cache wiring', () => {
  it('deduplicates current-load/prefetch and serves the next matching snapshot from the cache', async () => {
    loadComposite.mockResolvedValue(pixels());
    open([snapshot('first', 'same-tile'), snapshot('second', 'same-tile')]);

    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await act(async () => undefined);

    expect(loadComposite).toHaveBeenCalledTimes(1);
  });

  it('does not retain an over-cap preview after the visible document changes', async () => {
    // 96 MiB cache cap plus one byte: the rendered preview is allowed, but the
    // cache must decline it so navigating to the same tile reads it again.
    const oversized = pixels(96 * 1024 * 1024 + 1);
    loadComposite.mockResolvedValue(oversized);
    open([snapshot('first', 'same-tile'), snapshot('second', 'same-tile')]);

    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(2));
  });

  it('does not publish a late preview after Cull unmounts', async () => {
    const pending = deferred<PixelBuffer | null>();
    loadComposite.mockReturnValue(pending.promise);
    const dispose = vi.spyOn(CullPreviewCache.prototype, 'dispose');
    const view = open([snapshot('first', 'slow-tile')]);

    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(1));
    view.unmount();
    const cache = dispose.mock.instances.at(-1) as unknown as CullPreviewCache;
    expect(dispose).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(pixels()));

    expect(cache.retainedByteLength).toBe(0);
  });

  it('does not let a stale first asset overwrite the newly selected asset', async () => {
    const first = deferred<PixelBuffer | null>();
    const second = deferred<PixelBuffer | null>();
    loadComposite.mockImplementation((tileId: string) => (tileId === 'first-tile' ? first.promise : second.promise));
    open([snapshot('first', 'first-tile'), snapshot('second', 'second-tile')]);

    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const secondPixels = pixels();
    secondPixels.data[0] = 22;
    await act(async () => second.resolve(secondPixels));
    await waitFor(() => expect(putImageData).toHaveBeenCalled());

    const firstPixels = pixels();
    firstPixels.data[0] = 11;
    await act(async () => first.resolve(firstPixels));

    const finalImage = putImageData.mock.calls.at(-1)?.[0] as TestImageData;
    expect(finalImage.data[0]).toBe(22);
  });

  it('retries a failed saved preview only on an explicit gesture and keeps the control through settlement', async () => {
    const retried = deferred<PixelBuffer | null>();
    loadComposite.mockRejectedValueOnce(new Error('unavailable')).mockReturnValueOnce(retried.promise);
    open([snapshot('first', 'first-tile')]);
    expect((await screen.findByRole('alert')).textContent).toBe(CULL_PREVIEW_UNAVAILABLE);
    expect(loadComposite).toHaveBeenCalledTimes(1);
    const retry = screen.getByRole('button', { name: CULL_PREVIEW_RETRY_LABEL });
    fireEvent.click(retry);
    expect(loadComposite).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: CULL_PREVIEW_RETRY_LABEL })).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(retry);
    expect(loadComposite).toHaveBeenCalledTimes(2);
    await act(async () => retried.resolve(pixels()));
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: CULL_PREVIEW_RETRY_LABEL })).toBe(retry);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
  });

  it('refuses publication from a replaced snapshot source while the old read is pending', async () => {
    const oldRead = deferred<PixelBuffer | null>();
    const newRead = deferred<PixelBuffer | null>();
    loadComposite.mockImplementation((tileId: string) => tileId === 'old-tile' ? oldRead.promise : newRead.promise);
    open([snapshot('first', 'old-tile')]);
    await waitFor(() => expect(loadComposite).toHaveBeenCalledExactlyOnceWith('old-tile'));
    act(() => useLibraryStore.setState({ projects: [project([snapshot('first', 'new-tile')])] }));
    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(2));
    const oldPixels = pixels();
    oldPixels.data[0] = 11;
    await act(async () => oldRead.resolve(oldPixels));
    expect(putImageData).not.toHaveBeenCalled();
    const newPixels = pixels();
    newPixels.data[0] = 22;
    await act(async () => newRead.resolve(newPixels));
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    expect((putImageData.mock.calls.at(-1)?.[0] as TestImageData).data[0]).toBe(22);
  });

  it('rearms a fresh cache under StrictMode and still serves a prefetched snapshot from it', async () => {
    loadComposite.mockResolvedValue(pixels());
    openStrict([snapshot('first', 'same-tile'), snapshot('second', 'same-tile')]);

    // StrictMode creates two lifetimes; within each, current and prefetch share
    // one request. Navigation must use the second lifetime's cached value.
    await waitFor(() => expect(loadComposite).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await act(async () => undefined);

    expect(loadComposite).toHaveBeenCalledTimes(2);
  });

  it('rearms mounted handle-preview completion under StrictMode', async () => {
    ensureReadPermission.mockResolvedValue(true);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1, close: vi.fn() })));
    openStrict([handleDocument('handle')]);

    await waitFor(() => expect(document.querySelector('[data-cull-preview-canvas]')).toBeTruthy());
    expect(ensureReadPermission).not.toHaveBeenCalled();
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
  });
});

/**
 * Cull used to render `project.documents` verbatim: it opened on the OLDEST
 * photo (the grid's default "Added" sort is newest-first) and walked every tile
 * the active filter had just hidden. The request now carries the visible ids.
 */
describe('CullMode walks the documents the grid was showing', () => {
  const filmIds = () =>
    Array.from(document.querySelectorAll('[data-cull-film-item]')).map((node) =>
      node.getAttribute('data-cull-film-item'),
    );

  it('renders only the narrowed set and counts it', () => {
    loadComposite.mockResolvedValue(pixels());
    open([snapshot('a', 'tile-a'), snapshot('b', 'tile-b'), snapshot('c', 'tile-c')], ['c', 'a']);

    expect(filmIds()).toEqual(['c', 'a']);
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 2');
  });

  it('opens on the grid’s first tile even though the project stores it last', () => {
    loadComposite.mockResolvedValue(pixels());
    // Ingest order a, b, c; the newest-first grid shows c, b, a.
    open([snapshot('a', 'tile-a'), snapshot('b', 'tile-b'), snapshot('c', 'tile-c')], ['c', 'b', 'a']);

    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('c');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('b');
  });

  it('drops a document removed from the project while cull is open', () => {
    loadComposite.mockResolvedValue(pixels());
    open([snapshot('a', 'tile-a'), snapshot('b', 'tile-b'), snapshot('c', 'tile-c')], ['c', 'b', 'a']);
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 3');

    act(() => {
      useLibraryStore.setState({
        projects: [project([snapshot('a', 'tile-a'), snapshot('c', 'tile-c')])],
      });
    });

    expect(filmIds()).toEqual(['c', 'a']);
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 2');
  });

  it('walks every document when the request captured no set', () => {
    loadComposite.mockResolvedValue(pixels());
    open([snapshot('a', 'tile-a'), snapshot('b', 'tile-b')], []);

    expect(filmIds()).toEqual(['a', 'b']);
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 2');
  });
});

describe('automatic linked-photo previews', () => {
  it('loads current, next two and previous on navigation without a click, with display sizing', async () => {
    const decode = vi.fn(async (_file: Blob, _options: ImageBitmapOptions) => ({ width: 1600, height: 1067, close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', decode);
    const documents = Array.from({ length: 5 }, (_, index) => ({ ...handleDocument(`photo-${index}`), width: 6000, height: 4000 }));
    open(documents);
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(3));
    expect(decode.mock.calls[0]?.[1]).toMatchObject({ resizeWidth: 1600, resizeHeight: 1067 });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(4));
    expect(document.querySelector('[data-cull-preview-canvas]')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await act(async () => undefined);
    expect(decode).toHaveBeenCalledTimes(4);
  });

  it('never requests renewed permission in the background and leaves an explicit retry', async () => {
    const requestPermission = vi.fn();
    const document = handleDocument('locked');
    Object.assign(document.source.kind === 'handle' ? document.source.handle : {}, {
      queryPermission: vi.fn(async () => 'prompt'), requestPermission,
    });
    open([document]);
    expect((await screen.findByRole('alert')).textContent).toBe(CULL_PREVIEW_PERMISSION_DENIED);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(ensureReadPermission).not.toHaveBeenCalled();
    expect(document.source.kind === 'handle' && document.source.handle.getFile).not.toHaveBeenCalled();
    ensureReadPermission.mockResolvedValue(false);
    fireEvent.click(screen.getByRole('button', { name: CULL_PREVIEW_LOAD_LABEL }));
    await waitFor(() => expect(ensureReadPermission).toHaveBeenCalledTimes(1));
  });


  it('fits by default and loads native resolution only for Z, then resets fit on navigation', async () => {
    const decode = vi.fn(async (_file: Blob, options: ImageBitmapOptions) => ({
      width: options.resizeWidth ?? 6000, height: options.resizeHeight ?? 4000, close: vi.fn(),
    }));
    vi.stubGlobal('createImageBitmap', decode);
    open([{ ...handleDocument('first'), width: 6000, height: 4000 }, handleDocument('second')]);
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    await waitFor(() => expect(decode.mock.calls.some(([, options]) => options.resizeWidth === undefined)).toBe(true));
    expect(document.querySelector('[data-cull-load-preview]')).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
  });
});
