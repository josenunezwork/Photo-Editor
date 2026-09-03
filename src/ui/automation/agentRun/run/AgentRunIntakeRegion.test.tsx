// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunCoreV1 } from './agentRunCoreContext';
import { AgentRunCoreContext } from './agentRunCoreContext';
import {
  AgentRunIntakeRegion,
  type AgentRunIntakeRegionProps,
} from './AgentRunIntakeRegion';
import { AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY } from '@/ui/automation/agentRun/workspace/copy';

const providerKeyStore = vi.hoisted(() => ({
  forget: vi.fn(),
}));

vi.mock('@/lib/library/providerKeyStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/providerKeyStore')>()),
  forgetProviderKey: providerKeyStore.forget,
}));

vi.mock('../provider/browserProviderTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/automation/agentRun/provider/browserProviderTransport')>()),
  agentBrowserProviderTurnAvailable: () => true,
}));

// These two large, independently tested surfaces are immaterial to the provider
// control wiring under test. Keeping them inert also keeps this lane's pin on the
// one failure boundary it owns.
vi.mock('../GoalComposer', () => ({
  GoalComposer: () => null,
  GoalComposerHelpers: () => null,
}));
vi.mock('../../agentBrief/AgentBriefAttachmentStrip', () => ({
  AgentBriefAttachmentStrip: () => null,
}));

const focus = {
  afterFrame: vi.fn(),
  bind: vi.fn(() => () => undefined),
  now: vi.fn(() => false),
  peek: vi.fn(() => null),
  resolve: vi.fn(() => 'no-target'),
} as unknown as AgentRunCoreV1['focus'];

const core: AgentRunCoreV1 = {
  activeRunSource: 'openai-browser',
  controllerRef: { current: null },
  focus,
  pendingPlanReview: null,
  pendingProposalReview: null,
  rendererRecoveryRequired: false,
  runIdRef: { current: null },
  spatialGoal: false,
  stage: 'idle',
  statusCode: 'exact-preview-prepared',
};

function intakeProps(
  overrides: Partial<AgentRunIntakeRegionProps> = {},
): AgentRunIntakeRegionProps {
  return {
    activeRunBudget: {
      maxMutations: 4,
      maxTurns: 8,
      maxVisualObservations: 5,
    },
    agentExportRequest: null,
    browserProviderArmed: true,
    canPrepare: false,
    canRun: false,
    candidateGenerating: false,
    candidateSession: null,
    clearSegmentHandoff: vi.fn(),
    companionReady: false,
    continuationSeed: null,
    continuationUnservedClauses: null,
    draftRunSource: 'openai-browser',
    generateCandidates: vi.fn(async () => undefined),
    goal: '',
    goalLocked: false,
    historyStore: undefined,
    localPlannerIntent: null,
    localPlannerNotice: null,
    now: () => 0,
    outputRuntime: null,
    planModeArmed: false,
    planModeArmedRef: { current: false },
    planPreviewConsentLive: false,
    prepareFromButton: vi.fn(),
    prepareReason: null,
    prepareTeachingVisible: false,
    providerSourceOffered: false,
    providerTransportKind: null,
    refreshStoredBrowserProviders: vi.fn(async () => undefined),
    renderedPreview: null,
    revokePlanPreviewConsent: vi.fn(),
    revokePreviewConsentGrants: vi.fn(),
    run: vi.fn(async () => undefined),
    runSourceChoice: 'openai-browser',
    runSourceLive: 'openai-browser',
    runSourceReady: true,
    segmentPreviewConsentLive: false,
    segmentPreviewConsentRemaining: 0,
    setAgentExportRequest: vi.fn(),
    setBrowserProviderArmed: vi.fn(),
    setCandidateSession: vi.fn(),
    setCheckpointStatus: vi.fn(),
    setContinuationSeed: vi.fn(),
    setPlanModeArmed: vi.fn(),
    setRunSourceChoice: vi.fn(),
    setStartersOpen: vi.fn(),
    setStatusCode: vi.fn(),
    starterRoute: null,
    startersOpen: false,
    storedBrowserProviders: ['openai-browser'],
    updateGoal: vi.fn(),
    ...overrides,
  };
}

function renderIntake(props: AgentRunIntakeRegionProps) {
  return render(
    <AgentRunCoreContext.Provider value={core}>
      <AgentRunIntakeRegion {...props} />
    </AgentRunCoreContext.Provider>,
  );
}

afterEach(cleanup);

beforeEach(() => {
  providerKeyStore.forget.mockReset();
});

describe('Agent Run provider-key storage outcomes', () => {
  it('does not claim a failed Forget succeeded, then retires the failure after a confirmed retry', async () => {
    providerKeyStore.forget
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const setBrowserProviderArmed = vi.fn();
    const refreshStoredBrowserProviders = vi.fn(async () => undefined);
    const props = intakeProps({
      refreshStoredBrowserProviders,
      setBrowserProviderArmed,
    });
    renderIntake(props);

    const forget = screen.getByTestId(
      'agent-browser-provider-forget-openai-browser',
    );
    fireEvent.click(forget);

    await waitFor(() => expect(providerKeyStore.forget).toHaveBeenCalledOnce());
    expect(providerKeyStore.forget).toHaveBeenCalledWith('openai');
    expect(setBrowserProviderArmed).not.toHaveBeenCalled();
    expect(refreshStoredBrowserProviders).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY,
    );
    expect(
      (
        screen.getByTestId(
          'agent-browser-provider-arm-input',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      screen.getByTestId('agent-browser-provider-state-openai-browser')
        .textContent,
    ).toBe('Key stored');
    expect(
      screen.getByTestId('agent-browser-provider-forget-openai-browser'),
    ).toBeTruthy();

    fireEvent.click(forget);

    await waitFor(() => expect(providerKeyStore.forget).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(refreshStoredBrowserProviders).toHaveBeenCalledOnce(),
    );
    expect(setBrowserProviderArmed).toHaveBeenCalledOnce();
    expect(setBrowserProviderArmed).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
