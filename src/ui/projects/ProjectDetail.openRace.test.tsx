// @vitest-environment jsdom
import { useEffect } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { replaceProjectImportUpgrades } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { findImportUpgradeMatches } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import { PROJECT_IMPORT_UPGRADE_COPY as UPGRADE_COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import { clearProjectDocumentLinks, getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import { ProjectDetail, resolveProjectDocumentFile } from './ProjectDetail';

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

function renderWithActions(shown: LibraryProject, actions: CanvasActions) {
  return render(
    <CanvasActionsProvider>
      <InstallActions actions={actions} />
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail project={shown} onBack={vi.fn()} onDialogOpenChange={vi.fn()} />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

/**
 * Minimal multi-client Web Locks simulator matching browser FIFO queue and
 * per-clientId `locks.query()` semantics so one test can drive both a writer
 * tab and a peer opener tab in deterministic order.
 */
class MultiTabLockManager {
  private readonly held = new Map<string, { mode: 'exclusive' | 'shared'; holders: Set<{ clientId: string; id: number }> }>();
  private readonly queues = new Map<string, Array<{
    clientId: string;
    mode: 'exclusive' | 'shared';
    run: () => void;
  }>>();
  private seq = 0;

  forClient(clientId: string) {
    return {
      request: async <T,>(
        name: string,
        optionsOrCallback: LockOptions | ((lock: Lock | null) => Promise<T> | T),
        maybeCallback?: (lock: Lock | null) => Promise<T> | T,
      ): Promise<T> => {
        const opts: LockOptions = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
        const cb = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
        const mode: 'exclusive' | 'shared' = opts.mode ?? 'exclusive';

        const canGrant = (): boolean => {
          const entry = this.held.get(name);
          if (!entry || entry.holders.size === 0) return true;
          return mode === 'shared' && entry.mode === 'shared' && (this.queues.get(name)?.length ?? 0) === 0;
        };

        const grant = async (): Promise<T> => {
          const token = { clientId, id: ++this.seq };
          let entry = this.held.get(name);
          if (!entry) {
            entry = { mode, holders: new Set() };
            this.held.set(name, entry);
          }
          entry.mode = mode;
          entry.holders.add(token);
          try {
            return await cb({ name, mode } as Lock);
          } finally {
            entry.holders.delete(token);
            if (entry.holders.size === 0) this.held.delete(name);
            this.drain(name);
          }
        };

        if (opts.ifAvailable) {
          if (!canGrant()) return cb(null);
          return grant();
        }

        if (canGrant()) return grant();
        return new Promise<T>((resolve, reject) => {
          const queue = this.queues.get(name) ?? [];
          queue.push({
            clientId,
            mode,
            run: () => { void grant().then(resolve, reject); },
          });
          this.queues.set(name, queue);
        });
      },
      query: async () => {
        const held: Array<{ name: string; mode: 'exclusive' | 'shared'; clientId: string }> = [];
        for (const [name, entry] of this.held) {
          for (const holder of entry.holders) {
            held.push({ name, mode: entry.mode, clientId: holder.clientId });
          }
        }
        return { held, pending: [] };
      },
    };
  }

  private drain(name: string): void {
    const queue = this.queues.get(name);
    while (queue && queue.length > 0) {
      const head = queue[0]!;
      const entry = this.held.get(name);
      if (!entry || entry.holders.size === 0) {
        queue.shift();
        head.run();
        if (head.mode === 'exclusive') return;
      } else if (entry.mode === 'shared' && head.mode === 'shared') {
        queue.shift();
        head.run();
      } else {
        return;
      }
    }
    if (queue && queue.length === 0) this.queues.delete(name);
  }
}

const THUMB_SMALL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const THUMB_LARGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAASUVORK5CYII=';

function makeSnapshot(id: string, title: string, size: number, tileDocumentId: string, thumbnail = THUMB_SMALL): LibraryDocumentRef {
  return {
    id,
    title,
    width: size,
    height: size,
    layerCount: 1,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
    addedAt: 100,
    revisionAtAdd: 1,
    storageBytes: size * size * 4,
  };
}

describe('ProjectDetail open vs replace Web Locks coordination', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    clearProjectDocumentLinks();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.setState({ document: null, hubOpen: true });
  });

  afterEach(() => {
    cleanup();
    publishAutomationJobCoordinator(null);
    installPlatformHost(webPlatformHost);
    clearProjectDocumentLinks();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.setState({ document: null, hubOpen: true });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not open a stale old head while a replacement holds the write lock; opens the current head once replacement settles', async () => {
    const lockManager = new MultiTabLockManager();
    const writerLocks = lockManager.forClient('tab-writer');
    const openerLocks = lockManager.forClient('tab-opener');

    const project: LibraryProject = {
      id: 'proj-race',
      name: 'Lockers',
      createdAt: 10,
      updatedAt: 20,
      documents: [
        makeSnapshot('ex-1', 'SKU-100', 320, 'tile-320', THUMB_SMALL),
        makeSnapshot('in-1', 'SKU-100', 1200, 'tile-1200', THUMB_LARGE),
      ],
    };
    await saveProject(project);
    const stored = (await loadProjectStrict('proj-race'))!;
    useLibraryStore.setState({ projects: [stored], hubProjectId: 'proj-race', hubSection: 'projects' });

    const pairs = await findImportUpgradeMatches({
      documents: stored.documents,
      priorDocumentIds: new Set(['ex-1']),
      evaluateVisualMismatches: async () => new Map([['ex-1', false]]),
    });

    // Pause replacement after it acquires the write lock.
    let releaseWriter!: () => void;
    const writerGate = new Promise<void>(resolve => { releaseWriter = resolve; });
    let writerEntered!: () => void;
    const writerHasLock = new Promise<void>(resolve => { writerEntered = resolve; });

    vi.stubGlobal('navigator', { locks: writerLocks });
    const replacePromise = replaceProjectImportUpgrades(
      { projectId: 'proj-race', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async tileId => {
          if (tileId === 'tile-320') {
            writerEntered();
            await writerGate;
          }
          return true;
        },
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 500,
      },
    );

    await writerHasLock;

    // Peer tab (openerLocks) attempts to open the old head while writer holds the write lock.
    vi.stubGlobal('navigator', { locks: openerLocks });
    const openedTiles: string[] = [];
    let tabSeq = 0;
    const closeDocumentTab = vi.fn(async (tabId: string) => {
      const remaining = useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId);
      useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
      if (remaining.length === 0) useEditorStore.setState({ document: null });
    });
    const openLibrarySnapshotInTab = vi.fn(async (tileDocumentId: string, title: string) => {
      openedTiles.push(tileDocumentId);
      const docId = `doc-${++tabSeq}-${tileDocumentId}`;
      const tabId = `tab-${tabSeq}`;
      const doc = { id: docId, name: title, revision: 1 };
      useEditorStore.setState({ document: doc as never });
      useDocumentTabsStore.setState(state => ({
        tabs: [...state.tabs, { id: tabId, title, dirty: false, createdAt: tabSeq, order: tabSeq, kind: 'document', session: { document: doc } } as never],
        activeTabId: tabId,
      }));
      return { opened: true as const, fidelity: 'editable' as const };
    });
    const actions = {
      canAddDocumentTab: true,
      openLibrarySnapshotInTab,
      closeDocumentTab,
      showToast: vi.fn(),
    } as unknown as CanvasActions;

    renderWithActions(stored, actions);

    const tileButton = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ex-1"]')!;
    fireEvent.doubleClick(tileButton);

    // Give microtasks a chance to run: opener must NOT have opened tile-320 while writer holds the write lock.
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(openedTiles).toEqual([]);

    // Release the writer so replacement commits tile-1200 and drops the write lock.
    releaseWriter();
    const replaceResult = await replacePromise;
    expect(replaceResult.replacedCount).toBe(1);

    // The guarded open confirms the replacement head before recording the link for the mounted document.
    await waitFor(() => {
      expect(openedTiles).toEqual(['tile-1200']);
      const liveDoc = useEditorStore.getState().document;
      expect(liveDoc?.id).toContain('tile-1200');
      expect(getProjectDocumentLink(liveDoc!.id)?.tileDocumentIdAtOpen).toBe('tile-1200');
    });
  });

  it('refuses a replacement that starts after a peer tab has announced open presence and begun reading the photo', async () => {
    const lockManager = new MultiTabLockManager();
    const writerLocks = lockManager.forClient('tab-writer');
    const openerLocks = lockManager.forClient('tab-opener');

    const project: LibraryProject = {
      id: 'proj-open-first',
      name: 'Lockers',
      createdAt: 10,
      updatedAt: 20,
      documents: [
        makeSnapshot('ex-1', 'SKU-100', 320, 'tile-320', THUMB_SMALL),
        makeSnapshot('in-1', 'SKU-100', 1200, 'tile-1200', THUMB_LARGE),
      ],
    };
    await saveProject(project);
    const stored = (await loadProjectStrict('proj-open-first'))!;
    useLibraryStore.setState({ projects: [stored], hubProjectId: 'proj-open-first', hubSection: 'projects' });

    const pairs = await findImportUpgradeMatches({
      documents: stored.documents,
      priorDocumentIds: new Set(['ex-1']),
      evaluateVisualMismatches: async () => new Map([['ex-1', false]]),
    });

    let finishDecode!: () => void;
    const decodeGate = new Promise<void>(resolve => { finishDecode = resolve; });
    let decodeStarted!: () => void;
    const decoding = new Promise<void>(resolve => { decodeStarted = resolve; });

    vi.stubGlobal('navigator', { locks: openerLocks });
    const actions = {
      canAddDocumentTab: true,
      openLibrarySnapshotInTab: vi.fn(async (tileDocumentId: string, title: string) => {
        decodeStarted();
        await decodeGate;
        const doc = { id: `doc-${tileDocumentId}`, name: title, revision: 1 };
        useEditorStore.setState({ document: doc as never });
        useDocumentTabsStore.setState({
          tabs: [{ id: 'tab-1', title, dirty: false, createdAt: 1, order: 0, kind: 'document', session: { document: doc } } as never],
          activeTabId: 'tab-1',
        });
        return { opened: true as const, fidelity: 'editable' as const };
      }),
      closeDocumentTab: vi.fn(),
      showToast: vi.fn(),
    } as unknown as CanvasActions;

    renderWithActions(stored, actions);

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ex-1"]')!);
    await decoding;

    // Replacement starts while opener is still decoding: must be refused because presence was announced before reading.
    vi.stubGlobal('navigator', { locks: writerLocks });
    const replaceResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-open-first', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
      },
    );

    expect(replaceResult.replacedCount).toBe(0);
    expect(replaceResult.skipped[0]?.reason).toBe(UPGRADE_COPY.refusal.openInOtherTab);

    vi.stubGlobal('navigator', { locks: openerLocks });
    finishDecode();
    await waitFor(() => expect(useEditorStore.getState().document?.id).toBe('doc-tile-320'));
  });

  it('closes the stale tab and reloads (or reports plain refusal) if a replacement wins without Web Locks during decode', async () => {
    const project: LibraryProject = {
      id: 'proj-nolocks',
      name: 'Lockers',
      createdAt: 10,
      updatedAt: 20,
      documents: [
        makeSnapshot('ex-1', 'SKU-100', 320, 'tile-320', THUMB_SMALL),
        makeSnapshot('in-1', 'SKU-100', 1200, 'tile-1200', THUMB_LARGE),
      ],
    };
    await saveProject(project);
    const stored = (await loadProjectStrict('proj-nolocks'))!;
    useLibraryStore.setState({ projects: [stored], hubProjectId: 'proj-nolocks', hubSection: 'projects' });

    // Environment without navigator.locks
    vi.stubGlobal('navigator', {});

    const openedTiles: string[] = [];
    const closedTabIds: string[] = [];
    let tabSeq = 0;
    const actions = {
      canAddDocumentTab: true,
      closeDocumentTab: vi.fn(async (tabId: string) => {
        closedTabIds.push(tabId);
        const remaining = useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId);
        useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
        if (remaining.length === 0) useEditorStore.setState({ document: null });
      }),
      openLibrarySnapshotInTab: vi.fn(async (tileDocumentId: string, title: string) => {
        openedTiles.push(tileDocumentId);
        if (tileDocumentId === 'tile-320') {
          // Simulate a replacement winning while tile-320 is decoding.
          const current = (await loadProjectStrict('proj-nolocks'))!;
          await saveProject({
            ...current,
            updatedAt: 50,
            documents: [makeSnapshot('ex-1', 'SKU-100', 1200, 'tile-1200', THUMB_LARGE)],
          });
        }
        const docId = `doc-${++tabSeq}-${tileDocumentId}`;
        const tabId = `tab-${tabSeq}`;
        const doc = { id: docId, name: title, revision: 1 };
        useEditorStore.setState({ document: doc as never });
        useDocumentTabsStore.setState(state => ({
          tabs: [...state.tabs, { id: tabId, title, dirty: false, createdAt: tabSeq, order: tabSeq, kind: 'document', session: { document: doc } } as never],
          activeTabId: tabId,
        }));
        return { opened: true as const, fidelity: 'editable' as const };
      }),
      showToast: vi.fn(),
    } as unknown as CanvasActions;

    renderWithActions(stored, actions);

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ex-1"]')!);

    await waitFor(() => expect(openedTiles).toEqual(['tile-320', 'tile-1200']));
    expect(closedTabIds).toEqual(['tab-1']);
    expect(useEditorStore.getState().document?.id).toContain('tile-1200');
  });

  it('says plainly that the photo was replaced while opening and closes the stale tab if it cannot settle on a current head', async () => {
    const project: LibraryProject = {
      id: 'proj-removed-during-open',
      name: 'Lockers',
      createdAt: 10,
      updatedAt: 20,
      documents: [makeSnapshot('ex-1', 'SKU-100', 320, 'tile-320', THUMB_SMALL)],
    };
    await saveProject(project);
    const stored = (await loadProjectStrict('proj-removed-during-open'))!;
    useLibraryStore.setState({ projects: [stored], hubProjectId: 'proj-removed-during-open', hubSection: 'projects' });

    vi.stubGlobal('navigator', {});
    const showToast = vi.fn();
    const closedTabIds: string[] = [];
    let tabSeq = 0;
    const actions = {
      canAddDocumentTab: true,
      closeDocumentTab: vi.fn(async (tabId: string) => {
        closedTabIds.push(tabId);
        const remaining = useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId);
        useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
        if (remaining.length === 0) useEditorStore.setState({ document: null });
      }),
      openLibrarySnapshotInTab: vi.fn(async (tileDocumentId: string, title: string) => {
        // Photo is replaced again / removed before open settles.
        const current = (await loadProjectStrict('proj-removed-during-open'))!;
        await saveProject({ ...current, updatedAt: 60, documents: [] });
        const docId = `doc-${++tabSeq}-${tileDocumentId}`;
        const tabId = `tab-${tabSeq}`;
        const doc = { id: docId, name: title, revision: 1 };
        useEditorStore.setState({ document: doc as never });
        useDocumentTabsStore.setState(state => ({
          tabs: [...state.tabs, { id: tabId, title, dirty: false, createdAt: tabSeq, order: tabSeq, kind: 'document', session: { document: doc } } as never],
          activeTabId: tabId,
        }));
        return { opened: true as const, fidelity: 'editable' as const };
      }),
      showToast,
    } as unknown as CanvasActions;

    renderWithActions(stored, actions);

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ex-1"]')!);

    await waitFor(() => expect(closedTabIds).toEqual(['tab-1']));
    expect(useEditorStore.getState().document).toBeNull();
    expect(showToast).toHaveBeenCalledWith('This photo was replaced while it was opening.', 'error');
  });

  it('resolves and opens a desktop folder-linked photo in ProjectDetail without rejecting it as replaced', async () => {
    const grantId = 'fedcba9876543210fedcba9876543210';
    publishAutomationJobCoordinator({ submitProjectMethod: vi.fn() } as unknown as AutomationJobCoordinatorContextValue);
    const read = vi.fn(async () => ({ ok: true as const, value: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }));
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read,
        grants: async () => ({ ok: true as const, value: [{ id: grantId, name: 'Catalogue' }] }),
      } as unknown as PlatformFoldersSection,
    });
    const folderRef: LibraryDocumentRef = {
      id: 'folder-1',
      title: 'shelf.jpg',
      width: 1200,
      height: 900,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'folder', grantId, path: 'shoot/shelf.jpg' },
      addedAt: 100,
      revisionAtAdd: 1,
    };
    const resolved = await resolveProjectDocumentFile(folderRef);
    expect(resolved?.name).toBe('shelf.jpg');
    expect(resolved?.type).toBe('image/jpeg');

    const project: LibraryProject = {
      id: 'proj-folder-open',
      name: 'Catalogue',
      createdAt: 10,
      updatedAt: 20,
      documents: [folderRef],
    };
    await saveProject(project);
    const stored = (await loadProjectStrict('proj-folder-open'))!;
    useLibraryStore.setState({ projects: [stored], hubProjectId: 'proj-folder-open', hubSection: 'projects' });

    const openFileByMode = vi.fn(async (file: File, _mode: string, _opts: unknown, handle?: FileSystemFileHandle) => {
      const doc = { id: 'doc-folder-1', name: file.name, revision: 1 };
      useEditorStore.setState({ document: doc as never });
      useDocumentTabsStore.setState({
        tabs: [{ id: 'tab-folder-1', title: file.name, dirty: false, createdAt: 1, order: 1, kind: 'document', session: { document: doc } } as never],
        activeTabId: 'tab-folder-1',
      });
      return { opened: true as const, handle };
    });
    const showToast = vi.fn();
    const actions = {
      canAddDocumentTab: true,
      openFileByMode,
      closeDocumentTab: vi.fn(),
      showToast,
    } as unknown as CanvasActions;

    const rendered = renderWithActions(stored, actions);

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="folder-1"]')!);

    // The link is remembered only after the guard re-reads the project once the file has opened, so wait for it.
    await waitFor(() => expect(getProjectDocumentLink('doc-folder-1')).toMatchObject({ projectId: 'proj-folder-open', refId: 'folder-1' }));
    expect(openFileByMode).toHaveBeenCalledTimes(1);
    expect(openFileByMode.mock.calls[0]?.[0]?.name).toBe('shelf.jpg');
    expect(openFileByMode.mock.calls[0]?.[3]).toBeUndefined();
    expect(showToast).not.toHaveBeenCalled();

    // On an empty project, Add Folder is exposed directly when the desktop host provides `folders`.
    rendered.unmount();
    const emptyProject: LibraryProject = { ...stored, id: 'proj-folder-empty', documents: [] };
    useLibraryStore.setState({ projects: [emptyProject], hubProjectId: 'proj-folder-empty', hubSection: 'projects' });
    renderWithActions(emptyProject, actions);
    expect(document.querySelector('[data-project-ingest-add-folder="true"]')).not.toBeNull();
  });

  it.each([
    {
      name: 'NotFoundError',
      makeHandle: () => ({
        kind: 'file',
        name: 'missing.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => { throw new DOMException('gone', 'NotFoundError'); }),
      }),
      expected: PROJECT_DETAIL_COPY.openLinkedFileMissing,
    },
    {
      name: 'NotAllowedError',
      makeHandle: () => ({
        kind: 'file',
        name: 'locked.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError'); }),
      }),
      expected: PROJECT_DETAIL_COPY.openLinkedPermissionDenied,
    },
    {
      name: 'SecurityError',
      makeHandle: () => ({
        kind: 'file',
        name: 'blocked.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => { throw new DOMException('blocked', 'SecurityError'); }),
      }),
      expected: PROJECT_DETAIL_COPY.openLinkedPermissionDenied,
    },
    {
      name: 'denied permission prompt',
      makeHandle: () => ({
        kind: 'file',
        name: 'prompt.jpg',
        queryPermission: vi.fn(async () => 'prompt'),
        requestPermission: vi.fn(async () => 'denied'),
        getFile: vi.fn(async () => new File(['x'], 'prompt.jpg')),
      }),
      expected: PROJECT_DETAIL_COPY.openLinkedPermissionDenied,
    },
    {
      name: 'unexpected failure falls back to openDocumentFailed',
      makeHandle: () => ({
        kind: 'file',
        name: 'broken.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => { throw new TypeError('internal error'); }),
      }),
      expected: PROJECT_DETAIL_COPY.openDocumentFailed,
    },
  ])('explains linked handle open failure in ProjectDocumentOpenStatus ($name)', async ({ makeHandle, expected }) => {
    const handleRef: LibraryDocumentRef = {
      id: 'handle-fail-1',
      title: 'linked.jpg',
      width: 800,
      height: 600,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'handle', handle: makeHandle() as unknown as FileSystemFileHandle },
      addedAt: 100,
      revisionAtAdd: 1,
    };
    const project: LibraryProject = {
      id: 'proj-handle-fail',
      name: 'Catalogue',
      createdAt: 10,
      updatedAt: 20,
      documents: [handleRef],
    };
    useLibraryStore.setState({ projects: [project], hubProjectId: 'proj-handle-fail', hubSection: 'projects' });
    const showToast = vi.fn();
    const actions = {
      canAddDocumentTab: true,
      openFileByMode: vi.fn(async () => ({ opened: true as const })),
      closeDocumentTab: vi.fn(),
      showToast,
    } as unknown as CanvasActions;

    renderWithActions(project, actions);
    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="handle-fail-1"]')!);

    await waitFor(() => {
      const status = document.querySelector('[data-project-document-open-status="refused"]');
      expect(status?.textContent).toContain(expected);
    });
    expect(showToast).toHaveBeenCalledWith(expected, 'error');
    const retry = Array.from(document.querySelectorAll('button')).find(button => button.textContent === PROJECT_DETAIL_COPY.openRetry);
    expect(retry).toBeTruthy();
  });

  it('does not blame the linked file when the read succeeded and opening failed afterwards', async () => {
    const handleRef: LibraryDocumentRef = {
      id: 'handle-open-fail',
      title: 'linked.jpg',
      width: 800,
      height: 600,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'handle', handle: {
        kind: 'file',
        name: 'linked.jpg',
        queryPermission: vi.fn(async () => 'granted'),
        getFile: vi.fn(async () => new File(['x'], 'linked.jpg')),
      } as unknown as FileSystemFileHandle },
      addedAt: 100,
      revisionAtAdd: 1,
    };
    const project: LibraryProject = { id: 'proj-open-fail', name: 'Catalogue', createdAt: 10, updatedAt: 20, documents: [handleRef] };
    useLibraryStore.setState({ projects: [project], hubProjectId: 'proj-open-fail', hubSection: 'projects' });
    const showToast = vi.fn();
    const actions = {
      canAddDocumentTab: true,
      openFileByMode: vi.fn(async () => { throw new DOMException('store gone', 'NotFoundError'); }),
      closeDocumentTab: vi.fn(),
      showToast,
    } as unknown as CanvasActions;

    renderWithActions(project, actions);
    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="handle-open-fail"]')!);

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(PROJECT_DETAIL_COPY.openDocumentFailed, 'error'));
    expect(document.querySelector('[data-project-document-open-status="refused"]')?.textContent).toContain(PROJECT_DETAIL_COPY.openDocumentFailed);
  });

  it('reports lost folder access vs missing file for a desktop folder-linked photo in ProjectDetail', async () => {
    const grantId = 'fedcba9876543210fedcba9876543210';
    publishAutomationJobCoordinator({ submitProjectMethod: vi.fn() } as unknown as AutomationJobCoordinatorContextValue);
    const folderRef: LibraryDocumentRef = {
      id: 'folder-fail-1',
      title: 'shelf.jpg',
      width: 1200,
      height: 900,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'folder', grantId, path: 'shoot/shelf.jpg' },
      addedAt: 100,
      revisionAtAdd: 1,
    };
    const project: LibraryProject = {
      id: 'proj-folder-fail',
      name: 'Catalogue',
      createdAt: 10,
      updatedAt: 20,
      documents: [folderRef],
    };
    useLibraryStore.setState({ projects: [project], hubProjectId: 'proj-folder-fail', hubSection: 'projects' });
    const showToast = vi.fn();
    const actions = {
      canAddDocumentTab: true,
      openFileByMode: vi.fn(async () => ({ opened: true as const })),
      closeDocumentTab: vi.fn(),
      showToast,
    } as unknown as CanvasActions;

    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'gone' as const })),
        grants: async () => ({ ok: true as const, value: [] }),
      } as unknown as PlatformFoldersSection,
    });
    const rendered = renderWithActions(project, actions);
    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="folder-fail-1"]')!);
    await waitFor(() => expect(document.querySelector('[data-project-document-open-status="refused"]')?.textContent).toContain(PROJECT_DETAIL_COPY.openLinkedFolderAccessLost));
    expect(showToast).toHaveBeenCalledWith(PROJECT_DETAIL_COPY.openLinkedFolderAccessLost, 'error');

    // When the folder grant is still known and only the file was moved/deleted, report missing file instead.
    rendered.unmount();
    showToast.mockClear();
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'not-found' as const })),
        grants: async () => ({ ok: true as const, value: [{ id: grantId, name: 'Catalogue' }] }),
      } as unknown as PlatformFoldersSection,
    });
    renderWithActions(project, actions);
    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="folder-fail-1"]')!);
    await waitFor(() => expect(document.querySelector('[data-project-document-open-status="refused"]')?.textContent).toContain(PROJECT_DETAIL_COPY.openLinkedFileMissing));
    expect(showToast).toHaveBeenCalledWith(PROJECT_DETAIL_COPY.openLinkedFileMissing, 'error');
  });
});
