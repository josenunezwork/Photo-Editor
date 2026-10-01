// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import type { AgentRunCoreV1 } from './agentRunCoreContext';
import { AgentRunCoreContext } from './agentRunCoreContext';
import {
  AgentRunIntakeRegion,
  type AgentRunIntakeRegionProps,
} from './AgentRunIntakeRegion';
import {
  AgentRunStreamRegion,
  type AgentRunStreamRegionProps,
} from './AgentRunStreamRegion';
import {
  AGENT_RUN_FAILURE_RETRY_COST_ID,
  AGENT_RUN_STREAM_COPY,
} from './agentRunStreamCopy';
import type { PreparedPreview } from '@/ui/automation/agentRun/workspace/types';

/*
 * OAS M4c (ADR 0088, root's decision 16) — exactly ONE element carries
 * `data-agent-run-primary-action` at every stage of every rung.
 *
 * The marker is the contract every browser spec's `primaryAgentAction`
 * locator reads, and it moves between the intake and the stream region: the
 * intake's seat carries it before a preview exists, the stream's control
 * carries it while a preview is rendered (or the renderer needs recovery).
 * Before M4 that was a property of the Prepare button alone; M4's Make It
 * seat carried the marker unconditionally, so a live task run had two. This
 * renders both regions together — the only place the count means anything —
 * across idle, working and terminal, under both paces, and counts one.
 *
 * The same stubs as `AgentRunIntakeRegion.test.tsx`: the composer, the brief
 * strip and the Look bridge are independently tested and immaterial here.
 */
vi.mock('./agentLookEntry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agentLookEntry')>()),
  defaultAgentLookSchedulerV1: () => (task: () => void) => { task(); return () => undefined; },
  scheduleAgentLookImportV1: (onResolved: (module: unknown) => void) => {
    queueMicrotask(() => { onResolved(null); });
    return { cancel: () => undefined };
  },
}));
vi.mock('../provider/browserProviderTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/automation/agentRun/provider/browserProviderTransport')>()),
  agentBrowserProviderTurnAvailable: () => true,
}));
vi.mock('../GoalComposer', () => ({
  GoalComposer: () => null,
  GoalComposerHelpers: () => null,
}));
vi.mock('../../agentBrief/AgentBriefAttachmentStrip', () => ({
  AgentBriefAttachmentStrip: () => null,
  AgentBriefAttachmentConsentDisclosure: () => null,
}));

const focus = {
  afterFrame: vi.fn(),
  bind: vi.fn(() => () => undefined),
  now: vi.fn(() => false),
  peek: vi.fn(() => null),
  resolve: vi.fn(() => 'no-target'),
} as unknown as AgentRunCoreV1['focus'];

type Stage = 'idle' | 'working' | 'terminal';
type Pace = 'dont-stop' | 'review';

const preview = {
  dataUrl: 'data:,',
  document: { id: 'doc-1' },
  generation: 1,
  input: { height: 16, sha256: 'a'.repeat(64), width: 16 },
  providerTransportKind: null,
  runSource: 'openai-browser',
} as unknown as PreparedPreview;

function core(stage: Stage): AgentRunCoreV1 {
  return {
    activeRunSource: 'openai-browser',
    controllerRef: { current: null },
    focus,
    pendingPlanReview: null,
    pendingProposalReview: null,
    rendererRecoveryRequired: false,
    runIdRef: { current: stage === 'idle' ? null : 'run-1' },
    spatialGoal: false,
    stage: stage === 'idle' ? 'idle' : stage === 'working' ? 'executing' : 'finished',
    statusCode: stage === 'idle' ? 'exact-preview-prepared' : 'agent-completed',
  };
}

const budget = { maxMutations: 4, maxTurns: 8, maxVisualObservations: 5 };

function continuationSeed(
  outcomeCode: AgentRunContinuationSeedV1['outcomeCode'],
): AgentRunContinuationSeedV1 {
  return Object.freeze({
    version: 'agent-run-continuation-v2' as const,
    goal: 'Continue improving the photo.',
    outcomeCode,
    summaryCodes: Object.freeze([Object.freeze({ code: 'observed', count: 1 })]),
    errorCodes: Object.freeze([]),
    mutationCount: 1,
    finalRevision: 4,
    mutationDigest: Object.freeze([Object.freeze({
      tool: 'gimpshop.manage_selection' as const,
      summaryCode: 'executed' as const,
      outcome: 'ok' as const,
    })]),
  });
}

function intakeProps(stage: Stage, pace: Pace): AgentRunIntakeRegionProps {
  const rendered = stage === 'idle' ? null : preview;
  return {
    activeRunBudget: budget,
    agentExportRequest: null,
    browserProviderArmed: true,
    browserProviderKeyListing: {
      listingStatus: 'listed',
      storedSources: ['openai-browser'],
    },
    canPrepare: stage === 'idle',
    canRun: false,
    candidateGenerating: false,
    candidateSession: null,
    clearSegmentHandoff: vi.fn(),
    companionReady: false,
    continuationActionAvailable: false,
    continuationSeed: null,
    continuationUnservedClauses: null,
    draftRunSource: 'openai-browser',
    generateCandidates: vi.fn(async () => undefined),
    goal: 'Warm this up.',
    goalLocked: stage === 'working',
    historyStore: undefined,
    localPlannerIntent: null,
    localPlannerNotice: null,
    now: () => 0,
    oneIntake: {
      admissionFailed: false,
      availability: {
        providerLabel: 'Configured model',
        sourceDocumentName: 'Portrait',
        unavailableReason: null,
      },
      canMakeIt: stage === 'idle',
      makeIt: vi.fn(),
      outputLine: 'Output line',
      pace,
      proofRule: pace === 'review' ? 'each-mutation' : 'task',
      regionMarked: false,
      run:
        stage === 'idle'
          ? { kind: 'idle' }
          : stage === 'working'
            ? { kind: 'working', operation: 'apply-look', stage: 'applying' }
            : { kind: 'terminal', outcome: 'created', outputAvailable: true },
      setPace: vi.fn(),
      startAnother: vi.fn(),
      stepsAdmitted: false,
      stop: vi.fn(),
      submitting: false,
    } as unknown as NonNullable<AgentRunIntakeRegionProps['oneIntake']>,
    outputRuntime: null,
    planPreviewConsentLive: false,
    prepareFromButton: vi.fn(),
    prepareReason: null,
    prepareTeachingVisible: false,
    providerSourceOffered: false,
    providerTransportKind: null,
    refreshStoredBrowserProviders: vi.fn(async () => undefined),
    renderedPreview: rendered,
    revokePlanPreviewConsent: vi.fn(),
    revokePreviewConsentGrants: vi.fn(),
    run: vi.fn(async () => undefined),
    runSourceChoice: 'openai-browser',
    runSourceLive: 'openai-browser',
    segmentPreviewConsentLive: false,
    segmentPreviewConsentRemaining: 0,
    setAgentExportRequest: vi.fn(),
    setBrowserProviderArmed: vi.fn(),
    setCandidateSession: vi.fn(),
    setCheckpointStatus: vi.fn(),
    setContinuationSeed: vi.fn(),
    setRunSourceChoice: vi.fn(),
    setStartersOpen: vi.fn(),
    setStatusCode: vi.fn(),
    starterRoute: null,
    startersOpen: false,
    storedBrowserProviders: ['openai-browser'],
    updateGoal: vi.fn(),
  };
}

function streamProps(stage: Stage): AgentRunStreamRegionProps {
  return {
    activeRunBudget: budget,
    availableContinuationSeed: null,
    availableSegmentHandoff: null,
    beforePreviewPartRef: { current: null },
    budgetMeterVisible: false,
    canPrepare: stage === 'idle',
    canRun: false,
    checkCompanion: vi.fn(async () => undefined),
    checkpointStatus: null,
    companionState: 'ready',
    consentGenerationRef: { current: null },
    consentProfileRef: { current: null },
    consented: false,
    diffHeatmapPartRef: { current: null },
    grantSegmentPreviewConsent: vi.fn(),
    latestTimeline: null,
    localAiCompanionEnabled: false,
    mutations: 0,
    pause: vi.fn(),
    pausePending: false,
    pendingReviewCropRectRef: { current: null },
    planConsentGenerationRef: { current: null },
    prepareFromButton: vi.fn(),
    previewAuthorityMatches: () => false,
    previewPendingRef: { current: false },
    previewTransferState: 'local-only',
    primaryActionLabel: 'Run',
    providerRecipientLabel: 'the configured model',
    readTelemetryElapsedMs: () => 0,
    renderedPreview: stage === 'idle' ? null : preview,
    renderedResultConversation: null,
    revokePlanPreviewConsent: vi.fn(),
    run: vi.fn(async () => undefined),
    segmentConsentGenerationRef: { current: null },
    segmentPreviewConsentLive: false,
    segmentPreviewConsentOfferAllowance: null,
    setConsented: vi.fn(),
    startContinuation: vi.fn(),
    stopOrClear: vi.fn(),
    stopRequestedRef: { current: false },
    streamStage: null,
    subscribeAgentSaysLive: () => () => undefined,
    telemetryLive: null,
  };
}

afterEach(cleanup);

describe('one primary-action marker at every stage (decision 16)', () => {
  const stages: readonly Stage[] = ['idle', 'working', 'terminal'];
  const paces: readonly Pace[] = ['dont-stop', 'review'];

  it.each(paces.flatMap((pace) => stages.map((stage) => [stage, pace] as const)))(
    'renders exactly one marker across intake and stream: %s under %s',
    (stage, pace) => {
      const { container } = render(
        <AgentRunCoreContext.Provider value={core(stage)}>
          <AgentRunIntakeRegion {...intakeProps(stage, pace)} />
          <AgentRunStreamRegion {...streamProps(stage)} />
        </AgentRunCoreContext.Provider>,
      );
      const markers = container.querySelectorAll('[data-agent-run-primary-action]');
      expect(markers.length).toBe(1);
      // Before a preview exists the intake's seat carries it; once a preview
      // is rendered the stream's control does — the seat yields, whichever
      // label the rung gave it.
      const inIntake = markers[0]!.closest('[data-agent-one-intake]') !== null
        || markers[0]!.textContent?.includes('Prepare Exact Preview') === true;
      expect(inIntake).toBe(stage === 'idle');
    },
  );

  it('yields the marker under renderer recovery too, exactly as the Prepare button did', () => {
    const { container } = render(
      <AgentRunCoreContext.Provider value={{ ...core('idle'), rendererRecoveryRequired: true }}>
        <AgentRunIntakeRegion {...intakeProps('idle', 'dont-stop')} />
        <AgentRunStreamRegion {...streamProps('idle')} />
      </AgentRunCoreContext.Provider>,
    );
    const markers = container.querySelectorAll('[data-agent-run-primary-action]');
    expect(markers.length).toBe(1);
    expect(markers[0]!.closest('[data-agent-one-intake]')).toBeNull();
  });

  it.each(['budget-exhausted', 'needs-user-input'] as const)(
    'shows only Continue as the forward action for a %s continuation',
    (outcomeCode) => {
      const { container } = render(
        <AgentRunCoreContext.Provider value={core('terminal')}>
          <AgentRunStreamRegion
            {...streamProps('terminal')}
            availableContinuationSeed={continuationSeed(outcomeCode)}
            primaryActionLabel="Ask Gemini For A Proposal"
          />
        </AgentRunCoreContext.Provider>,
      );
      expect(screen.getByRole('button', { name: 'Continue in a New Run' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Ask Gemini For A Proposal' })).toBeNull();
      expect(document.getElementById('agent-run-run-detail')).toBeNull();
      expect(screen.getByRole('button', { name: AGENT_RUN_STREAM_COPY.clearRunAndReceipts })).toBeTruthy();
      expect(container.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: 'Continue in a New Run' }).getAttribute(
          'data-agent-run-primary-action',
        ),
      ).toBe('true');
    },
  );

  it.each(['review', 'dont-stop'] as const)(
    'shows Continue as the only primary action for a %s eligible terminal with no preview',
    (pace) => {
      const { container } = render(
        <AgentRunCoreContext.Provider value={core('terminal')}>
          <AgentRunIntakeRegion
            {...intakeProps('terminal', pace)}
            canPrepare
            continuationActionAvailable
            continuationSeed={null}
            renderedPreview={null}
          />
          <AgentRunStreamRegion
            {...streamProps('terminal')}
            availableContinuationSeed={continuationSeed('budget-exhausted')}
            canPrepare
            renderedPreview={null}
          />
        </AgentRunCoreContext.Provider>,
      );
      expect(screen.queryByRole('button', { name: 'Make It' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Prepare Exact Preview/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Continue in a New Run' })).toBeTruthy();
      expect(container.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: 'Continue in a New Run' }).getAttribute(
          'data-agent-run-primary-action',
        ),
      ).toBe('true');
    },
  );

  it('discards a preview-only review through the existing clear handler and keeps the review heading above it', async () => {
    const user = userEvent.setup();
    const stopOrClear = vi.fn();
    const { container } = render(
      <AgentRunCoreContext.Provider value={{ ...core('terminal'), runIdRef: { current: null }, statusCode: 'exact-preview-prepared' }}>
        <AgentRunStreamRegion {...streamProps('terminal')} stopOrClear={stopOrClear} />
      </AgentRunCoreContext.Provider>,
    );
    expect(screen.getByRole('heading', { name: AGENT_RUN_STREAM_COPY.reviewRequired })).toBeTruthy();
    expect(container.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: AGENT_RUN_STREAM_COPY.discardPreview }));
    expect(stopOrClear).toHaveBeenCalledOnce();
    expect(screen.getByText(AGENT_RUN_STREAM_COPY.discardPreviewDetail)).toBeTruthy();
  });

  it('keeps failure actions in the standard row and prepares a fresh exact preview once', async () => {
    const user = userEvent.setup();
    const prepareFromButton = vi.fn();
    const stopOrClear = vi.fn();
    render(
      <AgentRunCoreContext.Provider value={{ ...core('terminal'), statusCode: 'timeout' }}>
        <AgentRunStreamRegion
          {...streamProps('terminal')}
          canPrepare
          prepareFromButton={prepareFromButton}
          primaryActionLabel="Review & Continue"
          renderedPreview={null}
          stopOrClear={stopOrClear}
        />
      </AgentRunCoreContext.Provider>,
    );
    const story = screen.getByTestId('agent-run-failure-story');
    expect(story.querySelectorAll('button')).toHaveLength(0);
    const prepare = screen.getByRole('button', { name: AGENT_RUN_STREAM_COPY.prepareNewExactPreview });
    expect(prepare.getAttribute('aria-describedby')).toBe(AGENT_RUN_FAILURE_RETRY_COST_ID);
    expect(document.getElementById(AGENT_RUN_FAILURE_RETRY_COST_ID)?.textContent).toContain('fresh exact preview');
    expect(document.getElementById('agent-run-run-detail')).toBeNull();
    await user.click(prepare);
    expect(prepareFromButton).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: AGENT_RUN_STREAM_COPY.clearRunAndReceipts }));
    expect(stopOrClear).toHaveBeenCalledOnce();
  });

  it('keeps a terminal failure to one Prepare, one Clear, and one primary marker across both regions', () => {
    const { container } = render(
      <AgentRunCoreContext.Provider value={{ ...core('terminal'), statusCode: 'timeout' }}>
        <AgentRunIntakeRegion
          {...intakeProps('terminal', 'review')}
          canPrepare
          oneIntake={undefined}
          renderedPreview={null}
        />
        <AgentRunStreamRegion
          {...streamProps('terminal')}
          canPrepare
          renderedPreview={null}
        />
      </AgentRunCoreContext.Provider>,
    );
    expect(screen.getAllByRole('button', { name: AGENT_RUN_STREAM_COPY.prepareNewExactPreview })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: AGENT_RUN_STREAM_COPY.clearRunAndReceipts })).toHaveLength(1);
    expect(container.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);
  });
});
