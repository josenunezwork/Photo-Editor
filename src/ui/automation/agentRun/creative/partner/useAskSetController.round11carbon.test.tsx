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
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 11: the Carbon review-2 reproduction suite (run red on f34a8ebf1c70), kept as regression tests. Each test
// name states the defect it reproduced; each assertion states the behaviour the controller now has.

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
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);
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

// ── New Round 10 findings (978d7498b231..f34a8ebf1c70) ─────────────────────

it('NO-DELETE / UNDO-ROUNDTRIP (keepAll unlocked during follow-up render): clicking Keep All while "undo that" renders saves the undone edit to stored project photos', async () => {
  setPhotoCount(2);
  const appliedOps: unknown[][] = [];
  const apply = vi.fn(async (req: { readonly operations: readonly unknown[] }) => {
    appliedOps.push([...req.operations]);
    return createBlankDocument(20, 20, 'Kept');
  });
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  const actions = { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions;
  const savedRefs: string[] = [];
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_projectId, ref) => {
    savedRefs.push(ref.id);
    return { ...ref, source: { kind: 'snapshot', tileDocumentId: `saved-${ref.id}` } };
  });

  // Control: operations without warmth (after brighter + warmer + undo that settles).
  const control = renderHook(() => useAskSetController({ actions }));
  await act(() => control.result.current.startSetDraft(brighter(2)));
  await act(() => control.result.current.handleFollowUp('make them all warmer'));
  await act(() => control.result.current.handleFollowUp('undo that'));
  await act(() => control.result.current.keepAll());
  expect(appliedOps).toHaveLength(2);
  const cleanOps = appliedOps[0]!;
  control.unmount();
  appliedOps.length = 0;
  savedRefs.length = 0;

  // Test: click keepAll() while accepted "undo that" is rendering in the worker.
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const held = gate();
  let heldUndoRenders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!signal) {
      heldUndoRenders += 1;
      await held.opened;
    }
    return realRender(payload, signal);
  });

  const undo = recorder();
  let undoTurn!: Promise<boolean>;
  act(() => { undoTurn = hook.result.current.handleFollowUp('undo that', undo.accept); });
  await waitFor(() => expect(heldUndoRenders).toBe(1));
  expect(undo.accepted).toBe(1);

  // Under "one change at a time", Keep All while "undo that" is running must be refused (or never save pre-undo warmth).
  await act(() => hook.result.current.keepAll());
  held.open();
  await act(async () => { await undoTurn; });

  if (savedRefs.length > 0) {
    // If Keep All ran, it must not have saved the undone warmth operations onto stored project photos.
    expect(appliedOps).toEqual([cleanOps, cleanOps]);
  } else {
    expect(savedRefs).toEqual([]);
  }
});

it('UNDO-ROUNDTRIP / NO-DELETE (stop() fails to stop multi-tile kept Undo loop): Stop during "undo that" after Keep All still reverts stored photo-2 after Stop', async () => {
  setPhotoCount(2);
  mockSaveWithVersions();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => createBlankDocument(20, 20, 'Kept')),
    withTransientLibrarySnapshotDocument: vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback()),
  } as unknown as CanvasActions;

  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  await act(() => hook.result.current.keepAll());
  expect(hook.result.current.view.tiles.map(t => t.status)).toEqual(['kept', 'kept']);

  const heldUndo = gate();
  thumbs.holdUndo = heldUndo.opened;
  let undoTurn!: Promise<boolean>;
  act(() => { undoTurn = hook.result.current.handleFollowUp('undo that'); });
  await waitFor(() => expect(thumbs.undoCalls).toBe(1));

  // User clicks Stop while photo-1's storage Undo is running: photo-2 must NOT be reverted on disk after Stop.
  act(() => hook.result.current.stop());
  thumbs.holdUndo = null;
  heldUndo.open();
  await act(async () => { await undoTurn; });

  expect(thumbs.undoCalls).toBe(1);
  expect(useLibraryStore.getState().projects[0]!.documents[1]!.source).toEqual({
    kind: 'snapshot',
    tileDocumentId: 'kept-photo-2',
  });
});

it('Log-Draft Invariant (changeInProgress omits preparingRef): follow-up accepted during settle re-render is overwritten by replanSetToneAdjustments while leaving internal.steerWords updated', async () => {
  const levels: Record<string, number> = { 'tile-1': 140, 'tile-2': 170, 'tile-3': 150 };
  storage.composite = id => opaqueOf(levels[id]!);
  setPhotoCount(3);

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const settleGate = gate();
  let photo1Renders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (signal && payload.rgba[0] === 140) {
      photo1Renders += 1;
      if (photo1Renders === 2) await settleGate.opened;
    }
    return realRender(payload, signal);
  });

  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('make all the photos match each other', 3)); });
  await waitFor(() => expect(photo1Renders).toBe(2));
  expect(hook.result.current.view.preparing).toBe(true);

  // User sends "make them all warmer" while preparation's settle pass is still in progress.
  const warmer = recorder();
  await act(async () => {
    await hook.result.current.handleFollowUp('make them all warmer', warmer.accept);
  });

  settleGate.open();
  await act(() => prep);

  // Either the message was refused while preparing (warmer.accepted === 0), OR if accepted, tile 1 must carry the warmth!
  if (warmer.accepted > 0) {
    expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);
  } else {
    expect(warmer.accepted).toBe(0);
  }
});

it('Stop during settle re-render leaves provisional unmatched Photo 1 ready and checked with identity operations', async () => {
  const levels: Record<string, number> = { 'tile-1': 140, 'tile-2': 170, 'tile-3': 150 };
  storage.composite = id => opaqueOf(levels[id]!);
  setPhotoCount(3);

  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const settleGate = gate();
  let photo1Renders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (signal && payload.rgba[0] === 140) {
      photo1Renders += 1;
      if (photo1Renders === 2) await settleGate.opened;
    }
    return realRender(payload, signal);
  });

  const appliedOps: unknown[][] = [];
  const actions = {
    applyAskSetFullSize: vi.fn(async (req: { readonly operations: readonly unknown[] }) => {
      appliedOps.push([...req.operations]);
      return createBlankDocument(20, 20, 'Kept');
    }),
    withTransientLibrarySnapshotDocument: vi.fn(async (_s: unknown, cb: () => Promise<unknown>) => cb()),
  } as unknown as CanvasActions;
  vi.spyOn(saveProjectEditMod, 'saveProjectEdit').mockImplementation(async (_id, ref) => ref);

  const hook = renderHook(() => useAskSetController({ actions }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('make all the photos match each other', 3)); });
  await waitFor(() => expect(photo1Renders).toBe(2));

  // Stop during Photo 1's settle render: Photo 1 still only has its 1-sample provisional identity draft (operations: []).
  act(() => hook.result.current.stop());
  settleGate.open();
  await act(() => prep);

  // Photo 1 must NOT sit ready and checked with 0 operations as if it were matched to the set!
  const tile1 = hook.result.current.view.tiles[0]!;
  if (tile1.status === 'ready' && tile1.checked) {
    await act(() => hook.result.current.keepTile('photo-1'));
    expect(appliedOps[0]?.length ?? 0).toBeGreaterThan(0);
  } else {
    expect(tile1.checked).toBe(false);
  }
});

it('Project-switch Stop during thumbnail read leaves Project A ghost review open and unlocked inside Project B', async () => {
  const projectA = makeProject(2, ['A1', 'A2'], 'project-a', 'Project A');
  const projectB = makeProject(2, ['B1', 'B2'], 'project-b', 'Project B');
  useLibraryStore.setState({ projects: [projectA, projectB], hubProjectId: 'project-a' });

  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  expect(hook.result.current.view.projectId).toBe('project-a');
  expect(hook.result.current.view.open).toBe(true);

  // User switches to Project B and starts a set draft on Project B; Stop is pressed while Project B reads thumbnails.
  const held = gate();
  thumbs.hold = held.opened;
  let prepB!: Promise<void>;
  act(() => {
    useLibraryStore.setState({ hubProjectId: 'project-b' });
    prepB = hook.result.current.startSetDraft(brighter(2));
  });
  await waitFor(() => expect(thumbs.waiting).toBe(1));

  act(() => hook.result.current.stop());
  thumbs.hold = null;
  held.open();
  await act(() => prepB);

  // Workspace is now on Project B, so Project A's set review must NOT remain open on screen inside Project B: it waits.
  expect(hook.result.current.view.outOfScope).toBe(true);
  expect(hook.result.current.waitingLine()).toContain('Project A');
});

it('Worker ok:false on "make #2 warmer" or "undo #2" targeting a skipped photo hides the failure and lies in the reply', async () => {
  storage.composite = id => pixelsOf(id === 'tile-2' ? 90 : 200);
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  await act(() => hook.result.current.handleFollowUp('skip #2'));
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(true);

  ops.failRender = v => v === 90;
  const adjust = recorder();
  await act(async () => {
    await hook.result.current.handleFollowUp('make #2 warmer', adjust.accept);
  });

  // Explicitly targeting #2 when the worker fails must report that #2 couldn't be updated (not "made no changes"),
  // and un-skip #2 or show the error note so Retry is visible.
  expect(adjust.sent).toEqual([COPY.replyNotUpdated([2])]);
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(false);
});

// ── Unfixed Round 1 findings ("Earlier findings") ────────────────────────────

it('Round 1 Finding 2a — UNDO-ROUNDTRIP (chained undo): after undoing #3 words and skipping #3, "undo that" still undoes earlier whole-set words on #1 and #2', async () => {
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  const baseline = hook.result.current.view.tiles.map(t => t.warmthScore);

  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  await act(() => hook.result.current.handleFollowUp('make #3 darker'));
  await act(() => hook.result.current.handleFollowUp('undo that'));
  await act(() => hook.result.current.handleFollowUp('skip #3'));

  const secondUndo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', secondUndo.accept));
  expect(secondUndo.sent).not.toContain('There was nothing to undo.');
  expect(hook.result.current.view.tiles.slice(0, 2).map(t => t.warmthScore)).toEqual(baseline.slice(0, 2));
});

it('Round 1 Finding 2b — UNDO-ROUNDTRIP (skipped log protection): chained "undo that" does not silently strip a skipped photo log entry with no reply', async () => {
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));

  await act(() => hook.result.current.handleFollowUp('make #1 warmer'));
  const warmth = hook.result.current.view.tiles[0]!.warmthScore;
  expect(warmth).toBeGreaterThan(0);

  await act(() => hook.result.current.handleFollowUp('make #2 darker'));
  await act(() => hook.result.current.handleFollowUp('skip #1'));
  await act(() => hook.result.current.handleFollowUp('undo that'));

  const secondUndo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', secondUndo.accept));
  await act(() => hook.result.current.handleFollowUp('include #1'));
  expect({ reply: secondUndo.sent, warmthAfterInclude: hook.result.current.view.tiles[0]!.warmthScore }).toEqual({
    reply: ['There was nothing to undo.'],
    warmthAfterInclude: warmth,
  });
});

it('Round 1 Finding 3 — UNDO-ROUNDTRIP (skipped failed photo): "make #2 warmer" followed by "undo that" on a skipped failed photo actually undoes the words', async () => {
  setPhotoCount(2);
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(150);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(2)));
  const baselineWarmth = hook.result.current.view.tiles[0]!.warmthScore;

  await act(() => hook.result.current.handleFollowUp('skip #2'));
  const adjust = recorder();
  await act(() => hook.result.current.handleFollowUp('make #2 warmer', adjust.accept));
  expect(adjust.sent[0]).toContain('Updated #2');

  const undo = recorder();
  await act(() => hook.result.current.handleFollowUp('undo that', undo.accept));
  if (hook.result.current.view.tiles[1]!.skipped) {
    await act(() => hook.result.current.handleFollowUp('include #2'));
  }
  await retryAndLand(hook, 1);
  expect({ undoReply: undo.sent, warmthOnRetry: hook.result.current.view.tiles[1]!.warmthScore }).toEqual({
    undoReply: ['Undid #2 only.'],
    warmthOnRetry: baselineWarmth,
  });
});

// Round 12 (orchestrator finding 3) reverses this round-11 rule: a retried photo is matched to the frozen group target
// its sibling was drafted with, never to a target holding its own fresh sample. The sibling had no peer, so neither does it.
it('Round 1 Finding 4 (round 12 rule) — Tone on Retry (2-photo product group): a photo that failed before analysis is matched on Retry as its sibling was drafted', async () => {
  const titles = ['mug_1', 'mug_2'];
  const levels: Record<string, number> = { 'tile-1': 200, 'tile-2': 120 };
  const subjectOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? ((i >> 2) < 60 ? 0 : 255) : value));
  const match = () => request('match the tone across the photos', 2);

  const run = async (failing: boolean) => {
    storage.calls.clear();
    setPhotoCount(2, titles);
    storage.composite = (id, call) => {
      if (failing && id === 'tile-2' && call === 1) throw new Error('read failed');
      return subjectOf(levels[id]!);
    };
    const hook = renderHook(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(match()));
    if (failing) {
      expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error' });
      await retryAndLand(hook, 1);
    }
    return hook;
  };

  const control = await run(false);
  expect(control.result.current.view.tiles[1]!.toneOutcome).toEqual({ matched: true, noPeers: false, matchedGroup: 'sku:mug' });
  control.unmount();

  const retried = await run(true);
  expect(retried.result.current.view.tiles[1]!.toneOutcome).toEqual(retried.result.current.view.tiles[0]!.toneOutcome);
  expect(retried.result.current.view.tiles[1]!.toneOutcome).toMatchObject({ matched: false, noPeers: true });
});

it('Round 1 Finding 5 — Sharpness median (all-failed set): when every photo fails before analysis, Retries do not use the unmeasured 100 fallback median', async () => {
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, sharpnessScore: payload.rgba[0] === 151 ? 17 : 60 };
  });

  const run = async (failing: boolean) => {
    storage.calls.clear();
    storage.composite = (id, call) => {
      if (failing && call === 1) throw new Error('read failed');
      return pixelsOf(id === 'tile-2' ? 151 : 150);
    };
    const hook = renderHook(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(brighter(2)));
    if (failing) {
      await retryAndLand(hook, 0);
      await retryAndLand(hook, 1);
    }
    return hook;
  };

  const control = await run(false);
  const want = control.result.current.view.tiles.map(tile => tile.isBlurry);
  control.unmount();
  expect(want).toEqual([false, false]);

  const retried = await run(true);
  expect(retried.result.current.view.tiles.map(tile => tile.isBlurry)).toEqual(want);
});
