// @vitest-environment jsdom
// Ask's sets in the real host, as the browser mounts it: StrictMode, a photo open, the real deferred set, runtime,
// controller, group run and review. States are reached through the moves the app makes (`askApp`), never by writing
// Ask's scope, hub Ask or the hub's project into a store; the source check at the end holds that.
import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import type { GeneralImageTaskEntry as Entry } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry';
import type { GeneralImageThreadSeat } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { ASK_SET_HEADER_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { GROUP_ENGINE_COPY } from '@/ui/automation/agentRun/creative/partner/group-engine/groupEngineCopy';
import { askApp, askSetReview, expectSetReviewStays, hiddenByTheHub, renderAskHost, resetAskApp } from '@/ui/automation/agentRun/creative/partner/testing/renderAskHost';
import { sortDocuments } from '@/ui/projects/browserModel';
import { GroupEngineBoardLine } from '@/ui/projects/group-engine/GroupEngineBoardLine';
import { askSetGridSnapshot, hostAskSetGrid } from '@/ui/projects/askSetGridBridge';
import { GROUP_ENGINE_BOARD_COPY } from '@/ui/projects/group-engine/groupEngineBoardCopy';
import { reopenAskForHubGroupRun } from '@/ui/projects/group-engine/groupEngineBoard';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';

type EntryProps = Parameters<typeof Entry>[0];
const effects = vi.hoisted(() => ({ createSession: vi.fn(), reads: [] as string[], dispatched: [] as string[], clients: 0, entry: null as null | EntryProps, seat: null as null | GeneralImageThreadSeat,
  sets: [] as { readonly open: boolean; readonly started: boolean; readonly projectId: string | null }[],
  lastController: null as null | ReturnType<typeof import('@/ui/automation/agentRun/creative/partner/useAskSetController').useAskSetController>,
  thumbnailReads: [] as Promise<unknown>[],
  /** Set by `engineInFlight`: the paired engine, and how the set reads a photo for it. Null: no engine is reachable. */
  worker: null as unknown,
  visit: null as null | ((source: { readonly tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) => Promise<unknown>),
  capture: null as null | (() => Promise<unknown>) }));
// Records what each render of the real controller showed; it changes nothing the controller does.
vi.mock('@/ui/automation/agentRun/creative/partner/useAskSetController', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/creative/partner/useAskSetController')>();
  return { ...actual, useAskSetController: (options: Parameters<typeof actual.useAskSetController>[0]) => {
    const controller = actual.useAskSetController(options);
    effects.lastController = controller;
    effects.sets.push({ open: controller.view.open, started: controller.view.intent !== null, projectId: controller.view.projectId });
    return controller;
  } };
});
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null,
    generalImage: { capture: vi.fn(async () => effects.capture ? effects.capture() : null) },
    applyAskSetFullSize: vi.fn(),
    withTransientLibrarySnapshotDocument: vi.fn((source: { readonly tileDocumentId: string }, visit: (lease: { documentId: string; assertActive: () => void }) => Promise<unknown>) =>
      effects.visit ? effects.visit(source, visit) : Promise.reject(new Error('No photo read in this test.'))),
    sampleAskSetDocument: async (doc: { readonly id: string }) => {
      effects.reads.push(`open:${doc.id}`);
      return { width: 20, height: 20, data: new Uint8Array(1600).fill(160) };
    } };
  return { useCanvasActions: () => actions, useOptionalCanvasActions: () => actions };
});
// The image engine's panel stands aside; its props carry the engine's Keep into the host, as the real panel's do.
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', async () => {
  const { useContext } = await import('react');
  const { GeneralImageThreadContext } = await import('@/ui/automation/agentRun/generalImage/generalImageThreadSeat');
  return { GeneralImageTaskEntry: (props: EntryProps) => { effects.entry = props; effects.seat = useContext(GeneralImageThreadContext); return null; } };
});
// Any engine connection opened before the group card's approval would be a send.
vi.mock('@/lib/automation/generalImage/client', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/client')>(),
  createGeneralImageWorkerClient: () => { effects.clients += 1; return effects.worker; },
}));
// The set's first read (the project's stored thumbnails), recorded so a test can wait for it to finish.
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return { ...actual, refsWithLibraryThumbnailDataUrls: (...args: Parameters<typeof actual.refsWithLibraryThumbnailDataUrls>) => {
    const read = actual.refsWithLibraryThumbnailDataUrls(...args);
    effects.thumbnailReads.push(read.catch(() => undefined));
    return read;
  } };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));
// Photo reads and the cutout runtime are the only stand-ins on the set's own path.
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (tileDocumentId: string) => {
      effects.reads.push(tileDocumentId);
      return { width: 20, height: 20, data: new Uint8Array(1600).fill(160) };
    },
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const REFS = ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5'];
const P: LibraryProject = {
  id: 'project-p', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: REFS.map(id => ({
    id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: Number(id.slice(-1)),
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  })),
};
const Q: LibraryProject = {
  id: 'project-q', name: 'Bottles', createdAt: 2, updatedAt: 2,
  documents: [{ id: 'q-1', title: 'Bottle 1', width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 2,
    source: { kind: 'snapshot', tileDocumentId: 'tile-q-1' } }],
};
const SET_WORDS = 'make all of these white background';
const P_PHOTO = { projectId: P.id, refId: 'photo-1' } as const;
const P_SIBLING = { projectId: P.id, refId: 'photo-3' } as const;
const Q_PHOTO = { projectId: Q.id, refId: 'q-1' } as const;

// A run on P held all five photos for size; the person keeps an engine fix on the first.
const RUN = {
  id: 'run', createdAt: 5, plan: {
    kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: P.id },
    projectMethod: { projectCreatedAt: P.createdAt, targets: REFS.map(documentRefId => ({ documentRefId })) },
  },
} as unknown as AutomationJobRecord;
const KEPT_WORDS = 'Remove the white label band from the jar';
const OFFER = 'Try the Same on 4 Photos with the Image Engine…';
const groupCard = () => document.querySelector('[data-group-engine-card]');

/** A canvas session that accepts words and drafts nothing: the set path never reaches it. */
async function quietSession() {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const view = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, reply: null, presentation: 'live-document' as const };
  const client = { getView: () => view, subscribe: () => () => undefined, getReviewedRegions: () => null,
    dispatch: vi.fn((input: { readonly type: string; readonly text?: string }) => {
      if ((input.type === 'submit' || input.type === 'steer') && input.text) effects.dispatched.push(input.text);
      return { code: 'accepted' as const };
    }) };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  const session: CreativePartnerCanvasSessionV1 = {
    client,
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } },
    }),
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: {
      getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
  effects.createSession.mockResolvedValue(session);
}

const idleWork = new Map<number, () => void>();
let idleIds = 0;

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(async () => {
  resetAskApp();
  localStorage.clear();
  effects.reads.length = 0;
  effects.dispatched.length = 0;
  effects.clients = 0;
  effects.entry = null;
  effects.seat = null;
  effects.sets.length = 0;
  effects.lastController = null;
  effects.thumbnailReads.length = 0;
  effects.worker = null;
  effects.visit = null;
  effects.capture = null;
  useEditorStore.setState({ experienceMode: 'pro' });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
  vi.spyOn(automationJobsDatabase, 'list').mockResolvedValue({ jobs: [RUN] } as Awaited<ReturnType<typeof automationJobsDatabase.list>>);
  for (const ordinal of REFS.keys()) {
    recordContextNote(P.id, { jobId: RUN.id, ordinal, holdReason: 'source-enlargement-required', wouldApply: 'none',
      why: { sentence: '', evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 0, runs: 0 } } }, 10);
  }
  // Idle-time work (the host's measured "enhance" reading) is queued and never run: a reading started in a StrictMode
  // render that never commits has no effect to cancel it, and would otherwise fire after the file's environment is gone.
  vi.stubGlobal('requestIdleCallback', (run: () => void) => { idleWork.set(++idleIds, run); return idleIds; });
  vi.stubGlobal('cancelIdleCallback', (id: number) => { idleWork.delete(id); });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
  await quietSession();
  askApp.loadProjects([P, Q]);
});
afterEach(() => {
  cleanup();
  idleWork.clear();
  generalImageSessionSetup.clear();
  generalImageConnection.disconnect();
  resetAskApp();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const scope = () => useAgentWorkspaceStore.getState();

/** Row 2: Ask open in the editor, Ask beside P's page, then a P photo opened from Review. Hub Ask retires; no scope. */
function besidePPhotoNoScope(options?: Parameters<typeof renderAskHost>[0]) {
  askApp.openPhoto('Earlier photo');
  askApp.openAsk();
  askApp.showProjectPage(P.id);
  askApp.openHubAsk(P.id);
  renderAskHost(options);
  const photo = askApp.openPhoto('Jar 1', P_PHOTO);
  expect([scope().projectScopeId, scope().hubAskProjectId]).toEqual([null, null]);
  return photo;
}

/** Row 3: Ask opened from the menu bar while the hub shows P's page, then a P photo opened from Review. Scope P sticks. */
function besidePPhotoStaleScope() {
  askApp.showProjectPage(P.id);
  askApp.openAsk();
  renderAskHost();
  askApp.openPhoto('Jar 1', P_PHOTO);
  expect([scope().projectScopeId, scope().hubAskProjectId]).toEqual([P.id, null]);
}

/** The image engine's Keep on the open photo: one History command, reported through the engine panel's own `onKept`. */
function keepEngineFix() {
  act(() => {
    const state = useEditorStore.getState();
    const before = { undo: [...state.history.undoStack], redo: [...state.history.redoStack] };
    const document = state.document!;
    const layer = createRasterLayer({ name: 'Engine edit', width: document.width, height: document.height });
    state.commitDocumentChange('Engine edit', document, { ...document, layers: [...document.layers, layer], activeLayerId: layer.id });
    effects.entry!.onKept!({ outcome: 'kept', before, layerId: layer.id, request: { words: KEPT_WORDS, markedArea: false } });
  });
}

const ENGINE_STATUS = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'model', providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true as const },
  generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
  imageService: null };

/**
 * A paired image engine whose planning turns stay in flight until aborted, as a real send's do, and the set's reads of
 * P's photos for it. Returns the abort signal of each send and the worker, so a test can tell a run was stopped.
 */
function engineInFlight() {
  const signals: AbortSignal[] = [];
  const worker = {
    status: vi.fn(async () => ENGINE_STATUS), deliveryGateStatus: vi.fn(async () => null),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready' as const, assignment: null, unconfirmed: [] })),
    propose: vi.fn(async (_request: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); });
    }),
    imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async (_taskId: string) => undefined),
  } as unknown as GeneralImageWorkerPort;
  effects.worker = worker;
  effects.visit = async (source, visit) => {
    const ref = P.documents.find(item => item.source.kind === 'snapshot' && item.source.tileDocumentId === source.tileDocumentId)!;
    const doc = createBlankDocument(1, 1, ref.title);
    rememberProjectDocumentLink(doc.id, { projectId: P.id, refId: ref.id, projectCreatedAt: P.createdAt });
    const editor = useEditorStore.getState();
    const previous = editor.captureDocumentSession();
    editor.setDocument(doc);
    try { return await visit({ documentId: doc.id, assertActive: () => {} }); } finally {
      if (previous) editor.restoreDocumentSession(previous); else editor.setDocument(null);
    }
  };
  effects.capture = async () => {
    const doc = useEditorStore.getState().document!;
    return { binding: { documentId: doc.id, revision: doc.revision, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: doc.name, role: 'source' as const, width: 1, height: 1, rgbaBase64: 'CgAA/w==' } };
  };
  generalImageSessionSetup.set({ pairingAddress: 'test', sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-complete',
    allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  generalImageConnection.paired(ENGINE_STATUS);
  return { worker, signals };
}

/** Keeps an engine fix on the open P photo, presses the offer and approves the group card: the first photo is sent. */
async function approveGroupRun(signals: readonly AbortSignal[]) {
  await waitFor(() => expect(effects.entry).not.toBeNull());
  keepEngineFix();
  await userEvent.click(await screen.findByRole('button', { name: OFFER }, { timeout: 10_000 }));
  await userEvent.click(await screen.findByRole('button', { name: GROUP_ENGINE_COPY.approve(4) }, { timeout: 10_000 }));
  await waitFor(() => expect(signals).toHaveLength(1), { timeout: 15_000 });
  await waitFor(() => expect(groupCard()?.getAttribute('data-group-engine-card')).toBe('first-sending'));
}

describe('a typed set in the real Ask host under StrictMode', () => {

  it.each([
    ['a Q photo', Q_PHOTO],
    ['a photo of no project', undefined],
  ] as const)('H4: the H2 set closes when the editor shows %s (defect c)', { timeout: 30_000 }, async (_, link) => {
    besidePPhotoStaleScope();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    askApp.openPhoto('Elsewhere', link);
    await waitFor(() => expect(askSetReview()).toBeNull());
  });

  it('H5: the H1 set stays when its photo tab closes, and when another P photo is shown (defect c)', { timeout: 30_000 }, async () => {
    besidePPhotoNoScope();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    askApp.closePhoto();
    await expectSetReviewStays();
    askApp.openPhoto('Jar 3', P_SIBLING);
    await expectSetReviewStays();
  });

  it('H7: one press under StrictMode reads each photo once', { timeout: 30_000 }, async () => {
    const photo = besidePPhotoNoScope();
    await askApp.send('make all of these brighter');
    await expectSetReviewStays();
    await waitFor(() => expect(askSetReview()!.textContent).toContain(`${REFS.length} drafts`), { timeout: 10_000 });
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    // One preparation: the project's thumbnails are read once (a second start would read them again, then supersede
    // the first before its pixels), the open photo from the editor and the other four from the project's saved tiles.
    expect(effects.thumbnailReads).toHaveLength(1);
    expect([...effects.reads].sort()).toEqual([`open:${photo.id}`, ...REFS.slice(1).map(id => `tile-${id}`)].sort());
  });
});

describe('the repeat offer under an engine fix kept in the real Ask host under StrictMode', () => {
  it('H3: the press shows the group card for the other 4 and it stays; nothing is sent (defect a)', { timeout: 30_000 }, async () => {
    besidePPhotoNoScope();
    await waitFor(() => expect(effects.entry).not.toBeNull());
    keepEngineFix();
    const offer = await screen.findByRole('button', { name: OFFER }, { timeout: 10_000 });
    expect(offer.getAttribute('data-ask-project-repeat')).toBe('needs-consent');
    const sentBefore = effects.clients;
    await userEvent.click(offer);
    await waitFor(() => expect(groupCard()).not.toBeNull(), { timeout: 10_000 });
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    expect(groupCard()!.textContent).toContain(GROUP_ENGINE_COPY.heading(4));
    expect(effects.clients).toBe(sentBefore);
  });

  it('H5: the H3 group card stays when the photo tab closes and when another P photo is shown; nothing is sent', { timeout: 30_000 }, async () => {
    besidePPhotoNoScope();
    await waitFor(() => expect(effects.entry).not.toBeNull());
    keepEngineFix();
    const sentBefore = effects.clients;
    await userEvent.click(await screen.findByRole('button', { name: OFFER }, { timeout: 10_000 }));
    await waitFor(() => expect(groupCard()).not.toBeNull(), { timeout: 10_000 });
    askApp.closePhoto();
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    expect(groupCard()).not.toBeNull();
    askApp.openPhoto('Jar 3', P_SIBLING);
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    expect(groupCard()).not.toBeNull();
    expect(effects.clients).toBe(sentBefore);
  });

  it('H3 (W4): with Ask still carrying P\'s scope the host shows P\'s thread beside the photo, so an engine Keep there draws no offer', { timeout: 30_000 }, async () => {
    besidePPhotoStaleScope();
    await waitFor(() => expect(effects.entry).not.toBeNull());
    // Ask's header names the project, not the photo: the host treats the photo as absent while any scope is set.
    expect(screen.getAllByText(ASK_SET_HEADER_COPY.project(P.name, REFS.length)).length).toBeGreaterThan(0);
    keepEngineFix();
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-ask-project-next-step]')).toBeNull();
    expect(screen.queryByRole('button', { name: OFFER })).toBeNull();
  });
});

/**
 * Cells the place rule fixed. Each test names the fix, and what the person saw before it.
 */
describe('cells fixed by the place rule', () => {
  it.each([
    ['row 5: a photo of no project', undefined, 'Elsewhere', '1 photo'],
    ['row 6: a Q photo', Q_PHOTO, 'Bottle 1', '1 photo · Bottles'],
  ] as const)('W1 %s with Ask still carrying P\'s scope: a typed set follows the photo on screen and stays (before: it bound P and was retired before it showed)', { timeout: 30_000 }, async (_, link, tile, label) => {
    askApp.showProjectPage(P.id);
    askApp.openAsk();
    renderAskHost();
    askApp.openPhoto('Elsewhere', link);
    expect(scope().projectScopeId).toBe(P.id);
    const sentBefore = effects.clients;
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain(tile);
    expect(askSetReview()!.textContent).toContain(label);
    expect(askSetReview()!.textContent).not.toContain('Jar');
    expect(effects.sets.at(-1)!.projectId).toBe(link?.projectId ?? null);
    expect(effects.clients).toBe(sentBefore);
  });

  it('W2 row 12: a hub set on P waits, unseen and unnamed, when the hub moves to Q\'s page with a P photo behind it, and is there again on P\'s page (before: it closed and its drafts were lost)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Jar 1', P_PHOTO);
    askApp.openAsk();
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    const setLabel = ASK_SET_HEADER_COPY.project(P.name, REFS.length);
    expect(screen.getAllByText(setLabel).length).toBeGreaterThan(0);
    const sentBefore = effects.clients;
    askApp.showProjectPage(Q.id);
    expect([scope().projectScopeId, scope().hubAskProjectId]).toEqual([null, null]);
    await waitFor(() => expect(askSetReview()).toBeNull());
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    // Beside Q nothing names the set, though the controller still holds it for P.
    expect(screen.queryAllByText(setLabel)).toEqual([]);
    expect(effects.sets.at(-1)).toEqual({ open: true, started: true, projectId: P.id });
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain('Jar 5');
    expect(effects.clients).toBe(sentBefore);
  });

  it('W3 row 10: a set beside a P photo reached while the hub remembers Q stays when the photo tab closes (before: it closed)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Earlier photo');
    askApp.openAsk();
    askApp.showProjectPage(Q.id);
    renderAskHost();
    askApp.openPhoto('Jar 1', P_PHOTO);
    expect(scope().projectScopeId).toBeNull();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    const sentBefore = effects.clients;
    askApp.closePhoto();
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain('Jar 5');
    expect(effects.clients).toBe(sentBefore);
  });

  it('W8: a hub set on P waits, unseen, while the hub shows Start over a Q photo, and is there again on P\'s page (before: it closed at once and its drafts were lost)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Bottle 1', Q_PHOTO);
    askApp.openAsk();
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    const sentBefore = effects.clients;
    askApp.showStart();
    await waitFor(() => expect(askSetReview()).toBeNull());
    expect(effects.sets.at(-1)).toEqual({ open: true, started: true, projectId: P.id });
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    await expectSetReviewStays();
    expect(effects.clients).toBe(sentBefore);
  });

  it('W8: a hub set on P stays, and its review stays on screen, while the hub shows Start with nothing behind it (before: Start closed it)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Earlier photo');
    askApp.openAsk();
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    askApp.closePhoto();
    askApp.showStart();
    expect(scope().projectScopeId).toBeNull();
    await expectSetReviewStays();
    expect(hiddenByTheHub(askSetReview()!)).toBe(false);
    expect(askSetReview()!.textContent).toContain('Jar 5');
    expect(effects.sets.at(-1)).toEqual({ open: true, started: true, projectId: P.id });
  });

  it('W7 row 14: a set asked for beside P\'s page stays when a P photo is opened from Review (before: it closed)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Earlier photo');
    askApp.openAsk();
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    const sentBefore = effects.clients;
    askApp.openPhoto('Jar 3', P_SIBLING);
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain('Jar 5');
    expect(effects.sets.at(-1)!.projectId).toBe(P.id);
    // Another project's photo still closes it.
    askApp.openPhoto('Bottle 1', Q_PHOTO);
    await waitFor(() => expect(askSetReview()).toBeNull());
    expect(effects.clients).toBe(sentBefore);
  });
});

/**
 * An approved group run never goes on sending without its Stop on screen, and is never stopped without the person
 * seeing why: where the scope rule keeps its set the review (with the card and Stop) is drawn, the open hub included;
 * where the rule closes it the run is stopped through the set's own retire, at once.
 */
describe('a group run in flight when the person moves', () => {
  it('the hub opens on Start over the run\'s own photo: the set stays, the shell seats Ask, its group card and Stop stay on screen', { timeout: 40_000 }, async () => {
    const { worker, signals } = engineInFlight();
    // The shell's own seat: before, this passed only because the test drew Ask's column whatever the shell would do.
    besidePPhotoNoScope({ shellSeat: true });
    await approveGroupRun(signals);
    const stopNow = () => within(groupCard() as HTMLElement).getByRole('button', { name: GROUP_ENGINE_COPY.stop });
    // With the hub closed the review is drawn over the canvas, where it is today.
    expect(stopNow().closest('#canvas-workspace')).not.toBeNull();
    expect(hiddenByTheHub(stopNow())).toBe(false);
    askApp.showStart();
    expect(scope().projectScopeId).toBeNull();
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    // Before: the hub hid the review (Ask has no project on Start), so the run went on with no Stop in reach. Drawn
    // over the canvas it would still be hidden, since the open hub hides the canvas area: it moves to Ask's column.
    expect(askSetReview()).not.toBeNull();
    expect(groupCard()?.getAttribute('data-group-engine-card')).toBe('first-sending');
    const stop = stopNow();
    expect(stop.closest('#canvas-workspace')).toBeNull();
    expect(hiddenByTheHub(stop)).toBe(false);
    expect(signals[0]!.aborted).toBe(false);
    await userEvent.click(stop);
    await waitFor(() => expect(signals[0]!.aborted).toBe(true));
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('on Start the seat taken for a sending run stays once the run stopped; with no run sending the hub seats nothing', { timeout: 40_000 }, async () => {
    const { signals } = engineInFlight();
    besidePPhotoNoScope({ shellSeat: true });
    await approveGroupRun(signals);
    askApp.showStart();
    const stop = await waitFor(() => {
      const button = within(groupCard() as HTMLElement).getByRole('button', { name: GROUP_ENGINE_COPY.stop });
      expect(hiddenByTheHub(button)).toBe(false);
      return button;
    });
    await userEvent.click(stop);
    await waitFor(() => expect(groupCard()?.getAttribute('data-group-engine-card')).toBe('stopped'));
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    // Ask is left where it is: the stopped card is still on screen.
    expect(hiddenByTheHub(groupCard()!)).toBe(false);
    cleanup();
    resetAskApp();
    // No run: Ask open in the editor, the hub on Start, and Ask's column stays hidden behind the hub.
    besidePPhotoNoScope({ shellSeat: true });
    askApp.showStart();
    await waitFor(() => expect(document.querySelector('.hidden')).not.toBeNull());
  });

  it('back to P\'s page with Ask still in the editor: the page\'s run line Open Ask seats Ask, and the card\'s Stop is on screen (before: Open Ask did nothing and no Stop was in reach)', { timeout: 40_000 }, async () => {
    const { worker, signals } = engineInFlight();
    besidePPhotoNoScope({ shellSeat: true });
    await approveGroupRun(signals);
    askApp.showProjectPage(P.id);
    render(<GroupEngineBoardLine projectId={P.id} jobId={RUN.id} />);
    const runLine = () => document.querySelector<HTMLElement>('[data-group-engine-board]')!;
    await waitFor(() => expect(runLine().getAttribute('data-group-engine-board')).toBe('first-sending'));
    const stopNow = () => within(groupCard() as HTMLElement).queryByRole('button', { name: GROUP_ENGINE_COPY.stop });
    // Ask is open from the editor but not seated beside the page: the shell hides its column, and the card's Stop.
    await waitFor(() => expect(stopNow() === null || hiddenByTheHub(stopNow()!)).toBe(true));
    await userEvent.click(within(runLine()).getByRole('button', { name: GROUP_ENGINE_BOARD_COPY.openAsk }));
    expect(scope().hubAskProjectId).toBe(P.id);
    await waitFor(() => {
      expect(stopNow()).not.toBeNull();
      expect(stopNow()!.closest('#canvas-workspace')).toBeNull();
      expect(hiddenByTheHub(stopNow()!)).toBe(false);
    });
    await userEvent.click(stopNow()!);
    await waitFor(() => expect(signals[0]!.aborted).toBe(true));
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('back to P\'s page: the run line\'s own Stop stops the run through the card\'s Stop, and leaves the line once it stopped', { timeout: 40_000 }, async () => {
    const { worker, signals } = engineInFlight();
    besidePPhotoNoScope();
    await approveGroupRun(signals);
    askApp.showProjectPage(P.id);
    render(<GroupEngineBoardLine projectId={P.id} jobId={RUN.id} />);
    const runLine = () => document.querySelector<HTMLElement>('[data-group-engine-board]')!;
    await waitFor(() => expect(runLine().getAttribute('data-group-engine-board')).toBe('first-sending'));
    expect(signals[0]!.aborted).toBe(false);
    await userEvent.click(within(runLine()).getByRole('button', { name: GROUP_ENGINE_BOARD_COPY.stop }));
    await waitFor(() => expect(signals[0]!.aborted).toBe(true));
    await waitFor(() => expect(runLine().getAttribute('data-group-engine-board')).toBe('stopped'));
    expect(within(runLine()).queryByRole('button', { name: GROUP_ENGINE_BOARD_COPY.stop })).toBeNull();
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('the photo behind the hub on Start becomes a Q photo: the set closes at once and the send in flight is stopped', { timeout: 40_000 }, async () => {
    const { worker, signals } = engineInFlight();
    const qPhoto = askApp.openPhoto('Bottle 1', Q_PHOTO);
    besidePPhotoNoScope();
    await approveGroupRun(signals);
    const inFlight = vi.mocked(worker.propose).mock.calls[0]![0].taskId;
    askApp.showStart();
    await expectSetReviewStays();
    askApp.showTab(qPhoto);
    // Closed while the hub is still open, by the set's retire: the send is aborted and cancelled with the worker.
    await waitFor(() => expect(effects.sets.at(-1)).toEqual({ open: false, started: false, projectId: null }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(askSetReview()).toBeNull();
    expect(signals[0]!.aborted).toBe(true);
    expect(vi.mocked(worker.cancel).mock.calls).toEqual([[inFlight]]);
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('W6: approved in the hub, the first read holds the editor and a hub lease; a Q photo shown then closes the set and stops the run (before: the hold kept it)', { timeout: 40_000 }, async () => {
    const { worker, signals } = engineInFlight();
    let releaseRead!: () => void;
    const reading = new Promise<void>(resolve => { releaseRead = resolve; });
    const read = effects.visit!;
    let readsStarted = 0;
    // The first photo's read waits, so the run still holds the editor when the person moves.
    effects.visit = async (source, visit) => { readsStarted += 1; await reading; return read(source, visit); };
    besidePPhotoNoScope();
    await waitFor(() => expect(effects.entry).not.toBeNull());
    keepEngineFix();
    await userEvent.click(await screen.findByRole('button', { name: OFFER }, { timeout: 10_000 }));
    await screen.findByRole('button', { name: GROUP_ENGINE_COPY.approve(4) }, { timeout: 10_000 });
    askApp.showStart();
    await expectSetReviewStays();
    // The card moved to Ask's column with the hub open, where the person can press it.
    const approve = await screen.findByRole('button', { name: GROUP_ENGINE_COPY.approve(4) });
    expect(hiddenByTheHub(approve)).toBe(false);
    await userEvent.click(approve);
    await waitFor(() => expect(readsStarted).toBe(1), { timeout: 15_000 });
    expect(scope().hubAskTransientLeaseCount).toBe(1);
    askApp.openPhoto('Bottle 1', Q_PHOTO);
    await waitFor(() => expect(effects.sets.at(-1)).toEqual({ open: false, started: false, projectId: null }));
    await act(async () => { releaseRead(); await new Promise(settle => setTimeout(settle, 20)); });
    // The photo whose read was waiting is never sent, the hub lease is let go, and the person stays on the Q photo.
    expect(signals).toEqual([]);
    expect(worker.propose).not.toHaveBeenCalled();
    expect(scope().hubAskTransientLeaseCount).toBe(0);
    expect(useEditorStore.getState().document?.name).toBe('Bottle 1');
  });

  it('after closing Ask while a group run is sending, moving to Start keeps Stop visible with no Show Editor Panels button, and dismissing reopens on Recents or Hub Ask', { timeout: 40_000 }, async () => {
    const { signals } = engineInFlight();
    besidePPhotoNoScope({ shellSeat: true });
    await approveGroupRun(signals);

    // Close Ask on the photo so editor Ask is closed (`open: false`), then move to Start in the Hub.
    await userEvent.click(screen.getByRole('button', { name: ASK_COPY.close }));
    expect(scope().open).toBe(false);
    askApp.showStart();
    expect(scope().open).toBe(false);
    expect(scope().projectScopeId).toBeNull();
    const stop = await waitFor(() => {
      const button = within(groupCard() as HTMLElement).getByRole('button', { name: GROUP_ENGINE_COPY.stop });
      expect(hiddenByTheHub(button)).toBe(false);
      return button;
    });
    expect(stop.closest('#canvas-workspace')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.showEditorPanels })).toBeNull();

    // Dismiss Ask on Start: hidden on Start (without stopping the run), then reopens automatically on Recents.
    await userEvent.click(screen.getByRole('button', { name: ASK_COPY.close }));
    await waitFor(() => expect(groupCard() === null || hiddenByTheHub(groupCard()!)).toBe(true));
    expect(signals[0]!.aborted).toBe(false);

    askApp.showRecents();
    await waitFor(() => {
      expect(groupCard()).not.toBeNull();
      expect(hiddenByTheHub(groupCard()!)).toBe(false);
    });

    // Return to Start (still dismissed there), then reopen via Hub Ask -> seated over Start without closing Hub.
    askApp.showStart();
    await waitFor(() => expect(groupCard() === null || hiddenByTheHub(groupCard()!)).toBe(true));
    act(() => { reopenAskForHubGroupRun(); });
    await waitFor(() => {
      expect(groupCard()).not.toBeNull();
      expect(hiddenByTheHub(groupCard()!)).toBe(false);
    });
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });
});

it('reaches every state through the app\'s own moves: no store write of Ask\'s scope, hub Ask or the hub\'s project', () => {
  for (const file of [
    'src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.setScope.strict.test.tsx',
    'src/ui/automation/agentRun/creative/partner/testing/renderAskHost.tsx',
  ]) {
    const source = readFileSync(file, 'utf8');
    expect(source.match(/setState\([^;]*?\b(?:projectScopeId|hubAskProjectId|hubProjectId)\b/g) ?? [], file).toEqual([]);
  }
});

describe('asking for a change on many photos beside the project page', () => {
  it('names the photos above the box, tries one, then does the other four in one press, as one turn', { timeout: 60_000 }, async () => {
    askApp.openPhoto('Earlier photo');
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    const scopeLine = await screen.findByRole('button', { name: /^All 5 photos\./u }, { timeout: 10_000 });
    expect(scopeLine.textContent).toBe('All 5 photos');
    const sentBefore = effects.clients;
    const box = await screen.findByRole('textbox');
    fireEvent.change(box, { target: { value: 'make it brighter' } });
    const tryOne = await screen.findByRole('button', { name: 'Try One First' }, { timeout: 10_000 });
    // The grid shows Jar 5 first; the button names the photo it really drafts.
    expect(sortDocuments(P.documents, 'added')[0]!.title).toBe('Jar 5');
    expect(tryOne.title).toBe('Drafts Jar 1 only. Then you can do the other 4.');
    await userEvent.click(tryOne);
    const rest = await screen.findByRole('button', { name: 'Do the Other 4' }, { timeout: 10_000 });
    await waitFor(() => expect((rest as HTMLButtonElement).disabled).toBe(false), { timeout: 10_000 });
    expect(askSetReview()!.textContent).toContain('Jar 1');
    expect(askSetReview()!.textContent).not.toContain('Jar 2');
    await userEvent.click(rest);
    await waitFor(() => expect(askSetReview()!.textContent).toContain(`${REFS.length} drafts`), { timeout: 10_000 });
    expect(screen.queryByRole('button', { name: 'Do the Other 4' })).toBeNull();
    expect(screen.getAllByText('make it brighter')).toHaveLength(1);
    expect(effects.clients).toBe(sentBefore);
  });

  const turnRoute = () => document.querySelector('[data-ask-turn-route]')?.textContent ?? null;
  const besideThePage = () => {
    askApp.openPhoto('Earlier photo');
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
  };

  it('says a set this device drafted sent nothing, and never says it of one for the image engine', { timeout: 60_000 }, async () => {
    const release = hostAskSetGrid(P.id);
    besideThePage();
    const drafts = () => askSetGridSnapshot().publication?.tiles.filter(tile => tile.status === 'ready' && tile.afterUrl).length ?? 0;
    await askApp.send('make them all brighter');
    await waitFor(() => expect(drafts()).toBe(REFS.length), { timeout: 10_000 });
    await waitFor(() => expect(turnRoute()).toBe(ASK_ROUTE_LINE_COPY.turnOnDevice));
    await askApp.send('make them all cooler');
    await waitFor(() => expect(turnRoute()).toBe(ASK_ROUTE_LINE_COPY.turnOnDevice));
    expect(document.querySelectorAll('[data-ask-turn-route]')).toHaveLength(1);
    await askApp.send('remove the logo from all of them');
    await userEvent.click(await screen.findByRole('button', { name: ASK_SET_REVIEW_COPY.replaceGuardConfirm }, { timeout: 10_000 }));
    await waitFor(() => expect(screen.getAllByText('remove the logo from all of them').length).toBeGreaterThan(0));
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    expect(turnRoute()).toBeNull();
    expect(effects.clients).toBe(0);
    release();
  });

  it('asks before words for the image engine discard live drafts; Cancel keeps the drafts and the words', { timeout: 60_000 }, async () => {
    besideThePage();
    await askApp.send('make them all brighter');
    await waitFor(() => expect(askSetReview()?.textContent).toContain(`${REFS.length} drafts`), { timeout: 10_000 });
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox');
    await askApp.send('remove the logo');
    const dialog = await screen.findByRole('dialog', { name: ASK_SET_REVIEW_COPY.replaceGuardTitle }, { timeout: 10_000 });
    expect(dialog.textContent).toContain('discards 5 unkept drafts');
    await userEvent.click(within(dialog).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeGuardCancel }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: ASK_SET_REVIEW_COPY.replaceGuardTitle })).toBeNull());
    expect(askSetReview()!.textContent).toContain(`${REFS.length} drafts`);
    expect(box.value).toBe('remove the logo');
    expect(effects.clients).toBe(0);
  });

  it('keeps a discarded engine result’s Undo when words would ask about the set’s drafts first', { timeout: 60_000 }, async () => {
    besideThePage();
    await askApp.send('make them all brighter');
    await waitFor(() => expect(askSetReview()?.textContent).toContain(`${REFS.length} drafts`), { timeout: 10_000 });
    const finish = vi.fn(), undo = vi.fn();
    await waitFor(() => expect(effects.seat).not.toBeNull());
    act(() => { effects.entry!.onOpenChange!(true); effects.seat!.onDiscardWaiting!({ finish, undo }); });
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox');
    for (const words of ['remove the logo', 'remove the logo from all of them']) {
      await askApp.send(words);
      for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
      expect(finish).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog', { name: ASK_SET_REVIEW_COPY.replaceGuardTitle })).toBeNull();
      expect(screen.getByText(ASK_COPY.discardedWait)).toBeTruthy();
      expect(box.value).toBe(words);
    }
    expect(undo).not.toHaveBeenCalled();
    expect(effects.clients).toBe(0);
    // Words the set takes as a change ask nothing first, so they still go.
    finish.mockImplementation(() => { effects.seat!.onDiscardWaiting!(null); effects.entry!.onOpenChange!(false); });
    await askApp.send('make them all cooler');
    expect(finish).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('keeps a discarded engine result’s Undo for a repeat with nothing to repeat', { timeout: 60_000 }, async () => {
    // Project Q's thread: the tests above leave requests to repeat in P's.
    askApp.openPhoto('Earlier photo');
    askApp.showProjectPage(Q.id);
    askApp.openHubAsk(Q.id);
    renderAskHost();
    const finish = vi.fn(), undo = vi.fn();
    await waitFor(() => expect(effects.seat).not.toBeNull());
    act(() => { effects.entry!.onOpenChange!(true); effects.seat!.onDiscardWaiting!({ finish, undo }); });
    await askApp.send('do the same as last time');
    expect(finish).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_SET_REVIEW_COPY.nothingToRepeat)).toBeTruthy();
    expect(effects.clients).toBe(0);
  });

  it('keeps plain project wishes on this device after nonsense, smiley, thanks, question, or an engine-only set', { timeout: 60_000 }, async () => {
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await screen.findByRole<HTMLTextAreaElement>('textbox');

    for (const nonEdit of ['   ', 'asdf qwer', 'asd qwe', 'blargle florp', '😊', 'thanks', 'what can you do?']) {
      await askApp.send(nonEdit);
      expect(screen.queryByText(ASK_SET_REVIEW_COPY.replyNeedsEngine(P.documents.length))).toBeNull();
    }

    // Even after a genuine engine-only set opens, "make them all look the same" runs on this device instead of the engine.
    await askApp.send('put a red ribbon on all of them');
    await waitFor(() => expect(screen.getByText(ASK_SET_REVIEW_COPY.replyNeedsEngine(P.documents.length))).toBeTruthy());
    await askApp.send('make them all look the same');
    await waitFor(() => expect(screen.queryByText(ASK_SET_REVIEW_COPY.replyNeedsEngine(P.documents.length))).toBeNull());
    expect(effects.clients).toBe(0);

    // Over live on-device drafts, non-edit words never open Discard Drafts, and "a bit more" still follows on.
    await askApp.send('make them all warmer');
    await waitFor(() => expect(screen.getAllByText(/Prepared 5 drafts|Made all 5 warmer/i).length).toBeGreaterThan(0));
    for (const nonEdit of ['asdf qwer', 'blargle florp', 'make all of them blargle florp', 'all of them asdf qwer', '😊', 'what can you do?']) {
      await askApp.send(nonEdit);
      expect(screen.queryByRole('dialog', { name: ASK_SET_REVIEW_COPY.replaceGuardTitle })).toBeNull();
    }
    await askApp.send('a bit more');
    await waitFor(() => expect(screen.getAllByText(/Updated #1/i).length).toBeGreaterThan(0));

    // Typed set Undo and per-photo complaints still reach the open set instead of being swallowed by photoEditsOnly.
    await askApp.send('the first one looks different');
    expect(screen.queryByText(ASK_COPY.photoEditsOnly)).toBeNull();
    await askApp.send('undo the last change');
    expect(screen.queryByText(ASK_COPY.photoEditsOnly)).toBeNull();
  });
});

describe('after Keep All, Undo All and Discard, one open photo stays about that photo', () => {
  async function installKeepAndUndo() {
    let saves = 0;
    const saveMod = await import('@/ui/projects/saveProjectEdit');
    vi.spyOn(saveMod, 'saveProjectEdit').mockImplementation(async (projectId, beforeRef) => {
      saves += 1;
      const previous = beforeRef.source.kind === 'snapshot' ? beforeRef.source.tileDocumentId : 'none';
      const savedRef = {
        ...beforeRef,
        revisionAtAdd: saves,
        source: { kind: 'snapshot' as const, tileDocumentId: `${previous}-kept-${saves}` },
        versions: [...(beforeRef.versions ?? []), {
          id: `ver-${beforeRef.id}-${saves}`, savedAt: 100 + saves, tileDocumentId: previous,
          estimatedBytes: 1600, revisionAtSave: beforeRef.revisionAtAdd ?? 0, title: beforeRef.title,
          width: beforeRef.width, height: beforeRef.height, layerCount: 1,
        }],
      };
      useLibraryStore.setState(state => ({
        projects: state.projects.map(item => item.id === projectId
          ? { ...item, updatedAt: 10 + saves, documents: item.documents.map(ref => (ref.id === beforeRef.id ? savedRef : ref)) }
          : item),
      }));
      return savedRef;
    });
    const libraryDb = await import('@/lib/library/libraryDb');
    vi.spyOn(libraryDb, 'mutateProjectTileReferences').mockImplementation(async (projectId, transform, _r, _n, _a, _b, onCommit) => {
      const current = useLibraryStore.getState().projects.find(item => item.id === projectId);
      if (!current) return { status: 'missing' as const };
      const next = await transform(current);
      if (!next || next === current) return { status: 'no-op' as const, project: current };
      useLibraryStore.setState(state => ({ projects: state.projects.map(item => (item.id === projectId ? next : item)) }));
      onCommit?.(true);
      return { status: 'changed' as const, project: next };
    });
    const actionsMod = await import('@/ui/canvas/CanvasActionsContext');
    vi.mocked(actionsMod.useCanvasActions()!.applyAskSetFullSize!).mockImplementation(async () => createBlankDocument(20, 20, 'Kept'));
    effects.visit = async (_source, visit) => visit({ documentId: 'transient', assertActive: () => {} });
  }

  it('after Keep All in a project, opening one photo and saying "make it brighter" edits only that photo', { timeout: 60_000 }, async () => {
    await installKeepAndUndo();
    const release = hostAskSetGrid(P.id);
    try {
      askApp.openPhoto('Earlier photo');
      askApp.openAsk();
      askApp.showProjectPage(P.id);
      askApp.openHubAsk(P.id);
      renderAskHost();
      await askApp.send('make all of them warmer');
      await waitFor(() => expect(askSetGridSnapshot().results?.drafts).toBe(REFS.length), { timeout: 10_000 });
      await act(() => effects.lastController!.keepAll());
      await waitFor(() => expect(effects.lastController!.view.settled).toBe(true));

      // Opening one photo retires the finished set so the next wish goes to that photo, not the whole set.
      askApp.openPhoto('Jar 1', P_PHOTO);
      await waitFor(() => expect(effects.sets.at(-1)?.open).toBe(false));
      expect(askSetReview()).toBeNull();
      const readsBefore = effects.reads.length;
      await askApp.send('make it brighter');
      await waitFor(() => expect(effects.dispatched).toContain('make it brighter'));
      expect(effects.reads.length).toBe(readsBefore);
      expect(askSetReview()).toBeNull();
      expect(effects.clients).toBe(0);
    } finally { release(); }
  });

  it('after Keep All, Undo All and Discard in a project, the remembered scope resets so a new selection starts fresh', { timeout: 60_000 }, async () => {
    await installKeepAndUndo();
    const release = hostAskSetGrid(P.id);
    try {
      askApp.openPhoto('Earlier photo');
      askApp.openAsk();
      askApp.showProjectPage(P.id);
      askApp.openHubAsk(P.id);
      renderAskHost();

      // 1. After Keep All: selecting 2 photos shows "These 2 photos" and "warmer" drafts only those 2.
      await askApp.send('make all of them brighter');
      await waitFor(() => expect(askSetGridSnapshot().results?.drafts).toBe(REFS.length), { timeout: 10_000 });
      await act(() => effects.lastController!.keepAll());
      await waitFor(() => expect(effects.lastController!.view.settled).toBe(true));
      act(() => { selectProjectReviewPhotos(P.id, ['photo-1', 'photo-2']); });
      const scopeAfterKeep = await screen.findByRole('button', { name: /^These 2 photos\./u }, { timeout: 10_000 });
      expect(scopeAfterKeep.textContent).toBe('These 2 photos');
      await askApp.send('warmer');
      await waitFor(() => expect(askSetGridSnapshot().results?.drafts).toBe(2), { timeout: 10_000 });

      // 2. After Keep All + Undo All: the set ends and the next wish starts fresh on the current selection.
      await act(() => effects.lastController!.keepAll());
      await act(() => effects.lastController!.undoAll());
      await waitFor(() => expect(effects.lastController!.view.open).toBe(false));
      act(() => { selectProjectReviewPhotos(P.id, ['photo-3', 'photo-4', 'photo-5']); });
      const scopeAfterUndo = await screen.findByRole('button', { name: /^These 3 photos\./u }, { timeout: 10_000 });
      expect(scopeAfterUndo.textContent).toBe('These 3 photos');

      // 3. After Discard: explicit "all of them" scope is forgotten, so selecting 2 photos shows "These 2 photos".
      await askApp.send('make all of them cooler');
      await waitFor(() => expect(askSetGridSnapshot().results?.drafts).toBe(REFS.length), { timeout: 10_000 });
      act(() => { effects.lastController!.close(); });
      await waitFor(() => expect(effects.lastController!.view.open).toBe(false));
      act(() => { selectProjectReviewPhotos(P.id, ['photo-1', 'photo-2']); });
      const scopeAfterDiscard = await screen.findByRole('button', { name: /^These 2 photos\./u }, { timeout: 10_000 });
      expect(scopeAfterDiscard.textContent).toBe('These 2 photos');
    } finally {
      act(() => { selectProjectReviewPhotos(P.id, []); });
      release();
    }
  });

  it('with one photo open, single-photo wishes stay on that photo and explicit set wording shows the scope line before Send', { timeout: 60_000 }, async () => {
    besidePPhotoNoScope();
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox');
    // Typing single-photo wishes shows no multi-photo scope line and sends to the open photo.
    for (const single of ['make it brighter', 'make this warmer', 'brighten the photo', 'more contrast']) {
      fireEvent.change(box, { target: { value: single } });
      expect(document.querySelector('[data-ask-set-scope]')).toBeNull();
      await askApp.send(single);
      await waitFor(() => expect(effects.dispatched).toContain(single));
    }
    expect(askSetReview()).toBeNull();

    // Typing explicit set wording shows the one-line scope indicator before anything changes.
    for (const [multi, expected] of [
      ['make all of them brighter', 'All 5 photos'],
      ['make the whole set warmer', 'All 5 photos'],
      ['now the others too', 'The other 4 photos'],
    ] as const) {
      fireEvent.change(box, { target: { value: multi } });
      const line = await screen.findByRole('button', { name: new RegExp(`^${expected}\\.`, 'u') }, { timeout: 10_000 });
      expect(line.textContent).toBe(expected);
    }
    expect(effects.clients).toBe(0);
  });

  it('keeps the review open for Undo All after Keep All beside a photo, excludes the open photo for "the others", and lets "undo it" reach the open photo over live drafts', { timeout: 60_000 }, async () => {
    await installKeepAndUndo();
    besidePPhotoNoScope();
    await askApp.send('make the others warmer');
    await waitFor(() => expect(askSetReview()).not.toBeNull(), { timeout: 10_000 });
    await waitFor(() => expect(effects.lastController?.view.preparing).toBe(false), { timeout: 10_000 });
    // "the others" excludes the open photo (Jar 1), drafting only the other 4 photos.
    expect(effects.lastController!.view.tiles.map(tile => tile.projectRefId)).toEqual(['photo-2', 'photo-3', 'photo-4', 'photo-5']);

    // Over live unkept drafts with one photo open, "undo it" is not hijacked by the set.
    expect(effects.lastController!.takesWords('undo it', true)).toBe(false);
    expect(effects.lastController!.takesWords('undo this photo', true)).toBe(false);

    // Keep All beside that same open photo keeps the review open (Undo All stays reachable).
    await act(() => effects.lastController!.keepAll());
    await waitFor(() => expect(effects.lastController!.view.settled).toBe(true));
    expect(effects.lastController!.view.open).toBe(true);
    expect(effects.lastController!.view.undoAllCount).toBe(4);
    expect(askSetReview()).not.toBeNull();

    // Switching to another photo retires the settled set.
    askApp.openPhoto('Jar 3', P_SIBLING);
    await waitFor(() => expect(effects.lastController!.view.open).toBe(false));
    expect(askSetReview()).toBeNull();
  });
});
