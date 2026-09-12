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

function open(documents: LibraryDocumentRef[]) {
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0 },
  });
  return render(<CullMode />);
}

function openStrict(documents: LibraryDocumentRef[]) {
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0 },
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

    fireEvent.click(screen.getByRole('button', { name: 'Load full preview' }));

    await waitFor(() => expect(ensureReadPermission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
  });
});
