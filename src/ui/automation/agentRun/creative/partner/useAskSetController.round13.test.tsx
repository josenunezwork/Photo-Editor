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
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { useAskSetController } from './useAskSetController';

// Round 13 (orchestrator post-check r13 + Sonnet review 2): the set's tone pool holds one sample per photo, whatever
// path measured it. The oracle is the run that was never stopped: Stop at any point, then Retry of every stopped
// photo, ends with each photo exactly as that run left it.

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...real,
    refsWithLibraryThumbnailDataUrls: async <T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> =>
      refs.map(ref => ({ ...ref, thumbnail: null })),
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

beforeEach(() => {
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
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

/** Where Stop lands in the run: photo 2's composite read, the nth render (3 first drafts, then the settle pass). */
type StopPoint = 'none' | 'read #2' | 'render 1' | 'render 2' | 'render 3' | 'settle';

/** Three photos with one tone target ('make them all match each other'), stopped at the given point. */
async function matchRun(levels: readonly number[], stopAt: StopPoint) {
  storage.calls.clear();
  useLibraryStore.setState({ projects: [makeProject(3)], hubProjectId: 'project' });
  const held = gate();
  const holdRender = stopAt === 'settle' ? 4 : stopAt.startsWith('render') ? Number(stopAt.slice(-1)) : 0;
  storage.composite = async (id, call) => {
    if (stopAt === 'read #2' && id === 'tile-2' && call === 1) await held.opened;
    return opaqueOf(levels[Number(id.slice(-1)) - 1]!);
  };
  let renders = 0;
  const realRender = askPreparationWorkerClient.renderSetTilePreview.bind(askPreparationWorkerClient);
  vi.spyOn(askPreparationWorkerClient, 'renderSetTilePreview').mockImplementation(async (payload, signal) => {
    renders += 1;
    if (renders === holdRender) await held.opened;
    return realRender(payload, signal);
  });
  const hook = renderHook(() => useAskSetController({ actions: null }));
  let run!: Promise<void>;
  act(() => { run = hook.result.current.startSetDraft(request('make them all match each other', 3)); });
  if (stopAt !== 'none') {
    if (stopAt === 'read #2') await waitFor(() => expect(storage.calls.get('tile-2')).toBe(1));
    else await waitFor(() => expect(renders).toBe(holdRender));
    act(() => hook.result.current.stop());
    held.open();
  }
  await act(() => run);
  return hook;
}

type Hook = Awaited<ReturnType<typeof matchRun>>;
const photoView = (hook: Hook) => hook.result.current.view.tiles.map(t =>
  [t.status, t.checked, t.note, Number(t.brightnessScore.toFixed(4)), t.isBlurry, Boolean(t.prepRetry)]);

/** Retries every photo that offers Retry, read live, in the given order, each until it lands. */
async function retryEveryStopped(hook: Hook, order: readonly number[]) {
  for (const index of order) {
    const tile = hook.result.current.view.tiles[index]!;
    if (tile.status !== 'error' || !tile.prepRetry) continue;
    act(() => { expect(hook.result.current.retryTile(tile.id)).toBe(true); });
    await waitFor(() => expect(hook.result.current.view.tiles[index]!.status).toBe('ready'));
  }
}

const LEVELS = [[110, 160, 120], [110, 135, 160]] as const;
const STOPS: readonly StopPoint[] = ['read #2', 'render 1', 'render 2', 'render 3', 'settle'];
const CASES = LEVELS.flatMap(levels => STOPS.flatMap(stop => [[levels, stop, [0, 1, 2]], [levels, stop, [2, 0, 1]]] as const));

it.each(CASES)('r13 defect 1: levels %j, Stop at %s, then Retry of every photo (order %j) ends as the never-stopped run', async (levels, stop, order) => {
  const control = await matchRun(levels, 'none');
  const expected = photoView(control);
  control.unmount();
  vi.restoreAllMocks();

  const stopped = await matchRun(levels, stop);
  expect(stopped.result.current.view.tiles.some(t => t.status === 'error' && t.prepRetry)).toBe(true);
  await retryEveryStopped(stopped, order);
  expect(photoView(stopped)).toEqual(expected);
});
