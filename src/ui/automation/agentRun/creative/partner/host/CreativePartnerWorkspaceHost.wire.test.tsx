// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { AskExperienceProps } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

const effects = vi.hoisted(() => ({ createSession: vi.fn(), props: null as null | AskExperienceProps, renders: [] as AskExperienceProps[] }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: vi.fn(async () => null) } };
  return { useCanvasActions: () => actions };
});
// What the host hands Ask is what this file checks; Ask's own drawing has its own tests.
vi.mock('@/ui/automation/agentRun/creative/partner/AskExperience', () => ({
  AskExperience: (props: AskExperienceProps) => { effects.props = props; effects.renders.push(props); return null; },
}));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({ GeneralImageTaskEntry: () => null }));
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

type Stub = { session: CreativePartnerCanvasSessionV1; dispatch: ReturnType<typeof vi.fn>; setView: (view: CreativeAssignmentViewV1) => void };

function stubSession(initial: CreativeAssignmentViewV1, overrides: Partial<CreativePartnerCanvasSessionV1> = {}): Stub {
  let view = initial;
  const listeners = new Set<() => void>();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = {
    getView: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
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
    ...overrides,
  };
  effects.createSession.mockResolvedValue(session);
  return { session, dispatch, setView: next => { view = next; for (const listener of [...listeners]) listener(); } };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
  vi.clearAllMocks();
  effects.props = null;
  effects.renders.length = 0;
});

async function mount() {
  useEditorStore.setState({ document: createBlankDocument(20, 10, 'Product') });
  const result = render(<EditorCommandRegistryProvider><TooltipProvider>
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
  await waitFor(() => expect(effects.props?.view?.assignmentId).toBeTruthy());
  return result;
}

const draftedView = () => creativeAssignmentViewFixtureV1();

describe('a picked request is recorded as picked', () => {
  it('records a picked submit with via: picked and the chip label; a typed one carries no mark', async () => {
    const stub = stubSession(draftedView());
    await mount();
    const context = stub.session.client.getView().inputContext;
    act(() => { effects.props!.onInput({ type: 'submit', text: 'Make the background white', context }, { via: 'picked', label: 'White Background' }); });
    await waitFor(() => expect(effects.props!.messages.filter(message => message.role === 'user')).toHaveLength(1));
    expect(effects.props!.messages.at(-1)).toMatchObject({ text: 'Make the background white', via: 'picked', label: 'White Background' });
    act(() => { effects.props!.onInput({ type: 'submit', text: 'warmer', context }); });
    await waitFor(() => expect(effects.props!.messages.filter(message => message.role === 'user')).toHaveLength(2));
    expect(effects.props!.messages.at(-1)!.via).toBeUndefined();
  });

  it('sends an offer\'s then-steer but records no row for it', async () => {
    const stub = stubSession(draftedView());
    await mount();
    const context = stub.session.client.getView().inputContext;
    act(() => { effects.props!.onInput({ type: 'submit', text: 'Light from the left', context }, { via: 'picked', label: 'Light from the Left' }); });
    await waitFor(() => expect(effects.props!.messages).toHaveLength(1));
    act(() => { effects.props!.onInput({ type: 'steer', text: 'Only the left side', context }, { via: 'picked', label: 'Light from the Left', then: true }); });
    expect(stub.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'steer', text: 'Only the left side' }));
    expect(effects.props!.messages).toHaveLength(1);
  });
});
