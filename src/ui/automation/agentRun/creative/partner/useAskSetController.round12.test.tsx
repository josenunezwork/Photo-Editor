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
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import * as saveProjectEditMod from '@/ui/projects/saveProjectEdit';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 12 (orchestrator adversarial post-check r12): each test reproduced a confirmed finding on 5e93beabc360.
// The test name states the defect; each assertion states the behaviour the controller now has.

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

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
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
const brighter = (count = 2) => request('make every photo brighter', count);
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

function recorder() {
  const sent: string[] = [];
  const state = { accepted: 0, sent, accept: () => { state.accepted += 1; return (text: string) => { sent.push(text); }; } };
  return state;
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

it('r12 finding 4: Stop during a kept Undo in "undo #1 and #2" leaves #1 as it was (the unmarked loop honours Stop)', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
  const hook = renderHook(() => useAskSetController({ actions: keepActions() }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  await act(() => hook.result.current.keepTile('photo-2'));
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['ready', 'kept']);
  const heldUndo = gate();
  thumbs.holdUndo = heldUndo.opened;
  const r = recorder();
  let undoTurn!: Promise<boolean>;
  act(() => { undoTurn = hook.result.current.handleFollowUp('undo #1 and #2', r.accept); });
  await waitFor(() => expect(thumbs.undoCalls).toBe(1));
  const before = hook.result.current.view.tiles[0]!;
  act(() => hook.result.current.stop());
  thumbs.holdUndo = null;
  heldUndo.open();
  await act(async () => { await undoTurn; });
  const after = hook.result.current.view.tiles[0]!;
  expect([after.status, after.skipped, after.note]).toEqual([before.status, before.skipped, before.note]);
  expect(r.sent).toEqual([]);
});

it('r12 finding 6: answering the reference question is not a Stop; the waiting photos never show as stopped', async () => {
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('give all of these the same warm look as this one', 3)));
  const waiting = hook.result.current.view.tiles.map(t => [t.status, t.note, t.prepRetry]);
  expect(waiting[0]).toEqual(['preparing', COPY.notePreparing, undefined]);
  const held = gate();
  thumbs.hold = held.opened;
  let turn!: Promise<boolean>;
  act(() => { turn = hook.result.current.handleFollowUp('#2'); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  expect(hook.result.current.view.tiles.map(t => [t.status, t.note, t.prepRetry])).toEqual(waiting);
  // Stop during that read cancels the answer's preparation; the set still waits for its answer, as it was.
  act(() => hook.result.current.stop());
  thumbs.hold = null;
  held.open();
  await act(async () => { await turn; });
  expect(hook.result.current.view.tiles.map(t => [t.status, t.note, t.prepRetry])).toEqual(waiting);
  // The question is still answerable.
  await act(async () => { await hook.result.current.handleFollowUp('#2'); });
  await waitFor(() => expect(hook.result.current.view.tiles.every(t => t.status === 'ready')).toBe(true));
});

it('r12 finding 5: after a scope change that brings back only kept photos, an undone photo\'s Retry is tone matched to the set', async () => {
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 170, 'tile-3': 140 };
  storage.composite = id => opaqueOf(levels[id] ?? 140);
  setPhotoCount(2);
  mockSaveWithVersions();
  const hook = renderHook(() => useAskSetController({ actions: keepActions() }));
  await act(() => hook.result.current.startSetDraft(request('make them all match each other', 2)));
  const first = hook.result.current.view.tiles[0]!;
  expect(first.note).toContain('Tone matched to the set');
  await act(() => hook.result.current.keepAll());
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['kept', 'kept']);
  await act(async () => { hook.result.current.changeScope('project'); await new Promise(r => setTimeout(r, 30)); });
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(hook.result.current.view.tiles[0]!.status).toBe('ready');
  ops.failRender = v => v === 110;
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  ops.failRender = null;
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  await act(async () => { await hook.result.current.handleFollowUp('undo that'); });
  await retryAndLand(hook, 0);
  const t = hook.result.current.view.tiles[0]!;
  expect([t.note, t.brightnessScore]).toEqual([first.note, first.brightnessScore]);
});

/** Three photos, one tone target ('make them all match each other'); the run's tile-2 read is held when given. */
async function matchRun(stopDuringTile2: boolean) {
  storage.calls.clear();
  setPhotoCount(3);
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 160 };
  const held = gate();
  storage.composite = async (id, call) => {
    if (stopDuringTile2 && id === 'tile-2' && call === 1) await held.opened;
    return opaqueOf(levels[id]!);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let run!: Promise<void>;
  act(() => { run = hook.result.current.startSetDraft(request('make them all match each other', 3)); });
  if (stopDuringTile2) {
    await waitFor(() => expect(storage.calls.get('tile-2')).toBe(1));
    act(() => hook.result.current.stop());
    held.open();
  }
  await act(() => run);
  return hook;
}
const toneView = (hook: Hook) => hook.result.current.view.tiles.map(t => [t.status, t.checked, t.note, Number(t.brightnessScore.toFixed(4))]);

it('r12 finding 2: Stop before the tone run settles, then Retry each photo: the drafts are the never-failed run\'s, not new partial medians', async () => {
  const control = await matchRun(false);
  const expected = toneView(control);
  control.unmount();

  const stopped = await matchRun(true);
  expect(stopped.result.current.view.tiles.map(t => [t.status, t.prepRetry])).toEqual([['error', true], ['error', true], ['error', true]]);
  for (const index of [0, 1, 2]) await retryAndLand(stopped, index);
  expect(toneView(stopped)).toEqual(expected);
});

it('r12 finding 2: the photos can be retried in any order; every Retry matches the one settled target', async () => {
  const control = await matchRun(false);
  const expected = toneView(control);
  control.unmount();

  const stopped = await matchRun(true);
  for (const index of [2, 0, 1]) await retryAndLand(stopped, index);
  expect(toneView(stopped)).toEqual(expected);
});

it('r12 finding 2: Stop during the settle pass, then Retry: never the unsettled provisional draft', async () => {
  const control = await matchRun(false);
  const expected = toneView(control);
  control.unmount();

  storage.calls.clear();
  setPhotoCount(3);
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 135, 'tile-3': 160 };
  storage.composite = id => opaqueOf(levels[id]!);
  // Holds the first settle-pass render (the 4th render: three drafts, then the settle pass).
  const held = gate();
  let renders = 0;
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    renders += 1;
    if (renders === 4) await held.opened;
    return realRender(payload, signal);
  });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let run!: Promise<void>;
  act(() => { run = hook.result.current.startSetDraft(request('make them all match each other', 3)); });
  await waitFor(() => expect(renders).toBe(4));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => run);
  const stoppedTiles = hook.result.current.view.tiles.filter(t => t.status === 'error');
  expect(stoppedTiles.length).toBeGreaterThan(0);
  for (const tile of stoppedTiles) await retryAndLand(hook, tile.ordinal - 1);
  expect(toneView(hook)).toEqual(expected);
});

it('r12 PROBE B: Retry, Stop, Retry again while the first read is still held: the stale read lands nothing', async () => {
  setPhotoCount(2);
  ops.failRender = v => v === 140;
  storage.composite = id => opaqueOf(id === 'tile-1' ? 140 : 150);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  ops.failRender = null;
  const first = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-1' && call === 2) await first.opened;
    return opaqueOf(id === 'tile-1' ? 140 : 150);
  };
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-1')).toBe(2));
  act(() => hook.result.current.stop());
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[0]!.status).toBe('ready'));
  const landed = hook.result.current.view.tiles[0]!;
  first.open();
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
  expect(hook.result.current.view.tiles[0]).toEqual(landed);
});

it('r12 finding 3: in product-group scope a retried photo never adds its own fresh sample to the frozen group target', async () => {
  setPhotoCount(2, ['mug_1', 'mug_2']);
  const levels: Record<string, number> = { 'tile-1': 200, 'tile-2': 120 };
  const subjectOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? ((i >> 2) < 60 ? 0 : 255) : value));
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return subjectOf(levels[id]!);
  };
  const tones: { id: number; exposureEv: number | null }[] = [];
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    tones.push({ id: payload.rgba[0]!, exposureEv: payload.toneAdjustment?.exposureEv ?? null });
    return realRender(payload, signal);
  });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('match the tone across the photos', 2)));
  const sibling = hook.result.current.view.tiles[0]!;
  // The sibling was drafted against the frozen plan: its group had no peer.
  expect(sibling.toneOutcome).toMatchObject({ matched: false, noPeers: true });
  tones.length = 0;
  await retryAndLand(hook, 1);
  const retried = hook.result.current.view.tiles[1]!;
  // The retried photo is matched to that same frozen plan (no peer), never to a target holding its own sample.
  expect(retried.toneOutcome).toEqual(sibling.toneOutcome);
  expect(tones.filter(t => t.id === 120).every(t => !t.exposureEv)).toBe(true);
  expect(hook.result.current.view.tiles[0]).toEqual(sibling);
});
