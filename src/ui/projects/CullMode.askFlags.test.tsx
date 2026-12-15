// @vitest-environment jsdom
// Cull over real storage while Ask checks linked photos, with real time between key presses.
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CullMode } from './CullMode';
import { flagProjectTriage } from './projectTriageActions';

const FILE = new File(['abc'], 'photo.jpg', { type: 'image/jpeg', lastModified: 7 });
const files = vi.hoisted(() => ({ read: null as null | (() => Promise<unknown>) }));
vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => null }));
vi.mock('@/lib/library/linkedSource', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  readLinkedFile: () => files.read!(),
}));
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const initial = useLibraryStore.getState();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); useProjectTriageStore.setState({ view: null }); useLibraryStore.setState(initial); });

async function open(id: string) {
  const linked = (ref: string): LibraryDocumentRef => ({ id: ref, title: `Photo ${ref}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'handle', handle: { kind: 'file', name: `${ref}.jpg` } as FileSystemFileHandle } });
  const photo = (id: string): LibraryDocumentRef => {
    const ref = linked(id);
    return { ...ref, photoMeasurements: { sourceKey: photoMeasurementSourceKey(ref), fileKey: photoMeasurementFileKey(FILE), evidence: {
      version: 1, hash: '0'.repeat(16), sharpness: 1, noise: 1, exposure: { mean: 1, median: 1, highlightsClipped: 0, shadowsClipped: 0 }, colourCast: { strength: 0 } } as never } };
  };
  const project = await saveProject({ id, name: 'Linked', createdAt: 1, updatedAt: 1, documents: IDS.map(photo) });
  useLibraryStore.setState({ hydrated: true, projects: [project], cullRequest: { source: 'library', projectId: id, initialIndex: 0, documentIds: IDS } });
  const offer = captureTriageFlagChange(project, IDS, 'reject')!;
  useProjectTriageStore.setState({ view: { projectId: id, createdAt: 1, token: {}, phase: 'ready', done: 6, total: 6, undo: null, message: null, busy: false,
    result: { photos: IDS.map(ref => ({ id: ref })) } as never,
    offer } });
  render(<CullMode />);
}
const marks = async (id: string) => (await loadProjectStrict(id))!.documents.map(doc => [doc.rating ?? null, doc.flag ?? null]);

it('saves every Cull rating at once while Ask is still reading linked photos, then Ask’s flags', async () => {
  files.read = () => new Promise(resolve => setTimeout(() => resolve({ ok: true, file: FILE }), 300));
  await open('cull-ask');
  let flagged!: Promise<void>;
  act(() => { flagged = flagProjectTriage(); });
  for (const key of ['5', '4', '3', '2', '1']) {
    fireEvent.keyDown(window, { key });
    await wait(150);
  }
  fireEvent.keyDown(window, { key: 'Escape' });
  await wait(50);
  expect(useLibraryStore.getState().cullRequest).toBeNull();
  expect(await marks('cull-ask')).toEqual([[5, null], [4, null], [3, null], [2, null], [1, null], [null, null]]);
  expect(useProjectTriageStore.getState().view?.busy).toBe(true);
  await act(async () => { await flagged; });
  expect(await marks('cull-ask')).toEqual([[5, 'reject'], [4, 'reject'], [3, 'reject'], [2, 'reject'], [1, 'reject'], [null, 'reject']]);
  expect(useProjectTriageStore.getState().view?.message).toBe(PHOTO_TRIAGE_COPY.flagsSaved);
});

it('gives up with nothing flagged when a linked photo never answers, so Undo is not held back for good', async () => {
  await open('cull-stuck');
  let asked!: () => void;
  const reading = new Promise<void>(resolve => { asked = resolve; });
  files.read = () => { asked(); return new Promise(() => undefined); };
  const realSetTimeout = globalThis.setTimeout;
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => realSetTimeout(run, ms && ms >= 1_000 ? 100 : ms)) as never);
  const flagged = flagProjectTriage();
  await reading;
  expect(useProjectTriageStore.getState().view?.busy).toBe(true);
  await act(async () => { await flagged; });
  spy.mockRestore();
  expect(useProjectTriageStore.getState().view).toMatchObject({ busy: false, undo: null, message: PHOTO_TRIAGE_COPY.flagFailed });
  expect((await marks('cull-stuck')).every(([, flag]) => flag === null)).toBe(true);
});
