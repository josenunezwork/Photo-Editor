// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { aimAskSet } from '@/ui/projects/askSetAim';
import { useAskSetController } from './useAskSetController';

// Round 15 (orchestrator, agy Carbon review 2 finding 3): every public action of the controller is classified, and
// every set-changing one goes through the busy predicate (refuseWhileBusy): while a change runs (here, a Keep between
// its stored write and its kept record) it is refused with one plain line and changes nothing. changeScope was the
// one that slipped past.

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const project: LibraryProject = {
  id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: 2 }, (_, i) => ({ id: `photo-${i + 1}`, title: `Photo ${i + 1}`, width: 4000, height: 3000,
    layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i + 1}` } })),
};

beforeEach(() => {
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: 'project' });
  rememberProjectPhotoSelection('project', ['photo-1']);
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});
afterEach(() => { cleanup(); aimAskSet(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Controller = ReturnType<typeof useAskSetController>;

/** Actions that change the set: each must be refused while another change runs. */
const SET_CHANGING = {
  startEngine: c => c.startEngine('consent'),
  authorizeEngineWholePhoto: c => c.authorizeEngineWholePhoto('photo-2', { taskId: 'task', intentRevision: 0 }),
  answerEngineQuestion: c => c.answerEngineQuestion('photo-2', { text: 'Which?', intentRevision: 0 }, 'Blue'),
  correctEnginePhoto: c => c.correctEnginePhoto('photo-2', 'make them warmer\nthe left edge is rough'),
  // It may draw Before again.
  enginePhotoAsShown: c => c.enginePhotoAsShown('photo-2'),
  requeueEngineTile: c => c.requeueEngineTile('photo-2', 'make every photo brighter'),
  handleFollowUp: c => c.handleFollowUp('make them all warmer'),
  hearAimed: c => {
    aimAskSet({ projectId: 'project', refIds: ['photo-2'] });
    c.hearAimed('just crop them square', () => () => undefined);
  },
  keepTile: c => c.keepTile('photo-2'),
  keepAll: c => c.keepAll(),
  undoTile: c => c.undoTile('photo-1'),
  undoAll: c => c.undoAll(),
  toggleChecked: c => c.toggleChecked('photo-2', false),
  toggleSkipTile: c => c.toggleSkipTile('photo-2'),
  retryTile: c => c.retryTile('photo-2'),
  sendTileToEngine: c => c.sendTileToEngine('photo-2'),
  fixTileAtPoint: c => c.fixTileAtPoint('photo-2', { x: 1, y: 1 }),
  changeScope: c => c.changeScope('project'),
  finishSample: c => c.finishSample(),
  // A repeat of a kept fix drafts on other photos, so it waits for the Keep like every other set change.
  repeatKeptFix: c => c.repeatKeptFix({ kind: 'set', needsConsent: false, projectId: 'project', jobId: 'job', reason: 'empty-subject',
    words: 'make them warmer', refIds: ['photo-2'], count: 1 }),
} satisfies Partial<Record<keyof Controller, (c: Controller) => unknown>>;
/** The lifecycle: a new set, Stop, Stop beside the first three, close and retire end whatever runs, by design; they are never refused. */
const LIFECYCLE = ['startSetDraft', 'stop', 'stopFirstThree', 'close', 'retire'] as const;
/**
 * Reading only: the view, the 100% inspection, the preview-shown mark, the Keep fidelity choice and the way to the
 * project's Looks… dialog change no photo. The remembered scope only decides which photos a later request covers.
 * `takesWords` and `draftCounts` answer the host's scope line and its Discard Drafts question; `enginePress` and
 * `enginePhotoGone` only whether a press still stands and its photo has gone. `waitingLine` says where a set left behind
 * waits, and `onShowOnGrid` only moves the review back to the grid.
 */
const VIEW_ONLY = ['view', 'markEnginePreviewPresented', 'inspectTile100', 'closeInspection', 'setFidelity', 'openProjectLooks', 'rememberedScope', 'forgetScope',
  'takesWords', 'draftCounts', 'enginePress', 'enginePhotoGone', 'waitingLine', 'onShowOnGrid'] as const;

async function keepInFlight() {
  const finish = { open: () => undefined as void };
  const finished = new Promise<void>(resolve => { finish.open = resolve; });
  let stored = 0;
  const save = vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef, _doc, _actions, _fidelity, opts) => {
    opts?.assertMaySave?.();
    stored += 1;
    const savedRef: LibraryDocumentRef = { ...beforeRef, revisionAtAdd: stored, source: { kind: 'snapshot', tileDocumentId: `kept-${beforeRef.id}` },
      versions: [{ id: `ver-${beforeRef.id}`, savedAt: 10, tileDocumentId: `tile-${beforeRef.id.slice(6)}`, estimatedBytes: 1600, revisionAtSave: 0,
        title: beforeRef.title, width: beforeRef.width, height: beforeRef.height, layerCount: 1 }] };
    useLibraryStore.setState(state => ({ projects: state.projects.map(p => p.id === projId
      ? { ...p, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) } : p) }));
    if (stored === 1) await finished;
    return savedRef;
  });
  const replies: string[] = [];
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;
  const hook = renderHook(() => useAskSetController({ actions, onReply: text => { if (text) replies.push(text); } }));
  await act(() => hook.result.current.startSetDraft(
    readAskSetRequest('make every photo brighter', { hasOpenDocument: false, availableSetCount: 2 })!, 'selection'));
  let keeping!: Promise<void>;
  act(() => { keeping = hook.result.current.keepTile('photo-1'); });
  // The Keep has written the stored photo and has not yet recorded it as kept.
  await waitFor(() => expect(stored).toBe(1));
  replies.length = 0;
  return { hook, save, replies, finish: async () => { finish.open(); await act(async () => { await keeping; }); } };
}

const shape = (c: Controller) => JSON.stringify({ scope: c.view.scope, preparing: c.view.preparing,
  tiles: c.view.tiles.map(tile => [tile.id, tile.status, tile.skipped, tile.checked, tile.afterUrl, tile.busyAction]) });

it('r15: every public action of the controller is classified (set-changing, lifecycle or view-only)', () => {
  const hook = renderHook(() => useAskSetController({ actions: null }));
  const classified = [...Object.keys(SET_CHANGING), ...LIFECYCLE, ...VIEW_ONLY].sort();
  expect(Object.keys(hook.result.current).sort()).toEqual(classified);
});

it.each(Object.keys(SET_CHANGING) as (keyof typeof SET_CHANGING)[])(
  'r15: while a Keep is between its stored write and its kept record, %s is refused with one line and changes nothing',
  async name => {
    const { hook, save, replies, finish } = await keepInFlight();
    const before = shape(hook.result.current);
    await act(async () => { await SET_CHANGING[name](hook.result.current); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(replies).toEqual([COPY.replyChangeInProgress]);
    expect(shape(hook.result.current)).toBe(before);
    expect(save).toHaveBeenCalledTimes(1);
    await finish();
    // The Keep lands as it would have: kept, with its Undo, and no second write.
    expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.status, tile.canUndo]))
      .toEqual([['photo-1', 'kept', true]]);
    expect(save).toHaveBeenCalledTimes(1);
  },
);
