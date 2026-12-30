// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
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
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Round 8 post-check reproductions, updated in round 10 when the follow-up queue was removed. Every set lifecycle
// event (Stop, close, a scope change, a new set, retire, and any other path into runPreparation) goes through one
// helper, which stops the message running now; a message sent while a change is in progress is refused, never
// queued. A Retry after a failed draft render reuses the stored set target.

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

/** Sends `first` with its render held; returns its turn and the render gate. */
async function startHeldFollowUp(hook: Hook, first: string, accept?: () => (text: string) => void) {
  const renders = holdFollowUpRenders();
  let a!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp(first, accept); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  return { a, renders };
}

// ── Finding 1 (high), round 10: "keep it" sent while a follow-up renders is refused, never run later ──

it('round 8 control: "keep it" sent once the follow-up finished keeps the checked photos', async () => {
  const { actions } = keepActions();
  const { hook } = await openSet('make every photo brighter', 2, actions);
  expect(hook.result.current.view.tiles.every(tile => tile.status === 'ready' && tile.checked)).toBe(true);
  const { a, renders } = await startHeldFollowUp(hook, 'make them all warmer');
  renders.release();
  await act(async () => { await a; });
  const keep = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('keep it', keep.accept)).toBe(true); });
  expect(keep.accepted).toBe(1);
  await waitFor(() => expect(hook.result.current.view.tiles.map(tile => tile.status)).toEqual(['kept', 'kept']));
});

it('round 8 → 10: "keep it" sent while a follow-up renders is refused; nothing is written to the library, before or after Stop', async () => {
  const { actions, apply, visit } = keepActions();
  const save = await import('@/ui/projects/saveProjectEdit');
  const { hook, watch } = await openSet('make every photo brighter', 2, actions);
  const { a, renders } = await startHeldFollowUp(hook, 'make them all warmer');
  const keep = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('keep it', keep.accept)).toBe(true); });
  expect(keep.accepted).toBe(0);
  act(() => hook.result.current.stop());
  watch.armed = true;
  renders.release();
  await act(async () => { expect(await a).toBe(true); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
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

// ── Every lifecycle path stops a running follow-up ──────────────────────────

// Round 15: changeScope is no longer one of them. It is a set change like Keep or Undo and is refused while a change
// runs (refuseWhileBusy); the test after this one checks that.
const LIFECYCLE_PATHS = ['stop', 'close', 'startSetDraft', 'retire'] as const;

it.each(LIFECYCLE_PATHS)('round 8 → 10: %s while a follow-up renders stops it; its draft never lands', async path => {
  const { hook } = await openSet('make every photo brighter', 3);
  const before = hook.result.current.view.tiles.map(tile => [tile.id, tile.warmthScore]);
  const running = recorder();
  const { a, renders } = await startHeldFollowUp(hook, 'make #2 warmer', running.accept);
  if (path === 'stop') act(() => hook.result.current.stop());
  if (path === 'close') act(() => hook.result.current.close());
  if (path === 'startSetDraft') await act(() => hook.result.current.startSetDraft(request('make every photo brighter', 3)));
  // retire: the project the set is bound to leaves the library.
  if (path === 'retire') act(() => useLibraryStore.setState({ projects: [], hubProjectId: null }));
  renders.release();
  await act(async () => { expect(await a).toBe(true); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  expect(running.sent).toEqual([]);
  const tiles = hook.result.current.view.tiles;
  if (tiles.length > 0) expect(tiles.find(tile => tile.id === 'photo-2')!.warmthScore).toBe(before[1]![1]);
});

it('round 15: changeScope while a follow-up renders is refused; the follow-up finishes', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  const before = hook.result.current.view.tiles.map(tile => [tile.id, tile.warmthScore]);
  const running = recorder();
  const { a, renders } = await startHeldFollowUp(hook, 'make #2 warmer', running.accept);
  rememberProjectPhotoSelection('project', ['photo-1', 'photo-2', 'photo-3']);
  const scope = hook.result.current.view.scope;
  act(() => hook.result.current.changeScope('selection'));
  expect(hook.result.current.view.scope).toBe(scope);
  renders.release();
  await act(async () => { expect(await a).toBe(true); });
  expect(running.sent).toHaveLength(1);
  expect(hook.result.current.view.tiles.find(tile => tile.id === 'photo-2')!.warmthScore).toBeGreaterThan(before[1]![1] as number);
});

// The set controller's source files, relative to this folder. Moving code out of the controller adds the new file
// here, so a lifecycle marker cannot leave this check's sight by changing file. Every `useAskSet*` source file in the
// folder, `useDeferredAskSet` and every file under `scope/` must be listed, with the `useRealUnmount` hook the
// controller's teardown runs through; a file with another name is listed by hand when code moves into it.
const ASK_SET_SOURCE_FILES = [
  'useAskSetController.ts', 'useAskSetScope.ts', 'useDeferredAskSet.tsx', 'scope/askScopeFacts.ts', 'scope/askSetScope.ts',
  'askSetTypes.ts', 'askSetTilePure.ts',
  'useAskSetSession.ts',
  'useAskSetFollowUps.ts',
  'useAskSetOwnWish.ts',
  'useAskSetInspection.ts',
  'useAskSetKeepUndo.ts',
  'useAskSetPreparation.ts',
  'useAskSetReviewLeave.ts',
  'useAskSetEngine.ts',
  'useAskSetTiles.ts',
  'host/useAskSetFixIngress.ts',
  '../../../../hooks/useRealUnmount.ts',
];

/**
 * Every set lifecycle path calls the one helper. The paths are found from the source, not listed by hand:
 * any callback that resets reviewRevision, the internal map, the follow-up log or the focus state, plus
 * runPreparation itself (so every caller of it is covered). Each must call `beginSetLifecycleEvent(` before
 * its first `await`, and Stop must call it too.
 */
it('round 8: every path that resets the set, and Stop, goes through beginSetLifecycleEvent', () => {
  const folder = resolve(process.cwd(), 'src/ui/automation/agentRun/creative/partner');
  const unlisted = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter(path => /^(?:(?:.*\/)?useAskSet\w*|useDeferredAskSet|scope\/[^/]+)\.tsx?$/u.test(path) && !path.includes('.test.') && !ASK_SET_SOURCE_FILES.includes(path));
  expect(unlisted, 'set source files missing from ASK_SET_SOURCE_FILES').toEqual([]);
  const sources = ASK_SET_SOURCE_FILES.map(file => readFileSync(resolve(folder, file), 'utf8'));
  // A callback's body runs to the next callback in the same file, or to the end of that file.
  const callbacks = sources.flatMap((text, file) => {
    const starts = [...text.matchAll(/\n {2}const (\w+) = useCallback\(/gu)].map(match => ({ name: match[1]!, start: match.index! }));
    return starts.map((callback, index) => ({ file, name: callback.name, body: text.slice(callback.start, starts[index + 1]?.start ?? text.length) }));
  });
  // Names are unique within a file; the deferred set's forwarders share the controller's names, so a lifecycle path's
  // name must still pick out one callback across the files (checked below).
  sources.forEach((_, file) => {
    const names = callbacks.filter(callback => callback.file === file).map(callback => callback.name);
    expect(new Set(names).size, `callback names are unique in ${ASK_SET_SOURCE_FILES[file]}`).toBe(names.length);
  });
  const bodyOf = (index: number) => callbacks[index]!.body;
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
  // Markers outside any useCallback (an effect, a bare function) would escape this check: there are none, in any file.
  for (const text of sources) {
    const firstCallback = text.search(/\n {2}const \w+ = useCallback\(/u);
    const outside = firstCallback < 0 ? text : text.slice(0, firstCallback);
    for (const marker of markers) expect(marker.test(outside), String(marker)).toBe(false);
  }
  expect([...paths].sort()).toEqual(['close', 'retire', 'runPreparation', 'stop', 'tearDownReplacedSet']);
  for (const name of paths) expect(callbacks.filter(callback => callback.name === name), `${name} is one callback`).toHaveLength(1);
  // Round 11: the old set's teardown lives in one function, called from one place: runPreparation's commit point,
  // after its lifecycle moment and after its first read, so a new set stopped before then leaves the old set as it was.
  paths.delete('tearDownReplacedSet');
  const teardownCalls = callbacks.filter((_, index) => /\btearDownReplacedSet\(/u.test(bodyOf(index))).map(callback => callback.name);
  expect(teardownCalls).toEqual(['runPreparation']);
  const prepBody = bodyOf(callbacks.findIndex(callback => callback.name === 'runPreparation'));
  expect(prepBody.match(/\btearDownReplacedSet\(/gu)).toHaveLength(1);
  expect(prepBody.indexOf('tearDownReplacedSet(')).toBeGreaterThan(prepBody.indexOf('await refsWithLibraryThumbnailDataUrls'));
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
  // Round 10: there is no queue and no set generation left to move; the helper stops the running message.
  for (const text of sources) expect(text).not.toMatch(/setGenerationRef|followUpQueueRef|queuedSkipSeqsRef/u);
});

// ── Finding 3, round 10: relative skips run at once against the focus as it stands ──

it('round 8 → 10: "skip that one" after "make #3 warmer" finished skips #3 at once', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  await act(() => hook.result.current.handleFollowUp('make #3 warmer'));
  const skip = recorder();
  await act(async () => { expect(await hook.result.current.handleFollowUp('skip that one', skip.accept)).toBe(true); });
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([false, false, true]);
  expect(skip.sent).toEqual([COPY.replySkippedTiles([3])]);
});

it('round 8 → 10: "include that one" names the photo the last message named', async () => {
  const { hook } = await openSet('make every photo brighter', 3);
  await act(() => hook.result.current.handleFollowUp('skip #1'));
  await act(() => hook.result.current.handleFollowUp('skip #3'));
  await act(() => hook.result.current.handleFollowUp('make #1 warmer'));
  await act(() => hook.result.current.handleFollowUp('include that one'));
  // "make #1 warmer" includes #1 itself and moves the focus to it; "include that one" names #1, not #3.
  expect(hook.result.current.view.tiles.map(tile => tile.skipped)).toEqual([false, false, true]);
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
