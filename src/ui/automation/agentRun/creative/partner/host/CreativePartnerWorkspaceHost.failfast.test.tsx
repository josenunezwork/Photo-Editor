// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { resetAskAreaState } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { engineFailFastGuard } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { ENGINE_FAILURE_COPY, engineProblemFixTime } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import type { EngineConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { GeneralImageTaskHostProps } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskHost';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/ui/automation/agentRun/creative/partner/testing/askLateModules';

const workerStatus: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'failfast-test',
  runtime: 'ready',
  provider: 'openai',
  model: GENERAL_IMAGE_TEST_POLICY.routine.model,
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: null,
};

const engineConnection = vi.hoisted(() => ({
  state: { phase: 'connected', worker: null } as EngineConnection,
  listeners: new Set<() => void>(),
  discover: vi.fn(async () => {}),
  connect: vi.fn(async () => {}),
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ probeEngineOnAskOpen: async () => {},
  generalImageConnection: {
    get: () => engineConnection.state,
    probing: () => false,
    subscribe: (listener: () => void) => { engineConnection.listeners.add(listener); return () => { engineConnection.listeners.delete(listener); }; },
    discover: engineConnection.discover,
    connect: engineConnection.connect,
  },
}));
const actions = vi.hoisted(() => ({
  createCreativePartnerSession: vi.fn(),
  openFilePicker: vi.fn(),
  sampleMergedPixels: vi.fn(),
  generalImage: { capture: vi.fn(async () => null) },
}));
vi.mock('./afterNextPaint', () => ({ afterNextPaint: (work: () => void) => work() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ initialGoal, express }: GeneralImageTaskHostProps) => (
    <div data-testid="engine-task" data-express={String(!!express)}>{initialGoal}</div>
  ),
}));

function installSession() {
  const base = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
  const view: CreativeAssignmentViewV1 = {
    ...base,
    actions: { ...base.actions, submit: { enabled: false, reason: 'needs-source' }, steer: { enabled: false, reason: 'needs-source' } },
  };
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const recovery = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area' as const, failure: null, working: false };
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: { admission: { begin: () => null }, recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false }, getConsumed: () => null, install: vi.fn(() => false), invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null },
    demonstration: createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false, assignment: { client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch }, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    protection: { getView: () => protection, subscribe: () => () => undefined, protect: vi.fn(async () => false), proposeUpdate: vi.fn(async () => false), acceptUpdate: vi.fn(async () => false), cancelUpdate: vi.fn(), release: vi.fn(() => false) },
    client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch },
    admitSource: vi.fn(async () => ({ code: 'admitted' as const })),
    keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    createRegionReview: vi.fn(() => null),
    markRegion: vi.fn(async () => false),
    cancelRegionReview: vi.fn(),
    cancelRegionMark: vi.fn(() => false),
    dispose: vi.fn(),
  };
  actions.createCreativePartnerSession.mockResolvedValue(session);
  return { dispatch };
}

function pause() {
  engineFailFastGuard.recordFailure();
  engineFailFastGuard.recordFailure();
  engineFailFastGuard.recordFailure();
}
const remembered = { pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null } as const;
const mount = () => render(
  <TooltipProvider>
    <EditorCommandRegistryProvider>
      <CreativePartnerWorkspaceHost active presentation="column" />
    </EditorCommandRegistryProvider>
  </TooltipProvider>,
);
/** What the connected engine answers from now on. */
const answer = (worker: GeneralImageWorkerStatus) => act(async () => {
  engineConnection.state = { phase: 'connected', worker };
  engineConnection.listeners.forEach(listener => listener());
});
async function submit(text: string) {
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^(${ASK_COPY.submit}|${ASK_COPY.submitEngine}|${ASK_OFFER_COPY.reviewInEngine})$`) }));
  for (let i = 0; i < 4; i += 1) await act(async () => {});
}

beforeEach(() => {
  engineConnection.state = { phase: 'connected', worker: workerStatus };
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  engineFailFastGuard.recordSuccess();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  useEditorStore.setState({ document: null, hubOpen: false });
  useEditorStore.getState().clearHistory();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, automatic: false, surface: 'legacy', editorPanelsVisible: false, open: false });
  useLibraryStore.setState({ projects: [] });
});

describe('CreativePartnerWorkspaceHost respects engineFailFastGuard when paused (fix round 1)', () => {
  it('does not express-send a submitted Ask request straight to the engine while paused', async () => {
    installSession();
    pause();
    expect(engineFailFastGuard.isPaused()).toBe(true);

    generalImageSessionSetup.set({
      pairingAddress: 'pair',
      sharePreviews: true,
      maxModelCostMicros: 900_000,
      pace: 'until-accepted',
      allowImageServices: false,
      maxImageCostMicros: 0,
      imageServiceName: null,
    });
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });

    render(
      <TooltipProvider>
        <EditorCommandRegistryProvider>
          <CreativePartnerWorkspaceHost active presentation="column" />
        </EditorCommandRegistryProvider>
      </TooltipProvider>,
    );
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^(${ASK_COPY.submit}|${ASK_COPY.submitEngine}|${ASK_OFFER_COPY.reviewInEngine})$`) }));
    for (let i = 0; i < 4; i += 1) await act(async () => {});

    expect(screen.queryByTestId('engine-task')).toBeNull();
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('does not auto-open the engine or clear the fail-fast pause when a glass-realism request is submitted in Ask', async () => {
    installSession();
    pause();
    expect(engineFailFastGuard.isPaused()).toBe(true);

    generalImageSessionSetup.set({
      pairingAddress: 'pair',
      sharePreviews: true,
      maxModelCostMicros: 900_000,
      pace: 'until-accepted',
      allowImageServices: false,
      maxImageCostMicros: 0,
      imageServiceName: null,
    });
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });

    render(
      <TooltipProvider>
        <EditorCommandRegistryProvider>
          <CreativePartnerWorkspaceHost active presentation="column" />
        </EditorCommandRegistryProvider>
      </TooltipProvider>,
    );
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Make the glass look realistic' } });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^(${ASK_COPY.submit}|${ASK_COPY.submitEngine}|${ASK_OFFER_COPY.reviewInEngine})$`) }));
    for (let i = 0; i < 4; i += 1) await act(async () => {});

    expect(engineFailFastGuard.isPaused()).toBe(true);
    expect(screen.queryByTestId('engine-task')).toBeNull();
  });

  it('holds the express hand-off its unpaused send makes, behind the one paused line whose button opens it for review (round 4)', async () => {
    installSession();
    pause();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await submit('Put it on a beach');
    expect(screen.queryByTestId('engine-task')).toBeNull();
    // The paused line's card is a lazy chunk (it loads only once the engine has failed): wait for its sentence rather
    // than relying on an earlier file in the same worker having loaded it.
    await waitFor(() => expect(document.querySelector('[data-ask-engine-paused] [data-engine-failure-sentence]')).not.toBeNull());
    // The route is the unpaused one (Ask never sees the send); only its hand-off waits. The paused card's one button
    // is Engine… (the door); once the pause lifts, Send Again opens it as a review with Start, never an express start.
    expect(document.body.textContent).not.toContain('“Put it on a beach”');
    expect((document.body.textContent ?? '').split(ENGINE_FAILURE_COPY.paused).length - 1).toBe(1);
    expect(document.querySelector('[data-ask-engine-paused]')?.getAttribute('data-express')).toBe('false');
    expect(engineFailFastGuard.isPaused()).toBe(true);
    expect(within(document.querySelector<HTMLElement>('[data-ask-engine-paused]')!).getAllByRole('button').map(button => button.textContent))
      .toEqual([ENGINE_FAILURE_COPY.actions.engine]);
    act(() => { engineFailFastGuard.clear(); });
    fireEvent.click(screen.getByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain }));
    for (let i = 0; i < 4; i += 1) await act(async () => {});
    expect(screen.getByTestId('engine-task').dataset.express).toBe('false');
  });

  it('still express-sends with a remembered setup when not paused (control)', async () => {
    installSession();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await submit('Put it on a beach');
    expect(screen.getByTestId('engine-task').dataset.express).toBe('true');
  });

  it('never blocks the person naming the engine: it opens the engine review (no express start), which is not a retry (round 4)', async () => {
    installSession();
    pause();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await submit('Use the image engine to put it on a beach');
    const task = screen.getByTestId('engine-task');
    expect(task.dataset.express).toBe('false');
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it('clears the pause when the provider comes back (ready false -> true), not on mount', async () => {
    installSession();
    engineConnection.state = { phase: 'connected', worker: { ...workerStatus, providerReady: false } };
    pause();
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(engineFailFastGuard.isPaused()).toBe(true);
    await act(async () => {
      engineConnection.state = { phase: 'connected', worker: workerStatus };
      engineConnection.listeners.forEach(listener => listener());
    });
    expect(engineFailFastGuard.isPaused()).toBe(false);
  });

  it('a worker reconnect that never reported the provider down keeps the pause', async () => {
    installSession();
    pause();
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    await act(async () => {
      engineConnection.state = { phase: 'interrupted', worker: null };
      engineConnection.listeners.forEach(listener => listener());
    });
    await act(async () => {
      engineConnection.state = { phase: 'connected', worker: workerStatus };
      engineConnection.listeners.forEach(listener => listener());
    });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });

  it.each<[string, (until: number) => Promise<void>, GeneralImageWorkerStatus]>([
    ['a stop here named, until another engine answers', async until => { act(() => { engineFailFastGuard.recordLimit(workerStatus.workerId, until); }); }, { ...workerStatus, workerId: 'restarted' }],
    ['another tab used up, until the engine’s status says no more of it', until => answer({ ...workerStatus, providerState: { kind: 'quota', since: Date.now(), until } }), workerStatus],
  ])('a held request waits by its time for a plan %s, and never says the engine is back before', async (_, usedUp, after) => {
    installSession();
    pause();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await submit('Put it on a beach');
    const said = () => document.querySelector('[data-ask-engine-paused] [data-engine-failure-sentence]')?.textContent ?? null;
    await waitFor(() => expect(said()).toBe(ENGINE_FAILURE_COPY.paused));
    const until = Date.now() + 120 * 60_000;
    await usedUp(until);
    // The pause's minute ends, or the provider is ready again; the plan is still out.
    act(() => { engineFailFastGuard.clear(); });
    expect(engineFailFastGuard.isPaused()).toBe(false);
    expect(said()).toContain(engineProblemFixTime(until, Date.now()));
    expect(document.body.textContent).not.toContain(ENGINE_FAILURE_COPY.back);
    await answer(after);
    expect(said()).toBe(ENGINE_FAILURE_COPY.back);
  });

  it('a mount with the provider already ready keeps the pause', async () => {
    installSession();
    pause();
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    mount();
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(engineFailFastGuard.isPaused()).toBe(true);
  });
});

describe('Every route to the engine gives the same answer while paused (fix round 2)', () => {
  const occurrences = (text: string) => (document.body.textContent ?? '').split(text).length - 1;
  async function pausedAnswer(words: string) {
    installSession();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    pause();
    mount();
    await submit(words);
    for (let i = 0; i < 2; i += 1) await act(async () => {});
    expect(screen.queryByTestId('engine-task')).toBeNull();
    expect(engineFailFastGuard.isPaused()).toBe(true);
    // The one paused card, with Engine… as its one button; once the pause lifts, Send Again is the way on.
    expect(occurrences(ENGINE_FAILURE_COPY.paused)).toBe(1);
    expect(occurrences(ASK_COPY.engineReply)).toBe(0);
    expect(within(document.querySelector<HTMLElement>('[data-ask-engine-paused]')!).getAllByRole('button').map(button => button.textContent))
      .toEqual([ENGINE_FAILURE_COPY.actions.engine]);
    act(() => { engineFailFastGuard.clear(); });
    const buttons = screen.getAllByRole('button', { name: ENGINE_FAILURE_COPY.actions.sendAgain });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    for (let i = 0; i < 4; i += 1) await act(async () => {});
    return screen.getByTestId('engine-task');
  }
  async function unpausedSubmission(words: string) {
    installSession();
    generalImageSessionSetup.set(remembered);
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    const view = mount();
    await submit(words);
    for (let i = 0; i < 2; i += 1) await act(async () => {});
    const express = screen.getByTestId('engine-task').dataset.express;
    view.unmount();
    cleanup();
    return express;
  }

  it('a compound perspective request: the retry opens the review its unpaused send opens, never an express start', async () => {
    const words = 'Straighten the verticals and crop to 1200 × 900';
    expect(await unpausedSubmission(words)).toBe('false');
    const task = await pausedAnswer(words);
    expect(task.dataset.express).toBe('false');
    expect(task.textContent).toBe(words);
  });

  it('a glass realism request: the same line, and the retry opens the review its unpaused send opens', async () => {
    const words = 'Make the glass look realistic';
    expect(await unpausedSubmission(words)).toBe('false');
    const task = await pausedAnswer(words);
    expect(task.dataset.express).toBe('false');
  });

  it('an ordinary request: the same line, and its button opens the unpaused express send as a review with Start (round 4)', async () => {
    const words = 'Put it on a beach';
    expect(await unpausedSubmission(words)).toBe('true');
    const task = await pausedAnswer(words);
    expect(task.dataset.express).toBe('false');
    expect(task.textContent).toBe(words);
  });
});
