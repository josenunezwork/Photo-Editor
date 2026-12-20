// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { clearProjectDocumentLinks } from './projectDocumentLinkage';
import { reloadLatest } from './ProjectPhotoConflictNotice';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

const mocks = vi.hoisted(() => ({
  loadProjectStrict: vi.fn(),
  readLinkedFile: vi.fn(),
}));

vi.mock('@/lib/library/libraryDb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  loadProjectStrict: mocks.loadProjectStrict,
}));

vi.mock('@/lib/library/linkedSource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return {
    ...actual,
    readLinkedFile: (...args: Parameters<typeof actual.readLinkedFile>) => {
      mocks.readLinkedFile(...args);
      return actual.readLinkedFile(...args);
    },
  };
});

const snapshotPhoto: LibraryDocumentRef = {
  id: 'photo-1',
  title: 'Product Shot',
  width: 2,
  height: 2,
  layerCount: 1,
  addedAt: 1,
  thumbnail: null,
  source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'tile-v2-peer' },
};

const project: LibraryProject = {
  id: 'project-1',
  name: 'Catalogue',
  createdAt: 100,
  updatedAt: 200,
  documents: [snapshotPhoto],
};

let editorState: ReturnType<typeof useEditorStore.getState>;
let tabsState: ReturnType<typeof useDocumentTabsStore.getState>;

beforeEach(() => {
  editorState = useEditorStore.getState();
  tabsState = useDocumentTabsStore.getState();
  mocks.loadProjectStrict.mockResolvedValue(project);
});

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useEditorStore.setState(editorState, true);
  useDocumentTabsStore.setState(tabsState, true);
  vi.clearAllMocks();
});

describe('ProjectPhotoConflictNotice reloadLatest edge cases (two tabs on one document)', () => {
  // DEFECT D7: In reloadLatest (ProjectPhotoConflictNotice.tsx:70-76), after opening the newer
  // peer version in `latestTabId`, it calls `actions.closeDocumentTab(sourceTabId)`. When
  // `sourceTabId` is dirty and the close dialog switches focus back to `sourceTabId` (as
  // `useDocumentIO.closeDocumentTab` does on `save-to-project` or `switch-to-save` when saving
  // the stale tab refuses), `tabs.activeTabId` is now `sourceTabId` instead of `latestTabId`.
  // Because line 73 checks `tabs.activeTabId === latestTabId`, rollback skips closing
  // `latestTabId` and strands a duplicate tab on the tab strip!
  it.fails('closes the newly opened latestTabId during rollback even if closing the dirty stale tab switched activeTabId back to sourceTabId', async () => {
    const staleDoc = makeSingleLayerDocument();
    const latestDoc = makeSingleLayerDocument();

    useEditorStore.setState({ document: staleDoc, dirty: true, hubOpen: false });
    useDocumentTabsStore.setState({
      tabs: [{
        id: 'stale-tab',
        title: 'Product Shot',
        kind: 'document',
        dirty: true,
        memoryBytes: 0,
        session: { document: staleDoc, dirty: true },
      } as never],
      activeTabId: 'stale-tab',
    });

    const openLibrarySnapshotInTab = vi.fn(async (_tileId: string, title: string) => {
      useEditorStore.setState({ document: latestDoc, dirty: false });
      useDocumentTabsStore.setState((state) => ({
        tabs: [
          ...state.tabs,
          {
            id: 'latest-tab',
            title,
            kind: 'document',
            dirty: false,
            memoryBytes: 0,
            session: { document: latestDoc, dirty: false },
          } as never,
        ],
        activeTabId: 'latest-tab',
      }));
      return { opened: true as const, fidelity: 'editable' as const };
    });

    const closeDocumentTab = vi.fn(async (tabId: string) => {
      if (tabId === 'stale-tab') {
        // Mirrors useDocumentIO.closeDocumentTab's `save-to-project` / `switch-to-save` path:
        // activates `stale-tab` to attempt saving, then returns with `stale-tab` still open
        // because saving the stale tab is refused.
        useDocumentTabsStore.setState({ activeTabId: 'stale-tab' });
        useEditorStore.setState({ document: staleDoc, dirty: true });
        return;
      }
      const remaining = useDocumentTabsStore.getState().tabs.filter((tab) => tab.id !== tabId);
      useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
    });

    const actions = { openLibrarySnapshotInTab, closeDocumentTab } as unknown as CanvasActions;

    await expect(reloadLatest(actions, project, snapshotPhoto.id, staleDoc, 'stale-tab')).resolves.toBe(false);

    // Rollback must have closed the newly-opened `latest-tab` instead of stranding a duplicate tab.
    expect(closeDocumentTab).toHaveBeenCalledWith('latest-tab');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['stale-tab']);
  });

  it('refuses cleanly without opening a new tab when the peer replaced the photo with a remote placeholder', async () => {
    const staleDoc = makeSingleLayerDocument();
    const placeholderPhoto: LibraryDocumentRef = {
      ...snapshotPhoto,
      source: { kind: 'placeholder', reason: 'remote-pending' },
    };
    mocks.loadProjectStrict.mockResolvedValue({ ...project, documents: [placeholderPhoto] });

    useEditorStore.setState({ document: staleDoc, hubOpen: false });
    useDocumentTabsStore.setState({
      tabs: [{
        id: 'stale-tab',
        title: 'Product Shot',
        kind: 'document',
        dirty: true,
        memoryBytes: 0,
        session: { document: staleDoc, dirty: true },
      } as never],
      activeTabId: 'stale-tab',
    });

    const actions = { openLibrarySnapshotInTab: vi.fn(), closeDocumentTab: vi.fn() } as unknown as CanvasActions;
    await expect(reloadLatest(actions, project, snapshotPhoto.id, staleDoc, 'stale-tab')).rejects.toThrow(COPY.reloadFailed);
    expect(actions.openLibrarySnapshotInTab).not.toHaveBeenCalled();
    expect(mocks.readLinkedFile).not.toHaveBeenCalled();
    expect(actions.closeDocumentTab).not.toHaveBeenCalled();
  });

  it('refuses cleanly if the project was recreated with a different createdAt under the same id', async () => {
    const staleDoc = makeSingleLayerDocument();
    mocks.loadProjectStrict.mockResolvedValue({ ...project, createdAt: 999 });

    useEditorStore.setState({ document: staleDoc, hubOpen: false });
    useDocumentTabsStore.setState({
      tabs: [{
        id: 'stale-tab',
        title: 'Product Shot',
        kind: 'document',
        dirty: false,
        memoryBytes: 0,
        session: { document: staleDoc, dirty: false },
      } as never],
      activeTabId: 'stale-tab',
    });

    const actions = { openLibrarySnapshotInTab: vi.fn(), closeDocumentTab: vi.fn() } as unknown as CanvasActions;
    await expect(reloadLatest(actions, project, snapshotPhoto.id, staleDoc, 'stale-tab')).rejects.toThrow(COPY.reloadFailed);
    expect(actions.openLibrarySnapshotInTab).not.toHaveBeenCalled();
  });
});
