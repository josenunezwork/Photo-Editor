// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { useLibraryStore } from '@/state/libraryStore';

const loadComposite = vi.hoisted(() => vi.fn());
const ensureReadPermission = vi.hoisted(() => vi.fn());

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: loadComposite }));
vi.mock('@/lib/platform/fsAccess', () => ({ ensureReadPermission }));

import { CullMode } from './CullMode';
import { CullPreviewCache } from './cullPreviewCache';
import { CULL_LOCK_ZOOM_HINT } from './cullModeCopy';
import { CULL_PREVIEW_LOAD_FAILED, CULL_PREVIEW_LOAD_LABEL, CULL_PREVIEW_PERMISSION_DENIED, CULL_PREVIEW_RETRY_LABEL, CULL_PREVIEW_UNAVAILABLE } from './cullPreviewCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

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
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init?: PointerEventInit) {
    super(type, init);
    this.pointerId = init?.pointerId ?? 0;
  }
}
vi.stubGlobal('ImageData', TestImageData);
vi.stubGlobal('PointerEvent', TestPointerEvent);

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
  installPlatformHost(webPlatformHost);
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

it('opens Photo Info with I, keeps Cull’s keys away from the photo behind it, and closes on I', async () => {
  loadComposite.mockResolvedValue(pixels());
  open([snapshot('first', 'first'), snapshot('second', 'second')]);
  const title = () => document.querySelector('[data-cull-photo-title]')?.textContent;
  fireEvent.keyDown(window, { key: 'i' });
  await waitFor(() => expect(document.querySelector('[data-info-sheet]')).not.toBeNull());
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(title()).toBe('first');
  fireEvent.keyDown(window, { key: 'i' });
  await waitFor(() => expect(document.querySelector('[data-info-sheet]')).toBeNull());
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await waitFor(() => expect(title()).toBe('second'));
});

it('keeps the focused Cull control when another photo leaves the project', async () => {
  loadComposite.mockResolvedValue(pixels());
  openStrict([snapshot('first', 'first'), snapshot('second', 'second')]);
  const next = screen.getByRole('button', { name: 'Next photo' });
  next.focus();
  act(() => useLibraryStore.setState({ projects: [project([snapshot('first', 'first')])] }));
  expect(document.activeElement).toBe(next);
});

it('puts Previous and Next over the preview as 32 px round buttons, not in the header, and Keep 100% is a word, not an icon', async () => {
  loadComposite.mockResolvedValue(pixels());
  open([snapshot('first', 'first'), snapshot('second', 'second')]);
  const preview = document.querySelector<HTMLElement>('[data-cull-preview="true"]')!;
  const header = document.querySelector('header')!;
  for (const [name, edge] of [['Previous photo', 'left-3'], ['Next photo', 'right-3']] as const) {
    const button = screen.getByRole('button', { name });
    expect(preview.contains(button)).toBe(true);
    expect(header.contains(button)).toBe(false);
    expect(button.className).toContain('!h-8');
    expect(button.className).toContain('!w-8');
    expect(button.className).toContain('!rounded-full');
    expect(button.className).toContain(edge);
    // Centred without a transform: a pressed or unavailable button sets its own and would jump.
    expect(button.className).toContain('my-auto');
    expect(button.className).not.toContain('translate');
    // 56 px side margins hold the 32 px button 12 px in, so it never covers the photo.
    expect(document.querySelector('[data-cull-preview]')!.className).toContain('px-14');
  }
  const zoom = screen.getByRole('button', { name: 'Keep 100%' });
  expect(zoom.textContent).toBe('Keep 100%');
  expect(zoom.querySelector('svg')).toBeNull();
  expect(CULL_LOCK_ZOOM_HINT).toBe('Stay at 100% when you move to another photo (L)');
});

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
    // 192 MiB cache cap plus one byte: the rendered preview is allowed, but the
    // cache must decline it so navigating to the same tile reads it again.
    const oversized = pixels(192 * 1024 * 1024 + 1);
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
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 2 · 3 in project');
  });

  it('opens on the grid’s first tile even though the project stores it last', () => {
    loadComposite.mockResolvedValue(pixels());
    // Ingest order a, b, c; the newest-first grid shows c, b, a.
    open([snapshot('a', 'tile-a'), snapshot('b', 'tile-b'), snapshot('c', 'tile-c')], ['c', 'b', 'a']);

    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('c');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('b');
  });

  it('limits mounted filmstrip options while scrolling and advancing the roving focus', async () => {
    loadComposite.mockResolvedValue(pixels());
    open(Array.from({ length: 2000 }, (_, i) => snapshot(`photo-${i}`, `tile-${i}`)));
    const film = screen.getByRole('listbox');
    Object.defineProperty(film, 'clientWidth', { value: 1200 });
    fireEvent.scroll(film, { target: { scrollLeft: 102 * 1000 } });
    expect(filmIds().length).toBeLessThan(20);
    expect(filmIds()).toContain('photo-0');

    const distant = film.querySelector<HTMLButtonElement>('[data-cull-film-item="photo-1000"]')!;
    distant.focus();
    fireEvent.click(distant);
    expect(document.activeElement).toBe(distant);
    expect(distant.getAttribute('aria-posinset')).toBe('1001');
    expect(distant.getAttribute('aria-setsize')).toBe('2000');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('data-cull-film-item')).toBe('photo-1001');
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1,002 of 2,000');
    await act(async () => undefined);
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
  it('keeps the normalized viewed centre at 100% across next and previous while zoom is locked', async () => {
    const sizeA = { width: 1600, height: 1200 };
    const sizeB = { width: 2000, height: 1000 };
    loadComposite.mockImplementation(async (tile: string) => {
      const size = tile === 'tile-a' ? sizeA : sizeB;
      return { ...size, data: new Uint8Array(size.width * size.height * 4) };
    });
    open([{ ...snapshot('a', 'tile-a'), ...sizeA }, { ...snapshot('b', 'tile-b'), ...sizeB }]);
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
    const viewport = document.querySelector<HTMLDivElement>('[data-cull-preview-viewport]')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 400 });

    fireEvent.keyDown(window, { key: 'z' });
    viewport.scrollLeft = 820; // x = 70% of 1600 at the viewport centre
    viewport.scrollTop = 220; // y = 35% of 1200 at the viewport centre
    act(() => {
      fireEvent.keyDown(window, { key: 'l' });
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    expect(viewport.scrollLeft).toBe(1100);
    expect(viewport.scrollTop).toBe(150);

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    expect(viewport.scrollLeft).toBe(820);
    expect(viewport.scrollTop).toBe(220);
  });

  it('zooms and pans both photos together in Compare, and keeps the place for the next candidate', async () => {
    const size = { width: 1600, height: 1200 };
    loadComposite.mockImplementation(async () => ({ ...size, data: new Uint8Array(size.width * size.height * 4) }));
    open(['a', 'b', 'c'].map((id) => ({ ...snapshot(id, `tile-${id}`), ...size })));
    fireEvent.keyDown(window, { key: 'c' });
    await waitFor(() => expect(document.querySelectorAll('[data-cull-preview-zoom="fit"]')).toHaveLength(2));
    const [left, right] = [...document.querySelectorAll<HTMLDivElement>('[data-cull-preview-viewport]')] as [HTMLDivElement, HTMLDivElement];
    for (const viewport of [left, right]) {
      Object.defineProperty(viewport, 'clientWidth', { value: 600 });
      Object.defineProperty(viewport, 'clientHeight', { value: 400 });
    }
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelectorAll('[data-cull-preview-zoom="100"]')).toHaveLength(2));

    fireEvent.scroll(left, { target: { scrollLeft: 820, scrollTop: 220 } });
    expect([right.scrollLeft, right.scrollTop]).toEqual([820, 220]);
    // The right photo is not outlined, yet it leads while the pointer is over it.
    fireEvent.pointerMove(right, { clientX: 10, clientY: 10 });
    fireEvent.scroll(right, { target: { scrollLeft: 100, scrollTop: 50 } });
    expect([left.scrollLeft, left.scrollTop]).toEqual([100, 50]);
    fireEvent.pointerLeave(right);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(document.querySelectorAll('[data-cull-preview-zoom="100"]')).toHaveLength(2));
    expect([right.scrollLeft, right.scrollTop]).toEqual([100, 50]);
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelectorAll('[data-cull-preview-zoom="fit"]')).toHaveLength(2));
  });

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

  it('reads two photos ahead in the direction of travel, and the next one at full size while 100% is kept', async () => {
    const decode = vi.fn(async (_file: Blob, options: ImageBitmapOptions) => ({
      width: options.resizeWidth ?? 60, height: options.resizeHeight ?? 40, close: vi.fn(),
    }));
    vi.stubGlobal('createImageBitmap', decode);
    const documents = Array.from({ length: 8 }, (_, index) => ({ ...handleDocument(`photo-${index}`), width: 60, height: 40 }));
    const reads = (index: number) => {
      const source = documents[index]!.source;
      return source.kind === 'handle' ? vi.mocked(source.handle.getFile).mock.calls.length : 0;
    };
    open(documents);
    fireEvent.keyDown(window, { key: 'End' });
    await waitFor(() => expect(reads(6)).toBe(1));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => expect(reads(4)).toBe(1));
    await waitFor(() => expect(document.querySelector('[data-cull-preview-canvas]')).toBeTruthy());

    fireEvent.keyDown(window, { key: 'l' });
    fireEvent.keyDown(window, { key: 'z' });
    // Its own full-size read, and the next photo's (5) beside the fitted one it already had.
    await waitFor(() => expect(reads(5)).toBe(2));
    expect(reads(4)).toBe(1);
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
    await waitFor(() => expect(document.querySelector<HTMLCanvasElement>('[data-cull-preview-canvas]')?.width).toBe(6000));
    expect(document.querySelector('[data-cull-load-preview]')).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
  });

  it('shows the fitted preview at the photo’s full size until its own pixels arrive, so the view does not jump', async () => {
    const full = deferred<{ width: number; height: number; close: () => void }>();
    vi.stubGlobal('createImageBitmap', vi.fn(async (_file: Blob, options: ImageBitmapOptions) => options.resizeWidth
      ? { width: options.resizeWidth, height: options.resizeHeight!, close: vi.fn() } : full.promise));
    open([{ ...handleDocument('first'), width: 6000, height: 4000 }]);
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
    const viewport = document.querySelector<HTMLDivElement>('[data-cull-preview-viewport]')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 400 });
    fireEvent.keyDown(window, { key: 'z' });
    const canvas = () => document.querySelector<HTMLCanvasElement>('[data-cull-preview-zoom="100"]')!;
    expect(canvas().width).toBe(1600);
    expect(canvas().closest('button')!.style.width).toBe('6000px');
    expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([2700, 1800]);
    await act(async () => full.resolve({ width: 6000, height: 4000, close: vi.fn() }));
    await waitFor(() => expect(canvas().width).toBe(6000));
    expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([2700, 1800]);
  });

  it('zooms 100% to the viewed centre on Z and anchors around a hovered photo point, with drag-to-pan', async () => {
    const largeBuffer: PixelBuffer = { width: 4608, height: 3456, data: new Uint8Array(4608 * 3456 * 4) };
    loadComposite.mockResolvedValue(largeBuffer);
    open([{ ...snapshot('food', 'tile-food'), width: 4608, height: 3456 }]);
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());

    const viewport = document.querySelector<HTMLDivElement>('[data-cull-preview-viewport]')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 1232, configurable: true });
    Object.defineProperty(viewport, 'clientHeight', { value: 417, configurable: true });
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 1232, bottom: 417, width: 1232, height: 417, toJSON: () => ({}),
    });

    // Keyboard Z without pointer hover zooms to the centre of the 4608×3456 image.
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    expect(viewport.scrollLeft).toBe(Math.round(4608 * 0.5 - 1232 / 2));
    expect(viewport.scrollTop).toBe(Math.round(3456 * 0.5 - 417 / 2));

    // Dragging at 100% pans the viewport without toggling back to Fit.
    const button = document.querySelector('[data-cull-preview-canvas]')!.closest('button')!;
    const beforeLeft = viewport.scrollLeft;
    const beforeTop = viewport.scrollTop;
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: 600, clientY: 200 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 520, clientY: 150 });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 520, clientY: 150 });
    fireEvent.click(button, { detail: 1, clientX: 520, clientY: 150 });
    expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy();
    expect(viewport.scrollLeft).toBe(beforeLeft + 80);
    expect(viewport.scrollTop).toBe(beforeTop + 50);

    // Return to Fit, hover a point inside the fitted image, and press Z to zoom around the cursor.
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="fit"]')).toBeTruthy());
    expect(viewport.scrollLeft).toBe(0);
    expect(viewport.scrollTop).toBe(0);

    const fitButton = document.querySelector('[data-cull-preview-canvas]')!.closest('button')!;
    fireEvent.pointerMove(fitButton, { clientX: 450, clientY: 250 });
    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    const scale = Math.min(1232 / 4608, 417 / 3456);
    const fitWidth = 4608 * scale;
    const fitLeft = (1232 - fitWidth) / 2;
    const expectedNormX = (450 - fitLeft) / fitWidth;
    const expectedNormY = 250 / 417;
    expect(viewport.scrollLeft).toBe(Math.round(expectedNormX * 4608 - 450));
    expect(viewport.scrollTop).toBe(Math.round(expectedNormY * 3456 - 250));
  });

  it('prioritizes the current photo title in the Cull header and folds the key legend into the Keyboard shortcuts popover', () => {
    loadComposite.mockResolvedValue(pixels());
    useLibraryStore.setState({
      projects: [{
        id: 'project',
        name: 'Catalogue and photography survey',
        createdAt: 1,
        updatedAt: 1,
        documents: [snapshot('food-on-a-plate-at-restaurant-unsplash', 'tile-food')],
      }],
      cullRequest: {
        source: 'library',
        projectId: 'project',
        initialIndex: 0,
        documentIds: ['food-on-a-plate-at-restaurant-unsplash'],
      },
    });
    render(<CullMode />);

    const photoTitle = document.querySelector<HTMLElement>('[data-cull-photo-title]');
    expect(photoTitle?.textContent).toBe('food-on-a-plate-at-restaurant-unsplash');
    expect(photoTitle?.className).toContain('flex-1');
    expect(photoTitle?.className).toContain('sm:min-w-[8rem]');
    // No permanent shortcut legend strip at rest; opening the popover reveals it outside the header.
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    const legend = document.querySelector<HTMLElement>('[data-cull-key-legend]');
    expect(legend).not.toBeNull();
    expect(legend?.closest('header')).toBeNull();
    expect(legend?.textContent).toContain('Compare two photos');
    expect(legend?.textContent).toContain('Keep 100% between photos');
  });

  it('decodes fitted and 100% zoom previews for desktop folder-linked photos in Cull', async () => {
    const read = vi.fn(async () => ({ ok: true as const, value: new Uint8Array([1, 2, 3, 4]) }));
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read,
        grants: async () => ({ ok: true as const, value: [{ id: 'grant-1', name: 'Shoot' }] }),
      } as unknown as PlatformFoldersSection,
    });
    const bitmapSizes = [
      { width: 1600, height: 1200, close: vi.fn() },
      { width: 3200, height: 2400, close: vi.fn() },
    ];
    let call = 0;
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmapSizes[Math.min(call++, bitmapSizes.length - 1)]!));
    const folderDoc: LibraryDocumentRef = {
      id: 'folder-photo',
      title: 'shelf.jpg',
      width: 3200,
      height: 2400,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'folder', grantId: 'grant-1', path: 'shoot/shelf.jpg' },
      addedAt: 1,
    };
    open([folderDoc]);

    await waitFor(() => expect(document.querySelector('[data-cull-preview-canvas]')).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ grantId: 'grant-1', path: 'shoot/shelf.jpg' });

    fireEvent.keyDown(window, { key: 'z' });
    await waitFor(() => expect(document.querySelector('[data-cull-preview-zoom="100"]')).toBeTruthy());
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it.each([
    {
      name: 'NotFoundError',
      error: () => new DOMException('missing', 'NotFoundError'),
      expected: PROJECT_DETAIL_COPY.openLinkedFileMissing,
    },
    {
      name: 'NotAllowedError',
      error: () => new DOMException('denied', 'NotAllowedError'),
      expected: CULL_PREVIEW_PERMISSION_DENIED,
    },
    {
      name: 'SecurityError',
      error: () => new DOMException('blocked', 'SecurityError'),
      expected: CULL_PREVIEW_PERMISSION_DENIED,
    },
    {
      name: 'unrelated error falls back to CULL_PREVIEW_LOAD_FAILED',
      error: () => new TypeError('decode broke'),
      expected: CULL_PREVIEW_LOAD_FAILED,
    },
  ])('explains linked handle preview failures in Cull ($name)', async ({ error, expected }) => {
    const doc: LibraryDocumentRef = {
      id: 'handle-error',
      title: 'photo.png',
      width: 1,
      height: 1,
      layerCount: 1,
      thumbnail: null,
      source: {
        kind: 'handle',
        handle: {
          queryPermission: vi.fn(async () => 'granted'),
          getFile: vi.fn(async () => { throw error(); }),
        } as unknown as FileSystemFileHandle,
      },
      addedAt: 1,
    };
    open([doc]);

    expect((await screen.findByRole('alert')).textContent).toBe(expected);
  });

  it('reports lost folder access and missing files for desktop folder-linked photos in Cull', async () => {
    const folderDoc: LibraryDocumentRef = {
      id: 'folder-error',
      title: 'shelf.jpg',
      width: 3200,
      height: 2400,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'folder', grantId: 'grant-1', path: 'shoot/shelf.jpg' },
      addedAt: 1,
    };
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'gone' as const })),
        grants: async () => ({ ok: true as const, value: [] }),
      } as unknown as PlatformFoldersSection,
    });
    const view = open([folderDoc]);
    expect((await screen.findByRole('alert')).textContent).toBe(PROJECT_DETAIL_COPY.openLinkedFolderAccessLost);

    view.unmount();
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'not-found' as const })),
        grants: async () => ({ ok: true as const, value: [{ id: 'grant-1', name: 'Shoot' }] }),
      } as unknown as PlatformFoldersSection,
    });
    open([folderDoc]);
    expect((await screen.findByRole('alert')).textContent).toBe(PROJECT_DETAIL_COPY.openLinkedFileMissing);
  });
});
