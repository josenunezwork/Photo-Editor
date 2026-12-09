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
import { useAskSetController } from './useAskSetController';

// Held-promise interleavings of a preparation Retry with whole-set words and their Undo. The set's word record
// must change before anything awaits, and Undo must reach every photo that holds the words.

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

const brighter = (count = 2) => readAskSetRequest('make every photo brighter', { hasOpenDocument: false, availableSetCount: count })!;
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

/** The first read of each named photo fails; every other read returns flat pixels. `held` reads wait on a gate. */
function failFirstReads(ids: readonly string[], held?: { id: string; call: number; gate: Promise<void> }) {
  storage.composite = async (id, call) => {
    if (ids.includes(id) && call === 1) throw new Error('read failed');
    if (held && id === held.id && call === held.call) await held.gate;
    return pixelsOf(150);
  };
}

/**
 * Holds every follow-up render (commitTileDraftChange renders with no signal; a Retry's renders carry one) while
 * `hold` is set. `held` counts the renders that reached the hold.
 */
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

it('a Retry clicked while whole-set words render lands with them, and "undo that" then reaches it too', async () => {
  const read = gate();
  failFirstReads(['tile-2'], { id: 'tile-2', call: 2, gate: read.opened });
  const renders = holdFollowUpRenders();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));

  // The words' sibling render is held; the Retry is clicked (a click is not a message) and lands inside that window.
  const siblingRender = gate();
  renders.hold = siblingRender.opened;
  let words!: Promise<boolean>;
  act(() => { words = result.current.handleFollowUp('make them all warmer'); });
  await waitFor(() => expect(renders.held).toBe(1));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  read.open();
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  renders.hold = null;
  siblingRender.open();
  await act(() => words);

  const [t1, t2] = result.current.view.tiles;
  expect(t1!.warmthScore).toBeGreaterThan(0);
  expect(t2!.warmthScore).toBe(t1!.warmthScore);
  expect(t2!.brightnessScore).toBe(t1!.brightnessScore);

  await act(() => result.current.handleFollowUp('undo that'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[1]!.warmthScore).toBe(0);
});

it('an Undo of whole-set words reaches a Retry clicked and landing while the Undo renders', async () => {
  const read = gate();
  failFirstReads(['tile-2'], { id: 'tile-2', call: 2, gate: read.opened });
  const renders = holdFollowUpRenders();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make them all warmer'));
  expect(result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);

  const undoRender = gate();
  renders.hold = undoRender.opened;
  let undo!: Promise<boolean>;
  act(() => { undo = result.current.handleFollowUp('undo that'); });
  await waitFor(() => expect(renders.held).toBe(1));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  read.open();
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  renders.hold = null;
  undoRender.open();
  await act(() => undo);

  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[1]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[1]!.brightnessScore).toBe(result.current.view.tiles[0]!.brightnessScore);
});

it('"undo that" after a Retry landed with whole-set words takes them back from both photos', async () => {
  failFirstReads(['tile-2']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make them all warmer'));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[1]!.warmthScore).toBe(result.current.view.tiles[0]!.warmthScore);

  await act(() => result.current.handleFollowUp('undo that'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[1]!.warmthScore).toBe(0);
});

it('a plain "undo" after a Retry leaves both photos matching', async () => {
  failFirstReads(['tile-2']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make them all darker'));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  const darkened = result.current.view.tiles[0]!.brightnessScore;
  expect(result.current.view.tiles[1]!.brightnessScore).toBe(darkened);

  await act(() => result.current.handleFollowUp('undo'));
  const [t1, t2] = result.current.view.tiles;
  expect(t1!.brightnessScore).not.toBe(darkened);
  expect(t2!.brightnessScore).toBe(t1!.brightnessScore);
});

it('words, Retry, undo, then a second Retry of another failed photo: it gets no undone words', async () => {
  setPhotoCount(3);
  failFirstReads(['tile-2', 'tile-3']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter(3)));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  expect(result.current.view.tiles[2]).toMatchObject({ status: 'error', prepRetry: true });
  await act(() => result.current.handleFollowUp('make them all warmer'));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[1]!.warmthScore).toBeGreaterThan(0);

  await act(() => result.current.handleFollowUp('undo that'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[1]!.warmthScore).toBe(0);

  act(() => { expect(result.current.retryTile(result.current.view.tiles[2]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[2]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[2]!.warmthScore).toBe(0);
  expect(result.current.view.tiles[2]!.brightnessScore).toBe(result.current.view.tiles[0]!.brightnessScore);
});

it('a retried photo keeps the order its words were given: "undo #2" takes back the newest words', async () => {
  // Control: the same words on a photo that never failed.
  failFirstReads([]);
  const control = renderHook(() => useAskSetController({ actions: null }));
  await act(() => control.result.current.startSetDraft(brighter()));
  await act(() => control.result.current.handleFollowUp('make #2 warmer'));
  await act(() => control.result.current.handleFollowUp('make them all darker'));
  await act(() => control.result.current.handleFollowUp('undo #2'));
  const expected = control.result.current.view.tiles[1]!;
  control.unmount();
  expect(expected.warmthScore).toBeGreaterThan(0);

  storage.calls.clear();
  failFirstReads(['tile-2']);
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make #2 warmer'));
  await act(() => result.current.handleFollowUp('make them all darker'));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  await act(() => result.current.handleFollowUp('undo #2'));
  const t2 = result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(expected.warmthScore);
  expect(t2.brightnessScore).toBe(expected.brightnessScore);
  expect(t2.note).toBe(expected.note);
});
