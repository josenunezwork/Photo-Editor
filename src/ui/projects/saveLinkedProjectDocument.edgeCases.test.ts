import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import { saveStorageFullPolicy, type NotificationAction, type NotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { clearProjectDocumentLinks, getProjectDocumentLink } from './projectDocumentLinkage';
import { resolveProjectCollectionSaveStatus } from './projectCollectionSaveStatus';
import { useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { saveCurrentDocument } from './saveLinkedProjectDocument';

function setupActiveStandaloneDocument(name: string) {
  const layer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
  const doc = createDocument({ name, width: 2, height: 2, layers: [layer] });
  useEditorStore.setState({
    document: doc,
    dirty: true,
    hubOpen: false,
    effectDraft: null,
    opacityDraft: null,
  });
  useDocumentTabsStore.setState({
    tabs: [{
      id: 'tab-standalone',
      title: name.trim() || 'Untitled',
      kind: 'document',
      dirty: true,
      memoryBytes: 0,
      session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true },
    }],
    activeTabId: 'tab-standalone',
    transitioning: false,
    automationLease: null,
    automationIsolation: null,
  });
  return doc;
}

describe('saveLinkedProjectDocument storage failure and concurrency edge cases', () => {
  let initialEditor: ReturnType<typeof useEditorStore.getState>;
  let initialTabs: ReturnType<typeof useDocumentTabsStore.getState>;
  let initialLibrary: ReturnType<typeof useLibraryStore.getState>;

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    initialEditor = useEditorStore.getState();
    initialTabs = useDocumentTabsStore.getState();
    initialLibrary = useLibraryStore.getState();
    clearProjectDocumentLinks();
  });

  afterEach(() => {
    clearProjectDocumentLinks();
    useEditorStore.setState(initialEditor, true);
    useDocumentTabsStore.setState(initialTabs, true);
    useLibraryStore.setState(initialLibrary, true);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // DEFECT D8a: In saveStandaloneProjectDocument (saveLinkedProjectDocument.ts:90-107), when
  // createProject() -> saveProject() throws a raw IndexedDB DOMException('QuotaExceededError'),
  // unlike saveProjectEdit.ts:106 it is NOT converted via storageFullErrorFor(...). Because
  // projectLinkedFailureMessage only checks `error instanceof StorageFullError`, the user is
  // shown the generic "Could not confirm the save" toast instead of the actionable "Storage is
  // full" message guiding them to free space.
  it('surfaces an actionable Storage is full message when createProject hits QuotaExceededError', async () => {
    const doc = setupActiveStandaloneDocument('Hero Shot');
    const showToast = vi.fn();

    const createProject = vi.fn(async () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    useLibraryStore.setState({ projects: [], createProject });

    const actions = {
      snapshotComposite: vi.fn(async () => ({
        dataUrl: 'data:image/png;base64,AA==',
        blob: new Blob(),
        width: 2,
        height: 2,
        sourceWidth: 2,
        sourceHeight: 2,
      })),
      captureLibrarySnapshot: vi.fn(async () => saveProjectDocumentSnapshotAtIdV1({
        document: doc,
        fidelity: 'editable',
        composite: { width: 2, height: 2, data: new Uint8Array(16).fill(128) },
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(128) }),
        readMaskPixels: () => null,
      }, 'library-doc-quota-test')),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const ok = await saveCurrentDocument(actions);
    expect(createProject).toHaveBeenCalledTimes(1);
    expect(ok).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    const [message, tone] = showToast.mock.calls[0] as [string, string];
    expect(tone).toBe('error');
    expect(message).toContain('Storage is full, so this photo was not saved. Your photo is unchanged.');
    const [, , action, , policy] = showToast.mock.calls[0] as unknown as [string, string, NotificationAction, undefined, NotificationPolicy];
    expect(policy).toEqual(saveStorageFullPolicy(doc.id));
    expect([action.label, action.second?.label]).toEqual([OPEN_PROJECTS_FOR_STORAGE, COPY.saveProjectAs]);
    action.second?.run();
    expect(useProjectDocumentLinkStore.getState().fileCopyRequest).toBe(doc);
  });

  // DEFECT D8b: In saveStandaloneProjectDocument (saveLinkedProjectDocument.ts:103), the finally
  // block runs `if (!committed) await discardFreshProjectDocumentSnapshotV1(saved)` without
  // catching cleanup errors when the primary failure is already a StorageFullError / quota error
  // (unlike saveProjectEdit.ts:110). If storage is broken/unavailable during cleanup, the cleanup
  // error replaces the StorageFullError and hides the storage-full message from the user.
  it('preserves the original StorageFullError message even if discarding the fresh snapshot also fails', async () => {
    const doc = setupActiveStandaloneDocument('Hero Shot 2');
    const showToast = vi.fn();
    const quotaError = new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, 65_536);

    const createProject = vi.fn(async () => {
      // Simulate IndexedDB becoming unavailable right as storage fills up so cleanup also throws.
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new Error('backing store unavailable');
        },
      });
      throw quotaError;
    });
    useLibraryStore.setState({ projects: [], createProject });

    const actions = {
      snapshotComposite: vi.fn(async () => ({
        dataUrl: 'data:image/png;base64,AA==',
        blob: new Blob(),
        width: 2,
        height: 2,
        sourceWidth: 2,
        sourceHeight: 2,
      })),
      captureLibrarySnapshot: vi.fn(async () => saveProjectDocumentSnapshotAtIdV1({
        document: doc,
        fidelity: 'editable',
        composite: { width: 2, height: 2, data: new Uint8Array(16).fill(128) },
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(128) }),
        readMaskPixels: () => null,
      }, 'library-doc-quota-cleanup-test')),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const ok = await saveCurrentDocument(actions);
    expect(createProject).toHaveBeenCalledTimes(1);
    expect(ok).toBe(false);
    expect(showToast).toHaveBeenCalledWith(quotaError.message, 'error', expect.objectContaining({ label: OPEN_PROJECTS_FOR_STORAGE }), undefined, saveStorageFullPolicy(doc.id));
  });

  it('refuses a concurrent second standalone save while the first save holds the project work lease', async () => {
    const doc = setupActiveStandaloneDocument('  "Odd / Name" 🎨  ');
    const showToast = vi.fn();
    let releaseSnapshot = null as (() => void) | null;
    const snapshotGate = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
    let snapshotStarted = null as (() => void) | null;
    const started = new Promise<void>((resolve) => { snapshotStarted = resolve; });

    const actions = {
      snapshotComposite: vi.fn(async () => {
        snapshotStarted?.();
        await snapshotGate;
        return {
          dataUrl: 'data:image/png;base64,AA==',
          blob: new Blob(),
          width: 2,
          height: 2,
          sourceWidth: 2,
          sourceHeight: 2,
        };
      }),
      captureLibrarySnapshot: vi.fn(async () => saveProjectDocumentSnapshotAtIdV1({
        document: doc,
        fidelity: 'editable',
        composite: { width: 2, height: 2, data: new Uint8Array(16).fill(99) },
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(99) }),
        readMaskPixels: () => null,
      }, 'library-doc-concurrent-test')),
      showToast,
      saveProject: vi.fn(async () => true),
    };

    const first = saveCurrentDocument(actions);
    await started;
    // The status bar has something to say while the first save runs, though no project exists yet.
    expect(resolveProjectCollectionSaveStatus(doc, [])).toEqual({ state: 'saving', projectName: doc.name.trim() });

    // A second overlapping save must be refused cleanly with saveBusy without minting a second project.
    const secondOk = await saveCurrentDocument(actions);
    expect(secondOk).toBe(false);
    expect(resolveProjectCollectionSaveStatus(doc, [])?.state).toBe('saving');
    expect(showToast).toHaveBeenCalledWith(COPY.saveBusy, 'info');

    releaseSnapshot?.();
    const firstOk = await first;
    expect(firstOk).toBe(true);
    expect(getProjectDocumentLink(doc.id)).toBeDefined();
    expect(resolveProjectCollectionSaveStatus(doc, useLibraryStore.getState().projects)?.state).toBe('saved');
  });
});
