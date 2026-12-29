// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { passSwapHold } from '@/test/passSwapHold';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { FoundOutlinesLine } from './FoundOutlinesLine';

const place = { left: 0, top: 0, right: 0.5, bottom: 0.5 };
const review = vi.hoisted(() => ({ openHeldPhoto: vi.fn(), runWithShownOutline: vi.fn(async (_: { documentRefId: string }) => null) }));
vi.mock('@/ui/projects/project-methods-lazy/showProductReview', () => review);
vi.mock('@/ui/projects/away/objectModelAsk', () => ({ useObjectModelAsk: () => ({ state: 'on-device' }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel', () => ({ canShowNeedCheckProduct: () => true }));

const GOOD = { places: [place], stop: null, faults: [] }, TORN = { places: [], stop: null, faults: [{ reason: 'part-torn', place, seen: place }] };
const keep = vi.fn(async (_id: string, _outline: unknown) => true), newer = new Set<string>(), onShow = vi.fn();
const ran = () => review.runWithShownOutline.mock.calls.map(([{ documentRefId }]) => documentRefId);
const use = () => document.querySelector<HTMLButtonElement>('[data-found-outlines-use]')!;
const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-found-outline]')].map(({ dataset }) => dataset.foundOutline);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); newer.clear(); });

/** The page for these held photos, once each was opened. `shown`: the person showed an outline for it before. */
async function page(jobId: string, looks: Record<string, object>, shown: readonly string[] = []) {
  review.openHeldPhoto.mockImplementation(async ({ documentRefId: id }: { documentRefId: string }) => ({ shown: shown.includes(id) ? new Uint8Array(4).fill(255) : null,
    beside: { keep: (outline: unknown) => keep(id, outline), hasNewer: async () => newer.has(id) },
    session: { photo: { width: 2, height: 2 }, whole: async () => new Uint8Array(4).fill(255), look: async () => looks[id], picture: async () => ({ blob: new Blob(), places: [] }) } }));
  const ids = Object.keys(looks), held = ids.map((documentRefId, ordinal) => ({ documentRefId, ordinal }) as unknown as ProjectMethodResultRow);
  const project = { id: 'p', createdAt: 1, documents: ids.map(id => ({ id, title: id })) } as unknown as LibraryProject;
  const line = (waiting: boolean) => <FoundOutlinesLine held={held} jobId={jobId} onShow={onShow} project={project} waiting={waiting} />;
  const { rerender } = render(line(false));
  await waitFor(() => expect(review.openHeldPhoto).toHaveBeenCalledTimes(ids.length));
  return (waiting: boolean) => rerender(line(waiting));
}
const openPage = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Check Them Together' })); await waitFor(() => expect(use()).not.toBeNull()); await passSwapHold(); };

it('stores and runs nothing before the person has looked, then only the outlines they left, and hands on the wrong ones alone', async () => {
  // `cut` would be held even with a yes; `torn` starts out left out.
  await page('looked', { good: GOOD, bad: { places: [], stop: null, faults: [] }, torn: TORN, cut: { places: [], stop: 'background-residual', faults: [] } });
  await openPage();
  expect(tiles()).toEqual(['good', 'bad', 'torn']);
  fireEvent.click(screen.getByRole('button', { name: 'bad: the outline is wrong' }));
  expect(keep).not.toHaveBeenCalled();
  expect(ran()).toEqual([]);
  // Closing the page keeps what was pressed.
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(tiles()).toEqual([]));
  await openPage();
  expect(screen.getByRole('button', { name: 'bad: the outline is wrong' }).getAttribute('aria-pressed')).toBe('true');

  await act(async () => fireEvent.click(use()));
  expect(keep).toHaveBeenCalledExactlyOnceWith('good', expect.objectContaining({ places: [place] }));
  await waitFor(() => expect(ran()).toEqual(['good']));
  expect(onShow.mock.calls[0]![0].map((row: ProjectMethodResultRow) => row.documentRefId)).toEqual(['bad', 'torn']);
});

it('takes no page the person has not seen, by a double-click or a key held down', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  await page('unseen', Object.fromEntries(ids.map(id => [id, GOOD])));
  await openPage();
  expect(tiles()).toEqual(ids.slice(0, 10));
  await act(async () => { fireEvent.click(use()); });
  await act(async () => { fireEvent.click(use()); });
  expect(tiles()).toEqual(ids.slice(10));
  expect(keep.mock.calls.map(([id]) => id)).toEqual(ids.slice(0, 10));
  await passSwapHold();
  // A browser turns every repeat of a held Enter key into a click, unless the key press is refused.
  const repeat = createEvent.keyDown(use(), { key: 'Enter', repeat: true });
  fireEvent(use(), repeat);
  expect(repeat.defaultPrevented).toBe(true);
  await act(async () => { fireEvent.click(use()); });
  expect(keep.mock.calls.map(([id]) => id)).toEqual(ids);
});

it('leaves a torn outline out however often its picture is pressed, and takes it in by its own words', async () => {
  await page('torn', { good: GOOD, torn: TORN, taken: TORN });
  await openPage();
  fireEvent.click(screen.getByRole('button', { name: 'torn: the outline is wrong' }));
  fireEvent.click(screen.getByRole('button', { name: 'taken: use it anyway' }));
  await act(async () => fireEvent.click(use()));
  expect(keep.mock.calls.map(([id]) => id)).toEqual(['good', 'taken']);
});

it('offers photos again whose look never ran because the window was closed, a torn one as taken in', async () => {
  await page('closed', { good: GOOD, torn: TORN }, ['good', 'torn']);
  await openPage();
  await act(async () => fireEvent.click(use()));
  await waitFor(() => expect(ran()).toEqual(['good', 'torn']));
});

it('never puts its own outline over one drawn by hand since', async () => {
  const setWaiting = await page('hand', { drawn: GOOD, elsewhere: GOOD });
  await screen.findByRole('button', { name: 'Check Them Together' });
  // Show the Product stood open and the person drew this one: it is found again, from their outline.
  setWaiting(true);
  newer.add('drawn');
  setWaiting(false);
  await waitFor(() => expect(review.openHeldPhoto).toHaveBeenCalledTimes(3));
  expect(review.openHeldPhoto.mock.calls[2]![0].documentRefId).toBe('drawn');
  await openPage();
  // The other one was drawn in a second window a moment ago: the store refuses, and no look runs on what was not on screen.
  keep.mockImplementation(async id => id !== 'elsewhere');
  await act(async () => fireEvent.click(use()));
  await waitFor(() => expect(review.openHeldPhoto).toHaveBeenCalledTimes(4));
  expect(ran()).toEqual(['drawn']);
  expect(review.openHeldPhoto.mock.calls[3]![0].documentRefId).toBe('elsewhere');
});
