// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument, type Document } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImagePublication,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { useAskSetController } from './useAskSetController';

// Open-tab (no project) engine Keep whose publication landed on the tab but whose History step cannot be confirmed
// afterwards: the tile is kept with a note pointing at Edit > Undo, offers no Undo of its own, and cannot be kept
// twice. That outcome needs the published command itself still in the tab's History; every other case (unpublished,
// switched away, undone, edits on top of an undone Keep) keeps main's "could not be saved" note.

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const transport = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => transport.worker,
}));

/** Lets a cell make the published document resolve to another History command (cells b and c). */
const published = vi.hoisted(() => ({ override: null as null | ((document: unknown) => unknown) }));
vi.mock('@/state/editorStore', async importOriginal => {
  const actual = await importOriginal<typeof import('@/state/editorStore')>();
  return {
    ...actual,
    commandPublishedForDocument: (document: Parameters<typeof actual.commandPublishedForDocument>[0]) =>
      published.override ? published.override(document) as ReturnType<typeof actual.commandPublishedForDocument>
        : actual.commandPublishedForDocument(document),
  };
});

beforeEach(() => {
  transport.worker = null;
  published.override = null;
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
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
  generalImageSessionSetup.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Two open tabs; the first carries one earlier History step so a cell can point at a command that predates Keep. */
function setupTwoOpenTabs() {
  const blank = createBlankDocument(1, 1, 'First');
  useEditorStore.getState().setDocument(blank);
  useEditorStore.getState().commitDocumentChange('Earlier', blank, { ...blank, name: 'First edited' });
  const first = useEditorStore.getState().document!;
  const firstSession = useEditorStore.getState().captureDocumentSession();
  const second = createBlankDocument(1, 1, 'Second');
  useEditorStore.getState().setDocument(second);
  const secondSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().restoreDocumentSession(firstSession);
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'First', session: firstSession },
      { ...createEmptyDocumentTab('tab-2'), kind: 'document', title: 'Second', session: secondSession },
    ],
  });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  return { first, second, firstSession, secondSession };
}

const workerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: 'model',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: {
    version: 'general-image-generative-review-v1' as const,
    executionRevision: 'direct-expert-generative-review-v1' as const,
    ready: true,
  },
  imageService: null,
};

type Binding = { documentId: string; revision: number; generation: number };
type Publish = (binding: Binding, tabs: ReturnType<typeof setupTwoOpenTabs>) => GeneralImagePublication;

/** Commits the Keep as one History step on the active document, as the canvas host does. */
const commitKeep = () => {
  const before = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Keep', before, { ...before, name: 'Kept' });
};
const publishedFor = (binding: Binding): GeneralImagePublication =>
  ({ status: 'published', historyEntryId: 'keep', layerId: 'layer', form: 'replacement', binding, sourceKey: null });

/** Runs the engine on photo 1 to a ready draft, then presses Keep on it once. */
async function engineKeep(publishOutcome: Publish) {
  const tabs = setupTwoOpenTabs();
  const { first, second } = tabs;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => workerStatus),
    deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Adjust.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Adjust.',
      });
    }),
    experiment: vi.fn(async () => ({
      kind: 'candidate' as const,
      pixels: { width: 1, height: 1, rgbaBase64: 'MgAA/w==' },
      report: { summary: 'Changed.', measurements: {} },
    })),
    imageEdit: vi.fn(),
    cancel: vi.fn(async () => undefined),
  };
  transport.worker = worker;
  const setup = {
    pairingAddress: 'test',
    sharePreviews: true,
    maxModelCostMicros: 1_000_000,
    pace: 'until-complete' as const,
    allowImageServices: false,
    maxImageCostMicros: 0,
    imageServiceName: null,
  };
  generalImageSessionSetup.set(setup);
  generalImageConnection.paired(workerStatus);

  const publish = vi.fn(async ({ binding }: { binding: Binding }) => publishOutcome(binding, tabs));
  const actions = {
    applyAskSetFullSize: vi.fn(),
    generalImage: {
      capture: vi.fn(async () => {
        const doc = useEditorStore.getState().document!;
        return {
          binding: { documentId: doc.id, revision: doc.revision, generation: 1 },
          sourceKey: null,
          asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' },
        };
      }),
      publish,
    },
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().restoreDocumentSession(id === 'tab-1' ? tabs.firstSession : tabs.secondSession);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;

  const intent = readAskSetRequest('replace the background in all open photos with a beach', { hasOpenDocument: true, availableSetCount: 2 })!;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(intent));
  await act(() => hook.result.current.startEngine(askSetEngineConsentKey(setup, workerStatus)));
  await waitFor(() => expect(hook.result.current.view.tiles[0]?.afterUrl).toBeTruthy());
  const tile = hook.result.current.view.tiles[0]!;
  await act(() => hook.result.current.markEnginePreviewPresented(tile.id, tile.afterUrl!, tile.enginePreviewCandidateId!));
  expect(hook.result.current.view.tiles[0]?.status).toBe('ready');
  expect(useEditorStore.getState().document).toBe(first);
  const historyBefore = useEditorStore.getState().history.undoStack.length;
  await act(() => hook.result.current.keepTile(tile.id));
  return { hook, tile, publish, first, second, historyBefore };
}

type KeepRun = Awaited<ReturnType<typeof engineKeep>>;

/** The tile is kept with the Edit > Undo note, no Undo of its own, and a second Keep applies nothing. */
async function expectKeptUnconfirmed(run: KeepRun) {
  const { hook, tile, publish } = run;
  expect(hook.result.current.view.tiles[0]).toMatchObject({
    status: 'kept', busyAction: null, canUndo: false, checked: false, note: COPY.noteKeptTabUnconfirmed,
  });
  expect(publish).toHaveBeenCalledTimes(1);
  await act(() => hook.result.current.keepTile(tile.id));
  expect(publish).toHaveBeenCalledTimes(1);
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: false, note: COPY.noteKeptTabUnconfirmed });
  // No Undo receipt was recorded: Undo on this tile reverts nothing.
  const depth = useEditorStore.getState().history.undoStack.length;
  await act(async () => { await hook.result.current.undoTile(tile.id); });
  expect(useEditorStore.getState().history.undoStack.length).toBe(depth);
}

/** Main's outcome: "could not be saved", the draft stays ready. */
function expectSaveFailed(run: KeepRun) {
  expect(run.hook.result.current.view.tiles[0]).toMatchObject({ status: 'ready', busyAction: null, note: COPY.noteSaveFailed });
}

it('cell a: published, then the revision moved past the Keep: kept with the Edit > Undo note', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    const kept = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Later', kept, { ...kept, name: 'Later' });
    return publishedFor(binding);
  });
  expect(useEditorStore.getState().document?.revision).toBe(run.first.revision + 2);
  await expectKeptUnconfirmed(run);
});

it('cell b: published, but the command on top of History is not the published one: kept with the Edit > Undo note', async () => {
  const run = await engineKeep(binding => {
    const earlier = useEditorStore.getState().history.undoStack.at(-1);
    commitKeep();
    published.override = () => earlier ?? null;
    return publishedFor(binding);
  });
  await expectKeptUnconfirmed(run);
});

it('cell c: published, but no History command was pushed for it: main\'s note (no published step to point at)', async () => {
  const run = await engineKeep(binding => {
    const doc = useEditorStore.getState().document!;
    const earlier = useEditorStore.getState().history.undoStack.at(-1);
    useEditorStore.setState({ document: { ...doc, name: 'Kept', revision: doc.revision + 1 } as Document });
    published.override = () => earlier ?? null;
    return publishedFor(binding);
  });
  expect(useEditorStore.getState().history.undoStack.length).toBe(run.historyBefore);
  expectSaveFailed(run);
});

it('published, then Edit > Undo before Keep resolved: the edit is not on the tab, so main\'s note and a keepable draft', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    useEditorStore.getState().undo();
    return publishedFor(binding);
  });
  expect(useEditorStore.getState().document?.revision).toBe(run.first.revision);
  expect(useEditorStore.getState().history.redoStack.length).toBe(1);
  expectSaveFailed(run);
});

it('published, then Edit > Undo twice before Keep resolved: main\'s note, no Edit > Undo pointer', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    return publishedFor(binding);
  });
  expectSaveFailed(run);
});

it('published, then Edit > Undo and two edits before Keep resolved: the Keep step is gone, so main\'s note', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    useEditorStore.getState().undo();
    const a = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Other1', a, { ...a, name: 'Other1' });
    const b = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Other2', b, { ...b, name: 'Other2' });
    return publishedFor(binding);
  });
  expect(useEditorStore.getState().history.redoStack.length).toBe(0);
  expectSaveFailed(run);
});

it('published, then Edit > Undo and one edit before Keep resolved: the person\'s edit is not taken for the Keep step', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    useEditorStore.getState().undo();
    const a = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Other1', a, { ...a, name: 'Other1' });
    return publishedFor(binding);
  });
  expect(useEditorStore.getState().document?.revision).toBe(run.first.revision + 1);
  expectSaveFailed(run);
});

/** Small seeded generator so a failing sequence can be replayed from its seed. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Step = 'undo' | 'redo' | 'edit' | 'away' | 'back';
const STEPS: readonly Step[] = ['undo', 'redo', 'edit', 'away', 'back'];

it('property: after any undo/redo/edit/tab-switch sequence in the Keep window, kept only while the Keep command is in History', async () => {
  const seen = { confirmed: 0, unconfirmed: 0, saveFailed: 0 };
  for (let seed = 1; seed <= 120; seed += 1) {
    const next = rng(seed);
    const sequence: Step[] = Array.from({ length: Math.floor(next() * 6) }, () => STEPS[Math.floor(next() * STEPS.length)]!);
    let keepCommand: unknown = null;
    let edits = 0;
    const run = await engineKeep((binding, tabs) => {
      commitKeep();
      keepCommand = useEditorStore.getState().history.undoStack.at(-1);
      for (const step of sequence) {
        const store = useEditorStore.getState();
        if (step === 'undo') store.undo();
        else if (step === 'redo') store.redo();
        else if (step === 'away') store.restoreDocumentSession(tabs.secondSession);
        else if (step === 'back') store.restoreDocumentSession(tabs.firstSession);
        else {
          const doc = store.document!;
          edits += 1;
          store.commitDocumentChange(`Edit ${edits}`, doc, { ...doc, name: `Edit ${edits}` });
        }
      }
      return publishedFor(binding);
    });
    const state = useEditorStore.getState();
    const onTab = state.document?.id === run.first.id && state.history.undoStack.includes(keepCommand as never);
    const tile = run.hook.result.current.view.tiles[0]!;
    const label = `seed ${seed}: ${sequence.join(',') || '(none)'}`;
    expect(tile.status === 'kept', label).toBe(onTab);
    if (tile.status === 'kept' && tile.canUndo) expect(state.history.undoStack.at(-1), label).toBe(keepCommand);
    if (!onTab) expect(tile.note, label).toBe(COPY.noteSaveFailed);
    if (!onTab) seen.saveFailed += 1;
    else if (tile.canUndo) seen.confirmed += 1;
    else seen.unconfirmed += 1;
    cleanup();
    generalImageSessionSetup.clear();
    published.override = null;
  }
  // The seeds reach all three outcomes, so the property is not vacuous.
  expect(seen.confirmed).toBeGreaterThan(0);
  expect(seen.unconfirmed).toBeGreaterThan(0);
  expect(seen.saveFailed).toBeGreaterThan(0);
}, 120_000);

it('an unpublished publication keeps main\'s note and leaves the draft keepable', async () => {
  const run = await engineKeep(() => ({ status: 'failed' }));
  expectSaveFailed(run);
  expect(useEditorStore.getState().history.undoStack.length).toBe(run.historyBefore);
});

it('a document switched away during Keep keeps main\'s note', async () => {
  const run = await engineKeep((binding, tabs) => {
    commitKeep();
    useEditorStore.getState().restoreDocumentSession(tabs.secondSession);
    return publishedFor(binding);
  });
  expectSaveFailed(run);
});

it('counter: an ordinary open-tab engine Keep gives main\'s receipt and note', async () => {
  const run = await engineKeep(binding => {
    commitKeep();
    return publishedFor(binding);
  });
  expect(run.hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true, note: COPY.noteKeptTab });
  expect(useEditorStore.getState().history.undoStack.length).toBe(run.historyBefore + 1);
});

it('counter: an ordinary open-tab non-engine Keep gives main\'s receipt and note', async () => {
  const tabs = setupTwoOpenTabs();
  const actions = {
    applyAskSetFullSize: vi.fn(async () => {
      commitKeep();
      return useEditorStore.getState().document;
    }),
    sampleAskSetDocument: vi.fn(async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) })),
    switchDocumentTab: vi.fn(async (id: string) => {
      if (useDocumentTabsStore.getState().activeTabId === id) return;
      useEditorStore.getState().restoreDocumentSession(id === 'tab-1' ? tabs.firstSession : tabs.secondSession);
      useDocumentTabsStore.setState({ activeTabId: id });
    }),
  } as unknown as CanvasActions;
  const intent = readAskSetRequest('make all open photos brighter', { hasOpenDocument: true, availableSetCount: 2 })!;
  const hook = renderHook(() => useAskSetController({ actions }));
  await act(() => hook.result.current.startSetDraft(intent));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  const tile = hook.result.current.view.tiles[0]!;
  expect(tile.status).toBe('ready');
  await act(() => hook.result.current.keepTile(tile.id));
  expect(hook.result.current.view.tiles[0]).toMatchObject({ status: 'kept', canUndo: true, note: COPY.noteKeptTab });
});
