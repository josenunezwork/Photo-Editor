// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  appendSetFollowUpWords,
  emptySetFollowUpLog,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  wordsFor,
  type AskSetTileDescriptor,
  type SetFollowUpLog,
} from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

// The set's follow-up words live on one append-only log; every draft, Retry included, carries
// wordsFor(ordinal, log). These are the round-5 post-check reproductions plus a property test over random
// interleavings of words, Undo, skip, include and Retry.

/** The library thumbnail read a new set or scope waits on; a step can hold it to type into the prepare window. */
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

const makeProject = (count: number, titles?: readonly string[]): LibraryProject => ({
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: count }, (_, i) => ({
    id: `photo-${i + 1}`,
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
  thumbs.hold = null;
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
const greyOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));
/** A cutout the source alpha already gives: transparent border, opaque centre. */
const cutoutOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => {
  const pixel = i >> 2;
  const x = pixel % 20;
  const y = Math.floor(pixel / 20);
  const inside = x >= 5 && x < 15 && y >= 5 && y < 15;
  return i % 4 === 3 ? (inside ? 255 : 0) : value;
});

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

/** The first read of each named photo fails; every other read returns flat pixels. */
function failFirstReads(ids: readonly string[], held?: { id: string; call: number; gate: Promise<void> }) {
  storage.composite = async (id, call) => {
    if (ids.includes(id) && call === 1) throw new Error('read failed');
    if (held && id === held.id && call === held.call) await held.gate;
    return pixelsOf(150);
  };
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;

async function retryAndLand(hook: Hook, index: number) {
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
}

// ── Post-check reproductions (round 5) ────────────────────────────────────────

it('finding 1: a photo whose preview failed after it was analysed is retried to the same tone target as its siblings', async () => {
  setPhotoCount(3);
  const values: Record<string, number> = { 'tile-1': 100, 'tile-2': 140, 'tile-3': 150 };
  storage.composite = id => greyOf(values[id]!);
  const match = request('make them all match each other', 3);

  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(match));
  const expected = control.result.current.view.tiles.map(tile => tile.brightnessScore);
  control.unmount();

  storage.calls.clear();
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  let thrown = false;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!thrown && payload.rgba[0] === 150) {
      thrown = true;
      throw new Error('render failed');
    }
    return real(payload, signal);
  });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(match));
  expect(hook.result.current.view.tiles[2]).toMatchObject({ status: 'error', prepRetry: true });
  expect(hook.result.current.view.tiles.slice(0, 2).map(tile => tile.brightnessScore)).toEqual(expected.slice(0, 2));
  await retryAndLand(hook, 2);
  expect(hook.result.current.view.tiles[2]!.brightnessScore).toBeCloseTo(expected[2]!, 6);
  expect(hook.result.current.view.tiles[2]!.brightnessScore).toBeCloseTo(hook.result.current.view.tiles[1]!.brightnessScore, 6);
});

it('findings 2 and 6: "undo #2" on a failed photo takes back its newest words by time, not its own newest words', async () => {
  const sequence = async (hook: Hook) => {
    await act(() => hook.result.current.handleFollowUp('make #2 warmer'));
    await act(() => hook.result.current.handleFollowUp('make them all darker'));
    await act(() => hook.result.current.handleFollowUp('undo #2'));
  };
  failFirstReads([]);
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(brighter()));
  await sequence(control);
  const expected = control.result.current.view.tiles[1]!;
  control.unmount();
  expect(expected.warmthScore).toBeGreaterThan(0);

  storage.calls.clear();
  failFirstReads(['tile-2']);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter()));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error' });
  await sequence(hook);
  await retryAndLand(hook, 1);
  const t2 = hook.result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(expected.warmthScore);
  expect(t2.brightnessScore).toBe(expected.brightnessScore);
});

it('finding 3: Retry reads the photo the library holds now, not the run snapshot', async () => {
  storage.composite = id => {
    if (id === 'tile-2') throw new Error('read failed');
    return pixelsOf(150);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter()));
  expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  const moved = makeProject(2);
  useLibraryStore.setState({
    projects: [{
      ...moved,
      updatedAt: 2,
      documents: moved.documents.map(ref => ref.id === 'photo-2' ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'tile-2b' } } : ref),
    }],
  });
  await retryAndLand(hook, 1);
  expect(storage.calls.get('tile-2b')).toBe(1);
  expect(storage.calls.get('tile-2')).toBe(1);
});

it('finding 4: a Retry landing in choose-product is not skipped by "undo that", and a later Retry gets no undone words', async () => {
  setPhotoCount(4);
  storage.composite = (id, call) => {
    if ((id === 'tile-3' || id === 'tile-4') && call === 1) throw new Error('read failed');
    return id === 'tile-3' ? pixelsOf(150) : cutoutOf(150);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 4)));
  const before = hook.result.current.view.tiles[0]!.warmthScore;
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(before);
  await retryAndLand(hook, 2);
  expect(hook.result.current.view.tiles[2]).toMatchObject({ subjectReview: 'choose-product', skipped: false });
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(before);
  expect(hook.result.current.view.tiles[2]).toMatchObject({ subjectReview: 'choose-product', skipped: false });
  await retryAndLand(hook, 3);
  expect(hook.result.current.view.tiles[3]!.warmthScore).toBe(before);
});

it('finding 5: undone whole-set words do not stay in effect through a skipped photo', async () => {
  setPhotoCount(3);
  failFirstReads(['tile-3']);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  act(() => hook.result.current.toggleSkipTile(hook.result.current.view.tiles[1]!.id));
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(0);
  await retryAndLand(hook, 2);
  expect(hook.result.current.view.tiles[2]!.warmthScore).toBe(0);
  // The skipped photo follows the log too, so including it again shows no undone words.
  act(() => hook.result.current.toggleSkipTile(hook.result.current.view.tiles[1]!.id));
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBe(0);
});

it('finding 5: a photo skipped while its Retry runs does not keep undone words alive for the next Retry', async () => {
  setPhotoCount(3);
  const read = gate();
  failFirstReads(['tile-2', 'tile-3'], { id: 'tile-2', call: 2, gate: read.opened });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  await act(() => hook.result.current.handleFollowUp('skip #2'));
  read.open();
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'ready', skipped: true }));
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(0);
  await retryAndLand(hook, 2);
  expect(hook.result.current.view.tiles[2]!.warmthScore).toBe(0);
});

// ── Renders the log overtakes ───────────────────────────────────────────────

it('"undo that" given while its words still render leaves no photo with the undone words', async () => {
  setPhotoCount(3);
  failFirstReads([]);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const held = gate();
  let heldRenders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (heldRenders === 0) {
      heldRenders += 1;
      await held.opened;
    }
    return real(payload, signal);
  });
  let words!: Promise<boolean>;
  act(() => { words = hook.result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(heldRenders).toBe(1));
  let undo!: Promise<boolean>;
  act(() => { undo = hook.result.current.handleFollowUp('undo that'); });
  held.open();
  await act(async () => { await words; await undo; });
  expect(hook.result.current.view.tiles.map(tile => tile.warmthScore)).toEqual([0, 0, 0]);
});

it('words given while a Retry renders its draft reach the retried photo', async () => {
  failFirstReads(['tile-2']);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter()));
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const held = gate();
  let retryRenders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (signal && retryRenders++ === 0) await held.opened;
    return real(payload, signal);
  });
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(retryRenders).toBe(1));
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  held.open();
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
  expect(retryRenders).toBe(2);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBe(hook.result.current.view.tiles[0]!.warmthScore);
});

// ── Post-check reproductions (round 6) ────────────────────────────────────────

/** A reply handler that records every reply the controller sends for one message. */
function replies() {
  const sent: string[] = [];
  return { sent, accept: () => (text: string) => { sent.push(text); } };
}

it('round 6 high: words given while earlier words still render are not withdrawn; "undo that" takes back only the newest', async () => {
  setPhotoCount(3);
  failFirstReads([]);
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(brighter(3)));
  for (const text of ['make them all warmer', 'make them all darker', 'undo that']) await act(() => control.result.current.handleFollowUp(text));
  const want = control.result.current.view.tiles.map(tile => [tile.warmthScore, tile.brightnessScore]);
  control.unmount();
  expect(want[0]![0]).toBeGreaterThan(0);

  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const held = gate();
  let heldRenders = 0;
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!signal && heldRenders === 0) {
      heldRenders += 1;
      await held.opened;
    }
    return real(payload, signal);
  });
  const first = replies();
  let warmer!: Promise<boolean>;
  act(() => { warmer = hook.result.current.handleFollowUp('make them all warmer', first.accept); });
  await waitFor(() => expect(heldRenders).toBe(1));
  let darker!: Promise<boolean>;
  act(() => { darker = hook.result.current.handleFollowUp('make them all darker'); });
  // Unserialized, 'darker' redrafts every photo with both words while 'warmer' is held.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
  held.open();
  await act(async () => { await warmer; await darker; });
  expect(first.sent).not.toContain('That request made no changes to the drafts.');
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles.map(tile => [tile.warmthScore, tile.brightnessScore])).toEqual(want);
});

it('round 6 high: whole-set words on a set whose every photo failed reach each photo through Retry', async () => {
  failFirstReads([]);
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(brighter()));
  await act(() => control.result.current.handleFollowUp('make them all warmer'));
  const want = control.result.current.view.tiles.map(tile => tile.warmthScore);
  control.unmount();
  expect(want[0]).toBeGreaterThan(0);

  storage.calls.clear();
  failFirstReads(['tile-1', 'tile-2']);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter()));
  expect(hook.result.current.view.tiles.map(tile => tile.status)).toEqual(['error', 'error']);
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  await retryAndLand(hook, 0);
  await retryAndLand(hook, 1);
  expect(hook.result.current.view.tiles.map(tile => tile.warmthScore)).toEqual(want);
});

it('round 6 medium: "undo that" with no photo to undo leaves the words and says so', async () => {
  setPhotoCount(3);
  failFirstReads([]);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(3)));
  await act(() => hook.result.current.handleFollowUp('make #3 warmer'));
  const warmth = hook.result.current.view.tiles[2]!.warmthScore;
  expect(warmth).toBeGreaterThan(0);
  await act(() => hook.result.current.handleFollowUp('skip #3'));
  const undo = replies();
  await act(() => hook.result.current.handleFollowUp('undo that', undo.accept));
  expect(undo.sent).toEqual(['There was nothing to undo.']);
  expect(hook.result.current.view.tiles[2]).toMatchObject({ skipped: true, warmthScore: warmth });
  await act(() => hook.result.current.handleFollowUp('include #3'));
  expect(hook.result.current.view.tiles[2]).toMatchObject({ skipped: false, warmthScore: warmth });
});

it('round 6 medium: a photo that failed before analysis is tone-matched to its product group on Retry', async () => {
  const titles = ['mug_1', 'mug_2', 'mug_3'];
  const levels: Record<string, number> = { 'tile-1': 200, 'tile-2': 120, 'tile-3': 170 };
  /** Uniform level with 60 of 400 pixels transparent, so the subject is measured. */
  const subjectOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? ((i >> 2) < 60 ? 0 : 255) : value));
  const match = () => request('match the tone across the photos', 3);
  const run = async (failing: boolean) => {
    storage.calls.clear();
    setPhotoCount(3, titles);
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
  expect(retried.result.current.view.tiles[1]!.toneOutcome).toEqual({ matched: true, noPeers: false, matchedGroup: 'sku:mug' });
});

it('round 6 low: a failed photo placeholder sharpness stays out of the set median a Retry is judged against', async () => {
  const realAnalyze = askPreparationWorkerClient.analyzeSetTile.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'analyzeSetTile').mockImplementation(async (payload, signal) => {
    const result = await realAnalyze(payload, signal);
    return result && { ...result, sharpnessScore: payload.rgba[0] === 151 ? 17 : 60 };
  });
  const run = async (failing: boolean) => {
    storage.calls.clear();
    storage.composite = (id, call) => {
      if (failing && id === 'tile-2' && call === 1) throw new Error('read failed');
      return pixelsOf(id === 'tile-2' ? 151 : 150);
    };
    const hook = renderHook(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(brighter()));
    if (failing) await retryAndLand(hook, 1);
    return hook;
  };
  const control = await run(false);
  const want = control.result.current.view.tiles.map(tile => tile.isBlurry);
  control.unmount();
  expect(want).toEqual([false, false]);
  const retried = await run(true);
  expect(retried.result.current.view.tiles.map(tile => tile.isBlurry)).toEqual(want);
});

// ── Property: random interleavings ───────────────────────────────────────────

type Verb = 'warmer' | 'darker';
type Op =
  | { readonly kind: 'all'; readonly verb: Verb }
  | { readonly kind: 'one'; readonly n: number; readonly verb: Verb }
  | { readonly kind: 'undo' }
  | { readonly kind: 'undoN'; readonly n: number }
  | { readonly kind: 'skip'; readonly n: number }
  | { readonly kind: 'include'; readonly n: number }
  /** "keep it": only ever queued behind a lifecycle event, so it must never run. */
  | { readonly kind: 'keep' }
  | { readonly kind: 'retry'; readonly n: number; readonly during: Op | null }
  /** Two typed messages sent back to back: the second is sent while the first still renders, neither awaited. */
  | { readonly kind: 'together'; readonly first: Op; readonly second: Op }
  /** Words that render, a second message queued behind them, then a typed skip/include that applies at once. */
  | { readonly kind: 'midQueue'; readonly first: Op; readonly second: Op; readonly toggle: Op }
  /**
   * Words that render and a message queued behind them (plus, sometimes, a typed toggle), then a lifecycle event:
   * the set is closed and reopened, a new set starts, the scope is changed (the set is prepared again), or Stop.
   * The queued message (words, or "keep it") never runs. After close/new/scope the set starts with no words; after
   * Stop the set stays, with the running message's words and the toggle. 'reuse' is a refused "apply the same edit"
   * request: no set starts, so nothing is dropped and the queued words run. `window` is a message typed after a new
   * set or scope change started and before its tiles show: it is refused and changes nothing.
   */
  | { readonly kind: 'restart'; readonly via: 'close' | 'new' | 'scope' | 'stop' | 'reuse'; readonly first: Op; readonly queued: Op;
      readonly toggle: Op | null; readonly window: Op | null };

const opText = (op: Op): string => {
  switch (op.kind) {
    case 'all': return `make them all ${op.verb}`;
    case 'one': return `make #${op.n} ${op.verb}`;
    case 'undo': return 'undo that';
    case 'undoN': return `undo #${op.n}`;
    case 'skip': return `skip #${op.n}`;
    case 'include': return `include #${op.n}`;
    case 'keep': return 'keep it';
    case 'retry': return `retry #${op.n}`;
    case 'together': return `${opText(op.first)} + ${opText(op.second)}`;
    case 'midQueue': return `${opText(op.first)} + ${opText(op.second)} + now ${opText(op.toggle)}`;
    case 'restart': return `${opText(op.first)} + ${opText(op.queued)}${op.toggle ? ` + now ${opText(op.toggle)}` : ''} + ${
      { close: 'close, reopen', new: 'new set', scope: 'change scope', stop: 'Stop', reuse: 'refused reuse' }[op.via]}${
      op.window ? ` [while preparing: ${opText(op.window)}]` : ''}`;
  }
};

const descriptors = (count: number): AskSetTileDescriptor[] => Array.from({ length: count }, (_, i) => ({
  ordinal: i + 1, id: `t${i + 1}`, name: `Photo ${i + 1}`, hasFace: false, isBlurry: false, matteConfidence: 'high',
  warmthScore: 0, brightnessScore: 0.2, skipped: false, kept: false,
}));

/** The words the controller stores for a text, read with the same resolver it uses. */
function storedWords(text: string, count: number): string {
  const resolved = resolveSetFollowUp(text, descriptors(count), { lastFocusedOrdinals: [], pendingClarification: null });
  if (resolved?.kind === 'whole-set-adjust') return resolved.words;
  if (resolved?.kind === 'resolved' && resolved.action.type === 'adjust') return resolved.action.words;
  throw new Error(`not words: ${text}`);
}

/** The model log: the same pure reducers, driven by the op sequence. */
function applyToModel(log: SetFollowUpLog, op: Op, count: number): void {
  if (op.kind === 'all') appendSetFollowUpWords(log, 'all', storedWords(opText(op), count));
  if (op.kind === 'one') appendSetFollowUpWords(log, [op.n], storedWords(opText(op), count));
  if (op.kind === 'undo') undoNewestSetFollowUp(log);
  if (op.kind === 'undoN') undoNewestSetFollowUpFor(log, op.n);
  if (op.kind === 'together') {
    applyToModel(log, op.first, count);
    applyToModel(log, op.second, count);
  }
  if (op.kind === 'midQueue') {
    applyToModel(log, op.first, count);
    applyToModel(log, op.second, count);
  }
  // A new set starts with an empty log; the messages typed to the old one never reach it. Stop keeps the set:
  // the running message's words stay, the queued message is dropped.
  if (op.kind === 'restart') {
    if (op.via === 'stop') applyToModel(log, op.first, count);
    else if (op.via === 'reuse') {
      applyToModel(log, op.first, count);
      applyToModel(log, op.queued, count);
    } else log.entries.length = 0;
  }
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Scenario {
  readonly count: number;
  readonly failed: readonly number[];
  readonly ops: readonly Op[];
  /** The photos the model has skipped at the end, in the failing run and in the never-failed control. */
  readonly skipped: readonly number[];
  readonly skippedControl: readonly number[];
}

/**
 * Builds a sequence whose undo steps always have words to take back; Retry only for a failed, unskipped photo.
 * "undo that" takes back the newest words only when a photo the newest words were given to is still in the set
 * (otherwise the controller leaves the log alone), so it is emitted only when that holds for the never-failed
 * control and the failing run alike. A quarter of the sets have every photo fail.
 */
function scenario(seed: number): Scenario {
  const rand = mulberry32(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]!;
  const count = 3 + Math.floor(rand() * 2);
  const failCount = 1 + Math.floor(rand() * 2);
  const someFailed = [...new Set(Array.from({ length: failCount }, () => 2 + Math.floor(rand() * (count - 1))))];
  const ordinals = Array.from({ length: count }, (_, i) => i + 1);
  const failed = rand() < 0.25 ? ordinals : someFailed;
  const log = emptySetFollowUpLog();
  const pendingRetry = new Set(failed);
  // Skipped photos as the failing run sees them, and as the never-failed control sees them.
  const skipped = new Set<number>();
  const skippedControl = new Set<number>();
  // The photos the newest words were given to (lastChangedOrdinals), per run.
  let lastChanged: readonly number[] = [];
  let lastChangedControl: readonly number[] = [];
  const ops: Op[] = [];
  const undoReaches = () => lastChanged.some(n => !skipped.has(n)) && lastChangedControl.some(n => !skippedControl.has(n));
  const nextOp = (allowRetry: boolean, allowTogether: boolean): Op => {
    for (;;) {
      const kind = pick(['all', 'all', 'one', 'one', 'undo', 'undoN', 'skip', 'include', 'retry', 'retry', 'together', 'midQueue', 'restart'] as const);
      if (kind === 'all') return { kind, verb: pick(['warmer', 'darker'] as const) };
      if (kind === 'one') return { kind, n: pick(ordinals), verb: pick(['warmer', 'darker'] as const) };
      if (kind === 'undo' && ordinals.some(n => wordsFor(n, log).length > 0) && undoReaches()) return { kind };
      if (kind === 'undoN') {
        const withWords = ordinals.filter(n => wordsFor(n, log).length > 0);
        if (withWords.length > 0) return { kind, n: pick(withWords) };
      }
      if (kind === 'skip') return { kind, n: pick(ordinals) };
      if (kind === 'include') return { kind, n: pick(ordinals) };
      if (kind === 'retry' && allowRetry) {
        const eligible = [...pendingRetry].filter(n => !skipped.has(n));
        if (eligible.length > 0) {
          const n = pick(eligible);
          return { kind, n, during: rand() < 0.5 ? null : nextOp(false, false) };
        }
      }
      if (kind === 'together' && allowTogether) {
        const first = nextOp(false, false);
        track(first);
        const second = nextOp(false, false);
        track(second);
        return { kind, first, second };
      }
      if (kind === 'midQueue' && allowTogether) {
        const first: Op = { kind: 'all', verb: pick(['warmer', 'darker'] as const) };
        track(first);
        const second = nextOp(false, false);
        track(second);
        // Most toggles name the photo the queued message names, so the toggle overtakes a message about it.
        const toggle: Op = { kind: pick(['skip', 'include'] as const), n: 'n' in second && rand() < 0.7 ? second.n : pick(ordinals) };
        track(toggle);
        return { kind, first, second, toggle };
      }
      if (kind === 'restart' && allowTogether) {
        const words = (): Op => (rand() < 0.5
          ? { kind: 'all', verb: pick(['warmer', 'darker'] as const) }
          : { kind: 'one', n: pick(ordinals), verb: pick(['warmer', 'darker'] as const) });
        const via = pick(['close', 'new', 'new', 'scope', 'scope', 'stop', 'stop', 'reuse', 'reuse'] as const);
        // A refused reuse runs the queued message, so it is never "keep it" there (nothing in this test keeps).
        const queued: Op = via !== 'reuse' && rand() < 0.4 ? { kind: 'keep' } : words();
        const toggle: Op | null = rand() < 0.5 ? { kind: pick(['skip', 'include'] as const), n: pick(ordinals) } : null;
        const window: Op | null = (via === 'new' || via === 'scope') && rand() < 0.8
          ? (rand() < 0.5 ? words() : { kind: pick(['skip', 'include'] as const), n: pick(ordinals) })
          : null;
        const op: Op = { kind, via, first: words(), queued, toggle, window };
        track(op);
        return op;
      }
    }
  };
  const track = (op: Op) => {
    if (op.kind === 'together' || op.kind === 'midQueue') return; // their parts were tracked as they were drawn
    if (op.kind === 'restart' && op.via === 'stop') {
      // Stop keeps the set: the running words, then the toggle typed after them; the queued message never runs.
      track(op.first);
      if (op.toggle) track(op.toggle);
      return;
    }
    if (op.kind === 'restart' && op.via === 'reuse') {
      // A refused reuse changes nothing: every message runs, in the order sent.
      track(op.first);
      track(op.queued);
      if (op.toggle) track(op.toggle);
      return;
    }
    applyToModel(log, op, count);
    if (op.kind === 'restart') {
      // Every photo is read again for the new set (only first reads fail), so none awaits a Retry.
      skipped.clear();
      skippedControl.clear();
      pendingRetry.clear();
      lastChanged = lastChangedControl = [];
      return;
    }
    if (op.kind === 'all') {
      lastChanged = ordinals.filter(n => !skipped.has(n));
      lastChangedControl = ordinals.filter(n => !skippedControl.has(n));
    }
    if (op.kind === 'one') lastChanged = lastChangedControl = [op.n];
    if (op.kind === 'skip') {
      skipped.add(op.n);
      skippedControl.add(op.n);
    }
    if (op.kind === 'include') {
      skipped.delete(op.n);
      skippedControl.delete(op.n);
    }
    // Words for one photo include it again, as the controller does for a photo with a draft.
    if (op.kind === 'one' && !pendingRetry.has(op.n)) skipped.delete(op.n);
    if (op.kind === 'one') skippedControl.delete(op.n);
    if (op.kind === 'retry') {
      pendingRetry.delete(op.n);
      if (op.during) track(op.during);
    }
  };
  const length = 4 + Math.floor(rand() * 4);
  for (let i = 0; i < length; i += 1) {
    const op = nextOp(true, true);
    ops.push(op);
    track(op);
  }
  return { count, failed, ops, skipped: [...skipped].sort((a, b) => a - b), skippedControl: [...skippedControl].sort((a, b) => a - b) };
}

/** Follow-up renders (no signal) wait while `hold` is set; a Retry's renders carry a signal and pass. */
function holdFollowUpRenders() {
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const state = { hold: null as Promise<void> | null, held: 0 };
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!signal && state.hold) {
      state.held += 1;
      await state.hold;
    }
    return real(payload, signal);
  });
  return state;
}

/** Starts one step without wrapping it in act; the caller wraps it. Half the skips are clicks, half typed. */
function startOp(hook: Hook, op: Op, typed = false): Promise<unknown> {
  const tile = hook.result.current.view.tiles[('n' in op ? op.n : 1) - 1]!;
  if (op.kind === 'retry' || op.kind === 'together' || op.kind === 'midQueue' || op.kind === 'restart') return Promise.resolve();
  if (!typed && op.kind === 'skip' && !tile.skipped && op.n % 2 === 0) {
    hook.result.current.toggleSkipTile(tile.id);
    return Promise.resolve();
  }
  return hook.result.current.handleFollowUp(opText(op));
}

async function runOp(hook: Hook, op: Op): Promise<void> {
  await act(async () => { await startOp(hook, op); });
}

/** Runs the sequence; `failing` makes the scenario's photos fail their first read and runs its Retry steps. */
async function runScenario(sc: Scenario, failing: boolean) {
  storage.calls.clear();
  setPhotoCount(sc.count);
  const reads = new Map<string, Promise<void>>();
  storage.composite = async (id, call) => {
    if (failing && call === 1 && sc.failed.some(n => id === `tile-${n}`)) throw new Error('read failed');
    const held = reads.get(id);
    if (held) await held;
    return pixelsOf(150);
  };
  const renders = holdFollowUpRenders();
  // Keep All must never start once a lifecycle event has dropped a queued "keep it" (no step keeps otherwise).
  const keepWatch = { started: false };
  const hook = renderHook(() => {
    const controller = useAskSetController({ actions: null });
    if (controller.view.keepingAll) keepWatch.started = true;
    return controller;
  });
  await act(() => hook.result.current.startSetDraft(brighter(sc.count)));
  for (const op of sc.ops) {
    if (op.kind === 'midQueue' || op.kind === 'restart') {
      const renderGate = gate();
      renders.hold = renderGate.opened;
      renders.held = 0;
      let firstDone = false;
      let first!: Promise<unknown>;
      act(() => { first = startOp(hook, op.first, true).then(() => { firstDone = true; }); });
      await waitFor(() => expect(firstDone || renders.held > 0).toBe(true));
      const whileHeld = renders.held > 0 && !firstDone;
      let second!: Promise<unknown>;
      act(() => { second = startOp(hook, op.kind === 'midQueue' ? op.second : op.queued, true); });
      const toggle = op.kind === 'midQueue' ? op.toggle : op.toggle;
      let toggled: Promise<unknown> = Promise.resolve();
      if (toggle) act(() => { toggled = startOp(hook, toggle, true); });
      if (op.kind === 'midQueue' && whileHeld) reached.toggleBehindQueue += 1;
      if (op.kind === 'restart') {
        if (whileHeld) reached.restartWhileQueued += 1;
        if (whileHeld) reached.restartVia.add(op.via);
        if (whileHeld && op.queued.kind === 'keep') reached.keepDroppedVia.add(op.via);
        if (op.via === 'reuse') {
          const refused: string[] = [];
          await act(() => hook.result.current.startSetDraft(request('apply the same edit to all the photos', sc.count), undefined, text => { refused.push(text); }));
          expect(refused, `refused reuse :: ${opText(op)}`).toEqual([COPY.noReusableEdit]);
          if (whileHeld) reached.reuseRefusedWhileQueued += 1;
        }
        // A message typed into the prepare window: the thumbnail read is held until it has been refused.
        const windowGate = op.window ? gate() : null;
        const waitingBefore = thumbs.waiting;
        if (windowGate) thumbs.hold = windowGate.opened;
        const typeIntoWindow = async () => {
          if (!windowGate || !op.window) return;
          await waitFor(() => expect(thumbs.waiting).toBe(waitingBefore + 1));
          const sent: string[] = [];
          const tilesBefore = hook.result.current.view.tiles.map(tile => [tile.id, tile.skipped, tile.note]);
          await act(async () => {
            expect(await hook.result.current.handleFollowUp(opText(op.window!), () => text => { sent.push(text); })).toBe(true);
          });
          expect(sent, `typed while preparing :: ${opText(op)}`).toEqual([COPY.replyNewSetPreparing]);
          expect(hook.result.current.view.tiles.map(tile => [tile.id, tile.skipped, tile.note])).toEqual(tilesBefore);
          reached.windowRefused += 1;
          thumbs.hold = null;
          windowGate.open();
        };
        if (op.via === 'close') act(() => hook.result.current.close());
        if (op.via === 'close') await act(() => hook.result.current.startSetDraft(brighter(sc.count)));
        if (op.via === 'new') {
          let preparation!: Promise<void>;
          act(() => { preparation = hook.result.current.startSetDraft(brighter(sc.count)); });
          await typeIntoWindow();
          await act(() => preparation);
        }
        if (op.via === 'stop') act(() => hook.result.current.stop());
        if (op.via === 'scope') {
          rememberProjectPhotoSelection('project', Array.from({ length: sc.count }, (_, i) => `photo-${i + 1}`));
          // Preparation turns `preparing` on only after its first read, so wait for every photo to be read again.
          const readsBefore = Array.from({ length: sc.count }, (_, i) => storage.calls.get(`tile-${i + 1}`) ?? 0);
          act(() => hook.result.current.changeScope('selection'));
          await typeIntoWindow();
          await waitFor(() => {
            expect(readsBefore.every((before, i) => (storage.calls.get(`tile-${i + 1}`) ?? 0) > before)).toBe(true);
            expect(hook.result.current.view.preparing).toBe(false);
          });
          rememberProjectPhotoSelection('project', []);
        }
      }
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      renders.hold = null;
      renderGate.open();
      await act(async () => { await first; await second; await toggled; });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(keepWatch.started, `Keep All started after ${opText(op)}`).toBe(false);
      continue;
    }
    if (op.kind === 'together') {
      // The second message is typed while the first one's renders are held; neither is awaited before both are sent.
      const renderGate = gate();
      renders.hold = renderGate.opened;
      renders.held = 0;
      let firstDone = false;
      let first!: Promise<unknown>;
      act(() => { first = startOp(hook, op.first, true).then(() => { firstDone = true; }); });
      await waitFor(() => expect(firstDone || renders.held > 0).toBe(true));
      if (renders.held > 0) reached.togetherWhileHeld += 1;
      let second!: Promise<unknown>;
      act(() => { second = startOp(hook, op.second, true); });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      renders.hold = null;
      renderGate.open();
      await act(async () => { await first; await second; });
      continue;
    }
    if (op.kind !== 'retry') {
      await runOp(hook, op);
      continue;
    }
    if (!failing) {
      if (op.during) await runOp(hook, op.during);
      continue;
    }
    const index = op.n - 1;
    if (!op.during) {
      await retryAndLand(hook, index);
      continue;
    }
    // The Retry lands while the next step is in flight: its read is held until that step's renders are held.
    const read = gate();
    reads.set(`tile-${op.n}`, read.opened);
    const before = storage.calls.get(`tile-${op.n}`) ?? 0;
    act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
    await waitFor(() => expect(storage.calls.get(`tile-${op.n}`)).toBe(before + 1));
    const renderGate = gate();
    renders.hold = renderGate.opened;
    renders.held = 0;
    let finished = false;
    let step!: Promise<unknown>;
    act(() => { step = startOp(hook, op.during!).then(() => { finished = true; }); });
    await waitFor(() => expect(finished || renders.held > 0).toBe(true));
    reached.landedDuringStep += 1;
    if (renders.held > 0) reached.landedDuringHeldRender += 1;
    reads.delete(`tile-${op.n}`);
    read.open();
    await waitFor(() => expect(['ready', 'error']).toContain(hook.result.current.view.tiles[index]!.status));
    renders.hold = null;
    renderGate.open();
    await act(() => step);
  }
  expect(keepWatch.started, 'Keep All started').toBe(false);
  return hook;
}

/** Each photo given exactly its words in effect, one by one, on a set that never failed. */
async function runOracle(count: number, words: ReadonlyMap<number, readonly string[]>) {
  storage.calls.clear();
  setPhotoCount(count);
  storage.composite = async () => pixelsOf(150);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(brighter(count)));
  const verbOf = (stored: string) => (['warmer', 'darker'] as const).find(verb => storedWords(`make #1 ${verb}`, count) === stored)!;
  for (const [n, list] of words) {
    for (const stored of list) await act(() => hook.result.current.handleFollowUp(`make #${n} ${verbOf(stored)}`));
  }
  return hook;
}

const SEEDS = Array.from({ length: 32 }, (_, i) => 1009 + i * 7919);
/** How many Retry landings happened while a follow-up's render was held (the race the log must survive). */
const reached = {
  landedDuringHeldRender: 0, landedDuringStep: 0, togetherWhileHeld: 0, allFailedSets: 0, toggleBehindQueue: 0, restartWhileQueued: 0,
  restartVia: new Set<string>(), keepDroppedVia: new Set<string>(), reuseRefusedWhileQueued: 0, windowRefused: 0,
};

it('the whole-set and numbered words store the same words for the oracle to replay', () => {
  for (const verb of ['warmer', 'darker'] as const) {
    expect(storedWords(`make them all ${verb}`, 3)).toBe(storedWords(`make #2 ${verb}`, 3));
  }
});

it.each(SEEDS)('property (seed %i): every ready photo carries wordsFor(ordinal, log); a retried photo equals a never-failed one', async seed => {
  const sc = scenario(seed);
  const log = emptySetFollowUpLog();
  const track = (op: Op) => {
    applyToModel(log, op, sc.count);
    if (op.kind === 'retry' && op.during) track(op.during);
  };
  sc.ops.forEach(track);
  const expectedWords = new Map(Array.from({ length: sc.count }, (_, i) => [i + 1, wordsFor(i + 1, log)] as const));
  const trace = `${sc.count} photos, failed ${sc.failed.join(',')}: ${sc.ops.map(op => opText(op) + (op.kind === 'retry' && op.during ? ` [during: ${opText(op.during)}]` : '')).join(' / ')}`;
  if (sc.failed.length === sc.count) reached.allFailedSets += 1;

  const oracle = await runOracle(sc.count, expectedWords);
  const want = oracle.result.current.view.tiles.map(tile => [tile.warmthScore, tile.brightnessScore]);
  oracle.unmount();

  const control = await runScenario(sc, false);
  const controlTiles = control.result.current.view.tiles;
  control.unmount();
  const failing = await runScenario(sc, true);
  const failingTiles = failing.result.current.view.tiles;
  failing.unmount();

  // Skip and include apply at once, ahead of messages still queued, yet the end state is the one sent in order.
  expect(controlTiles.filter(tile => tile.skipped).map(tile => tile.ordinal), `control skipped :: ${trace}`).toEqual(sc.skippedControl);
  expect(failingTiles.filter(tile => tile.skipped).map(tile => tile.ordinal), `failing skipped :: ${trace}`).toEqual(sc.skipped);
  let compared = 0;
  for (const [label, tiles] of [['control', controlTiles], ['failing', failingTiles]] as const) {
    for (const tile of tiles) {
      if (tile.status !== 'ready' || tile.skipped) continue;
      compared += 1;
      expect([tile.warmthScore, tile.brightnessScore], `${label} #${tile.ordinal} :: ${trace}`).toEqual(want[tile.ordinal - 1]);
    }
  }
  // Every retried, unskipped photo is compared against the never-failed control photo too.
  for (const n of sc.failed) {
    const retried = failingTiles[n - 1]!;
    const never = controlTiles[n - 1]!;
    if (retried.status !== 'ready' || retried.skipped || never.skipped) continue;
    expect([retried.warmthScore, retried.brightnessScore], `retried #${n} vs control :: ${trace}`)
      .toEqual([never.warmthScore, never.brightnessScore]);
  }
  expect(compared).toBeGreaterThan(0);
}, 30_000);

it('the property sequences reach every step kind, Retry landing mid-step included', () => {
  const kinds = new Set<string>();
  for (const seed of SEEDS) {
    for (const op of scenario(seed).ops) {
      kinds.add(op.kind);
      if (op.kind === 'retry' && op.during) kinds.add(`retry-during-${op.during.kind}`);
    }
  }
  for (const kind of ['all', 'one', 'undo', 'undoN', 'skip', 'include', 'retry', 'together', 'midQueue', 'restart']) expect(kinds).toContain(kind);
  const vias = new Set(SEEDS.flatMap(seed => scenario(seed).ops.flatMap(op => (op.kind === 'restart' ? [op.via] : []))));
  expect([...vias].sort()).toEqual(['close', 'new', 'reuse', 'scope', 'stop']);
  expect([...kinds].filter(kind => kind.startsWith('retry-during-')).length).toBeGreaterThanOrEqual(3);
});

it('the property runs landed a Retry mid-step, some while a follow-up render was held', () => {
  console.info(`retry landings mid-step: ${reached.landedDuringStep}, during a held follow-up render: ${reached.landedDuringHeldRender}`);
  expect(reached.landedDuringStep).toBeGreaterThanOrEqual(5);
  expect(reached.landedDuringHeldRender).toBeGreaterThanOrEqual(2);
});

it('the property runs sent messages back to back while a render was held, and ran sets whose every photo failed', () => {
  console.info(`messages sent while one rendered: ${reached.togetherWhileHeld}, all-failed sets: ${reached.allFailedSets}`);
  expect(reached.togetherWhileHeld).toBeGreaterThanOrEqual(5);
  expect(reached.allFailedSets).toBeGreaterThanOrEqual(4);
});

it('the property runs typed a skip/include behind queued messages, and closed or replaced a set with messages queued', () => {
  console.info(`toggles typed behind a queue: ${reached.toggleBehindQueue}, restarts with messages queued: ${reached.restartWhileQueued}`);
  expect(reached.toggleBehindQueue).toBeGreaterThanOrEqual(3);
  expect(reached.restartWhileQueued).toBeGreaterThanOrEqual(3);
});

it('the property runs hit every lifecycle event with a message queued, and dropped a queued "keep it" at Stop', () => {
  console.info(`lifecycle events with a message queued: ${[...reached.restartVia].sort().join(',')}; "keep it" dropped at: ${[...reached.keepDroppedVia].sort().join(',')}`);
  expect([...reached.restartVia].sort()).toEqual(['close', 'new', 'reuse', 'scope', 'stop']);
  expect(reached.keepDroppedVia.has('stop')).toBe(true);
});

it('the property runs refused a reuse request with a message queued, and typed into the prepare window of a new set', () => {
  console.info(`refused reuse with a message queued: ${reached.reuseRefusedWhileQueued}, messages typed while a new set prepared: ${reached.windowRefused}`);
  expect(reached.reuseRefusedWhileQueued).toBeGreaterThanOrEqual(3);
  expect(reached.windowRefused).toBeGreaterThanOrEqual(3);
});
