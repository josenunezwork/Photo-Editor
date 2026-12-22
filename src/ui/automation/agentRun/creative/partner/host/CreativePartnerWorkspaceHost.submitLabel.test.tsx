// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_ENGINE_TURN_COPY } from '@/ui/automation/agentRun/creative/partner/askEngineTurnCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { recordEngineEstimate } from '@/ui/automation/agentRun/generalImage/generalImageEstimate';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// The send button's name must agree with the route line under the box: engine words, device words, an empty box.
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  dispatch: vi.fn(() => ({ code: 'accepted' as const })),
  connection: null as null | { phase: 'checking' | 'absent' | 'found' | 'connected'; worker: GeneralImageWorkerStatus | null; needsReconnect: boolean },
}));
const status: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'route-line', runtime: 'ready',
  provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
};
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  const real = actual.generalImageConnection;
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...real, discover: async () => {}, get: () => effects.connection ?? real.get() } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null };
  return { useCanvasActions: () => actions };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function idleSession() {
  const fixture = creativeAssignmentViewFixtureV1({ brief: null });
  let view = { ...fixture, actions: { ...fixture.actions, steer: { ...fixture.actions.steer, enabled: false } } } as typeof fixture;
  const listeners = new Set<() => void>();
  const dispatch = effects.dispatch;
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
    keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(),
  };
  return {
    session,
    resize: (width: number) => act(() => {
      view = { ...view, viewRevision: view.viewRevision + 1, source: view.source ? { ...view.source, width } : view.source };
      listeners.forEach(listener => listener());
    }),
  };
}


const token = 'a'.repeat(64);
const setup = (paid: boolean) => ({
  pairingAddress: `http://127.0.0.1:48732/#${token}`, sharePreviews: true, maxModelCostMicros: 900_000,
  pace: 'until-accepted', allowImageServices: paid, maxImageCostMicros: paid ? 250_000 : 0, imageServiceName: paid ? 'fixture / image' : null,
} as const);
const line = () => document.querySelector('[data-ask-route-line]')?.textContent ?? null;
const send = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')?.getAttribute('aria-label') ?? null;

async function renderAsk(paid: boolean, phase: 'checking' | 'absent' | 'found' | 'connected' = 'connected', paired = true) {
  effects.connection = { phase, worker: phase === 'connected' ? status : null, needsReconnect: false };
  if (paired) generalImageSessionSetup.set(setup(paid));
  effects.createSession.mockResolvedValue(idleSession().session);
  useEditorStore.setState({ document: createBlankDocument(100, 100, 'Drawn') });
  render(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  return composer;
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  effects.connection = null;
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  effects.dispatch.mockClear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Ask send button name', () => {
  it('says Send to Image Engine exactly when the route line says the engine, and Send for an empty box', async () => {
    const composer = await renderAsk(true);
    expect(send()).toBe(ASK_COPY.submit);
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(line()).toContain(ASK_ROUTE_LINE_COPY.engine(null));
    expect(send()).toBe('Send to Image Engine');
    fireEvent.change(composer, { target: { value: '' } });
    expect(line()).toBeNull();
    expect(send()).toBe(ASK_COPY.submit);
  });
  it('says Send to Image Engine without paid images too', async () => {
    const composer = await renderAsk(false);
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(send()).toBe('Send to Image Engine');
  });
  it('keeps Send for words this device serves', async () => {
    const composer = await renderAsk(true);
    fireEvent.change(composer, { target: { value: 'Make it brighter' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.onDevice);
    expect(send()).toBe(ASK_COPY.submit);
  });
  // Engine-named words open the engine's Send card even with a remembered setup (`engineHandOffFor`), so the press sends
  // nothing yet: the button reads the reply buttons' name for that route, never Send.
  it('says Review and Send… while typing an engine-named request that names an on-device adjustment', async () => {
    const composer = await renderAsk(true);
    fireEvent.change(composer, { target: { value: 'Use the image engine to make the photo a little warmer.' } });
    expect(line()).toContain(ASK_ROUTE_LINE_COPY.engine(null));
    expect(send()).toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(document.querySelector('button[type="submit"]')?.textContent).toBe(ASK_OFFER_COPY.reviewInEngine);
  });
  // The first status reply takes a couple of seconds after Ask opens; Send never waited for it, so the name must not either.
  it('names the engine before the first status reply, and one press then goes to the engine, not this device', async () => {
    const composer = await renderAsk(false, 'checking');
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(send()).toBe(ASK_COPY.submitEngine);
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(null));
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    // The engine's own panel took the words; Ask did not answer them on this device, and its one line says so.
    expect(document.querySelector('[data-general-image-engine-bounds]')).not.toBeNull();
    expect([...document.querySelectorAll('[data-ask-reply]')].map(reply => reply.textContent)).toEqual([ASK_ENGINE_TURN_COPY.line.engine]);
    expect(effects.dispatch).not.toHaveBeenCalled();
    expect((composer as HTMLTextAreaElement).value).toBe('');
  });
  it('keeps Send and no line with no pairing, where the press reaches Ask, and for engine-named words', async () => {
    const composer = await renderAsk(false, 'found', false);
    // Naming the engine opens its setup on a press, so neither this device nor an engine route is promised.
    fireEvent.change(composer, { target: { value: 'Use the image engine to make the photo a little warmer.' } });
    expect(send()).toBe(ASK_COPY.submit);
    expect(line()).toBeNull();
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(send()).toBe(ASK_COPY.submit);
    expect(line()).toBeNull();
    fireEvent.click(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(document.querySelector('[data-ask-reply]')).not.toBeNull();
    expect(document.querySelector('[data-general-image-engine-bounds]')).toBeNull();
  });
  it('takes the neutral Send and no line once the check settles on an engine that is not there, while a press still opens the engine', async () => {
    const composer = await renderAsk(false, 'absent');
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(send()).toBe(ASK_COPY.submit);
    expect(line()).toBeNull();
  });
  // Last in the file: the recorded timing stays in the estimate module for the rest of the run.
  it('keeps the line and its minutes unchanged when the status reply arrives', async () => {
    recordEngineEstimate(status, { taskId: 'timed', phase: 'ready', startedAt: 1_000, imageCostMicros: 0, modelReceipts: [] }, 62_000);
    const composer = await renderAsk(false, 'checking');
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(1));
    act(() => { effects.connection = { phase: 'connected', worker: status, needsReconnect: false }; generalImageSessionSetup.set(setup(true)); });
    expect(send()).toBe(ASK_COPY.submitEngine);
    expect(line()).toBe(`${ASK_ROUTE_LINE_COPY.engine(1)}${ASK_ROUTE_LINE_COPY.upTo(250_000, null)}`);
  });
});
