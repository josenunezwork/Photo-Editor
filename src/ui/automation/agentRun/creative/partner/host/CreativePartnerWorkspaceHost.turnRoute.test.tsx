// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import { passTime, skippableClock } from '@/test/skippableClock';

beforeEach(skippableClock);

// The line under a sent turn says where it ran, read from what the turn did: Ask's own run on its local route says
// nothing was sent; a turn on a provider route says nothing at all, never a claim it cannot keep.
const effects = vi.hoisted(() => ({
  createSession: vi.fn(),
  finish: () => undefined as void,
  connection: null as null | { phase: 'found' | 'connected'; worker: null; needsReconnect: boolean },
}));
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

function runningSession(route: 'local' | 'model') {
  let view = creativeAssignmentViewFixtureV1({ brief: null });
  const listeners = new Set<() => void>();
  // Sent words start Ask's own run on this device: the view reports it running and holds there.
  const dispatch = vi.fn((input: { type: string }) => {
    if (input.type === 'submit' || input.type === 'steer') {
      view = { ...view, viewRevision: view.viewRevision + 1, execution: 'rendering' };
      queueMicrotask(() => { listeners.forEach(listener => listener()); });
    }
    return { code: 'accepted' as const };
  });
  const client = {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null,
    dispatch,
  };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route, provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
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
  effects.finish = () => {
    view = { ...view, viewRevision: view.viewRevision + 1, execution: 'idle' };
    listeners.forEach(listener => listener());
  };
  return session;
}


const turnLine = () => document.querySelector('[data-ask-turn-route]')?.textContent ?? null;

async function sendOnDevice(route: 'local' | 'model') {
  effects.createSession.mockResolvedValue(runningSession(route));
  useEditorStore.setState({ document: createBlankDocument(100, 100, 'Drawn') });
  renderStrict(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  await act(async () => { await passTime(50); });
  expect(turnLine()).toBeNull();
  fireEvent.change(composer, { target: { value: 'Make it brighter' } });
  await act(async () => { fireEvent.keyDown(composer, { key: 'Enter' }); await passTime(600); });
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  effects.connection = null;
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

describe('Ask turn route line', () => {
  it('says the turn ran on this device and sent nothing once Ask runs it on its local route', async () => {
    await sendOnDevice('local');
    expect(turnLine()).toBe(ASK_ROUTE_LINE_COPY.turnOnDevice);
    // The run ends: the finished turn keeps its line.
    act(() => { effects.finish(); });
    expect(turnLine()).toBe(ASK_ROUTE_LINE_COPY.turnOnDevice);
  });
  it('says nothing for a turn Ask runs on a provider route', async () => {
    await sendOnDevice('model');
    expect(turnLine()).toBeNull();
  });
});
