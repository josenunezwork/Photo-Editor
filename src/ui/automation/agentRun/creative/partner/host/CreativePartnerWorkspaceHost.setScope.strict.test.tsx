// @vitest-environment jsdom
// Ask's sets in the real host, as the browser mounts it: StrictMode, a photo open, the real deferred set, runtime,
// controller, group run and review. States are reached through the moves the app makes (`askApp`), never by writing
// Ask's scope, hub Ask or the hub's project into a store; the source check at the end holds that.
import { readFileSync } from 'node:fs';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import type { GeneralImageTaskEntry as Entry } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { ASK_SET_HEADER_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { GROUP_ENGINE_COPY } from '@/ui/automation/agentRun/creative/partner/group-engine/groupEngineCopy';
import { askApp, askSetReview, expectSetReviewStays, renderAskHost, resetAskApp } from '@/ui/automation/agentRun/creative/partner/testing/renderAskHost';

type EntryProps = Parameters<typeof Entry>[0];
const effects = vi.hoisted(() => ({ createSession: vi.fn(), reads: [] as string[], clients: 0, entry: null as null | EntryProps,
  sets: [] as { readonly open: boolean; readonly started: boolean; readonly projectId: string | null }[],
  thumbnailReads: [] as Promise<unknown>[] }));
// Records what each render of the real controller showed; it changes nothing the controller does.
vi.mock('@/ui/automation/agentRun/creative/partner/useAskSetController', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/creative/partner/useAskSetController')>();
  return { ...actual, useAskSetController: (options: Parameters<typeof actual.useAskSetController>[0]) => {
    const controller = actual.useAskSetController(options);
    effects.sets.push({ open: controller.view.open, started: controller.view.intent !== null, projectId: controller.view.projectId });
    return controller;
  } };
});
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: vi.fn(async () => null) },
    applyAskSetFullSize: vi.fn(),
    sampleAskSetDocument: async (doc: { readonly id: string }) => {
      effects.reads.push(`open:${doc.id}`);
      return { width: 20, height: 20, data: new Uint8Array(1600).fill(160) };
    } };
  return { useCanvasActions: () => actions, useOptionalCanvasActions: () => actions };
});
// The image engine's panel stands aside; its props carry the engine's Keep into the host, as the real panel's do.
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({
  GeneralImageTaskEntry: (props: EntryProps) => { effects.entry = props; return null; },
}));
// Any engine connection opened before the group card's approval would be a send.
vi.mock('@/lib/automation/generalImage/client', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/client')>(),
  createGeneralImageWorkerClient: () => { effects.clients += 1; return null; },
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
    id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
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
const OFFER = 'Try the same on the other 4 held for size with the image engine';
const groupCard = () => document.querySelector('[data-group-engine-card]');

/** A canvas session that accepts words and drafts nothing: the set path never reaches it. */
async function quietSession() {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const view = { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null, reply: null, presentation: 'live-document' as const };
  const client = { getView: () => view, subscribe: () => () => undefined, getReviewedRegions: () => null,
    dispatch: vi.fn(() => ({ code: 'accepted' as const })) };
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

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(async () => {
  resetAskApp();
  localStorage.clear();
  effects.reads.length = 0;
  effects.clients = 0;
  effects.entry = null;
  effects.sets.length = 0;
  effects.thumbnailReads.length = 0;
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
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
  await quietSession();
  askApp.loadProjects([P, Q]);
});
afterEach(() => {
  cleanup();
  resetAskApp();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const scope = () => useAgentWorkspaceStore.getState();

/** Row 2: Ask open in the editor, Ask beside P's page, then a P photo opened from Review. Hub Ask retires; no scope. */
function besidePPhotoNoScope() {
  askApp.openPhoto('Earlier photo');
  askApp.openAsk();
  askApp.showProjectPage(P.id);
  askApp.openHubAsk(P.id);
  renderAskHost();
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

describe('a typed set in the real Ask host under StrictMode', () => {
  it('H1: a typed set beside a P photo (no scope) shows its five photos and stays', { timeout: 30_000 }, async () => {
    besidePPhotoNoScope();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain('Jar 5');
  });

  it('H2: a typed set beside a P photo while Ask still carries P\'s scope shows and stays (defect b)', { timeout: 30_000 }, async () => {
    besidePPhotoStaleScope();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    expect(askSetReview()!.textContent).toContain('Jar 5');
  });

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

  it('W2 row 12: a hub set on P closes when the hub moves to Q\'s page with a P photo behind it (before: it stayed live, hidden, with Ask\'s header still naming it)', { timeout: 30_000 }, async () => {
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
    // The set is gone, not hidden: Ask's header no longer names it, and the controller holds no set.
    expect(screen.queryAllByText(setLabel)).toEqual([]);
    expect(effects.sets.at(-1)).toEqual({ open: false, started: false, projectId: null });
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

  it('W8: a hub set on P stays live while the hub shows Start over a Q photo, and closes once the Q photo is shown (before: Start closed it)', { timeout: 30_000 }, async () => {
    askApp.openPhoto('Bottle 1', Q_PHOTO);
    askApp.openAsk();
    askApp.showProjectPage(P.id);
    askApp.openHubAsk(P.id);
    renderAskHost();
    await askApp.send(SET_WORDS);
    await expectSetReviewStays();
    const sentBefore = effects.clients;
    askApp.showStart();
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
    // The hub hides the review (Ask has no project there), but the P set is still the one Ask holds.
    expect(effects.sets.at(-1)).toEqual({ open: true, started: true, projectId: P.id });
    expect(screen.getAllByText(ASK_SET_HEADER_COPY.project(P.name, REFS.length)).length).toBeGreaterThan(0);
    act(() => { useEditorStore.getState().setHubOpen(false); });
    await waitFor(() => expect(effects.sets.at(-1)).toEqual({ open: false, started: false, projectId: null }));
    expect(askSetReview()).toBeNull();
    expect(effects.clients).toBe(sentBefore);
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

it('reaches every state through the app\'s own moves: no store write of Ask\'s scope, hub Ask or the hub\'s project', () => {
  for (const file of [
    'src/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost.setScope.strict.test.tsx',
    'src/ui/automation/agentRun/creative/partner/testing/renderAskHost.tsx',
  ]) {
    const source = readFileSync(file, 'utf8');
    expect(source.match(/setState\([^;]*?\b(?:projectScopeId|hubAskProjectId|hubProjectId)\b/g) ?? [], file).toEqual([]);
  }
});
