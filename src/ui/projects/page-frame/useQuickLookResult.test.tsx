// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectQuickLook } from '@/ui/projects/ProjectQuickLook';
import { quickLookReadsFullSize } from './quickLookFullSize';

const mocks = vi.hoisted(() => ({
  candidate: null as unknown,
  inspect: null as null | ((ordinal: number) => Promise<unknown>),
  released: [] as number[],
  disposed: 0,
}));
vi.mock('@/lib/automation/project/jobs/database', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/database')>()),
  automationJobsDatabase: { readMethodCandidate: async () => mocks.candidate },
}));
vi.mock('@/ui/projects/first-row/walkRasters', () => ({ loadWalkRasters: async () => mocks.inspect && {
  inspect: mocks.inspect, release: (ordinal: number) => { mocks.released.push(ordinal); }, dispose: () => { mocks.disposed += 1; },
} }));
vi.mock('@/lib/library/projectGridThumbnails', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectGridThumbnails')>()),
  projectPhotoPreviewFile: async () => new Blob(['photo']),
}));

const photo = { id: 'a', title: 'Photo a', width: 900, height: 600, layerCount: 1, thumbnail: null, addedAt: 1, storageBytes: 1,
  source: { kind: 'snapshot', tileDocumentId: 't-a', fidelity: 'editable' } } as unknown as LibraryDocumentRef;
const raster = (edge: number) => ({ rgba: new Uint8Array(edge * edge * 4), width: edge, height: edge });
const draft = (edge: number, deferred: boolean) => ({ candidate: { preview: raster(edge), ...(deferred ? { deferredRaster: true } : {}) } });
const run = { id: 'run', status: 'succeeded', createdAt: 1, updatedAt: 1, lease: null,
  plan: { kind: 'project-method-v1', target: { kind: 'project', projectId: 'p' }, projectMethod: { targets: [{ documentRefId: 'a' }, { documentRefId: 'b' }] } } } as unknown as AutomationJobRecord;

const quickLook = (shown = photo) => <TooltipProvider><ProjectQuickLook projectId="p" photo={shown} result={{ fromRun: true }} index={0} count={1}
  onClose={() => undefined} onNavigate={() => undefined} /></TooltipProvider>;
const show = () => render(quickLook());
/** The picture's width when it is drawn from pixels, its words, and what the corner says it is. */
const picture = () => screen.queryByRole<HTMLCanvasElement | HTMLImageElement>('img');
const drawnWidth = () => { const shown = picture(); return shown instanceof HTMLCanvasElement ? shown.width : null; };
const pressB = () => act(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'b' }); fireEvent.keyUp(document.activeElement ?? document.body, { key: 'b' }); });

beforeEach(() => {
  mocks.candidate = draft(64, true); mocks.inspect = null; mocks.released = []; mocks.disposed = 0;
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: () => undefined } as never);
  URL.createObjectURL = () => 'blob:photo'; URL.revokeObjectURL = () => undefined;
  useAutomationJobsStore.setState({ jobs: [run], hydrationState: 'ready' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

it('shows a Ready photo’s result, then the same result at full size, and B shows the stored photo', async () => {
  let finish: (value: unknown) => void = () => undefined;
  mocks.inspect = () => new Promise(resolve => { finish = resolve; });
  show();
  await waitFor(() => expect(drawnWidth()).toBe(64));
  await waitFor(() => expect(quickLookReadsFullSize()).toBe(true));
  await act(async () => finish({ result: { kind: 'full', record: draft(2000, false) } }));
  await waitFor(() => expect(drawnWidth()).toBe(2000));
  expect(quickLookReadsFullSize()).toBe(false);
  pressB();
  await waitFor(() => expect(picture()?.getAttribute('src')).toBe('blob:photo'));
  pressB();
  expect(drawnWidth()).toBe(2000);
});

it('gives up a full-size read that is still running when it closes', async () => {
  mocks.inspect = () => new Promise(() => undefined);
  const view = show();
  await waitFor(() => expect(quickLookReadsFullSize()).toBe(true));
  view.unmount();
  expect(quickLookReadsFullSize()).toBe(false);
  await waitFor(() => expect([mocks.released, mocks.disposed]).toEqual([[0], 1]));
});

it('falls back to the stored photo when the run’s draft is gone', async () => {
  mocks.candidate = null;
  show();
  await waitFor(() => expect(picture()?.getAttribute('src')).toBe('blob:photo'));
});

it('comes back to the same place at Actual Size once the next photo’s full size is in', async () => {
  let finish: (value: unknown) => void = () => undefined;
  mocks.inspect = () => new Promise(resolve => { finish = resolve; });
  const arrive = async () => {
    await waitFor(() => expect(quickLookReadsFullSize()).toBe(true));
    await act(async () => finish({ result: { kind: 'full', record: draft(2000, false) } }));
  };
  const view = show();
  await arrive();
  const viewport = document.querySelector<HTMLElement>('[data-quick-look-zoom]')!;
  // A browser drops the scroll position as soon as the content fits; jsdom keeps it.
  const place = { scrollLeft: 0, scrollTop: 0 };
  for (const side of ['scrollLeft', 'scrollTop'] as const) Object.defineProperty(viewport, side, {
    get: () => { if (viewport.dataset.quickLookZoom === 'fit') place[side] = 0; return place[side]; },
    set: (value: number) => { place[side] = value; },
  });
  act(() => { fireEvent.keyDown(document.body, { key: 'z' }); });
  viewport.scrollLeft = 240; viewport.scrollTop = 338;
  view.rerender(quickLook({ ...photo, id: 'b' }));
  await waitFor(() => expect(drawnWidth()).toBe(64));
  expect(viewport.dataset.quickLookZoom).toBe('fit');
  await arrive();
  expect([viewport.dataset.quickLookZoom, viewport.scrollLeft, viewport.scrollTop]).toEqual(['100', 240, 338]);
});
