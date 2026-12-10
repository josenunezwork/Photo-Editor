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
import { useAskSetController } from './useAskSetController';

// Round 15 (orchestrator post-check r15 on 3460c5eba244, findings 1-5).
// 1, 2: the first Retry's tone settle measures (read only): it never patches a tile, skips skipped photos, and a
//       failed measure gives no sample.
// 3: a tone set whose every photo failed freezes nothing; the first Retry settles the target from what it can read.
// 4: a Retry that ends in a product choice replaces the tile's old draft.
// 5: a retried photo's note names its #N words, as a photo that never failed does.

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
const opaqueOf = (value: number) => Uint8Array.from({ length: 1600 }, (_, i) => (i % 4 === 3 ? 255 : value));

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;
type Hook = ReturnType<typeof renderHook<ReturnType<typeof useAskSetController>, unknown>>;
async function retryAndLand(hook: Hook, index: number) {
  act(() => { expect(hook.result.current.retryTile(hook.result.current.view.tiles[index]!.id)).toBe(true); });
  await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
}
/** A dark product on a plain light backdrop, and its alpha. */
function productOnPlainBackdrop() {
  const rgba = new Uint8Array(20 * 20 * 4);
  const alpha = new Uint8Array(20 * 20);
  for (let y = 0; y < 20; y += 1) {
    for (let x = 0; x < 20; x += 1) {
      const i = y * 20 + x;
      const inside = x >= 6 && x < 14 && y >= 5 && y < 15;
      alpha[i] = inside ? 255 : 0;
      rgba.set(inside ? [48, 40, 32, 255] : [236, 236, 238, 255], i * 4);
    }
  }
  return { rgba, alpha };
}


const view = (hook: Hook) => hook.result.current.view;
/** Every field of every tile, for "nothing but the retried photo changed". */
const snapshot = (hook: Hook) => view(hook).tiles.map(tile => JSON.stringify(tile));

/** A tone set stopped before its run read #1: every photo shows the stopped run's placeholder with Retry. */
async function stoppedToneSet(words: string, levels: readonly number[]) {
  setPhotoCount(levels.length);
  const held = gate();
  storage.composite = async (id, call) => {
    const value = levels[Number(id.slice(5)) - 1]!;
    if (id === 'tile-1' && call === 1) await held.opened;
    return opaqueOf(value);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request(words, levels.length)); });
  await waitFor(() => expect(storage.calls.get('tile-1')).toBe(1));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => prep);
  expect(view(hook).tiles.map(tile => [tile.status, tile.prepRetry])).toEqual(levels.map(() => ['error', true]));
  return hook;
}

it('r15 post 1: the settle pass never un-skips a skipped reference photo', async () => {
  setPhotoCount(3);
  const held = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-1' && call === 2) await held.opened;
    return opaqueOf(id === 'tile-1' ? 110 : id === 'tile-2' ? 135 : 160);
  };
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let prep!: Promise<void>;
  act(() => { prep = hook.result.current.startSetDraft(request('match all photos to the first photo and make them consistent', 3)); });
  await waitFor(() => expect(storage.calls.get('tile-1')).toBe(2));
  act(() => hook.result.current.stop());
  held.open();
  await act(() => prep);
  act(() => hook.result.current.toggleSkipTile('photo-1'));
  expect(view(hook).tiles[0]).toMatchObject({ skipped: true, note: 'Skipped' });
  await retryAndLand(hook, 1);
  expect(view(hook).tiles[0]).toMatchObject({ status: 'error', skipped: true, note: 'Skipped', prepRetry: true });
});

it('r15 post 2: a failed measure of a skipped photo leaves its note; a skipped photo is not measured', async () => {
  const hook = await stoppedToneSet('make them all match each other', [110, 135, 161]);
  act(() => hook.result.current.toggleSkipTile('photo-3'));
  ops.failAnalyze = value => value === 161;
  const reads = storage.calls.get('tile-3');
  await retryAndLand(hook, 0);
  expect(view(hook).tiles[2]).toMatchObject({ status: 'error', skipped: true, note: 'Skipped', prepRetry: true });
  expect(storage.calls.get('tile-3')).toBe(reads);
});

it('r15 post 1+2: the settle pass changes no tile but the retried one (measures stubbed to fail and succeed)', async () => {
  for (const failing of [false, true]) {
    const hook = await stoppedToneSet('make them all match each other', [110, 135, 161]);
    act(() => hook.result.current.toggleSkipTile('photo-3'));
    ops.failAnalyze = failing ? value => value === 135 : null;
    const before = snapshot(hook);
    await retryAndLand(hook, 0);
    const after = snapshot(hook);
    expect(after.slice(1), `measure ${failing ? 'failing' : 'succeeding'}`).toEqual(before.slice(1));
    expect(after[0]).not.toBe(before[0]);
    hook.unmount();
    ops.failAnalyze = null;
    storage.calls.clear();
  }
});

it('r15 post 3: a tone set whose every photo failed is matched on Retry as a set that never failed', async () => {
  setPhotoCount(3);
  const levels = [110, 135, 160];
  storage.composite = id => opaqueOf(levels[Number(id.slice(5)) - 1]!);
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(request('make them all match each other', 3)));
  const shape = (hook: Hook) => view(hook).tiles.map(tile => [tile.status, tile.note, Boolean(tile.noChange), tile.checked, Boolean(tile.afterUrl),
    tile.toneOutcome?.matched ?? null, tile.brightnessScore]);
  const want = shape(control);
  control.unmount();
  expect(want.some(row => row[5] === true)).toBe(true);

  ops.failAnalyze = () => true;
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('make them all match each other', 3)));
  expect(view(hook).tiles.map(tile => tile.status)).toEqual(['error', 'error', 'error']);
  ops.failAnalyze = null;
  for (const index of [0, 1, 2]) await retryAndLand(hook, index);
  expect(shape(hook)).toEqual(want);
});

it('r15 post 4: a Retry that ends in a product choice clears the old draft', async () => {
  setPhotoCount(2);
  const { rgba, alpha } = productOnPlainBackdrop();
  storage.composite = () => rgba.slice();
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(request('put every product on white', 2)));
  const choice = control.result.current.view.tiles[0]!;
  control.unmount();
  expect(choice).toMatchObject({ subjectReview: 'choose-product', afterUrl: null });

  segmentation.cutout = () => ({ alpha: alpha.slice(), seedAlpha: alpha.slice(), method: 'plain-background' as const });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  await act(() => hook.result.current.startSetDraft(request('put every product on white', 2)));
  const drafted = view(hook).tiles[0]!.afterUrl;
  expect(drafted).toBeTruthy();
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const failing = { on: true };
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (p, s) => failing.on ? null : realRender(p, s));
  await act(async () => { await hook.result.current.handleFollowUp('make #1 brighter'); });
  expect(view(hook).tiles[0]).toMatchObject({ status: 'error', prepRetry: true, afterUrl: drafted });
  failing.on = false;
  segmentation.cutout = null;
  await retryAndLand(hook, 0);
  const t = view(hook).tiles[0]!;
  expect([t.subjectReview, t.afterUrl, t.toneOutcome, Boolean(t.noChange), t.checked])
    .toEqual([choice.subjectReview, choice.afterUrl, choice.toneOutcome, Boolean(choice.noChange), choice.checked]);
});

it('r15 post 5: a retried photo\'s note names its #N words, as a photo that never failed', async () => {
  setPhotoCount(2);
  storage.composite = id => opaqueOf(id === 'tile-1' ? 120 : 150);
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  const run = async (fail: boolean) => {
    const state = { fail: false };
    const spy = vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (p, s) => state.fail ? null : realRender(p, s));
    const hook = renderHook(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(request('make every photo brighter', 2)));
    state.fail = fail;
    await act(async () => { await hook.result.current.handleFollowUp('make #1 warmer'); });
    state.fail = false;
    if (fail) {
      expect(view(hook).tiles[0]).toMatchObject({ status: 'error', prepRetry: true });
      await retryAndLand(hook, 0);
    }
    const t = view(hook).tiles[0]!;
    spy.mockRestore();
    hook.unmount();
    return [t.note, t.warmthScore];
  };
  const control = await run(false);
  expect(String(control[0])).toContain('·');
  expect(await run(true)).toEqual(control);
});
