// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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
import { ASK_SET_COPY, ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

// Round 10 (orchestrator post-check and review 2). One change at a time: a message sent while a change is in
// progress is refused at once and never recorded; there is no queue. Stop, close and retire fence a preparation
// still reading its thumbnails. A worker render failure (ok:false) on any pass shows the error with Retry, and a
// ready photo never shows a draft that lacks words it was given. Failures are injected inside the real worker step
// (askSetWorkerOps), so the real protocol fallback and client turn them into null, as on a device.

/** Throws inside the worker's own step for the photo whose first channel matches; the protocol turns it into ok:false. */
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
  ops.failAnalyze = null;
  ops.failRender = null;
  thumbs.hold = null;
  thumbs.waiting = 0;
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
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

/** Records what the real client returned for each step, so a test can show the failure arrived as null, not a throw. */
function recordClientResults() {
  const seen = { analyze: [] as unknown[], render: [] as unknown[], threw: 0 };
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    try {
      const result = await realAnalyze(payload, signal);
      seen.analyze.push(result);
      return result;
    } catch (error) {
      seen.threw += 1;
      throw error;
    }
  });
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    try {
      const result = await realRender(payload, signal);
      seen.render.push(result);
      return result;
    } catch (error) {
      seen.threw += 1;
      throw error;
    }
  });
  return seen;
}

function recorder() {
  const sent: string[] = [];
  const state = { accepted: 0, sent, accept: () => { state.accepted += 1; return (text: string) => { sent.push(text); }; } };
  return state;
}

/** Lines the controller sent to its own reply handler (refusals: no message was recorded for them). */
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
  const apply = vi.fn(async () => createBlankDocument(20, 20, 'Kept'));
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  return { apply, visit, actions: { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions };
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

// ── One change at a time: no queue ──────────────────────────────────────────

it('round 10: a message sent while a follow-up renders is refused at once, never recorded, and applies when sent again', async () => {
  const hook = await openSet('make every photo brighter', 3);
  const renders = holdFollowUpRenders();
  let first!: Promise<boolean>;
  act(() => { first = hook.result.current.handleFollowUp('make #1 warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  const warmer = recorder();
  const skip = recorder();
  const keep = recorder();
  await act(async () => {
    expect(await hook.result.current.handleFollowUp('make #2 warmer', warmer.accept)).toBe(true);
    expect(await hook.result.current.handleFollowUp('skip #3', skip.accept)).toBe(true);
    expect(await hook.result.current.handleFollowUp('keep it', keep.accept)).toBe(true);
  });
  // Not accepted: the host records nothing and the composer keeps the text.
  expect([warmer.accepted, skip.accepted, keep.accepted]).toEqual([0, 0, 0]);
  expect(unrecorded.lines).toEqual([COPY.replyChangeInProgress, COPY.replyChangeInProgress, COPY.replyChangeInProgress]);
  expect(view(hook).tiles[2]!.skipped).toBe(false);
  renders.release();
  await act(async () => { expect(await first).toBe(true); });
  await settle();
  const tiles = view(hook).tiles;
  expect(tiles[0]!.warmthScore).toBeGreaterThan(tiles[1]!.warmthScore);
  expect(tiles[1]!.warmthScore).toBe(tiles[2]!.warmthScore);
  expect(tiles.some(tile => tile.status === 'kept' || tile.skipped)).toBe(false);
  // Nothing is in progress now: the same messages act at once.
  const again = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make #2 warmer', again.accept)).toBe(true); });
  expect(again.sent).toEqual([COPY.replyAdjustedTiles([2], 'make it warmer')]);
  const skipAgain = recorder();
  act(() => { void hook.result.current.handleFollowUp('skip #3', skipAgain.accept); });
  expect(view(hook).tiles[2]!.skipped).toBe(true);
  expect(skipAgain.sent).toEqual([COPY.replySkippedTiles([3])]);
});

it('round 10: a message, an explicit skip included, is refused while a Retry or Keep All is in progress', async () => {
  ops.failRender = value => value === 90;
  const readGate = gate();
  let holdReads = false;
  storage.composite = async id => {
    if (holdReads && id === 'tile-2') await readGate.opened;
    return pixelsOf(id === 'tile-2' ? 90 : 200);
  };
  const { actions } = keepActions();
  const hook = await openSet('make every photo brighter', 3, actions);
  expect(view(hook).tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  ops.failRender = null;
  holdReads = true;
  act(() => { expect(hook.result.current.retryTile('photo-2')).toBe(true); });
  const duringRetry = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('skip #1', duringRetry.accept)).toBe(true); });
  expect(duringRetry.accepted).toBe(0);
  expect(view(hook).tiles[0]!.skipped).toBe(false);
  holdReads = false;
  readGate.open();
  await waitFor(() => expect(view(hook).tiles[1]!.status).toBe('ready'));
  let keeping!: Promise<void>;
  act(() => { keeping = hook.result.current.keepAll(); });
  const duringKeep = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make #1 warmer', duringKeep.accept)).toBe(true); });
  expect(duringKeep.accepted).toBe(0);
  expect(unrecorded.lines.filter(line => line === COPY.replyChangeInProgress)).toHaveLength(2);
  await act(() => keeping);
  await waitFor(() => expect(view(hook).tiles.map(tile => tile.status)).toEqual(['kept', 'kept', 'kept']));
});

// ── Stop stops a running follow-up ──────────────────────────────────────────

it('round 10: Stop stops a running follow-up; photos it had not redrafted keep their draft and offer Retry with the words', async () => {
  const hook = await openSet('make every photo brighter', 3);
  const before = view(hook).tiles.map(tile => [tile.afterUrl, tile.warmthScore]);
  const renders = holdFollowUpRenders();
  const words = recorder();
  let turn!: Promise<boolean>;
  act(() => { turn = hook.result.current.handleFollowUp('make them all warmer', words.accept); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => hook.result.current.stop());
  renders.release();
  await act(async () => { expect(await turn).toBe(true); });
  await settle();
  // No ready photo shows a draft without the words it was given; none was redrafted after Stop.
  expect(words.sent).toEqual([]);
  expect(view(hook).tiles.map(tile => [tile.afterUrl, tile.warmthScore])).toEqual(before);
  expect(view(hook).tiles.every(tile => tile.status === 'error' && tile.prepRetry && !tile.checked && tile.note === COPY.noteStoppedDraft)).toBe(true);
  // Nothing is in progress after Stop; Retry drafts the photo with the words still in effect.
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(view(hook).tiles[0]!.status).toBe('ready'));
  expect(view(hook).tiles[0]!.warmthScore).toBeGreaterThan(before[0]![1] as number);
});

// ── Stop, close and retire fence a preparation (r10 post-check 2 and 3) ──────

it.each(['stop', 'close', 'retire'] as const)('round 10: %s during the new set\'s thumbnail read publishes nothing and leaves nothing preparing', async path => {
  const hook = await openSet('make every photo brighter', 3);
  const oldTiles = view(hook).tiles.map(tile => [tile.id, tile.status]);
  const held = gate();
  thumbs.hold = held.opened;
  const replies: string[] = [];
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, text => { replies.push(text); }); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  act(() => {
    if (path === 'stop') hook.result.current.stop();
    if (path === 'close') hook.result.current.close();
    if (path === 'retire') hook.result.current.retire();
  });
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
  await settle();
  expect(view(hook).preparing).toBe(false);
  expect(view(hook).tiles.some(tile => tile.status === 'preparing')).toBe(false);
  expect(replies).toEqual([]);
  if (path !== 'stop') {
    expect(view(hook).open).toBe(false);
    return;
  }
  // Stop keeps the set on screen: the old tiles, unlocked.
  expect(view(hook).open).toBe(true);
  expect(view(hook).tiles.map(tile => [tile.id, tile.status])).toEqual(oldTiles);
  const skip = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('skip #2', skip.accept)).toBe(true); });
  expect(skip.sent).toEqual([COPY.replySkippedTiles([2])]);
});

it('round 10: Stop while the set run analyses a photo leaves no photo preparing; the unreached ones offer Retry', async () => {
  const held = gate();
  storage.composite = async id => {
    if (id === 'tile-2') await held.opened;
    return pixelsOf(200);
  };
  setPhotoCount(3);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, () => undefined); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(1));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => preparation);
  await settle();
  const tiles = hook.result.current.view.tiles;
  expect(hook.result.current.view.preparing).toBe(false);
  expect(tiles.map(tile => tile.status)).toEqual(['ready', 'error', 'error']);
  expect(tiles.slice(1).every(tile => tile.prepRetry && tile.note === COPY.noteStoppedDraft)).toBe(true);
  act(() => { expect(hook.result.current.retryTile('photo-3')).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[2]!.status).toBe('ready'));
});

// ── ok:false on every render pass (r10 post-check 5 and 6) ──────────────────

it('round 10: a worker failure on the settle re-render shows the error with Retry; Retry matches the photo to the set', async () => {
  const levels: Record<string, number> = { 'tile-1': 140, 'tile-2': 170, 'tile-3': 150 };
  storage.composite = id => opaqueOf(levels[id]!);
  let photo1Renders = 0;
  ops.failRender = value => value === 140 && ++photo1Renders === 2;
  const hook = await openSet('make all the photos match each other', 3);
  expect(photo1Renders).toBeGreaterThanOrEqual(2);
  expect(view(hook).tiles[0]).toMatchObject({ status: 'error', prepRetry: true, checked: false, note: ASK_SET_COPY.previewFailed });
  ops.failRender = null;
  act(() => { expect(hook.result.current.retryTile('photo-1')).toBe(true); });
  await waitFor(() => expect(view(hook).tiles[0]!.status).toBe('ready'));
  expect(view(hook).tiles[0]).toMatchObject({ checked: true, noChange: false });
  expect(view(hook).tiles[0]!.toneOutcome?.matched).toBe(true);
});

it('round 10: a worker failure on a follow-up re-render keeps the photo\'s draft, says so in one line and offers Retry', async () => {
  storage.composite = id => pixelsOf(id === 'tile-2' ? 90 : 200);
  const hook = await openSet('make every photo brighter', 2);
  const before = view(hook).tiles[1]!;
  expect(before).toMatchObject({ status: 'ready', checked: true });
  ops.failRender = value => value === 90;
  const reply = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make them warmer', reply.accept)).toBe(true); });
  expect(reply.sent).toEqual([`${COPY.replyAdjustedTiles([1], 'make it warmer')} ${COPY.replyNotUpdated([2])}`]);
  expect(view(hook).tiles[1]).toMatchObject({
    status: 'error', prepRetry: true, checked: false, afterUrl: before.afterUrl, warmthScore: before.warmthScore, note: ASK_SET_COPY.previewFailed,
  });
  ops.failRender = null;
  act(() => { expect(hook.result.current.retryTile('photo-2')).toBe(true); });
  await waitFor(() => expect(view(hook).tiles[1]!.status).toBe('ready'));
  expect(view(hook).tiles[1]!.warmthScore).toBeGreaterThan(before.warmthScore);
});

// ── Review 2, finding 2: per-photo actions are refused in the new-set window ──

it('round 10: single Keep, the checkbox and Undo are refused while a new set prepares, as Keep All is', async () => {
  const { actions, apply } = keepActions();
  const hook = await openSet('make every photo brighter', 3, actions);
  await act(() => hook.result.current.keepTile('photo-1'));
  expect(view(hook).tiles[0]!.status).toBe('kept');
  expect(apply).toHaveBeenCalledTimes(1);
  const held = gate();
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3), undefined, () => undefined); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  const snapshot = () => view(hook).tiles.map(tile => [tile.id, tile.status, tile.checked, tile.skipped, tile.busyAction]);
  const locked = snapshot();
  act(() => hook.result.current.toggleChecked('photo-2', false));
  await act(() => hook.result.current.keepTile('photo-3'));
  await act(() => hook.result.current.undoTile('photo-1'));
  expect(snapshot()).toEqual(locked);
  expect(apply).toHaveBeenCalledTimes(1);
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
});
