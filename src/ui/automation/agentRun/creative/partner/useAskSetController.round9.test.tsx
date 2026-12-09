// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { ASK_SET_COPY, ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

// Round 9 post-check reproductions.
// 1. A failed analyse or render step reaches the error tile with Retry. The worker protocol replies ok:false and
//    the client returns null; nothing throws. These tests fail inside the real worker step (askSetWorkerOps), so
//    the real protocol fallback and the real client produce the reply, as they do on a device.
// 2. A set lifecycle event takes effect at one moment: a refused reuse request drops nothing, and from a new set
//    or scope until its tiles show, messages and Retry are refused instead of acting on the old tiles.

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

async function openSet(words: string, count: number) {
  setPhotoCount(count);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request(words, count)));
  return hook;
}

type Hook = Awaited<ReturnType<typeof openSet>>;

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

async function queueBehindHeldRender(hook: Hook, first: string, queued: string, accept?: () => (text: string) => void) {
  const renders = holdFollowUpRenders();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp(first); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp(queued, accept); });
  return { a, b, renders };
}

// ── Fix 1: a real failure (ok:false, no throw) reaches the error tile with Retry ──

it.each(['analyse', 'render'] as const)('round 9: a worker %s failure in the set run shows the error with Retry, and Retry lands', async step => {
  if (step === 'analyse') ops.failAnalyze = value => value === 90;
  else ops.failRender = value => value === 90;
  storage.composite = id => pixelsOf(id === 'tile-2' ? 90 : 200);
  const seen = recordClientResults();
  const hook = await openSet('make every photo brighter', 2);
  // The real contract: the failed step came back as null and nothing threw.
  expect(seen.threw).toBe(0);
  expect((step === 'analyse' ? seen.analyze : seen.render)).toContain(null);
  expect(hook.result.current.view.preparing).toBe(false);
  expect(hook.result.current.view.tiles[0]!.status).toBe('ready');
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true, note: ASK_SET_COPY.previewFailed });
  // The worker recovers; Retry is accepted and drafts the photo.
  ops.failAnalyze = null;
  ops.failRender = null;
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
});

it.each(['analyse', 'render'] as const)('round 9: a Retry whose worker %s step fails again shows the error with Retry again', async step => {
  ops.failRender = value => value === 90;
  storage.composite = id => pixelsOf(id === 'tile-2' ? 90 : 200);
  const hook = await openSet('make every photo brighter', 2);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  ops.failRender = step === 'render' ? value => value === 90 : null;
  ops.failAnalyze = step === 'analyse' ? value => value === 90 : null;
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true, note: ASK_SET_COPY.previewFailed }));
  ops.failAnalyze = null;
  ops.failRender = null;
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
});

it('round 9 (ok:false twin of round 8 tone test): a Retry after a worker render failure gets the target its siblings got', async () => {
  const levels: Record<string, number> = { 'tile-1': 140, 'tile-2': 170, 'tile-3': 150 };
  storage.composite = id => opaqueOf(levels[id]!);
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, toneSample: { ...result.toneSample, includeInSetMedian: false } };
  });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const run = async (failSecond: boolean) => {
    storage.calls.clear();
    const operations = new Map<number, unknown[]>();
    let failures = 0;
    ops.failRender = value => {
      if (!failSecond || value !== 170 || failures > 0) return false;
      failures += 1;
      return true;
    };
    const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
      const result = await realRender(payload, signal);
      if (result) operations.set(payload.rgba[0]!, [...(operations.get(payload.rgba[0]!) ?? []), payload.operations]);
      return result;
    });
    const hook = await openSet('make all the photos match each other', 3);
    if (failSecond) {
      expect(failures).toBe(1);
      expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
      act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
      await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
    }
    render.mockRestore();
    hook.unmount();
    return { siblings: [operations.get(140)!.at(-1), operations.get(150)!.at(-1)], retried: operations.get(170)!.at(-1) };
  };
  const control = await run(false);
  expect(JSON.stringify(control.retried)).toContain('exposure');
  const failing = await run(true);
  expect(failing.siblings).toEqual(control.siblings);
  expect(failing.retried).toEqual(control.retried);
});

// ── Fix 2a: a refused reuse request drops nothing ───────────────────────────

it('round 9: a refused "apply the same edit" request leaves the set and its queued message in place', async () => {
  const reuse = request('apply the same edit to all the photos', 3);
  expect(reuse.reuseCurrentLook).toBe(true);
  const hook = await openSet('make every photo brighter', 3);
  const queued = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make #1 warmer', 'make #2 warmer', queued.accept);
  expect(queued.accepted).toBe(1);
  const refused: string[] = [];
  await act(() => hook.result.current.startSetDraft(reuse, undefined, text => { refused.push(text); }));
  expect(refused).toEqual([COPY.noReusableEdit]);
  expect(hook.result.current.view.open).toBe(true);
  expect(hook.result.current.view.preparing).toBe(false);
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-1', 'photo-2', 'photo-3']);
  renders.release();
  await act(async () => { await a; expect(await b).toBe(true); });
  expect(queued.sent).toEqual([COPY.replyAdjustedTiles([2], 'make it warmer')]);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(hook.result.current.view.tiles[2]!.warmthScore);
});

// ── Fix 2b: from the event until the new tiles show, nothing acts on the old tiles ──

const WINDOW_PATHS = ['changeScope', 'startSetDraft'] as const;

it.each(WINDOW_PATHS)('round 9: messages and Retry sent while %s prepares the new set are refused, not applied to the old tiles', async path => {
  // Photo 3 failed its preview in the old set, so it offers Retry until the new set replaces it.
  ops.failRender = value => value === 90;
  storage.composite = id => pixelsOf(id === 'tile-3' ? 90 : 160);
  const hook = await openSet('make every photo brighter', 3);
  expect(hook.result.current.view.tiles[2]).toMatchObject({ status: 'error', prepRetry: true });
  ops.failRender = null;
  const held = gate();
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  if (path === 'changeScope') {
    rememberProjectPhotoSelection('project', ['photo-2', 'photo-3']);
    act(() => hook.result.current.changeScope('selection'));
  } else {
    act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3)); });
  }
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  // The old tiles are locked at once: Run, Keep All and Retry are off.
  expect(hook.result.current.view.preparing).toBe(true);
  const oldTiles = hook.result.current.view.tiles.map(tile => [tile.id, tile.skipped, tile.note]);
  const warmer = recorder();
  const skip = recorder();
  const keep = recorder();
  await act(async () => {
    expect(await hook.result.current.handleFollowUp('make #2 warmer', warmer.accept)).toBe(true);
    expect(await hook.result.current.handleFollowUp('skip #3', skip.accept)).toBe(true);
    expect(await hook.result.current.handleFollowUp('keep it', keep.accept)).toBe(true);
  });
  act(() => { expect(hook.result.current.retryTile('photo-3')).toBe(false); });
  act(() => hook.result.current.toggleSkipTile('photo-1'));
  expect(warmer.sent).toEqual([COPY.replyNewSetPreparing]);
  expect(skip.sent).toEqual([COPY.replyNewSetPreparing]);
  expect(keep.sent).toEqual([COPY.replyNewSetPreparing]);
  expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.skipped, tile.note])).toEqual(oldTiles);
  thumbs.hold = null;
  held.open();
  if (preparation) await act(() => preparation);
  await waitFor(() => expect(hook.result.current.view.preparing).toBe(false));
  const tiles = hook.result.current.view.tiles;
  expect(tiles.every(tile => !tile.skipped && tile.status === 'ready' && !tile.note.includes('warmer'))).toBe(true);
  expect(new Set(tiles.map(tile => tile.warmthScore)).size).toBe(1);
  // Once the new tiles show, the same messages act on them.
  const after = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('skip #2', after.accept)).toBe(true); });
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(true);
  expect(after.sent).toEqual([COPY.replySkippedTiles([2])]);
});

it('round 9: a message queued before the new set started is still dropped, with no reply', async () => {
  const hook = await openSet('make every photo brighter', 3);
  const queued = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make #1 warmer', 'make #2 warmer', queued.accept);
  const held = gate();
  thumbs.hold = held.opened;
  let preparation!: Promise<void>;
  act(() => { preparation = hook.result.current.startSetDraft(request('make every photo brighter', 3)); });
  await waitFor(() => expect(thumbs.waiting).toBe(1));
  renders.release();
  await act(async () => { await a; expect(await b).toBe(true); });
  thumbs.hold = null;
  held.open();
  await act(() => preparation);
  expect(queued.sent).toEqual([]);
  const tiles = hook.result.current.view.tiles;
  expect(new Set(tiles.map(tile => tile.warmthScore)).size).toBe(1);
});
