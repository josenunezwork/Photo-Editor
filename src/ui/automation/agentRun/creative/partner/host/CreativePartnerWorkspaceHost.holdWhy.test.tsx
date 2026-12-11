// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

// "Why was this held?" on a photo opened from a project is answered on the device from its held note; nothing is
// dispatched. The same words on a photo from no project keep today's off-topic reply.
const effects = vi.hoisted(() => ({
  linked: new Set<string>(),
  answer: vi.fn(async (_documentId: string) => 'It was held for size.'),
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
  return { ...actual, generalImageConnection: { ...real, discover: async () => {}, get: () => effects.connection ?? real.get() } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null };
  return { useCanvasActions: () => actions };
});
vi.mock('@/ui/projects/projectDocumentLinkage', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/projectDocumentLinkage')>();
  return { ...actual, getProjectDocumentLink: (documentId: string) => (effects.linked.has(documentId) ? { projectId: 'p-gone', refId: 'ref-a' } : actual.getProjectDocumentLink(documentId)) };
});
vi.mock('@/ui/automation/agentRun/creative/partner/useAskProjectEarlierChoices', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/creative/partner/useAskProjectEarlierChoices')>();
  return { ...actual, readAskHoldWhyAnswer: effects.answer };
});
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

function idleSession() {
  let view = creativeAssignmentViewFixtureV1({ brief: null });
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
    session, dispatch,
    resize: (width: number) => act(() => {
      view = { ...view, viewRevision: view.viewRevision + 1, source: view.source ? { ...view.source, width } : view.source };
      listeners.forEach(listener => listener());
    }),
  };
}



async function renderAsk(linked: boolean) {
  const idle = idleSession();
  effects.createSession.mockResolvedValue(idle.session);
  const document = createBlankDocument(100, 100, 'Held');
  if (linked) effects.linked.add(document.id);
  useEditorStore.setState({ document });
  render(<EditorCommandRegistryProvider><TooltipProvider><CreativePartnerWorkspaceHost active presentation="column" /></TooltipProvider></EditorCommandRegistryProvider>);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  return { composer, dispatch: idle.dispatch, documentId: document.id };
}

async function send(composer: HTMLElement, text: string) {
  fireEvent.change(composer, { target: { value: text } });
  const button = document.querySelector<HTMLButtonElement>('button[type="submit"]');
  expect(button).not.toBeNull();
  fireEvent.click(button!);
  for (let i = 0; i < 4; i += 1) await act(async () => {});
}

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  effects.linked.clear();
  effects.answer.mockClear();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

describe('Ask: why was this photo held', () => {
  it('answers a project photo from its held note, as one thread message, with nothing dispatched', async () => {
    const { composer, dispatch, documentId } = await renderAsk(true);
    await send(composer, 'Why was this photo held?');
    expect(effects.answer).toHaveBeenCalledTimes(1);
    expect(effects.answer.mock.calls[0]![0]).toBe(documentId);
    expect((await screen.findAllByText('It was held for size.', { selector: 'p' })).length).toBe(1);
    expect(screen.getAllByText('Why was this photo held?', { selector: 'p' })).toHaveLength(1);
    expect(screen.queryByText(ASK_COPY.photoEditsOnly)).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    expect(effects.createSession.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('keeps the off-topic reply for the same words on a photo from no project', async () => {
    const { composer, dispatch } = await renderAsk(false);
    await send(composer, 'Why was this held?');
    expect((await screen.findAllByText(ASK_COPY.photoEditsOnly, { selector: 'p' })).length).toBe(1);
    expect(effects.answer).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
