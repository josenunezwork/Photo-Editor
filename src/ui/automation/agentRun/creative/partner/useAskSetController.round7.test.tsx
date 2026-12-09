// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

// Round 7 post-check reproductions: the follow-up queue's lifecycle (accept at enqueue, one set generation per
// queued message, skip/include at once), words given while a photo is point-fixed, an unreadable photo on Retry,
// and the tone target a Retry gets after a sibling was point-fixed.

const segmentation = vi.hoisted(() => ({
  cutout: null as null | ((source: { hint?: { point?: { x: number; y: number } | null } }) => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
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
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);
const greyOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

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

/** Counts how often a message was accepted and records its replies. */
function recorder() {
  const sent: string[] = [];
  const state = { accepted: 0, sent, accept: () => { state.accepted += 1; return (text: string) => { sent.push(text); }; } };
  return state;
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

async function openSet(words: string, count: number): Promise<Hook> {
  setPhotoCount(count);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request(words, count)));
  return hook;
}

// ── The queue's lifecycle ──────────────────────────────────────────────────

it('round 7: a message is accepted when it joins the queue, so its bubble shows and the composer clears at once', async () => {
  const hook = await openSet('make every photo brighter', 2);
  const renders = holdFollowUpRenders();
  const first = recorder();
  const second = recorder();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp('make them all warmer', first.accept); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp('make them all darker', second.accept); });
  // Accepted while the first message still renders: the host records it and clears the composer now.
  expect(second.accepted).toBe(1);
  renders.release();
  await act(async () => { expect(await a).toBe(true); expect(await b).toBe(true); });
  expect(first.accepted).toBe(1);
  expect(second.accepted).toBe(1);
  expect(second.sent).toHaveLength(1);
});

it('round 7: "skip #2" typed behind a rendering follow-up takes effect at once, before any Run', async () => {
  const hook = await openSet('make every photo brighter', 2);
  const renders = holdFollowUpRenders();
  const skip = recorder();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp('make #1 warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp('skip #2', skip.accept); });
  expect(hook.result.current.view.tiles[1]).toMatchObject({ skipped: true, checked: false });
  expect(skip.sent).toEqual([COPY.replySkippedTiles([2])]);
  renders.release();
  await act(async () => { await a; expect(await b).toBe(true); });
  expect(hook.result.current.view.tiles[1]).toMatchObject({ skipped: true });
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);
});

it('round 7: a skip typed while "make #2 warmer" waits in the queue still wins over it', async () => {
  const hook = await openSet('make every photo brighter', 2);
  const renders = holdFollowUpRenders();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  let c!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp('make #2 warmer'); });
  act(() => { c = hook.result.current.handleFollowUp('skip #2'); });
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(true);
  renders.release();
  await act(async () => { await a; await b; await c; });
  // The words still reach #2's draft through the log; the later skip is not undone by the earlier words.
  expect(hook.result.current.view.tiles[1]).toMatchObject({ skipped: true, checked: false, note: COPY.noteSkippedManual });
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(hook.result.current.view.tiles[0]!.warmthScore);
});

it('round 7: a message still queued when the set closes is dropped; it never reopens a set', async () => {
  const hook = await openSet('make every photo brighter', 2);
  const renders = holdFollowUpRenders();
  const queued = recorder();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp('make them all darker', queued.accept); });
  act(() => hook.result.current.close());
  renders.release();
  let handled!: boolean;
  await act(async () => { await a; handled = await b; });
  // true: the host does not compile it as a new set request.
  expect(handled).toBe(true);
  expect(queued.accepted).toBe(1);
  expect(queued.sent).toEqual([]);
  expect(hook.result.current.view.open).toBe(false);
});

it('round 7: a message queued for the old set never reaches a set started after it', async () => {
  const hook = await openSet('make every photo brighter', 3);
  const renders = holdFollowUpRenders();
  const queued = recorder();
  let a!: Promise<boolean>;
  let b!: Promise<boolean>;
  act(() => { a = hook.result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(renders.held).toBeGreaterThan(0));
  act(() => { b = hook.result.current.handleFollowUp('make #2 warmer', queued.accept); });
  await act(() => hook.result.current.startSetDraft(request('make every photo darker', 3)));
  const fresh = hook.result.current.view.tiles.map(tile => [tile.note, tile.warmthScore]);
  renders.release();
  let handled!: boolean;
  await act(async () => { await a; handled = await b; });
  expect(handled).toBe(true);
  expect(queued.sent).toEqual([]);
  expect(hook.result.current.view.tiles.map(tile => [tile.note, tile.warmthScore])).toEqual(fresh);
  expect(hook.result.current.view.tiles.every(tile => tile.warmthScore === 0)).toBe(true);
});

// ── Point-fix ───────────────────────────────────────────────────────────────

/** A dark product on a light plain backdrop, and its alpha. */
function productScene() {
  const sceneRgba = new Uint8Array(20 * 20 * 4);
  const productAlpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      productAlpha[i] = inside ? 255 : 0;
      sceneRgba.set(inside ? [48, 40, 32, 255] : [236, 236, 238, 255], i * 4);
    }
  }
  return { sceneRgba, productAlpha };
}

it('round 7: whole-set words given while a photo is point-fixed reach it when the fix misses', async () => {
  const { sceneRgba, productAlpha } = productScene();
  storage.composite = () => sceneRgba.slice();
  const pointed = gate();
  let pointedCalls = 0;
  segmentation.cutout = async source => {
    if (source.hint?.point) {
      pointedCalls += 1;
      await pointed.opened;
    }
    return { alpha: productAlpha.slice(), seedAlpha: productAlpha.slice(), method: 'contrast' as const };
  };
  const hook = await openSet('put every product on white', 3);
  expect(hook.result.current.view.tiles.every(tile => tile.matteConfidence === 'low' && tile.pointRepairable)).toBe(true);
  act(() => hook.result.current.stop());
  let fix!: Promise<void>;
  act(() => { fix = hook.result.current.fixTileAtPoint('photo-3', { x: 0.05, y: 0.05 }); });
  await waitFor(() => expect(pointedCalls).toBe(1));
  expect(hook.result.current.view.tiles[2]!.busyAction).toBe('fixing');
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  pointed.open();
  await act(() => fix);
  await waitFor(() => expect(hook.result.current.view.tiles[2]!.warmthScore).toBe(hook.result.current.view.tiles[0]!.warmthScore));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[2]).toMatchObject({ status: 'ready', busyAction: null, skipped: false, note: COPY.notePointNotFixed });
});

// ── Retry of an unreadable photo ────────────────────────────────────────────

it('round 7: Retry shows the error again when the photo the library holds now cannot be read', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2b') throw new Error('read failed');
    return pixelsOf(150);
  };
  const hook = await openSet('make every photo brighter', 2);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  const moved = makeProject(2);
  useLibraryStore.setState({
    projects: [{
      ...moved,
      updatedAt: 2,
      documents: moved.documents.map(ref => ref.id === 'photo-2' ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'tile-2b' } } : ref),
    }],
  });
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2b')).toBe(1));
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.busyAction ?? null).toBeNull());
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true, checked: false }));
  expect(storage.calls.get('tile-2')).toBe(1);
});

it('round 7: Retry of a photo removed from the project shows the error again', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(150);
  };
  const hook = await openSet('make every photo brighter', 2);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  const shrunk = makeProject(2);
  useLibraryStore.setState({ projects: [{ ...shrunk, updatedAt: 2, documents: shrunk.documents.filter(ref => ref.id !== 'photo-2') }] });
  act(() => { hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true, checked: false }));
  expect(storage.calls.get('tile-2')).toBe(1);
});

it('round 7: Retry of the same photo whose read failed once shows the error again, and the next Retry lands', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call <= 2) throw new Error('read failed');
    return pixelsOf(150);
  };
  const hook = await openSet('make every photo brighter', 2);
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  // The library is saved again (a new project object) but photo 2 is the same photo.
  const same = makeProject(2);
  useLibraryStore.setState({ projects: [{ ...same, updatedAt: 2 }] });
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true }));
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
  expect(storage.calls.get('tile-2')).toBe(3);
});

// ── Tone target after a point-fix ───────────────────────────────────────────

it('round 7: a Retry gets the frozen whole-set tone target its siblings got, even after a sibling was point-fixed', async () => {
  const levels: Record<string, number> = { 'tile-1': 118, 'tile-2': 128, 'tile-3': 124 };
  const centre = Uint8Array.from({ length: 400 }, (_, i) => {
    const x = i % 20;
    const y = Math.floor(i / 20);
    return x >= 5 && x < 15 && y >= 5 && y < 15 ? 255 : 0;
  });
  segmentation.cutout = () => ({ alpha: centre.slice(), seedAlpha: centre.slice(), method: 'contrast' as const });
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && {
      ...result,
      matteConfidence: 'high',
      plainBackdrop: true,
      toneSample: { ...result.toneSample, includeInSetMedian: true },
    };
  });
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const run = async (fixFirst: boolean) => {
    storage.calls.clear();
    storage.composite = (id, call) => {
      if (id === 'tile-3' && call === 1) throw new Error('read failed');
      return greyOf(levels[id]!);
    };
    let framed = false;
    const retryTones: unknown[] = [];
    const render = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
      const rendered = await realRender(payload, signal);
      if (payload.rgba[0] === 118 && !framed && rendered) {
        framed = true;
        return { ...rendered, framingIssue: 'The product touches the edge.' };
      }
      if (payload.rgba[0] === 124) retryTones.push(payload.toneAdjustment ?? null);
      return rendered;
    });
    const hook = await openSet('make them all match each other and put them on black', 3);
    expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', matteConfidence: 'low', pointRepairable: true });
    expect(hook.result.current.view.tiles[2]).toMatchObject({ status: 'error', prepRetry: true });
    const sibling = hook.result.current.view.tiles[1]!.brightnessScore;
    if (fixFirst) {
      await act(() => hook.result.current.fixTileAtPoint('photo-1', { x: 0.5, y: 0.5 }));
      expect(hook.result.current.view.tiles[0]!.matteConfidence).toBe('high');
    }
    act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[2]!.id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles[2]!.status).toBe('ready'));
    expect(hook.result.current.view.tiles[1]!.brightnessScore).toBe(sibling);
    render.mockRestore();
    const tone = retryTones.at(-1);
    hook.unmount();
    return tone;
  };
  const plain = await run(false);
  expect(plain).not.toBeNull();
  const afterFix = await run(true);
  expect(afterFix).toEqual(plain);
});
