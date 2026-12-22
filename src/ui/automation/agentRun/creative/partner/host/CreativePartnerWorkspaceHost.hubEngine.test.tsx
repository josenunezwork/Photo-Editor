// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { registerHubAskPhotoOpener } from '@/lib/shell/askEntryRouting';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetReviewSurfaceProps } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetRequest } from '@/ui/automation/agentRun/creative/partner/useDeferredAskSet';
import { GENERAL_IMAGE_COPY, generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// Ask beside a project page, on a held photo no editor tab shows: an engine request must reach the engine's send card
// on that photo, never the request form that cannot find a photo to send.

type CanvasEngine = NonNullable<CanvasActions['generalImage']>;
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  openFileByMode: vi.fn(),
  createSample: vi.fn(async () => true),
  flattenImage: vi.fn(),
  showToast: vi.fn(),
  // As the canvas does: no photo in the editor, nothing to capture. With one it would read it; here it never settles,
  // so the test stops at the moment the engine is about to read the photo.
  capture: vi.fn<CanvasEngine['capture']>(),
  propose: vi.fn<GeneralImageWorkerPort['propose']>(),
  /** Runs between the choice being offered and Open Photo being pressed. */
  beforeChoice: vi.fn(),
}));
const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'hub-engine-test', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {} } };
});
vi.mock('@/lib/automation/generalImage/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...actual,
    createGeneralImageWorkerClient: (): GeneralImageWorkerPort => ({
      status: async () => status,
      deliveryGateStatus: async () => ({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 }),
      propose: effects.propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }),
  };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: effects.capture },
    openFileByMode: effects.openFileByMode, createSample: effects.createSample, flattenImage: effects.flattenImage, showToast: effects.showToast };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));
// The set review's own surface has its own tests; here its "Review in Image Engine…" button is what matters.
vi.mock('@/ui/automation/agentRun/creative/partner/AskSetRuntime', () => ({
  AskSetRuntime: ({ request, visible, engineCost }: { request: AskSetRequest; visible: boolean; engineCost: AskSetReviewSurfaceProps['engineCost'] }) =>
    engineCost && request.intent?.engineStepWords && visible
      ? <button onClick={() => { const text = request.intent!.engineStepWords!; if (engineCost.needsPhotoChoice?.()) { effects.beforeChoice(); engineCost.onOpenEngine(text, 'held-3'); } else engineCost.onOpenEngine(text); }}>{ASK_SET_REVIEW_COPY.openEngineButton}</button> : null,
}));

function session(): CreativePartnerCanvasSessionV1 {
  // No photo of its own beside the page: the unbound view, as Ask shows it there.
  const unbound = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
  const view = { ...unbound, actions: { ...unbound.actions, submit: { enabled: false, reason: 'needs-source' as const }, steer: { enabled: false, reason: 'needs-source' as const } } };
  const client = { getView: () => view, subscribe: () => () => undefined, getReviewedRegions: () => null, dispatch: vi.fn(() => ({ code: 'accepted' as const })) };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  return {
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
}

const project = {
  id: 'hub-engine-project', name: 'Shop photos', createdAt: 1, updatedAt: 1,
  documents: [1, 2, 3].map(n => ({
    id: `held-${n}`, title: `Held ${n}`, width: 400, height: 300, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `held-tile-${n}` },
  })),
};
const words = 'replace the background with a beach';
let releaseOpener: () => void = () => undefined;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  effects.createSession.mockResolvedValue(session());
  effects.capture.mockImplementation(() => useEditorStore.getState().document ? new Promise(() => {}) : Promise.resolve(null));
  generalImageSessionSetup.set({
    pairingAddress: `http://127.0.0.1:48732/#${'a'.repeat(64)}`, sharePreviews: false, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null,
  });
  // What "Fix with Ask" on the page's need-you row does: Ask beside the page, on the group's first held photo.
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id });
  useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);
  rememberProjectPhotoSelection(project.id, ['held-2']);
});

afterEach(() => {
  releaseOpener();
  cleanup();
  generalImageSessionSetup.clear();
  rememberProjectPhotoSelection(project.id, []);
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, open: false });
  useLibraryStore.setState({ projects: [] });
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** The project page's opener, as `ProjectDetail` registers it: the photo opens in an editor tab and the page closes. */
function registerPage(result: 'opened' | 'reported' | 'failed' | 'gone' = 'opened') {
  const opened: string[] = [];
  const said: string[] = [];
  const photo = createBlankDocument(400, 300, 'Held 2');
  releaseOpener = registerHubAskPhotoOpener(project.id, {
    open: async refId => {
      opened.push(refId);
      if (result === 'opened') useEditorStore.setState({ document: photo, hubOpen: false });
      return result;
    },
    say: message => { said.push(message); },
  });
  return { opened, said, photo };
}

async function send(text: string) {
  renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: text } });
  // Its label says where Send goes: these words start a set review beside the page, which is neither this device's
  // edit nor the engine, so it is the neutral name; the older names stay accepted for a route a later change may name.
  fireEvent.click(screen.getByRole('button', { name: name => name === ASK_COPY.submit || name === ASK_COPY.submitEngine }));
}

async function askForTheEngine() {
  await send(words);
  fireEvent.click(await screen.findByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
}

it('opens the held photo and ends on the send card with its cap, not on a request form with no photo', async () => {
  const { opened, photo } = registerPage();
  await askForTheEngine();

  const card = await screen.findByRole('region', { name: CARD.region });
  const send = within(card).getByRole<HTMLButtonElement>('button', { name: CARD.sendWithPhoto });
  await waitFor(() => expect(send.disabled).toBe(false));
  // The card states the most the planner may spend before anything leaves the device.
  expect(card.textContent).toContain(generalImageMoney(900_000));
  expect(effects.capture).not.toHaveBeenCalled();

  fireEvent.click(send);
  await waitFor(() => expect(effects.capture).toHaveBeenCalledOnce());
  // Beside the page this found no photo and fell back to the request form that cannot proceed.
  await waitFor(() => expect(screen.queryAllByText(GENERAL_IMAGE_COPY.noSource)).toHaveLength(0));
  expect(screen.getByRole('region', { name: CARD.region })).toBe(card);
  // The engine reads the held photo, opened in the editor where the person sees it, and Ask followed it there.
  expect(opened).toEqual(['held-2']);
  expect(useEditorStore.getState().document).toBe(photo);
  expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, hubAskProjectId: null, projectScopeId: null });
  expect(effects.propose).not.toHaveBeenCalled();
});

it('keeps the request words for the send card on the opened photo', async () => {
  const { photo } = registerPage();
  await askForTheEngine();

  const card = await screen.findByRole('region', { name: CARD.region });
  expect(useEditorStore.getState().document).toBe(photo);
  expect(card.textContent).toContain(words);
  expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
});

it('takes the photo the person chose for a set when none is selected, and ends on its send card with nothing sent', async () => {
  rememberProjectPhotoSelection(project.id, []);
  const { opened, said } = registerPage();
  await askForTheEngine();
  await screen.findByRole('region', { name: CARD.region });
  expect(opened).toEqual(['held-3']);
  expect(said).toEqual([]);
  expect(effects.propose).not.toHaveBeenCalled();
});

it('never swaps the chosen photo for the open one when the page has gone', async () => {
  rememberProjectPhotoSelection(project.id, []);
  const { opened } = registerPage();
  effects.beforeChoice.mockImplementationOnce(() => { releaseOpener(); });
  await askForTheEngine();
  await screen.findByText(ASK_ENTRY_COPY.engineOpenFailed);
  expect(opened).toEqual([]);
  expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
});

it('stays beside the page and says why when the photo cannot be opened', async () => {
  const { opened, said } = registerPage('failed');
  await askForTheEngine();
  await waitFor(() => expect(said).toEqual([ASK_ENTRY_COPY.engineOpenFailed]));
  expect(opened).toEqual(['held-2']);
  expect(screen.queryByRole('region', { name: CARD.region })).toBeNull();
  expect(screen.queryAllByText(GENERAL_IMAGE_COPY.noSource)).toHaveLength(0);
  expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe(project.id);
});

// No request typed beside the page was found to reach an automatic hand-off (the set route answers them first); these
// pin that none of them opens a photo, and the host's `how === 'person'` condition keeps any that do on their old path.
it.each([
  ['Put it on a beach'], ['make it look like a watercolor painting'], ['add a soft shadow under the product'],
  ['Remove the background and put it on marble'],
])('never opens a photo by itself for a hand-off no click made (%s)', async text => {
  const { opened } = registerPage();
  await send(text);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(opened).toEqual([]);
  expect(useEditorStore.getState().document).toBeNull();
  expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe(project.id);
});

it('Try a Sample opens the plain sample photo with starters beside it: no layered design, no flatten, no toast', async () => {
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: null });
  rememberProjectPhotoSelection(project.id, []);
  useLibraryStore.setState({ hubProjectId: null });
  useEditorStore.setState({ document: null, hubOpen: false });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['sample']) })));
  const view = creativeAssignmentViewFixtureV1({ brief: null });
  effects.openFileByMode.mockImplementation(async (file: File) => {
    const current = session();
    effects.createSession.mockResolvedValue({ ...current, client: { ...current.client, getView: () => view } });
    useEditorStore.setState({ document: createBlankDocument(640, 400, file.name), hubOpen: false });
    return { opened: true };
  });
  try {
    renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
    fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.trySample }));
    await waitFor(() => expect(effects.openFileByMode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Citrus still life.jpg', type: 'image/jpeg' }), 'open'));
    await waitFor(() => expect(document.querySelectorAll('button[data-ask-job-row]').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: ASK_COPY.trySample })).toBeNull();
    expect(effects.createSample).not.toHaveBeenCalled();
    expect(effects.flattenImage).not.toHaveBeenCalled();
    expect(effects.showToast).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
