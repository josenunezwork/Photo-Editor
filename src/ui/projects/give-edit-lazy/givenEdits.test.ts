// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { CopiedAdjustment } from '@/state/adjustmentClipboardStore';
import { closeGiveEdit, GIVEN_EDITS_KEY, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { forgetGivenEdit, givenEditOf, rememberGivenEdit, watchForLatePhotos } from './givenEdits';

const library = useLibraryStore.getState();
const photo = (id: string, addedAt: number, more: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({ id, title: id, width: 2, height: 2, layerCount: 1, addedAt,
  thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id, fidelity: 'editable' }, ...more });
const project = (...documents: LibraryDocumentRef[]): LibraryProject => ({ id: 'p', name: 'Set', createdAt: 1, updatedAt: 1, documents });
const light: CopiedAdjustment = { node: { id: 'n', type: 'exposure', params: { exposure: 1 }, enabled: true }, label: 'Exposure', bound: null, layer: null };
const given = { projectId: 'p', createdAt: 1, at: 100, toldUpTo: 100, fromPhotoId: 'a', photoName: 'a', items: [light] };
const showToast = vi.fn();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear();
  useLibraryStore.setState({ projects: [project(photo('a', 1))] });
  stop = watchForLatePhotos(() => showToast);
});
afterEach(() => { stop(); forgetGivenEdit('p'); closeGiveEdit(); showToast.mockClear(); useLibraryStore.setState(library, true); vi.useRealTimers(); });

const arrive = (...documents: LibraryDocumentRef[]) => { useLibraryStore.setState({ projects: [project(photo('a', 1), ...documents)] }); vi.advanceTimersByTime(3_000); };

it('offers the edit once to photos that came later, ticking those alone', () => {
  rememberGivenEdit(given);
  arrive(photo('b', 200), photo('c', 201, { flag: 'reject' }));
  expect(showToast).toHaveBeenCalledTimes(1);
  (showToast.mock.calls[0]![2] as { run: () => void }).run();
  expect(useGiveEditStore.getState().request).toMatchObject({ projectId: 'p', fromPhotoId: 'a', photoIds: ['b'], copied: { items: [light] } });
  arrive(photo('b', 200, { rating: 3 }));
  expect(showToast).toHaveBeenCalledTimes(1);
});

it('offers it to a photo whose edit a newer file took off, and not to a namesake of a photo that never had it', () => {
  rememberGivenEdit(given);
  const version = { id: 'v', tileDocumentId: 'edit', savedAt: 210, estimatedBytes: 1, revisionAtSave: 1 };
  arrive(photo('mug', 2, { sourceByteHash: 'x' }), photo('mug-again', 205, { title: 'mug' }),
    photo('hat', 3, { sourceByteHash: 'x', versions: [version], replacedSource: { tileDocumentId: 'hat', archivedVersionId: 'v', priorVersionIds: ['v'] } }));
  (showToast.mock.calls[0]![2] as { run: () => void }).run();
  expect(useGiveEditStore.getState().request).toMatchObject({ photoIds: ['hat'] });
});

it('offers nothing without a given edit, or after it was taken back', () => {
  arrive(photo('b', 200));
  rememberGivenEdit(given);
  forgetGivenEdit('p');
  arrive(photo('b', 200), photo('c', 300));
  expect(showToast).not.toHaveBeenCalled();
});

it('is kept over a reload, and a damaged record is not used', async () => {
  rememberGivenEdit(given);
  const stored = localStorage.getItem(GIVEN_EDITS_KEY)!;
  vi.resetModules();
  const fresh = await import('./givenEdits');
  expect(fresh.givenEditOf({ id: 'p', createdAt: 1 })).toMatchObject({ photoName: 'a', items: [{ label: 'Exposure' }] });
  localStorage.setItem(GIVEN_EDITS_KEY, stored.replace('"exposure":1', '"exposure":"x"'));
  expect(fresh.givenEditOf({ id: 'p', createdAt: 1 })).toBeNull();
  expect(givenEditOf({ id: 'p', createdAt: 2 })).toBeNull();
});
