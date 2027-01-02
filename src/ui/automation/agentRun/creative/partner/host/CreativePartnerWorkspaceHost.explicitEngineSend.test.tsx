// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import type { AskWish } from '@/lib/automation/askFace/askFace';
import { handoffAskReferenceOnSubmit, hasAskReferenceFor, peekAskReference, resetAskReferenceAttachmentState, stageAskReference } from '@/ui/automation/agentRun/creative/partner/askReferenceAttachmentState';
import { askRoads } from '@/ui/canvas/ask-face-lazy/askRoads';
import { rememberDesks, rememberKeptWish } from '@/lib/automation/askFace/editBefore';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider, useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { ASK_NUMBERS_COPY } from '@/ui/automation/agentRun/creative/partner/askNumbersCopy';
import { registerCableProbe } from '@/ui/canvas/findSpecksState';
import { personCommands } from '@/ui/layout/menuBar/personCommands';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { recordAskKeepCommand } from './askDocumentConversations';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/test/askLateModules';

const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  connection: null as null | { phase: 'absent' | 'found' | 'connected'; worker: GeneralImageWorkerStatus | null; needsReconnect: boolean },
  handProviders: null as null | Promise<readonly CreativePartnerProviderV1[]>,
  handProviderSettled: 0,
  writersAsked: 0,
  writerKind: 'cli' as 'cli' | 'local',
}));

vi.mock('@/lib/automation/program/writeProgram', async importOriginal => ({
  ...await importOriginal<object>(), programWriters: () => { effects.writersAsked += 1; return Promise.resolve([effects.writerKind === 'cli' ? { id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' } : { id: 'ollama:one', label: 'one', kind: 'local', billing: 'free', availability: 'offered' }]); },
}));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', () => ({
  agentBrowserProviderTurnAvailable: () => effects.handProviders !== null,
}));
vi.mock('@/lib/automation/provider/creativePartnerBrowserTurn', () => ({
  creativePartnerKeyedProvidersV1: () => (effects.handProviders ?? Promise.resolve([])).then(providers => {
    effects.handProviderSettled += 1;
    return providers;
  }),
}));

const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'explicit-engine-send', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: { provider: 'gemini', model: 'image-model', maxCostMicrosPerCall: 250_000, executionRevision: 'gemini-image-v1' },
};

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  const real = actual.generalImageConnection;
  return {
    ...actual,
    probeEngineOnAskOpen: async () => {},
    generalImageConnection: { ...real, discover: async () => {}, get: () => effects.connection ?? real.get() },
  };
});
vi.mock('@/lib/automation/generalImage/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/client')>();
  return {
    ...actual,
    createGeneralImageWorkerClient: (): GeneralImageWorkerPort => ({
      status: async () => status,
      deliveryGateStatus: async () => ({
        version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1,
      }),
      propose: vi.fn(),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => {}),
    }),
  };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = {
    createCreativePartnerSession: effects.createSession,
    sampleMergedPixels: () => null,
    generalImage: { capture: vi.fn(async () => null) },
  };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function sessionFor(view: ReturnType<typeof creativeAssignmentViewFixtureV1>) {
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const keep = vi.fn(async (review: { reviewId: string }) => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const }));
  const client = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null,
    dispatch,
  };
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
    provider: {
      getView: () => provider,
      subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn(),
    },
    protection: {
      getView: () => protection,
      subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource: async () => ({ code: 'admitted' }),
    keep,
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
  return { session, dispatch, keep };
}

function idleSession() {
  const fixture = creativeAssignmentViewFixtureV1({ brief: null });
  return sessionFor({ ...fixture, actions: { ...fixture.actions, steer: { enabled: false, reason: 'invalid-input' } } });
}

const token = 'a'.repeat(64);
const setup = (paid: boolean) => ({
  pairingAddress: `http://127.0.0.1:48732/#${token}`, sharePreviews: true, maxModelCostMicros: 900_000,
  pace: 'until-accepted', allowImageServices: paid, maxImageCostMicros: paid ? 250_000 : 0, imageServiceName: paid ? 'gemini / image-model' : null,
} as const);

/** The menus' free repairs, as the open editor registers them. */
const TAKES_OUT = [{ id: 'editor.edit.content-aware-fill', title: 'Content-Aware Fill', group: 'Edit', enabled: true, run: () => undefined }], NO_MORE: typeof TAKES_OUT = [];
function Repairs({ extra = NO_MORE }: { readonly extra?: typeof TAKES_OUT }) {
  const { registerCommands } = useEditorCommandRegistry();
  useEffect(() => {
    const tool = (id: 'heal' | 'clone', title: string) => ({ id: `tool:${id}`, title, group: 'Tools', enabled: true, run: () => { useEditorStore.getState().setActiveTool(id); } });
    return registerCommands([tool('heal', 'Healing Brush'), tool('clone', 'Clone Stamp'),
      { id: 'editor.image.restore-old-photo', title: 'Restore Old Photo…', group: 'Image', enabled: true, run: () => undefined }, ...extra]).release;
  }, [extra, registerCommands]);
  return null;
}

async function renderAskHost(custom?: ReturnType<typeof sessionFor>, beside: ReactNode = null) {
  const { session, dispatch, keep } = custom ?? idleSession();
  effects.createSession.mockResolvedValue(session);
  const document = createBlankDocument(100, 100, 'Product'), layerId = document.layers[0]!.id;
  useEditorStore.setState({ document, activeLayerId: layerId, activeEditTarget: { kind: 'layer', layerId } });
  renderStrict(
    <EditorCommandRegistryProvider>
      {beside}
      <TooltipProvider>
        <CreativePartnerWorkspaceHost active presentation="column" />
      </TooltipProvider>
    </EditorCommandRegistryProvider>,
  );
  const composer = await screen.findByRole('textbox');
  await act(async () => {
    await vi.dynamicImportSettled();
    await new Promise(resolve => setTimeout(resolve, 50));
  });
  return { composer, dispatch, keep };
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  effects.connection = null;
  effects.handProviders = null;
  effects.handProviderSettled = 0;
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useEditorStore.setState({ document: null, hubOpen: false });
  vi.restoreAllMocks();
});

describe('Ask explicit image-engine send', () => {
  const request = 'Use the image engine to make the photo a little warmer.';

  it('shows the engine route while typing and opens the Send card on the first click of Send', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    generalImageSessionSetup.set(setup(true));
    const { composer, dispatch } = await renderAskHost();

    fireEvent.change(composer, { target: { value: request } });
    expect(document.querySelector('[data-ask-route-line]')?.textContent).toBe(`${ASK_ROUTE_LINE_COPY.engine(null)}${ASK_ROUTE_LINE_COPY.upTo(250_000, 'Gemini')}`);
    const sendButton = screen.getByTestId('drive-ask-send') as HTMLButtonElement;
    expect(sendButton.getAttribute('aria-label')).toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(sendButton.getAttribute('data-ask-send-kind')).toBe('engine');
    expect(sendButton.disabled).toBe(false);

    fireEvent.click(sendButton);
    await waitFor(() => expect(document.querySelector('[data-general-image-send-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    await waitFor(() => expect(document.querySelector('[data-general-image-send-primary]')).not.toBeNull(), { timeout: 10_000 });
    expect(document.querySelector('[data-general-image-send-card="true"]')?.textContent).toContain(request);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('opens the Send card on a single Enter press in the composer, matching the button', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    generalImageSessionSetup.set(setup(true));
    const { composer, dispatch } = await renderAskHost();

    fireEvent.change(composer, { target: { value: request } });
    expect(document.querySelector('[data-ask-route-line]')?.textContent).toBe(`${ASK_ROUTE_LINE_COPY.engine(null)}${ASK_ROUTE_LINE_COPY.upTo(250_000, 'Gemini')}`);

    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('[data-general-image-send-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    await waitFor(() => expect(document.querySelector('[data-general-image-send-primary]')).not.toBeNull(), { timeout: 10_000 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('shows a window only a person opens before the Send card, opens it by the press alone, and keeps it from programs', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    generalImageSessionSetup.set(setup(true));
    const open = vi.fn(), registered: { current: () => readonly { id: string }[] } = { current: () => [] };
    const Registry = () => { registered.current = useEditorCommandRegistry().getCommands; return <Repairs />; };
    personCommands.publish([
      { id: 'editor.file.new-from-photos', title: 'New Collage from Photos', group: 'File', enabled: true, humanOnly: true, opensWindow: true, run: open },
      { id: 'editor.file.save-all', title: 'Save All', group: 'File', enabled: true, humanOnly: true, run: open },
    ]);
    const { composer, dispatch } = await renderAskHost(undefined, <Registry />);
    fireEvent.change(composer, { target: { value: 'make a collage of these' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    const button = await screen.findByRole('button', { name: /New Collage from Photos/u });
    expect(document.querySelector('[data-general-image-send-card="true"]')).toBeNull();
    // The paid way stays one press away, below the window.
    expect(button.compareDocumentPosition(document.querySelector('[data-ask-help="engine"]')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(open).not.toHaveBeenCalled();
    expect(registered.current().map(({ id }) => id)).toEqual(['tool:heal', 'tool:clone', 'editor.image.restore-old-photo']);
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'keep' }));
    personCommands.publish([]);
  });

  it('opens the Send card on one click when the engine is paired by offer without a remembered setup', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    generalImageSessionSetup.offer(token);
    const { composer, dispatch } = await renderAskHost();

    fireEvent.change(composer, { target: { value: request } });
    expect(document.querySelector('[data-ask-route-line]')?.textContent).toBe(ASK_ROUTE_LINE_COPY.engine(null));
    const sendButton = screen.getByTestId('drive-ask-send') as HTMLButtonElement;
    expect(sendButton.getAttribute('aria-label')).toBe(ASK_OFFER_COPY.reviewInEngine);

    fireEvent.click(sendButton);
    await waitFor(() => expect(document.querySelector('[data-general-image-send-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps plain on-device words on this device and omits the on-device hint for an engine-named request when the engine is not connected', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    generalImageSessionSetup.set(setup(true));
    const { composer } = await renderAskHost();

    fireEvent.change(composer, { target: { value: 'Make the photo a little warmer.' } });
    expect(document.querySelector('[data-ask-route-line]')?.textContent).toBe(ASK_ROUTE_LINE_COPY.onDevice);
    expect((screen.getByTestId('drive-ask-send') as HTMLButtonElement).getAttribute('aria-label')).toBe(ASK_COPY.submit);

    cleanup();
    effects.connection = { phase: 'absent', worker: null, needsReconnect: false };
    const { composer: disconnectedComposer } = await renderAskHost();
    fireEvent.change(disconnectedComposer, { target: { value: request } });
    expect(document.querySelector('[data-ask-route-line]')).toBeNull();
  });

  it('routes "the wall is blotchy" to the brush card even after a kept local edit', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    effects.handProviders = Promise.resolve(['openai']);
    generalImageSessionSetup.set(setup(true));
    const keptView = creativeAssignmentViewFixtureV1({ publication: 'committed' });
    const { composer, dispatch } = await renderAskHost(sessionFor(keptView));

    const readsBefore = effects.handProviderSettled;
    fireEvent.change(composer, { target: { value: 'the wall is blotchy' } });
    await waitFor(() => expect(effects.handProviderSettled).toBeGreaterThan(readsBefore));
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-ask-route-line]')).toBeNull();
    fireEvent.keyDown(composer, { key: 'Enter' });

    await waitFor(() => expect(document.querySelector('[data-ask-hand-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    expect(document.querySelector('[data-general-image-send-card="true"]')).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('opens the brush card with the waiting-draft guard for "iron the shirt" without auto-keeping an unkept draft', async () => {
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    effects.handProviders = Promise.resolve(['openai']);
    generalImageSessionSetup.set(setup(true));
    const waitingView = await creativeAssignmentCheckedViewFixtureV1();
    const { composer, dispatch, keep } = await renderAskHost(sessionFor(waitingView));

    const readsBefore = effects.handProviderSettled;
    fireEvent.change(composer, { target: { value: 'iron the shirt' } });
    await waitFor(() => expect(effects.handProviderSettled).toBeGreaterThan(readsBefore));
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-ask-route-line]')).toBeNull();
    fireEvent.keyDown(composer, { key: 'Enter' });

    await waitFor(() => expect(document.querySelector('[data-ask-hand-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    expect(document.querySelector('[data-ask-hand-send="true"]')).toBeNull();
    expect(keep).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('recomputes the route line and send button once the brush provider key finishes loading asynchronously', async () => {
    let resolveKeys!: (providers: readonly CreativePartnerProviderV1[]) => void;
    effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
    effects.handProviders = new Promise(resolve => { resolveKeys = resolve; });
    generalImageSessionSetup.set(setup(true));
    const { composer, dispatch } = await renderAskHost();

    fireEvent.change(composer, { target: { value: 'iron the shirt' } });
    expect(document.querySelector('[data-ask-route-line]')).not.toBeNull();
    expect(screen.getByTestId('drive-ask-send').getAttribute('data-ask-send-kind')).toBe('engine');

    await act(async () => { resolveKeys(['openai']); await Promise.resolve(); });
    await waitFor(() => expect(document.querySelector('[data-ask-route-line]')).toBeNull(), { timeout: 5_000 });
    expect(screen.getByTestId('drive-ask-send').getAttribute('data-ask-send-kind')).not.toBe('engine');

    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('[data-ask-hand-card="true"]')).not.toBeNull(), { timeout: 10_000 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('offers the free repair on this device first, with a key and a paid engine as without them', async () => {
    const probed = vi.fn(async () => ({ count: 2 })), unregister = registerCableProbe(probed);
    const numbersSaid = new RegExp(`${ASK_NUMBERS_COPY.unread}|${ASK_NUMBERS_COPY.fault.stain.none}`, 'u');
    const wishes: Readonly<Record<string, string>> = {
      'get rid of the cable': 'cables', 'remove the power lines': 'cables', 'take the wires out': 'cables',
      'remove the scratches': 'Restore Old Photo', 'fix the dents': 'healing brush', 'clean the dust off the table': 'healing brush', 'remove the logo': 'Clone Stamp',
      'take out the stain': 'numbers', 'clean the stain off the shirt': 'numbers', 'remove the spot on the wall': 'numbers',
    };
    /** The first offer: a card that would send something, or one of the free ways on this device. */
    const firstOffer = async (words: string, keyed: boolean): Promise<string> => {
      cleanup();
      probed.mockClear();
      useEditorStore.getState().setActiveTool('move');
      effects.connection = { phase: keyed ? 'connected' : 'absent', worker: keyed ? status : null, needsReconnect: false };
      effects.handProviders = keyed ? Promise.resolve(['openai']) : null;
      if (keyed) generalImageSessionSetup.set(setup(true)); else generalImageSessionSetup.clear();
      const { composer } = await renderAskHost(undefined, <Repairs />);
      fireEvent.change(composer, { target: { value: words } });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
      fireEvent.keyDown(composer, { key: 'Enter' });
      await act(async () => { await vi.dynamicImportSettled(); await new Promise(resolve => setTimeout(resolve, 250)); });
      // The numbers' own part loads with the first wish that needs it.
      if (wishes[words] === 'numbers') await waitFor(() => expect(document.body.textContent).toMatch(numbersSaid), { timeout: 5_000 });
      if (document.querySelector('[data-ask-hand-card="true"], [data-general-image-send-card="true"]')) return 'sends';
      const said = document.body.textContent, engine = document.querySelector('[data-ask-help="engine"]'), tools = screen.queryAllByRole('button', { name: /Restore Old Photo|Clone Stamp/u })[0];
      if (engine && tools && engine.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING) return 'engine first';
      return probed.mock.calls.length > 0 ? 'cables' : numbersSaid.test(said) ? 'numbers'
        : useEditorStore.getState().activeTool === 'heal' ? 'healing brush' : ['Restore Old Photo', 'Clone Stamp'].find(name => screen.queryAllByRole('button', { name: new RegExp(name, 'u') }).length > 0) ?? said;
    };
    const seen: Record<string, readonly string[]> = {};
    for (const words of Object.keys(wishes)) seen[words] = [await firstOffer(words, false), await firstOffer(words, true)];
    unregister();
    expect(seen).toEqual(Object.fromEntries(Object.entries(wishes).map(([words, way]) => [words, [way, way]])));
  }, 60_000);
});

describe('the box of the panel with the new Ask on', () => {
  const wish = 'Put a small red dot into each corner', bar = () => useProgramBoxWindow.getState();
  beforeEach(() => { effects.writersAsked = 0; useProgramBoxWindow.setState({ on: true, isNew: false, begun: null, open: false, isAlive: false, asked: false, older: false, wish: '', files: null, wantsEarlier: false, unsaid: '' }); });
  afterEach(() => { useProgramBoxWindow.setState({ on: false, open: false, isAlive: false, asked: false, wish: '', wantsEarlier: false }); });
  const say = (composer: HTMLElement, words: string) => { fireEvent.change(composer, { target: { value: words } }); fireEvent.keyDown(composer, { key: 'Enter' }); };
  /** The host, once it knows that an account is there. */
  const renderWithAccount = async (beside?: ReactNode, custom?: ReturnType<typeof sessionFor>) => { const host = await renderAskHost(custom, beside); await waitFor(() => expect(effects.writersAsked).toBeGreaterThan(0), { timeout: 10_000 }); fireEvent.focus(window); await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); }); return host; };
  const paidEngine = () => { effects.connection = { phase: 'connected', worker: status, needsReconnect: false }; generalImageSessionSetup.set(setup(true)); };
  const sendCard = () => document.querySelector('[data-general-image-send-card="true"]');
  const box = () => (screen.getByRole('textbox') as HTMLTextAreaElement).value, line = () => document.querySelector('[data-ask-route-line]')?.textContent;
  const SHORT = 'Claude gets your words and a small picture, with your own sign-in.', road = { looks: 0, sent: [] as AskWish[], wait: Promise.resolve() }, make = askRoads.make;
  beforeEach(() => {
    Object.assign(road, { looks: 0, sent: [], wait: Promise.resolve() });
    askRoads.make = () => ({
      sends: async () => { road.looks += 1; await road.wait; return { short: () => SHORT, full: () => SHORT, pictures: [new Uint8Array(1)], text: () => '' }; },
      begin: (asked) => { road.sent.push(asked); return { leave: () => undefined } as never; },
    });
  });
  afterEach(() => { askRoads.make = make; });

  it('with the setting off opens the panel’s own Send card as ever, looks for no account and opens no bar', async () => {
    useProgramBoxWindow.setState({ on: false });
    paidEngine();
    const { composer, dispatch } = await renderAskHost();
    say(composer, wish);
    await waitFor(() => expect(sendCard()?.textContent).toContain(wish), { timeout: 5_000 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(bar()).toMatchObject({ asked: false, open: false, wish: '' });
    expect(effects.writersAsked).toBe(0);
  });

  it('puts the words into the bar and sends nothing before the first card was read, also where the paid engine is set up', async () => {
    useProgramBoxWindow.setState({ isNew: true });
    paidEngine();
    const { composer, dispatch } = await renderWithAccount();
    fireEvent.change(composer, { target: { value: wish } });
    expect(line()).toBe('Opens under your photo · nothing is sent yet');
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(bar()).toMatchObject({ asked: true, open: true, wish, files: null, begun: null }));
    await waitFor(() => expect(box()).toBe(''));
    expect(road).toMatchObject({ looks: 0, sent: [] });
    expect(dispatch).not.toHaveBeenCalled();
    expect(sendCard()).toBeNull();
  });

  it('sends with one press what the box has named, and nothing that it has not', async () => {
    const { composer } = await renderWithAccount(), named = `${SHORT} Look First`;
    let look!: () => void;
    road.wait = new Promise((done) => { look = done; });
    // Not looked at yet: the words stay, nothing goes, and no other window opens. Once it is said, the press is asked for again.
    fireEvent.change(composer, { target: { value: wish } });
    await waitFor(() => expect(road.looks).toBeGreaterThan(0));
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(line()).toBe('Looking at what you have. Nothing is sent yet.'));
    expect([box(), bar().open, road.sent]).toEqual([wish, false, []]);
    const held = setInterval(() => { fireEvent.keyDown(composer, { key: 'Enter', repeat: true }); }, 33);
    look();
    await waitFor(() => expect(line()).toBe(`${SHORT} Return sends it now. Look First`));
    // A quick second tap, and the key held down for longer than the line needs to be read.
    fireEvent.keyDown(composer, { key: 'Enter' });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    clearInterval(held);
    expect([box(), bar().open, road.sent]).toEqual([wish, false, []]);
    fireEvent.change(composer, { target: { value: `${wish} now` } });
    fireEvent.change(composer, { target: { value: wish } });
    // Another picture of the photo by now than the one that was named.
    act(() => { const { document: open, setDocument } = useEditorStore.getState(); setDocument({ ...open!, revision: open!.revision + 1 }); fireEvent.keyDown(composer, { key: 'Enter' }); });
    await waitFor(() => expect(bar()).toMatchObject({ open: true, begun: null }));
    expect(road.sent).toEqual([]);
    act(() => { useProgramBoxWindow.setState({ open: false }); });
    fireEvent.change(composer, { target: { value: wish } });
    await waitFor(() => expect(line()).toBe(named));
    fireEvent.keyDown(composer, { key: 'Enter' });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(box()).toBe(''));
    expect(road.sent).toEqual([{ words: wish, files: null, pictures: true }]);
    expect(bar()).toMatchObject({ open: true, isAlive: true, begun: { words: wish } });
  });

  it('sends nothing by a press that was held back while the photo was read, if what is sent was not said before it', async () => {
    const idle = creativeAssignmentViewFixtureV1({ brief: null }), heard = new Set<() => void>();
    let now: typeof idle = { ...idle, sourceStatus: 'changed', actions: { ...idle.actions, submit: { enabled: false, reason: 'stale-source' }, steer: { enabled: false, reason: 'stale-source' } } }, look!: () => void;
    const custom = sessionFor(idle);
    Object.assign(custom.session.client, { getView: () => now, subscribe: (listener: () => void) => { heard.add(listener); return () => heard.delete(listener); } });
    const admitted = () => { act(() => { now = { ...idle, viewRevision: idle.viewRevision + 1 }; for (const listener of heard) listener(); }); };
    const { composer } = await renderWithAccount(undefined, custom);
    road.wait = new Promise((done) => { look = done; });
    fireEvent.change(composer, { target: { value: wish } });
    await waitFor(() => expect(road.looks).toBeGreaterThan(0));
    fireEvent.keyDown(composer, { key: 'Enter' });
    look();
    await waitFor(() => expect(line()).toContain(SHORT));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    expect(road.sent).toEqual([]);
    admitted();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    expect([box(), bar().open, road.sent]).toEqual([wish, false, []]);
    expect(line()).toContain('Return sends it now.');
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(road.sent).toHaveLength(1));
  });

  it('sends an image that was added in the box along with the open photo, and gives it back with the words', async () => {
    const { composer } = await renderWithAccount(), id = useEditorStore.getState().document!.id, image = new File(['x'], 'logo.png'), added = { file: image, name: 'logo.png', width: 40, height: 40 };
    act(() => { stageAskReference(id, added); });
    fireEvent.change(composer, { target: { value: wish } });
    await waitFor(() => expect(line()).toContain(SHORT));
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(bar()).toMatchObject({ open: true, begun: { words: wish }, added: { file: image } }));
    expect(road.sent).toEqual([{ words: wish, files: null, pictures: true, added: image }]);
    expect(hasAskReferenceFor(id, 'other words', '')).toBe(false);
    act(() => { bar().added!.back(); });
    expect(hasAskReferenceFor(id, 'other words', '')).toBe(true);
    act(() => { resetAskReferenceAttachmentState(); });
  });

  it('says of an added image what the press will do with it, and never that it stayed here while it would go', async () => {
    paidEngine();
    const { composer } = await renderWithAccount(), id = useEditorStore.getState().document!.id, image = new File(['x'], 'logo.png');
    const ofImage = (): string => [...document.querySelectorAll('[data-ask-reference-route], [data-ask-reference-unused]')].map(one => one.textContent).join(' ');
    let look!: () => void;
    act(() => { stageAskReference(id, { file: image, name: 'logo.png', width: 40, height: 40 }); handoffAskReferenceOnSubmit(id, 'make it warmer'); });
    await waitFor(() => expect(ofImage()).toContain('Stayed on this device.'), { timeout: 5_000 });
    road.wait = new Promise((done) => { look = done; });
    fireEvent.change(composer, { target: { value: wish } });
    await waitFor(() => expect(road.looks).toBeGreaterThan(0));
    expect(ofImage()).toBe('');
    fireEvent.keyDown(composer, { key: 'Enter' });
    // The press sent nothing, so nothing counts down to "stayed on this device" either.
    expect(peekAskReference(id, wish)).toBeNull();
    look();
    await waitFor(() => expect(line()).toContain(SHORT));
    expect([ofImage(), road.sent]).toEqual(['Goes with your words when you send', []]);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(road.sent).toEqual([{ words: wish, files: null, pictures: true, added: image }]));
    act(() => { resetAskReferenceAttachmentState(); });
  });

  it('leaves every wish to the panel that this Mac does whole, and says of the others when a part could have been done here', async () => {
    const { composer, dispatch } = await renderWithAccount(<Repairs extra={TAKES_OUT} />), isNew = /Looking at what you have|Opens under your photo|Claude gets your words/u, part = 'This Mac can do only a part of it by itself, so all of it goes to Ask.';
    // Written down before anybody looked which way each goes; with the setting off the Mac app did all of these here.
    const here = ['make it warmer and add a little grain', 'golden hour', 'white background, square, 10% margin', 'make it better', 'fix the lighting', 'fix the colors', 'open the shadows', 'recover the highlights', "it's greenish", 'teal and orange',
      'less red', 'noir', 'cinematic look at 60 percent', 'pastel', 'moody', 'low key', 'black and white but keep the red', 'film grain', 'glow', 'remove the JPEG squares', 'rotate it 3 degrees', 'straighten the walls', 'make the page flat',
      'remove the background', 'blur the background', 'brighten the subject', 'make the subject pop', '20 percent brighter', 'contrast 25', 'half a stop darker', 'brighter, more contrast and a vignette', 'crop to 4:5 and make it warmer', 'more contrast, not in the face',
      'why is it so gray?', 'warmer, less saturated, a little sharper', 'the photo is a bit dull, can you fix it? we need it for the shop', 'cinematic, and crop it to 16:9', 'remove the background and make it square', 'sharpen it and reduce the noise', 'a bit more light on the dog',
      'resize it to 60 wide and sharpen', "make it brighter but don't touch the background", 'brighter but keep the sky as it is', 'make it black and white, except the dog', 'make the collar red', 'take out the stain', 'remove the scratch on the wall', 'the bag has a gray patch', 'flip it horizontally', 'make the dog darker', 'too yellow', 'vintage', 'take the dog out', 'remove the person on the left'];
    const inPart = ['make it warmer and put a price tag on the dog', 'golden hour and add three birds in the sky', 'white background and write SALE on it', 'make it square with a white border', 'crop to 4:5 and leave 10% space', 'white background and a soft shadow', 'white background and remove the dust'];
    const goes = ['put a small red dot into each corner', 'put a party hat on the dog', 'replace the sky with a starry night', 'draw a dotted line around the dog', 'brighten only the label', 'warm up the wood'];
    const wrong: string[] = [], look = async (words: string): Promise<string> => { fireEvent.change(composer, { target: { value: words } }); await act(async () => { await Promise.resolve(); }); return line() ?? ''; };
    for (const words of here) if (isNew.test(await look(words))) wrong.push(`left the Mac: ${words}`);
    for (const words of inPart) if (!(await look(words)).includes(part)) wrong.push(`no word of the part: ${words}`);
    for (const words of goes) { const said = await look(words); if (!isNew.test(said) || said.includes(part)) wrong.push(`${said}: ${words}`); }
    expect(wrong).toEqual([]);
    say(composer, 'golden hour');
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    expect(bar().open).toBe(false);
  }, 60_000);

  it('stays as it was where only a model of this Mac is there', async () => {
    effects.writerKind = 'local';
    try {
      const { composer } = await renderWithAccount();
      fireEvent.change(composer, { target: { value: wish } });
      expect(line() ?? '').not.toMatch(/Opens under your photo|Looking at/u);
      fireEvent.keyDown(composer, { key: 'Enter' });
      await waitFor(() => expect(box()).toBe(''));
      expect(bar()).toMatchObject({ asked: false, open: false });
    } finally { effects.writerKind = 'cli'; }
  });

  it('keeps what this Mac does at once, and a painted mark, with the panel', async () => {
    const { composer, dispatch } = await renderWithAccount();
    say(composer, 'make it brighter');
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const photo = useEditorStore.getState().document!;
    act(() => { setAskMarkedArea({ documentId: photo.id, documentRevision: photo.revision, width: 100, height: 100 } as never, new Float32Array(10_000).fill(1)); });
    say(composer, wish);
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
    expect(bar().open).toBe(false);
  });

  it('gives "a bit less" to the Ask whose edit is the newest one', async () => {
    const { composer } = await renderWithAccount(), step = () => ({ undo: () => undefined, redo: () => undefined, label: 'Step' }), [own, theirs] = [step(), step()], { history } = useEditorStore.getState();
    recordAskKeepCommand(own as never);
    rememberKeptWish(theirs, 'Give the mug a soft glow');
    const after = (undoStack: readonly object[], words: string) => { act(() => { useEditorStore.setState({ history: { ...history, undoStack } as never }); }); fireEvent.change(composer, { target: { value: words } }); };
    const isNew = /Looking at what you have|Opens under your photo|Claude gets your words/u;
    for (const words of ['a bit less', 'half of that', 'stronger']) {
      after([theirs], words);
      await waitFor(() => expect(line() ?? '').toMatch(isNew), { timeout: 4_000 });
      after([theirs, own], words);
      await waitFor(() => expect(line() ?? '').not.toMatch(isNew), { timeout: 4_000 });
    }
    act(() => { useEditorStore.setState({ history }); });
  });

  it('gives "a bit darker" to the Ask whose desk still stands, and else darkens the whole photo by itself', async () => {
    const { composer, dispatch } = await renderWithAccount(), theirs = { undo: () => undefined, redo: () => undefined, label: 'Step' }, { history } = useEditorStore.getState();
    act(() => { useEditorStore.setState({ history: { ...history, undoStack: [theirs] } as never }); });
    rememberDesks([theirs]);
    fireEvent.change(composer, { target: { value: 'A bit darker, please.' } });
    await waitFor(() => expect(line() ?? '').toMatch(/Looking at what you have|Opens under your photo|Claude gets your words/u), { timeout: 4_000 });
    expect(dispatch).not.toHaveBeenCalled();
    rememberDesks([]);
    say(composer, 'A bit darker, please');
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    act(() => { useEditorStore.setState({ history }); });
  });

  it('holds the words while the bar has work, and answers them in the panel after the press for it', async () => {
    paidEngine();
    useProgramBoxWindow.setState({ open: true, isAlive: true });
    const { composer, dispatch } = await renderWithAccount();
    say(composer, wish);
    await screen.findByText('Ask still has work open. Keep it or close it, then send this.');
    expect(box()).toBe(wish);
    expect(dispatch).not.toHaveBeenCalled();
    act(() => { useProgramBoxWindow.setState({ open: false, isAlive: false, wantsEarlier: true }); });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(sendCard()?.textContent).toContain(wish), { timeout: 5_000 });
    expect(bar().open).toBe(false);
  });
});
