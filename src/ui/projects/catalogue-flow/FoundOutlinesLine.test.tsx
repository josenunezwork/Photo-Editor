// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { FoundOutlinesLine } from './FoundOutlinesLine';

const place = { left: 0, top: 0, right: 0.5, bottom: 0.5 };
const review = vi.hoisted(() => ({ openHeldPhoto: vi.fn(), keepShownOutline: vi.fn(async () => undefined), runWithShownOutline: vi.fn(async () => null) }));
vi.mock('@/ui/projects/project-methods-lazy/showProductReview', () => review);
vi.mock('@/ui/projects/away/objectModelAsk', () => ({ useObjectModelAsk: () => ({ state: 'on-device' }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel', () => ({ canShowNeedCheckProduct: () => true }));

afterEach(cleanup);

it('stores and runs nothing before the person has looked, then only the outlines they left, and hands on the wrong ones alone', async () => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
  // `cut` would be held even with a yes; `torn` starts out marked wrong.
  const looks: Record<string, object> = { good: { places: [place], stop: null, faults: [] }, bad: { places: [], stop: null, faults: [] },
    torn: { places: [], stop: null, faults: [{ reason: 'part-torn', place, seen: place }] }, cut: { places: [], stop: 'background-residual', faults: [] } };
  review.openHeldPhoto.mockImplementation(async ({ documentRefId }: { documentRefId: string }) => ({ shown: null, session: { photo: { width: 2, height: 2 },
    whole: async () => new Uint8Array(4).fill(255), look: async () => looks[documentRefId], picture: async () => ({ blob: new Blob(), places: [] }) } }));
  const ids = Object.keys(looks), held = ids.map((documentRefId, ordinal) => ({ documentRefId, ordinal }) as unknown as ProjectMethodResultRow), onShow = vi.fn();
  render(<FoundOutlinesLine held={held} jobId="job" onShow={onShow} waiting={false} project={{ id: 'p', createdAt: 1, documents: ids.map(id => ({ id, title: id })) } as unknown as LibraryProject} />);
  await waitFor(() => expect(review.openHeldPhoto).toHaveBeenCalledTimes(4));
  fireEvent.click(await screen.findByRole('button', { name: 'Check Them Together' }));
  const wrong = await screen.findByRole('button', { name: 'bad: the outline is wrong' });
  expect(document.querySelectorAll('[data-found-outline]')).toHaveLength(3);
  fireEvent.click(wrong);
  expect(review.keepShownOutline).not.toHaveBeenCalled();
  expect(review.runWithShownOutline).not.toHaveBeenCalled();
  // Closing the page keeps what was pressed.
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(document.querySelector('[data-found-outline]')).toBeNull());
  fireEvent.click(await screen.findByRole('button', { name: 'Check Them Together' }));
  expect((await screen.findByRole('button', { name: 'bad: the outline is wrong' })).getAttribute('aria-pressed')).toBe('true');

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use the Other 1' })));
  expect(review.keepShownOutline).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documentRefId: 'good' }), expect.objectContaining({ places: [place] }));
  await waitFor(() => expect(review.runWithShownOutline).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documentRefId: 'good' })));
  expect(onShow.mock.calls[0]![0].map((row: ProjectMethodResultRow) => row.documentRefId)).toEqual(['bad', 'torn']);
});
