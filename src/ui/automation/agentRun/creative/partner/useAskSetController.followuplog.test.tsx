// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  appendSetFollowUpWords,
  emptySetFollowUpLog,
  newestLiveSetFollowUpOrdinals,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  wordsFor,
  type AskSetTileDescriptor,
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
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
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

/** The cutout runtime's warm-up a background set waits on before its first photo; a step can hold it. */
const warmUp = vi.hoisted(() => ({ hold: null as Promise<void> | null, waiting: 0 }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => {
    if (warmUp.hold) {
      warmUp.waiting += 1;
      await warmUp.hold;
    }
  },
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
  warmUp.hold = null;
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
  // Round 11: a skip, typed or clicked, is refused while the Retry runs; it is clicked once the Retry lands.
  act(() => hook.result.current.toggleSkipTile('photo-2'));
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(false);
  read.open();
  await waitFor(() => expect(hook.result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  act(() => hook.result.current.toggleSkipTile('photo-2'));
  expect(hook.result.current.view.tiles[1]!.skipped).toBe(true);
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles[0]!.warmthScore).toBe(0);
  await retryAndLand(hook, 2);
  expect(hook.result.current.view.tiles[2]!.warmthScore).toBe(0);
});

// ── Renders the log overtakes ───────────────────────────────────────────────

it('"undo that" sent while its words still render is refused; sent after they land, it leaves no photo with them', async () => {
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
  const early = replies();
  await act(async () => { expect(await hook.result.current.handleFollowUp('undo that', early.accept)).toBe(true); });
  expect(early.sent).toEqual([]);
  held.open();
  await act(async () => { await words; });
  expect(hook.result.current.view.tiles.every(tile => tile.warmthScore > 0)).toBe(true);
  await act(() => hook.result.current.handleFollowUp('undo that'));
  expect(hook.result.current.view.tiles.map(tile => tile.warmthScore)).toEqual([0, 0, 0]);
});

it('words sent while a Retry renders its draft are refused; sent after it lands, they reach the retried photo', async () => {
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
  const early = replies();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make them all warmer', early.accept)).toBe(true); });
  expect(early.sent).toEqual([]);
  held.open();
  await waitFor(() => expect(hook.result.current.view.tiles[1]!.status).toBe('ready'));
  expect(retryRenders).toBe(1);
  expect(hook.result.current.view.tiles.map(tile => tile.warmthScore)).toEqual([0, 0]);
  await act(() => hook.result.current.handleFollowUp('make them all warmer'));
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(0);
  expect(hook.result.current.view.tiles[1]!.warmthScore).toBe(hook.result.current.view.tiles[0]!.warmthScore);
});

// ── Post-check reproductions (round 6) ────────────────────────────────────────

/** A reply handler that records every reply the controller sends for one message. */
function replies() {
  const sent: string[] = [];
  return { sent, accept: () => (text: string) => { sent.push(text); } };
}

it('round 6 high: words are not withdrawn by what renders showed; "undo that" takes back only the newest (round 10: no overlap)', async () => {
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
  // Round 10: 'darker' sent while 'warmer' renders is refused, so the two never overlap; it is sent again after.
  const early = replies();
  await act(async () => { expect(await hook.result.current.handleFollowUp('make them all darker', early.accept)).toBe(true); });
  expect(early.sent).toEqual([]);
  held.open();
  await act(async () => { await warmer; });
  await act(() => hook.result.current.handleFollowUp('make them all darker'));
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

// ── Property: random sequences, one change at a time ────────────────────────
//
// Round 10 replaced the follow-up queue with "one change at a time". Each sequence is drawn step by step from a
// seeded generator that reads the set as it stands (which photos are skipped, which offer Retry), so every step is
// valid for the run it is in. The model is the log alone: the same pure reducers, fed exactly the messages the
// controller accepted. Messages sent while a change is in progress (a follow-up rendering, a Retry) must be refused
// at once, unrecorded, changing nothing. Stop and close land at random points: while words render, while a new set
// reads its thumbnails, and while the set run analyses a photo. After every step nothing is left preparing and a
// closed set stays closed; at the end every ready, unskipped photo equals a never-failed photo given exactly
// wordsFor(ordinal, log): no ready photo shows words different from what it rendered.
// Round 11 adds: Stop, close and a new set during a new set's thumbnail read and during a background set's early
// warm-up (tiles preparing, no photo read yet); a Stop during the read leaves the old set exactly as it was; every
// Retry shown after those events, clicked, prepares the photo; and no click (Keep, Keep All, Undo, Retry, skip,
// the checkbox, Run) runs while a change is in progress: each is refused with one line and changes nothing.

type Verb = 'warmer' | 'darker';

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

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Follow-up renders (no signal) wait while `hold` is set; preparation and Retry renders carry a signal and pass. */
function holdFollowUpRenders() {
  const real = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  // `draftHold` holds the `draftAt`-th preparation render (a set run's first drafts carry a signal) from now on.
  const state = { hold: null as Promise<void> | null, held: 0, draftHold: null as Promise<void> | null, draftAt: 0, drafts: 0 };
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    if (!signal && state.hold) {
      state.held += 1;
      await state.hold;
    }
    if (signal && state.draftHold) {
      state.drafts += 1;
      if (state.drafts === state.draftAt) await state.draftHold;
    }
    return real(payload, signal);
  });
  return state;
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
/** How often each race the property must survive was reached, across every seed. */
const reached = {
  refusedWhileRendering: 0, refusedWhileRetrying: 0, clickWhileRendering: 0, stopWhileRendering: 0, closeWhileRendering: 0,
  newWhileRendering: 0, scopeWhileRendering: 0, reuseWhileRendering: 0, stopDuringRead: 0, closeDuringRead: 0, newDuringRead: 0,
  stopDuringWarmUp: 0, closeDuringWarmUp: 0, newDuringWarmUp: 0, shownRetriesProbed: 0,
  stopDuringAnalysis: 0, stopDuringRender: 0, stoppedPhotosRetried: 0, retries: 0, allFailedSets: 0, undoThat: 0, compared: 0,
};

const STEP_KINDS = ['all', 'all', 'one', 'one', 'undo', 'undo', 'undo', 'undoN', 'skip', 'include', 'retry', 'retry', 'retry', 'retry', 'busy', 'busy',
  'stop', 'close', 'new', 'scope', 'reuse', 'stopRead', 'closeRead', 'newRead', 'stopAnalysis', 'stopWarm', 'closeWarm', 'newWarm'] as const;

async function runProperty(seed: number) {
  const rand = mulberry32(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(rand() * items.length)]!;
  const count = 3 + Math.floor(rand() * 2);
  const ordinals = Array.from({ length: count }, (_, i) => i + 1);
  const someFailed = [...new Set(Array.from({ length: 1 + Math.floor(rand() * 2) }, () => 2 + Math.floor(rand() * (count - 1))))];
  const failed = rand() < 0.25 ? ordinals : someFailed;
  if (failed.length === count) reached.allFailedSets += 1;
  const trace: string[] = [`${count} photos, failed ${failed.join(',')}`];
  const fail = (what: string) => `${what} :: ${trace.join(' / ')}`;

  storage.calls.clear();
  setPhotoCount(count);
  const reads = new Map<string, Promise<void>>();
  storage.composite = async (id, call) => {
    if (call === 1 && failed.some(n => id === `tile-${n}`)) throw new Error('read failed');
    const held = reads.get(id);
    if (held) await held;
    return pixelsOf(150);
  };
  const renders = holdFollowUpRenders();
  const unrecorded: string[] = [];
  const hook = renderHook(() => useAskSetController({ actions: null, onReply: text => { unrecorded.push(text); } }));
  const view = () => hook.result.current.view;
  await act(() => hook.result.current.startSetDraft(brighter(count)));

  // The model: the log. "undo that" names the photos the newest words still in effect apply to, read from it live.
  let log = emptySetFollowUpLog();
  const skippedNow = (n: number) => view().tiles[n - 1]!.skipped;
  const words = (): { text: string; apply: () => void } => {
    const verb: Verb = pick(['warmer', 'darker']);
    if (rand() < 0.5) {
      const text = `make them all ${verb}`;
      return { text, apply: () => {
        // Round 15: whole-set words reach only the photos they can (setWordsReach): a skipped photo is left out of the
        // entry, and words that reach no photo are not logged.
        const left = ordinals.filter(skippedNow);
        if (left.length < count) appendSetFollowUpWords(log, 'all', storedWords(text, count), left);
      } };
    }
    const n = pick(ordinals);
    const text = `make #${n} ${verb}`;
    return { text, apply: () => {
      appendSetFollowUpWords(log, [n], storedWords(text, count));
    } };
  };
  /** Any typed message, for sending while a change is in progress (it must be refused). */
  const anyMessage = () => pick([words().text, `skip #${pick(ordinals)}`, `include #${pick(ordinals)}`, `undo #${pick(ordinals)}`, 'undo that', 'keep it']);
  const newSet = () => {
    log = emptySetFollowUpLog();
  };
  const tilesSnapshot = () => JSON.stringify(view().tiles.map(tile => [tile.id, tile.status, tile.skipped, tile.checked, tile.note, tile.afterUrl]));

  /** A message sent while a change is in progress: refused at once, not accepted, nothing changes. */
  const sendRefused = async (text: string) => {
    const before = tilesSnapshot();
    const refusalsBefore = unrecorded.filter(line => line === COPY.replyChangeInProgress).length;
    let accepted = 0;
    await act(async () => {
      expect(await hook.result.current.handleFollowUp(text, () => { accepted += 1; }), fail(`refused "${text}" is handled`)).toBe(true);
    });
    expect(accepted, fail(`"${text}" sent while busy was accepted`)).toBe(0);
    expect(unrecorded.filter(line => line === COPY.replyChangeInProgress).length, fail(`"${text}" got no refusal line`)).toBe(refusalsBefore + 1);
    expect(tilesSnapshot(), fail(`"${text}" sent while busy changed the tiles`)).toBe(before);
  };

  /** No action runs while busy: a click (Keep, Keep All, Undo, Retry, skip, the checkbox, Run) is refused with one line. */
  const clickRefused = async (n: number) => {
    const id = view().tiles[n - 1]!.id;
    const action = pick(['keep', 'keepAll', 'undo', 'retry', 'skip', 'check', 'run'] as const);
    trace.push(`click ${action} #${n} (refused)`);
    const before = tilesSnapshot();
    const refusalsBefore = unrecorded.filter(line => line === COPY.replyChangeInProgress).length;
    await act(async () => {
      if (action === 'keep') await hook.result.current.keepTile(id);
      if (action === 'keepAll') await hook.result.current.keepAll();
      if (action === 'undo') await hook.result.current.undoTile(id);
      if (action === 'retry') expect(hook.result.current.retryTile(id), fail('Retry ran while busy')).toBe(false);
      if (action === 'skip') hook.result.current.toggleSkipTile(id);
      if (action === 'check') hook.result.current.toggleChecked(id, !view().tiles[n - 1]!.checked);
      if (action === 'run') await hook.result.current.startEngine('consent');
    });
    expect(unrecorded.filter(line => line === COPY.replyChangeInProgress).length, fail(`${action} while busy got no refusal line`))
      .toBe(refusalsBefore + 1);
    expect(tilesSnapshot(), fail(`${action} while busy changed the tiles`)).toBe(before);
  };

  /** Every Retry shown, clicked, prepares the photo: it never sits refused or stuck. */
  const probeShownRetries = async (step: string) => {
    // Read each photo live: the first Retry after a Stop settles the set's tone first, measuring the photos the run
    // never reached as the run would have (one may then ask for its product instead of offering Retry).
    for (const { id } of view().tiles) {
      const tile = view().tiles.find(item => item.id === id)!;
      if (tile.status !== 'error' || !tile.prepRetry || tile.skipped) continue;
      reached.shownRetriesProbed += 1;
      reached.retries += 1;
      if (tile.note === COPY.noteStoppedDraft) reached.stoppedPhotosRetried += 1;
      act(() => { expect(hook.result.current.retryTile(tile.id), fail(`a Retry shown after ${step} was refused`)).toBe(true); });
      await waitFor(() => expect(view().tiles.find(item => item.id === tile.id)!.status, fail(`Retry after ${step}`)).not.toMatch(/preparing|error/u));
    }
  };

  /** Starts a background set whose cutout warm-up is held (its tiles show preparing); returns its promise and the gate. */
  const startHeldWarm = async () => {
    const warmGate = gate();
    const waitingBefore = warmUp.waiting;
    warmUp.hold = warmGate.opened;
    let preparation!: Promise<void>;
    act(() => { preparation = hook.result.current.startSetDraft(request('make all the photos consistent on a pure white background', count)); });
    await waitFor(() => expect(warmUp.waiting).toBe(waitingBefore + 1));
    expect(view().tiles.every(tile => tile.status === 'preparing'), fail('tiles show preparing during the warm-up')).toBe(true);
    return { preparation, release: async () => {
      warmUp.hold = null;
      warmGate.open();
      await act(() => preparation);
    } };
  };

  /** Sends words with their first follow-up render held; reports whether a render was actually held. */
  const startHeld = async (text: string) => {
    const renderGate = gate();
    renders.hold = renderGate.opened;
    renders.held = 0;
    let done = false;
    let turn!: Promise<boolean>;
    act(() => { turn = hook.result.current.handleFollowUp(text).then(handled => { done = true; return handled; }); });
    await waitFor(() => expect(done || renders.held > 0).toBe(true));
    const release = async () => {
      renders.hold = null;
      renderGate.open();
      await act(async () => { expect(await turn).toBe(true); });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    };
    return { held: renders.held > 0 && !done, release };
  };

  /** Starts a new set whose thumbnail read is held; returns its promise and the gate. */
  const startHeldRead = async () => {
    const readGate = gate();
    const waitingBefore = thumbs.waiting;
    thumbs.hold = readGate.opened;
    let preparation!: Promise<void>;
    act(() => { preparation = hook.result.current.startSetDraft(brighter(count)); });
    await waitFor(() => expect(thumbs.waiting).toBe(waitingBefore + 1));
    return { preparation, release: async () => {
      thumbs.hold = null;
      readGate.open();
      await act(() => preparation);
    } };
  };

  const checkSettled = (step: string) => {
    expect(view().preparing, fail(`preparing left on after ${step}`)).toBe(false);
    expect(view().tiles.filter(tile => tile.status === 'preparing').map(tile => tile.ordinal), fail(`photos left preparing after ${step}`)).toEqual([]);
  };

  const steps = 6 + Math.floor(rand() * 5);
  // Stop during a draft render is drawn from its own stream, inserted before a step, so the other steps' draws (and
  // the races they reach) stay those of the sequences before it was added.
  const renderRand = mulberry32(seed ^ 0x5bd1e995);
  for (let i = 0; i < steps; i += 1) {
    const kind = renderRand() < 0.2 ? 'stopRender' : pick(STEP_KINDS);
    if (kind === 'stopRender') i -= 1;
    if (kind === 'all' || kind === 'one') {
      const w = words();
      trace.push(w.text);
      w.apply();
      await act(() => hook.result.current.handleFollowUp(w.text));
    } else if (kind === 'undo') {
      if (!(newestLiveSetFollowUpOrdinals(log, count) ?? []).some(n => !skippedNow(n))) continue;
      trace.push('undo that');
      undoNewestSetFollowUp(log, count);
      reached.undoThat += 1;
      await act(() => hook.result.current.handleFollowUp('undo that'));
    } else if (kind === 'undoN') {
      const withWords = ordinals.filter(n => wordsFor(n, log).length > 0);
      if (withWords.length === 0) continue;
      const n = pick(withWords);
      trace.push(`undo #${n}`);
      undoNewestSetFollowUpFor(log, n, count);
      await act(() => hook.result.current.handleFollowUp(`undo #${n}`));
    } else if (kind === 'skip' || kind === 'include') {
      const n = pick(ordinals);
      // Half the skips are clicks on a photo not yet skipped; the rest are typed.
      if (kind === 'skip' && !skippedNow(n) && rand() < 0.5) {
        trace.push(`click skip #${n}`);
        act(() => hook.result.current.toggleSkipTile(view().tiles[n - 1]!.id));
      } else {
        trace.push(`${kind} #${n}`);
        await act(() => hook.result.current.handleFollowUp(`${kind} #${n}`));
      }
    } else if (kind === 'retry') {
      const eligible = view().tiles.filter(tile => tile.status === 'error' && tile.prepRetry && !tile.skipped);
      if (eligible.length === 0) continue;
      const tile = pick(eligible);
      const stopped = tile.note === COPY.noteStoppedDraft;
      const during = rand() < 0.7;
      trace.push(`retry #${tile.ordinal}${during ? ' (message sent while it retries)' : ''}`);
      reached.retries += 1;
      if (stopped) reached.stoppedPhotosRetried += 1;
      const read = during ? gate() : null;
      if (read) reads.set(tile.id.replace('photo-', 'tile-'), read.opened);
      const callsBefore = storage.calls.get(tile.id.replace('photo-', 'tile-')) ?? 0;
      act(() => { expect(hook.result.current.retryTile(tile.id), fail('Retry refused')).toBe(true); });
      if (read) {
        await waitFor(() => expect(storage.calls.get(tile.id.replace('photo-', 'tile-'))).toBe(callsBefore + 1));
        await sendRefused(anyMessage());
        reached.refusedWhileRetrying += 1;
        if (rand() < 0.5) await clickRefused(pick(ordinals));
        reads.delete(tile.id.replace('photo-', 'tile-'));
        read.open();
      }
      await waitFor(() => expect(view().tiles[tile.ordinal - 1]!.status).toBe('ready'));
    } else if (kind === 'busy') {
      const w = words();
      trace.push(`${w.text} + while it renders: a message, maybe a skip click`);
      w.apply();
      const run = await startHeld(w.text);
      if (run.held) {
        await sendRefused(anyMessage());
        reached.refusedWhileRendering += 1;
        if (rand() < 0.7) {
          await clickRefused(pick(ordinals));
          reached.clickWhileRendering += 1;
        }
      }
      await run.release();
    } else if (kind === 'stop' || kind === 'close' || kind === 'new' || kind === 'scope' || kind === 'reuse') {
      const w = words();
      trace.push(`${w.text} + while it renders: ${kind}`);
      // Every one of these keeps the running words on the log, or replaces the log with a new set's.
      w.apply();
      const run = await startHeld(w.text);
      if (kind === 'stop') {
        act(() => hook.result.current.stop());
        if (run.held) reached.stopWhileRendering += 1;
        await run.release();
      } else if (kind === 'close') {
        act(() => hook.result.current.close());
        if (run.held) reached.closeWhileRendering += 1;
        await run.release();
        expect(view().open, fail('a closed set reopened')).toBe(false);
        await act(() => hook.result.current.startSetDraft(brighter(count)));
        newSet();
      } else if (kind === 'new') {
        await act(() => hook.result.current.startSetDraft(brighter(count)));
        if (run.held) reached.newWhileRendering += 1;
        await run.release();
        newSet();
      } else if (kind === 'scope' && run.held) {
        // Round 15: a scope change is a set change like any other, refused while the words render (refuseWhileBusy).
        const before = tilesSnapshot();
        act(() => hook.result.current.changeScope('selection'));
        expect(tilesSnapshot(), fail('scope change while rendering')).toBe(before);
        expect(view().scope, fail('scope change while rendering')).not.toBe('selection');
        reached.scopeWhileRendering += 1;
        await run.release();
      } else if (kind === 'scope') {
        rememberProjectPhotoSelection('project', ordinals.map(n => `photo-${n}`));
        const readsBefore = ordinals.map(n => storage.calls.get(`tile-${n}`) ?? 0);
        act(() => hook.result.current.changeScope('selection'));
        await waitFor(() => {
          expect(ordinals.every((n, k) => (storage.calls.get(`tile-${n}`) ?? 0) > readsBefore[k]!)).toBe(true);
          expect(view().preparing).toBe(false);
        });
        rememberProjectPhotoSelection('project', []);
        if (run.held) reached.scopeWhileRendering += 1;
        await run.release();
        newSet();
      } else {
        const refused: string[] = [];
        await act(() => hook.result.current.startSetDraft(request('apply the same edit to all the photos', count), undefined, text => { refused.push(text); }));
        expect(refused, fail('refused reuse')).toEqual([COPY.noReusableEdit]);
        if (run.held) reached.reuseWhileRendering += 1;
        await run.release();
      }
    } else if (kind === 'newRead') {
      // A second new set while the first still reads: the first never shows, the second commits.
      trace.push('new set, another new set during its thumbnail read');
      const prep = await startHeldRead();
      let second!: Promise<void>;
      act(() => { second = hook.result.current.startSetDraft(brighter(count)); });
      await prep.release();
      await act(() => second);
      reached.newDuringRead += 1;
      newSet();
      expect(view().open, fail('the second new set did not show')).toBe(true);
    } else if (kind === 'stopWarm' || kind === 'closeWarm' || kind === 'newWarm') {
      // Stop, close or a new set while a background set's tiles show preparing and its cutout runtime warms up.
      trace.push(`background set, ${kind.replace('Warm', '')} during its warm-up`);
      const prep = await startHeldWarm();
      if (kind === 'stopWarm') {
        act(() => hook.result.current.stop());
        await prep.release();
        reached.stopDuringWarmUp += 1;
        expect(view().tiles.every(tile => tile.status === 'error' && tile.prepRetry), fail('photos Stop left during the warm-up offer Retry')).toBe(true);
        await probeShownRetries(kind);
      } else if (kind === 'closeWarm') {
        act(() => hook.result.current.close());
        await prep.release();
        reached.closeDuringWarmUp += 1;
        expect(view().open, fail('a set closed during its warm-up reopened')).toBe(false);
      } else {
        let next!: Promise<void>;
        act(() => { next = hook.result.current.startSetDraft(brighter(count)); });
        await prep.release();
        await act(() => next);
        reached.newDuringWarmUp += 1;
      }
      // The sequence goes on with a brighter set, as the oracle is.
      if (kind !== 'newWarm') await act(() => hook.result.current.startSetDraft(brighter(count)));
      newSet();
    } else if (kind === 'stopRender') {
      // Stop while the set run renders photo #n's first draft (its sample already taken): #n and the photos after it
      // offer Retry, and every Retry shown prepares its photo.
      // Only a photo's first read fails, and the opening set has read every photo: each photo before #n renders.
      const n = 1 + Math.floor(renderRand() * count);
      trace.push(`new set, Stop while #${n}'s draft renders`);
      const draft = gate();
      renders.drafts = 0;
      renders.draftAt = n;
      renders.draftHold = draft.opened;
      let preparation!: Promise<void>;
      act(() => { preparation = hook.result.current.startSetDraft(brighter(count)); });
      await waitFor(() => expect(renders.drafts >= renders.draftAt || !view().preparing).toBe(true));
      const heldRender = renders.drafts >= renders.draftAt;
      act(() => hook.result.current.stop());
      renders.draftHold = null;
      draft.open();
      await act(() => preparation);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      newSet();
      if (heldRender) {
        reached.stopDuringRender += 1;
        expect(view().tiles.slice(n - 1).every(tile => tile.status === 'error' && tile.prepRetry), fail('photos from the stopped render on offer Retry')).toBe(true);
      }
      await probeShownRetries(kind);
    } else if (kind === 'stopRead' || kind === 'closeRead') {
      trace.push(kind === 'stopRead' ? 'new set, Stop during its thumbnail read' : 'new set, close during its thumbnail read');
      const before = tilesSnapshot();
      const prep = await startHeldRead();
      act(() => (kind === 'stopRead' ? hook.result.current.stop() : hook.result.current.close()));
      await prep.release();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      if (kind === 'stopRead') {
        // The new set never showed; the old set stays, unlocked, its log unchanged, and its Retry still runs.
        reached.stopDuringRead += 1;
        expect(view().open, fail('Stop during the read closed the set')).toBe(true);
        expect(tilesSnapshot(), fail('Stop during the read changed the old tiles')).toBe(before);
        if (rand() < 0.5) await probeShownRetries(kind);
      } else {
        reached.closeDuringRead += 1;
        expect(view().open, fail('a set closed during its read reopened')).toBe(false);
        await act(() => hook.result.current.startSetDraft(brighter(count)));
        newSet();
      }
    } else {
      // Stop while the set run analyses a photo: the photos it had not reached offer Retry.
      const n = pick(ordinals);
      const id = `tile-${n}`;
      trace.push(`new set, Stop while #${n} is read`);
      const read = gate();
      reads.set(id, read.opened);
      const callsBefore = storage.calls.get(id) ?? 0;
      let preparation!: Promise<void>;
      act(() => { preparation = hook.result.current.startSetDraft(brighter(count)); });
      await waitFor(() => expect(storage.calls.get(id)).toBe(callsBefore + 1));
      act(() => hook.result.current.stop());
      reads.delete(id);
      read.open();
      await act(() => preparation);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      reached.stopDuringAnalysis += 1;
      newSet();
      expect(view().tiles.slice(n - 1).every(tile => tile.status === 'error' && tile.note === COPY.noteStoppedDraft), fail('unreached photos')).toBe(true);
    }
    checkSettled(trace.at(-1)!);
  }
  const tiles = view().tiles;
  hook.unmount();
  return { count, log, tiles, trace };
}

it.each(SEEDS)('property (seed %i): one change at a time; Stop and close at random points; every ready photo shows exactly its words', async seed => {
  const run = await runProperty(seed);
  const expectedWords = new Map(Array.from({ length: run.count }, (_, i) => [i + 1, wordsFor(i + 1, run.log)] as const));
  const oracle = await runOracle(run.count, expectedWords);
  const want = oracle.result.current.view.tiles.map(tile => [tile.warmthScore, tile.brightnessScore]);
  oracle.unmount();
  let compared = 0;
  for (const tile of run.tiles) {
    if (tile.status !== 'ready' || tile.skipped) continue;
    compared += 1;
    expect([tile.warmthScore, tile.brightnessScore], `#${tile.ordinal} :: ${run.trace.join(' / ')}`).toEqual(want[tile.ordinal - 1]);
  }
  // A set may end with every photo skipped or offering Retry; count how often the check compared something.
  if (compared > 0) reached.compared += 1;
}, 60_000);

it('the property sequences refused messages while words rendered and while a Retry ran', () => {
  console.info(`refused while rendering: ${reached.refusedWhileRendering}, while retrying: ${reached.refusedWhileRetrying}, refused clicks while rendering: ${reached.clickWhileRendering}`);
  expect(reached.refusedWhileRendering).toBeGreaterThanOrEqual(5);
  expect(reached.refusedWhileRetrying).toBeGreaterThanOrEqual(3);
  expect(reached.clickWhileRendering).toBeGreaterThanOrEqual(2);
});

it('the property sequences hit Stop and close while words rendered, during a new set\'s read and during analysis', () => {
  console.info(`stop/close/new/scope/reuse while rendering: ${reached.stopWhileRendering}/${reached.closeWhileRendering}/${reached.newWhileRendering}/${reached.scopeWhileRendering}/${reached.reuseWhileRendering}; stop/close/new during read: ${reached.stopDuringRead}/${reached.closeDuringRead}/${reached.newDuringRead}; stop/close/new during warm-up: ${reached.stopDuringWarmUp}/${reached.closeDuringWarmUp}/${reached.newDuringWarmUp}; shown Retries probed: ${reached.shownRetriesProbed}; stop during analysis: ${reached.stopDuringAnalysis}; stop during a draft render: ${reached.stopDuringRender}`);
  for (const key of ['stopWhileRendering', 'closeWhileRendering', 'newWhileRendering', 'scopeWhileRendering', 'reuseWhileRendering',
    'stopDuringRead', 'closeDuringRead', 'newDuringRead', 'stopDuringWarmUp', 'closeDuringWarmUp', 'newDuringWarmUp', 'shownRetriesProbed',
    'stopDuringAnalysis', 'stopDuringRender'] as const) {
    expect(reached[key], key).toBeGreaterThanOrEqual(2);
  }
});

it('the property sequences retried photos, stopped ones included, said "undo that", and ran sets whose every photo failed', () => {
  console.info(`retries: ${reached.retries} (stopped photos: ${reached.stoppedPhotosRetried}), "undo that": ${reached.undoThat}, all-failed sets: ${reached.allFailedSets}`);
  expect(reached.retries).toBeGreaterThanOrEqual(8);
  expect(reached.stoppedPhotosRetried).toBeGreaterThanOrEqual(2);
  expect(reached.undoThat).toBeGreaterThanOrEqual(3);
  expect(reached.allFailedSets).toBeGreaterThanOrEqual(4);
  expect(reached.compared).toBeGreaterThanOrEqual(24);
});
