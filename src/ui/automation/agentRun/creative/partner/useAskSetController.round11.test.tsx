// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 11 (orchestrator post-check and review 2). One lifecycle commit point: a new set tears the old one down only
// when its tiles replace the old ones. Retry is offered only when it can run, and reproduces the photo the person
// would have had. One busy rule covers every action that changes the set.

/** The library thumbnail read a new set or scope waits on; a test can hold it. */
const thumbs = vi.hoisted(() => ({ hold: null as Promise<void> | null, waiting: 0 }));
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
  };
});

vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));

const segmentation = vi.hoisted(() => ({
  warm: null as Promise<void> | null,
  warming: 0,
  cutout: null as null | ((source: { hint?: { point?: { x: number; y: number } | null } }) => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => {
    segmentation.warming += 1;
    if (segmentation.warm) await segmentation.warm;
  },
  computeSubjectCutout: async (source: { hint?: { point?: { x: number; y: number } | null } }) => segmentation.cutout?.(source) ?? null,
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

const makeProject = (count: number): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
});

const setPhotoCount = (count: number) => {
  useLibraryStore.setState({ projects: [makeProject(count)], hubProjectId: 'project' });
};

beforeEach(() => {
  thumbs.hold = null;
  thumbs.waiting = 0;
  segmentation.warm = null;
  segmentation.warming = 0;
  segmentation.cutout = null;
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
const greyOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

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

const unrecorded = vi.hoisted(() => ({ lines: [] as string[] }));

async function openSet(words: string, count: number, actions: CanvasActions | null = null) {
  setPhotoCount(count);
  unrecorded.lines = [];
  const hook = renderHook(() => useAskSetController({ actions, onReply: text => { unrecorded.lines.push(text); } }));
  await act(() => hook.result.current.startSetDraft(request(words, count), undefined, () => undefined));
  unrecorded.lines = [];
  return hook;
}

type Hook = Awaited<ReturnType<typeof openSet>>;

function keepActions() {
  const apply = vi.fn(async (_request: { readonly label: string; readonly operations: readonly { readonly kind: string }[] }) =>
    createBlankDocument(20, 20, 'Kept'));
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  return { apply, actions: { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions };
}

/** Follow-up renders (no signal) wait on the gate while it is held; preparation and Retry renders carry a signal. */
function holdFollowUpRenders() {
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const held = gate();
  const state = { held: 0, release: held.open };
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!signal) {
      state.held += 1;
      await held.opened;
    }
    return real(payload, signal);
  });
  return state;
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
const view = (hook: Hook) => hook.result.current.view;
const band = (from: number, to: number) => Uint8Array.from({ length: 400 }, (_, i) => {
  const x = i % 20;
  const y = Math.floor(i / 20);
  return x >= from && x <= to && y >= 5 && y < 15 ? 255 : 0;
});

// ── Finding 2: Retry keeps the point the person chose ──────────────────────

it('round 11: Retry of a point-fixed photo re-cuts it with the chosen point and still says the product was chosen', async () => {
  const automatic = band(2, 9);
  const pointed = band(10, 17);
  segmentation.cutout = source => {
    const alpha = source.hint?.point ? pointed : automatic;
    return { alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'contrast' as const };
  };
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, matteConfidence: 'high', plainBackdrop: true };
  });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let framed = false;
  let failFollowUp = false;
  const cutouts: (Uint8Array | null)[] = [];
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (payload.rgba[0] === 118) {
      cutouts.push(payload.cutoutAlpha ? Uint8Array.from(payload.cutoutAlpha) : null);
      if (failFollowUp && !signal) return null;
    }
    const rendered = await realRender(payload, signal);
    if (payload.rgba[0] === 118 && !framed && rendered) {
      framed = true;
      return { ...rendered, framingIssue: 'The product touches the edge.' };
    }
    return rendered;
  });
  storage.composite = id => greyOf(id === 'tile-1' ? 118 : 130);
  const hook = await openSet('put them on black', 2);
  expect(view(hook).tiles[0]).toMatchObject({ status: 'ready', matteConfidence: 'low', pointRepairable: true });
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.7, y: 0.5 }));
  expect(view(hook).tiles[0]).toMatchObject({ status: 'ready', productChosen: true, matteConfidence: 'high' });
  expect(cutouts.at(-1)?.[5 * 20 + 12]).toBe(255);
  failFollowUp = true;
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  expect(view(hook).tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
  failFollowUp = false;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(view(hook).tiles[0]!.status).toBe('ready'));
  const last = cutouts.at(-1)!;
  // The retried draft carries the cutout the person chose, not the automatic one, and says so.
  expect(last[5 * 20 + 12]).toBe(255);
  expect(last[5 * 20 + 4]).toBe(0);
  expect(view(hook).tiles[0]).toMatchObject({ productChosen: true, checked: true });
});

it('round 11: a Retry that cannot use the chosen point no longer says the product was chosen', async () => {
  const pointed = band(10, 17);
  let pointWorks = true;
  segmentation.cutout = source => {
    if (!source.hint?.point) return { alpha: band(2, 9), seedAlpha: band(2, 9), method: 'contrast' as const };
    return pointWorks ? { alpha: pointed.slice(), seedAlpha: pointed.slice(), method: 'contrast' as const } : null;
  };
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, matteConfidence: 'high', plainBackdrop: true };
  });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let framed = false;
  let failFollowUp = false;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (payload.rgba[0] === 118 && failFollowUp && !signal) return null;
    const rendered = await realRender(payload, signal);
    if (payload.rgba[0] === 118 && !framed && rendered) {
      framed = true;
      return { ...rendered, framingIssue: 'The product touches the edge.' };
    }
    return rendered;
  });
  storage.composite = id => greyOf(id === 'tile-1' ? 118 : 130);
  const hook = await openSet('put them on black', 2);
  await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.7, y: 0.5 }));
  expect(view(hook).tiles[0]!.productChosen).toBe(true);
  failFollowUp = true;
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer'); });
  failFollowUp = false;
  pointWorks = false;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(view(hook).tiles[0]!.status).toBe('ready'));
  expect(view(hook).tiles[0]!.productChosen).not.toBe(true);
});

// ── Finding 3: a Retry after Stop before the set settled ────────────────────

it('round 11: Retry after Stop before the set settled is matched as the run would have matched it, and not labelled matched to the set', async () => {
  const levels: Record<string, number> = { 'tile-1': 110, 'tile-2': 150, 'tile-3': 130 };
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, toneSample: { ...result.toneSample, includeInSetMedian: true } };
  });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const photo3Tones: unknown[] = [];
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (payload.rgba[0] === 130) photo3Tones.push(payload.toneAdjustment ?? null);
    return realRender(payload, signal);
  });
  // Control: the run's own first draft of photo 3 (before the settle pass) is what a stopped run would have given it.
  storage.composite = id => greyOf(levels[id]!);
  const control = await openSet('make them all match each other', 3);
  const provisional = photo3Tones[0];
  control.unmount();
  photo3Tones.length = 0;
  storage.calls.clear();

  const held = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-3' && call === 1) await held.opened;
    return greyOf(levels[id]!);
  };
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make them all match each other', 3), undefined, () => undefined); });
  await waitFor(() => expect(storage.calls.get('tile-3')).toBe(1));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => preparation);
  await settle();
  expect(hook.result.current.view.tiles[2]).toMatchObject({ status: 'error', prepRetry: true });
  act(() => { expect(hook.result.current.retryTile('photo-3')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[2]!.status).toBe('ready'));
  const retried = hook.result.current.view.tiles[2]!;
  expect(retried.note).not.toContain(COPY.noteToneMatched);
  expect(retried.toneOutcome?.matched).not.toBe(true);
  expect(photo3Tones.at(-1)).toEqual(provisional);
});

// ── Finding 5: Stop during the early warm-up ────────────────────────────────

it('round 11: every photo Stop marks during the warm-up can be retried, and Retry prepares it', async () => {
  const warm = gate();
  segmentation.warm = warm.opened;
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined); });
  await waitFor(() => expect(segmentation.warming).toBe(1));
  expect(hook.result.current.view.tiles.map(tile => tile.status)).toEqual(['preparing', 'preparing']);
  act(() => hook.result.current.stop());
  segmentation.warm = null;
  warm.open();
  await act(() => preparation);
  await settle();
  // Round 12: the first Retry settles the set's tone first, measuring the photos the run never reached as the run
  // would have (a photo that needs its product chosen shows that); each photo still waiting is retried in turn.
  for (const { id } of hook.result.current.view.tiles) {
    const tile = hook.result.current.view.tiles.find(item => item.id === id)!;
    if (!tile.prepRetry || tile.status !== 'error') continue;
    act(() => { expect(hook.result.current.retryTile(tile.id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles.find(item => item.id === tile.id)!.status).not.toMatch(/preparing|error/u));
  }
  expect(hook.result.current.view.tiles.map(tile => tile.status).join()).not.toMatch(/preparing|error/u);
});

it('round 11: a whole-set follow-up after Stop during the warm-up reaches every photo it names through a Retry that runs', async () => {
  const warm = gate();
  segmentation.warm = warm.opened;
  setPhotoCount(2);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', 2), undefined, () => undefined); });
  await waitFor(() => expect(segmentation.warming).toBe(1));
  act(() => hook.result.current.stop());
  segmentation.warm = null;
  warm.open();
  await act(() => preparation);
  await settle();
  const words = recorder();
  await act(async () => { await hook.result.current.handleFollowUp('make them all warmer', words.accept); });
  expect(words.sent).toEqual([COPY.replyAdjustedTiles([1, 2], 'make it warmer')]);
  // Every photo the reply names offers a Retry that runs.
  expect(hook.result.current.view.tiles.every(tile => tile.prepRetry)).toBe(true);
  for (const { id } of hook.result.current.view.tiles) {
    const tile = hook.result.current.view.tiles.find(item => item.id === id)!;
    // Round 12: an earlier Retry's tone settle may already have measured this photo as the run would have.
    if (tile.status !== 'error') continue;
    act(() => { expect(hook.result.current.retryTile(tile.id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles.find(item => item.id === tile.id)!.status).not.toMatch(/preparing|error/u));
  }
  expect(hook.result.current.view.tiles.map(tile => tile.status).join()).not.toMatch(/preparing|error/u);
});

// ── Finding 6 and the busy rule: every action is refused while a change runs ─

it('round 11: Keep All, Keep, Retry, skip, the checkbox and Undo are refused with one line while a follow-up renders', async () => {
  const { actions, apply } = keepActions();
  const hook = await openSet('make every photo brighter', 3, actions);
  await act(() => hook.result.current.keepTile('photo-3'));
  expect(view(hook).tiles[2]!.status).toBe('kept');
  apply.mockClear();
  unrecorded.lines = [];
  const renders = holdFollowUpRenders();
  let turn!: Promise<boolean>;
  act(() => { turn = hook.result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  const snapshot = () => JSON.stringify(view(hook).tiles.map(tile => [tile.id, tile.status, tile.checked, tile.skipped, tile.busyAction]));
  const before = snapshot();
  await act(() => hook.result.current.keepAll());
  await act(() => hook.result.current.keepTile('photo-2'));
  await act(() => hook.result.current.undoTile('photo-3'));
  act(() => hook.result.current.toggleSkipTile('photo-2'));
  act(() => hook.result.current.toggleChecked('photo-2', false));
  expect(snapshot()).toBe(before);
  expect(apply).not.toHaveBeenCalled();
  expect(unrecorded.lines).toEqual(Array.from({ length: 5 }, () => COPY.replyChangeInProgress));
  renders.release();
  await act(async () => { expect(await turn).toBe(true); });
  await settle();
  // Once the words land, Keep All saves the drafts that carry them.
  await act(() => hook.result.current.keepAll());
  expect(view(hook).tiles.map(tile => tile.status)).toEqual(['kept', 'kept', 'kept']);
  expect(apply).toHaveBeenCalledTimes(2);
  for (const [call] of apply.mock.calls) expect(call.operations.map(op => op.kind)).toContain('temperature');
});

// ── Review 2 (Sonnet) finding 2: a message during preparation follows the busy rule ─

it('round 11: a message sent while a new set prepares or while the first set analyses is refused and not recorded', async () => {
  const hook = await openSet('make every photo brighter', 3);
  const held = gate();
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  const duringRead = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('skip #1', duringRead.accept)).toBe(true); });
  await act(async () => { expect(await hook.result.current.handleFollowUp('keep it', duringRead.accept)).toBe(true); });
  expect(duringRead.accepted).toBe(0);
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
  await settle();

  const read = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-3' && call > 0) await read.opened;
    return greyOf(160);
  };
  storage.calls.clear();
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, () => undefined); });
  await waitFor(() => expect(storage.calls.get('tile-3')).toBe(1));
  const duringAnalysis = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make #3 warmer', duringAnalysis.accept)).toBe(true); });
  expect(duringAnalysis.accepted).toBe(0);
  read.open();
  await act(() => preparation);
  await settle();
  const tiles = view(hook).tiles;
  expect(tiles[2]!.warmthScore).toBe(tiles[1]!.warmthScore);
});

// ── Review 2 (Sonnet) finding 3: close during analysis leaves nothing preparing ─

it('round 11: close during analysis leaves no tile preparing', async () => {
  const held = gate();
  storage.composite = async id => {
    if (id === 'tile-2') await held.opened;
    return greyOf(160);
  };
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, () => undefined); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(1));
  act(() => hook.result.current.close());
  held.open();
  await act(() => preparation);
  await settle();
  expect(hook.result.current.view.open).toBe(false);
  expect(hook.result.current.view.tiles.filter(tile => tile.status === 'preparing')).toEqual([]);
});
