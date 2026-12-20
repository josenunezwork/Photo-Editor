// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

const engineClient = vi.hoisted(() => ({ worker: null as GeneralImageWorkerPort | null }));
vi.mock('@/lib/automation/generalImage/client', async actual => {
  const mod = await actual<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...mod,
    createGeneralImageWorkerClient: (...args: Parameters<typeof mod.createGeneralImageWorkerClient>) =>
      engineClient.worker ?? mod.createGeneralImageWorkerClient(...args),
  };
});

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const storage = vi.hoisted(() => ({
  available: Infinity as number | null,
  materialize: vi.fn(),
  composite: null as null | ((id: string) => Uint8Array),
}));

vi.mock('@/ui/projects/saveProjectEdit', () => ({
  saveProjectEdit: vi.fn(async (_projectId: string, ref: LibraryDocumentRef) => {
    const previousTileId = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'head';
    const nextTileId = `${previousTileId}-kept-${Date.now()}`;
    return {
      ...ref,
      source: { kind: 'snapshot' as const, tileDocumentId: nextTileId, fidelity: 'editable' as const },
      versions: [
        ...(ref.versions ?? []),
        {
          id: `ver-${previousTileId}`,
          savedAt: Date.now(),
          tileDocumentId: previousTileId,
          estimatedBytes: 1024,
          revisionAtSave: 1,
          title: ref.title,
          width: ref.width,
          height: ref.height,
          layerCount: ref.layerCount,
        },
      ],
    };
  }),
}));

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => ({
      width: 20,
      height: 20,
      data: storage.composite?.(id) ?? new Uint8Array(20 * 20 * 4).fill(140),
    }),
    projectSnapshotStorageHeadroom: async () => storage.available,
    projectDocumentToFile: storage.materialize,
  }),
}));

function makeProject(count = 3, names?: readonly string[]): LibraryProject {
  return {
    id: 'project',
    name: 'Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: Array.from({ length: count }, (_, i) => ({
      id: `photo-${i + 1}`,
      title: names?.[i] ?? `Photo ${i + 1}.jpg`,
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i + 1}` },
    })),
  };
}

function compile(text: string, availableSetCount = 3) {
  const intent = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount });
  if (!intent) throw new Error(`Expected set request for: ${text}`);
  return intent;
}

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const initialWorkspace = useAgentWorkspaceStore.getState();
let urlCounter = 0;

beforeEach(() => {
  urlCounter = 0;
  engineClient.worker = null;
  storage.available = Infinity;
  storage.composite = null;
  storage.materialize.mockReset();
  generalImageSessionSetup.clear();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, hubAskTransientLeaseCount: 0 });
  useEditorStore.setState({ document: null, history: createHistoryState(), dirty: false, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  const project = makeProject(3);
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id, hubSection: 'projects' });
  rememberProjectPhotoSelection(project.id, []);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return `blob:preview-${++urlCounter}`; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
  useAgentWorkspaceStore.setState(initialWorkspace, true);
});

describe('closing with drafts: stale controller state left behind by close()', () => {
  // Defect: useAskSetController.ts:768-796 close() omits setIntent(null), bindingRef reset, setStorageNotice(null), setPreparedCount(0), etc. (unlike retire() at lines 387-446), leaving stale state and allowing changeScope() to resurrect a closed set.
  it.fails('clears intent, storageNotice, preparedCount, and prevents changeScope from resurrecting a closed set', async () => {
    storage.available = 0;
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    await act(() => result.current.keepAll());
    expect(result.current.view.storageNotice).toBe(COPY.storageBeforeKeep(0, 3));
    expect(result.current.view.preparedCount).toBe(3);

    act(() => result.current.close());

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.intent).toBeNull();
    expect(result.current.view.storageNotice).toBeNull();
    expect(result.current.view.preparedCount).toBe(0);

    // Calling changeScope on a closed set must not resurrect it.
    await act(async () => {
      result.current.changeScope('project');
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(result.current.view.open).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);
  });

  // Defect: useAskSetController.ts:768-796 close() never resets engineStarted, engineSpend, engineSpendUnavailable, engineAssignmentRef, or engineSpendSourceRef.
  it.fails('resets engineStarted and engineSpend when closing a set after an engine run', async () => {
    const doc = createBlankDocument(16, 16, 'Tab 1');
    useLibraryStore.setState({ projects: [], hubProjectId: null });
    useEditorStore.setState({ document: doc });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({
      activeTabId: 'tab-1',
      tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Tab 1', session }],
    });

    const setup = {
      pairingAddress: 'test',
      sharePreviews: true,
      maxModelCostMicros: 50_000,
      pace: 'until-complete' as const,
      allowImageServices: false,
      maxImageCostMicros: 0,
      imageServiceName: null,
    };
    const status = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-1',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'model',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: null,
    };
    generalImageSessionSetup.set(setup);
    generalImageConnection.paired(status);

    const png = await encodeRgba8Png({ width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(180) });
    const encoded = encodeGeneralImagePixels(4, 4, new Uint8Array(4 * 4 * 4).fill(180));
    engineClient.worker = {
      status: async () => status,
      deliveryGateStatus: async () => ({ ready: false }),
      spendLedger: async (assignmentId: string) => ({
        ledgerState: 'ready',
        assignment: {
          assignmentId,
          heldMicros: 0,
          settledMicros: 12_000,
          unconfirmedMicros: 0,
          remainingMicros: 38_000,
          remainingModelMicros: 38_000,
          remainingImageMicros: 0,
          blocked: false,
          allowanceMicros: 50_000,
        },
      }),
      propose: async (request: GeneralImageModelRequest) => generalImageTestTurn(request, {
        kind: 'question',
        question: 'Which finish?',
        options: ['Matte', 'Gloss'],
      }),
      execute: async () => { throw new Error('unused'); },
      imageEdit: async () => { throw new Error('unused'); },
      evaluate: async () => { throw new Error('unused'); },
      cancel: async () => undefined,
    } as unknown as GeneralImageWorkerPort;

    const actions = {
      switchDocumentTab: vi.fn(async () => undefined),
      generalImage: {
        capture: vi.fn(async () => ({
          asset: { ...encoded, id: 'asset-1', role: 'source', mimeType: 'image/png', pngBase64: Buffer.from(png).toString('base64') },
          binding: { documentId: doc.id, revision: doc.revision },
          sourceKey: 'src-1',
        })),
        publish: vi.fn(),
      },
    } as unknown as CanvasActions;

    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(compile('replace the background with a beach', 1), 'tabs'));
    await act(() => result.current.startEngine(askSetEngineConsentKey(setup, status)));
    await waitFor(() => expect(result.current.view.engineStarted).toBe(true));
    await waitFor(() => expect(result.current.view.engineSpend).not.toBeNull());

    act(() => result.current.close());

    expect(result.current.view.open).toBe(false);
    expect(result.current.view.engineStarted).toBe(false);
    expect(result.current.view.engineSpend).toBeNull();
  });
});

describe('set scope: remembered selection scope after clearing selection', () => {
  // Defect: useAskSetPreparation.ts:837 reuses previousChoice.scope ('selection') without checking selectedIds.size > 0, opening an empty 0-tile set instead of falling back to 'project'.
  it.fails('falls back to project scope instead of an empty 0-tile set when selection was cleared after a previous selection-scoped set', async () => {
    const project = makeProject(3);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, ['photo-1']);

    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make selected photos warmer')));
    expect(result.current.view.scope).toBe('selection');
    expect(result.current.view.tiles).toHaveLength(1);

    // Person clears their grid selection, then sends an auto-scope set request.
    rememberProjectPhotoSelection(project.id, []);
    await act(() => result.current.startSetDraft(compile('make these brighter')));

    expect(result.current.view.scope).toBe('project');
    expect(result.current.view.tiles).toHaveLength(3);
  });
});

describe('per-photo include and skip defects', () => {
  // Defect: useAskSetSession.ts:69-70 commitTiles forces checked=false while internal.personChecked===false, and useAskSetFollowUps.ts:107-111 never clears personChecked on "include #N", yet replies "Included #2 in Keep All."
  it.fails('typed "include #2" re-ticks a photo the person previously unticked so Keep All actually keeps it', async () => {
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    expect(result.current.view.tiles[1]?.checked).toBe(true);

    act(() => result.current.toggleChecked('photo-2', false));
    expect(result.current.view.tiles[1]?.checked).toBe(false);

    await act(() => result.current.handleFollowUp('include #2'));
    expect(reply).toHaveBeenLastCalledWith(COPY.replyIncludedTiles([2]), true);
    expect(result.current.view.tiles[1]?.checked).toBe(true);
  });

  // Intended (round 17 consent contract in askSetTypes.ts:166-169): once the person unticks a photo's Keep All box,
  // Skip -> Include brings the draft back into the set while respecting their explicit untick until they click the box.
  it('keeps an explicitly unticked photo unticked for Keep All after Skip -> Include', async () => {
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));

    act(() => result.current.toggleChecked('photo-2', false));
    act(() => result.current.toggleSkipTile('photo-2'));
    expect(result.current.view.tiles[1]?.skipped).toBe(true);

    act(() => result.current.toggleSkipTile('photo-2'));
    expect(result.current.view.tiles[1]?.skipped).toBe(false);
    expect(result.current.view.tiles[1]?.checked).toBe(false);
  });

  it('does not allow typed "skip #1" to mutate an unchanged reference source photo', async () => {
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('match these to the first photo')));
    expect(result.current.view.tiles[0]?.isReferenceSource).toBe(true);
    expect(result.current.view.tiles[0]?.skipped).toBe(false);

    await act(() => result.current.handleFollowUp('skip #1'));
    expect(result.current.view.tiles[0]?.skipped).toBe(false);

    act(() => result.current.toggleSkipTile('photo-1'));
    expect(result.current.view.tiles[0]?.skipped).toBe(false);

    await act(() => result.current.handleFollowUp('undo #1'));
    expect(result.current.view.tiles[0]?.skipped).toBe(false);

    await act(() => result.current.handleFollowUp('undo that'));
    expect(result.current.view.tiles[0]?.skipped).toBe(false);
  });
});

describe('Keep, Keep All, Undo, and 100% inspection races / post-Undo state', () => {
  // Defect: useAskSetKeepUndo.ts:747-755 keepTile awaits withEngineSourceGate before keepSingleTileInternal sets busyAction='keeping', creating a microtask window where keepAll() passes refuseWhileBusy() and races with keepTile.
  it.fails('refuses keepAll when called synchronously in the same tick as keepTile (no microtask race gap)', async () => {
    useLibraryStore.setState({ projects: [], hubProjectId: null });
    const doc1 = createBlankDocument(20, 20, 'Photo 1');
    const doc2 = createBlankDocument(20, 20, 'Photo 2');
    useEditorStore.setState({ document: doc1 });
    const s1 = useEditorStore.getState().captureDocumentSession();
    useEditorStore.setState({ document: doc2 });
    const s2 = useEditorStore.getState().captureDocumentSession();
    useEditorStore.setState({ document: doc1 });
    useDocumentTabsStore.setState({
      activeTabId: 'tab-1',
      tabs: [
        { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Photo 1', session: s1 },
        { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Photo 2', session: s2 },
      ],
    });
    const reply = vi.fn();
    const actions = {
      switchDocumentTab: vi.fn(async (id: string) => {
        const nextDoc = id === 'tab-1' ? doc1 : doc2;
        useDocumentTabsStore.setState({ activeTabId: id });
        useEditorStore.setState({ document: nextDoc });
      }),
      applyAskSetFullSize: vi.fn(async () => useEditorStore.getState().document),
      sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(20 * 20 * 4).fill(140) })),
    } as unknown as CanvasActions;

    const { result } = renderHook(() => useAskSetController({ actions, onReply: reply }));
    await act(() => result.current.startSetDraft(compile('make all open photos warmer', 2)));

    // Fire keepTile(tab-1) and keepAll() back-to-back before the microtask gate yields.
    await act(async () => {
      const p1 = result.current.keepTile('tab-1');
      const p2 = result.current.keepAll();
      await Promise.all([p1, p2]);
    });

    // One-change-at-a-time: keepAll must be refused while keepTile is starting, rather than running and reporting "Kept 1 of 2 photos."
    expect(reply).toHaveBeenCalledWith(COPY.replyChangeInProgress, false);
    expect(result.current.view.tiles[1]?.status).toBe('ready');
  });

  // Defect: useAskSetKeepUndo.ts:650 sets checked = matteConfidence !== 'low' && !skipped after Undo without excluding smallerVersionAvailable (or engineDraft/undone), ticking a photo Keep All ignores.
  it.fails('leaves checked=false after undoing a kept smallerVersionAvailable photo (Keep All excludes smaller-version tiles)', async () => {
    const libraryDb = await import('@/lib/library/libraryDb');
    vi.spyOn(libraryDb, 'mutateProjectTileReferences').mockImplementation(async (projectId, mutate, _reason, _now, _a, _b, onCommitted) => {
      const current = useLibraryStore.getState().projects.find(p => p.id === projectId);
      if (!current) return { status: 'missing' as const };
      const next = mutate(current);
      if (!next) return { status: 'no-op' as const, project: current };
      onCommitted?.(true);
      useLibraryStore.setState(state => ({ projects: state.projects.map(p => (p.id === projectId ? next : p)) }));
      return { status: 'changed' as const, project: next };
    });

    const project = makeProject(2);
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    storage.materialize.mockResolvedValue(new File(['px'], 'smaller.png', { type: 'image/png' }));
    const opened = createBlankDocument(20, 20, 'Smaller');
    const actions = {
      applyAskSetFullSize: vi.fn(async () => opened),
      withTransientLibrarySnapshotDocument: vi.fn().mockRejectedValue(new Error('This device supports up to 8192 px per side. Try a smaller copy.')),
      withTransientImageDocument: vi.fn(async (_file: File, callback: () => Promise<unknown>) => {
        const previous = useEditorStore.getState().document;
        useEditorStore.setState({ document: opened });
        try {
          return await callback();
        } finally {
          useEditorStore.setState({ document: previous });
        }
      }),
    } as unknown as CanvasActions;

    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer', 2)));

    // First Keep fails with texture limit -> sets smallerVersionAvailable: true.
    await act(() => result.current.keepTile('photo-1'));
    expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);

    // Second Keep applies the smaller version; update library store so revert can see the saved snapshot.
    const saved = vi.mocked((await import('@/ui/projects/saveProjectEdit')).saveProjectEdit);
    saved.mockImplementationOnce(async (_projectId: string, ref: LibraryDocumentRef) => {
      const nextRef: LibraryDocumentRef = {
        ...ref,
        source: { kind: 'snapshot', tileDocumentId: 'tile-1-smaller', fidelity: 'editable' },
        versions: [{
          id: 'ver-orig-1',
          savedAt: 2,
          tileDocumentId: 'tile-1',
          estimatedBytes: 1024,
          revisionAtSave: 1,
          title: ref.title,
          width: ref.width,
          height: ref.height,
          layerCount: ref.layerCount,
        }],
      };
      useLibraryStore.setState(state => ({
        projects: state.projects.map(p => ({ ...p, documents: p.documents.map(d => d.id === ref.id ? nextRef : d) })),
      }));
      return nextRef;
    });
    await act(() => result.current.keepTile('photo-1'));
    expect(result.current.view.tiles[0]?.status).toBe('kept');

    // Undo restores the photo: because smallerVersionAvailable is still true and Keep All ignores it, checked must be false.
    await act(() => result.current.undoTile('photo-1'));
    expect(result.current.view.tiles[0]?.status).toBe('ready');
    expect(result.current.view.tiles[0]?.smallerVersionAvailable).toBe(true);
    expect(result.current.view.tiles[0]?.checked).toBe(false);
  });

  // Defect: useAskSetInspection.ts:150,174,192 match only current?.tileId === tile.id with no request generation token, so a slow stale inspectTile100 response for the same tile overwrites a newer settled inspection.
  it.fails('ignores a stale inspectTile100 response for the same tile when a newer inspection already settled', async () => {
    useLibraryStore.setState({ projects: [], hubProjectId: null });
    const doc = createBlankDocument(20, 20, 'Photo 1');
    useEditorStore.setState({ document: doc });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({
      activeTabId: 'tab-1',
      tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Photo 1', session }],
    });

    let resolveFirst!: (pair: { width: number; height: number; beforePng: Uint8Array; afterPng: Uint8Array }) => void;
    let call = 0;
    const png = new Uint8Array([137, 80, 78, 71]);
    const actions = {
      sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(20 * 20 * 4).fill(140) })),
      inspectAskSetFullSize: vi.fn(() => {
        call += 1;
        if (call === 1) {
          return new Promise<{ width: number; height: number; beforePng: Uint8Array; afterPng: Uint8Array }>(resolve => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({ width: 200, height: 200, beforePng: png, afterPng: png });
      }),
    } as unknown as CanvasActions;

    const { result } = renderHook(() => useAskSetController({ actions }));
    await act(() => result.current.startSetDraft(compile('make all open photos warmer', 1)));

    // Start first inspection (slow), wait until it is in flight, close it, then open second inspection on the same tile (fast: 200x200).
    let firstPromise!: Promise<void>;
    act(() => { firstPromise = result.current.inspectTile100('tab-1'); });
    await waitFor(() => expect(actions.inspectAskSetFullSize).toHaveBeenCalledTimes(1));
    act(() => result.current.closeInspection());
    await act(() => result.current.inspectTile100('tab-1'));
    expect(result.current.view.inspection?.width).toBe(200);

    // Late arrival of the first (stale: 100x100) inspection must NOT overwrite the newer 200x200 inspection.
    await act(async () => {
      resolveFirst({ width: 100, height: 100, beforePng: png, afterPng: png });
      await firstPromise;
    });
    expect(result.current.view.inspection?.width).toBe(200);
  });

  it('accepts a 3-digit reference-photo reply ("#100") on a 105-photo set instead of silently swallowing it', async () => {
    const bigProject = makeProject(105);
    useLibraryStore.setState({ projects: [bigProject], hubProjectId: bigProject.id });
    const reply = vi.fn();
    const { result } = renderHook(() => useAskSetController({ actions: null, onReply: reply }));

    await act(() => result.current.startSetDraft(compile('give all of these the same warm look as this one', 105)));
    expect(reply).toHaveBeenCalledWith(COPY.replyClarifyOnce('this one', [], 105), false, expect.any(String));

    await act(() => result.current.handleFollowUp('#100'));
    expect(result.current.view.intent?.referenceLook?.target).toEqual({ ordinal: 100 });
  });
});

describe('controller edge cases that hold up: empty/1-photo set, odd names, second run after first', () => {
  it('prepares a 0-photo project and a 1-photo project with odd characters in the filename cleanly', async () => {
    const empty = makeProject(0);
    useLibraryStore.setState({ projects: [empty], hubProjectId: empty.id });
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer', 0)));
    expect(result.current.view.open).toBe(true);
    expect(result.current.view.preparing).toBe(false);
    expect(result.current.view.tiles).toHaveLength(0);

    const oddName = 'Café [100%] #1 (final) & more.jpg';
    const one = makeProject(1, [oddName]);
    useLibraryStore.setState({ projects: [one], hubProjectId: one.id });
    await act(() => result.current.startSetDraft(compile('make all photos warmer', 1)));
    expect(result.current.view.tiles).toHaveLength(1);
    expect(result.current.view.tiles[0]).toMatchObject({ name: oddName, status: 'ready', checked: true });
  });

  it('starts a second set cleanly after a first set with follow-up edits, discarding the first set follow-up log', async () => {
    const { result } = renderHook(() => useAskSetController({ actions: null }));
    await act(() => result.current.startSetDraft(compile('make all photos warmer')));
    await act(() => result.current.handleFollowUp('make #1 brighter'));
    const firstBrightness = result.current.view.tiles[0]!.brightnessScore;

    // Second run with a completely different request must not carry over the first run's follow-up words.
    await act(() => result.current.startSetDraft(compile('make all photos cooler')));
    expect(result.current.view.tiles).toHaveLength(3);
    expect(result.current.view.tiles[0]!.note).not.toContain('brighter');
    expect(result.current.view.tiles[0]!.brightnessScore).toBeLessThan(firstBrightness);
  });
});
