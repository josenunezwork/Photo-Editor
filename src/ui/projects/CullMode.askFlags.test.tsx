// @vitest-environment jsdom
// Cull over real storage while Ask checks linked photos. A case decides itself when a file answers and when the check's
// limit on silence runs out: on a busy machine real delays run out in another order.
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CullMode } from './CullMode';
import { flagProjectTriage, reviewProjectPhotosAgain } from './projectTriageActions';
// Loaded with the file, not at the first press.
import './projectTriageReview';
import '@/lib/library/cull-preview-lazy/cullFilePreview';

const FILE = new File(['abc'], 'photo.jpg', { type: 'image/jpeg', lastModified: 7 });
const files = vi.hoisted(() => ({ read: null as null | (() => Promise<unknown>) }));
const evidence = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('./projectPhotoSubjectEvidence', () => ({ readProjectPhotoEvidence: evidence.read }));
vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => null }));
vi.mock('@/lib/library/linkedSource', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile: () => files.read!(),
}));
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

/** Holds the check's 10 s limit on silence: `fire` lets it run out, `armed` counts how often an answer started it anew. */
function holdSilenceLimit() {
  const live = new Map<number, () => void>();
  let armed = 0;
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== 10_000) return start(run, ms, ...rest);
    armed += 1; live.set(-armed, run); return -armed;
  }) as never);
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((id: number) => { if (!live.delete(id)) stop(id); }) as never);
  return { armed: () => armed, fire: () => { for (const run of [...live.values()]) run(); } };
}
const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const initial = useLibraryStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); useProjectTriageStore.setState({ view: null }); useLibraryStore.setState(initial); });

async function open(id: string, ids = IDS) {
  const linked = (ref: string): LibraryDocumentRef => ({ id: ref, title: `Photo ${ref}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'handle', handle: { kind: 'file', name: `${ref}.jpg` } as FileSystemFileHandle } });
  const photo = (id: string): LibraryDocumentRef => {
    const ref = linked(id);
    return { ...ref, photoMeasurements: { sourceKey: photoMeasurementSourceKey(ref), fileKey: photoMeasurementFileKey(FILE), evidence: {
      version: 1, hash: '0'.repeat(16), sharpness: 1, noise: 1, exposure: { mean: 1, median: 1, highlightsClipped: 0, shadowsClipped: 0 }, colourCast: { strength: 0 } } as never } };
  };
  const project = await saveProject({ id, name: 'Linked', createdAt: 1, updatedAt: 1, documents: ids.map(photo) });
  useLibraryStore.setState({ hydrated: true, projects: [project], cullRequest: { source: 'library', projectId: id, initialIndex: 0, documentIds: ids } });
  const offer = captureTriageFlagChange(project, ids, 'reject')!;
  useProjectTriageStore.setState({ view: { projectId: id, createdAt: 1, token: {}, phase: 'ready', done: 6, total: 6, undo: null, message: null, busy: false,
    scope: ids.slice(0, 2), result: { request: { kind: 'best', count: 1, portraits: false }, photos: ids.map(ref => ({ id: ref })) } as never,
    offer } });
  render(<CullMode />);
}
const marks = async (id: string) => (await loadProjectStrict(id))!.documents.map(doc => [doc.rating ?? null, doc.flag ?? null]);

it('saves every Cull rating at once while Ask is still reading linked photos, then Ask’s flags', async () => {
  holdSilenceLimit();
  let answer!: () => void;
  const answered = new Promise<void>(resolve => { answer = resolve; });
  files.read = () => answered.then(() => ({ ok: true, file: FILE }));
  await open('cull-ask');
  let flagged!: Promise<void>;
  act(() => { flagged = flagProjectTriage(); });
  for (const [index, key] of ['5', '4', '3', '2', '1'].entries()) {
    fireEvent.keyDown(window, { key });
    await waitFor(async () => expect((await marks('cull-ask'))[index]).toEqual([Number(key), null]), { timeout: 20_000 });
  }
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull(), { timeout: 20_000 });
  expect(await marks('cull-ask')).toEqual([[5, null], [4, null], [3, null], [2, null], [1, null], [null, null]]);
  expect(useProjectTriageStore.getState().view?.busy).toBe(true);
  await act(async () => { answer(); await flagged; });
  expect(await marks('cull-ask')).toEqual([[5, 'reject'], [4, 'reject'], [3, 'reject'], [2, 'reject'], [1, 'reject'], [null, 'reject']]);
  expect(useProjectTriageStore.getState().view?.message).toBe(PHOTO_TRIAGE_COPY.flagsSaved);
});

it('gives up with nothing flagged when a linked photo never answers, so Undo is not held back for good', async () => {
  await open('cull-stuck');
  let asked!: () => void;
  const reading = new Promise<void>(resolve => { asked = resolve; });
  files.read = () => { asked(); return new Promise(() => undefined); };
  const limit = holdSilenceLimit();
  const flagged = flagProjectTriage();
  await reading;
  expect(useProjectTriageStore.getState().view?.busy).toBe(true);
  await act(async () => { limit.fire(); await flagged; });
  expect(useProjectTriageStore.getState().view).toMatchObject({ busy: false, undo: null, message: PHOTO_TRIAGE_COPY.flagUnread });
  expect((await marks('cull-stuck')).every(([, flag]) => flag === null)).toBe(true);
});

it.each([
  ['finishes on a slow drive, however many files it reads', Infinity, PHOTO_TRIAGE_COPY.flagsSaved],
  ['gives up once a drive stops answering part way', 20, PHOTO_TRIAGE_COPY.flagUnread],
])('%s', async (_name, answers, message) => {
  await open('cull-slow', Array.from({ length: 40 }, (_, index) => `p${index}`));
  let asked = 0, stuck!: () => void;
  const silent = new Promise<void>(resolve => { stuck = resolve; });
  // Eight files are read at a time: once eight wait, nothing answers any more.
  files.read = () => { asked += 1; if (asked === answers + 8) stuck(); return asked <= answers ? Promise.resolve({ ok: true, file: FILE }) : new Promise(() => undefined); };
  const limit = holdSilenceLimit();
  const flagged = flagProjectTriage();
  await act(async () => {
    if (answers !== Infinity) { await silent; limit.fire(); }
    await flagged;
  });
  // Every answer starts the limit anew, so only silence ends the check, never the number of files.
  expect(limit.armed()).toBeGreaterThanOrEqual(Math.min(answers, 40));
  expect(useProjectTriageStore.getState().view).toMatchObject({ busy: false, message });
});

it('stops Review again, rather than review the whole project, when the reviewed photos have all left', async () => {
  await open('cull-left');
  act(() => useProjectTriageStore.setState(({ view }) => ({ view: { ...view!, scope: ['gone-1', 'gone-2'] } })));
  evidence.read.mockClear();
  await act(async () => { await reviewProjectPhotosAgain(); });
  expect(evidence.read).not.toHaveBeenCalled();
  expect(useProjectTriageStore.getState().view).toMatchObject({ phase: 'error', result: null, message: PHOTO_TRIAGE_COPY.photosLeft });
});

it('flags nothing when a photo was flagged by hand, then reviews the same photos again and flags them', async () => {
  files.read = async () => ({ ok: true, file: FILE });
  await open('cull-again');
  await act(async () => { await useLibraryStore.getState().setDocumentFlag('cull-again', 'a', 'pick'); });
  await act(async () => { await flagProjectTriage(); });
  expect(useProjectTriageStore.getState().view).toMatchObject({ busy: false, refused: 'changed', message: PHOTO_TRIAGE_COPY.flagFailed });
  expect((await marks('cull-again')).map(([, flag]) => flag)).toEqual(['pick', null, null, null, null, null]);
  const project = (await loadProjectStrict('cull-again'))!;
  evidence.read.mockResolvedValue(project.documents.slice(0, 2).map((ref, index) => ({ id: ref.id, title: ref.title, sourceKey: ref.photoMeasurements!.sourceKey,
    fileKey: ref.photoMeasurements!.fileKey, evidence: { ...ref.photoMeasurements!.evidence, width: 8, height: 8, sharpness: 100 * index + 1, exposure: { mean: 0.5, median: 0.5, highlightsClipped: 0, shadowsClipped: 0 } } })));
  await act(async () => { await reviewProjectPhotosAgain(); });
  expect(evidence.read).toHaveBeenCalledExactlyOnceWith('cull-again', expect.objectContaining({ ids: ['a', 'b'] }));
  expect(useProjectTriageStore.getState().view).toMatchObject({ phase: 'ready', message: null, scope: ['a', 'b'], result: { photos: [{ id: 'b' }] } });
  await act(async () => { await flagProjectTriage(); });
  expect((await marks('cull-again')).map(([, flag]) => flag)).toEqual(['pick', 'pick', null, null, null, null]);
});
