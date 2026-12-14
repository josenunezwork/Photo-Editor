import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import {
  loadRecoverySession,
  noteRecoverySavepoint,
  saveTiledRecoverySession,
  type RecoveryProjectLink,
  type StoredSession,
} from '@/lib/platform/sessionRecovery';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useLibraryStore } from '@/state/libraryStore';

import { RECOVERY_STARTUP_NOTICE_COPY as copy } from './recoverySessionCopy';
import { recoveryCopyNewerThanSave, resolveRecoveryCopiesNewerThanSave, watchRecoveryCopiesNewerThanSave } from './recoverySessionNewer';

// "It has edits newer than the saved photo." follows the document as it is now: a project photo
// that still exists and is still the version the copy was based on (whether or not it was saved in
// the session that wrote the copy), never one whose project was deleted or whose saved photo moved
// ahead. Unlinked copies keep the recorded save time.
const CREATED = 1_700_000_000_000;
const HEAD = { tileDocumentId: 'tile-v1', revisionAtAdd: 3 };
const LINK: RecoveryProjectLink = { projectId: 'project-a', refId: 'ref-photo', projectCreatedAt: CREATED, head: HEAD };
const NEWER = ' It has edits newer than the saved photo.';

function photo(tileDocumentId = HEAD.tileDocumentId, revisionAtAdd = HEAD.revisionAtAdd) {
  return { id: 'ref-photo', source: { kind: 'snapshot', tileDocumentId }, revisionAtAdd };
}

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return { id: 'project-a', name: 'Spring', createdAt: CREATED, updatedAt: CREATED,
    documents: [photo()], ...overrides } as unknown as LibraryProject;
}

const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
const base = createDocument({ name: 'Honey jar', width: 1, height: 1, layers: [layer] });

async function checkpoint(tabId: string, document: Document, projectLink?: RecoveryProjectLink): Promise<StoredSession> {
  await saveTiledRecoverySession({
    document, savedSelections: EMPTY_SAVED_SELECTIONS, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }),
    readMaskPixels: () => null,
    ...(projectLink ? { projectLink } : {}),
  });
  const offered = await loadRecoverySession(tabId);
  if (!offered) throw new Error('no checkpoint');
  return offered;
}

const line = (session: StoredSession) => copy.single(session.name, 'just now', recoveryCopyNewerThanSave(session));

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useLibraryStore.setState({ hydrated: true, projects: [project()], hydrateLibrary: vi.fn(async () => true) });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('recovery notice: newer than the saved photo', () => {
  it('says it for a project photo edited after it was opened, with no save in that session', async () => {
    const session = await checkpoint('tab-first', { ...base, revision: base.revision + 1 }, LINK);
    await resolveRecoveryCopiesNewerThanSave([session]);
    expect(line(session).endsWith(NEWER)).toBe(true);
  });

  it('drops it once the project is deleted, even though a save time was recorded', async () => {
    noteRecoverySavepoint('tab-deleted', base, { savedSelections: EMPTY_SAVED_SELECTIONS, savedAt: Date.now() - 1000 });
    const session = await checkpoint('tab-deleted', { ...base, revision: base.revision + 1 }, LINK);
    useLibraryStore.setState({ projects: [] });
    await resolveRecoveryCopiesNewerThanSave([session]);
    expect(line(session).endsWith(NEWER)).toBe(false);
  });

  it('drops it when the project is in Recently deleted or the Library cannot be read', async () => {
    const trashed = await checkpoint('tab-trashed', { ...base, revision: base.revision + 1 }, LINK);
    const unread = await checkpoint('tab-unread', { ...base, revision: base.revision + 2 }, LINK);
    await resolveRecoveryCopiesNewerThanSave([trashed], async () => project({ deletedAt: CREATED + 5 }));
    await resolveRecoveryCopiesNewerThanSave([unread], async () => { throw new Error('blocked'); });
    expect(recoveryCopyNewerThanSave(trashed)).toBe(false);
    expect(recoveryCopyNewerThanSave(unread)).toBe(false);
  });

  it('drops it when the saved photo moved ahead of the copy (saved again later, or replaced)', async () => {
    const resaved = await checkpoint('tab-resaved', { ...base, revision: base.revision + 1 }, LINK);
    const replaced = await checkpoint('tab-replaced', { ...base, revision: base.revision + 1 }, LINK);
    useLibraryStore.setState({ projects: [project({ documents: [photo('tile-v2', 9)] } as Partial<LibraryProject>)] });
    await resolveRecoveryCopiesNewerThanSave([resaved]);
    await resolveRecoveryCopiesNewerThanSave([replaced], async () => project({ documents: [photo('tile-v3', 3)] } as Partial<LibraryProject>));
    expect(line(resaved).endsWith(NEWER)).toBe(false);
    expect(recoveryCopyNewerThanSave(replaced)).toBe(false);
  });

  it('claims nothing for a linked copy that recorded no base version', async () => {
    const { head: _head, ...headless } = LINK;
    const session = await checkpoint('tab-headless', { ...base, revision: base.revision + 1 }, headless);
    await resolveRecoveryCopiesNewerThanSave([session]);
    expect(recoveryCopyNewerThanSave(session)).toBe(false);
  });

  it('keeps the recorded save time for a photo not in a project', async () => {
    noteRecoverySavepoint('tab-file', base, { savedSelections: EMPTY_SAVED_SELECTIONS, savedAt: Date.now() - 1000 });
    const saved = await checkpoint('tab-file', { ...base, revision: base.revision + 1 });
    const neverSaved = await checkpoint('tab-never', { ...base, revision: base.revision + 1 });
    const load = vi.fn(async () => project());
    await resolveRecoveryCopiesNewerThanSave([saved, neverSaved], load);
    expect(recoveryCopyNewerThanSave(saved)).toBe(true);
    expect(recoveryCopyNewerThanSave(neverSaved)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('a request that is no longer current never overwrites the line a live request resolved', async () => {
    const session = await checkpoint('tab-stale', { ...base, revision: base.revision + 1 }, LINK);
    await resolveRecoveryCopiesNewerThanSave([session], undefined, () => true);
    expect(recoveryCopyNewerThanSave(session)).toBe(true);
    await resolveRecoveryCopiesNewerThanSave([session], undefined, () => false);
    let finishLoad!: (value: LibraryProject | null) => void;
    let current = true;
    const pending = resolveRecoveryCopiesNewerThanSave([session], () => new Promise((resolve) => { finishLoad = resolve; }), () => current);
    current = false;
    await Promise.resolve();
    finishLoad(null);
    await pending;
    expect(recoveryCopyNewerThanSave(session)).toBe(true);
  });

  it('the watcher catches a Library change that lands before it attaches, and stays quiet once stale', async () => {
    const session = await checkpoint('tab-early', { ...base, revision: base.revision + 1 }, LINK);
    await resolveRecoveryCopiesNewerThanSave([session]);
    expect(recoveryCopyNewerThanSave(session)).toBe(true);
    const onChange = vi.fn();
    const stop = watchRecoveryCopiesNewerThanSave([session], onChange, () => true);
    useLibraryStore.setState({ projects: [] });
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(recoveryCopyNewerThanSave(session)).toBe(false);
    stop();

    const other = await checkpoint('tab-quiet', { ...base, revision: base.revision + 1 }, LINK);
    useLibraryStore.setState({ projects: [project()] });
    await resolveRecoveryCopiesNewerThanSave([other]);
    const quiet = vi.fn();
    const stopQuiet = watchRecoveryCopiesNewerThanSave([other], quiet, () => false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    useLibraryStore.setState({ projects: [] });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(quiet).not.toHaveBeenCalled();
    expect(recoveryCopyNewerThanSave(other)).toBe(true);
    stopQuiet();
  });
});
