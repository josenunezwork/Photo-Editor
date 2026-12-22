// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { hostAskSetGrid } from '@/ui/projects/askSetGridBridge';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { ASK_SET_COPY } from './askSetCopy';
import { useAskSetController } from './useAskSetController';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

/** Per-photo stored pixels; a test can throw or hold a read. */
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

const project: LibraryProject = {
  id: 'project',
  name: 'Photos',
  createdAt: 1,
  updatedAt: 1,
  documents: Array.from({ length: 2 }, (_, i) => ({
    id: `photo-${i + 1}`,
    title: `Photo ${i + 1}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` },
  })),
};

beforeEach(() => {
  storage.composite = null;
  storage.calls.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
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

const brighter = () => readAskSetRequest('make every photo brighter', { hasOpenDocument: false, availableSetCount: 2 })!;
const pixelsOf = (value: number) => new Uint8Array(1600).fill(value);

function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

it('offers Retry for a photo this device could not prepare, and Retry prepares only that photo', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(id === 'tile-2' ? 90 : 200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));

  const [first, failed] = result.current.view.tiles;
  expect(first).toMatchObject({ status: 'ready' });
  expect(first!.afterUrl).toBeTruthy();
  expect(failed).toMatchObject({ status: 'error', prepRetry: true, note: ASK_SET_COPY.previewFailed });
  expect(failed!.engineRetry).toBeFalsy();
  const firstAfter = first!.afterUrl;

  let accepted = false;
  act(() => { accepted = result.current.retryTile(failed!.id); });
  expect(accepted).toBe(true);
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', prepRetry: false }));
  expect(result.current.view.tiles[1]!.afterUrl).toBeTruthy();
  expect(result.current.view.tiles[1]!.note).not.toBe(ASK_SET_COPY.previewFailed);
  expect(result.current.view.tiles[0]!.afterUrl).toBe(firstAfter);
  expect(storage.calls.get('tile-2')).toBe(2);
  expect(storage.calls.get('tile-1')).toBe(1);

  // A ready photo is not an error to retry.
  act(() => { accepted = result.current.retryTile(failed!.id); });
  expect(accepted).toBe(false);
});

it('a failed retry shows the error and Retry again', async () => {
  storage.composite = (id) => {
    if (id === 'tile-2') throw new Error('read failed');
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({
    status: 'error', prepRetry: true, note: ASK_SET_COPY.previewFailed,
  }));
});

it('refuses a preparation Retry while the set is still preparing', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-1' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 1) await hold.opened;
    return pixelsOf(180);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  let running!: Promise<void>;
  act(() => { running = result.current.startSetDraft(brighter()); });
  await waitFor(() => expect(result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true }));
  expect(result.current.view.preparing).toBe(true);
  let accepted = true;
  act(() => { accepted = result.current.retryTile(result.current.view.tiles[0]!.id); });
  expect(accepted).toBe(false);
  expect(result.current.view.tiles[0]).toMatchObject({ status: 'error', prepRetry: true });

  hold.open();
  await act(() => running);
  expect(result.current.view.preparing).toBe(false);
  act(() => { accepted = result.current.retryTile(result.current.view.tiles[0]!.id); });
  expect(accepted).toBe(true);
  await waitFor(() => expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready' }));
});

it('a fresh set draft during a retry leaves no stale patch from the retry', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) {
      await hold.opened;
      return pixelsOf(30);
    }
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'preparing' });

  // A new request rebuilds the set while the retry still waits on its read.
  await act(() => result.current.startSetDraft(brighter()));
  expect(storage.calls.get('tile-2')).toBe(3);
  const fresh = result.current.view.tiles[1]!;
  expect(fresh).toMatchObject({ status: 'ready' });
  expect(fresh.afterUrl).toBeTruthy();

  await act(async () => {
    hold.open();
    await new Promise(resolve => setTimeout(resolve, 20));
  });
  expect(result.current.view.tiles[1]!.afterUrl).toBe(fresh.afterUrl);
  expect(result.current.view.tiles[1]!.beforeUrl).toBe(fresh.beforeUrl);
  expect(result.current.view.tiles[1]!.status).toBe('ready');
});

it('Retry still prepares the photo after Stop', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });

  // Stop is the header button during Keep All or an engine run; it must not strand a finished set's Retry.
  act(() => result.current.stop());
  let accepted = false;
  act(() => { accepted = result.current.retryTile(result.current.view.tiles[1]!.id); });
  expect(accepted).toBe(true);
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', prepRetry: false }));
  expect(storage.calls.get('tile-2')).toBe(2);
});

it('Stop during a Retry puts the photo back to its error with Retry', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) await hold.opened;
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'preparing' });

  act(() => result.current.stop());
  await act(async () => {
    hold.open();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  expect(result.current.view.tiles[1]).toMatchObject({
    status: 'error', prepRetry: true, checked: false, note: ASK_SET_COPY.previewFailed,
  });

  // And the restored Retry works.
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(storage.calls.get('tile-2')).toBe(3);
});

it('round 11: a skip, clicked or typed, is refused while a Retry runs; once it lands the skip applies', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) await hold.opened;
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  let accepted = 0;
  await act(async () => { expect(await result.current.handleFollowUp('skip #2', () => { accepted += 1; })).toBe(true); });
  expect(accepted).toBe(0);
  act(() => result.current.toggleSkipTile('photo-2'));
  expect(result.current.view.tiles[1]!.skipped).toBe(false);

  await act(async () => {
    hold.open();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', skipped: false });
  act(() => result.current.toggleSkipTile('photo-2'));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', skipped: true, checked: false });
});

it('a retried photo gets the same blur check as the rest of the set', async () => {
  // Flat pixels have no detail, so every photo here reads as blurry.
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  expect(result.current.view.tiles[0]!.isBlurry).toBe(true);
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[1]!.isBlurry).toBe(true);

  await act(() => result.current.handleFollowUp('skip the blurry ones'));
  expect(result.current.view.tiles[0]).toMatchObject({ skipped: true });
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: true });
});

it('a retried photo comes out with the whole-set words given while it was in error', async () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(150);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  await act(() => result.current.handleFollowUp('make them all warmer'));
  const t1 = result.current.view.tiles[0]!;
  expect(t1.warmthScore).toBeGreaterThan(0);

  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  const t2 = result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(t1.warmthScore);
  expect(t2.brightnessScore).toBe(t1.brightnessScore);
});

it('whole-set words sent while a photo retries are refused; the retried photo matches its siblings and takes them when sent again', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) await hold.opened;
    return pixelsOf(150);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  await act(() => result.current.handleFollowUp('make them all warmer'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);

  hold.open();
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[1]!.warmthScore).toBe(0);
  await act(() => result.current.handleFollowUp('make them all warmer'));
  const t1 = result.current.view.tiles[0]!;
  expect(t1.warmthScore).toBeGreaterThan(0);
  expect(result.current.view.tiles[1]!.warmthScore).toBe(t1.warmthScore);
});

it('Stop during a Retry puts the photo back to its error at once, while its read is still running', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) {
      await hold.opened;
      return pixelsOf(30);
    }
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));

  // The held read is NOT released: Stop alone must clear the spinner.
  act(() => result.current.stop());
  expect(result.current.view.tiles[1]).toMatchObject({
    status: 'error', prepRetry: true, checked: false, note: ASK_SET_COPY.previewFailed,
  });

  // Retry is accepted again at once and drafts the photo.
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(storage.calls.get('tile-2')).toBe(3);
  const landed = result.current.view.tiles[1]!;

  // The stopped Retry's late read changes nothing.
  await act(async () => {
    hold.open();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', afterUrl: landed.afterUrl, note: landed.note });
});

it('round 11: a skip clicked during a Retry that then fails is refused; the photo shows its error with Retry', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) {
      await hold.opened;
      throw new Error('read failed again');
    }
    return pixelsOf(200);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  act(() => result.current.toggleSkipTile('photo-2'));
  expect(result.current.view.tiles[1]).toMatchObject({ skipped: false });

  await act(async () => {
    hold.open();
    await new Promise(resolve => setTimeout(resolve, 30));
  });
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', skipped: false, checked: false, prepRetry: true });
});

const failSecondFirstRead = () => {
  storage.composite = (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    return pixelsOf(150);
  };
};

it('a retried photo does not take whole-set words the person undid before the Retry', async () => {
  failSecondFirstRead();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  expect(result.current.view.tiles[1]).toMatchObject({ status: 'error', prepRetry: true });
  await act(() => result.current.handleFollowUp('make them all warmer'));
  expect(result.current.view.tiles[0]!.warmthScore).toBeGreaterThan(0);
  await act(() => result.current.handleFollowUp('undo that'));
  const undone = result.current.view.tiles[0]!;
  expect(undone.warmthScore).toBe(0);

  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  const t2 = result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(undone.warmthScore);
  expect(t2.brightnessScore).toBe(undone.brightnessScore);
});

it('an Undo sent while a photo retries is refused; sent after it lands, it takes the words back from both photos', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) throw new Error('read failed');
    if (id === 'tile-2' && call === 2) await hold.opened;
    return pixelsOf(150);
  };
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make them all warmer'));
  const warm = result.current.view.tiles[0]!.warmthScore;
  expect(warm).toBeGreaterThan(0);
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(storage.calls.get('tile-2')).toBe(2));
  await act(() => result.current.handleFollowUp('undo'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(warm);

  hold.open();
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  expect(result.current.view.tiles[1]!.warmthScore).toBe(warm);
  await act(() => result.current.handleFollowUp('undo'));
  expect(result.current.view.tiles.map(tile => tile.warmthScore)).toEqual([0, 0]);
});

it('a retried photo takes only the whole-set words still in effect: words, undo, new words', async () => {
  failSecondFirstRead();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make them all warmer'));
  await act(() => result.current.handleFollowUp('undo that'));
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  const beforeCooler = result.current.view.tiles[0]!.brightnessScore;
  await act(() => result.current.handleFollowUp('make them all darker'));
  const t1 = result.current.view.tiles[0]!;
  expect(t1.brightnessScore).not.toBe(beforeCooler);

  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  const t2 = result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(t1.warmthScore);
  expect(t2.brightnessScore).toBe(t1.brightnessScore);
});

it('words aimed at the failed photo alone stay on it through its Retry', async () => {
  failSecondFirstRead();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  await act(() => result.current.startSetDraft(brighter()));
  await act(() => result.current.handleFollowUp('make #2 warmer'));
  // Its sibling is untouched by words aimed at #2.
  expect(result.current.view.tiles[0]!.warmthScore).toBe(0);
  await act(() => result.current.handleFollowUp('make #1 warmer'));
  // Whole-set words and their undo do not take the photo's own words away.
  await act(() => result.current.handleFollowUp('make them all darker'));
  await act(() => result.current.handleFollowUp('undo that'));
  const t1 = result.current.view.tiles[0]!;
  expect(t1.warmthScore).toBeGreaterThan(0);

  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready' }));
  const t2 = result.current.view.tiles[1]!;
  expect(t2.warmthScore).toBe(t1.warmthScore);
  expect(t2.brightnessScore).toBe(t1.brightnessScore);
});

it('Stop part-way leaves the drafts on the grid, says how many photos have Try Again, and Try Again drafts one', async () => {
  const hold = gate();
  storage.composite = async (id, call) => {
    if (id === 'tile-2' && call === 1) await hold.opened;
    return pixelsOf(200);
  };
  const release = hostAskSetGrid('project');
  const reply = vi.fn();
  const { result } = renderHook(() => useAskSetController({ actions: null }));
  let run: Promise<unknown> = Promise.resolve();
  act(() => { run = Promise.resolve(result.current.startSetDraft(brighter(), undefined, reply)); });
  await waitFor(() => expect(result.current.view.tiles[0]).toMatchObject({ status: 'ready' }));
  const first = result.current.view.tiles[0]!.afterUrl;
  const left = result.current.view.tiles.length - 1;
  act(() => result.current.stop());
  expect(reply.mock.lastCall![0]).toBe(ASK_SET_GRID_COPY.stoppedLine(1, left));
  await act(async () => { hold.open(); await run; });
  expect(result.current.view.tiles[0]!.afterUrl).toBe(first);
  expect(result.current.view.tiles[1]).toMatchObject({ prepRetry: true, afterUrl: null });
  act(() => { expect(result.current.retryTile(result.current.view.tiles[1]!.id)).toBe(true); });
  await waitFor(() => expect(result.current.view.tiles[1]).toMatchObject({ status: 'ready', prepRetry: false }));
  expect(result.current.view.tiles[0]!.afterUrl).toBe(first);
  release();
});
