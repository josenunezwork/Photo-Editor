// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// The line under the Ask box must agree with where Send goes: on-device words, engine words, an empty box.
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  connection: null as null | { phase: 'found' | 'connected'; worker: GeneralImageWorkerStatus | null; needsReconnect: boolean },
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
  // As the runtime has it before any request: nothing to steer, so the box sends a submit.
  const fixture = creativeAssignmentViewFixtureV1({ brief: null });
  let view = { ...fixture, actions: { ...fixture.actions, steer: { ...fixture.actions.steer, enabled: false } } } as typeof fixture;
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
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

async function renderAsk(paid: boolean) {
  effects.connection = { phase: 'connected', worker: status, needsReconnect: false };
  generalImageSessionSetup.set(setup(paid));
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
  vi.restoreAllMocks();
});

describe('Ask route line', () => {
  it('says nothing for an empty box and the engine line (with the cap) for engine words when paid images are on', async () => {
    const composer = await renderAsk(true);
    expect(line()).toBeNull();
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(line()).toBe(`${ASK_ROUTE_LINE_COPY.engine(null)}${ASK_ROUTE_LINE_COPY.upTo(250_000, null)}`);
    fireEvent.change(composer, { target: { value: '' } });
    expect(line()).toBeNull();
  });
  it('names the engine without a cost when paid images are off', async () => {
    const composer = await renderAsk(false);
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(null));
  });
  it('names this device for words Ask serves itself', async () => {
    const composer = await renderAsk(true);
    fireEvent.change(composer, { target: { value: 'Make it brighter' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.onDevice);
  });
  it('names the image engine while typing an engine-named request that would otherwise compile on-device', async () => {
    const composer = await renderAsk(true);
    fireEvent.change(composer, { target: { value: 'Use the image engine to make the photo a little warmer.' } });
    expect(line()).toBe(`${ASK_ROUTE_LINE_COPY.engine(null)}${ASK_ROUTE_LINE_COPY.upTo(250_000, null)}`);
    cleanup();
    const unpaidComposer = await renderAsk(false);
    fireEvent.change(unpaidComposer, { target: { value: 'Use the image engine to make the photo a little warmer.' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.engine(null));
  });
  it('keeps non-photo engine-named requests on the device route line', async () => {
    const composer = await renderAsk(true);
    fireEvent.change(composer, { target: { value: 'Use the image engine to export my customer list as a spreadsheet' } });
    expect(line()).toBe(ASK_ROUTE_LINE_COPY.onDevice);
  });
});
