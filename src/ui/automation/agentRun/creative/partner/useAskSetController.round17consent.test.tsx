// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { useAskSetController } from './useAskSetController';

// Round 17 (orchestrator post-check r17, finding 3, consent): the person's Keep All box is theirs. A photo the person
// unticked stays unticked through a failed change, its Retry, Stop, Undo and later words; only their own click ticks it.

const ops = vi.hoisted(() => ({
  failAnalyze: null as null | ((rgba0: number) => boolean),
  failRender: null as null | ((rgba0: number) => boolean),
}));
vi.mock('@/ui/canvas/agent/partner/askSetWorkerOps', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/canvas/agent/partner/askSetWorkerOps')>();
  return {
    ...real,
    analyzeSetTileInWorker: async (payload: Parameters<typeof real.analyzeSetTileInWorker>[0]) => {
      if (ops.failAnalyze?.(payload.rgba[0]!)) throw new Error('worker analyse failed');
      return real.analyzeSetTileInWorker(payload);
    },
    renderSetTilePreviewInWorker: async (payload: Parameters<typeof real.renderSetTilePreviewInWorker>[0]) => {
      if (ops.failRender?.(payload.rgba[0]!)) throw new Error('worker render failed');
      return real.renderSetTilePreviewInWorker(payload);
    },
  };
});

const thumbs = vi.hoisted(() => ({ hold: null as Promise<void> | null, waiting: 0, holdUndo: null as Promise<void> | null, undoCalls: 0 }));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> => {
      if (thumbs.hold) {
        thumbs.waiting += 1;
        await thumbs.hold;
      }
      return refs.map(ref => ({ ...ref, thumbnail: null }));
    },
    mutateProjectTileReferences: async (
      projId: string,
      transform: (p: LibraryProject) => LibraryProject | null,
      _reason?: unknown,
      _now?: unknown,
      _extra?: unknown,
      _more?: unknown,
      onSaved?: (saved: boolean) => void,
    ) => {
      thumbs.undoCalls += 1;
      if (thumbs.holdUndo) await thumbs.holdUndo;
      const current = useLibraryStore.getState().projects.find(p => p.id === projId);
      if (!current) {
        onSaved?.(false);
        return { status: 'missing' as const };
      }
      const next = transform(current);
      if (!next || next === current) {
        onSaved?.(false);
        return { status: 'no-op' as const, project: current };
      }
      useLibraryStore.setState(state => ({
        projects: state.projects.map(p => (p.id === projId ? next : p)),
      }));
      onSaved?.(true);
      return { status: 'changed' as const, project: next };
    },
  };
});

const segmentation = vi.hoisted(() => ({
  face: null as unknown,
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (_source: unknown, _signal: unknown, _inference: unknown,
    options: { onFaceGrid?: (face: unknown) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    return segmentation.cutout?.() ?? null;
  },
}));

const storage = vi.hoisted(() => ({
  composite: null as null | ((id: string, call: number) => Uint8Array | Promise<Uint8Array>),
  calls: new Map<string, number>(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => {
      const call = (storage.calls.get(id) ?? 0) + 1;
      storage.calls.set(id, call);
      return { width: 20, height: 20, data: storage.composite ? await storage.composite(id, call) : new Uint8Array(1600).fill(160) };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const makeProject = (count: number, titles?: readonly string[], id = 'project', name = 'Photos'): LibraryProject => ({
  id,
  name,
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `${id === 'project' ? 'photo' : `${id}-photo`}-${i + 1}`,
    title: titles?.[i] ?? `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

const setPhotoCount = (count: number, titles?: readonly string[]) => {
  useLibraryStore.setState({ projects: [makeProject(count, titles)], hubProjectId: 'project' });
};

beforeEach(() => {
  segmentation.face = null;
  segmentation.cutout = null;
  ops.failAnalyze = null;
  ops.failRender = null;
  thumbs.hold = null;
  thumbs.waiting = 0;
  thumbs.holdUndo = null;
  thumbs.undoCalls = 0;
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  setPhotoCount(2);
  rememberProjectPhotoSelection('project', []);
  let next = 0;
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        next += 1;
        return `blob:preview-${next}`;
      }
      static revokeObjectURL() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

function mockSaveWithVersions() {
  let saveCounter = 0;
  return vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (projId, beforeRef) => {
    saveCounter += 1;
    const prevTileId = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'handle';
    const savedRef: LibraryDocumentRef = {
      ...beforeRef,
      revisionAtAdd: saveCounter,
      source: { kind: 'snapshot', tileDocumentId: `kept-${beforeRef.id}` },
      versions: [
        ...(beforeRef.versions ?? []),
        {
          id: `ver-${beforeRef.id}-${saveCounter}`,
          savedAt: 10 + saveCounter,
          tileDocumentId: prevTileId,
          estimatedBytes: 1600,
          revisionAtSave: 0,
          title: beforeRef.title,
          width: beforeRef.width,
          height: beforeRef.height,
          layerCount: 1,
        },
      ],
    };
    useLibraryStore.setState(state => ({
      projects: state.projects.map(p =>
        p.id === projId
          ? { ...p, updatedAt: 10 + saveCounter, documents: p.documents.map(d => (d.id === beforeRef.id ? savedRef : d)) }
          : p,
      ),
    }));
    return savedRef;
  });
}

async function retryAndLand(hook: Hook, index: number) {
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
}
const keepActions = () => ({
  applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
  withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
} as unknown as CanvasActions);


const LEVELS: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 161 };

/** Three project photos made brighter, all ready and ticked; #2 then unticked by the person. */
async function brighterSetWithTwoUnticked() {
  setPhotoCount(3);
  storage.composite = id => opaqueOf(LEVELS[id] ?? 160);
  mockSaveWithVersions();
  const actions = keepActions();
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(request('make every photo brighter', 3)));
  expect(hook.result.current.view.tiles.map(t => [t.status, t.checked])).toEqual([['ready', true], ['ready', true], ['ready', true]]);
  act(() => hook.result.current.toggleChecked('photo-2', false));
  expect(hook.result.current.view.tiles.map(t => t.checked)).toEqual([true, false, true]);
  return { hook, actions };
}

const keptCount = (actions: CanvasActions) => (actions.applyAskSetFullSize as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

/** Makes #2's next render fail once (its source level is 135). */
const failNextRenderOfTwo = () => {
  let failed = false;
  ops.failRender = rgba0 => {
    if (failed || rgba0 !== 135) return false;
    failed = true;
    return true;
  };
};

it('r17 finding 3: untick, a failed change, Retry, Keep All: the unticked photo is not kept', async () => {
  // Control: the same change without the failure keeps the untick.
  const control = await brighterSetWithTwoUnticked();
  await act(async () => { await control.hook.result.current.handleFollowUp('make them all warmer'); });
  expect(control.hook.result.current.view.tiles.map(t => t.checked)).toEqual([true, false, true]);
  await act(() => control.hook.result.current.keepAll());
  expect(keptCount(control.actions)).toBe(2);
  control.hook.unmount();

  const { hook, actions } = await brighterSetWithTwoUnticked();
  failNextRenderOfTwo();
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true, checked: false });
  ops.failRender = null;
  await retryAndLand(hook, 1);
  expect(hook.result.current.view.tiles.map(t => t.checked)).toEqual([true, false, true]);
  await act(() => hook.result.current.keepAll());
  expect(keptCount(actions)).toBe(2);
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['kept', 'ready', 'kept']);
});

it('r17 finding 3: later words, "undo that" and the person\'s own tick: only the click ticks it back', async () => {
  const { hook } = await brighterSetWithTwoUnticked();
  failNextRenderOfTwo();
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  ops.failRender = null;
  await retryAndLand(hook, 1);
  await act(async () => { await hook.result.current.handleFollowUp('make #2 a bit brighter'); });
  await act(async () => { await hook.result.current.handleFollowUp('undo that'); });
  await act(async () => { await hook.result.current.handleFollowUp('make them all cooler'); });
  expect(hook.result.current.view.tiles.map(t => [t.status, t.checked])).toEqual([['ready', true], ['ready', false], ['ready', true]]);
  act(() => hook.result.current.toggleChecked('photo-2', true));
  expect(hook.result.current.view.tiles.map(t => t.checked)).toEqual([true, true, true]);
});

it('r17 finding 3: a fresh set resets the person\'s choice', async () => {
  const { hook } = await brighterSetWithTwoUnticked();
  await act(() => hook.result.current.startSetDraft(request('make every photo brighter', 3)));
  expect(hook.result.current.view.tiles.map(t => [t.status, t.checked])).toEqual([['ready', true], ['ready', true], ['ready', true]]);
});
