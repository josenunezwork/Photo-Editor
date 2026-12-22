// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAskSetController } from './useAskSetController';

// Round 16 (orchestrator ruling 2 on post-check r16 findings 2 and 3, and Sonnet review 2 finding 1): one settled set
// judgement. The set's sharpness median and tone target are stored on the set by its generation, never on a context
// object, so a Retry's context copy reads them. A Stop before the settle pass, tone set or not: the first Retry
// settles the median from every photo it can measure (read only) and judges every ready photo once (isBlurry only).
// The oracle: Stop at any point, Retry every photo, and the blur flags and tone equal the never-stopped run.

const ops = vi.hoisted(() => ({
  failAnalyze: null as null | ((rgba0: number) => boolean),
  failRender: null as null | ((rgba0: number) => boolean),
  sharpness: null as null | ((rgba0: number) => number),
}));
vi.mock('@/ui/canvas/agent/partner/askSetWorkerOps', async importOriginal => {
  const real = await importOriginal<typeof import('@/ui/canvas/agent/partner/askSetWorkerOps')>();
  return {
    ...real,
    analyzeSetTileInWorker: async (payload: Parameters<typeof real.analyzeSetTileInWorker>[0]) => {
      if (ops.failAnalyze?.(payload.rgba[0]!)) throw new Error('worker analyse failed');
      const analyzed = await real.analyzeSetTileInWorker(payload);
      return ops.sharpness ? { ...analyzed, sharpnessScore: ops.sharpness(payload.rgba[CENTRE]!) } : analyzed;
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

const segmentation = vi.hoisted(() => ({
  face: null as null,
  cutout: null as null | (() => unknown),
}));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async (_source: unknown, _signal: unknown, _inference: unknown,
    options: { onFaceGrid?: (face: null) => void }) => {
    options.onFaceGrid?.(segmentation.face);
    return segmentation.cutout?.() ?? null;
  },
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
  segmentation.face = null;
  segmentation.cutout = null;
  ops.failAnalyze = null;
  ops.failRender = null;
  ops.sharpness = null;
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

/** The red byte of the photo's centre pixel: the product's level, cut out or not. */
const CENTRE = (10 * 20 + 10) * 4;
const request = (words: string, count: number) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: count })!;
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;
async function retryAndLand(hook: Hook, index: number) {
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
}
const view = (hook: Hook) => hook.result.current.view;
/** Every field of every tile, for "nothing but the retried photo changed". */
const snapshot = (hook: Hook) => view(hook).tiles.map(tile => JSON.stringify(tile));

/** A set stopped while its run reads photo `at` (0-based); in a tone set every photo then shows Retry. */
async function stoppedToneSet(words: string, levels: readonly number[], at = 0) {
  setPhotoCount(levels.length);
  const held = gate();
  storage.composite = async (id, call) => {
    const value = levels[Number(id.slice(5)) - 1]!;
    if (id === `tile-${at + 1}` && call === 1) await held.opened;
    return opaqueOf(value);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request(words, levels.length)); });
  await waitFor(() => expect(storage.calls.get(`tile-${at + 1}`)).toBe(1));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => prep);
  if (!words.includes('brighter')) expect(view(hook).tiles.map(tile => [tile.status, tile.prepRetry])).toEqual(levels.map(() => ['error', true]));
  return hook;
}

/** Photo 1 (level 110) is soft against the set: 30 is under 0.18 × 200 and under 34. The others read 200. */
const softFirst = (rgba0: number) => (rgba0 === 110 ? 30 : 200);

/** What the oracle compares: the blur flag and the tone each photo ends with. */
const judged = (hook: Hook) => view(hook).tiles.map(tile => ({
  id: tile.id, status: tile.status, isBlurry: tile.isBlurry, toneOutcome: tile.toneOutcome ?? null,
  brightnessScore: tile.brightnessScore, warmthScore: tile.warmthScore, note: tile.note,
}));

interface OracleSet {
  readonly name: string; readonly words: string; readonly levels: readonly number[]; readonly titles?: readonly string[];
  /** Products cut out from a transparent surround (source alpha), so tone is matched per product group. */
  readonly cutouts?: boolean;
}
/** A product of the given level on a transparent surround. */
function cutoutProductOf(value: number) {
  const rgba = new Uint8Array(20 * 20 * 4);
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 20; x += 1) {
    const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
    rgba.set(inside ? [value, value - 8, value - 16, 255] : [236, 236, 238, 0], (y * 20 + x) * 4);
  }
  return rgba;
}
const photoOf = (set: OracleSet, id: string) => {
  const level = set.levels[Number(id.slice(5)) - 1]!;
  return set.cutouts ? cutoutProductOf(level) : opaqueOf(level);
};
const ORACLE_SETS: readonly OracleSet[] = [
  { name: 'tone set', words: 'make them all match each other', levels: [110, 135, 161] },
  { name: 'non-tone set', words: 'make every photo brighter', levels: [110, 135, 161] },
  { name: 'product-group set', words: 'put them on white and match the tones', levels: [110, 135, 161, 180, 120],
    titles: ['mug_1', 'mug_2', 'cup_1', 'cup_2', 'mug_3'], cutouts: true },
];

async function neverStopped(set: OracleSet) {
  setPhotoCount(set.levels.length, set.titles);
  storage.composite = id => photoOf(set, id);
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request(set.words, set.levels.length)));
  const want = judged(hook);
  hook.unmount();
  storage.calls.clear();
  return want;
}

/** Stop while photo `at` (0-based) has its first read held, then Retry every photo that shows Retry, in order. */
async function stoppedThenRetried(set: OracleSet, at: number) {
  setPhotoCount(set.levels.length, set.titles);
  const held = gate();
  storage.composite = async (id, call) => {
    if (id === `tile-${at + 1}` && call === 1) await held.opened;
    return photoOf(set, id);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request(set.words, set.levels.length)); });
  await waitFor(() => expect(storage.calls.get(`tile-${at + 1}`)).toBe(1));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => prep);
  const retried: number[] = [];
  for (let index = 0; index < set.levels.length; index += 1) {
    if (view(hook).tiles[index]!.status !== 'error') continue;
    retried.push(index);
    await retryAndLand(hook, index);
  }
  const got = judged(hook);
  hook.unmount();
  storage.calls.clear();
  return { got, retried };
}

for (const set of ORACLE_SETS) {
  it(`r16 oracle (${set.name}): Stop at any photo, Retry every photo, and the blur flags and tone equal the never-stopped run`, async () => {
    ops.sharpness = softFirst;
    const want = await neverStopped(set);
    // The control flags photo 1 as soft against the set: the oracle has a blur verdict to reproduce.
    expect(want.map(tile => tile.isBlurry)).toEqual(set.levels.map((_, index) => index === 0));
    if (set.cutouts) expect(want.some(tile => tile.toneOutcome?.matchedGroup)).toBe(true);
    for (let at = 0; at < set.levels.length; at += 1) {
      const { got, retried } = await stoppedThenRetried(set, at);
      expect(retried.length, `stopped at #${at + 1}`).toBeGreaterThan(0);
      expect(got, `stopped at #${at + 1}`).toEqual(want);
    }
  });
}

it('r16 (Sonnet review 2 #1): the first Retry\'s settle judges only ready photos; a photo still showing Retry keeps its flags', async () => {
  ops.sharpness = softFirst;
  // Stopped while the run reads #3: #1 and #2 were drafted (their sharpness is read) and now show Retry.
  const hook = await stoppedToneSet('make them all match each other', [110, 135, 161], 2);
  const before = snapshot(hook);
  await retryAndLand(hook, 2);
  const after = snapshot(hook);
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  // Photo 1 is judged when its own Retry lands, against the median the first Retry settled.
  await retryAndLand(hook, 0);
  expect(view(hook).tiles.map(tile => tile.isBlurry)).toEqual([true, false, false]);
});

it('r16 (post-check finding 2): a Retry\'s context copy reads the settled median; photo 1 retried first is judged against the set', async () => {
  ops.sharpness = softFirst;
  const hook = await stoppedToneSet('make them all match each other', [110, 135, 161]);
  await retryAndLand(hook, 0);
  expect(view(hook).tiles[0]!.isBlurry).toBe(true);
});

it('r16 (post-check finding 3): a non-tone set stopped before its settle settles the median on its first Retry', async () => {
  ops.sharpness = softFirst;
  const hook = await stoppedToneSet('make every photo brighter', [110, 135, 161]);
  await retryAndLand(hook, 0);
  expect(view(hook).tiles[0]!.isBlurry).toBe(true);
});
