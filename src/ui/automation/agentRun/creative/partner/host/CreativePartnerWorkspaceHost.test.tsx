import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { ASK_SET_HEADER_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetRequest } from '@/ui/automation/agentRun/creative/partner/useDeferredAskSet';
import type { AskSetReviewSurfaceProps } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_PROJECT_COPY } from './askProjectCopy';
import { askProjectConversationKey } from './askProjectConversations';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { ASK_REFUSAL_CAUSE_COPY, SUBJECT_BACKGROUND_REFUSAL_COPY } from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import type { ReactElement } from 'react';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
// @vitest-environment jsdom
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render as renderTesting, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import type { CreativeAssignmentControllerV1, CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentSourceFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativePartnerCanvasSessionV1, CreativePartnerProtectionControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { createBlankDocument, type Document as EditorDocument } from '@/model/Document';
import { commandPublishedForWitness, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { createRasterLayer } from '@/model/Layer';
import { publishAskWorkspaceDraft, useAskWorkspaceDraftStore } from '@/lib/shell/askWorkspaceDraft';
import { useAgentWorkspaceStore, openAgentWorkspace } from '@/lib/shell/agentWorkspaceLayout';
import { publishProjectContextHandoffV1, useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import { CREATIVE_PARTNER_HOST_COPY as HOST_COPY } from './creativePartnerHostCopy';
import { askKeepInHistory } from './askDocumentConversations';
import { askSourceRefusalCopy, ASK_COPY, ASK_PHOTO_TOO_LARGE, ASK_ENGINE_STARTERS, ASK_REFUSAL_COPY, ASK_STARTERS, ASK_THREAD_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_LIVE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askLiveLineCopy';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';
import { ASK_OPEN_PHOTO_COPY } from '@/ui/automation/agentRun/creative/partner/askOpenPhotoCopy';
import { ASK_ENGINE_CHIP_COPY } from '@/ui/automation/agentRun/creative/partner/askEngineChipCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { ASK_COMPOSER_COPY } from '@/ui/automation/agentRun/creative/partner/askComposerCopy';
import { beginAskAreaPendingRequest, completeAskAreaMarkedGesture, getAskAreaRawState, resetAskAreaState, resolveActiveAskArea, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { ENGINE_DOOR_COPY } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import { ASK_OFFER_COPY } from '@/ui/automation/agentRun/creative/partner/askOfferCopy';
import { engineDoorDisplayedCommand } from '@/ui/automation/agentRun/generalImage/engineDoorView';
import type { CreativeAssignmentInputContextV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { DemonstrationWorkspaceControllerV1 } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceController';
import { demonstrationWorkspaceFixtureV1 } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceFixtures';
import { TASTE_COPY } from '@/ui/automation/agentRun/creative/partner/taste/tasteCopy';
import { DEMONSTRATION_RANGE_COPY } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationRangeCopy';
import { FOLLOW_THIS_EDIT_COPY } from '@/ui/automation/agentRun/creative/partner/demonstration/followThisEditCopy';
import type { GeneralImageTaskHostProps } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskHost';
import type { EngineConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import type { AskDraft, AskProgressiveDisplay } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { seriesDraftManifestFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { SERIES_COPY } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import { ACTIVITY_COPY } from '@/ui/automation/agentRun/creative/partner/activity/activityCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { AgentWorkspacePeekProvider, type AgentWorkspacePeekContextValue } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { CreativePartnerWorkspaceHost, creativePartnerSeriesContextSelectionV1, dispatchWrittenIntentionV1, rebindDemonstratedDraftV1 } from './CreativePartnerWorkspaceHost';
import { splitKeepUndoPrefix } from './askKeepUndoWords';
import { takeProjectInstructionsRequest } from '@/ui/projects/projectMethodsRequest';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
import '@/test/askLateModules';

/** Send, found by its one name; its glyph kind proves which send it is now that a steer and a reply are also "Send". */
function sendAs(kind: 'show' | 'steer' | 'reply'): HTMLButtonElement {
  const button = screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement;
  expect(button.getAttribute('data-ask-send-kind')).toBe(kind);
  return button;
}

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const engineConnection = vi.hoisted(() => ({ state: { phase: 'found', worker: null } as EngineConnection, discover: vi.fn(async () => {}), connect: vi.fn(async () => {}) }));
// The hold on a control that has just changed meaning has its own tests (AskSwapHold); here each press comes at once.
vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({ ...await original<object>(), useHeldAfterSwap: () => false }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ probeEngineOnAskOpen: async () => {}, generalImageConnection: {
  get: () => engineConnection.state, subscribe: () => () => undefined, probing: () => false,
  discover: engineConnection.discover, connect: engineConnection.connect,
} }));
const actions = vi.hoisted(() => ({ createCreativePartnerSession: vi.fn(), openFilePicker: vi.fn(), sampleMergedPixels: vi.fn(),
  generalImage: { capture: vi.fn(async () => null) } }));
// A first request's work waits for a paint. Here it runs at once, as the tests written before that wait expect; a
// test about the wait itself sets `paint.held` and runs `paint.flush()` when the frame would have been painted.
const paint = vi.hoisted(() => ({ held: false, queue: [] as Array<() => void>, flush() { for (const work of this.queue.splice(0)) work(); } }));
vi.mock('./afterNextPaint', () => ({ afterNextPaint: (work: () => void) => { if (paint.held) paint.queue.push(work); else work(); } }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ initialGoal, express, revealAddress, reviewBeforeSend, onComplete, continueGoal }: GeneralImageTaskHostProps) =>
    <div data-testid="engine-task" data-continue-goal={continueGoal ? JSON.stringify(continueGoal) : ''} data-express={String(!!express)} data-reveal-address={String(!!revealAddress)} data-review-before-send={String(!!reviewBeforeSend)}>{initialGoal}{engineEntry.exposeKeep ? <button onClick={() => {
      const history = useEditorStore.getState().history;
      const before = { undo: [...history.undoStack], redo: [...history.redoStack] };
      commitAskTestLayer();
      onComplete?.({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId! });
    }}>Keep engine test result</button> : null}</div>,
}));

// The real entry, with every express and open request the host hands it recorded.
const engineEntry = vi.hoisted(() => ({ express: new Set<number>(), open: new Set<number>(), exposeKeep: false }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry')>();
  return { GeneralImageTaskEntry: (props: Parameters<typeof actual.GeneralImageTaskEntry>[0]) => {
    if (props.expressRequest) engineEntry.express.add(props.expressRequest.id);
    if (props.openRequest) engineEntry.open.add(props.openRequest.id);
    return <actual.GeneralImageTaskEntry {...props} />;
  } };
});

// The sheet's own behaviour has its own tests; here only where the host mounts it matters.
vi.mock('@/ui/automation/agentRun/creative/partner/AskSetSheet', () => ({
  AskSetSheet: ({ look, onClose }: { look: { name: string }; onClose: () => void }) => <div role="dialog" aria-label="Apply to Other Photos" data-look={look.name}>
    <button type="button" onClick={onClose}>Close sheet</button></div>,
}));

vi.mock('@/ui/automation/agentRun/creative/partner/AskSetRuntime', () => ({
  AskSetRuntime: ({ request, visible, engineCost, onReply }: { request: AskSetRequest; visible: boolean; engineCost: AskSetReviewSurfaceProps['engineCost']; onReply: AskSetReplyHandler }) => <>
    <output data-testid="set-draft" hidden={!visible}>{JSON.stringify(request.intent)}</output>
    {engineCost?.connectionState === 'connected' && request.intent?.engineStepWords && visible
      ? <button onClick={() => engineCost.onOpenEngine(request.intent!.engineStepWords!)}>{ASK_SET_REVIEW_COPY.openEngineButton}</button> : null}
    <button onClick={() => request.onReply?.('Set drafts ready', true)}>Finish set request</button>
    <button onClick={() => onReply('Set kept', false, 'set-keep-action', [{ projectId: 'set-reply-owner', photoId: 'reply-photo-1' }])}>Report set Keep</button>
  </>,
}));

const seriesHost = vi.hoisted(() => ({ runtime: { dispose: vi.fn(), stop: vi.fn(), prepare: vi.fn() }, get: vi.fn(), peek: vi.fn(() => null) }));
vi.mock('@/ui/automation/agentRun/creative/partner/creativePartnerSeriesHost', () => ({
  getCreativePartnerSeriesRuntimeV1: seriesHost.get,
  peekCreativePartnerSeriesRuntimeV1: seriesHost.peek,
  bindCreativePartnerSeriesSourceV1: () => () => undefined,
  creativePartnerSeriesTargetIsOpenV1: () => false,
  disposeCreativePartnerSeriesHostV1: () => undefined,
}));
const savedRecords = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { listSeriesDraftRecordsV1: savedRecords.list } }));

beforeEach(() => {
  // These reach Context, Activity, Compare, Mark Area and the reuse launchers through More Options, which are Pro's.
  useEditorStore.setState({ experienceMode: 'pro' });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
});

afterEach(() => {
  paint.held = false; paint.queue.length = 0;
  vi.restoreAllMocks();
  cleanup();
  resetAskAreaState();
  useProjectContextHandoffStore.setState({ pending: null, assignmentOccupied: false });
  useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
  vi.clearAllMocks();
  engineEntry.express.clear(); engineEntry.open.clear(); engineEntry.exposeKeep = false;
  engineConnection.state = { phase: 'found', worker: null };
  useEditorStore.setState({ document: null, hubOpen: false, experienceMode: 'essentials' });
  // Each test's photo starts at its own History baseline; Keeps from another test are not beneath it.
  useEditorStore.getState().clearHistory();
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0, automatic: false, surface: 'legacy', editorPanelsVisible: false, open: false });
  useLibraryStore.setState({ projects: [] });
  seriesHost.get.mockReset(); seriesHost.get.mockReturnValue(seriesHost.runtime);
  savedRecords.list.mockReset(); savedRecords.list.mockResolvedValue({ status: 'unavailable' });
});

function commitAskTestLayer() {
  const state = useEditorStore.getState();
  const before = state.document!;
  const layer = createRasterLayer({ name: 'Ask edit', width: before.width, height: before.height });
  const witness = state.commitDocumentChange('Ask edit', before, {
    ...before, layers: [...before.layers, layer], activeLayerId: layer.id,
  });
  const command = commandPublishedForWitness(witness);
  if (!command) throw new Error('Test Keep did not publish.');
  return command;
}

function unboundView(): CreativeAssignmentViewV1 {
  const view = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
  return { ...view, actions: { ...view.actions, submit: { enabled: false, reason: 'needs-source' }, steer: { enabled: false, reason: 'needs-source' } } };
}

/** No area is reviewed in these fixtures, so the protected-area section renders nothing. */
function protectionFixture(overrides: Partial<ReturnType<CreativePartnerProtectionControlsV1['getView']>> = {}): CreativePartnerProtectionControlsV1 {
  const view = { held: null, pending: null, canProtect: false, canUpdate: false,
    unavailable: 'no-area' as const, failure: null, working: false, ...overrides };
  return { getView: () => view, subscribe: () => () => undefined, protect: vi.fn(async () => false),
    proposeUpdate: vi.fn(async () => false), acceptUpdate: vi.fn(async () => false), cancelUpdate: vi.fn(), release: vi.fn(() => false) };
}

function sessionFixture(consumed: ReturnType<CreativePartnerCanvasSessionV1['context']['getConsumed']> = null,
  viewOverrides: Partial<CreativeAssignmentViewV1> = {}) {
  const view: CreativeAssignmentViewV1 = { ...unboundView(), ...viewOverrides };
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>(async () => ({ code: 'admitted' }));
  const auditionClear = vi.fn(async () => 'cleared' as const);
  const audition = vi.fn<NonNullable<CreativePartnerCanvasSessionV1['audition']>>(async () => ({ code: 'auditioning' as const, isShowing: () => true, clear: auditionClear }));
  const captureBeforeImage = vi.fn<NonNullable<CreativePartnerCanvasSessionV1['captureBeforeImage']>>(async () => ({ code: 'refused' as const, reason: 'unsupported' as const }));
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const contextRecoveryView = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: { admission: { begin: () => null }, recovery: { getView: () => contextRecoveryView, subscribe: () => () => undefined, startFresh: async () => false }, getConsumed: () => consumed, install: vi.fn(() => false), invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null },
    demonstration: createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false, assignment: { client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch }, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    protection: protectionFixture(),
    client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch },
    admitSource, keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    audition, captureBeforeImage,
    createRegionReview: vi.fn(() => null), markRegion: vi.fn(async () => false), cancelRegionReview: vi.fn(), cancelRegionMark: vi.fn(() => false),
    dispose: vi.fn(),
  };
  actions.createCreativePartnerSession.mockResolvedValue(session);
  return { session, dispatch, admitSource, audition, auditionClear, captureBeforeImage };
}

/** A session whose view really changes and notifies, so the host observes native adoption. */
function liveSessionFixture(demonstration?: DemonstrationWorkspaceControllerV1) {
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const listeners = new Set<() => void>();
  let view = creativeAssignmentViewFixtureV1();
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = {
    getReviewedRegions: () => null,
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispatch,
  };
  const contextRecoveryView = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: { admission: { begin: () => null }, recovery: { getView: () => contextRecoveryView, subscribe: () => () => undefined, startFresh: async () => false }, getConsumed: () => null, install: vi.fn(() => false), invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null },
    demonstration: demonstration ?? createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null,
      subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    protection: protectionFixture(),
    client,
    admitSource: vi.fn(async () => ({ code: 'admitted' as const })),
    keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    audition: vi.fn(async () => ({ code: 'auditioning' as const, isShowing: () => true, clear: vi.fn(async () => 'cleared' as const) })),
    captureBeforeImage: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    createRegionReview: vi.fn(() => null), markRegion: vi.fn(async () => false), cancelRegionReview: vi.fn(), cancelRegionMark: vi.fn(() => false), dispose: vi.fn(),
  };
  actions.createCreativePartnerSession.mockResolvedValue(session);
  const adoptAnchor = () => {
    const source = { ...view.source!, sourceDigest: 'f'.repeat(64) };
    view = { ...view, viewRevision: view.viewRevision + 1, source,
      inputContext: { ...view.inputContext!, sourceDigest: source.sourceDigest, intentRevision: view.inputContext!.intentRevision + 1 } };
    for (const listener of [...listeners]) listener();
  };
  return { session, dispatch, adoptAnchor, current: () => view, publish: (next: CreativeAssignmentViewV1) => { view = next; for (const listener of listeners) listener(); } };
}

describe('Ask session Retry focus', () => {
  it('returns keyboard focus to the composer after a successful retry without submitting its draft', async () => {
    const { dispatch } = sessionFixture();
    actions.createCreativePartnerSession.mockRejectedValueOnce(new Error('first start unavailable'));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const retry = await screen.findByRole('button', { name: HOST_COPY.retry });
    retry.focus();
    await userEvent.keyboard('{Enter}');
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    await waitFor(() => expect(document.activeElement).toBe(composer));
    expect(dispatch).not.toHaveBeenCalled();
    expect((composer as HTMLTextAreaElement).value).toBe('');
  });

  it('does not redirect focus when a retry settles after the person moves away', async () => {
    const { session, dispatch } = sessionFixture();
    let finishRetry!: (session: CreativePartnerCanvasSessionV1) => void;
    actions.createCreativePartnerSession.mockRejectedValueOnce(new Error('first start unavailable'));
    actions.createCreativePartnerSession.mockImplementationOnce(() => new Promise(resolve => { finishRetry = resolve; }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const retry = await screen.findByRole('button', { name: HOST_COPY.retry });
    retry.focus();
    await userEvent.keyboard('{Enter}');
    const laterFocus = document.createElement('button');
    document.body.append(laterFocus);
    laterFocus.focus();
    await act(async () => { finishRetry(session); });
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(document.activeElement).not.toBe(composer);
    expect(dispatch).not.toHaveBeenCalled();
    laterFocus.remove();
  });
});

describe('Follow This Edit host rebinding', () => {
  const context = (sourceDigest: string): CreativeAssignmentInputContextV1 =>
    ({ sourceDigest, intentRevision: 1, workEpoch: 1, parentBranchId: null, decisionId: null });

  it('ignores a direction prepared by a session that is no longer the live one', () => {
    const captured = { client: { getView: () => ({ inputContext: context('b'.repeat(64)) }) } } as unknown as CreativePartnerCanvasSessionV1;
    const replaced = { client: { getView: () => ({ inputContext: context('c'.repeat(64)) }) } } as unknown as CreativePartnerCanvasSessionV1;
    const draft: AskDraft = { text: 'Make it a little warmer', context: context('a'.repeat(64)) };
    expect(rebindDemonstratedDraftV1(draft, captured, replaced)).toBe(draft);
    expect(rebindDemonstratedDraftV1(draft, captured, null)).toBe(draft);
    expect(rebindDemonstratedDraftV1(draft, captured, captured)).toEqual({ text: draft.text, context: context('b'.repeat(64)) });
  });

  it('preserves the exact unsent words and rebinds only their context after Use This Direction', async () => {
    let adopt = () => undefined as void;
    const { controller: demonstration } = demonstrationWorkspaceFixtureV1(() => { adopt(); });
    const live = liveSessionFixture(demonstration);
    adopt = live.adoptAnchor;
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel }) as HTMLTextAreaElement;
    const pendingWords = 'Make it a little warmer';
    fireEvent.change(composer, { target: { value: pendingWords } });
    const submit = sendAs('steer') as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    act(() => { demonstration.open(); });
    // The steps panel's code loads after Ask has drawn, so wait for the panel itself. Radios elsewhere (the header's
    // view switcher) are not its range choices.
    const steps = within(await screen.findByRole('region', { name: FOLLOW_THIS_EDIT_COPY.historyTitle }, { timeout: 10_000 }));
    fireEvent.click(steps.getAllByRole('radio')[0]);
    fireEvent.click(await steps.findByRole('button', { name: DEMONSTRATION_RANGE_COPY.check }));
    fireEvent.click(await steps.findByRole('button', { name: FOLLOW_THIS_EDIT_COPY.propose }));
    await waitFor(() => { expect(screen.getByText(FOLLOW_THIS_EDIT_COPY.proposed)).toBeTruthy(); });
    expect(composer.value).toBe(pendingWords);
    expect(live.dispatch).not.toHaveBeenCalled();
    expect(live.current().source?.sourceDigest).toBe('f'.repeat(64));
    expect((sendAs('steer') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(ASK_COPY.staleDraft)).toBeNull();
  });

  it('leaves the words unsendable when the adopted anchor is never rebound', async () => {
    const live = liveSessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Make it a little warmer' } });
    act(() => { live.adoptAnchor(); });
    expect((sendAs('steer') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(ASK_COPY.staleDraft)).toBeTruthy();
  });
});

const contextManifest: ProjectContextManifestV1 = { version: 'project-context-manifest-v1', projectId: 'project-1', projectRevision: 4,
  lifecycleDigest: 'a'.repeat(64), manifestDigest: '0'.repeat(64), dependencies: [
    { kind: 'direction', id: 'direction-1', revision: 2, digest: 'b'.repeat(64) },
    { kind: 'project-brief', id: 'project-1', revision: 99, digest: 'c'.repeat(64) },
    { kind: 'veto', id: 'veto-1', revision: 7, digest: 'd'.repeat(64) }] };

function savedManifestRecord(projectId: string): SeriesDraftRecordV1 {
  return { storageVersion: 1, id: 'series-record-1', projectId, projectIncarnation: 'incarnation-1', incarnation: 'record-incarnation-1',
    revision: 0, updatedAt: 5_000, retiredAt: null, payload: seriesDraftManifestFixtureV1() };
}

describe('Ask series mount and saved Activity', () => {
  it('names exactly the included context records and the brief revision it was included at', () => {
    expect(creativePartnerSeriesContextSelectionV1(contextManifest)).toEqual({ projectId: 'project-1', expectedProjectRevision: 4,
      records: [{ id: 'direction-1', revision: 2 }, { id: 'veto-1', revision: 7 }], briefRevision: 99 });
    expect(creativePartnerSeriesContextSelectionV1({ ...contextManifest, dependencies: [] }))
      .toEqual({ projectId: 'project-1', expectedProjectRevision: 4, records: [], briefRevision: null });
  });

  it('creates the app-lifetime helper only on the explicit Review a Series action and never disposes it', async () => {
    const { session } = sessionFixture();
    const mounted = render(<HostedAccessGate><CreativePartnerWorkspaceHost active presentation="column" /></HostedAccessGate>);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(seriesHost.get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    expect(seriesHost.get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: HOST_COPY.reviewSeries }));
    expect(seriesHost.get).toHaveBeenCalledOnce();
    // The launcher starts with no project or saved example chosen and prepares nothing.
    // The review screens arrive in their own download, so the launcher appears a moment after the action.
    const launcher = await waitFor(() => {
      const found = document.querySelector('[data-series-launch="true"]');
      expect(found).not.toBeNull();
      return found;
    });
    for (const select of Array.from(launcher!.querySelectorAll('select'))) expect(select.value).toBe('');
    expect((screen.getByRole('button', { name: SERIES_COPY.openSeriesReview }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: SERIES_COPY.prepare })).toBeNull();
    expect(seriesHost.runtime.prepare).not.toHaveBeenCalled();
    // Body navigation, ending Ask and unmounting all leave the helper alone.
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.conversation }));
    useAgentWorkspaceStore.setState({ surface: 'ask', open: true });
    act(openAgentWorkspace);
    expect(session.dispose).not.toHaveBeenCalled();
    mounted.unmount();
    expect(session.dispose).toHaveBeenCalledOnce();
    expect(seriesHost.runtime.dispose).not.toHaveBeenCalled();
    expect(seriesHost.runtime.stop).not.toHaveBeenCalled();
  });

  it('projects real saved series records into Activity and opens them as an inert recovery review', async () => {
    sessionFixture({ manifest: contextManifest, dependencies: [] });
    savedRecords.list.mockImplementation(async (projectId: string) => projectId === 'project-1'
      ? { status: 'ready', records: [savedManifestRecord('project-1')], unknownRecords: 0 } : { status: 'unavailable' });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    const heading = await screen.findByRole('heading', { name: /Saved Series/ });
    expect(savedRecords.list).toHaveBeenCalledWith('project-1');
    const card = heading.closest('article')!;
    // Run cards come before Review a Series, so what finished is the first thing in the tab.
    expect(card.compareDocumentPosition(screen.getByRole('button', { name: HOST_COPY.reviewSeries })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: new RegExp(`^${ACTIVITY_COPY.openReview} ${heading.textContent}$`) }));
    expect(await screen.findByText(SERIES_COPY.recoveryScope)).toBeTruthy();
    expect(document.querySelector('[data-ask-saved-series-review="true"]')).not.toBeNull();
    // A saved record is metadata only: no runtime, no controller, no prepared work.
    expect(seriesHost.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: SERIES_COPY.prepare })).toBeNull();
    expect(document.querySelector('[data-series-launch="true"]')).toBeNull();
  });

  it('treats omitted saved rows as partial metadata and refreshes without starting work', async () => {
    sessionFixture({ manifest: contextManifest, dependencies: [] });
    savedRecords.list.mockResolvedValue({ status: 'ready', records: [], unknownRecords: 1 });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
    expect(await screen.findByText(HOST_COPY.savedSeriesPartial)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: HOST_COPY.refreshSavedReviews }));
    await waitFor(() => expect(savedRecords.list.mock.calls.length).toBeGreaterThan(1));
    expect(seriesHost.get).not.toHaveBeenCalled();
  });
});

describe('Ask written intention dispatch', () => {
  function intentionSession(view: CreativeAssignmentViewV1) {
    const dispatch = vi.fn<(input: unknown) => { code: 'accepted' | 'queued' } | { code: 'refused'; reason: 'busy' }>(() => ({ code: 'accepted' }));
    const session = { client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch } } as unknown as CreativePartnerCanvasSessionV1;
    return { session, dispatch, view };
  }

  it('steers an existing assignment and submits a first request through the real coordinator', () => {
    const continued = intentionSession(creativeAssignmentViewFixtureV1());
    expect(dispatchWrittenIntentionV1(continued.session, '  Keep skin natural  ')).toEqual({ used: true, refusal: null });
    expect(continued.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'steer', text: 'Keep skin natural', context: continued.view.inputContext });
    const first = intentionSession(creativeAssignmentViewFixtureV1({ brief: null }));
    first.dispatch.mockReturnValue({ code: 'queued' });
    expect(dispatchWrittenIntentionV1(first.session, 'Keep skin natural')).toEqual({ used: true, refusal: null });
    expect(first.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'submit', text: 'Keep skin natural', context: first.view.inputContext });
  });

  it('reports a refusal and never dispatches without a live session, words or an input context', () => {
    const refused = intentionSession(creativeAssignmentViewFixtureV1());
    refused.dispatch.mockReturnValue({ code: 'refused', reason: 'busy' });
    expect(dispatchWrittenIntentionV1(refused.session, 'Keep skin natural')).toEqual({ used: false, refusal: 'busy' });
    const unbound = intentionSession(creativeAssignmentViewFixtureV1({ inputContext: null }));
    expect(dispatchWrittenIntentionV1(unbound.session, 'Keep skin natural')).toEqual({ used: false, refusal: null });
    expect(unbound.dispatch).not.toHaveBeenCalled();
    const blank = intentionSession(creativeAssignmentViewFixtureV1());
    expect(dispatchWrittenIntentionV1(blank.session, '   ')).toEqual({ used: false, refusal: null });
    expect(blank.dispatch).not.toHaveBeenCalled();
    expect(dispatchWrittenIntentionV1(null, 'Keep skin natural')).toEqual({ used: false, refusal: null });
  });
});

describe('Ask production workspace host', () => {
  it('keeps one composer and its words across body and presentation changes', async () => {
    const { session } = sessionFixture();
    const props = { active: true };
    const mounted = render(<CreativePartnerWorkspaceHost {...props} presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Keep this unsent direction' } });
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.context }));
    expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel })).toBe(composer);
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="editor-panels" />);
    expect(document.querySelector('[data-ask-composer="true"]')).toBe(composer);
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="sheet-review" />);
    expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel })).toBe(composer);
    expect((composer as HTMLTextAreaElement).value).toBe('Keep this unsent direction');
    expect(session.dispose).not.toHaveBeenCalled();
    expect(actions.createCreativePartnerSession).toHaveBeenCalledTimes(1);
  });

  /**
   * UX10 F1 — with the editor panels shown, Ask's card stands on the canvas only while Ask
   * needs the person. An idle Ask ("Ready…") registers no peek and portals nothing, so the
   * Shell draws no manual strip and the contextual Next strip keeps its place.
   */
  it('draws the editor-panels card only while Ask needs the person, in both directions', async () => {
    const peekHost = document.createElement('div');
    document.body.append(peekHost);
    const registerPeek = vi.fn(() => () => undefined);
    const context: AgentWorkspacePeekContextValue = { effectiveSheetMode: 'review', sheetPresentation: false, peekHost, registerPeek };
    const host = () => (
      <AgentWorkspacePeekProvider value={context}>
        <CreativePartnerWorkspaceHost active presentation="editor-panels" />
      </AgentWorkspacePeekProvider>
    );

    sessionFixture();
    const idle = render(host());
    await waitFor(() => { expect(actions.createCreativePartnerSession).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(document.querySelector('[data-ask-composer="true"]')).not.toBeNull(); });
    expect(peekHost.querySelector('[data-ask-canvas-status="true"]')).toBeNull();
    expect(registerPeek).not.toHaveBeenCalled();
    idle.unmount();

    sessionFixture(null, { refusal: 'needs-clarification' });
    render(host());
    await waitFor(() => { expect(peekHost.querySelector('[data-ask-canvas-status="true"]')).not.toBeNull(); });
    expect(registerPeek).toHaveBeenCalledWith(expect.objectContaining({ kind: 'creative-partner', active: true }));
    // The card keeps its one announcement: the status sentence, as a polite status region.
    const status = within(peekHost).getByRole('status');
    expect(status.textContent).toBe(ASK_COPY.clarification(''));
    expect(within(peekHost).getByRole('button', { name: ASK_COPY.answerInAsk })).toBeTruthy();
    peekHost.remove();
  });

  /**
   * R97 — the peek the control asks for is computed by `AskPanel` for its
   * sheet and manual presentations only. Beside the column the photo is already in
   * view and the request reaches nothing, so the escape is withdrawn there instead of
   * standing in the header as a focusable no-op.
   */
  it('offers View Photo only where a surface is actually covering the photo', async () => {
    sessionFixture();
    const props = { active: true };
    const mounted = render(<CreativePartnerWorkspaceHost {...props} presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(screen.queryByRole('button', { name: HOST_COPY.legacy })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.viewPhoto })).toBeNull();
    // The other escape is unconditional, so its presence tells a withdrawn control
    // apart from a header that failed to render.
    expect(screen.getByRole('button', { name: ASK_COPY.showEditorPanels })).toBeTruthy();
    // `sheet-peek` and `editor-panels` are the states the control asks FOR: the whole Ask
    // surface is withdrawn behind the strip there, so the header is measured with hidden
    // elements included. The column is the only presentation that renders no control.
    const rendered: string[] = [];
    for (const presentation of ['column', 'sheet-review', 'sheet-peek', 'editor-panels'] as const) {
      mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation={presentation} />);
      if (screen.queryByRole('button', { hidden: true, name: ASK_COPY.viewPhoto })) rendered.push(presentation);
    }
    expect(rendered).toEqual(['sheet-review', 'sheet-peek', 'editor-panels']);
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="sheet-review" />);
    expect(screen.getByRole('button', { name: ASK_COPY.viewPhoto })).toBeTruthy();
    mounted.rerender(<CreativePartnerWorkspaceHost {...props} presentation="column" />);
    expect(screen.queryByRole('button', { hidden: true, name: ASK_COPY.viewPhoto })).toBeNull();
  });

  it('closes the shell without ending the assignment or changing unsent words', async () => {
    const { session } = sessionFixture();
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', editorPanelsVisible: false });
    const close = vi.fn(() => useAgentWorkspaceStore.getState().closeWorkspace());
    const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" onClose={close} />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Keep these words' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.close }));
    expect(close).toHaveBeenCalledOnce();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, showAskOnPhotoOpen: false });
    rendered.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" onClose={close} />);
    expect(session.dispose).not.toHaveBeenCalled();
    expect((composer as HTMLTextAreaElement).value).toBe('Keep these words');
    useAgentWorkspaceStore.getState().openWorkspace();
    rendered.rerender(<CreativePartnerWorkspaceHost active presentation="column" onClose={close} />);
    expect(actions.createCreativePartnerSession).toHaveBeenCalledOnce();
    expect((composer as HTMLTextAreaElement).value).toBe('Keep these words');
    expect(useAgentWorkspaceStore.getState().showAskOnPhotoOpen).toBe(true);
  });

  /**
   * G18 gave the greyed Compare Two Treatments a named reason paragraph. UX10 A2 goes further: an
   * unavailable action is not rendered, and its explanation goes with it. Offered, it sits in More Options.
   */
  it('does not offer Compare Two Treatments while it is unavailable, and offers it inside More Options once it is', async () => {
    const assigned = creativeAssignmentViewFixtureV1();
    sessionFixture(null, { brief: assigned.brief });
    const mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
    expect(screen.queryByRole('button', { name: TASTE_COPY.compare })).toBeNull();
    expect(screen.queryByText(TASTE_COPY.comparisonUnavailable)).toBeNull();
    mounted.unmount();

    // Available again, the sentence and its idref both go: nothing explains an offered control.
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const draft = await createCreativeAssignmentDraftV1({ assignmentId: checked.assignmentId, branchId: checked.currentDraft!.branchId,
      parentBranchId: checked.currentDraft!.parentBranchId, intentRevision: checked.currentDraft!.intentRevision,
      graph: { ...checked.currentDraft!.graph, regions: [],
        operations: checked.currentDraft!.graph.operations.filter(operation => operation.kind === 'temperature' && operation.scope.kind === 'whole-photo') } });
    expect(draft).not.toBeNull();
    sessionFixture(null, { ...checked, currentDraft: draft, actions: { ...checked.actions, 'start-taste': { enabled: true } } });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const offered = await screen.findByRole('button', { name: TASTE_COPY.compareWarmth }) as HTMLButtonElement;
    expect(offered.getAttribute('aria-disabled')).toBe('false');
    expect(offered.closest('details')).toBe(screen.getByText(ASK_COPY.moreOptions).closest('details'));
    const valueId = offered.getAttribute('aria-describedby');
    expect(valueId).not.toBeNull();
    expect(document.getElementById(valueId!)?.textContent).toBe(TASTE_COPY.currentWarmth(180));
    expect(screen.queryByText(TASTE_COPY.comparisonUnavailable)).toBeNull();
  });

  it('gives every mounted host its own Compare description id', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const draft = await createCreativeAssignmentDraftV1({ assignmentId: checked.assignmentId, branchId: checked.currentDraft!.branchId,
      parentBranchId: checked.currentDraft!.parentBranchId, intentRevision: checked.currentDraft!.intentRevision,
      graph: { ...checked.currentDraft!.graph, regions: [],
        operations: checked.currentDraft!.graph.operations.filter(operation => operation.kind === 'temperature' && operation.scope.kind === 'whole-photo') } });
    sessionFixture(null, { ...checked, currentDraft: draft, actions: { ...checked.actions, 'start-taste': { enabled: true } } });
    render(<><CreativePartnerWorkspaceHost active presentation="column" />
      <CreativePartnerWorkspaceHost active presentation="column" /></>);
    await waitFor(() => { expect(screen.getAllByRole('button', { name: TASTE_COPY.compareWarmth })).toHaveLength(2); });
    const ids = screen.getAllByRole('button', { name: TASTE_COPY.compareWarmth }).map(node => node.getAttribute('aria-describedby'));
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(document.getElementById(id!)?.textContent).toBe(TASTE_COPY.currentWarmth(180));
  });

  it('consumes an Ask-only draft once on activation without admission or execution', async () => {
    const { dispatch, admitSource } = sessionFixture();
    expect(publishAskWorkspaceDraft('A softer portrait')).toBe('published');
    const mounted = render(<CreativePartnerWorkspaceHost active={false} presentation="column" />);
    expect(useAskWorkspaceDraftStore.getState().pending?.text).toBe('A softer portrait');
    mounted.rerender(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect((composer as HTMLTextAreaElement).value).toBe('A softer portrait');
    expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    expect(publishAskWorkspaceDraft('Replace it')).toBe('occupied');
    expect(dispatch).not.toHaveBeenCalled(); expect(admitSource).not.toHaveBeenCalled();
    mounted.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" />);
    expect(publishAskWorkspaceDraft('Replace hidden words')).toBe('occupied');
    mounted.unmount();
    expect(useAskWorkspaceDraftStore.getState().composerOccupied).toBe(false);
  });

  it('retains a queued project selection while words are unsent and claims only on the explicit review click', async () => {
    const { session, dispatch, admitSource } = sessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Keep my current words' } });
    act(() => { publishProjectContextHandoffV1({ projectId: 'review-project', projectRevision: 1, records: [], briefRevision: null }, 'edit-context'); });
    fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.context }));
    expect((screen.getByRole('button', { name: HOST_COPY.reviewProjectContext }) as HTMLButtonElement).disabled).toBe(true);
    expect(useProjectContextHandoffStore.getState().pending?.projectId).toBe('review-project');
    expect(useProjectContextHandoffStore.getState().assignmentOccupied).toBe(true);
    fireEvent.change(composer, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: HOST_COPY.reviewProjectContext }));
    expect(useProjectContextHandoffStore.getState().pending).toBeNull();
    expect(session.context.install).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled(); expect(admitSource).not.toHaveBeenCalled();
  });

  /**
   * ASK6 change 1, measured on the real host with a seven-layer photo open (the sample document's shape). Before this
   * round the same screen showed five buttons (Show Editor Panels, Set Up the Engine, Flatten Image, Clear Unsent
   * Words, Show Me) and two disclosures; with a one-layer photo it showed nine buttons. "Visible" excludes anything
   * hidden, `sr-only`, or inside a closed disclosure other than its summary.
   */
  it('shows the header, starters, the box and its send before a first request, and the blockers after one', async () => {
    const fixture = sessionFixture();
    fixture.admitSource.mockResolvedValue({ code: 'refused', reason: 'unsupported', source: 'layered', layers: 7, editableLayers: 1, layerReason: 'layer-topology' });
    Object.assign(actions, { flattenImage: vi.fn() });
    const base = createBlankDocument(9, 5, 'Sample');
    useEditorStore.setState({ document: { ...base, layers: Array.from({ length: 7 }, (_, index) => ({ ...base.layers[0]!, id: `layer-${index.toString()}` })) } });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      const shown = (element: Element) => !element.closest('[hidden]') && !element.closest('.sr-only')
        && !(element.parentElement?.closest('details:not([open])') && !element.closest('summary'));
      const root = document.querySelector('[data-ask-experience="true"]')!;
      const visible = (selector: string) => [...root.querySelectorAll(selector)].filter(shown);
      expect(root.querySelector('[data-engine-estimate]')).toBeNull();
      expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.copy })).toBeNull();
      expect(visible('button').map(button => button.getAttribute('aria-label') ?? button.textContent))
        // The header's engine chip comes first: a found engine needs a look, and its name holds its visible words.
        .toEqual([ASK_ENGINE_CHIP_COPY.tip.attention, ASK_COPY.showEditorPanels, // The job list above the box (with no engine connected, every job asks this device), then the box's Ideas, Add Image and Brush (Point left with live-photo).
        'Clean up', 'White background', 'Remove something…', 'Blur background', 'Add a shadow', 'Styles',
        ASK_COMPOSER_COPY.ideas, ASK_COMPOSER_COPY.addImage, ASK_AREA_COPY.brushToolLabel, ASK_COPY.submit]);
      const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
      // Setup's button shares More Options' "Image Engine…" row name; none shows outside that menu.
      expect(screen.queryAllByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup }).filter(button => !options.contains(button))).toEqual([]);
      expect(options.querySelector('[data-general-image-candidate-options]')).toBeNull();
      expect(visible('input, textarea, select')).toEqual([composer]);
      expect(visible('details').map(details => details.querySelector('summary')?.textContent)).toEqual([ASK_COPY.moreOptions]);
      expect(visible('h2').map(heading => heading.textContent)).toEqual([ASK_COPY.title]);
      expect(screen.queryAllByRole('button', { name: GENERAL_IMAGE_COPY.launch }).filter(button => !options.contains(button))).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Enter Address' })).toBeNull();

      // The request names its layer limit; optional engine setup keeps its place in More Options.
      fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      expect(await screen.findByText(askSourceRefusalCopy({ reason: 'unsupported', source: 'layered', layers: 7, editableLayers: 1, layerReason: 'layer-topology' }))).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Flatten/ })).toBeNull();
      expect(screen.queryByText(ENGINE_CONNECTION_COPY.absent)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Enter Address' })).toBeNull();
    } finally { delete (actions as { flattenImage?: unknown }).flattenImage; }
  });

  it('keeps pre-request area and treatment controls out of the initial Ask view', async () => {
    sessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(screen.queryByRole('button', { name: ASK_COPY.markArea })).toBeNull();
    expect(screen.queryByRole('button', { name: TASTE_COPY.compare })).toBeNull();
    expect(screen.queryByText(TASTE_COPY.comparisonUnavailable)).toBeNull();
  });

  it('ends a part drag armed for one photo when the person switches to another photo', async () => {
    sessionFixture();
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Portrait') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    act(() => beginAskAreaPendingRequest({ key: 'portrait:1', text: 'sharpen the eyes', prompt: 'Drag over the eyes' }));
    expect(getAskAreaRawState()).toMatchObject({ toolMode: 'brush', pendingRequest: { text: 'sharpen the eyes' } });
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Landscape') }));
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(getAskAreaRawState()).toMatchObject({ toolMode: 'idle', pendingRequest: null });
  });

  it('leaves an engine-owned mark for the waiting engine task', async () => {
    const { dispatch, admitSource } = sessionFixture();
    const photo = createBlankDocument(9, 5, 'Portrait');
    act(() => useEditorStore.setState({ document: photo }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    const pixels = new Float32Array(photo.width * photo.height);
    pixels[13] = 1;
    await act(async () => {
      beginAskAreaPendingRequest({ key: 'engine-area:task:1', text: 'Retouch the marked spot', prompt: 'Mark the spot' });
      completeAskAreaMarkedGesture({ documentId: photo.id, revision: photo.revision, width: photo.width, height: photo.height }, pixels);
    });
    expect(admitSource).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('does no source admission on open or file change and admits once on an explicit request', async () => {
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: null });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    let composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    expect(admitSource).not.toHaveBeenCalled();
    const document = createBlankDocument(9, 5, 'Portrait');
    act(() => useEditorStore.setState({ document }));
    composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(admitSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    expect(admitSource).toHaveBeenCalledExactlyOnceWith(document, expect.any(Function));
    expect(dispatch).toHaveBeenCalledWith({ type: 'submit', text: 'Warmer overall', context: null });
    expect((composer as HTMLTextAreaElement).value).toBe('');
  });

  // UX14 A: the survey's "Make it warmer" on a transparent PNG was answered as a request this workflow cannot make. The
  // photo was the reason; the answer says so and what to do, and keeps the words.
  it('answers a photo refused for its transparency with what to do to the photo, keeping the words', async () => {
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Icon') });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    admitSource.mockResolvedValueOnce({ code: 'refused', reason: 'unsupported', source: 'translucent' });
    fireEvent.change(composer, { target: { value: ASK_STARTERS[0]!.text } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(await screen.findByText(ASK_COPY.quickEditsNeedOpaque)).toBeTruthy();
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    expect((composer as HTMLTextAreaElement).value).toBe(ASK_STARTERS[0]!.text);
    // Any other refused source keeps its own answer.
    admitSource.mockResolvedValueOnce({ code: 'refused', reason: 'unsupported' });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(await screen.findByText(ASK_REFUSAL_COPY.unsupported)).toBeTruthy();
    expect(screen.queryByText(ASK_COPY.quickEditsNeedOpaque)).toBeNull();
  });

  it('sends a first request to the image engine only while a hand-made setup is remembered (ASK2)', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const { dispatch, admitSource, session } = sessionFixture();
    session.prepareSource = vi.fn(); session.pausePreparation = vi.fn();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    let composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    try {
      act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
      act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') }));
      composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      vi.mocked(session.pausePreparation).mockClear();
      fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
      // The press goes to the engine, which this fixture has found but not connected: the neutral name, not this device's.
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      const task = await screen.findByTestId('engine-task');
      expect(task.dataset.express).toBe('true');
      expect(task.textContent).toBe('Put it on a beach');
      expect(session.pausePreparation).toHaveBeenCalled();
      // The on-device Ask route was not asked, and no photo was admitted to it.
      expect(dispatch).not.toHaveBeenCalled();
      expect(admitSource).not.toHaveBeenCalled();
    } finally { generalImageSessionSetup.clear(); }
  });

  it.each(['darken it, it looks off', 'the lighting is bad, darken it', 'it looks bad, make it darker', 'it looks bad'])(
    'keeps “%s” on the device while an engine setup is remembered', async words => {
      const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
      const { dispatch, admitSource, session } = sessionFixture();
      // A dark product on a dim backdrop, measured as Ask measures the open photo.
      const size = 64, rgba = new Uint8Array(size * size * 4), dimensions = { width: size, height: size };
      for (let i = 0; i < size * size; i++) rgba.set([...(Math.abs(i % size - 31.5) < 16 && Math.abs(Math.floor(i / size) - 31.5) < 16 ? [70, 30, 20] : [165, 165, 165]), 255], i * 4);
      const statistics = withExposureEvidence(analysePhotoStatistics(rgba, undefined, dimensions), rgba, undefined, dimensions);
      session.peekPhotoStatistics = () => statistics;
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      try {
        act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
        act(() => useEditorStore.setState({ document: createBlankDocument(size, size, 'Product') }));
        fireEvent.change(await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }), { target: { value: words } });
        fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
        await waitFor(() => expect(admitSource.mock.calls.length > 0 || screen.queryByTestId('engine-task') !== null).toBe(true));
        expect(screen.queryByTestId('engine-task')).toBeNull();
        await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: words })));
      } finally { generalImageSessionSetup.clear(); }
    });

  it.each([false, true])('routes the whole FT09 request from Ask (engine offered: %s)', async offered => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const { dispatch, admitSource } = sessionFixture();
    const request = 'Make this Amazon-ready: remove both gray captions on the left and the corner logo, lift the locker brightness slightly, and center the locker bank on a pure white 1000 × 1000 square with 8% margin.';
    const photo = createBlankDocument(1000, 1000, 'Locker bank');
    useEditorStore.setState({ document: photo });
    try {
      if (offered) generalImageSessionSetup.offer('a'.repeat(64));
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: request } });
      // With an offer the press goes to the engine, which this fixture has found but not connected: the neutral name, not this device's.
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      if (offered) {
        const task = await screen.findByTestId('engine-task');
        expect(task.textContent).toBe(request);
        expect(task.dataset.express).toBe('false');
        expect(dispatch).not.toHaveBeenCalled();
        expect(admitSource).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: request })));
        expect(screen.queryByTestId('engine-task')).toBeNull();
      }
      expect(actions.generalImage.capture).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(photo);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { generalImageSessionSetup.clear(); }
  });

  it('answers a spreadsheet export in Ask even with a remembered engine', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: 'Export my shop customer list as a spreadsheet' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      await waitFor(() => expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(ASK_COPY.photoEditsOnly));
      expect(screen.queryByTestId('engine-task')).toBeNull();
      expect(engineConnection.discover).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(admitSource).not.toHaveBeenCalled();
    } finally { generalImageSessionSetup.clear(); }
  });

  it('keeps a typed retouch local and opens its send review after the device declines, even with a remembered engine', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const words = 'Remove the red promotional text';
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'unsupported' });
    const { dispatch } = sessionFixture(null, { ...view, actions: { ...view.actions, steer: { enabled: false, reason: 'invalid-input' } } });
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: words } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      await waitFor(() => expect(document.querySelector('li[aria-label="Request 1"]')?.textContent ?? '').toContain(words));
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: words }));
      // The device declined, so the engine's send review opens with the words; nothing is sent until the person chooses.
      const task = await screen.findByTestId('engine-task');
      expect(task.textContent).toBe(words);
      expect(task.dataset.express).toBe('false');
      expect(task.dataset.reviewBeforeSend).toBe('true');
      expect([...engineEntry.express]).toHaveLength(0);
    } finally { generalImageSessionSetup.clear(); }
  });

  it.each(['kept', 'offered', 'none'] as const)('hands a declined corner-logo removal to the engine review once (%s engine)', async engine => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const words = 'Remove the lower-right Mailboxes logo. Preserve the lock and its reflections.';
    const view = creativeAssignmentViewFixtureV1({ brief: null, refusal: 'mark-removal-not-isolated' });
    const { dispatch } = sessionFixture(null, { ...view, actions: { ...view.actions, steer: { enabled: false, reason: 'invalid-input' } } });
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Mailbox') });
    if (engine === 'offered') generalImageSessionSetup.offer('a'.repeat(64));
    if (engine === 'kept') generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: words } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      // The device answers first: nothing reaches the engine before its decline.
      await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: words })));
      if (engine === 'none') {
        await waitFor(() => expect(document.querySelector('[data-ask-reply]')?.textContent).toContain(ASK_COPY.markRemovalDeclined('logo')));
        expect(screen.queryByTestId('engine-task')).toBeNull();
        expect(engineConnection.discover).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeNull();
      } else {
        const task = await screen.findByTestId('engine-task');
        expect(task.textContent).toBe(words);
        expect(task.dataset.express).toBe('false');
        expect(task.dataset.reviewBeforeSend).toBe('true');
      }
      expect([...engineEntry.open]).toHaveLength(engine === 'none' ? 0 : 1);
      expect([...engineEntry.express]).toHaveLength(0);
    } finally { generalImageSessionSetup.clear(); }
  });

  it.each(['Warmer', 'Make it warmer and brighter', 'Enhance', 'Fix the lighting', 'Enhance and add a balloon',
    'Remove the background', 'warmer and remove the background'])('reads local steps before opening a remembered engine for %s', async words => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const { dispatch, admitSource } = sessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    try {
      act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
      act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') }));
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: words } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
      expect(admitSource).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: words }));
      expect(screen.queryByTestId('engine-task')).toBeNull();
      expect(engineConnection.discover).not.toHaveBeenCalled();
    } finally { generalImageSessionSetup.clear(); }
  });

  it.each([false, true])('opens a send review with only unsupported words after an explicit click (kept: %s)', async afterKeep => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const base = await creativeAssignmentCheckedViewFixtureV1();
    const words = 'Warm it and add a plant and replace the floor with marble';
    const remainder = 'add a plant. replace the floor with marble';
    const missing = ['add a plant', 'replace the floor with marble'].map((wording, index) => ({
      ...base.brief!.clauses[0]!, clauseId: `missing-${index}`, wording, support: 'unsupported' as const,
      assessment: 'unserved' as const, operation: null,
    }));
    const { dispatch, session, publish } = liveSessionFixture();
    const partial: CreativeAssignmentViewV1 = {
      ...base,
      execution: 'awaiting-choice',
      decision: { kind: 'partial', decisionId: 'partial-review', attempt: base.displayedFrame!.attempt,
        branchIds: [base.currentDraft!.branchId], clauseIds: missing.map(clause => clause.clauseId), delegatedResolutionAllowed: false },
      brief: { ...base.brief!, originalText: words, clauses: [...base.brief!.clauses, ...missing] },
      reply: { kind: 'draft', text: 'Warmer', parts: [], skipped: missing.map(clause => clause.wording) },
    };
    vi.mocked(session.keep).mockImplementation(async review => {
      const historyCommand = commitAskTestLayer();
      publish({ ...partial, viewRevision: partial.viewRevision + 1, execution: 'idle', decision: null,
        publication: 'committed', publicationReview: null, displayedFrame: null, currentDraft: null,
        presentation: 'live-document', brief: { ...partial.brief!, clauses: missing },
        announcement: { id: 'kept-compound', code: 'committed' } });
      return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    });
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox');
      fireEvent.change(composer, { target: { value: words } });
      fireEvent.keyDown(composer, { key: 'Enter' });
      await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: words })));
      act(() => publish(partial));
      await screen.findByRole('button', { name: ASK_COPY.engineOneLineLink(remainder) });
      if (afterKeep) {
        fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keepPartial }));
        await screen.findByText(ASK_COPY.keptReceipt);
      }
      expect(screen.queryByTestId('engine-task')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.engineOneLineLink(remainder) }));
      const task = await screen.findByTestId('engine-task');
      expect(task.textContent).toBe(remainder);
      expect(task.dataset.express).toBe('false');
      expect(task.dataset.reviewBeforeSend).toBe('true');
    } finally { generalImageSessionSetup.clear(); }
  });

  it('consults native admission for a supported layered request even with an engine setup', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const { dispatch } = sessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    let composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    try {
      act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
      act(() => { useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') }); useEditorStore.getState().addLayer({ name: 'Second' }); });
      composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: 'Warmer' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Warmer' })));
      expect(screen.queryByTestId('engine-task')).toBeNull();
    } finally { generalImageSessionSetup.clear(); }
  });

  it('MAGIC1 A1 item 3: after Keep, "Kept." with the editor\'s Undo of that one command; Undo restores and Ask continues', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const fixture = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      keep: vi.fn(async review => {
        // The canvas's Keep: one native History command.
        const historyCommand = commitAskTestLayer();
        view = { ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
        for (const listener of [...listeners]) listener();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    const layers = useEditorStore.getState().document!.layers.length;
    await act(async () => { fireEvent.click(keep); });
    expect(useEditorStore.getState().document!.layers.length).toBe(layers + 1);
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    fixture.admitSource.mockClear();
    await act(async () => { fireEvent.click(undo); });
    expect(useEditorStore.getState().document!.layers.length).toBe(layers);
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    // Ask continues from the restored photo, as Continue From This Photo would, and says what happened.
    await waitFor(() => expect(fixture.admitSource).toHaveBeenCalledTimes(1));
    expect(screen.getByText(ASK_COPY.replyUndone)).toBeTruthy();
  });

  it('arms the composer Brush from More Options → Mark Area instead of opening a second area review', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const fixture = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session, client: { ...fixture.session.client, getView: () => checked } };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const mark = await screen.findByRole('button', { name: ASK_COPY.markArea });
    await act(async () => { fireEvent.click(mark); });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    expect(session.createRegionReview).not.toHaveBeenCalled();
  });

  it('keeps a marked area after Keep, bound to the kept photo, so the next request still means this area', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const fixture = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        view = { ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
        for (const listener of [...listeners]) listener();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    const marked = useEditorStore.getState().document!;
    const mask = new Float32Array(9 * 5);
    mask.fill(1, 0, 18);
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    act(() => setAskMarkedArea({ documentId: marked.id, revision: marked.revision, width: 9, height: 5 }, mask));
    await act(async () => { fireEvent.click(keep); });
    const kept = useEditorStore.getState().document!;
    expect(kept.revision).not.toBe(marked.revision);
    const area = resolveActiveAskArea(kept);
    expect(area.hasArea).toBe(true);
    expect(area.featheredMask).toBe(mask);
  });

  // say-yes (d): a mark made to answer Ask's own pick belongs to that turn. After its background draft is kept, the
  // composer has no area chip and the next request is about the whole photo again.
  it('drops the mark Ask asked for when that turn is kept, so the composer has no area chip', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const fixture = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        view = { ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
        for (const listener of [...listeners]) listener();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    const marked = useEditorStore.getState().document!;
    const mask = new Float32Array(9 * 5);
    mask.fill(1, 0, 18);
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => {
      beginAskAreaPendingRequest({ key: 'photo:1', text: 'make the background white', prompt: 'Click the subject to keep', mode: 'point' });
      completeAskAreaMarkedGesture({ documentId: marked.id, revision: marked.revision, width: 9, height: 5 }, mask);
    });
    expect(resolveActiveAskArea(marked).hasArea).toBe(true);
    await act(async () => { fireEvent.click(keep); });
    expect(resolveActiveAskArea(useEditorStore.getState().document).hasArea).toBe(false);
    expect(screen.queryByRole('button', { name: ASK_AREA_COPY.removeArea })).toBeNull();
  });

  it('after Keep, "undo" / "undo that" is the one History Undo of the Keep, and the kept edit comes back as the draft to refine', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    let kept = false;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const restoreUndoneKeep = vi.fn(() => {
      kept = false;
      publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] } });
      return true;
    });
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      refersToKeep: text => kept && (text === 'undo' || text === 'undo that' || text === 'not that' || text === 'go back'),
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        kept = true;
        publish({ ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    const before = useEditorStore.getState();
    const undoDepth = before.history.undoStack.length, layers = before.document!.layers.length;
    await act(async () => { fireEvent.click(keep); });
    const keepCommand = useEditorStore.getState().history.undoStack.at(-1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth + 1);
    const composer = screen.getByRole('textbox', { name: ASK_COPY.correctionLabel });
    fireEvent.change(composer, { target: { value: 'undo' } });
    fireEvent.click(sendAs('steer'));
    // Exactly the Keep is undone: History is back to where it stood, with that one command to redo.
    const history = useEditorStore.getState().history;
    expect(history.undoStack).toHaveLength(undoDepth);
    expect(history.redoStack.at(-1)).toBe(keepCommand);
    expect(useEditorStore.getState().document!.layers).toHaveLength(layers);
    expect(fixture.dispatch).not.toHaveBeenCalled();
    await waitFor(() => expect(restoreUndoneKeep).toHaveBeenCalledOnce());
    expect(fixture.admitSource).toHaveBeenCalledOnce();
    expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_COPY.replyUndone)).toBeNull();
    // The restored draft writes nothing to History, and the next words build on it through Ask.
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth);
    fireEvent.change(screen.getByRole('textbox', { name: ASK_COPY.correctionLabel }), { target: { value: 'warmer' } });
    fireEvent.click(sendAs('steer'));
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'steer', text: 'warmer', context: view.inputContext });
  });

  async function keptSessionWithRestore() {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const restorable = { kept: 'snapshot' } as never;
    const restoreUndoneKeep = vi.fn((_snapshot: unknown) => {
      publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] } });
      return true;
    });
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      peekRestorableKeep: () => restorable,
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        publish({ ...checked, viewRevision: view.viewRevision + 1, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    return { fixture, restorable, restoreUndoneKeep };
  }

  it('Cmd+Z or a History click on an Ask Keep brings the kept edit back as the draft, as Ask\'s own Undo does', async () => {
    const { fixture, restorable, restoreUndoneKeep } = await keptSessionWithRestore();
    act(() => useEditorStore.getState().undo());
    await waitFor(() => expect(restoreUndoneKeep).toHaveBeenCalledExactlyOnceWith(restorable));
    expect(fixture.admitSource).toHaveBeenCalled();
    expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone)).length).toBeGreaterThan(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('keeps Undo plain when later work waits in Redo, so keeping again cannot drop it', async () => {
    const { restoreUndoneKeep } = await keptSessionWithRestore();
    act(() => useEditorStore.getState().addLayer({ name: 'Moved afterwards' }));
    act(() => { useEditorStore.getState().undo(); useEditorStore.getState().undo(); });
    await new Promise(resolve => setTimeout(resolve, 320));
    expect(useEditorStore.getState().history.redoStack).toHaveLength(2);
    for (const call of restoreUndoneKeep.mock.calls) expect(call[0]).toBeNull();
  });

  it('clicking Undo beside Kept. restores the draft in sheet-review and settles a later Discard cleanly', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      let view: CreativeAssignmentViewV1 = unboundView();
      const listeners = new Set<() => void>();
      const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
      const fixture = sessionFixture();
      const dispatch = vi.fn<CreativePartnerCanvasSessionV1['client']['dispatch']>(input => {
        if (input.type === 'submit') publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: 'Warmer, +48%.', parts: [] } });
        if (input.type === 'dismiss-preview') publish({ ...checked, viewRevision: view.viewRevision + 1, currentDraft: null, displayedFrame: null, publicationReview: null, presentation: 'live-document', reply: null });
        return { code: 'accepted' as const };
      });
      const restoreUndoneKeep = vi.fn(() => {
        publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] } });
        return true;
      });
      const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
        client: { ...fixture.session.client, dispatch, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
        restoreUndoneKeep,
        keep: vi.fn(async review => {
          const historyCommand = commitAskTestLayer();
          publish({ ...checked, viewRevision: view.viewRevision + 1, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null,
            presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
          return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
        }) };
      actions.createCreativePartnerSession.mockResolvedValue(session);
      act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
      const mounted = render(<CreativePartnerWorkspaceHost active presentation="sheet-review" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: 'Make it warmer' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
      await waitFor(() => expect((keep as HTMLButtonElement).disabled).toBe(false));
      await act(async () => { fireEvent.click(keep); });
      const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
      await act(async () => { fireEvent.click(undo); });
      await waitFor(() => expect(restoreUndoneKeep).toHaveBeenCalledOnce());
      expect(await screen.findByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone)).toBeTruthy();
      expect(screen.queryByText(ASK_COPY.replyUndone)).toBeNull();
      mounted.rerender(<CreativePartnerWorkspaceHost active presentation="column" />);
      const discard = await screen.findByRole('button', { name: ASK_COPY.discard });
      fireEvent.click(discard);
      // The pill on the photo says the same word, so look for it in the thread.
      const discarded = await screen.findAllByText(ASK_STEP_COPY.state['not-kept']);
      expect(discarded.filter(element => element.closest('[data-ask-kept-pill]') === null).length).toBeGreaterThan(0);
      expect(screen.queryByText(ASK_COPY.replyUndone)).toBeNull();
    } finally {
      workspace.remove();
    }
  });

  it('MAGIC1 A1 item 3: Undo is withdrawn once anything else lands in History', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const fixture = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        view = { ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
        for (const listener of [...listeners]) listener();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    act(() => useEditorStore.getState().addLayer({ name: 'Later work' }));
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('flushes a pending raster stroke before Keep Undo, refuses with a plain message instead of undoing that stroke, and restores no draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    let kept = false;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const restoreUndoneKeep = vi.fn(() => true);
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      refersToKeep: text => kept && text === 'undo',
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        kept = true;
        publish({ ...checked, viewRevision: checked.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    const keptLayerId = useEditorStore.getState().activeLayerId!;
    fixture.admitSource.mockClear();
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerName(keptLayerId, 'Smudge stroke');
    });
    try {
      const composer = screen.getByRole('textbox', { name: ASK_COPY.correctionLabel });
      fireEvent.change(composer, { target: { value: 'undo' } });
      fireEvent.click(sendAs('steer'));
    } finally {
      unregister();
    }
    const after = useEditorStore.getState();
    expect(after.document!.layers.find(layer => layer.id === keptLayerId)?.name).toBe('Smudge stroke');
    expect(after.history.redoStack).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    // Saving the stroke changed History, so the answer says so instead of implying nothing happened.
    expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pendingEditSaved(false))).length).toBeGreaterThan(0);
    expect(screen.queryByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept)).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 320));
    expect(fixture.admitSource).not.toHaveBeenCalled();
    expect(restoreUndoneKeep).not.toHaveBeenCalled();
  });

  it('does not admit or restore a draft when Undo finishes without a verified preimage', async () => {
    const original = createBlankDocument(9, 5, 'Photo');
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const restoreUndoneKeep = vi.fn(() => true);
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        const historyCommand = commitAskTestLayer();
        publish({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: original }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    fixture.admitSource.mockClear();
    let mutated = false;
    const unsubscribe = useEditorStore.subscribe(state => {
      if (!mutated && state.document === original) {
        mutated = true;
        useEditorStore.setState({ document: { ...original } });
      }
    });
    try {
      const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
      await act(async () => { fireEvent.click(undo); });
    } finally {
      unsubscribe();
    }
    await new Promise(resolve => setTimeout(resolve, 320));
    expect(fixture.admitSource).not.toHaveBeenCalled();
    expect(restoreUndoneKeep).not.toHaveBeenCalled();
  });

  it('parses compound post-Keep undo prefixes without matching bare undo or ordinary requests', () => {
    expect(splitKeepUndoPrefix('undo that and try cooler')).toEqual({ undoText: 'undo that', followUpText: 'cooler' });
    expect(splitKeepUndoPrefix('Undo, then try to make it warmer')).toEqual({ undoText: 'Undo', followUpText: 'make it warmer' });
    expect(splitKeepUndoPrefix('go back and brighter')).toEqual({ undoText: 'go back', followUpText: 'brighter' });
    expect(splitKeepUndoPrefix('undo that')).toBeNull();
    expect(splitKeepUndoPrefix('make it cooler')).toBeNull();
  });

  it('undoes a kept edit and drafts the replacement direction on "undo that and try cooler", while still refusing after a manual edit', async () => {
    const { createCreativeAssignmentCoordinatorV1 } = await import('@/automationRuntime/creativePartner/assignmentCoordinator');
    const { interpretCreativeAssignmentLocallyV1 } = await import('@/lib/automation/agent/creativePartner/intentCompiler');
    const original = createBlankDocument(12, 8, 'Photo');
    let branch = 0;
    const controller = createCreativeAssignmentCoordinatorV1({
      sessionId: 'post-keep-compound',
      assignmentId: 'post-keep-compound-a1',
      source: null,
      graph: null,
      coverage: {
        getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
          automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
        admit: () => ({ code: 'admitted' }),
        revoke: () => {},
        continue: () => ({ code: 'covered' }),
      },
      stages: {
        observe: async request => ({ code: 'observed', source: request.attempt.source }),
        interpret: async request => interpretCreativeAssignmentLocallyV1(request),
        propose: async request => {
          if (!request.brief.clauses.some(clause => clause.support === 'executable')) return { code: 'refused', reason: 'needs-clarification' };
          const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `b-${++branch}`,
            parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
          return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
        },
        render: async request => {
          const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
            attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
          const evidence = { evidenceId: `proof-${request.attempt.attemptId}`, binding: { attempt: request.attempt, branchId: frame.branchId,
            graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact' as const,
            contextManifestDigest: null }, clauseIds: [], channel: 'mechanical' as const, kind: 'native-operations' as const,
            status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null };
          return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
        },
        evaluate: async request => ({ code: 'evaluated', evaluation: {
          disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
          branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
        showRetained: async request => {
          const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
            attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
          return { code: 'draft-ready', draft: request.draft, frame, evidence: [] };
        },
        dismissPreview: () => {},
        release: () => {},
      },
    });
    const prepareReviewIfReady = () => {
      const current = controller.client.getView();
      if (!current.currentDraft || !current.displayedFrame || !current.source || current.publicationReview || current.execution !== 'idle') return;
      controller.host.notify({
        type: 'publication-review-prepared',
        review: {
          reviewId: `review-${current.currentDraft.branchId}`,
          branchId: current.currentDraft.branchId,
          graphDigest: current.currentDraft.graphDigest,
          source: current.source,
          finalFrameId: current.displayedFrame.frameId,
          proofDigests: ['d'.repeat(64)],
          destination: 'active-document',
          count: 1,
        },
      });
    };
    controller.client.subscribe(() => queueMicrotask(prepareReviewIfReady));
    const base = sessionFixture();
    const restoreUndoneKeep = vi.fn(() => true);
    const session: CreativePartnerCanvasSessionV1 = {
      ...base.session,
      client: controller.client,
      admitSource: vi.fn(async doc => {
        const source = {
          documentId: doc!.id, revision: doc!.revision, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
          width: doc!.width, height: doc!.height, sourceDigest: `${String(doc!.revision).padStart(2, '0')}`.padEnd(64, 'b'),
          sourceDigestAlgorithm: 'sha256-native-source-v1' as const, sourceTier: 'S0' as const,
        };
        controller.host.notify({ type: 'source-changed', source });
        const res = controller.client.dispatch({ type: 'reconcile-source', source });
        return res.code === 'refused' ? res : { code: 'admitted' as const };
      }),
      refersToKeep: text => controller.host.refersToKeep?.(text) ?? false,
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
        const historyCommand = commitAskTestLayer();
        const doc = useEditorStore.getState().document!;
        const nextSource = { ...review.source, revision: doc.revision, historyEpoch: review.source.historyEpoch + 1, sourceDigest: `${String(doc.revision).padStart(2, '0')}`.padEnd(64, 'c') };
        const outcome = { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId,
          anchor: { currentSource: nextSource, publicationId: review.reviewId, commandId: `command-${review.reviewId}`, ownedGraphDigest: review.graphDigest } };
        controller.host.notify({ type: 'publication-settled', outcome });
        return { ...outcome, historyCommand };
      }),
    };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: original }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'brighten it' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: ASK_COPY.keep }).some(button => !(button as HTMLButtonElement).disabled)).toBe(true));
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: ASK_COPY.keep })[0]!); });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });

    // Compound post-Keep undo reverts History (1 -> 0) and drafts Cooler instead of saying "already kept".
    const nextComposer = screen.getByRole('textbox', { name: ASK_COPY.correctionLabel });
    fireEvent.change(nextComposer, { target: { value: 'undo that and try cooler' } });
    fireEvent.click(sendAs('steer'));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await waitFor(() => {
      const reply = document.querySelector('[data-ask-reply]')?.textContent ?? '';
      expect(reply).toMatch(/^Cooler\b/);
    }, { timeout: 2000 });
    expect(screen.queryByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept)).toBeNull();
    expect(restoreUndoneKeep).not.toHaveBeenCalled();
    await waitFor(() => {
      const keepButtons = screen.getAllByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement[];
      expect(keepButtons.some(button => !button.disabled)).toBe(true);
    }, { timeout: 2000 });
    const keepButtons = screen.getAllByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement[];

    // Keep Cooler, paint a pending stroke, and confirm compound undo fails closed without undoing that stroke.
    await act(async () => { fireEvent.click(keepButtons[0]!); });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const keptLayerId = useEditorStore.getState().activeLayerId!;
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerName(keptLayerId, 'Manual stroke');
    });
    try {
      const postKeepComposer = screen.getByRole('textbox', { name: ASK_COPY.correctionLabel });
      fireEvent.change(postKeepComposer, { target: { value: 'undo that and try warmer' } });
      fireEvent.click(sendAs('steer'));
    } finally {
      unregister();
    }
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === keptLayerId)?.name).toBe('Manual stroke');
    expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pendingEditSaved(false))).length).toBeGreaterThan(0);
  });

  it.each([true, false])('waits for disk-backed crop Undo to hydrate (read succeeds: %s)', async (hydrationSucceeded) => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    let resolveHydration!: (value: boolean) => void;
    let hydrated = false;
    const uncropped = createBlankDocument(12, 8, 'Uncropped');
    const cropped = createBlankDocument(8, 8, 'Uncropped');
    const restoreUndoneKeep = vi.fn(() => {
      expect(useEditorStore.getState().document).toBe(uncropped);
      publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] } });
      return true;
    });
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      restoreUndoneKeep,
      keep: vi.fn(async review => {
        const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
          'Crop',
          uncropped,
          { ...cropped, id: uncropped.id },
          () => {},
          () => {},
          undefined,
          1024,
          {
            spillController: {
              canSpill: () => false,
              residentMemoryBytes: () => (hydrated ? 1024 : 0),
              needsHydration: () => !hydrated,
              beginSpill: async () => true,
              hydrate: () => new Promise<boolean>(resolve => { resolveHydration = ok => { hydrated = ok; resolve(ok); }; }),
            },
          },
        );
        const historyCommand = commandPublishedForWitness(witness)!;
        publish({ ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.setState({ document: uncropped }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    fixture.admitSource.mockClear();
    const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    await act(async () => { fireEvent.click(undo); });
    // Even past UNDO_ADMISSION_DELAY_MS, disk hydration has not finished, so Ask must not admit the still-cropped photo.
    await new Promise(resolve => setTimeout(resolve, 320));
    expect(fixture.admitSource).not.toHaveBeenCalled();
    expect(restoreUndoneKeep).not.toHaveBeenCalled();
    const keptState = useEditorStore.getState();
    await act(async () => { resolveHydration(hydrationSucceeded); });
    if (hydrationSucceeded) {
      await waitFor(() => expect(restoreUndoneKeep).toHaveBeenCalledOnce());
      expect(fixture.admitSource).toHaveBeenCalledExactlyOnceWith(uncropped, expect.any(Function));
    } else {
      expect(screen.queryByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept)).toBeNull();
      expect(screen.getByText(HOST_COPY.undoUnavailable)).toBeTruthy();
      expect(fixture.admitSource).not.toHaveBeenCalled();
      expect(restoreUndoneKeep).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(keptState.document);
      expect(useEditorStore.getState().history).toBe(keptState.history);
    }
  });

  it('restores a kept draft after switching to another photo tab and back to the photo that kept it', async () => {
    const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
    const { createEmptyDocumentTab } = await import('@/lib/document/documentTabs');
    const { createCreativeAssignmentCoordinatorV1 } = await import('@/automationRuntime/creativePartner/assignmentCoordinator');
    const { interpretCreativeAssignmentLocallyV1 } = await import('@/lib/automation/agent/creativePartner/intentCompiler');
    const a = createBlankDocument(9, 5, 'Photo A');
    const b = createBlankDocument(9, 5, 'Photo B');
    const base = sessionFixture();
    let sessionSerial = 0;
    actions.createCreativePartnerSession.mockImplementation(async () => {
      const id = ++sessionSerial;
      let branch = 0;
      const controller = createCreativeAssignmentCoordinatorV1({
        sessionId: `session-${id}`,
        assignmentId: `assignment-${id}`,
        source: null,
        graph: null,
        coverage: {
          getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
            automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
          admit: () => ({ code: 'admitted' }),
          revoke: () => {},
          continue: () => ({ code: 'covered' }),
        },
        stages: {
          observe: async request => ({ code: 'observed', source: request.attempt.source }),
          interpret: async request => interpretCreativeAssignmentLocallyV1(request),
          propose: async request => {
            if (!request.brief.clauses.some(clause => clause.support === 'executable')) return { code: 'refused', reason: 'needs-clarification' };
            const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${id}-${++branch}`,
              parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
            return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
          },
          render: async request => {
            const frame = { frameId: `frame-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
              attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
            const evidence = { evidenceId: `proof-${request.attempt.attemptId}`, binding: { attempt: request.attempt, branchId: frame.branchId,
              graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact' as const,
              contextManifestDigest: null }, clauseIds: [], channel: 'mechanical' as const, kind: 'native-operations' as const,
              status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null };
            return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
          },
          evaluate: async request => ({ code: 'evaluated', evaluation: {
            disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
            branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
          showRetained: async request => {
            const frame = { frameId: `frame-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
              attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
            return { code: 'draft-ready', draft: request.draft, frame, evidence: [] };
          },
          dismissPreview: () => {},
          release: () => {},
        },
      });
      const prepareReviewIfReady = () => {
        const current = controller.client.getView();
        if (!current.currentDraft || !current.displayedFrame || !current.source || current.publicationReview || current.execution !== 'idle') return;
        controller.host.notify({
          type: 'publication-review-prepared',
          review: {
            reviewId: `review-${current.currentDraft.branchId}`,
            branchId: current.currentDraft.branchId,
            graphDigest: current.currentDraft.graphDigest,
            source: current.source,
            finalFrameId: current.displayedFrame.frameId,
            proofDigests: ['d'.repeat(64)],
            destination: 'active-document',
            count: 1,
          },
        });
      };
      controller.client.subscribe(() => queueMicrotask(prepareReviewIfReady));
      return {
        ...base.session,
        client: controller.client,
        admitSource: vi.fn(async doc => {
          const source = {
            documentId: doc!.id, revision: doc!.revision, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
            width: doc!.width, height: doc!.height, sourceDigest: `${String(doc!.revision).padStart(2, '0')}`.padEnd(64, 'a'),
            sourceDigestAlgorithm: 'sha256-native-source-v1' as const, sourceTier: 'S0' as const,
          };
          controller.host.notify({ type: 'source-changed', source });
          const res = controller.client.dispatch({ type: 'reconcile-source', source });
          return res.code === 'refused' ? res : { code: 'admitted' as const };
        }),
        refersToKeep: text => controller.host.refersToKeep?.(text) ?? false,
        restoreUndoneKeep: snapshot => controller.host.restoreUndoneKeep?.(snapshot) ?? false,
        ...(controller.host as Record<string, unknown>),
        keep: vi.fn(async review => {
          controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
          const historyCommand = commitAskTestLayer();
          const doc = useEditorStore.getState().document!;
          const nextSource = { ...review.source, revision: doc.revision, historyEpoch: review.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) };
          const outcome = { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId,
            anchor: { currentSource: nextSource, publicationId: review.reviewId, commandId: `command-${review.reviewId}`, ownedGraphDigest: review.graphDigest } };
          controller.host.notify({ type: 'publication-settled', outcome });
          return { ...outcome, historyCommand };
        }),
        dispose: vi.fn(() => controller.host.dispose()),
      } as CreativePartnerCanvasSessionV1;
    });
    act(() => useEditorStore.setState({ document: a }));
    const undoDepth = useEditorStore.getState().history.undoStack.length;
    let sessionB = { ...useEditorStore.getState().captureDocumentSession(), document: b };
    useDocumentTabsStore.setState({
      activeTabId: a.id,
      tabs: [
        { ...createEmptyDocumentTab(a.id), kind: 'document', session: { ...useEditorStore.getState().captureDocumentSession(), document: a } },
        { ...createEmptyDocumentTab(b.id), kind: 'document', session: sessionB },
      ],
    });
    try {
      const mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composerA = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composerA, { target: { value: 'Make it warmer' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      // Pressed in the same turn it is found: the draft's row can redraw its Keep between a wait and a later click, and a
      // click on the replaced button keeps nothing.
      await waitFor(() => {
        const button = screen.getByRole<HTMLButtonElement>('button', { name: ASK_COPY.keep });
        expect(button.disabled).toBe(false);
        fireEvent.click(button);
      });
      await waitFor(() => expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth + 1));
      await act(async () => {});
      const savedA = useEditorStore.getState().captureDocumentSession();
      sessionB = { ...sessionB, history: { ...sessionB.history, undoStack: [], redoStack: [], estimatedMemoryBytes: 0 } };
      act(() => useEditorStore.getState().restoreDocumentSession(sessionB));
      await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      act(() => useEditorStore.getState().restoreDocumentSession(savedA));
      const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
      await act(async () => { fireEvent.click(undo); });
      expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone)).length).toBeGreaterThan(0);
      expect(await screen.findByRole('button', { name: ASK_COPY.keep })).toBeTruthy();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
      const steerBox = screen.getByRole('textbox', { name: ASK_COPY.correctionLabel });
      fireEvent.change(steerBox, { target: { value: 'warmer' } });
      fireEvent.click(sendAs('steer'));
      expect((await screen.findAllByText('Warmer, +96%.')).length).toBeGreaterThan(0);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(undoDepth);
      // With Ask closed the draft still stands over the photo, so it comes back with its tab.
      mounted.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" />);
      const withDraft = useEditorStore.getState().captureDocumentSession();
      act(() => useEditorStore.getState().restoreDocumentSession(sessionB));
      await act(async () => {});
      const opened = actions.createCreativePartnerSession.mock.calls.length;
      act(() => useEditorStore.getState().restoreDocumentSession(withDraft));
      await waitFor(() => expect(actions.createCreativePartnerSession.mock.calls.length).toBe(opened + 1));
      await waitFor(() => expect(screen.getAllByRole<HTMLButtonElement>('button', { name: ASK_COPY.keep, hidden: true }).some(button => !button.disabled)).toBe(true));
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    }
  });

  it('keeps a bare "undo" with no eligible Keep on the device and explains why Undo is unavailable even when an engine setup is remembered', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = unboundView();
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const dispatch = vi.fn<CreativePartnerCanvasSessionV1['client']['dispatch']>(input => {
      if (input.type === 'submit') {
        publish({
          ...checked,
          currentDraft: null,
          displayedFrame: null,
          publicationReview: null,
          presentation: 'live-document',
          refusal: 'needs-clarification',
          reply: { kind: 'hint', reason: 'nothing-to-undo', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo },
        });
      }
      return { code: 'accepted' as const };
    });
    actions.createCreativePartnerSession.mockResolvedValue({
      ...fixture.session,
      client: { ...fixture.session.client, dispatch, getView: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
    });
    try {
      act(() => generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null }));
      act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Fresh Photo') }));
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(composer, { target: { value: 'undo' } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      // Answered on the device beside the request (and announced), without the engine.
      expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo)).length).toBeGreaterThan(0);
      expect(screen.queryByTestId('engine-task')).toBeNull();
      expect(engineConnection.discover).not.toHaveBeenCalled();
    } finally {
      generalImageSessionSetup.clear();
    }
  });

  it('takes off the Keeps of earlier visits one "undo" at a time, a changed look going back to its earlier value', async () => {
    const { askPhotoConversationKey } = await import('@/lib/library/askPhotoConversations');
    const { askAdjustmentPrint, clearAskPhotoEditMemory, recordAskPhotoKeep } = await import('@/lib/library/askPhotoEditMemory');
    const { forgetProjectDocumentLink } = await import('@/ui/projects/projectDocumentLinkage');
    sessionFixture();
    const warm = (temperature: number) => ({ id: 'warm', type: 'color-temperature' as const, params: { temperature, tint: 0 }, enabled: true });
    const vignette = { id: 'edge', type: 'vignette' as const, params: { amount: -0.35 }, enabled: true };
    const blank = createBlankDocument(9, 5, 'Reopened');
    const photo = { ...blank, layers: blank.layers.map((layer, index) => index ? layer : { ...layer, effects: [warm(0.48), vignette] }) };
    const project = { id: 'undo-test', name: 'Photos', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: photo.name, width: 9, height: 5,
      layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'photo-tiles' } }] };
    const key = askPhotoConversationKey(project.id, 1, 'photo'), { projects } = useLibraryStore.getState();
    const temperature = [{ kind: 'temperature', values: { temperaturePermille: 240, tintPermille: 0 } }];
    recordAskPhotoKeep(key, { visit: 'one', wordings: ['make it warmer'], operations: temperature, effects: [{ id: 'a', type: 'color-temperature', print: askAdjustmentPrint(warm(0.24)) }] });
    recordAskPhotoKeep(key, { visit: 'two', wordings: ['make it warmer'], operations: temperature,
      effects: [{ id: 'b', type: 'color-temperature', print: askAdjustmentPrint(warm(0.48)), earlier: { params: warm(0.24).params, print: askAdjustmentPrint(warm(0.24)) } }] });
    recordAskPhotoKeep(key, { visit: 'three', wordings: ['add a vignette'], operations: [{ kind: 'vignette', values: { vignettePermille: -350 } }],
      effects: [{ id: 'c', type: 'vignette', print: askAdjustmentPrint(vignette) }] });
    const effects = () => useEditorStore.getState().document!.layers[0]!.effects;
    try {
      act(() => { useLibraryStore.setState({ projects: [project] }); rememberProjectDocumentLink(photo.id, { projectId: project.id, refId: 'photo' }); useEditorStore.setState({ document: photo }); });
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      for (const left of [[warm(0.48)], [warm(0.24)], []]) {
        const composer = await screen.findByRole('textbox');
        fireEvent.change(composer, { target: { value: 'undo' } });
        fireEvent.keyDown(composer, { key: 'Enter' });
        await waitFor(() => expect(effects()).toEqual(left));
      }
    } finally {
      clearAskPhotoEditMemory(key);
      forgetProjectDocumentLink(photo.id);
      useLibraryStore.setState({ projects });
    }
  });

  it('answers a bare "undo" with no eligible Keep without preparing a photo that would be refused', async () => {
    const { dispatch, admitSource } = sessionFixture();
    admitSource.mockResolvedValue({ code: 'refused', reason: 'unsupported', source: 'translucent' });
    act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Icon') }));
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'undo' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect((await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo)).length).toBeGreaterThan(0);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(admitSource).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.queryByText(ASK_COPY.quickEditsNeedOpaque)).toBeNull();
  });

  /** A Keep host whose snapshots are distinct, so a test can tell which Keep Ask chose to bring back. */
  async function keepUndoHost(hooks?: { beforeCommit?: () => Promise<void>; beforeSettlement?: () => Promise<void>; document?: EditorDocument }) {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    let kept = false;
    let serial = 0;
    const listeners = new Set<() => void>();
    const publish = (next: CreativeAssignmentViewV1) => { view = next; for (const listener of [...listeners]) listener(); };
    const fixture = sessionFixture();
    const snapshots: unknown[] = [];
    const restoreUndoneKeep = vi.fn((_snapshot?: unknown) => {
      kept = false;
      publish({ ...checked, viewRevision: view.viewRevision + 1, reply: { kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] } });
      return true;
    });
    const session: CreativePartnerCanvasSessionV1 = { ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      refersToKeep: text => kept && text === 'undo',
      peekRestorableKeep: () => { const snapshot = { serial: ++serial } as never; snapshots.push(snapshot); return snapshot; },
      restoreUndoneKeep: restoreUndoneKeep as CreativePartnerCanvasSessionV1['restoreUndoneKeep'],
      keep: vi.fn(async review => {
        if (hooks?.beforeCommit) await hooks.beforeCommit();
        const historyCommand = commitAskTestLayer();
        kept = true;
        publish({ ...checked, viewRevision: view.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } });
        if (hooks?.beforeSettlement) await hooks.beforeSettlement();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) };
    actions.createCreativePartnerSession.mockResolvedValue(session);
    act(() => useEditorStore.getState().setDocument(hooks?.document ?? createBlankDocument(9, 5, 'Photo')));
    const { unmount } = render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = async () => {
      if (view.publication === 'committed') act(() => publish({ ...checked, viewRevision: view.viewRevision + 1 }));
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    };
    const sayUndo = async () => {
      const calls = restoreUndoneKeep.mock.calls.length;
      fireEvent.change(screen.getByRole('textbox', { name: ASK_COPY.correctionLabel }), { target: { value: 'undo' } });
      fireEvent.click(sendAs('steer'));
      await waitFor(() => expect(restoreUndoneKeep.mock.calls.length).toBe(calls + 1));
      return restoreUndoneKeep.mock.calls.at(-1)![0];
    };
    return { keep, sayUndo, snapshots, fixture, unmount };
  }

  it.each(['beforeCommit', 'beforeSettlement'] as const)('tracks the Keep alone when a manual edit lands %s', async (stage) => {
    let finish!: () => void;
    const pause = new Promise<void>(resolve => { finish = resolve; });
    const host = await keepUndoHost({ [stage]: () => pause });
    fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep }));
    const layerId = useEditorStore.getState().document!.layers[0]!.id;
    act(() => useEditorStore.getState().setLayerName(layerId, 'Manual edit'));
    const manual = useEditorStore.getState().history.undoStack.at(-1)!;
    await act(async () => { finish(); });

    const stack = useEditorStore.getState().history.undoStack;
    expect(stack).toHaveLength(2);
    expect(askKeepInHistory([manual])).toBe(false);
    expect(askKeepInHistory(stack.filter(command => command !== manual))).toBe(true);
    if (stage === 'beforeCommit') {
      await screen.findByRole('button', { name: ASK_COPY.undoKeep });
      expect(await host.sayUndo()).toBe(host.snapshots[0]);
      expect(useEditorStore.getState().history.undoStack).toEqual([manual]);
    } else {
      expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    }
  });

  it('restores the next Keep as a draft when admitting it trims the only earlier Keep', async () => {
    const host = await keepUndoHost();
    await host.keep();
    const earlier = useEditorStore.getState().history.undoStack.at(-1)!;
    act(() => useEditorStore.setState(({ history }) => ({ history: { ...history, maxDepth: 1 } })));
    await host.keep();
    const stack = useEditorStore.getState().history.undoStack;
    expect(stack).toHaveLength(1);
    expect(stack).not.toContain(earlier);
    expect(await host.sayUndo()).toBe(host.snapshots.at(-1));
    expect(host.snapshots).toHaveLength(2);
  });

  it('restores the first Keep in fresh History after reopening the same photo', async () => {
    const host = await keepUndoHost();
    await host.keep();
    const { document, history } = useEditorStore.getState();
    expect(askKeepInHistory(history.undoStack)).toBe(true);
    host.unmount();
    act(() => useEditorStore.getState().setDocument(null));

    const reopened = await keepUndoHost({ document: structuredClone(document!) });
    expect(useEditorStore.getState().document?.id).toBe(document!.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await reopened.keep();
    expect(await reopened.sayUndo()).toBe(reopened.snapshots[0]);
    expect(reopened.snapshots).toHaveLength(1);
  });

  it('reads from History that a Keep redone after Ask\'s Undo sits below the next Keep, so that Keep is not drafted again', async () => {
    const host = await keepUndoHost();
    await host.keep();
    expect(await host.sayUndo()).toBe(host.snapshots[0]);
    act(() => useEditorStore.getState().redo());
    await host.keep();
    // The first Keep is back on History beneath this one: drafting the second again would double it.
    expect(await host.sayUndo()).toBeNull();
  });

  it('reads from History that a Keep undone with the editor\'s Undo no longer counts, so the next Keep is drafted again', async () => {
    const host = await keepUndoHost();
    await host.keep();
    act(() => useEditorStore.getState().undo());
    await host.keep();
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(await host.sayUndo()).toBe(host.snapshots.at(-1));
  });

  it('readmits exactly the photo restored by editor Undo of Ask Keep', async () => {
    const host = await keepUndoHost();
    const original = useEditorStore.getState().document;
    await host.keep();
    host.fixture.admitSource.mockClear();
    act(() => useEditorStore.getState().undo());
    await waitFor(() => expect(host.fixture.admitSource).toHaveBeenCalledExactlyOnceWith(original, expect.any(Function)));
    const { document, history } = useEditorStore.getState();
    expect(document).toBe(original);
    expect(history.undoStack).toHaveLength(0);
    expect(history.redoStack).toHaveLength(1);
    act(() => useEditorStore.getState().setLayerName(original!.activeLayerId!, 'Manual edit'));
    expect(host.fixture.admitSource).toHaveBeenCalledTimes(1);
  });

  it('reports a disk-backed Keep Undo that fails after it started, and restores no draft', async () => {
    const host = await keepUndoHost();
    await host.keep();
    host.fixture.admitSource.mockClear();
    const failure = new AggregateError([new Error('published Undo resources are not exact')], 'Document resource replay was published, but resource verification failed.');
    const undoExpectedCommand = vi.fn(() => ({ code: 'hydrating' as const, settled: Promise.reject(failure) }));
    const original = useEditorStore.getState().undoExpectedCommand;
    act(() => useEditorStore.setState({ undoExpectedCommand }));
    try {
      fireEvent.change(screen.getByRole('textbox', { name: ASK_COPY.correctionLabel }), { target: { value: 'undo' } });
      fireEvent.click(sendAs('steer'));
      expect(undoExpectedCommand).toHaveBeenCalledOnce();
      expect((await screen.findAllByText(HOST_COPY.actionFailed)).length).toBeGreaterThan(0);
      await new Promise(resolve => setTimeout(resolve, 320));
      expect(host.fixture.admitSource).not.toHaveBeenCalled();
      expect(screen.queryByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKept)).toBeNull();
      expect(screen.queryByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone)).toBeNull();
    } finally {
      useEditorStore.setState({ undoExpectedCommand: original });
    }
  });

  describe('MAGIC1 A1 item 1: a starting point acts', () => {
    const warmer = ASK_STARTERS.find(starter => starter.id === 'warmer')!;
    async function mount() {
      const fixture = sessionFixture();
      act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }));
      const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      // The job list is the starting points; typing "warm" brings up Warmer, whose row previews and sends like a tile did.
      fireEvent.change(box, { target: { value: 'warm' } });
      const starter = document.querySelector<HTMLButtonElement>(`[data-ask-job-row="${warmer.id}"]`)!;
      return { ...fixture, rendered, starter };
    }

    it('auditions on immediate hover with the planner\'s own graph and clears on leave', async () => {
      const { audition, auditionClear, starter, dispatch } = await mount();
      // The list opened under a resting pointer: the photo stays as it is until the pointer moves.
      fireEvent.pointerEnter(starter, { pointerType: 'mouse' });
      await act(async () => { await Promise.resolve(); });
      expect(audition).not.toHaveBeenCalled();
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
      const graph = audition.mock.calls[0]![0];
      expect(graph.operations.map(operation => [operation.kind, operation.scope.kind])).toEqual([['temperature', 'whole-photo']]);
      expect(auditionClear).not.toHaveBeenCalled();
      fireEvent.pointerLeave(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(auditionClear).toHaveBeenCalledTimes(1));
      // An audition is render-only: nothing reached the assignment.
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('auditions on focus, and Enter acts like a click', async () => {
      const { audition, starter, admitSource, dispatch } = await mount();
      fireEvent.focus(starter);
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
      expect(dispatch).not.toHaveBeenCalled();
      // A native button turns Enter and Space into a click; the click is the act.
      fireEvent.click(starter, { detail: 0 });
      await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
      expect(admitSource).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: warmer.text }));
    });

    it('shows the draft on one click through Show Me\'s path and clears any audition first', async () => {
      const { audition, auditionClear, starter, dispatch } = await mount();
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
      await act(async () => { await Promise.resolve(); });
      fireEvent.click(starter);
      await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
      expect(auditionClear).toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: warmer.text }));
      expect(screen.getByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement).toHaveProperty('value', '');
    });

    it.each(['unmount', 'close', 'photo change'] as const)('leaves nothing behind on %s', async (exit) => {
      const { audition, auditionClear, starter, rendered } = await mount();
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
      await act(async () => { await Promise.resolve(); });
      if (exit === 'unmount') rendered.unmount();
      else if (exit === 'close') rendered.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" />);
      else act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Another photo') }));
      await waitFor(() => expect(auditionClear).toHaveBeenCalledTimes(1));
    });

    it('a late audition that resolves after leave is cleared at once; a refused one does nothing and click still works', async () => {
      const { audition, starter, dispatch } = await mount();
      let resolve!: (value: Awaited<ReturnType<NonNullable<CreativePartnerCanvasSessionV1['audition']>>>) => void;
      const lateClear = vi.fn(async () => 'cleared' as const);
      audition.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
      fireEvent.pointerLeave(starter, { pointerType: 'mouse' });
      await act(async () => { resolve({ code: 'auditioning', isShowing: () => true, clear: lateClear }); });
      await waitFor(() => expect(lateClear).toHaveBeenCalledTimes(1));
      audition.mockImplementationOnce(async () => ({ code: 'refused' as const, reason: 'needs-source' as const }));
      fireEvent.pointerMove(starter, { pointerType: 'mouse' });
      await waitFor(() => expect(audition).toHaveBeenCalledTimes(2));
      fireEvent.click(starter);
      await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    });
  });

  /**
   * The engine panel carries the person's unavailable edit. Ask opens it by itself here, so it opens a review with an
   * offered link and with choices kept for the tab alike.
   */
  it.each(['offered', 'kept'] as const)('carries the refused words into the engine panel it opens (%s engine)', async (engine) => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const request = 'Make the glass card a solid dark navy blue';
    const { dispatch } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'unsupported' }));
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
    try {
      if (engine === 'offered') {
        window.history.replaceState(null, '', `#engine=${'a'.repeat(64)}`);
        expect(generalImageSessionSetup.consumeOfferFromLocation()).toBe(true);
      } else {
        generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
      }
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
      // Typing opens nothing; only a send does.
      fireEvent.change(composer, { target: { value: request } });
      expect(screen.queryByTestId('engine-task')).toBeNull();
      fireEvent.click(sendAs('steer'));
      expect(dispatch).toHaveBeenCalledTimes(1);
      const task = await screen.findByTestId('engine-task');
      expect(task.dataset.express).toBe('false');
      expect(task.dataset.reviewBeforeSend).toBe('true');
      // The offered link or kept setup prefills pairing, so the address field is not the first step.
      expect(task.dataset.revealAddress).toBe('false');
      expect(task.textContent).toBe(request);
      // Opening sent nothing further to the on-device route.
      expect(dispatch).toHaveBeenCalledTimes(1);
    } finally { generalImageSessionSetup.clear(); }
  });

  it.each(['offered', 'kept'] as const)('opens sharing review for explicit paid-engine wording (%s engine)', async engine => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const request = 'Using the paid image service, turn this blue locker deep burgundy while keeping its silver handles and the existing background';
    const { dispatch } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' }));
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
    try {
      if (engine === 'offered') generalImageSessionSetup.offer('a'.repeat(64));
      else generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
        pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 500_000, imageServiceName: 'openai / test' });
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
      fireEvent.change(composer, { target: { value: request } });
      expect(screen.queryByTestId('engine-task')).toBeNull();
      fireEvent.click(sendAs('reply'));
      const task = await screen.findByTestId('engine-task');
      expect(task.textContent).toBe(request);
      expect(task.dataset.express).toBe('false');
      expect(task.dataset.reviewBeforeSend).toBe('true');
      expect(dispatch).not.toHaveBeenCalled();
    } finally { generalImageSessionSetup.clear(); }
  });

  it('opens sharing review for a glass edit and preserves the separate protection sentence', async () => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const request = 'Make what you see through the locker glass look real. Keep the hardware, people, and room as they are.';
    const { dispatch } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'needs-clarification' }));
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
    try {
      generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
        pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 500_000, imageServiceName: 'openai / test' });
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
      fireEvent.change(composer, { target: { value: request } });
      fireEvent.click(sendAs('reply'));
      const task = await screen.findByTestId('engine-task');
      expect(task.textContent).toBe(request);
      expect(task.dataset.express).toBe('false');
      expect(task.dataset.reviewBeforeSend).toBe('true');
      expect(dispatch).not.toHaveBeenCalled();
    } finally { generalImageSessionSetup.clear(); }
  });

  it('offers one disconnected-engine reply and probes on click without re-stuffing the composer', async () => {
    const { dispatch } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'unsupported' }));
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
    fireEvent.change(composer, { target: { value: 'Make the glass card navy' } });
    fireEvent.click(sendAs('steer'));
    expect(dispatch).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getAllByText(ASK_COPY.enginePromptForRequest('Make the glass card navy')).length).toBeGreaterThan(0));
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    expect(screen.queryByTestId('engine-task')).toBeNull();
    engineConnection.connect.mockImplementationOnce(async () => { engineConnection.state = { phase: 'absent', worker: null }; });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
    await waitFor(() => expect(engineConnection.connect).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('engine-task')).toBeNull();
    expect((composer as HTMLTextAreaElement).value).toBe('');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeTruthy();
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    expect(screen.queryByText(ASK_COPY.staleDraft)).toBeNull();
    const dismiss = screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel });
    // A Tooltip now, not a native title: the name stays on aria-label.
    expect(dismiss.getAttribute('title')).toBeNull();
    fireEvent.click(dismiss);
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeNull();
    expect(screen.getByRole('button', { name: ASK_COPY.connectEngine })).toBeTruthy();
  });



  it('preserves newer same-text editing across initial source admission', async () => {
    const { dispatch, admitSource } = sessionFixture();
    let finish!: (value: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    fireEvent.change(composer, { target: { value: 'Brighter overall' } });
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    await act(async () => { finish({ code: 'admitted' }); });
    expect(admitSource).toHaveBeenCalledOnce(); expect(dispatch).toHaveBeenCalledOnce();
    expect(composer.value).toBe('Warmer overall');
  });

  it('cancels queued dispatch while keeping the native source check busy, the words intact, and later focus owned', async () => {
    const { dispatch, admitSource, auditionClear } = sessionFixture();
    let finish!: (value: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Make it warmer' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await act(async () => { await Promise.resolve(); });
    // The request is shown as sent with Stop beside its working line; Stop puts the words back in the box.
    expect(composer.value).toBe('');
    // The working line shows once the request has run 150 ms.
    const working = await waitFor(() => { const line = document.querySelector<HTMLElement>('[data-ask-working="true"]'); expect(line).not.toBeNull(); return line!; });
    expect(working).not.toBeNull();
    // The turn's Stop is the send button's seat.
    const cancel = await screen.findByTestId('drive-ask-stop'); cancel.focus(); fireEvent.click(cancel);
    expect(composer.value).toBe('Make it warmer');
    expect(document.activeElement).toBe(composer);
    expect(screen.getByText(HOST_COPY.pendingRequestCancelledChecking)).toBeTruthy();
    await waitFor(() => expect(auditionClear).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    expect(admitSource).toHaveBeenCalledOnce(); expect(dispatch).not.toHaveBeenCalled();
    const later = screen.getByRole('radio', { name: ASK_COPY.activity }); later.focus();
    await act(async () => { finish({ code: 'admitted' }); });
    expect(screen.getByText(HOST_COPY.pendingRequestCancelled)).toBeTruthy();
    expect(dispatch).not.toHaveBeenCalled(); expect(composer.value).toBe('Make it warmer');
    expect(document.activeElement).toBe(later);
  });

  it('shows a first request and its working line before any of its work starts, and never calls an open photo "no photo"', async () => {
    paint.held = true;
    const { dispatch, admitSource } = sessionFixture();
    let finish!: (value: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Make it warmer' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    // Committed by the Enter itself: the words as a sent request, the working line with Stop, an empty box.
    expect(admitSource).not.toHaveBeenCalled();
    await waitFor(() => expect(document.querySelector('[data-ask-working="true"]')?.textContent).toContain(HOST_COPY.firstRequestWorking));
    expect(within(document.querySelector('[data-ask-conversation-scroll="true"]') as HTMLElement).getByText('Make it warmer')).toBeTruthy();
    expect(composer.value).toBe('');
    expect(screen.queryByText(ASK_COPY.noPhoto)).toBeNull();
    await act(async () => { paint.flush(); await Promise.resolve(); });
    // The photo is being checked: still a photo, still one working line, no separate checking banner.
    expect(admitSource).toHaveBeenCalledOnce();
    expect(screen.queryByText(ASK_COPY.noPhoto)).toBeNull();
    expect(screen.queryByText(ASK_OPEN_PHOTO_COPY.wordsWaiting)).toBeNull();
    expect(screen.queryByText(ASK_COPY.noSource)).toBeNull();
    expect(screen.queryByRole('button', { name: HOST_COPY.cancelPendingRequest })).toBeNull();
    expect(document.querySelectorAll('[data-ask-working="true"]')).toHaveLength(1);
    await act(async () => { finish({ code: 'admitted' }); });
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Make it warmer' }));
    expect(composer.value).toBe('');
  });

  it('returns a first request to the box when it is stopped before its work starts, and starts none of it', async () => {
    paint.held = true;
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Make it warmer' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('[data-ask-working="true"]')).not.toBeNull());
    fireEvent.click(await screen.findByTestId('drive-ask-stop'));
    expect(composer.value).toBe('Make it warmer');
    expect(document.activeElement).toBe(composer);
    expect(document.querySelector('[data-ask-working="true"]')).toBeNull();
    await act(async () => { paint.flush(); await Promise.resolve(); });
    expect(admitSource).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled();
    expect(screen.queryByText(HOST_COPY.pendingRequestCancelled)).toBeNull();
    // The box is free again: the same words can be sent.
    fireEvent.keyDown(composer, { key: 'Enter' });
    await act(async () => { paint.flush(); await Promise.resolve(); });
    expect(admitSource).toHaveBeenCalledOnce();
  });

  it('stops a first request on Escape pressed right after Return, before any of its work starts', async () => {
    paint.held = true;
    const { dispatch, admitSource } = sessionFixture();
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    composer.focus();
    fireEvent.change(composer, { target: { value: 'brighten it' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    expect(composer.value).toBe('');
    fireEvent.keyDown(composer, { key: 'Escape' });
    expect(composer.value).toBe('brighten it');
    expect(document.activeElement).toBe(composer);
    await act(async () => { paint.flush(); await Promise.resolve(); });
    expect(admitSource).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ['stops the run', 'interpreting' as const, ['submit', 'stop']],
    // A settled draft keeps its review: Stop there would take Keep away.
    ['leaves a finished run alone', 'idle' as const, ['submit']],
  ])('%s when Escape lands after a first request was handed over but before the screen shows it', async (_what, execution, sent) => {
    const live = liveSessionFixture();
    const first = { ...live.current(), brief: null, source: null, inputContext: null, execution: 'idle' as const };
    live.publish(first);
    live.dispatch.mockImplementation(((input: { type: string }) => {
      if (input.type === 'submit') live.publish({ ...first, viewRevision: first.viewRevision + 1, execution });
      return { code: 'accepted' as const };
    }) as never);
    let finish!: (value: Readonly<{ code: 'admitted' }>) => void;
    vi.mocked(live.session.admitSource).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    composer.focus();
    fireEvent.change(composer, { target: { value: 'brighten it' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(live.session.admitSource).toHaveBeenCalledOnce());
    await act(async () => {
      finish({ code: 'admitted' });
      for (let turn = 0; turn < 10 && live.dispatch.mock.calls.length === 0; turn++) await Promise.resolve();
      expect(live.dispatch).toHaveBeenCalledOnce();
      fireEvent.keyDown(composer, { key: 'Escape' });
    });
    expect((live.dispatch.mock.calls as unknown as [{ type: string }][]).map(([input]) => input.type)).toEqual(sent);
  });

  it('retires initial dispatch on unmount and ignores late admission', async () => {
    const { session, dispatch, admitSource } = sessionFixture();
    let finish!: (value: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    const mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Make it warmer' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    mounted.unmount(); await act(async () => { finish({ code: 'admitted' }); });
    expect(admitSource).toHaveBeenCalledOnce(); expect(session.dispose).toHaveBeenCalledOnce();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('answers an unsupported initial request immediately without waiting on source preparation', async () => {
    const { dispatch, admitSource } = sessionFixture();
    admitSource.mockImplementation(() => new Promise(() => {}));
    useEditorStore.setState({ document: createBlankDocument(4000, 3000, 'Portrait') });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Add a hat' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    // The answer is shown while admission is still pending (this admission never settles).
    expect(dispatch).not.toHaveBeenCalled();
    expect(composer.value).toBe('');
    await waitFor(() => expect(screen.getAllByText(ASK_COPY.enginePromptForRequest('Add a hat')).length).toBeGreaterThan(0));
    expect(screen.getByRole('button', { name: ASK_COPY.connectEngine })).toBeTruthy();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps a declined local mark repair out of brief.clauses while preserving Still to Address for mixed turns', async () => {
    const { createCreativeAssignmentCoordinatorV1 } = await import('@/automationRuntime/creativePartner/assignmentCoordinator');
    const { interpretCreativeAssignmentLocallyV1 } = await import('@/lib/automation/agent/creativePartner/intentCompiler');
    const { creativeAssignmentSourceFixtureV1 } = await import('@/lib/automation/agent/creativePartner/assignmentFixtures');
    engineConnection.state = { phase: 'absent', worker: null };
    const photo = createBlankDocument(1000, 1000, 'Mailbox');
    const source = { ...creativeAssignmentSourceFixtureV1(), documentId: photo.id, width: photo.width, height: photo.height };
    const markRequest = 'remove the red promotional text';
    let branch = 0;
    const controller = createCreativeAssignmentCoordinatorV1({
      sessionId: 'calm-handoff',
      assignmentId: 'calm-handoff-a1',
      source: null,
      graph: null,
      coverage: {
        getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
          automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
        admit: () => ({ code: 'admitted' }),
        revoke: () => {},
        continue: () => ({ code: 'covered' }),
      },
      stages: {
        observe: async request => ({ code: 'observed', source: request.attempt.source }),
        interpret: async request => request.text === markRequest
          ? { code: 'refused', reason: 'mark-removal-not-isolated' } : interpretCreativeAssignmentLocallyV1(request),
        propose: async request => {
          if (!request.brief.clauses.some(clause => clause.support === 'executable')) return { code: 'refused', reason: 'needs-clarification' };
          const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `b-${++branch}`,
            parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
          return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
        },
        render: async request => {
          const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
            attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
          const evidence = { evidenceId: `proof-${request.attempt.attemptId}`, binding: { attempt: request.attempt, branchId: frame.branchId,
            graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact' as const,
            contextManifestDigest: null }, clauseIds: [], channel: 'mechanical' as const, kind: 'native-operations' as const,
            status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null };
          return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
        },
        evaluate: async request => ({ code: 'evaluated', evaluation: {
          disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
          branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
        showRetained: async request => {
          const frame = { frameId: `f-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
            attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const };
          return { code: 'draft-ready', draft: request.draft, frame, evidence: [] };
        },
        dismissPreview: () => {},
        release: () => {},
      },
    });
    const prepareReviewIfReady = () => {
      const current = controller.client.getView();
      if (!current.currentDraft || !current.displayedFrame || !current.source || current.publicationReview || current.execution !== 'idle') return;
      controller.host.notify({
        type: 'publication-review-prepared',
        review: {
          reviewId: `review-${current.currentDraft.branchId}`,
          branchId: current.currentDraft.branchId,
          graphDigest: current.currentDraft.graphDigest,
          source: current.source,
          finalFrameId: current.displayedFrame.frameId,
          proofDigests: ['d'.repeat(64)],
          destination: 'active-document',
          count: 1,
        },
      });
    };
    controller.client.subscribe(() => queueMicrotask(prepareReviewIfReady));
    const base = sessionFixture();
    const dispatchSpy = vi.fn(controller.client.dispatch.bind(controller.client));
    const admitSource = vi.fn(async () => {
      controller.host.notify({ type: 'source-changed', source });
      const res = controller.client.dispatch({ type: 'reconcile-source', source });
      return res.code === 'refused' ? res : { code: 'admitted' as const };
    });
    actions.createCreativePartnerSession.mockResolvedValue({
      ...base.session,
      admitSource,
      client: { ...controller.client, dispatch: dispatchSpy },
    });
    useEditorStore.setState({ document: photo });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;

    // 1. Single-clause unserved refusal stays conversational and never commits to brief.clauses.
    fireEvent.change(composer, { target: { value: markRequest } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(screen.getAllByText(ASK_COPY.markRemovalDeclined('text')).length).toBeGreaterThan(0));
    expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: markRequest }));
    expect(admitSource).toHaveBeenCalledOnce();

    // 2. Clicking Connect Image Engine… opens dismissible inline setup without re-stuffing the composer or showing duplicate refusal banner.
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
    expect(composer.value).toBe('');
    expect(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeTruthy();
    expect(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeTruthy();
    expect(screen.queryByText(ASK_REFUSAL_COPY.unsupported)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enter Address' })).toBeNull();

    // 3. Moving on to a clean on-device request produces Keep (not Keep Supported Changes), closes the old setup card, and has no Still to Address.
    fireEvent.change(composer, { target: { value: 'brighten it' } });
    fireEvent.click(sendAs('steer'));
    await waitFor(() => expect(screen.getAllByRole('button', { name: ASK_COPY.keep }).length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: ASK_COPY.keepPartial })).toBeNull();
    expect(screen.queryByLabelText(ASK_STEP_COPY.notDone)).toBeNull();
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeNull();

    // 4. A mixed turn ("brighten it and remove the logo") still renders Still to Address.
    fireEvent.change(composer, { target: { value: 'warmer and remove the logo' } });
    fireEvent.click(sendAs('steer'));
    await waitFor(() => expect(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).toBeTruthy());
    expect(within(screen.getByRole('region', { name: ASK_STEP_COPY.notDone })).getByText(/remove the logo/i)).toBeTruthy();
  });

  it('resets an offline engine setup card when switching to another photo tab', async () => {
    engineConnection.state = { phase: 'absent', worker: null };
    sessionFixture();
    const first = createBlankDocument(1000, 1000, 'Photo 1');
    const second = createBlankDocument(1000, 1000, 'Photo 2');
    useEditorStore.setState({ document: first });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'remove the logo in the corner' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.connectEngine }));
    expect(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeTruthy();

    act(() => useEditorStore.setState({ document: second }));
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.dismissAriaLabel })).toBeNull();
  });

  it('shows a screen-resolution preview immediately for a cold global request and clears it on refused admission', async () => {
    const { dispatch, admitSource, audition, auditionClear } = sessionFixture();
    let finish!: (value: Readonly<{ code: 'refused'; reason: 'unsupported'; source: 'translucent' }>) => void;
    admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(6000, 4000, 'Photo') });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'Warmer' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(audition).toHaveBeenCalledTimes(1));
    expect(dispatch).not.toHaveBeenCalled();
    await act(async () => { finish({ code: 'refused', reason: 'unsupported', source: 'translucent' }); });
    await waitFor(() => expect(auditionClear).toHaveBeenCalledTimes(1));
    expect(dispatch).not.toHaveBeenCalled();
    expect(composer.value).toBe('Warmer');
  });

  it('retains newer typing while source admission is pending and rejects duplicate admission', async () => {
    const { dispatch, admitSource } = sessionFixture();
    let finish!: (result: Readonly<{ code: 'admitted' }>) => void;
    admitSource.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(9, 5) });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Warmer overall' } });
    const submit = screen.getByRole('button', { name: ASK_COPY.submit });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.change(composer, { target: { value: 'Warmer overall, and brighter' } });
    await act(async () => { finish({ code: 'admitted' }); });
    expect(admitSource).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect((composer as HTMLTextAreaElement).value).toBe('Warmer overall, and brighter');
  });
});

describe('CP02 displayed progressive preview, mounted on the real Ask surface', () => {
  function withProgressiveChannel(session: CreativePartnerCanvasSessionV1) {
    const listeners = new Set<() => void>();
    let display: AskProgressiveDisplay | null = null;
    Object.assign(session, { progressive: { get: () => display,
      subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; } } });
    return (next: AskProgressiveDisplay | null) => { act(() => { display = next; for (const listener of [...listeners]) listener(); }); };
  }

  it('shows the displayed draft on the photo with the unavailable Keep checking, then withdraws both (MAGIC1 A1)', async () => {
    const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
    try {
      const live = liveSessionFixture();
      const publish = withProgressiveChannel(live.session);
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
      expect(workspace.querySelector('[data-ask-draft-bar]')).toBeNull();

      publish({ displayId: 'display-1', branchId: 'branch-1', graphDigest: 'a'.repeat(64) });
      // The bar over the photo marks the draft; the panel's own chip gives way to it.
      const bar = workspace.querySelector<HTMLElement>('[data-ask-draft-bar]')!;
      expect(bar).not.toBeNull();
      expect(screen.queryByText(ASK_COPY.draftPreview)).toBeNull();
      expect(within(bar).getByText(ASK_COPY.checking)).not.toBeNull();
      expect(screen.getByText(ASK_COPY.checkingDraft)).not.toBeNull();
      const keeps = screen.getAllByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement[];
      expect(keeps).toHaveLength(2);
      // The bar's Keep refuses with aria-disabled (it keeps focus); the panel's is natively disabled.
      for (const keep of keeps) { expect(keep.disabled || keep.getAttribute('aria-disabled') === 'true').toBe(true); fireEvent.click(keep); }
      expect(live.session.keep).not.toHaveBeenCalled();

      publish(null);
      expect(workspace.querySelector('[data-ask-draft-bar]')).toBeNull();
      expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    } finally { workspace.remove(); }
  });

  it('mounts a session that publishes no displayed-preview channel at all', async () => {
    liveSessionFixture();
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
    expect(screen.queryByText(ASK_COPY.draftPreview)).toBeNull();
  });
});

describe('Ask document setup seating', () => {
  it.each([true, false])('preserves a shared dock and restores a replaced dock (shared=%s)', async sharedRowAvailable => {
    sessionFixture();
    const openNewDocumentSetup = vi.fn();
    Object.assign(actions, { openNewDocumentSetup });
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', sharedRowAvailable, dockBesideAsk: true, editorPanelsVisible: false });
    try {
      render(<CreativePartnerWorkspaceHost active presentation="column" />);
      fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.createDocument }));
      expect(openNewDocumentSetup).toHaveBeenCalledOnce();
      expect(useAgentWorkspaceStore.getState().dockBesideAsk).toBe(true);
      expect(useAgentWorkspaceStore.getState().editorPanelsVisible).toBe(!sharedRowAvailable);
    } finally {
      delete (actions as { openNewDocumentSetup?: unknown }).openNewDocumentSetup;
      useAgentWorkspaceStore.setState({ sharedRowAvailable: false, dockBesideAsk: true });
    }
  });
});

it('drops a queued submit when its document changes during admission', async () => {
  const { admitSource, dispatch } = sessionFixture();
  let finish!: (value: { code: 'admitted' }) => void;
  admitSource.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'First') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'Make it warmer' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(admitSource).toHaveBeenCalledOnce());
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Second') }));
  await act(async () => { finish({ code: 'admitted' }); });
  expect(dispatch).not.toHaveBeenCalled();
});

function render(element: ReactElement) {
  return renderTesting(element, { wrapper: EditorCommandRegistryProvider });
}


it.each(['offered', 'connected'] as const)('offers the engine for a subject limit only with a connection (%s)', async connection => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const { session, dispatch } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'unsupported' }));
  Object.defineProperty(session, 'subjectBackground', { value: { getFailure: () => SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject'] } });
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') });
  try {
    if (connection === 'offered') {
      window.history.replaceState(null, '', `#engine=${'a'.repeat(64)}`);
      expect(generalImageSessionSetup.consumeOfferFromLocation()).toBe(true);
    } else generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
    fireEvent.change(composer, { target: { value: 'blur the background' } });
    fireEvent.click(sendAs('steer'));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('engine-task')).toBeNull();
    if (connection === 'offered') expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    // With a remembered setup this press is an express send, so the button is named for that route (askEngineOpenRoute).
    else expect(screen.getByRole('button', { name: ASK_OFFER_COPY.sendToEngine })).toBeTruthy();
  } finally { generalImageSessionSetup.clear(); }
});

// r21 engine-open-label: the engine button's name comes from the same hand-off decision its press makes, so each route
// is pressed here and the engine panel it opened is read: started at once (express, no Send card) or the Send card.
// Words that name the engine go there on Send itself, so no second button stands under a request already on its way.
it.each([
  ['blur the background', ASK_OFFER_COPY.sendToEngine, { express: 'true', reviewBeforeSend: 'false' }],
  ['use the image engine to blur the background', null, { express: 'false', reviewBeforeSend: 'true' }],
] as const)('a remembered setup and "%s": the engine button reads %s and the request goes there', async (words, label, landed) => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const { session } = sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'unsupported' }));
  Object.defineProperty(session, 'subjectBackground', { value: { getFailure: () => SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject'] } });
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') });
  try {
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
      pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
    fireEvent.change(composer, { target: { value: words } });
    fireEvent.click(sendAs('steer'));
    expect(screen.queryByTestId('engine-task')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
    if (label) fireEvent.click(screen.getByRole('button', { name: label }));
    else {
      for (const name of [ASK_OFFER_COPY.reviewInEngine, ASK_OFFER_COPY.sendToEngine]) expect(screen.queryByRole('button', { name })).toBeNull();
      expect(document.querySelector('[data-ask-reply]')?.textContent).toBe('This one is for the image engine.');
    }
    const task = await screen.findByTestId('engine-task');
    expect(task.textContent).toContain(words);
    expect(task.dataset.express).toBe(landed.express);
    expect(task.dataset.reviewBeforeSend).toBe(landed.reviewBeforeSend);
  } finally { generalImageSessionSetup.clear(); }
});

it.each([[9, 5], [4000, 3000]])('explains a typed subject request refused at source admission at %i × %i without dispatch or a flatten offer', async (width, height) => {
  const { admitSource, dispatch } = sessionFixture();
  admitSource.mockResolvedValue({ code: 'refused', reason: 'unsupported', source: 'translucent' });
  useEditorStore.setState({ document: createBlankDocument(width, height, 'Transparent photo') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  let composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'blur the background' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(screen.getAllByText(SUBJECT_BACKGROUND_REFUSAL_COPY.translucent).length).toBeGreaterThan(0));
  const status = screen.getAllByRole('status').find(element => element.textContent === SUBJECT_BACKGROUND_REFUSAL_COPY.translucent);
  expect(status).toBeTruthy();
  expect(status!.classList.contains('sr-only')).toBe(false);
  expect(dispatch).not.toHaveBeenCalled();
  expect(screen.queryByText(ASK_COPY.quickEditsNeedOpaque)).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.openInEngine })).toBeNull();
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Next photo') }));
  composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  expect(screen.queryByText(SUBJECT_BACKGROUND_REFUSAL_COPY.translucent)).toBeNull();
  fireEvent.change(composer, { target: { value: 'Make it warmer' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await screen.findByText(ASK_COPY.quickEditsNeedOpaque);
  expect(screen.queryByText(SUBJECT_BACKGROUND_REFUSAL_COPY.translucent)).toBeNull();
});


it('names the subject size limit when an oversized source is refused before preparation', async () => {
  const { admitSource, dispatch } = sessionFixture();
  admitSource.mockResolvedValue({ code: 'refused', reason: 'capacity' });
  useEditorStore.setState({ document: createBlankDocument(6000, 5000, 'Large photo') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'blur the background' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(screen.getAllByText(ASK_PHOTO_TOO_LARGE).length).toBeGreaterThan(0));
  expect(dispatch).not.toHaveBeenCalled();
});

it('retains each displayed reply beside its request only for the mounted session', async () => {
  const live = liveSessionFixture();
  const mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox');
  fireEvent.change(composer, { target: { value: 'First request' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  act(() => live.publish({ ...live.current(), reply: { kind: 'hint', reason: 'at-limit', text: 'First reply' } }));
  await waitFor(() => expect(document.querySelector('[data-ask-reply]')?.textContent).toBe('First reply.'));
  act(() => live.publish({ ...live.current(), execution: 'rendering', successor: { text: 'Second request', context: live.current().inputContext!, status: 'queued' } }));
  fireEvent.change(composer, { target: { value: 'Second request' } });
  fireEvent.keyDown(composer, { key: 'Enter' });
  act(() => live.publish({ ...live.current(), execution: 'idle', successor: null, reply: { kind: 'hint', reason: 'at-limit', text: 'Second reply' } }));
  // The first turn is now one row in the record; its reply is retained and shown whole when the row is opened.
  await waitFor(() => expect(document.querySelector('[data-ask-step-stack] [data-ask-step-primary]')?.textContent).toBe('First request'));
  fireEvent.click(document.querySelector('[data-ask-step-stack] [data-ask-step-toggle]')!);
  expect(document.querySelector('[data-ask-step-reply]')?.textContent).toBe('First reply.');
  expect(document.querySelector('[data-ask-reply]')?.textContent).toBe('Second reply.');
  mounted.unmount();
  live.publish({ ...live.current(), brief: null, reply: null });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox');
  expect(screen.queryByText('First request')).toBeNull();
  expect(screen.queryByText('First reply.')).toBeNull();
});


it('updates selected-area Enhance when cached statistics become ready without a new assignment view', async () => {
  const { session, audition } = sessionFixture(null, creativeAssignmentViewFixtureV1({ brief: null, scope: { kind: 'region', regionId: 'area' } }));
  let statistics: PhotoStatistics | null = null;
  const listeners = new Set<() => void>();
  Object.assign(session, { peekPhotoStatistics: () => statistics,
    subscribePhotoStatistics: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } });
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') });
  const mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox');
  expect(document.querySelector('[data-ask-job-row="clean-up"]')).toBeNull();
  const pixels = new Uint8Array(400).fill(45);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  act(() => { statistics = analysePhotoStatistics(pixels); for (const listener of listeners) listener(); });
  // The measured Enhance is the job list's Clean up row once the area admits it.
  const enhance = await waitFor(() => { const row = document.querySelector<HTMLButtonElement>('[data-ask-job-row="clean-up"]'); expect(row).not.toBeNull(); return row!; });
  fireEvent.pointerMove(enhance, { pointerType: 'mouse' });
  expect(audition).not.toHaveBeenCalled();
  act(() => { statistics = null; for (const listener of listeners) listener(); });
  expect(document.querySelector('[data-ask-job-row="clean-up"]')).toBeNull();
  mounted.unmount();
  expect(listeners.size).toBe(0);
});

it.each(['focus', 'hover', 'click'] as const)('defers automatic thumbnail and preparation until %s', async gesture => {
  const { session } = sessionFixture();
  session.prepareSource = vi.fn();
  useAgentWorkspaceStore.setState({ automatic: true });
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  vi.useFakeTimers();
  const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await act(async () => { await Promise.resolve(); });
  const composer = screen.getByRole('textbox', { name: ASK_COPY.initialLabel });
  expect(actions.createCreativePartnerSession).toHaveBeenCalledWith({ deferPreparation: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(actions.sampleMergedPixels).not.toHaveBeenCalled();
  expect(session.prepareSource).not.toHaveBeenCalled();
  if (gesture === 'focus') fireEvent.focus(composer);
  else if (gesture === 'hover') fireEvent.pointerOver(rendered.container.querySelector('[data-ask-job-row]')!);
  else fireEvent.click(composer);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(actions.sampleMergedPixels).not.toHaveBeenCalled();
  expect(session.prepareSource).toHaveBeenCalledOnce();
  rendered.rerender(<CreativePartnerWorkspaceHost active presentation="sheet-review" />);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(actions.sampleMergedPixels).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

it('counts typing after the opening focus as interaction, so a keyboard-only request still prepares', async () => {
  const { session } = sessionFixture();
  session.prepareSource = vi.fn();
  useAgentWorkspaceStore.setState({ automatic: true });
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  vi.useFakeTimers();
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await act(async () => { await Promise.resolve(); });
  const composer = screen.getByRole('textbox', { name: ASK_COPY.initialLabel });
  composer.setAttribute('data-workspace-opening-focus', 'true');
  fireEvent.focus(composer);
  composer.removeAttribute('data-workspace-opening-focus');
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(session.prepareSource).not.toHaveBeenCalled();
  fireEvent.input(composer, { target: { value: 'make the mug warmer' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(session.prepareSource).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

it('keeps the first letter typed after Ask opens by itself', async () => {
  const { session } = sessionFixture();
  session.prepareSource = vi.fn();
  useAgentWorkspaceStore.setState({ automatic: true });
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  vi.useFakeTimers();
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await act(async () => { await Promise.resolve(); });
  const composer = screen.getByRole('textbox', { name: ASK_COPY.initialLabel });
  composer.setAttribute('data-workspace-opening-focus', 'true');
  fireEvent.focus(composer);
  composer.removeAttribute('data-workspace-opening-focus');
  // A browser runs microtasks between the capture and bubble listeners of a real key press, so React commits there.
  const flushBetween = () => { flushSync(() => undefined); };
  composer.addEventListener('input', flushBetween);
  await act(async () => { fireEvent.input(composer, { target: { value: 'm' } }); });
  composer.removeEventListener('input', flushBetween);
  expect(composer).toHaveProperty('value', 'm');
  vi.useRealTimers();
});

it('requires a fresh interaction for a later automatically opened photo', async () => {
  const { session } = sessionFixture();
  session.prepareSource = vi.fn(); session.pausePreparation = vi.fn();
  useAgentWorkspaceStore.setState({ automatic: true });
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'First photo') });
  const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  let composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.focus(composer);
  expect(session.prepareSource).toHaveBeenCalledOnce();
  rendered.rerender(<CreativePartnerWorkspaceHost active={false} presentation="column" />);
  expect(session.pausePreparation).toHaveBeenCalled();
  vi.mocked(session.prepareSource).mockClear();
  act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Next photo') }));
  rendered.rerender(<CreativePartnerWorkspaceHost active presentation="column" />);
  composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  expect(session.prepareSource).not.toHaveBeenCalled();
  fireEvent.click(composer);
  expect(session.prepareSource).toHaveBeenCalledOnce();
});

it('sends a connected engine starter directly after sharing choices are confirmed', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  engineConnection.state = { phase: 'connected', worker: null };
  const { dispatch } = sessionFixture();
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
  generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    // An engine job (Add a shadow) opens the engine with its words.
    const shadow = ASK_ENGINE_STARTERS.find(starter => starter.id === 'contact-shadow')!;
    await screen.findByRole('textbox');
    fireEvent.click(await waitFor(() => { const row = document.querySelector<HTMLButtonElement>('[data-ask-job-row="shadow"]'); expect(row).not.toBeNull(); return row!; }));
    const task = await screen.findByTestId('engine-task');
    expect(task.dataset.express).toBe('true');
    expect(task.textContent).toBe(shadow.text);
    expect(dispatch).not.toHaveBeenCalled();
  } finally { generalImageSessionSetup.clear(); }
});




it('switches conversation and composer with the document and disposes each outgoing native session', async () => {
  const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
  const { createEmptyDocumentTab } = await import('@/lib/document/documentTabs');
  const a = createBlankDocument(8, 8, 'A'), b = createBlankDocument(8, 8, 'B');
  const original = sessionFixture();
  const sessions: CreativePartnerCanvasSessionV1[] = [];
  actions.createCreativePartnerSession.mockImplementation(async () => {
    const session = { ...original.session, dispose: vi.fn() };
    sessions.push(session);
    return session;
  });
  useEditorStore.setState({ document: a });
  useDocumentTabsStore.setState({ tabs: [a, b].map(document => ({ ...createEmptyDocumentTab(document.id), kind: 'document', session: { ...useEditorStore.getState().captureDocumentSession(), document } })) });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const first = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(first, { target: { value: 'Words for A' } });
    expect(screen.getByLabelText(ASK_COPY.source).textContent).toBe('A');
    act(() => useEditorStore.setState({ document: b }));
    const second = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect((second as HTMLTextAreaElement).value).toBe('');
    expect(sessions[0]!.dispose).toHaveBeenCalled();
    expect(screen.getByLabelText(ASK_COPY.source).textContent).toBe('B');
    fireEvent.change(second, { target: { value: 'Words for B' } });
    expect((screen.getByRole('button', { name: ASK_COPY.submit }) as HTMLButtonElement).disabled).toBe(false);
    act(() => useEditorStore.setState({ document: a }));
    const returned = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect((returned as HTMLTextAreaElement).value).toBe('Words for A');
    expect(sessions[1]!.dispose).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
  } finally { useDocumentTabsStore.setState({ tabs: [], activeTabId: null }); }
});


it('keeps Apply to Other Photos open while its sheet moves Ask to another photo', async () => {
  const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
  const { createEmptyDocumentTab } = await import('@/lib/document/documentTabs');
  const { ASK_SET_COPY } = await import('@/ui/automation/agentRun/creative/partner/askSetCopy');
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const graph = checked.currentDraft!.graph;
  const wholePhoto = { ...checked, currentDraft: { ...checked.currentDraft!, graph: { ...graph, regions: [], protection: null,
    operations: graph.operations.filter(operation => operation.scope.kind === 'whole-photo') } },
    displayedFrame: { ...checked.displayedFrame!, attempt: { ...checked.displayedFrame!.attempt, origin: 'local' } } } as CreativeAssignmentViewV1;
  expect(wholePhoto.currentDraft!.graph.operations.length).toBeGreaterThan(0);
  let view = wholePhoto;
  const listeners = new Set<() => void>();
  const fixture = sessionFixture();
  const reference = createBlankDocument(9, 5, 'Reference'), other = createBlankDocument(9, 5, 'Other');
  actions.createCreativePartnerSession.mockImplementation(async () => useEditorStore.getState().document?.id !== reference.id ? fixture.session : { ...fixture.session,
    client: { ...fixture.session.client, getView: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
    keep: vi.fn(async (review: { reviewId: string; branchId: string }) => {
      const historyCommand = commitAskTestLayer();
      view = { ...wholePhoto, viewRevision: wholePhoto.viewRevision + 1, publication: 'committed', publicationReview: null, displayedFrame: null,
        presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
      for (const listener of [...listeners]) listener();
      return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    }) });
  const sheetActions = actions as typeof actions & { captureAskSetReference?: unknown };
  sheetActions.captureAskSetReference = vi.fn(async () => ({ medianLuminance: .4, backdrop: null }));
  useEditorStore.setState({ document: reference });
  useDocumentTabsStore.setState({ activeTabId: reference.id, tabs: [reference, other].map(document => ({ ...createEmptyDocumentTab(document.id), kind: 'document', title: document.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document } })) });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    // More Options' one Apply to Other Photos… row opens the one sheet (the host no longer adds a second row).
    fireEvent.click((await screen.findAllByRole('button', { name: ASK_OFFER_COPY.applyToOthers }))[0]!);
    expect(await screen.findByRole('dialog', { name: ASK_SET_COPY.title })).toBeTruthy();
    // Applying the look visits each chosen photo; the host for the visited photo is a different, keyed instance.
    act(() => useEditorStore.setState({ document: other }));
    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel, hidden: true });
    expect(screen.getByRole('dialog', { name: ASK_SET_COPY.title })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: ASK_SET_COPY.title }).dataset.look).toBe(wholePhoto.brief!.originalText);
    fireEvent.click(within(screen.getByRole('dialog', { name: ASK_SET_COPY.title })).getByRole('button', { name: 'Close sheet' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: ASK_SET_COPY.title })).toBeNull());
  } finally {
    delete sheetActions.captureAskSetReference;
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  }
});

it.each([
  { words: 'same for this one', baked: false, previousRequests: true, copyPrevious: true, afterHint: false },
  { words: 'same as before', baked: true, previousRequests: true, copyPrevious: true, afterHint: true },
  { words: 'same as before on this photo', baked: true, previousRequests: true, copyPrevious: false, afterHint: false },
  { words: 'same as before', baked: true, previousRequests: false, copyPrevious: false, afterHint: false },
])('routes “$words” with baked memory = $baked and previous-photo requests = $previousRequests', async ({ words, baked, previousRequests, copyPrevious, afterHint }) => {
  const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
  const { createEmptyDocumentTab } = await import('@/lib/document/documentTabs');
  const { CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1 } = await import('@/lib/automation/agent/creativePartner/assignmentTypes');
  const { askPhotoConversationKey } = await import('@/lib/library/askPhotoConversations');
  const { askLiveBakeScope, clearAskPhotoEditMemory, recordAskPhotoKeep } = await import('@/lib/library/askPhotoEditMemory');
  const { forgetProjectDocumentLink } = await import('@/ui/projects/projectDocumentLinkage');
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const portrait = createBlankDocument(12, 12, 'Portrait');
  const product = createBlankDocument(12, 12, 'Product');
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);

  const makeDocSession = (doc: ReturnType<typeof createBlankDocument>, sessionId: string) => {
    const listeners = new Set<() => void>();
    const source = { ...checked.source!, documentId: doc.id };
    let view: CreativeAssignmentViewV1 = {
      ...unboundView(),
      sessionId,
      assignmentId: `${sessionId}-a`,
    };
    const notify = () => { for (const listener of [...listeners]) listener(); };
    const base = sessionFixture();
    const session: CreativePartnerCanvasSessionV1 = {
      ...base.session,
      admitSource: vi.fn(async () => {
        view = {
          ...checked,
          sessionId,
          assignmentId: `${sessionId}-a`,
          source,
          sourceStatus: 'current',
          brief: null,
          currentDraft: null,
          displayedFrame: null,
          publicationReview: null,
          presentation: 'live-document',
          reply: null,
          inputContext: null,
          actions: {
            ...checked.actions,
            submit: { enabled: true },
            steer: { enabled: false, reason: 'stale-attempt' },
          },
        };
        notify();
        return { code: 'admitted' as const };
      }),
      client: {
        ...base.session.client,
        getView: () => view,
        subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        dispatch: vi.fn(input => {
          if (input.type !== 'submit' && input.type !== 'steer') return { code: 'accepted' as const };
          if (afterHint && input.text === 'same as before on this photo') {
            view = { ...view, brief: checked.brief, inputContext: checked.inputContext, execution: 'idle',
              reply: { kind: 'hint', reason: 'already-there', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKeptLook } };
            notify();
            return { code: 'accepted' as const };
          }
          const nextRev = (view.inputContext?.intentRevision ?? 0) + 1;
          const isUndo = input.text.toLowerCase() === 'undo that';
          const graph = {
            version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1,
            sourceDigest: source.sourceDigest,
            operations: [
              { kind: 'brightness-contrast' as const, instanceId: 'bc-1', scope: { kind: 'whole-photo' as const }, brightnessPermille: 160, contrastPermille: 0 },
              { kind: 'temperature' as const, instanceId: 'temp-1', scope: { kind: 'whole-photo' as const }, temperaturePermille: 200, tintPermille: 0 },
            ],
            regions: [],
            protection: null,
          };
          const draft = {
            ...checked.currentDraft!,
            assignmentId: `${sessionId}-a`,
            branchId: `${sessionId}-b`,
            intentRevision: nextRev,
            graph,
          };
          view = {
            ...checked,
            sessionId,
            assignmentId: `${sessionId}-a`,
            viewRevision: view.viewRevision + 1,
            source,
            sourceStatus: 'current',
            execution: 'idle',
            presentation: 'exact-draft',
            currentDraft: draft,
            displayedFrame: { ...checked.displayedFrame!, branchId: draft.branchId, graphDigest: draft.graphDigest },
            publicationReview: { ...checked.publicationReview!, branchId: draft.branchId, graphDigest: draft.graphDigest },
            inputContext: { ...checked.inputContext!, intentRevision: nextRev, sourceDigest: source.sourceDigest },
            reply: {
              kind: 'draft',
              text: isUndo || doc.id === product.id ? 'Undid the extra warming.' : input.text === 'remove the blue cast' ? 'Balanced the color: warmer +42%.' : 'Brighter and warmer.',
              parts: [],
            },
          };
          notify();
          return { code: 'accepted' as const };
        }),
      },
    };
    return session;
  };

  const portraitSession = makeDocSession(portrait, 'session-portrait');
  const productSession = makeDocSession(product, 'session-product');
  const project = { id: 'reuse-test', name: 'Photos', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'product', title: product.name, width: 12, height: 12, layerCount: 1, thumbnail: null,
      addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'product-tiles' } }] };
  const productKey = askPhotoConversationKey(project.id, 1, 'product');
  if (baked) {
    useLibraryStore.setState({ projects: [project] });
    rememberProjectDocumentLink(product.id, { projectId: project.id, refId: 'product' });
    recordAskPhotoKeep(productKey, { visit: 'product-visit', wordings: ['warmer'],
      effects: [{ id: 'old-warmth', type: 'color-temperature', print: 'warmth' }],
      operations: [{ kind: 'temperature', values: { temperaturePermille: 480, tintPermille: 0 } }],
      bakedIn: [askLiveBakeScope(product.id)] });
  }
  actions.createCreativePartnerSession.mockImplementation(async () =>
    useEditorStore.getState().document?.id === portrait.id ? portraitSession : productSession,
  );

  useEditorStore.setState({ document: portrait });
  useDocumentTabsStore.setState({
    activeTabId: portrait.id,
    tabs: [portrait, product].map(doc => ({
      ...createEmptyDocumentTab(doc.id),
      kind: 'document' as const,
      title: doc.name,
      session: { ...useEditorStore.getState().captureDocumentSession(), document: doc },
    })),
  });

  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const submitWords = async (words: string) => {
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: 'Enter' });
    };

    if (previousRequests) {
      await submitWords('make it brighter and warmer');
      await screen.findAllByText('Brighter and warmer.');
      await submitWords('remove the blue cast');
      await screen.findAllByText('Balanced the color: warmer +42%.');
      await submitWords('undo that');
      await screen.findAllByText('Undid the extra warming.');
    }

    act(() => {
      useDocumentTabsStore.setState({ activeTabId: product.id });
      useEditorStore.setState({ document: product });
    });

    await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    expect(screen.queryByText('make it brighter and warmer')).toBeNull();
    expect(screen.queryByText('Undid the extra warming.')).toBeNull();

    if (afterHint) {
      await submitWords('same as before on this photo');
      await screen.findAllByText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKeptLook);
    }
    await submitWords(words);
    expect(await screen.findByText(words)).toBeTruthy();
    await waitFor(() => expect(productSession.client.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      type: 'submit', text: copyPrevious ? 'brightness +16% and temperature +20%' : words,
    })));
    if (copyPrevious) {
      await waitFor(() => expect(workspace.querySelector('[data-ask-draft-name="true"]')?.textContent).toMatch(/Brighter \+16%.*Warmer \+20%/u));
    }
    if (afterHint) {
      expect(productSession.client.dispatch).not.toHaveBeenCalledWith({ type: 'stop' });
      expect(productSession.admitSource).toHaveBeenCalledTimes(1);
    }
    expect(screen.queryByText('make it brighter and warmer')).toBeNull();
    expect(screen.queryByText('remove the blue cast')).toBeNull();
    expect(screen.queryByText('undo that')).toBeNull();
    expect(screen.queryByText('Undid the extra warming.')).toBeNull();
  } finally {
    clearAskPhotoEditMemory(productKey);
    forgetProjectDocumentLink(product.id);
    workspace.remove();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  }
});

it('routes a project export without source admission, keeps its transcript on remount and More Options Start Fresh clears only the thread', async () => {
  const { session } = sessionFixture();
  const project = { id: 'ask-shop-test', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Premium', keep: ['Never change label colours'], avoid: [], successChecks: [], updatedAt: 1 } };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const openOptionsMenu = () => {
    const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
    options.open = true;
    fireEvent(options, new Event('toggle'));
    return options.querySelector<HTMLElement>('[data-ask-options-popover]')!;
  };
  let mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  expect(screen.getByText(ASK_PROJECT_COPY.following)).toBeTruthy();
  expect(screen.queryByText('Conversation saved on this device')).toBeNull();
  expect(within(openOptionsMenu()).queryByRole('button', { name: ASK_PROJECT_COPY.startFreshRow })).toBeNull();
  fireEvent.change(box, { target: { value: 'export everything for my shop' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_PROJECT_COPY.empty));
  expect(session.admitSource).not.toHaveBeenCalled();
  expect(engineConnection.discover).not.toHaveBeenCalled();
  expect(localStorage.getItem(askProjectConversationKey(project.id, 1))).toContain('export everything');
  mounted.unmount();
  mounted = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByText('export everything for my shop');
  expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_PROJECT_COPY.empty);
  const remountedBox = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(remountedBox, { target: { value: 'unsent draft words' } });
  const startFresh = within(openOptionsMenu()).getByRole('button', { name: ASK_PROJECT_COPY.startFreshRow });
  expect(startFresh.getAttribute('title')).toBe(ASK_PROJECT_COPY.startFreshRowNote);
  fireEvent.click(startFresh);
  expect(screen.queryByText('export everything for my shop')).toBeNull();
  // Start Fresh deletes what the old top-of-thread button deleted, no more: unsent words stay in the box.
  expect(remountedBox.value).toBe('unsent draft words');
  expect(document.activeElement).toBe(remountedBox);
  expect(localStorage.getItem(askProjectConversationKey(project.id, 1))).toBeNull();
  mounted.unmount();
});


it('explains and retains a standing-brief refusal without offering the engine', async () => {
  sessionFixture(null, { refusal: 'unsupported' });
  const project = { id: 'brief-answer-test', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: '', keep: ['Never change label colours'], avoid: [], successChecks: [], updatedAt: 1 } };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const { writeAskProjectConversation } = await import('./askProjectConversations');
  writeAskProjectConversation(askProjectConversationKey(project.id, 1), [{ id: 'r', role: 'user', text: 'warmer' }]);
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await waitFor(() => expect([...document.querySelectorAll('[role="status"]')].some(node => node.textContent === ASK_PROJECT_COPY.briefBlocked)).toBe(true));
  await waitFor(() => expect(localStorage.getItem(askProjectConversationKey(project.id, 1))).toContain(ASK_PROJECT_COPY.briefBlocked));
  expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_PROJECT_COPY.briefBlocked);
  expect(screen.queryByText(ASK_COPY.editorTools)).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
});

it.each([
  ['a missing subject', SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject'], null, SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']],
  ['a busy background', null, 'busy-background', ASK_REFUSAL_CAUSE_COPY['busy-background']],
  ['an unknown cause', null, null, ASK_THREAD_COPY.cannot],
  ['the instructions', null, 'project', ASK_PROJECT_COPY.whiteBlocked],
] as const)('a project that protects white answers with %s, and still offers no engine', async (_name, failure, cause, sentence) => {
  const { session } = sessionFixture(null, { refusal: 'unsupported' });
  Object.defineProperty(session, 'subjectBackground', { value: { getFailure: () => failure, getRefusalCause: () => cause } });
  const project = { id: 'brief-cause-test', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: '', keep: ['Keep background pure white'], avoid: [], successChecks: [], updatedAt: 1 } };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const { writeAskProjectConversation } = await import('./askProjectConversations');
  writeAskProjectConversation(askProjectConversationKey(project.id, 1), [{ id: 'r', role: 'user', text: 'White background' }]);
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await waitFor(() => expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(sentence));
  if (sentence !== ASK_PROJECT_COPY.whiteBlocked) expect(screen.queryByText(ASK_PROJECT_COPY.whiteBlocked)).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  localStorage.removeItem(askProjectConversationKey(project.id, 1));
});

it('retains an open photo’s active Ask body when its project becomes available', async () => {
  const fixture = sessionFixture();
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useEditorStore.setState({ document: createBlankDocument(12, 12, 'Portrait') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox', { name: ASK_COPY.initialLabel, hidden: true });
  fireEvent.click(screen.getByRole('radio', { name: ASK_COPY.activity }));
  expect(screen.getByRole('heading', { name: ACTIVITY_COPY.title, level: 2 })).toBeTruthy();
  const sessionCount = actions.createCreativePartnerSession.mock.calls.length;
  const project = { id: 'late-photo-project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [] };
  act(() => useLibraryStore.setState({ projects: [project], hubProjectId: project.id }));
  expect(screen.getByRole('heading', { name: ACTIVITY_COPY.title, level: 2 })).toBeTruthy();
  expect(actions.createCreativePartnerSession).toHaveBeenCalledTimes(sessionCount);
  expect(fixture.session.dispose).not.toHaveBeenCalled();
});

it('keeps an open photo’s conversation per document and shows the project thread only with no photo open', async () => {
  sessionFixture();
  const project = { id: 'ask-thread-split-test', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Premium', keep: ['Never change label colours'], avoid: [], successChecks: [], updatedAt: 1 } };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const { writeAskProjectConversation } = await import('./askProjectConversations');
  writeAskProjectConversation(askProjectConversationKey(project.id, 1), [{ id: 'p', role: 'user', text: 'project-wide words' }]);
  useEditorStore.setState({ document: createBlankDocument(12, 12, 'Portrait') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox', { name: ASK_COPY.initialLabel, hidden: true });
  expect(screen.getByText(ASK_PROJECT_COPY.following)).toBeTruthy();
  expect(screen.queryByText('project-wide words')).toBeNull();
  const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
  options.open = true;
  fireEvent(options, new Event('toggle'));
  expect(within(options).queryByRole('button', { name: ASK_PROJECT_COPY.startFreshRow })).toBeNull();
  // Edit goes to the project's page, which unfolds the instructions there.
  fireEvent.click(screen.getByRole('button', { name: ASK_PROJECT_COPY.editLabel }));
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(takeProjectInstructionsRequest('another-project')).toBe(false);
  expect(takeProjectInstructionsRequest(project.id)).toBe(true);
  expect(takeProjectInstructionsRequest(project.id)).toBe(false);
  act(() => useEditorStore.setState({ document: null }));
  expect(await screen.findByText('project-wide words')).toBeTruthy();
  const projectOptions = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
  projectOptions.open = true;
  fireEvent(projectOptions, new Event('toggle'));
  expect(within(projectOptions).getByRole('button', { name: ASK_PROJECT_COPY.startFreshRow })).toBeTruthy();
  localStorage.removeItem(askProjectConversationKey(project.id, 1));
});


describe('Ask entered from a project', () => {
  it.each(['make these consistent', 'put every product on white'])('keeps “%s” on the local set path with a previous editor photo and engine setup', async words => {
    const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
    const oldPhoto = createBlankDocument(8, 8, 'Previous editor photo');
    useEditorStore.setState({ document: oldPhoto, hubOpen: false });
    rememberProjectDocumentLink(oldPhoto.id, { projectId: 'other-project', refId: 'other-photo' });
    const project = { id: 'set-project', name: 'Products', createdAt: 1, updatedAt: 1,
      documents: [1, 2, 3].map(n => ({ id: `product-${n}`, title: `Product ${n}`, width: 4000, height: 3000,
        layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${n}` } })) };
    useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
    rememberProjectPhotoSelection(project.id, ['product-1', 'product-3']);
    useAgentWorkspaceStore.setState({ projectScopeId: project.id });
    const { admitSource, dispatch } = sessionFixture();
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    try {
      const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
      const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      const header = rendered.container.querySelector('[data-ask-header]')!;
      expect(within(header as HTMLElement).getByText(ASK_SET_HEADER_COPY.selection(project.name, 2)).className).toBe('sr-only');
      expect(within(header as HTMLElement).queryByText(ASK_COPY.wholePhoto)).toBeNull();
      act(() => {
        rememberProjectPhotoSelection(project.id, []);
        useAgentWorkspaceStore.getState().openWorkspace();
      });
      expect(within(header as HTMLElement).getByText(ASK_SET_HEADER_COPY.project(project.name, 3))).toBeTruthy();
      act(() => {
        rememberProjectPhotoSelection(project.id, ['product-1', 'product-3']);
        useAgentWorkspaceStore.getState().openWorkspace();
      });
      fireEvent.change(composer, { target: { value: words } });
      fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
      const draft = JSON.parse((await screen.findByTestId('set-draft')).textContent!);
      // The set runtime (mocked here) has not reported its own scope line yet: the set in scope stands in, so the
      // header never drops to "No Photo Yet" between the click and the first draft.
      expect(within(header as HTMLElement).getByText(ASK_SET_HEADER_COPY.selection(project.name, 2))).toBeTruthy();
      expect(within(header as HTMLElement).queryByText(ASK_COPY.noPhoto)).toBeNull();
      expect(draft.engineStepWords).toBeNull();
      if (words.includes('consistent')) expect(draft.toneMatch).toBe('full');
      else expect(draft.backgroundFill.hex).toBe('#ffffff');
      expect(screen.queryByTestId('engine-task')).toBeNull();
      expect(admitSource).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(oldPhoto);
    } finally { generalImageSessionSetup.clear(); }
  });
});


it('restores a project photo transcript after remount with a fresh document id, without restoring a draft', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  vi.stubGlobal('indexedDB', new IDBFactory());
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const { dispatch } = sessionFixture(null, checked);
  const project = { id: 'photo-remount', name: 'Portraits', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'stable-photo', title: 'Portrait', width: 12, height: 12, layerCount: 1, thumbnail: null,
      addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: 'portrait-tiles' } }] };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  const open = () => {
    const photo = createBlankDocument(12, 12, 'Portrait');
    rememberProjectDocumentLink(photo.id, { projectId: project.id, refId: 'stable-photo' });
    useEditorStore.setState({ document: photo });
    return photo.id;
  };
  const firstId = open();
  const first = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: 'make it warmer' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByText('make it warmer');
  first.unmount();
  expect(open()).not.toBe(firstId);
  dispatch.mockClear();
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  expect(await screen.findByText('make it warmer')).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('says nothing about saving in the thread: a non-project photo is called unsaved only beside a Keep, even with a Hub project selected', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  sessionFixture(null, checked);
  useLibraryStore.setState({ projects: [{ id: 'unlinked-project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [] }], hubProjectId: 'unlinked-project' });
  useEditorStore.setState({ document: createBlankDocument(12, 12, 'Unsaved') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const box = await screen.findByRole('textbox');
  expect(screen.queryByText(ASK_PROJECT_COPY.notSaved)).toBeNull();
  fireEvent.change(box, { target: { value: 'make it warmer' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(await screen.findByText('make it warmer')).toBeTruthy();
  // A draft is not kept yet, so nothing about saving sits in the conversation.
  expect(screen.queryByText(ASK_PROJECT_COPY.notSaved)).toBeNull();
  expect(screen.queryByText('Conversation saved on this device')).toBeNull();
});

it('shows a failed save honestly while keeping the current photo conversation usable', async () => {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  sessionFixture(null, checked);
  const photo = createBlankDocument(12, 12, 'Portrait');
  rememberProjectDocumentLink(photo.id, { projectId: 'failed-photo-save', refId: 'photo' });
  useLibraryStore.setState({ projects: [{ id: 'failed-photo-save', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Portrait', width: 12, height: 12, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: 'portrait-tiles' } }] }] });
  useEditorStore.setState({ document: photo });
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('Quota', 'QuotaExceededError'); });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  expect(await screen.findByText(ASK_PROJECT_COPY.storageFailed)).toBeTruthy();
  expect(screen.queryByText('Conversation saved on this device')).toBeNull();
  const box = await screen.findByRole('textbox');
  fireEvent.change(box, { target: { value: 'make it warmer' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(await screen.findByText('make it warmer')).toBeTruthy();
});

it('keeps the project thread out of a photo opened after Ask was used in the project', async () => {
  sessionFixture();
  const { askPhotoConversationKey, writeAskPhotoConversation } = await import('@/lib/library/askPhotoConversations');
  const { writeAskProjectConversation } = await import('./askProjectConversations');
  const project = { id: 'project-before-photo', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Portrait', width: 12, height: 12, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'portrait-tiles' } }] };
  writeAskProjectConversation(askProjectConversationKey(project.id, 1), [{ id: 'project-r', role: 'user', text: 'Project-wide request' }]);
  void writeAskPhotoConversation(askPhotoConversationKey(project.id, 1, 'photo'), [{ id: 'photo-r', role: 'user', text: 'Photo-specific request' }]);
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  expect(await screen.findByText('Project-wide request')).toBeTruthy();
  const photo = createBlankDocument(12, 12, 'Portrait');
  rememberProjectDocumentLink(photo.id, { projectId: project.id, refId: 'photo' });
  act(() => useEditorStore.setState({ document: photo }));
  expect(await screen.findByText('Photo-specific request')).toBeTruthy();
  expect(screen.queryByText('Project-wide request')).toBeNull();
});

it('opens and focuses Ask without discovery, then checks when More Options opens the engine door and stops when it closes', async () => {
  sessionFixture();
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  composer.focus();
  fireEvent.focus(window);
  fireEvent.change(composer, { target: { value: 'Add a balloon' } });
  expect(engineConnection.discover).not.toHaveBeenCalled();
  const options = screen.getByText(ASK_COPY.moreOptions).closest('details')!;
  options.open = true;
  fireEvent(options, new Event('toggle'));
  fireEvent.click(within(options).getByRole('button', { name: 'Image Engine…' }));
  await waitFor(() => expect(engineConnection.discover).toHaveBeenCalledOnce());
  // The row closed the menu and opened the door as its own popover; closing the door stops the checks.
  const door = await screen.findByRole('dialog', { name: ENGINE_DOOR_COPY.title });
  fireEvent.keyDown(door, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: ENGINE_DOOR_COPY.title })).toBeNull());
  fireEvent.focus(window);
  expect(engineConnection.discover).toHaveBeenCalledOnce();
});

it.each(['absent', 'origin-refused'] as const)('checks an unmet request once and offers setup without pairing when %s', async phase => {
  engineConnection.state = { phase, worker: null };
  sessionFixture();
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'Add a balloon' } });
  expect(engineConnection.discover).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(engineConnection.discover).toHaveBeenCalledOnce());
  expect(screen.getByRole('button', { name: ASK_COPY.connectEngine })).toBeTruthy();
  fireEvent.focus(window);
  fireEvent.change(composer, { target: { value: 'Add a hat' } });
  expect(engineConnection.discover).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.connectEngine }));
  expect(engineConnection.connect).not.toHaveBeenCalled();
  // The engine door: off shows the start command with the folder elided; a refused page on localhost is fixed by
  // opening it on the engine's own address.
  if (phase === 'origin-refused') expect(screen.getByRole('link', { name: /^Open this page on / })).toBeTruthy();
  else {
    expect(screen.getByText(engineDoorDisplayedCommand(ENGINE_CONNECTION_COPY.command))).toBeTruthy();
    expect(screen.getByRole('button', { name: ENGINE_DOOR_COPY.action.copyStart })).toBeTruthy();
  }
  expect(screen.queryByRole('button', { name: ASK_COPY.connectEngine })).toBeNull();
  expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup })).toBeNull();
});

it('keeps a set request reply after a later button action, including in the project transcript', async () => {
  sessionFixture();
  const project = { id: 'set-reply-owner', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [1, 2].map(n => ({ id: `reply-photo-${n}`, title: `Photo ${n}`, width: 4000, height: 3000,
      layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `reply-tile-${n}` } })) };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  useAgentWorkspaceStore.setState({ projectScopeId: project.id });
  const key = askProjectConversationKey(project.id, project.createdAt);
  const { readAskProjectConversation } = await import('./askProjectConversations');
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: 'Make the products consistent on white' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  fireEvent.click(await screen.findByRole('button', { name: 'Finish set request' }));
  await waitFor(() => expect(readAskProjectConversation(key)[0]?.reply).toBe('Set drafts ready'));
  fireEvent.click(screen.getByRole('button', { name: 'Report set Keep' }));
  await waitFor(() => expect(readAskProjectConversation(key)).toHaveLength(2));
  expect(readAskProjectConversation(key)[0]?.reply).toBe('Set drafts ready');
  expect(readAskProjectConversation(key)[1]).toMatchObject({ role: 'assistant', text: 'Set kept', savedPhotos: [{ projectId: project.id, photoId: 'reply-photo-1' }] });
  fireEvent.click(screen.getByText(ASK_SET_REVIEW_COPY.savedPhotos(1)));
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.savedPhotoVersions('Photo 1') })).toBeTruthy();
  localStorage.removeItem(key);
});

it('retains the submitted request through connection setup when the composer changes', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  generalImageSessionSetup.clear();
  engineConnection.state = { phase: 'absent', worker: null };
  const words = 'Replace the background with a kitchen; preserve the bottle and printed label.';
  sessionFixture(null, creativeAssignmentViewFixtureV1({ refusal: 'unsupported' }));
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
  const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.correctionLabel });
  fireEvent.change(composer, { target: { value: words } });
  fireEvent.click(sendAs('steer'));
  fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.connectEngine }));
  fireEvent.change(composer, { target: { value: 'A separate unsent request' } });
  engineConnection.state = { phase: 'found', worker: null };
  rendered.rerender(<CreativePartnerWorkspaceHost active presentation="column" />);
  engineConnection.connect.mockImplementationOnce(async () => {
    engineConnection.state = { phase: 'connected', worker: null };
    generalImageSessionSetup.offer('e'.repeat(64));
  });
  fireEvent.click(within(document.querySelector('[data-engine-connection="found"]')!).getByRole('button', { name: ENGINE_CONNECTION_COPY.connect }));
  expect((await screen.findByTestId('engine-task')).textContent).toBe(words);
  generalImageSessionSetup.clear();
});

it('opens explicit engine setup for a compound perspective request without capturing the photo', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  generalImageSessionSetup.clear();
  const words = 'Fix the perspective and brighten the photo.';
  const { dispatch } = sessionFixture();
  useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(composer, { target: { value: words } });
  // The press opens the engine's setup, not this device, so the button takes the neutral name Send.
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  expect(actions.generalImage.capture).not.toHaveBeenCalled();
  const connect = await screen.findByRole('button', { name: ENGINE_CONNECTION_COPY.connect });
  expect(dispatch).not.toHaveBeenCalled();
  expect(engineConnection.connect).not.toHaveBeenCalled();
  expect(screen.queryByTestId('engine-task')).toBeNull();
  engineConnection.connect.mockImplementationOnce(async () => {
    engineConnection.state = { phase: 'connected', worker: null };
    generalImageSessionSetup.offer('e'.repeat(64));
  });
  try {
    fireEvent.click(connect);
    const task = await screen.findByTestId('engine-task');
    expect(task.textContent).toBe(words);
    expect(task.dataset.express).toBe('false');
  } finally { generalImageSessionSetup.clear(); }
});

it('opens engine review from an inline set before sending even when engine options are already kept', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const project = {
    id: 'review-engine-project', name: 'Product photos', createdAt: 1, updatedAt: 1,
    documents: [1, 2, 3].map(n => ({
      id: `review-engine-photo-${n}`, title: `Photo ${n}`, width: 4000, height: 3000, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `review-engine-tile-${n}` },
    })),
  };
  sessionFixture();
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id });
  useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);
  rememberProjectPhotoSelection(project.id, project.documents.map(photo => photo.id));
  engineConnection.state = { phase: 'connected', worker: null };
  generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: false, maxModelCostMicros: 900_000,
    pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="sheet-review" />);
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'replace the background with a beach' } });
    // The press starts the set review on this device; the engine is offered inside it, so the button does not name the engine.
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    const review = await screen.findByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton });
    const draft = screen.getByTestId('set-draft');
    const intent = JSON.parse(draft.textContent!) as NonNullable<AskSetRequest['intent']>;
    expect(screen.queryByTestId('engine-task')).toBeNull();
    fireEvent.click(review);
    const engine = await screen.findByTestId('engine-task');
    expect(engine.dataset.express).toBe('false');
    expect(engine.dataset.reviewBeforeSend).toBe('true');
    expect(engine.closest('[hidden]')).toBeNull();
    expect(engine.textContent).toBe(intent.engineStepWords);
    expect(screen.getByTestId('set-draft')).toBe(draft);
    expect(draft.hasAttribute('hidden')).toBe(true);
  } finally {
    generalImageSessionSetup.clear();
    rememberProjectPhotoSelection(project.id, []);
  }
});

it('restores document Ask on an unrelated editor tab when leaving Hub Ask', async () => {
  const { admitSource } = sessionFixture();
  const editorPhoto = createBlankDocument(12, 12, 'Unrelated tab photo');
  const droppedProject = {
    id: 'dropped-hub-project',
    name: 'Dropped set',
    createdAt: 1,
    updatedAt: 1,
    documents: [1, 2].map(n => ({
      id: `drop-${n}`,
      title: `Drop ${n}`,
      width: 4000,
      height: 3000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `drop-tile-${n}` },
    })),
  };
  useEditorStore.setState({ document: editorPhoto, hubOpen: true });
  useLibraryStore.setState({ projects: [droppedProject], hubSection: 'projects', hubProjectId: droppedProject.id });
  useAgentWorkspaceStore.setState({ open: true, surface: 'ask', projectScopeId: null });
  // Simulate Hub Ask opened on the dropped project while the unrelated editor tab stays open behind the Hub.
  const store = useAgentWorkspaceStore.getState() as unknown as { openHubProjectAsk?: (id: string) => boolean };
  if (store.openHubProjectAsk) store.openHubProjectAsk(droppedProject.id);
  else useAgentWorkspaceStore.setState({ projectScopeId: droppedProject.id });

  const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  const header = () => rendered.container.querySelector('[data-ask-header]') as HTMLElement;
  expect(within(header()).getByText(ASK_SET_HEADER_COPY.project(droppedProject.name, 2))).toBeTruthy();
  expect(admitSource).not.toHaveBeenCalled();

  // Back out of the project grid and press Escape to return to the editor tab.
  act(() => {
    useLibraryStore.setState({ hubProjectId: null });
    useEditorStore.setState({ hubOpen: false });
  });

  await waitFor(() => expect(within(header()).queryByText(ASK_SET_HEADER_COPY.project(droppedProject.name, 2))).toBeNull());
  expect(within(header()).getByText(ASK_COPY.wholePhoto)).toBeTruthy();
  expect(rendered.container.querySelector('[data-ask-project-set-hint]')).toBeNull();
  expect(actions.createCreativePartnerSession).toHaveBeenCalled();
});

it('keeps Editor Ask scoped to This Photo even when a project tile left a 1-photo grid selection behind', async () => {
  sessionFixture();
  const openedPhoto = createBlankDocument(1000, 1000, 'Mailbox');
  const project = {
    id: 'catalogue-editor-scope',
    name: 'Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: [1, 2, 3].map(n => ({
      id: `item-${n}`,
      title: `Item ${n}`,
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `item-tile-${n}` },
    })),
  };
  useEditorStore.setState({ document: openedPhoto, hubOpen: false });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id });
  rememberProjectDocumentLink(openedPhoto.id, { projectId: project.id, refId: 'item-1', projectCreatedAt: 1 });
  rememberProjectPhotoSelection(project.id, ['item-1']);
  useAgentWorkspaceStore.setState({ open: true, surface: 'ask', projectScopeId: null, hubAskProjectId: null });

  const rendered = render(<CreativePartnerWorkspaceHost active presentation="column" />);
  await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  const header = rendered.container.querySelector('[data-ask-header]') as HTMLElement;
  expect(within(header).getByText(ASK_COPY.wholePhoto)).toBeTruthy();
  expect(within(header).queryByText(ASK_SET_HEADER_COPY.selection(project.name, 1))).toBeNull();
  expect(rendered.container.querySelector('[data-ask-set-start]')).toBeNull();
  expect(rendered.container.querySelector('[data-ask-project-set-hint]')).toBeNull();
});


it.each([false, true])('typed undo removes a non-upscale Engine Keep (later manual layer: %s)', async laterLayer => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const { dispatch } = sessionFixture();
  engineEntry.exposeKeep = true;
  const photo = createBlankDocument(9, 5, 'Product');
  act(() => {
    useEditorStore.setState({ document: photo });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    // An earlier on-device turn puts Ask's thread on screen, where its own Kept row would show beside the engine's.
    const first = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(first, { target: { value: 'Warmer' } });
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const composer = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(composer, { target: { value: 'Put it on a beach' } });
    // A remembered setup sends these words to the engine; this fixture's engine is found but not connected, so the name is neutral.
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep engine test result' }));
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
    // One Kept row with one Undo: the engine's own receipt, not a second copy from Ask.
    expect(document.querySelectorAll('[data-general-image-completion="kept"]')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: RESULT_COPY.undo })).toHaveLength(1);
    expect(document.querySelector('[data-ask-kept-undo]')).toBeNull();
    const engineLayer = useEditorStore.getState().activeLayerId;
    if (laterLayer) act(() => useEditorStore.getState().addLayer({ name: 'Manual' }));
    const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(box, { target: { value: 'undo that' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    if (laterLayer) {
      expect(useEditorStore.getState().document!.layers.some(layer => layer.id === engineLayer)).toBe(true);
      expect(useEditorStore.getState().document!.layers).toHaveLength(3);
    } else {
      await waitFor(() => expect(useEditorStore.getState().document!.layers).toHaveLength(1));
      expect(useEditorStore.getState().document!.layers).toEqual(photo.layers);
      expect(await screen.findByText(ASK_COPY.replyUndone)).toBeTruthy();
      // Ask's reply is the one "Undone." line; the engine's receipt does not repeat it.
      expect(document.querySelector('[data-general-image-completion]')).toBeNull();
    }
  } finally { generalImageSessionSetup.clear(); }
});


it.each([true, false])('routes Ask follow-ups to its live Engine Keep (setup: %s)', async remembered => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  sessionFixture();
  engineEntry.exposeKeep = true;
  act(() => {
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const submit = async (words: string) => {
      const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: 'Enter' });
    };
    await submit('Put it on a beach');
    const host = await screen.findByTestId('engine-task');
    fireEvent.click(screen.getByRole('button', { name: 'Keep engine test result' }));
    if (!remembered) act(() => generalImageSessionSetup.clear());
    await submit('Make the logo smaller');
    await waitFor(() => expect(host.dataset.continueGoal).toBe(JSON.stringify({ id: 1, goal: 'Make the logo smaller', send: remembered })));
    expect(host.closest('[hidden]')).toBeNull();
    expect(screen.getByTestId('engine-task')).toBe(host);
    expect(engineEntry.express.size).toBe(1);
    expect(engineEntry.open.size).toBe(0);
  } finally { generalImageSessionSetup.clear(); }
});


it('keeps an on-device follow-up local after a live Engine Keep', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const { dispatch } = sessionFixture();
  engineEntry.exposeKeep = true;
  act(() => {
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const submit = async (words: string) => {
      const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
      fireEvent.change(box, { target: { value: words } });
      fireEvent.keyDown(box, { key: 'Enter' });
    };
    await submit('Put it on a beach');
    const host = await screen.findByTestId('engine-task');
    fireEvent.click(screen.getByRole('button', { name: 'Keep engine test result' }));
    await submit('Warmer');
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'Warmer' })));
    expect(host.dataset.continueGoal).toBe('');
    expect(host.closest('[hidden]')).not.toBeNull();
    expect(engineEntry.express.size).toBe(1);
  } finally { generalImageSessionSetup.clear(); }
});


it('undoes only the newer Ask Keep after an Engine Keep', async () => {
  const { generalImageSessionSetup } = await import('@/ui/automation/agentRun/generalImage/generalImageSessionSetup');
  const live = liveSessionFixture();
  act(() => live.publish(unboundView()));
  engineEntry.exposeKeep = true;
  act(() => {
    useEditorStore.setState({ document: createBlankDocument(9, 5, 'Product') });
    generalImageSessionSetup.set({ pairingAddress: 'pair', sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
  });
  try {
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
    fireEvent.change(box, { target: { value: 'Put it on a beach' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep engine test result' }));
    const engineLayers = useEditorStore.getState().document!.layers;
    const draft = await creativeAssignmentCheckedViewFixtureV1();
    vi.mocked(live.session.keep).mockImplementation(async review => {
      const historyCommand = commitAskTestLayer();
      live.publish({ ...draft, viewRevision: draft.viewRevision + 1, execution: 'idle', decision: null,
        publication: 'committed', publicationReview: null, displayedFrame: null, currentDraft: null,
        presentation: 'live-document', announcement: { id: 'native-kept', code: 'committed' } });
      return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    });
    act(() => live.publish(draft));
    fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep }));
    await waitFor(() => expect(useEditorStore.getState().document!.layers).toHaveLength(3));
    const composer = await screen.findByRole('textbox');
    fireEvent.change(composer, { target: { value: 'undo that' } });
    fireEvent.keyDown(composer, { key: 'Enter' });
    await waitFor(() => expect(useEditorStore.getState().document!.layers).toEqual(engineLayers));
  } finally { generalImageSessionSetup.clear(); }
});

describe('Stop, with the real coordinator behind Ask', () => {
  let closeTabs = () => undefined as void;
  afterEach(() => closeTabs());
  /** Each visit to a photo gets its own coordinator, as in the app; `hold` leaves a photo edit unfinished. */
  async function stopFixture() {
    const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
    const { createEmptyDocumentTab } = await import('@/lib/document/documentTabs');
    const hold = { render: false, evaluate: false, slow: false }, ended: (() => void)[] = [];
    const visits: { controller: CreativeAssignmentControllerV1; texts: string[]; keep: { settle: () => void } }[] = [];
    const base = sessionFixture().session;
    actions.createCreativePartnerSession.mockImplementation(async () => {
      const source = creativeAssignmentSourceFixtureV1(), texts: string[] = [];
      const held = (signal: AbortSignal) => new Promise<{ code: 'refused'; reason: 'cancelled' }>(resolve => {
        const end = () => resolve({ code: 'refused', reason: 'cancelled' });
        if (hold.slow) ended.push(end); else signal.addEventListener('abort', end); });
      const stages: CreativeAssignmentStagePortsV1 = {
        observe: async request => ({ code: 'observed', source: request.attempt.source }),
        interpret: async request => { texts.push(request.text); return interpretCreativeAssignmentLocallyV1(request); },
        propose: async request => {
          const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${request.attempt.attemptId}`,
            parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
          return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
        },
        render: async (request, signal) => {
          if (hold.render) return held(signal);
          const frame = { frameId: `frame-${request.draft.branchId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
            attempt: request.attempt, renderGeneration: 1, quality: 'exact' as const };
          return { code: 'draft-ready', draft: request.draft, frame, evidence: [{ evidenceId: `proof-${frame.frameId}`,
            binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId, renderGeneration: 1, quality: 'exact', contextManifestDigest: null },
            clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null }] };
        },
        evaluate: async (request, signal) => hold.evaluate ? held(signal)
          : { code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } },
        dismissPreview: vi.fn(), release: vi.fn(),
      };
      const controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source,
        graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null }, stages,
        coverage: { getSnapshot: () => creativeAssignmentViewFixtureV1().allowance, admit: () => ({ code: 'admitted' }), revoke: vi.fn(),
          continue: () => ({ code: 'covered' }), coversRequest: () => true } as Parameters<typeof createCreativeAssignmentCoordinatorV1>[0]['coverage'] });
      const { client, host } = controller;
      const visit = { controller, texts, keep: { settle: () => undefined as void } };
      const offerKeep = () => {
        const { displayedFrame: frame, currentDraft: draft, execution, publicationReview, publication } = client.getView();
        if (!frame || !draft || execution !== 'idle' || publicationReview || publication === 'committing') return;
        host.notify({ type: 'publication-review-prepared', review: { reviewId: `review-${frame.frameId}`, source, branchId: draft.branchId, graphDigest: draft.graphDigest,
          finalFrameId: frame.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 } });
      };
      client.subscribe(() => queueMicrotask(offerKeep));
      visits.push(visit);
      return { ...base, client, dispose: vi.fn(), keep: vi.fn(async (review: { reviewId: string; branchId: string }) => {
        const outcome = await new Promise<{ code: 'refused'; reason: 'cancelled'; reviewId: string }>(resolve => {
          visit.keep.settle = () => { resolve({ code: 'refused', reason: 'cancelled', reviewId: review.reviewId }); };
          host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
        });
        host.notify({ type: 'publication-settled', outcome });
        return outcome;
      }) };
    });
    const photos = ['A', 'B'].map(name => createBlankDocument(8, 8, name));
    useEditorStore.setState({ document: photos[0]! });
    useDocumentTabsStore.setState({ tabs: photos.map(document => ({ ...createEmptyDocumentTab(document.id), kind: 'document', session: { ...useEditorStore.getState().captureDocumentSession(), document } })) });
    closeTabs = () => useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    await waitFor(() => expect(visits.length).toBeGreaterThan(0));
    const latest = () => visits.at(-1)!, view = () => latest().controller.client.getView();
    const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
    const idle = () => waitFor(() => expect(view().execution).toBe('idle'));
    return { hold, ended, photos, latest, view, box, idle,
      ask: async (text: string) => {
        await act(async () => { fireEvent.change(box(), { target: { value: text } }); });
        await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });
      },
      press: async (name: string) => { const [control] = await screen.findAllByRole('button', { name }); await act(async () => { fireEvent.click(control!); }); },
      /** Leaves for another photo and comes back, which rebuilds this photo's draft from the remembered words. */
      revisit: async () => {
        const before = visits.length;
        await act(async () => { useEditorStore.setState({ document: photos[1]! }); });
        await waitFor(() => expect(visits.length).toBe(before + 1));
        await act(async () => { useEditorStore.setState({ document: photos[0]! }); });
        await waitFor(() => expect(visits.length).toBe(before + 2));
        await waitFor(() => expect(view().execution).toBe('idle'));
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
        return latest().texts;
      } };
  }
  const kinds = (f: Awaited<ReturnType<typeof stopFixture>>) => f.view().currentDraft?.graph.operations.map(operation => operation.kind).sort();

  it('remembers the earlier draft and the new words for the photo, not the stopped request', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    f.hold.render = true;
    await f.ask('add contrast');
    await waitFor(() => expect(f.view().execution).toBe('rendering'));
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    await waitFor(() => expect(f.view().execution).toBe('stopped'));
    f.hold.render = false;
    await f.ask('make it warmer'); await f.idle();
    expect(kinds(f)).toEqual(['exposure', 'temperature']);
    expect(await f.revisit()).toEqual(['brighten it', 'make it warmer']);
    expect(kinds(f)).toEqual(['exposure', 'temperature']);
  });

  it.each([['checking', true], ['rendering', false]])('remembers a request stopped while %s when its draft was on the photo: %s', async (stage, remembered) => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    f.hold[stage === 'checking' ? 'evaluate' : 'render'] = true;
    await f.ask('make it warmer');
    await waitFor(() => expect(f.view().execution).toBe(stage === 'checking' ? 'evaluating' : 'rendering'));
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    await waitFor(() => expect(f.view().execution).toBe('stopped'));
    f.hold.evaluate = f.hold.render = false;
    expect(await f.revisit()).toEqual(remembered ? ['brighten it', 'make it warmer'] : ['brighten it']);
  });

  it('remembers the stopped request again once Continue finishes it', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    f.hold.render = true;
    await f.ask('make it warmer');
    await waitFor(() => expect(f.view().execution).toBe('rendering'));
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    await waitFor(() => expect(f.view().execution).toBe('stopped'));
    f.hold.render = false;
    await f.press(ASK_COPY.resume); await f.idle();
    expect(await f.revisit()).toEqual(['brighten it', 'make it warmer']);
  });

  it('withdraws words typed while the stopped request was still ending, and Continue still remembers that request', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    f.hold.render = f.hold.slow = true;
    await f.ask('make it warmer');
    await waitFor(() => expect(f.view().execution).toBe('rendering'));
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    expect(f.view().execution).toBe('stopping');
    await f.ask('add contrast');
    expect(f.view().successor?.text).toBe('add contrast');
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    expect(f.box().value).toBe('add contrast');
    await act(async () => { for (const end of f.ended) end(); });
    await waitFor(() => expect(f.view().execution).toBe('stopped'));
    f.hold.render = f.hold.slow = false;
    await f.press(ASK_COPY.resume); await f.idle();
    expect(f.latest().texts).toEqual(['brighten it', 'make it warmer', 'make it warmer']);
    expect(await f.revisit()).toEqual(['brighten it', 'make it warmer']);
  });

  it('stops rebuilding a photo\'s draft on Stop, and does not start it again by itself', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    await f.ask('make it warmer'); await f.idle();
    await act(async () => { useEditorStore.setState({ document: f.photos[1]! }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    f.hold.render = true;
    await act(async () => { useEditorStore.setState({ document: f.photos[0]! }); });
    await waitFor(() => expect(f.view().execution).toBe('rendering'));
    await act(async () => { fireEvent.keyDown(f.box(), { key: 'Escape' }); });
    await waitFor(() => expect(f.view().execution).toBe('stopped'));
    expect(f.latest().texts).toEqual(['brighten it']);
    f.hold.render = false;
    await f.ask('add contrast'); await f.idle();
    expect(await f.revisit()).toEqual(['add contrast']);
  });

  it('sends nothing behind an Undo when Stop is pressed before the photo is ready again', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    let view: CreativeAssignmentViewV1 = checked;
    const listeners = new Set<() => void>();
    const fixture = sessionFixture();
    let ready!: () => void;
    actions.createCreativePartnerSession.mockResolvedValue({ ...fixture.session,
      client: { ...fixture.session.client, getView: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      refersToKeep: (text: string) => text === 'undo that',
      keep: vi.fn(async (review: { reviewId: string; branchId: string }) => {
        const historyCommand = commitAskTestLayer();
        view = { ...checked, viewRevision: checked.viewRevision + 1, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null,
          presentation: 'live-document', announcement: { id: 'kept', code: 'committed' } };
        for (const listener of [...listeners]) listener();
        return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
      }) });
    useEditorStore.setState({ document: createBlankDocument(12, 8, 'Photo') });
    render(<CreativePartnerWorkspaceHost active presentation="column" />);
    const keep = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keep); });
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    fixture.admitSource.mockClear();
    fixture.admitSource.mockImplementation(() => new Promise(resolve => { ready = () => resolve({ code: 'admitted' }); }));
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    await act(async () => { fireEvent.change(box, { target: { value: 'undo that and try cooler' } }); });
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    await waitFor(() => expect(fixture.admitSource).toHaveBeenCalledOnce(), { timeout: 2000 });
    // The words waiting on the photo are stopped from the send button's seat, not More Options.
    const stop = await screen.findByTestId('drive-ask-stop', undefined, { timeout: 2000 });
    await act(async () => { fireEvent.click(stop); });
    await act(async () => { ready(); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(fixture.dispatch.mock.calls.map(call => ((call as unknown[])[0] as { type: string }).type)).toEqual(['stop']);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toMatch(/cooler$/);
  });

  it('puts words that were waiting for a stopped Keep back in the box on the next Stop, and starts none of them', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    await waitFor(() => expect(f.view().actions.keep.enabled).toBe(true));
    await f.press(ASK_COPY.keep);
    await waitFor(() => expect(f.view().publication).toBe('committing'));
    await act(async () => { f.latest().controller.client.dispatch({ type: 'stop' }); });
    await f.ask('make it warmer');
    expect(f.view().successor?.text).toBe('make it warmer');
    await act(async () => { fireEvent.change(f.box(), { target: { value: 'and sharper' } }); });
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    expect(f.box().value).toBe('make it warmer\nand sharper');
    expect(screen.queryByText('make it warmer', { selector: '[data-ask-request] *' })).toBeNull();
    await act(async () => { f.latest().keep.settle(); });
    await f.idle();
    expect(f.latest().texts).toEqual(['brighten it']);
    expect(screen.queryByText(ASK_REFUSAL_COPY.cancelled)).toBeNull();
    expect(await f.revisit()).toEqual(['brighten it']);
  });

  it('cancels a part that was still to be marked for the stopped request', async () => {
    const f = await stopFixture();
    await f.ask('brighten it'); await f.idle();
    f.hold.render = true;
    await f.ask('add contrast');
    await waitFor(() => expect(f.view().execution).toBe('rendering'));
    act(() => { beginAskAreaPendingRequest({ key: 'request-9', text: 'add contrast', prompt: 'Mark the part', mode: 'area' } as never); });
    await f.press(ASK_LIVE_LINE_COPY.stopThisRequest);
    expect(getAskAreaRawState().pendingRequest).toBeNull();
  });
});

it('replies plainly and clears the composer when an uncompiled fragment is sent while a set is open', async () => {
  sessionFixture();
  const project = { id: 'set-fragment-project', name: 'Products', createdAt: 1, updatedAt: 1,
    documents: [1, 2].map(n => ({ id: `frag-${n}`, title: `Product ${n}`, width: 4000, height: 3000,
      layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-frag-${n}` } })) };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  render(<CreativePartnerWorkspaceHost active presentation="column" />);
  const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel }) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: 'remove the price tag' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await screen.findByTestId('set-draft');
  const beforeDraft = screen.getByTestId('set-draft').textContent;

  fireEvent.change(box, { target: { value: 'make it' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(document.querySelector('[data-ask-reply="true"]')?.textContent).toBe(ASK_SET_REVIEW_COPY.replySetNotUnderstood));
  expect(box.value).toBe('');
  expect(screen.getByTestId('set-draft').textContent).toBe(beforeDraft);
});
