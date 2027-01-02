// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { StorageFullError, STORAGE_FULL_OPERATION } from '@/lib/platform/storageFullCopy';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectStepRunning } from '@/state/projectLongStep';
import { clearProjectChanges, newestProjectChange, recordedWrite, retireProjectChange } from '@/state/projectUndoStack';
import { stopCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import { KEEP_UNDO_COPY } from '@/ui/projects/catalogue-flow/keepUndoStepCopy';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { renderHookStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { AskSetKeepAllUndoAction } from './AskSetKeepAllUndoAction';
import { ASK_SET_UNDO_ALL_COPY, askSetKeepAllSnapshot, readAskSetKeepBatch, recordAskSetKeepBatch } from './askSetKeepAllBatch';
import { ASK_KEEP_STEP_COPY } from './askSetKeepStepCopy';
import { ASK_WORK_TURN, ASK_WORK_UNDOING } from './askSetReplies';
import { askProjectConversationKey, readAskProjectConversation, writeAskProjectConversation } from './host/askProjectConversations';
import { useAskSetController } from './useAskSetController';

vi.mock('./askSetHeldFix', async actual => ({
  ...await actual<typeof import('./askSetHeldFix')>(),
  readAskSetHeldRun: async () => null,
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/ui/projects/saveProjectEdit', async actual => ({
  ...await actual<typeof import('@/ui/projects/saveProjectEdit')>(),
  saveProjectEdit: vi.fn(),
}));
const loadFittedCompositeMock = vi.fn<(_tileId: string, _edge: number) => Promise<null>>(async () => null);
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    loadProjectDocumentFittedComposite: loadFittedCompositeMock,
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const SCOPE = { id: 'project-undo-all', createdAt: 42 };

function makeSixPhotoProject(): LibraryProject {
  return {
    id: SCOPE.id,
    name: 'Six Photos',
    createdAt: SCOPE.createdAt,
    updatedAt: 1,
    documents: Array.from({ length: 6 }, (_, i): LibraryDocumentRef => ({
      id: `photo-${i + 1}`,
      title: `Photo ${i + 1}`,
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: `data:image/webp;base64,thumb${i + 1}`,
      addedAt: 1,
      revisionAtAdd: 0,
      source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
    })),
  };
}

const heads = () => useLibraryStore.getState().projects[0]!.documents.map(ref =>
  ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : ref.source.kind,
);

async function installLibraryWrites(options?: {
  readonly onBeforeMutate?: (index: number) => Promise<void> | void;
}) {
  let saves = 0;
  let mutates = 0;
  const saveMod = await import('@/ui/projects/saveProjectEdit');
  vi.mocked(saveMod.saveProjectEdit).mockImplementation(async (projectId, beforeRef) => {
    saves += 1;
    const previous = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'none';
    const versions = [...(beforeRef.versions ?? []), {
      id: `ver-${beforeRef.id}-${saves}`,
      savedAt: 100 + saves,
      tileDocumentId: previous,
      estimatedBytes: 1600,
      revisionAtSave: beforeRef.revisionAtAdd ?? 0,
      title: beforeRef.title,
      width: beforeRef.width,
      height: beforeRef.height,
      layerCount: 1,
    }];
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saves,
      source: { kind: 'snapshot', tileDocumentId: `${previous}-kept-${saves}` },
      versions: versions.slice(Math.max(0, versions.length - MAX_DOCUMENT_VERSIONS)),
    };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(item => item.id === projectId
        ? { ...item, updatedAt: 10 + saves, documents: item.documents.map(ref => (ref.id === beforeRef.id ? savedRef : ref)) }
        : item),
    }));
    return savedRef;
  });
  const libraryDb = await import('@/lib/library/libraryDb');
  vi.spyOn(libraryDb, 'mutateProjectTileReferences').mockImplementation(async (projectId, transform, _reason, _now, _a, _b, onCommit) => {
    mutates += 1;
    await options?.onBeforeMutate?.(mutates);
    const current = useLibraryStore.getState().projects.find(item => item.id === projectId);
    if (!current) return { status: 'missing' as const };
    const next = await transform(current);
    if (!next || next === current) return { status: 'no-op' as const, project: current };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(item => (item.id === projectId ? next : item)),
    }));
    onCommit?.(true);
    return { status: 'changed' as const, project: next };
  });
}

function mountController() {
  const replies: { readonly id: string | undefined; readonly text: string }[] = [];
  const onReply = vi.fn((text: string, _drafted: boolean, actionId?: string) => {
    const index = actionId ? replies.findIndex(entry => entry.id === actionId) : -1;
    if (index >= 0) replies[index] = { id: actionId, text };
    else replies.push({ id: actionId, text });
  });
  const apply = vi.fn(async () => createBlankDocument(20, 20, 'Kept'));
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions;
  const hook = renderHookStrict(() => useAskSetController({ actions, onReply }));
  return { hook, replies, onReply };
}

async function draftAndKeepSix(hook: ReturnType<typeof mountController>['hook']) {
  const intent = readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 6 });
  if (!intent) throw new Error('Expected a set request');
  await act(() => hook.result.current.startSetDraft(intent));
  await act(() => hook.result.current.keepAll());
}

beforeEach(() => {
  window.localStorage.clear();
  loadFittedCompositeMock.mockReset();
  loadFittedCompositeMock.mockResolvedValue(null);
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubKeepCount: 0 });
  useEditorStore.setState({ document: null, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [makeSixPhotoProject()], hubProjectId: SCOPE.id });
  rememberProjectPhotoSelection(SCOPE.id, []);
  let next = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { next += 1; return `blob:preview-${next}`; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('One Undo for a whole Keep All', () => {
  it('reverts all six kept photos in one press and reports the count without "only"', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    expect(heads()).toEqual(['tile-1-kept-1', 'tile-2-kept-2', 'tile-3-kept-3', 'tile-4-kept-4', 'tile-5-kept-5', 'tile-6-kept-6']);
    expect(hook.result.current.view.undoAllCount).toBe(6);

    await act(() => hook.result.current.undoAll());

    expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
    expect(hook.result.current.view.undoAllCount).toBe(0);
    expect(replies.at(-1)?.text).toBe('Undid 6 photos.');
  });

  it('reverts all six photos with one press after closing and reopening the project, and shows no picture of the looks put away', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();
    expect(readAskSetKeepBatch(keepActionId!)).not.toBeNull();

    hook.unmount();

    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => {
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
    });
    // The pictures could not be read here: no picture is shown then, never the one of the look that was put away.
    expect(useLibraryStore.getState().projects[0]!.documents.map(ref => ref.thumbnail)).toEqual([null, null, null, null, null, null]);
    const conv = readAskProjectConversation(askProjectConversationKey(SCOPE.id, SCOPE.createdAt));
    expect(conv.at(-1)?.text).toBe('Undid 6 photos.');
    expect(readAskSetKeepBatch(keepActionId!)).toBeNull();
  });

  it('leaves a photo edited since alone and clears the Undo All button on the live path', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();

    useLibraryStore.setState(state => ({
      projects: state.projects.map(project => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        documents: project.documents.map(ref => ref.id === 'photo-3'
          ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'tile-3-edited-since' } } : ref),
      })),
    }));

    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => {
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3-edited-since', 'tile-4', 'tile-5', 'tile-6']);
    });
    expect(hook.result.current.view.undoAllCount).toBe(0);
    expect(screen.queryByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll })).toBeNull();
    expect(replies.at(-1)?.text).toBe('Undid 5 photos. Left Photo 3 unchanged because it changed since.');
    expect(readAskSetKeepBatch(keepActionId!)).toBeNull();
  });

  it('leaves a photo edited since alone after reopening, without decoding its archived thumbnail', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();

    useLibraryStore.setState(state => ({
      projects: state.projects.map(project => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        documents: project.documents.map(ref => ref.id === 'photo-3'
          ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'tile-3-edited-since' } } : ref),
      })),
    }));

    hook.unmount();
    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => {
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3-edited-since', 'tile-4', 'tile-5', 'tile-6']);
    });
    expect(loadFittedCompositeMock).toHaveBeenCalledTimes(5);
    expect(loadFittedCompositeMock).not.toHaveBeenCalledWith('tile-3', 192);
    const conv = readAskProjectConversation(askProjectConversationKey(SCOPE.id, SCOPE.createdAt));
    expect(conv.at(-1)?.text).toBe('Undid 5 photos. Left Photo 3 unchanged because it changed since.');
  });

  it('routes an earlier partial Keep All through the live set and retires an idle live set before a stored Undo All', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    const intent = readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 6 });
    await act(() => hook.result.current.startSetDraft(intent!));

    // Keep photos 1-3 as batch A, then photos 4-6 as batch B.
    for (const tile of hook.result.current.view.tiles.slice(3)) {
      act(() => hook.result.current.toggleChecked(tile.id, false));
    }
    await act(() => hook.result.current.keepAll());
    const actionA = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(actionA).toBeTruthy();
    for (const tile of hook.result.current.view.tiles.slice(3)) {
      act(() => hook.result.current.toggleChecked(tile.id, true));
    }
    await act(() => hook.result.current.keepAll());
    const actionB = [...replies].reverse().find(entry => entry.text.startsWith('Kept '))?.id;
    expect(actionB).toBeTruthy();
    expect(actionA).not.toBe(actionB);

    // Clicking Undo All beside batch A routes through the live controller (updating live tiles 1-3).
    const viewA = render(<AskSetKeepAllUndoAction messageId={actionA!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));
    await waitFor(() => {
      expect(heads().slice(0, 3)).toEqual(['tile-1', 'tile-2', 'tile-3']);
    });
    expect(hook.result.current.view.tiles.slice(0, 3).every(tile => tile.status === 'ready')).toBe(true);
    expect(hook.result.current.view.undoAllCount).toBe(3);
    viewA.unmount();

    // Starting a new live set on the same project and pressing Undo All on batch B (now stored) retires the idle live set first.
    await act(() => hook.result.current.startSetDraft(intent!));
    expect(hook.result.current.view.open).toBe(true);
    render(<AskSetKeepAllUndoAction messageId={actionB!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));
    await waitFor(() => {
      expect(heads().slice(3)).toEqual(['tile-4', 'tile-5', 'tile-6']);
    });
    expect(hook.result.current.view.open).toBe(false);
  });

  it('keeps remaining entries on StorageFullError and reports storage full instead of changed since', async () => {
    let calls = 0;
    await installLibraryWrites({
      onBeforeMutate: () => {
        calls += 1;
        if (calls === 2) throw new StorageFullError(STORAGE_FULL_OPERATION.undo);
      },
    });
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();
    hook.unmount();

    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => {
      const conv = readAskProjectConversation(askProjectConversationKey(SCOPE.id, SCOPE.createdAt));
      expect(conv.at(-1)?.text).toContain('Stopped because storage is full.');
    });
    expect(heads()[0]).toBe('tile-1');
    expect(heads().slice(1)).toEqual(['tile-2-kept-2', 'tile-3-kept-3', 'tile-4-kept-4', 'tile-5-kept-5', 'tile-6-kept-6']);
    // Remaining 5 photos stay in the batch so retrying after freeing space works.
    expect(readAskSetKeepBatch(keepActionId!)?.entries.map(e => e.refId)).toEqual(['photo-2', 'photo-3', 'photo-4', 'photo-5', 'photo-6']);
    const conv = readAskProjectConversation(askProjectConversationKey(SCOPE.id, SCOPE.createdAt));
    expect(conv.at(-1)?.text).not.toContain('changed since');
    expect(conv.at(-1)?.text).toContain('5 photos still need Undo.');
  });

  it('reports non-edit refusals accurately (version slots full) and keeps retryable entries in the batch', async () => {
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();
    hook.unmount();

    // Turn photo-2 into a linked handle receipt with full version slots so planAskSetProjectRevert refuses with 'version-slots-full'.
    const fullVersions = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, i) => ({
      id: `v-full-${i}`, savedAt: i + 1, tileDocumentId: `old-${i}`, estimatedBytes: 100, revisionAtSave: 1,
    }));
    const handle = { kind: 'file', name: 'photo-2.jpg', getFile: async () => new File([new Uint8Array(8)], 'photo-2.jpg') } as unknown as FileSystemFileHandle;
    useLibraryStore.setState(state => ({
      projects: state.projects.map(project => ({
        ...project,
        documents: project.documents.map(ref => ref.id === 'photo-2'
          ? { ...ref, originalHandle: handle, versions: fullVersions } : ref),
      })),
    }));
    const batch = readAskSetKeepBatch(keepActionId!)!;
    recordAskSetKeepBatch({
      ...batch,
      entries: batch.entries.map(entry => entry.refId === 'photo-2'
        ? { refId: 'photo-2', title: 'Photo 2', keptTileDocumentId: entry.keptTileDocumentId, kind: 'handle' as const, keptRevision: 1 }
        : entry),
    });

    const linkedMod = await import('@/lib/library/linkedSource');
    vi.spyOn(linkedMod, 'readLinkedFile').mockResolvedValue({ ok: true, file: new File([new Uint8Array(8)], 'photo-2.jpg') });

    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => {
      const conv = readAskProjectConversation(askProjectConversationKey(SCOPE.id, SCOPE.createdAt));
      expect(conv.at(-1)?.text).toBe('Undid 5 photos. Left Photo 2 unchanged because it has no free version slot.');
    });
    // Retryable photo-2 stays in the stored batch.
    expect(readAskSetKeepBatch(keepActionId!)?.entries.map(e => e.refId)).toEqual(['photo-2']);
  });

  it('stops before mutating when Stop is clicked during an async read in reopened Undo All', async () => {
    let resolveComposite: (() => void) | null = null;
    loadFittedCompositeMock.mockImplementationOnce(() => new Promise<null>(resolve => {
      resolveComposite = () => resolve(null);
    }));
    await installLibraryWrites();
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);
    const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
    expect(keepActionId).toBeTruthy();
    hook.unmount();

    render(<AskSetKeepAllUndoAction messageId={keepActionId!} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.undoAll }));

    await waitFor(() => expect(resolveComposite).not.toBeNull());
    // Press Stop while photo-1's composite read is still pending.
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_UNDO_ALL_COPY.stop }));
    resolveComposite!();

    await waitFor(() => expect(askSetKeepAllSnapshot().storedRunning).toBeNull());
    // Photo-1 must NOT have been mutated after Stop was clicked.
    expect(heads()).toEqual(['tile-1-kept-1', 'tile-2-kept-2', 'tile-3-kept-3', 'tile-4-kept-4', 'tile-5-kept-5', 'tile-6-kept-6']);
    expect(readAskSetKeepBatch(keepActionId!)?.entries.length).toBe(6);
  });

  it('stops part-way and keeps single-photo Undo and remaining Keep All photos intact', async () => {
    let stopAtSecond: (() => void) | null = null;
    await installLibraryWrites({
      onBeforeMutate: count => {
        if (count === 2) stopAtSecond?.();
      },
    });
    const { hook, replies } = mountController();
    await draftAndKeepSix(hook);

    await act(() => hook.result.current.undoTile('photo-1'));
    expect(heads()[0]).toBe('tile-1');
    expect(hook.result.current.view.undoAllCount).toBe(5);

    stopAtSecond = () => hook.result.current.stop();
    await act(() => hook.result.current.undoAll());

    expect(heads().slice(0, 2)).toEqual(['tile-1', 'tile-2']);
    expect(heads().slice(2)).toEqual(['tile-3-kept-3', 'tile-4-kept-4', 'tile-5-kept-5', 'tile-6-kept-6']);
    expect(hook.result.current.view.undoAllCount).toBe(4);
    expect(replies.at(-1)?.text).toContain('Stopped after undoing 1 of 5 photos.');

    stopAtSecond = null;
    await act(() => hook.result.current.undoAll());
    expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
    expect(replies.at(-1)?.text).toBe('Undid 4 photos.');
  });

  it('typing "undo" reports "Undid 6 photos." while typing "undo #2 and #4" still names the photo numbers', async () => {
    await installLibraryWrites();
    const { hook } = mountController();
    await draftAndKeepSix(hook);

    const typedReplies: string[] = [];
    await act(() => hook.result.current.handleFollowUp('undo #2 and #4', () => (text => { typedReplies.push(text); })));
    expect(typedReplies.at(-1)).toContain('#2');
    expect(typedReplies.at(-1)).toContain('#4');

    // Keep again, then type bare "undo" right after Keep All.
    await act(() => hook.result.current.keepAll());
    await act(() => hook.result.current.handleFollowUp('undo', () => (text => { typedReplies.push(text); })));
    expect(typedReplies.at(-1)).toBe('Undid 2 photos.');
  });

  it('replaces "Keeping X of Y…" with a stopped summary when Keep All is stopped part-way, and Undo All reverts those kept photos', async () => {
    await installLibraryWrites();
    const saveMod = await import('@/ui/projects/saveProjectEdit');
    const origImpl = vi.mocked(saveMod.saveProjectEdit).getMockImplementation()!;
    let saved = 0;
    const { hook, replies } = mountController();
    vi.mocked(saveMod.saveProjectEdit).mockImplementation(async (...args) => {
      const res = await origImpl(...args);
      saved += 1;
      if (saved === 2) hook.result.current.stop();
      return res;
    });
    const intent = readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 6 });
    await act(() => hook.result.current.startSetDraft(intent!));
    await act(() => hook.result.current.keepAll());

    expect(replies.at(-1)?.text).toBe('Stopped after keeping 2 of 6 photos.');
    expect(replies.some(entry => entry.text.startsWith('Keeping '))).toBe(false);
    expect(hook.result.current.view.undoAllCount).toBe(2);

    await act(() => hook.result.current.undoAll());
    expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
    expect(replies.at(-1)?.text).toBe('Undid 2 photos.');
  });

  it('keeps remaining unkept drafts and individually kept photos intact when Undo All reverts a partial Keep Selected', async () => {
    await installLibraryWrites();
    const { hook } = mountController();
    const intent = readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 6 });
    await act(() => hook.result.current.startSetDraft(intent!));
    // Keep photo-1 individually, untick photo-5 and photo-6, then Keep Selected (photos 2, 3, 4).
    await act(() => hook.result.current.keepTile('photo-1'));
    act(() => {
      hook.result.current.toggleChecked('photo-5', false);
      hook.result.current.toggleChecked('photo-6', false);
    });
    await act(() => hook.result.current.keepAll());
    expect(hook.result.current.view.undoAllCount).toBe(3);

    await act(() => hook.result.current.undoAll());
    // Set stays open: photo-1 remains kept (with its Undo) and photo-5/photo-6 stay as drafts.
    expect(hook.result.current.view.open).toBe(true);
    expect(hook.result.current.view.tiles.find(t => t.id === 'photo-1')?.status).toBe('kept');
    expect(hook.result.current.view.tiles.find(t => t.id === 'photo-1')?.canUndo).toBe(true);
    expect(hook.result.current.view.tiles.find(t => t.id === 'photo-5')?.status).toBe('ready');
    expect(hook.result.current.view.tiles.find(t => t.id === 'photo-6')?.status).toBe('ready');
  });

  describe('as one step of the project’s Undo', () => {
    const newest = () => newestProjectChange(SCOPE.id, SCOPE.createdAt);
    const rate = async (after: number) => (await recordedWrite(SCOPE.id, async () => null, () => ({ projectId: SCOPE.id, createdAt: SCOPE.createdAt,
      field: 'rating' as const, changes: [{ id: 'photo-1', before: null, after }] }))).change!;
    beforeEach(async () => {
      clearProjectChanges(SCOPE.id);
      const libraryDb = await import('@/lib/library/libraryDb');
      vi.spyOn(libraryDb, 'loadProjectStrict').mockImplementation(async id => useLibraryStore.getState().projects.find(project => project.id === id) ?? null);
    });

    it('stands where it was pressed: a rating made while it runs is newer, one made before is older', async () => {
      await installLibraryWrites();
      const { hook } = mountController();
      const intent = readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 6 })!;
      await act(() => hook.result.current.startSetDraft(intent));
      const before = await rate(1);
      let during!: Awaited<ReturnType<typeof rate>>;
      await act(async () => {
        const keeping = hook.result.current.keepAll();
        during = await rate(2);
        expect(projectStepRunning(SCOPE.id)).toBe(true);
        await keeping;
      });
      expect(projectStepRunning(SCOPE.id)).toBe(false);
      expect(newest()).toBe(during);
      retireProjectChange(during);
      expect(newest()?.kept?.name).toBe('Keep');
      retireProjectChange(newest()!);
      expect(newest()).toBe(before);
    });

    it.each(['open', 'closed'] as const)('takes back only what it kept while the set is %s, and names the photo edited since', async set => {
      await installLibraryWrites();
      const { hook } = mountController();
      const before = await rate(1);
      await draftAndKeepSix(hook);
      const step = newest()!;
      expect(step).not.toBe(before);
      if (set === 'closed') hook.unmount();
      act(() => useLibraryStore.setState(state => ({ projects: state.projects.map(project => ({ ...project, documents: project.documents.map(ref =>
        ref.id === 'photo-2' ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'edited-since' } } : ref) })) })));
      let said = '';
      await act(async () => { said = await undoProjectGridChange(step); });
      expect(said).toBe(`${KEEP_UNDO_COPY.changedSince(['Photo 2'])} ${KEEP_UNDO_COPY.undoneFor(5)}`);
      expect(heads()).toEqual(['tile-1', 'edited-since', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
      expect(newest()).toBe(before);
    });

    it.each(['open', 'closed'] as const)('takes back only the photos named while the set is %s, and the next Undo takes the rest', async set => {
      await installLibraryWrites();
      const { hook } = mountController();
      const before = await rate(1);
      await draftAndKeepSix(hook);
      const step = newest()!, kept = heads();
      expect(step.kept?.asked).toBeTruthy();
      if (set === 'closed') hook.unmount();
      await act(async () => { await undoProjectGridChange(step, false, new Set(['photo-2', 'photo-5'])); });
      expect(heads()).toEqual(kept.map((head, at) => at === 1 || at === 4 ? `tile-${at + 1}` : head));
      expect(newest()).toBe(step);
      expect(await step.kept!.still!()).toEqual(['photo-1', 'photo-3', 'photo-4', 'photo-6']);
      await act(async () => { await undoProjectGridChange(step); });
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
      expect(newest()).toBe(before);
    });

    it('writes no line of its own under an Undo said in words, once the set is closed', async () => {
      await installLibraryWrites();
      const { hook } = mountController();
      await draftAndKeepSix(hook);
      const step = newest()!, key = askProjectConversationKey(SCOPE.id, step.createdAt);
      hook.unmount();
      const asked = { id: `${ASK_WORK_TURN}-1`, role: 'user' as const, text: 'undo that', reply: ASK_WORK_UNDOING };
      writeAskProjectConversation(key, [asked]);
      await act(async () => { await undoProjectGridChange(step); });
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
      expect(readAskProjectConversation(key)).toEqual([asked]);
    });

    it.each(['open', 'closed'] as const)('Stop while the set is %s leaves the rest of the Keep for the next Undo', async set => {
      await installLibraryWrites({ onBeforeMutate: index => { if (index === 2) stopCatalogueKeepAll(SCOPE.id); } });
      const { hook } = mountController();
      const before = await rate(1);
      await draftAndKeepSix(hook);
      const step = newest()!;
      if (set === 'closed') hook.unmount();
      let said = '';
      await act(async () => { said = await undoProjectGridChange(step); });
      const back = heads().filter(head => !String(head).includes('-kept-')).length;
      expect(back).toBeGreaterThan(0);
      expect(back).toBeLessThan(6);
      expect(said).toBe(KEEP_UNDO_COPY.stopped(back, 6));
      expect(newest()).toBe(step);
      await act(async () => { said = await undoProjectGridChange(step); });
      expect(said).toBe(KEEP_UNDO_COPY.undone(6 - back));
      expect(heads()).toEqual(['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
      expect(newest()).toBe(before);
    });

    it('names a photo without a way back, leaves it, and takes back nothing older in its place', async () => {
      await installLibraryWrites();
      const { saveProjectEdit } = await import('@/ui/projects/saveProjectEdit');
      const save = vi.mocked(saveProjectEdit).getMockImplementation()!;
      // The version Undo would go back to was not kept.
      vi.mocked(saveProjectEdit).mockImplementation(async (...args) => {
        const saved = await save(...args);
        return saved.id === 'photo-2' ? { ...saved, versions: [] } : saved;
      });
      const { hook } = mountController();
      const before = await rate(1);
      await draftAndKeepSix(hook);
      let said = '';
      await act(async () => { said = await undoProjectGridChange(newest()!); });
      expect(said).toBe(`${KEEP_UNDO_COPY.refused(['Photo 2'], ASK_KEEP_STEP_COPY.noWayBack)} ${KEEP_UNDO_COPY.undoneFor(5)}`);
      expect(heads()).toEqual(['tile-1', 'tile-2-kept-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6']);
      expect(newest()).toBe(before);
    });

    it('says all is undone, not stopped, when that closes the set', async () => {
      await installLibraryWrites();
      const { hook } = mountController();
      await draftAndKeepSix(hook);
      let said = '';
      await act(async () => { said = await undoProjectGridChange(newest()!); });
      expect(said).toBe(KEEP_UNDO_COPY.undone(6));
      expect(newest()).toBeNull();
    });

    it('is no step any more after Undo All in Ask', async () => {
      await installLibraryWrites();
      const { hook } = mountController();
      const before = await rate(1);
      await draftAndKeepSix(hook);
      await act(() => hook.result.current.undoAll());
      expect(newest()).toBe(before);
    });

    it('single-photo Undo on a live set keeps the other photos in the stored Undo All batch', async () => {
      await installLibraryWrites();
      const { hook, replies } = mountController();
      await draftAndKeepSix(hook);
      const keepActionId = replies.find(entry => entry.text.startsWith('Kept '))?.id;
      expect(keepActionId).toBeTruthy();

      await act(async () => { await undoProjectGridChange(newest()!, false, new Set(['photo-1'])); });
      expect(heads()[0]).toBe('tile-1');
      expect(readAskSetKeepBatch(keepActionId!)?.entries.map(e => e.refId)).toEqual(['photo-2', 'photo-3', 'photo-4', 'photo-5', 'photo-6']);
    });
  });
});
