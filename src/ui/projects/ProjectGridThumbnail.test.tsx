// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectGridThumbnail } from './ProjectGridThumbnail';

const mocks = vi.hoisted(() => ({ queue: vi.fn(), render: vi.fn(), replace: vi.fn() }));
vi.mock('@/lib/library/projectGridThumbnails', () => ({
  gridThumbnailEdge: () => 480,
  queueGridThumbnail: mocks.queue,
  renderSharpGridThumbnail: mocks.render,
  replaceGridThumbnail: mocks.replace,
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('shows the stored derivative immediately and skips tiles hidden while waiting, then retries on return', async () => {
  let visibility!: (entries: Array<{ isIntersecting: boolean }>) => void;
  const jobs: Array<() => Promise<void>> = [];
  mocks.queue.mockImplementation((work: () => Promise<void>) => { jobs.push(work); return Promise.resolve(); });
  mocks.render.mockResolvedValue(null);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof visibility) { visibility = callback; }
    observe(element: HTMLElement) {
      Object.defineProperties(element, { clientWidth: { value: 240 }, clientHeight: { value: 160 } });
    }
    disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const photo: LibraryDocumentRef = { id: 'photo', title: 'Photo', addedAt: 1, width: 6000, height: 4000, layerCount: 1,
    thumbnail: 'data:image/webp;base64,AA==', source: { kind: 'snapshot', tileDocumentId: 'offscreen' } };
  const view = render(<ProjectGridThumbnail projectId="project" photo={photo} square={false} />);
  const image = view.container.querySelector('img')!;
  expect(image.getAttribute('src')).toBe(photo.thumbnail);
  expect(mocks.render).not.toHaveBeenCalled();
  fireEvent.load(image);
  act(() => visibility([{ isIntersecting: true }]));
  await waitFor(() => expect(jobs).toHaveLength(1));
  act(() => visibility([{ isIntersecting: false }]));
  await act(() => jobs[0]!());
  expect(mocks.render).not.toHaveBeenCalled();
  act(() => visibility([{ isIntersecting: true }]));
  await waitFor(() => expect(jobs).toHaveLength(2));
  await act(() => jobs[1]!());
  expect(mocks.render).toHaveBeenCalledOnce();
});
