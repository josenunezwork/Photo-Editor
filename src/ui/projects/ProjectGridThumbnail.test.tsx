// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { Profiler } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { resetLibraryThumbnailUrlsForTests } from '@/lib/library/libraryThumbnailUrls';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { clearProjectThumbnailCacheForTests, readCachedProjectThumbnail } from '@/lib/library/projectThumbnailCache';
import { ProjectGridThumbnail } from './ProjectGridThumbnail';

const mocks = vi.hoisted(() => ({ queue: vi.fn(), render: vi.fn(), replace: vi.fn() }));
vi.mock('@/lib/library/projectGridThumbnails', () => ({
  gridThumbnailEdge: () => 480,
  queueGridThumbnail: mocks.queue,
  renderSharpGridThumbnail: mocks.render,
  replaceGridThumbnail: mocks.replace,
}));

afterEach(() => { cleanup(); clearProjectThumbnailCacheForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('reuses a loaded durable cover across refs to the same snapshot without decoding the photo again', () => {
  const thumbnail = 'data:image/webp;base64,AA==';
  const photo: LibraryDocumentRef = { id: 'cover', title: 'Photo', addedAt: 1, width: 6000, height: 4000, layerCount: 1,
    thumbnail, source: { kind: 'snapshot', tileDocumentId: 'shared' } };
  const cover = render(<ProjectGridThumbnail projectId="first" photo={photo} square={false} />);
  const image = cover.container.querySelector('img')!;
  Object.defineProperties(image, { currentSrc: { value: thumbnail }, naturalWidth: { value: 510 }, naturalHeight: { value: 340 } });
  fireEvent.load(image);
  const other = { ...photo, id: 'grid', thumbnail: 'data:image/webp;base64,AQ==' };
  expect(readCachedProjectThumbnail(other, 464)).toBe(thumbnail);
  const grid = render(<ProjectGridThumbnail projectId="second" photo={other} square={false} />);
  expect(grid.container.querySelector('img')!.getAttribute('src')).toBe(thumbnail);
  expect(mocks.render).not.toHaveBeenCalled();
});

it.each([true, false])('skips hidden tiles and only persists a derivative when a stored preview is missing (%s)', async (hasStoredPreview) => {
  let notify!: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void;
  let watched!: Element;
  // Thumbnails share one observer, which routes each entry to its own thumbnail by target.
  const visibility = (entries: Array<{ isIntersecting: boolean }>) => notify(entries.map(entry => ({ ...entry, target: watched })));
  const jobs: Array<() => Promise<void>> = [];
  mocks.queue.mockImplementation((work: () => Promise<void>) => { jobs.push(work); return Promise.resolve(); });
  mocks.render.mockResolvedValue(null);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe(element: HTMLElement) {
      watched = element;
      Object.defineProperties(element, { clientWidth: { value: 240 }, clientHeight: { value: 160 } });
    }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const photo: LibraryDocumentRef = { id: 'photo', title: 'Photo', addedAt: 1, width: 6000, height: 4000, layerCount: 1,
    thumbnail: hasStoredPreview ? 'data:image/webp;base64,AA==' : null, source: { kind: 'snapshot', tileDocumentId: 'offscreen' } };
  const view = render(<ProjectGridThumbnail projectId="project" photo={photo} square={false} />);
  const image = view.container.querySelector('img');
  expect(image?.getAttribute('src') ?? null).toBe(photo.thumbnail);
  expect(mocks.render).not.toHaveBeenCalled();
  if (image) fireEvent.load(image);
  act(() => visibility([{ isIntersecting: true }]));
  await waitFor(() => expect(jobs).toHaveLength(1));
  act(() => visibility([{ isIntersecting: false }]));
  await act(() => jobs[0]!());
  expect(mocks.render).not.toHaveBeenCalled();
  act(() => visibility([{ isIntersecting: true }]));
  await waitFor(() => expect(jobs).toHaveLength(2));
  const result = { displayUrl: 'data:image/webp;base64,AQ==', durableUrl: 'data:image/webp;base64,AQ==', renderedEdge: 480 };
  let finish!: (value: typeof result) => void;
  mocks.render.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  mocks.replace.mockResolvedValue({ status: 'unchanged' });
  const rendering = jobs[1]!();
  if (!hasStoredPreview) view.unmount();
  await act(async () => { finish(result); await rendering; });
  expect(mocks.render).toHaveBeenCalledOnce();
  if (hasStoredPreview) {
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe(result.displayUrl);
    expect(mocks.replace).not.toHaveBeenCalled();
  } else {
    expect(mocks.replace).toHaveBeenCalledWith('project', photo, result.durableUrl);
  }
});

it('neither renders again nor watches again when its picture loads, and still asks for a sharper one', async () => {
  const jobs: unknown[] = [];
  mocks.queue.mockImplementation((work: unknown) => { jobs.push(work); return Promise.resolve(); });
  let notify!: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void;
  let watched!: Element;
  const observed = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe(element: HTMLElement) {
      watched = element;
      observed();
      Object.defineProperties(element, { clientWidth: { value: 240, configurable: true }, clientHeight: { value: 160, configurable: true } });
    }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const photo: LibraryDocumentRef = { id: 'load', title: 'Photo', addedAt: 1, width: 6000, height: 4000, layerCount: 1,
    thumbnail: 'data:image/webp;base64,AA==', source: { kind: 'snapshot', tileDocumentId: 'load-once' } };
  const commits = vi.fn();
  const view = render(<Profiler id="thumbnail" onRender={commits}><ProjectGridThumbnail projectId="project" photo={photo} square={false} /></Profiler>);
  act(() => notify([{ isIntersecting: true, target: watched }]));
  expect(jobs).toHaveLength(0);
  const before = commits.mock.calls.length;
  fireEvent.load(view.container.querySelector('img')!);
  await waitFor(() => expect(jobs).toHaveLength(1));
  expect(commits).toHaveBeenCalledTimes(before);
  expect(observed).toHaveBeenCalledOnce();
});

it('reads a stored thumbnail only when its tile mounts, as an object URL, before any sharp render', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const createObjectURL = vi.fn(() => 'blob:stored-thumbnail');
  const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  const jobs: Array<() => Promise<void>> = [];
  mocks.queue.mockImplementation((work: () => Promise<void>) => { jobs.push(work); return Promise.resolve(); });
  let notify!: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void;
  let watched!: Element;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe(element: HTMLElement) {
      watched = element;
      Object.defineProperties(element, { clientWidth: { value: 240 }, clientHeight: { value: 160 } });
    }
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const stored: LibraryDocumentRef = { id: 'photo', title: 'Photo', addedAt: 1, width: 6000, height: 4000, layerCount: 1,
    thumbnail: 'data:image/png;base64,AAAA', source: { kind: 'snapshot', tileDocumentId: 'stored' } };
  await saveProject({ id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [stored] });
  const photo = (await loadProject('project'))!.documents[0]!;
  expect(createObjectURL).not.toHaveBeenCalled();

  const view = render(<ProjectGridThumbnail projectId="project" photo={photo} square={false} />);
  act(() => notify([{ isIntersecting: true, target: watched }]));
  expect(view.container.querySelector('svg')).toBeNull();
  // Until the stored thumbnail arrives, the tile waits for it instead of decoding the full photo.
  expect(jobs).toHaveLength(0);
  await waitFor(() => expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:stored-thumbnail'));
  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(jobs).toHaveLength(0);
  resetLibraryThumbnailUrlsForTests();
  Object.assign(URL, original);
});
