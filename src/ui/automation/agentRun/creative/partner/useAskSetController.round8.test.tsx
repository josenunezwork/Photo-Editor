// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

// Round 8 post-check reproductions. One rule: every set lifecycle event (Stop, close, a scope change, a new set,
// retire, and any other path into runPreparation) moves the set generation on through one helper, and a queued
// message from an older generation resolves true with no effect. Skip/include apply at once only when they name
// explicit numbers; "that one" waits its turn. A Retry after a failed draft render reuses the stored set target.

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: vi.fn(async (_project: string, ref: LibraryDocumentRef) => ref) }));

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

function recorder() {
  const sent: string[] = [];
  const state = { accepted: 0, sent, accept: () => { state.accepted += 1; return (text: string) => { sent.push(text); }; } };
  return state;
}

function keepActions() {
  const apply = vi.fn(async () => createBlankDocument(20, 20, 'Kept'));
  const visit = vi.fn(async (_source: unknown, callback: () => Promise<unknown>) => callback());
  return { apply, visit, actions: { applyAskSetFullSize: apply, withTransientLibrarySnapshotDocument: visit } as unknown as CanvasActions };
}

/** Renders the hook and records whether Keep All ever started (keepingAll went true) after `armed` was set. */
function renderController(actions: CanvasActions | null) {
  const watch = { armed: false, keepStartedAfterArm: false };
  const hook = renderHook(() => {
    const controller = useAskSetController({ actions });
    if (watch.armed && controller.view.keepingAll) watch.keepStartedAfterArm = true;
    return controller;
  });
  return { hook, watch };
}

type Hook = ReturnType<typeof renderController>['hook'];

async function openSet(words: string, count: number, actions: CanvasActions | null = null) {
  setPhotoCount(count);
  const rendered = renderController(actions);
  await act(() => rendered.hook.result.current.startSetDraft(request(words, count)));
  return rendered;
}

/** Sends `first` (its render held), then `queued` behind it; returns both turns and the render gate. */
async function queueBehindHeldRender(hook: Hook, first: string, queued: string, accept?: () => (text: string) => void) {
  const renders = holdFollowUpRenders();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp(first); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp(queued, accept); });
  return { a, b, renders };
}

// ── Finding 1 (high): Stop drops a queued "keep it" ─────────────────────────

it('round 8 control: "keep it" queued behind a rendering follow-up keeps the checked photos when nothing stops it', async () => {
  const { actions } = keepActions();
  const { hook } = await openSet('make every photo brighter', 2, actions);
  expect(hook.result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
  const keep = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make them all warmer', 'keep it', keep.accept);
  expect(keep.accepted).toBe(1);
  renders.release();
  await act(async () => { await a; expect(await b).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles.map(tile => tile.status)).toEqual(['kept', 'kept']));
});

it('round 8 high: Stop drops a "keep it" waiting in the queue; nothing is written to the library after Stop', async () => {
  const { actions, apply, visit } = keepActions();
  const save = await import('@/ui/projects/saveProjectEdit');
  const { hook, watch } = await openSet('make every photo brighter', 2, actions);
  const keep = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make them all warmer', 'keep it', keep.accept);
  expect(keep.accepted).toBe(1);
  act(() => hook.result.current.stop());
  watch.armed = true;
  renders.release();
  let handled!: boolean;
  await act(async () => { await a; handled = await b; });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(handled).toBe(true);
  expect(keep.sent).toEqual([]);
  expect(watch.keepStartedAfterArm).toBe(false);
  expect(apply).not.toHaveBeenCalled();
  expect(visit).not.toHaveBeenCalled();
  expect(save.saveProjectEdit).not.toHaveBeenCalled();
  expect(hook.result.current.view.tiles.some(tile => tile.status === 'kept')).toBe(false);
});

it('round 8: after Stop the set still takes new messages', async () => {
  const { hook } = await openSet('make every photo brighter', 2);
  act(() => hook.result.current.stop());
  const reply = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make #1 warmer', reply.accept)).toBe(true); });
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);
  expect(reply.sent).toHaveLength(1);
});

// ── Finding 2: changeScope drops a queued message ───────────────────────────

it('round 8: a message queued before a scope change never reaches the rescoped set', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-1', 'photo-2', 'photo-3']);
  const queued = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make them all warmer', 'make #2 warmer', queued.accept);
  rememberProjectPhotoSelection('project', ['photo-2', 'photo-3']);
  act(() => hook.result.current.changeScope('selection'));
  await waitFor(() => {
    expect(hook.result.current.view.preparing).toBe(false);
    expect(hook.result.current.view.tiles.map(tile => tile.id)).toEqual(['photo-2', 'photo-3']);
  });
  const fresh = hook.result.current.view.tiles.map(tile => [tile.id, tile.note, tile.warmthScore]);
  renders.release();
  let handled!: boolean;
  await act(async () => { await a; handled = await b; });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(handled).toBe(true);
  expect(queued.sent).toEqual([]);
  expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.note, tile.warmthScore])).toEqual(fresh);
});

// ── Every lifecycle path drops a queued message ─────────────────────────────

const LIFECYCLE_PATHS = ['stop', 'close', 'changeScope', 'startSetDraft', 'retire'] as const;

it.each(LIFECYCLE_PATHS)('round 8: %s drops a message waiting in the queue', async path => {
  const { hook } = await openSet('make every photo brighter', 3);
  const before = hook.result.current.view.tiles.map(tile => [tile.id, tile.warmthScore]);
  const queued = recorder();
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make #1 warmer', 'make #2 warmer', queued.accept);
  if (path === 'stop') act(() => hook.result.current.stop());
  if (path === 'close') act(() => hook.result.current.close());
  if (path === 'changeScope') {
    rememberProjectPhotoSelection('project', ['photo-1', 'photo-2', 'photo-3']);
    // Preparation turns `preparing` on only after its first read, so wait for every photo to be read again.
    const readsBefore = [1, 2, 3].map(n => storage.calls.get(`tile-${n}`) ?? 0);
    act(() => hook.result.current.changeScope('selection'));
    await waitFor(() => {
      expect([1, 2, 3].every((n, i) => (storage.calls.get(`tile-${n}`) ?? 0) > readsBefore[i]!)).toBe(true);
      expect(hook.result.current.view.preparing).toBe(false);
    });
  }
  if (path === 'startSetDraft') await act(() => hook.result.current.startSetDraft(request('make every photo brighter', 3)));
  // retire: the project the set is bound to leaves the library.
  if (path === 'retire') act(() => useLibraryStore.setState({ projects: [], hubProjectId: null }));
  renders.release();
  let handled!: boolean;
  await act(async () => { await a; handled = await b; });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(handled).toBe(true);
  expect(queued.sent).toEqual([]);
  const tiles = hook.result.current.view.tiles;
  if (tiles.length > 0) expect(tiles.find(tile => tile.id === 'photo-2')!.warmthScore).toBe(before[1]![1]);
});

/**
 * Every set lifecycle path calls the one helper. The paths are found from the source, not listed by hand:
 * any callback that resets reviewRevision, the internal map, the follow-up log or the focus state, plus
 * runPreparation itself (so every caller of it is covered). Each must call `beginSetLifecycleEvent(` before
 * its first `await`, and Stop must call it too.
 */
it('round 8: every path that resets the set, and Stop, moves the set generation through beginSetLifecycleEvent', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/ui/automation/agentRun/creative/partner/useAskSetController.ts'), 'utf8');
  const callbacks = [...source.matchAll(/\n {2}const (\w+) = useCallback\(/gu)].map(match => ({ name: match[1]!, start: match.index! }));
  const bodyOf = (index: number) => source.slice(callbacks[index]!.start, callbacks[index + 1]?.start ?? source.length);
  const markers = [
    /reviewRevisionRef\.current \+= 1/u,
    /internalMapRef\.current\.clear\(\)/u,
    /followUpLogRef\.current = emptySetFollowUpLog\(\)/u,
    /followUpStateRef\.current = \{ lastFocusedOrdinals: \[\]/u,
  ];
  const paths = new Set<string>(['runPreparation', 'stop']);
  callbacks.forEach((callback, index) => {
    if (markers.some(marker => marker.test(bodyOf(index)))) paths.add(callback.name);
  });
  // Markers outside any useCallback (an effect, a bare function) would escape this check: there are none.
  const firstCallback = callbacks[0]!.start;
  for (const marker of markers) expect(marker.test(source.slice(0, firstCallback)), String(marker)).toBe(false);
  expect([...paths].sort()).toEqual(['close', 'retire', 'runPreparation', 'stop']);
  for (const name of paths) {
    const index = callbacks.findIndex(callback => callback.name === name);
    const body = bodyOf(index);
    const helper = body.indexOf('beginSetLifecycleEvent(');
    const firstAwait = body.search(/\bawait\b/u);
    expect(helper, `${name} calls beginSetLifecycleEvent`).toBeGreaterThan(0);
    if (firstAwait >= 0) expect(helper, `${name} calls it before its first await`).toBeLessThan(firstAwait);
  }
  // Every other path into a new set goes through runPreparation: startSetDraft, changeScope, the reference answer.
  const prepCallers = callbacks.filter((_, index) => /\brunPreparation\(/u.test(bodyOf(index))).map(callback => callback.name).sort();
  expect(prepCallers.length).toBeGreaterThanOrEqual(2);
  expect(source).not.toMatch(/setGenerationRef\.current \+= 1[\s\S]*setGenerationRef\.current \+= 1/u);
});

// ── Finding 3: "skip that one" waits its turn ───────────────────────────────

it('round 8: "skip that one" sent after a queued "make #3 warmer" skips #3, after it runs', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  await act(() => hook.result.current.handleFollowUp('make #1 warmer'));
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make them all warmer', 'make #3 warmer');
  const skip = recorder();
  let c!: Promise<boolean>;
  act(() => { c = hook.result.current.handleFollowUp('skip that one', skip.accept); });
  // Accepted now, applied in its turn: "that one" is the photo the message before it names.
  expect(skip.accepted).toBe(1);
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([false, false, false]);
  renders.release();
  await act(async () => { await a; await b; expect(await c).toBe(true); });
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([false, false, true]);
  // Round 9: a skip waiting behind other messages is acknowledged when sent, then reports what it skipped.
  expect(skip.sent).toEqual([COPY.replySkipQueued, COPY.replySkippedTiles([3])]);
});

it('round 8: "include it" after a queued message waits too; "skip #2" still applies at once', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  await act(() => hook.result.current.handleFollowUp('skip #1'));
  await act(() => hook.result.current.handleFollowUp('skip #3'));
  const { a, b, renders } = await queueBehindHeldRender(hook, 'make them all warmer', 'make #1 warmer');
  let c!: Promise<boolean>;
  let d!: Promise<boolean>;
  act(() => { c = hook.result.current.handleFollowUp('include that one'); });
  act(() => { d = hook.result.current.handleFollowUp('skip #2'); });
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([true, true, true]);
  renders.release();
  await act(async () => { await a; await b; await c; await d; });
  // "make #1 warmer" includes #1 itself; "include that one" then names #1 (not #3, the focus when it was sent).
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([false, true, true]);
});

// ── Finding 4: Retry after a failed draft render reuses the stored set target ──

it('round 8: a Retry after a failed draft render gets the whole-set target its siblings got, every sample matte-uncertain', async () => {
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
    let failed = false;
    const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
      const key = payload.rgba[0]!;
      if (failSecond && key === 170 && !failed) {
        failed = true;
        throw new Error('render failed');
      }
      operations.set(key, [...(operations.get(key) ?? []), payload.operations]);
      return realRender(payload, signal);
    });
    const { hook } = await openSet('make all the photos match each other', 3);
    if (failSecond) {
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
