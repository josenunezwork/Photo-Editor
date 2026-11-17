import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

const storage = vi.hoisted(() => ({ available: 0, materialize: vi.fn() }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: async () => ({
  loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
  projectSnapshotStorageHeadroom: async () => storage.available,
  projectDocumentToFile: storage.materialize,
}) }));
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 3 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })) };

beforeEach(() => {
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function compile(text: string) {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 3 });
  if (!intent) throw new Error('Expected set request');
  return intent;
}

describe('whole-set controller', () => {
  it('asks once which numbered reference “this one” means without an open photo or selection, then uses the answer', async () => {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('give all of these the same warm look as this one')));
    expect(reply).toHaveBeenCalledExactlyOnceWith(COPY.replyClarifyOnce('this one', [], 3), false);
    expect(result.current.view.firstPreviewMs).toBeNull();
    await act(() => result.current.handleFollowUp('this one'));
    expect(reply).toHaveBeenCalledTimes(1);
    await act(() => result.current.handleFollowUp('#2'));
    expect(result.current.view.intent?.referenceLook?.target).toEqual({ ordinal: 2 });
    expect(result.current.view.preparing).toBe(false);
  });

  it('blocks a storage-short Keep All before the first full-size publication and reports the safe count', async () => {
    const visit = vi.fn(async () => project.documents[0]);
    const actions = { applyAskSetFullSize: vi.fn(), withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions;
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    expect(result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
    storage.available = 4000 * 3000 * 4 + 65_536;
    await act(() => result.current.keepAll());
    expect(result.current.view.storageNotice).toBe(COPY.storageBeforeKeep(1, 3));
    expect(actions.withTransientLibrarySnapshotDocument).not.toHaveBeenCalled();
    expect(actions.applyAskSetFullSize).not.toHaveBeenCalled();
    expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
    expect(project.documents.every(ref => !ref.versions?.length)).toBe(true);
    storage.available = Infinity;
    await act(() => result.current.keepAll());
    expect(result.current.view.storageNotice).toBeNull();
    expect(result.current.view.tiles.every(tile => tile.status === 'kept')).toBe(true);
    expect(reply).toHaveBeenLastCalledWith(COPY.replyKeptSet(3, 3), false);
  });
});


it('retains the kept open-tab state when another tile is changed', async () => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  const document = createBlankDocument(20, 20, 'Open photo');
  useEditorStore.setState({ document });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [1, 2].map(i => ({ ...createEmptyDocumentTab(`tab-${i}`),
    kind: 'document' as const, title: `Photo ${i}`, session })) });
  const actions = { switchDocumentTab: vi.fn(), applyAskSetFullSize: vi.fn(async () => document),
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) })) } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all open photos warmer')));
  await act(() => result.current.keepTile('tab-1'));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
  act(() => result.current.toggleChecked('tab-2', false));
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});


it('drafts the selected project rather than the unrelated editor photo’s project', async () => {
  const previous = createBlankDocument(20, 20, 'Previous photo');
  rememberProjectDocumentLink(previous.id, { projectId: 'unrelated', refId: 'old' });
  useEditorStore.setState({ document: previous });
  useAgentWorkspaceStore.setState({ projectScopeId: project.id });
  rememberProjectPhotoSelection(project.id, ['photo-1', 'photo-3']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(compile('make these consistent')));
  expect(result.current.view.scope).toBe('selection');
  expect(result.current.view.projectId).toBe(project.id);
  expect(result.current.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-1', 'photo-3']);
  expect(result.current.view.tiles.every(tile => tile.status === 'ready')).toBe(true);
  expect(useEditorStore.getState().document).toBe(previous);
  useAgentWorkspaceStore.setState({ projectScopeId: null });
});


it('requires the smaller-version action after a texture refusal and never lets Keep All choose it', async () => {
  storage.available = Infinity;
  storage.materialize.mockResolvedValue(new File(['pixels'], 'smaller.png', { type: 'image/png' }));
  const visit = vi.fn().mockRejectedValue(new Error("Document is 8495 × 5663 px, above this GPU's 8192 px texture limit."));
  const opened = createBlankDocument(20, 20, 'Smaller');
  const smallerVisit = vi.fn(async (_file: File, callback: () => Promise<unknown>) => callback());
  const apply = vi.fn(async () => opened);
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit,
    withTransientImageDocument: smallerVisit } as unknown as CanvasActions;
  const { result } = renderHook(() => useAskSetController({ actions }));
  await act(() => result.current.startSetDraft(compile('make all photos warmer')));
  const tile = result.current.view.tiles[0]!;
  await act(() => result.current.keepTile(tile.id));
  expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);
  expect(result.current.view.tiles[0]?.note).toBe(COPY.smallerVersionMeaning("Document is 8495 × 5663 px, above this GPU's 8192 px texture limit."));
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepAll());
  expect(smallerVisit).not.toHaveBeenCalled();
  await act(() => result.current.keepTile(tile.id));
  expect(storage.materialize).toHaveBeenCalledWith(project.documents[0]);
  expect(smallerVisit).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledOnce();
  expect(result.current.view.tiles[0]?.status).toBe('kept');
});
