// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProject, loadRecentAssetsStrict, saveProject, saveRecentAsset } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { readRecoveryDeparture, recordRecoveryDeparture } from '@/lib/platform/recoveryDeparture';
import { getHiddenRecentWorkSnapshot, hideRecentWork, isRecentWorkHidden } from '@/lib/recent/hiddenRecentWork';
import { loadRecentFiles } from '@/lib/recent/recentFiles';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { RecentFilesDialog } from '@/ui/dialogs/RecentFilesDialog';
import { StartRecentRow } from '@/ui/hub/RecentsSection';
import { TooltipProvider } from '@/ui/primitives';
import { canRemoveRecentWork, recentWork, type RecentWork } from './recentWork';
import { removeRecentWork } from './removeRecentWork';

const RECENT_KEY = 'gimpshop.recentFiles.v1';
const HIDDEN_KEY = 'gimpshop.hiddenRecentWork.v1';
const handle = { kind: 'file', name: 'b.jpg' } as unknown as FileSystemFileHandle;

const clearRecoverySessionIfCurrentMock = vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'cleared');
const clearRecoverySessionMock = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);
vi.mock('@/lib/platform/lazySessionRecovery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/lazySessionRecovery')>();
  return {
    ...actual,
    clearReviewedRecoverySession: (...args: unknown[]) => clearRecoverySessionIfCurrentMock(...args),
    clearRecoverySession: (...args: unknown[]) => clearRecoverySessionMock(...args),
  };
});

function seedRecentFiles(names: string[]): void {
  const entries = names.map((name, index) => ({
    id: `image:${name}`,
    name,
    kind: 'image' as const,
    timestamp: 1_000 - index * 10,
  }));
  localStorage.setItem(RECENT_KEY, JSON.stringify(entries.map(({ name, kind, timestamp }) => ({ name, kind, timestamp }))));
  useEditorStore.setState({ recentFiles: entries });
}

function makeProject(): LibraryProject {
  return {
    id: 'proj-1',
    name: 'Autumn Shoot',
    createdAt: 100,
    updatedAt: 500,
    lastOpenedAt: 500,
    sync: { enabled: true, syncedAt: 400, remoteRev: 2, lastError: null, replacedRemoteAt: null },
    documents: [
      {
        id: 'doc-1',
        title: 'Jacket',
        width: 1200,
        height: 900,
        layerCount: 2,
        thumbnail: 'data:image/png;base64,AAAA',
        source: { kind: 'snapshot', tileDocumentId: 'tile-jacket-1', fidelity: 'editable' },
        addedAt: 200,
        lastOpenedAt: 500,
        versions: [
          { id: 'ver-1', tileDocumentId: 'tile-jacket-v0', savedAt: 450, estimatedBytes: 4096, revisionAtSave: 1 },
        ],
      },
    ],
  };
}

function Harness({ works }: { works: readonly RecentWork[] }) {
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  return (
    <div data-hub-section="start">
      <StartRecentRow
        count={8}
        onOpenRecent={() => undefined}
        onShowAll={() => undefined}
        onShowTab={() => undefined}
        recentAssets={recentAssets}
        works={works}
      />
    </div>
  );
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  sessionStorage.clear();
  clearRecoverySessionIfCurrentMock.mockReset();
  clearRecoverySessionIfCurrentMock.mockResolvedValue('cleared');
  clearRecoverySessionMock.mockReset();
  clearRecoverySessionMock.mockResolvedValue(true);
  useEditorStore.setState({ recentFiles: [] });
  useLibraryStore.setState({ projects: [], recentAssets: {}, hydrated: true, hydrationStatus: 'ready' });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('remove single photo from Recents', () => {
  it('removes only the chosen recent entry, keeps sibling entries, keeps open tabs, and moves focus to the next card', async () => {
    seedRecentFiles(['a.jpg', 'b.jpg', 'c.jpg']);
    for (const name of ['a.jpg', 'b.jpg', 'c.jpg']) {
      await saveRecentAsset({ id: `image:${name}`, handle, thumbnail: 'data:image/png;base64,AA==', updatedAt: 1 });
    }
    useLibraryStore.setState({
      recentAssets: {
        'image:a.jpg': { id: 'image:a.jpg', handle, updatedAt: 1 },
        'image:b.jpg': { id: 'image:b.jpg', handle, updatedAt: 1 },
        'image:c.jpg': { id: 'image:c.jpg', handle, updatedAt: 1 },
      },
    });

    const getWorks = () => recentWork(useEditorStore.getState().recentFiles, [], [], [], getHiddenRecentWorkSnapshot());
    const { rerender } = render(<Harness works={getWorks()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove b.jpg from Recents' }));

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancelButton);
    expect(screen.getByText(/file on your computer is never touched/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => {
      expect(loadRecentFiles().map((entry) => entry.name)).toEqual(['a.jpg', 'c.jpg']);
    });
    expect((await loadRecentAssetsStrict()).map((asset) => asset.id).sort()).toEqual(['image:a.jpg', 'image:c.jpg']);

    rerender(<Harness works={getWorks()} />);
    expect(document.activeElement).toBe(document.querySelector('[data-recent-card="image:c.jpg"]'));

    // An open dirty tab with an underlying recent file: only the Recents entry goes; the open tab stays untouched.
    useDocumentTabsStore.setState({
      tabs: [{ id: 'tab-a', title: 'a', kind: 'document', dirty: true } as never],
      activeTabId: 'tab-a',
    });
    const openTabWorks = recentWork(
      useEditorStore.getState().recentFiles,
      [],
      [],
      [{ id: 'tab-a', title: 'a', kind: 'document', dirty: true } as never],
      getHiddenRecentWorkSnapshot(),
    );
    const openWork = openTabWorks.find((work) => work.id === 'open:tab-a');
    expect(openWork?.kind).toBe('unsaved');
    await expect(removeRecentWork(openWork!)).resolves.toBe(true);
    expect(loadRecentFiles().map((entry) => entry.name)).toEqual(['c.jpg']);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['tab-a']);
    expect(clearRecoverySessionIfCurrentMock).not.toHaveBeenCalled();
  });

  it('keeps a copy, versions and Cloud backup that a project uses when removed from Recents', async () => {
    const project = makeProject();
    await saveProject(project);
    const savedBaseline = (await loadProject('proj-1'))!;
    // Jacket.jpg was opened before the project photo was saved (150 <= addedAt 200), so Recents folds it under the photo.
    localStorage.setItem(RECENT_KEY, JSON.stringify([
      { name: 'other.jpg', kind: 'image', timestamp: 990 },
      { name: 'Jacket.jpg', kind: 'image', timestamp: 150 },
    ]));
    useEditorStore.setState({ recentFiles: loadRecentFiles() });
    await saveRecentAsset({ id: 'image:Jacket.jpg', handle, updatedAt: 1 });
    await saveRecentAsset({ id: 'image:other.jpg', handle, updatedAt: 1 });
    useLibraryStore.setState({ projects: [savedBaseline] });

    const beforeWorks = recentWork(
      useEditorStore.getState().recentFiles,
      [savedBaseline],
      [],
      [],
      getHiddenRecentWorkSnapshot(),
    );
    const photoWork = beforeWorks.find((work) => work.kind === 'photo');
    expect(photoWork?.id).toBe('photo:proj-1:doc-1');
    expect(photoWork?.under?.kind).toBe('file');

    await expect(removeRecentWork(photoWork!)).resolves.toBe(true);

    // The photo disappears from Recents (along with its folded MRU file entry), while other recents stay.
    const afterWorks = recentWork(
      useEditorStore.getState().recentFiles,
      [savedBaseline],
      [],
      [],
      getHiddenRecentWorkSnapshot(),
    );
    expect(afterWorks.map((work) => work.id)).toEqual(['image:other.jpg']);
    expect((await loadRecentAssetsStrict()).map((asset) => asset.id)).toEqual(['image:other.jpg']);

    // The project, its snapshot copy, versions, thumbnail reference and Cloud sync metadata stay completely intact in IndexedDB.
    const storedProject = await loadProject('proj-1');
    expect(storedProject).toEqual(savedBaseline);

    // An unsaved recovery copy linked to the project photo deletes only the recovery copy, never the project photo.
    const recoveryWorks = recentWork(
      [],
      [savedBaseline],
      [{
        key: 'tab-rec',
        name: 'Jacket',
        savedAt: 900,
        link: { projectId: 'proj-1', refId: 'doc-1' },
        witness: { tabId: 'tab-rec', checkpointId: 'cp-1', tileDocumentId: 'recovery-v2/tab-rec' },
      }],
      [],
      getHiddenRecentWorkSnapshot(),
    );
    const unsavedWork = recoveryWorks.find((work) => work.id === 'unsaved:tab-rec');
    expect(unsavedWork).toBeTruthy();
    await expect(removeRecentWork(unsavedWork!)).resolves.toBe(true);
    expect(clearRecoverySessionIfCurrentMock).toHaveBeenCalledTimes(1);
    expect(await loadProject('proj-1')).toEqual(savedBaseline);

    // Re-opening the photo later advances its timestamp past the hidden marker and brings it back to Recents.
    const reopenedProject: LibraryProject = {
      ...savedBaseline,
      documents: [{ ...savedBaseline.documents[0]!, lastOpenedAt: 2_000 }],
    };
    const reopenedWorks = recentWork([], [reopenedProject], [], [], getHiddenRecentWorkSnapshot());
    expect(reopenedWorks.map((work) => work.id)).toEqual(['photo:proj-1:doc-1']);
  });

  it('changes nothing when cancelled by Cancel button or Escape key', async () => {
    seedRecentFiles(['a.jpg', 'b.jpg']);
    for (const name of ['a.jpg', 'b.jpg']) {
      await saveRecentAsset({ id: `image:${name}`, handle, updatedAt: 1 });
    }
    const works = recentWork(useEditorStore.getState().recentFiles, [], [], [], getHiddenRecentWorkSnapshot());
    render(<Harness works={works} />);

    // Cancel via button
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.jpg from Recents' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(document.querySelector('[data-recent-card="image:a.jpg"]'));

    // Cancel via Escape after opening with Delete key
    const cardB = document.querySelector<HTMLElement>('[data-recent-card="image:b.jpg"]')!;
    cardB.focus();
    fireEvent.keyDown(cardB, { key: 'Delete' });
    const confirmRegion = screen.getByRole('region', { name: 'Confirm removing b.jpg from Recents' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(confirmRegion, { key: 'Escape' });
    expect(document.activeElement).toBe(document.querySelector('[data-recent-card="image:b.jpg"]'));

    // Nothing was deleted or written.
    expect(loadRecentFiles().map((entry) => entry.name)).toEqual(['a.jpg', 'b.jpg']);
    expect((await loadRecentAssetsStrict()).map((asset) => asset.id).sort()).toEqual(['image:a.jpg', 'image:b.jpg']);
    expect(localStorage.getItem(HIDDEN_KEY)).toBeNull();
    expect(clearRecoverySessionIfCurrentMock).not.toHaveBeenCalled();
  });

  it('refuses unverified legacy recovery deletion, forgets departure on verified deletion, and survives folded cleanup failure', async () => {
    // Legacy unwitnessed recovery copy: never falls back to unguarded clearRecoverySession.
    const [legacyWork] = recentWork([], [], [{ key: 'tab-legacy', name: 'Legacy', savedAt: 900 }]);
    expect(legacyWork?.kind).toBe('unsaved');
    expect(canRemoveRecentWork(legacyWork!)).toBe(false);
    await expect(removeRecentWork(legacyWork!)).resolves.toBe(false);
    expect(clearRecoverySessionMock).not.toHaveBeenCalled();
    expect(clearRecoverySessionIfCurrentMock).not.toHaveBeenCalled();

    // Verified recovery copy: clears departure and still reports committed even if folded localStorage cleanup fails.
    recordRecoveryDeparture([['tab-rec', ['cp-1']]]);
    const project = makeProject();
    const [verifiedWork] = recentWork([], [project], [{
      key: 'tab-rec',
      name: 'Jacket',
      savedAt: 900,
      link: { projectId: 'proj-1', refId: 'doc-1' },
      witness: { tabId: 'tab-rec', checkpointId: 'cp-1', tileDocumentId: 'recovery-v2/tab-rec' },
    }]);
    expect(canRemoveRecentWork(verifiedWork!)).toBe(true);
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    await expect(removeRecentWork(verifiedWork!)).resolves.toBe(true);
    setItemSpy.mockRestore();
    expect(clearRecoverySessionIfCurrentMock).toHaveBeenCalledTimes(1);
    expect(readRecoveryDeparture().has('tab-rec')).toBe(false);

    // Hiding a 65th photo brings none of the others back.
    for (let i = 0; i < 64; i += 1) {
      expect(hideRecentWork(`photo:p:${i}`, 10_000 + i)).toBe(true);
    }
    expect(hideRecentWork('photo:p:older', 500)).toBe(true);
    expect(isRecentWorkHidden(getHiddenRecentWorkSnapshot(), 'photo:p:older', 500)).toBe(true);
    expect(isRecentWorkHidden(getHiddenRecentWorkSnapshot(), 'photo:p:0', 10_000)).toBe(true);
  });

  it('cancels inline row confirmation in Open Recent with Escape without closing the dialog', async () => {
    seedRecentFiles(['a.jpg', 'b.jpg']);
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <RecentFilesDialog
          entries={useEditorStore.getState().recentFiles}
          onClear={() => undefined}
          onOpenChange={onOpenChange}
          onOpenFile={async () => ({ opened: true })}
          onPickFile={() => undefined}
          open
        />
      </TooltipProvider>,
    );

    const rowA = document.querySelector<HTMLButtonElement>('[data-recent-row="image:a.jpg"]')!;
    rowA.focus();
    fireEvent.keyDown(rowA, { key: 'Delete' });

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);

    // First Escape cancels only the inline confirmation; the dialog stays open and focus returns to the row.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(document.querySelector('[data-recent-remove-confirm]')).toBeNull();
    expect(document.activeElement).toBe(rowA);

    // Second Escape now closes the dialog.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
