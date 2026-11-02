// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderWithReviewedIntakePace, selectPlanIntakePace } from '@/test/agentRunIntakePace';

import {
  act,
  cleanup,
  fireEvent,
  
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_CAPABILITY_STARTERS_V1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import { AGENT_RUN_HISTORY_GOAL_ACTION_COPY } from './agentRunHistoryGoalCopy';
import { AGENT_OUTPUT_COPY_SOURCE_COPY } from './agentOutputWorkspaceCopy';
import type { AgentBrowserProviderBindingInputV1 } from '@/ui/automation/agentRun/provider/browserProviderTransport';
import { detachWireArrays } from '@/test/agentWireFixture';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_DISPATCH_CANCELLED,
  AGENT_RUN_DISPATCH_MIN_INTERVAL_MS,
  AGENT_RUN_OPERATIONAL_BUDGET,
  waitForAgentRunDispatchSlot,
} from '@/lib/automation/agent/agentRunBudget';
import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import {
  createDefaultAgentOperationPolicyV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  type AgentOperationPolicyStateV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import { AGENT_OPERATION_POLICY_STORAGE_KEY } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import { buildAgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { createAgentRunTelemetry } from '@/lib/automation/agent/run/agentRunTelemetry';
import {
  agentBrowserProviderGrantIsCurrentV1,
  agentBrowserProviderGrantRemainingV1,
} from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import { createBlankDocument, type Document } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  editorCoachKeylessSessionRetainedV1,
  publishEditorCoachKeylessSessionV1,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import {
  AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
  AGENT_OUTCOME_FAIL_LABEL_COPY,
  AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY,
  AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY,
  AGENT_PROPOSAL_PREVIEW_ALT_COPY,
  CHECKPOINT_STATUS_COPY,
  OPERATOR_FEEDBACK_COPY,
  STATUS_COPY,
  agentRunProposalFeedbackDetailSentenceV1,
  agentRunProviderConsentDetailSentenceV1,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';

const capabilityExplorerLabel = `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities`;
const capabilityExplorerName = new RegExp(`^${capabilityExplorerLabel}(?:[.:]|$)`, 'u');

const companion = vi.hoisted(() => {
  class Failure extends Error {
    constructor(readonly code: string) {
      super(code);
      this.name = 'AgentCompanionFailureError';
    }
  }
  return {
    Failure,
    getStatus: vi.fn(),
    requestTurn: vi.fn(),
  };
});
const localExecution = vi.hoisted(() => ({ execute: vi.fn() }));
const previewCoordinator = vi.hoisted(() => ({ create: vi.fn() }));
const providerTurn = vi.hoisted(() => ({
  planDeclarationFits: vi.fn(() => true),
}));
const browserProvider = vi.hoisted(() => ({
  available: vi.fn(() => false),
  keyStored: vi.fn((_provider: 'gemini' | 'openai') => Promise.resolve(false)),
  resolve: vi.fn(),
}));
const providerKeyListing = vi.hoisted(() => ({
  read: vi.fn(),
}));

vi.mock('@/lib/automation/agent/agentProviderDeclarationBudget', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/agent/agentProviderDeclarationBudget')
  >()),
  agentProviderTurnPlanDeclarationFitsV1: providerTurn.planDeclarationFits,
}));

vi.mock('./provider/browserProviderTransport', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/ui/automation/agentRun/provider/browserProviderTransport')
  >()),
  agentBrowserProviderTurnAvailable: browserProvider.available,
  browserProviderKeyStoredV1: browserProvider.keyStored,
  resolveAgentBrowserProviderTransportV1: browserProvider.resolve,
}));

vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/agentBrowserProviderTurn')
  >()),
  agentBrowserProviderTurnAvailable: browserProvider.available,
}));

vi.mock('@/lib/library/providerKeyStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/providerKeyStore')>()),
  readStoredProviderListing: providerKeyListing.read,
}));

vi.mock('@/lib/automation/provider/agentCompanion', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/agentCompanion')
  >()),
  getAgentCompanionStatus: companion.getStatus,
  requestAgentCompanionTurn: companion.requestTurn,
  AgentCompanionFailureError: companion.Failure,
  isAgentCompanionFailureError: (error: unknown) =>
    error instanceof companion.Failure,
}));

vi.mock('@/lib/automation/agent/local/agentLocalToolExecution', () => ({
  executeAgentLocalToolV1: localExecution.execute,
}));

// The coordinator itself is exhaustively covered by its own suite; here we
// verify only the workspace wiring (requests, teardown, and the swap flow).
vi.mock('@/automationRuntime/proposalPreviewCoordinator', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/automationRuntime/proposalPreviewCoordinator')
  >()),
  createProposalPreviewCoordinator: previewCoordinator.create,
}));

vi.mock('@/lib/automation/core/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/automation/core/index')>()),
  sha256Blob: vi
    .fn()
    .mockResolvedValue(
      '8528211eaeb93d00621370ff4a5cd90e0e64b3af40c544b7de293fa8cd4c3fb6',
    ),
}));

import { AgentRunWorkspace } from './AgentRunWorkspace';

type Deferred<T> = {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => resolvePromise?.(value),
  };
}

function currentStatus(): AutomationEditorStatus {
  const state = useEditorStore.getState();
  return automationEditorStatus({
    activeTool: state.activeTool,
    backgroundColor: state.backgroundColor,
    builtInRecipeCount: 0,
    compareEffectsEnabled: state.compareEffectsEnabled,
    compareEffectsPeek: state.compareEffectsPeek,
    compareEffectsSplit: state.compareEffectsSplit,
    customRecipeCount: 0,
    dirty: state.dirty,
    document: state.document,
    experienceMode: state.experienceMode,
    foregroundColor: state.foregroundColor,
    history: state.history,
    savedProjectName: state.savedProjectName,
    showGuides: state.showGuides,
    snapToGuides: state.snapToGuides,
    viewport: state.viewport,
  });
}

function responseFor(
  request: {
    readonly observation: { readonly observationDigest: string };
    readonly runId: string;
    readonly turn: number;
  },
  proposal: unknown,
  extra: Record<string, unknown> = {},
) {
  return {
    actionDigest: 'a'.repeat(64),
    actionId: `action-${request.turn}`,
    basedOnObservationDigest: request.observation.observationDigest,
    model: 'gemini-3.6-flash',
    profile: 'interactive-s',
    proposal: detachWireArrays(proposal),
    runId: request.runId,
    turn: request.turn,
    version: 'agent-run-v1',
    ...extra,
  };
}

const LAYER_OPACITY_PROPOSAL = {
  args: { layer: 'layer-1', opacityBps: 5000 },
  kind: 'tool-call',
  tool: 'gimpshop.set_layer_properties',
} as const;

/**
 * Executes a mocked checked commit exactly like a local executor: publish the
 * successor document and its undoable command, identify the successor to the
 * workspace, then return the typed committed receipt.
 */
type MockedLocalExecutionInput = {
  readonly onCheckedDocumentSuccessor: (successor: Document) => void;
  readonly tool: string;
};

async function commitMockedMutation(
  input: MockedLocalExecutionInput,
  rendererAvailable: boolean,
) {
  const state = useEditorStore.getState();
  const document = state.document as Document;
  const successor = { ...document, revision: document.revision + 1 };
  const command = {
    label: 'Agent edit',
    do: () => {
      useEditorStore.setState({ document: successor });
    },
    undo: () => {
      useEditorStore.setState({ document });
    },
  };
  useEditorStore.setState({
    document: successor,
    history: {
      ...state.history,
      undoStack: [...state.history.undoStack, command],
      redoStack: [],
    },
  });
  input.onCheckedDocumentSuccessor(successor);
  return {
    checkpoint: {},
    kind: 'committed' as const,
    priorCheckpointConsumed: false,
    rendererAvailable,
    revisionAfter: successor.revision,
    revisionBefore: document.revision,
  };
}

function installCommittedExecution(rendererAvailable = true) {
  localExecution.execute.mockImplementation(
    (input: MockedLocalExecutionInput) =>
      commitMockedMutation(input, rendererAvailable),
  );
}

function installCommittedExecutionWithReads(rendererAvailable = true) {
  localExecution.execute.mockImplementation(
    (input: MockedLocalExecutionInput) =>
      input.tool === 'gimpshop.inspect_image'
        ? Promise.resolve({
            kind: 'read' as const,
            revision: useEditorStore.getState().document?.revision ?? 0,
          })
        : commitMockedMutation(input, rendererAvailable),
  );
}

const EXPECTATION_LUMINANCE_INCREASE = JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [
    { metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 500] },
  ],
});

type InspectingCanvasActions = CanvasActions & {
  inspectImage: ReturnType<typeof vi.fn>;
};

/** Numeric-only inspection stub: before p50=1000, later reads p50=afterP50. */
function inspectingCanvasActions(afterP50: number): InspectingCanvasActions {
  const actions = canvasActions() as CanvasActions & {
    inspectImage: ReturnType<typeof vi.fn>;
  };
  let reads = 0;
  actions.inspectImage = vi.fn(async () => {
    reads += 1;
    return {
      digest: 'b'.repeat(64),
      metrics: {
        'luminance-percentiles': {
          p01: 100,
          p50: reads === 1 ? 1000 : afterP50,
          p99: 9000,
        },
      },
      sampleCount: 4096,
      scope: 'document' as const,
      version: 'agent-image-inspection-v1' as const,
    };
  });
  return actions;
}

/**
 * Drives one full immediate-review mutation segment: goal, preview, consent,
 * dispatch, Approve, checked commit, and the Applied — Review Result pause.
 */
async function runOneReviewedMutation(
  user: ReturnType<typeof userEvent.setup>,
) {
  await prepareAndApprove(user);
  await user.click(
    screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
  );
  await user.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
  const reviewHeading = await screen.findByRole('heading', {
    name: 'Applied — Review Result',
  });
  expect(reviewHeading.className).toContain('focus-ring');
}

/**
 * Grants the Layer Properties session allowlist class through the dial's
 * two-step gesture, then selects Review At Milestones.
 */
async function grantLayerPropertiesAndSelectMilestones(
  user: ReturnType<typeof userEvent.setup>,
) {
  await user.click(screen.getByText('Run Settings & Privacy'));
  await user.click(
    screen.getByRole('button', {
      name: 'Allow Layer Properties until milestone review',
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm allow Layer Properties' }),
  );
  const milestoneRadio = (await screen.findByRole('radio', {
    name: /Review At Milestones/,
  })) as HTMLInputElement;
  await waitFor(() => expect(milestoneRadio.disabled).toBe(false));
  await user.click(milestoneRadio);
  await waitFor(() => expect(milestoneRadio.checked).toBe(true));
}

/** Re-consents the next segment and continues the paused run. */
async function consentAndContinue(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
    const prepare = screen.getByRole('button', {
      name: /Prepare Exact Preview|Refresh Exact Preview/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
  }
  const consent = (await screen.findByTestId(
    'agent-run-interactive-s-consent',
  )) as HTMLInputElement;
  if (!consent.checked) await user.click(consent);
  const run = screen.getByRole('button', {
    name: /Review & Continue/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(run.disabled).toBe(false));
  await user.click(run);
}

function CanvasHarness({
  actions,
  children,
}: {
  readonly actions: CanvasActions;
  readonly children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
const PNG_BYTES = Uint8Array.from(
  atob(PNG_DATA_URL.slice('data:image/png;base64,'.length)),
  (character) => character.charCodeAt(0),
);

function canvasActions(): CanvasActions {
  return {
    renderPrecision: 'uint8',
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    })),
    withRevertedDocumentState: vi.fn(
      async (run: (lease: unknown) => Promise<unknown>) => run({}),
    ),
  } as unknown as CanvasActions;
}

/** Canvas actions whose visual checkpoint diff produces a heatmap raster. */
function diffImageCanvasActions() {
  const actions = canvasActions() as CanvasActions & {
    checkpointDiffImage: ReturnType<typeof vi.fn>;
    presentTransientCanvasMarks: ReturnType<typeof vi.fn>;
  };
  // CR6b: the marks port is present on every seat, so a seat that must not
  // draw marks has to be REFUSING to call it rather than merely unable to.
  actions.presentTransientCanvasMarks = vi.fn(() => ({ code: 'presented', leaseToken: 'lease-1' }) as never);
  actions.checkpointDiffImage = vi.fn(
    async (request: { readonly mode: 'capture' | 'diff'; readonly hotspots?: boolean }) =>
      request.mode === 'capture'
        ? null
        : ({
            version: 'agent-checkpoint-diff-image-v1',
            width: 1,
            height: 1,
            totalPixelCount: 1,
            changedPixelCount: 1,
            changedPixelCoverageBp: 10_000,
            maxChannelDelta: 128,
            maskPngDataUrl: 'data:image/png;base64,mask',
            maskPngByteLength: 4,
            heatmapPngDataUrl: 'data:image/png;base64,heat',
            heatmapPngByteLength: 4,
            // CR6b: faithful to the shipped host — components exist only when
            // the caller asked for them, so a seat that must draw no marks
            // fails this fixture by ASKING, not by drawing.
            hotspots: request.hotspots
              ? [{
                  version: 'agent-checkpoint-diff-hotspot-v1',
                  rank: 1,
                  sampleBounds: { x: 0, y: 0, width: 1, height: 1 },
                  documentBounds: { x: 0, y: 0, width: 8, height: 8 },
                  anchor: { x: 4, y: 4 },
                  areaPixels: 1,
                  coverageBp: 10_000,
                  meanMagnitudeBp: 5_000,
                  peakMagnitudeBp: 5_000,
                  luminanceDeltaBp: 600,
                  redGreenDeltaBp: null,
                  blueGreenDeltaBp: null,
                  executionAuthority: 'none',
                }]
              : [],
          } as never),
  );
  return actions;
}

function installDocument(): Document {
  const document = createBlankDocument(32, 32, 'Mounted Agent Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(
  actions = canvasActions(),
  props: {
    readonly now?: () => number;
    readonly historyStore?: Parameters<
      typeof AgentRunWorkspace
    >[0]['historyStore'];
    readonly outcomeMemory?: Parameters<typeof AgentRunWorkspace>[0]['outcomeMemory'];
  } = {},
) {
  return renderWithReviewedIntakePace(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={actions}>
          <AgentRunWorkspace executionAvailable {...props} />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

/** Deterministic in-memory preview coordinator double with a dispose spy. */
function fakePreviewCoordinator(overrides: Record<string, unknown> = {}) {
  return {
    requestPreview: vi.fn(async () => ({
      code: 'previewed' as const,
      committed: false as const,
      family: 'set-layer-properties' as const,
      preview: {
        bytes: PNG_BYTES,
        byteLength: PNG_BYTES.length,
        height: 1,
        mimeType: 'image/png' as const,
        width: 1,
      },
      sourceRevision: 0,
    })),
    requestStrengthVariantPreviews: vi.fn(async () => ({
      code: 'no-scalable-delta' as const,
    })),
    selectStrengthVariant: vi.fn(
      (_comparison: unknown, variant: unknown) => ({
        code: 'selected' as const,
        variant,
      }),
    ),
    discardStrengthVariants: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  };
}

function strengthVariantEntry(
  scalePercent: 50 | 100 | 150,
  opacityBps: number,
  fingerprint: string,
) {
  const proposal = { layer: 'layer-1', opacityBps };
  return {
    scalePercent,
    family: 'set-layer-properties' as const,
    fingerprint,
    exactValues: [
      {
        parameter: 'opacityBps',
        label: 'Opacity',
        value: opacityBps / 100,
        suffix: '%',
      },
    ],
    proposal,
    request: {
      family: 'set-layer-properties' as const,
      layerBinding: { documentId: 'test', handle: 'layer-1', revision: 0 },
      proposal,
    },
    committed: false as const,
    preview: {
      bytes: PNG_BYTES,
      byteLength: PNG_BYTES.length,
      height: 1,
      mimeType: 'image/png' as const,
      width: 1,
    },
    sourceRevision: 0,
  };
}

async function prepareAndApprove(
  user: ReturnType<typeof userEvent.setup>,
  goal = 'Set the active layer opacity to 50%.',
) {
  const goalInput = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
  goalInput.focus();
  await user.paste(goal);
  expect(goalInput.value).toBe(goal);
  const prepare = screen.getByRole('button', {
    name: 'Prepare Exact Preview',
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
}

async function runBrowserProviderToTerminal(
  user: ReturnType<typeof userEvent.setup>,
  terminal: 'finished' | 'stopped',
): Promise<HTMLInputElement> {
  browserProvider.available.mockReturnValue(true);
  browserProvider.keyStored.mockImplementation((provider) =>
    Promise.resolve(provider === 'openai'),
  );
  providerKeyListing.read.mockResolvedValue({
    status: 'listed',
    providers: ['openai'],
  });
  const requestTurn =
    terminal === 'finished'
      ? vi.fn((request: Parameters<typeof responseFor>[0]) =>
          Promise.resolve(
            responseFor(request, {
              kind: 'finish',
              outcomeCode: 'no-safe-action',
            }),
          ),
        )
      : vi.fn(() => Promise.reject(new companion.Failure('rate-limited')));
  browserProvider.resolve.mockResolvedValue({
    model: 'browser-test-model',
    provider: 'openai',
    remainingTurns: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
    requestTurn,
  });
  installDocument();
  renderWorkspace();

  await user.click(
    await screen.findByTestId('agent-run-source-openai-browser'),
  );
  // The direct source is selected before its separate spending acknowledgement.
  // Both display surfaces receive the active source projection, so neither can
  // rewrite its null provider variant as the unrelated local planner.
  expect(
    screen.getByLabelText('OpenAI (your API key) selected for a reviewed request')
      .textContent,
  ).toBe('OpenAI (your API key)');
  const settings = screen.getByTestId('agent-run-settings');
  expect(settings.querySelector('summary')?.textContent).toContain(
    'OpenAI (your API key)',
  );
  expect(settings.textContent).not.toContain('Local planner is deterministic and on-device');
  await user.click(settings.querySelector('summary')!);
  expect(settings.textContent).toContain('OpenAI (your API key) Transfer Details');
  expect(settings.textContent).toContain('The request goes directly from this browser');
  const arm = (await screen.findByTestId(
    'agent-browser-provider-arm-input',
  )) as HTMLInputElement;
  await user.click(arm);
  expect(arm.checked).toBe(true);
  await prepareAndApprove(user, 'Inspect the overall image contrast.');
  await user.click(
    screen.getByRole('button', { name: /Ask OpenAI For A Proposal/i }),
  );

  await waitFor(() => expect(requestTurn).toHaveBeenCalledOnce());
  if (terminal === 'finished') {
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
  }
  await waitFor(() =>
    expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe(terminal),
  );
  return arm;
}

describe('Agent Run operational authority', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    providerTurn.planDeclarationFits.mockReset();
    providerTurn.planDeclarationFits.mockReturnValue(true);
    browserProvider.available.mockReset();
    browserProvider.available.mockReturnValue(false);
    browserProvider.keyStored.mockReset();
    browserProvider.keyStored.mockResolvedValue(false);
    providerKeyListing.read.mockReset();
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: [] });
    browserProvider.resolve.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it('uses the frozen protocol limits', () => {
    expect(AGENT_RUN_OPERATIONAL_BUDGET).toEqual({
      maxTurns: 20,
      maxMutations: 4,
      maxVisualObservations: 12,
    });
    expect(Object.isFrozen(AGENT_RUN_OPERATIONAL_BUDGET)).toBe(true);
  });

  it('paces dispatches by 1050ms and clears the timer on abort', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const pending = waitForAgentRunDispatchSlot(
        10_000,
        controller.signal,
        () => 10_000,
      );
      await vi.advanceTimersByTimeAsync(AGENT_RUN_DISPATCH_MIN_INTERVAL_MS - 1);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBeUndefined();

      const aborted = waitForAgentRunDispatchSlot(
        10_000,
        controller.signal,
        () => 10_000,
      );
      controller.abort();
      await expect(aborted).rejects.toThrow(AGENT_RUN_DISPATCH_CANCELLED);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('mounts a visible, disabled Agent Run shell without a document', async () => {
    renderWorkspace();
    expect(
      await screen.findAllByRole('region', { name: 'Interactive Agent Run' }),
    ).toHaveLength(1);
    expect(
      (
        screen.getByRole('button', {
          name: /Prepare Exact Preview/i,
        }) as HTMLButtonElement
    ).disabled,
    ).toBe(true);
  });

  it('keeps an explicitly selected Gemini source checking during its initial companion probe', async () => {
    const probe = deferred<{ readonly ready: boolean }>();
    companion.getStatus.mockReturnValue(probe.promise);
    installDocument();
    renderWorkspace();

    const user = userEvent.setup();
    await user.click(await screen.findByTestId('agent-run-source-gemini'));

    expect(screen.getByLabelText('Checking Gemini companion').textContent).toBe('Checking…');
    expect(screen.queryByText('Gemini Offline')).toBeNull();
  });

  it('keeps a strictly local recovery preview available when the locked provider disconnects', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution(false);
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const actions = canvasActions();
    renderWorkspace(actions);

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());

    const recovery = await screen.findByRole('button', {
      name: 'Prepare Recovery Preview',
    });
    expect((recovery as HTMLButtonElement).disabled).toBe(false);

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    companion.getStatus.mockResolvedValue({ ready: false });
    await user.click(
      within(settings).getByRole('button', { name: 'Recheck Connection' }),
    );

    await screen.findByText('Gemini Offline');
    expect((recovery as HTMLButtonElement).disabled).toBe(false);
    const capturesBeforeRecovery = vi.mocked(actions.snapshotComposite).mock
      .calls.length;
    await user.click(recovery);
    await waitFor(() =>
      expect(vi.mocked(actions.snapshotComposite)).toHaveBeenCalledTimes(
        capturesBeforeRecovery + 1,
      ),
    );
    expect(
      await screen.findByRole('img', {
        name: 'Exact reviewed Agent Run preview',
      }),
    ).toBeTruthy();
    expect(
      (
        await screen.findByTestId('agent-run-interactive-s-consent')
      ) as HTMLInputElement,
    ).toHaveProperty('checked', false);
    expect(
      (
        screen.getByRole('button', { name: 'Review & Continue' }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  });

  it('carries an armed Plan Mode gesture from the workspace into the companion turn', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          kind: 'finish',
          outcomeCode: 'no-safe-action',
        }),
      ),
    );
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(user);
    expect(screen.getByTestId('agent-run-consent-parts').textContent).toBe(
      'This review sends the current image to the provider.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    expect(companion.requestTurn.mock.calls[0]?.[1]).toMatchObject({
      planArmed: true,
    });
    expect(
      screen.queryByRole('region', { name: 'Exact proposal review details' }),
    ).toBeNull();
    const wayfinder = await screen.findByRole('button', {
      name: 'Go to Proposal Review ↓',
    });
    await user.click(wayfinder);
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Decide' }),
    );
  });

  it('reports a provider plan declaration cap once across a multi-turn run', async () => {
    const user = userEvent.setup();
    providerTurn.planDeclarationFits.mockReturnValue(false);
    installDocument();
    installCommittedExecutionWithReads();
    companion.requestTurn
      .mockImplementationOnce((request) =>
        Promise.resolve(
          responseFor(request, {
            args: { metrics: ['contrast'], scope: 'document' },
            kind: 'tool-call',
            tool: 'gimpshop.inspect_image',
          }),
        ),
      )
      .mockImplementationOnce((request) =>
        Promise.resolve(
          responseFor(request, {
            kind: 'finish',
            outcomeCode: 'no-safe-action',
          }),
        ),
      );
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(user, 'Inspect the overall image contrast.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2));
    const timeline = await screen.findByTestId('agent-run-timeline-disclosure');
    const capMessages = within(timeline).getAllByText(
      /Plan Mode is unavailable for this build/i,
    );
    expect(capMessages).toHaveLength(1);
    const capReceipt = capMessages[0]?.closest('li');
    expect(capReceipt).not.toBeNull();
    expect(
      within(capReceipt as HTMLLIElement).getByText('Plan Mode Unavailable'),
    ).toBeTruthy();
    expect(
      within(capReceipt as HTMLLIElement).queryByText('Stopped Safely'),
    ).toBeNull();
  });

  it('does not report the provider plan declaration cap when Plan Mode is off', async () => {
    const user = userEvent.setup();
    providerTurn.planDeclarationFits.mockReturnValue(false);
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          kind: 'finish',
          outcomeCode: 'no-safe-action',
        }),
      ),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    expect(providerTurn.planDeclarationFits).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/Plan Mode is unavailable for this build/i),
    ).toBeNull();
  });

  it('requires a fresh browser-provider arming gesture after a run finishes', async () => {
    const user = userEvent.setup();
    const arm = await runBrowserProviderToTerminal(user, 'finished');
    await waitFor(() => expect(arm.checked).toBe(false));
  });

  it('requires a fresh browser-provider arming gesture after a rate-limited run stops', async () => {
    const user = userEvent.setup();
    const arm = await runBrowserProviderToTerminal(user, 'stopped');

    expect(
      document
        .querySelector('[data-agent-run-status-code]')
        ?.getAttribute('data-agent-run-status-code'),
    ).toBe('rate-limited');
    await waitFor(() => expect(arm.checked).toBe(false));
  });

  it('revokes a deferred browser-provider grant before main Stop settles the run', async () => {
    const user = userEvent.setup();
    const response = deferred<ReturnType<typeof responseFor>>();
    let binding: AgentBrowserProviderBindingInputV1 | null = null;
    let requestSignal: AbortSignal | undefined;
    let outgoing: Parameters<typeof responseFor>[0] | null = null;
    const requestTurn = vi.fn((request: Parameters<typeof responseFor>[0], options: { readonly signal?: AbortSignal }) => {
      outgoing = request;
      requestSignal = options.signal;
      return response.promise;
    });
    browserProvider.available.mockReturnValue(true);
    browserProvider.keyStored.mockResolvedValue(true);
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: ['openai', 'gemini'] });
    browserProvider.resolve.mockImplementation(async (input) => {
      binding = input;
      return {
        model: 'browser-test-model',
        provider: 'openai' as const,
        remainingTurns: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
        requestTurn,
      };
    });
    installDocument();
    renderWorkspace();

    await user.click(await screen.findByTestId('agent-run-source-openai-browser'));
    const arm = await screen.findByTestId('agent-browser-provider-arm-input') as HTMLInputElement;
    await user.click(arm);
    await prepareAndApprove(user, 'Inspect the overall image contrast.');
    await user.click(screen.getByRole('button', { name: /Ask OpenAI For A Proposal/i }));
    await waitFor(() => expect(requestTurn).toHaveBeenCalledOnce());

    expect(binding).not.toBeNull();
    const captured = binding!;
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(true);
    expect(agentBrowserProviderGrantRemainingV1(captured.grant)).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Stop' }));

    expect(requestSignal?.aborted).toBe(true);
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(false);
    expect(agentBrowserProviderGrantRemainingV1(captured.grant)).toBe(0);
    expect(requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
    await waitFor(() => expect(arm.checked).toBe(false));
    await act(async () => {
      response.resolve(responseFor(outgoing!, LAYER_OPACITY_PROPOSAL));
      await response.promise;
    });
    const prepare = screen.getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/ }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    expect((await screen.findByTestId('agent-run-interactive-s-consent')) as HTMLInputElement).toHaveProperty('checked', false);
    expect(arm.checked).toBe(false);
    expect(requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('revokes a browser-provider grant from the proposal card Stop callback', async () => {
    const user = userEvent.setup();
    let binding: AgentBrowserProviderBindingInputV1 | null = null;
    let requestSignal: AbortSignal | undefined;
    const requestTurn = vi.fn((request: Parameters<typeof responseFor>[0], options: { readonly signal?: AbortSignal }) => {
      requestSignal = options.signal;
      return Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL));
    });
    browserProvider.available.mockReturnValue(true);
    browserProvider.keyStored.mockResolvedValue(true);
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: ['openai', 'gemini'] });
    browserProvider.resolve.mockImplementation(async (input) => {
      binding = input;
      return {
        model: 'browser-test-model',
        provider: 'openai' as const,
        remainingTurns: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
        requestTurn,
      };
    });
    installDocument();
    renderWorkspace();

    await user.click(await screen.findByTestId('agent-run-source-openai-browser'));
    const arm = await screen.findByTestId('agent-browser-provider-arm-input') as HTMLInputElement;
    await user.click(arm);
    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(screen.getByRole('button', { name: /Ask OpenAI For A Proposal/i }));
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(binding).not.toBeNull();
    const captured = binding!;
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(true);
    const proposalControls = approve.parentElement;
    expect(proposalControls).not.toBeNull();
    await user.click(within(proposalControls!).getByRole('button', { name: 'Stop' }));

    expect(requestSignal?.aborted).toBe(true);
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(false);
    expect(agentBrowserProviderGrantRemainingV1(captured.grant)).toBe(0);
    expect(requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
    await waitFor(() => expect(arm.checked).toBe(false));
    const prepare = screen.getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/ }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    expect((await screen.findByTestId('agent-run-interactive-s-consent')) as HTMLInputElement).toHaveProperty('checked', false);
    expect(arm.checked).toBe(false);
    expect(requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('keeps the goal and current next action ahead of collapsed safety settings', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const workspace = await screen.findByRole('region', {
      name: 'Interactive Agent Run',
    });
    const goal = within(workspace).getByRole('textbox', {
      name: 'Agent Run goal',
    });
    const prepare = within(workspace).getByRole('button', {
      name: 'Prepare Exact Preview',
    });
    const settings = within(workspace).getByTestId(
      'agent-run-settings',
    ) as HTMLDetailsElement;

    expect(
      goal.compareDocumentPosition(prepare) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      prepare.compareDocumentPosition(settings) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(settings.open).toBe(false);
    expect(within(settings).getByText('Session Review Policy')).toBeTruthy();
    expect(
      workspace.querySelectorAll('[data-agent-run-primary-action]'),
    ).toHaveLength(1);
    expect(within(workspace).getByText(capabilityExplorerLabel)).toBeTruthy();
    expect(
      within(workspace).getByText(`${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready · ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`),
    ).toBeTruthy();
    expect(
      within(workspace).queryByRole('button', {
        name: 'Ask Gemini For A Proposal',
      }),
    ).toBeNull();
    expect(
      within(workspace).queryByRole('button', { name: 'Pause' }),
    ).toBeNull();

    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.open).toBe(true);
  });

  it('drafts a ready capability example without preview, provider, or mutation authority', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const workspace = await screen.findByRole('region', {
      name: 'Interactive Agent Run',
    });
    await user.click(
      within(workspace).getByRole('button', {
        name: capabilityExplorerName,
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Browse Agent Capabilities',
    });
    await user.click(
      within(dialog).getByRole('button', { name: `All Capabilities (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total})` }),
    );
    await user.type(
      within(dialog).getByRole('searchbox', {
        name: 'Search agent capabilities',
      }),
      'text creation',
    );
    const card = dialog.querySelector(
      '[data-agent-capability="text-creation"]',
    );
    expect(card).not.toBeNull();
    await user.click(
      within(card as HTMLElement).getByRole('button', { name: /^Use Example /u }),
    );

    const goal = within(workspace).getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(goal));
    expect(goal.value).toBe(
      'Add a text layer “Fresh” in white at font size 48.',
    );
    expect(
      screen.queryByRole('dialog', { name: 'Browse Agent Capabilities' }),
    ).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(
      workspace.querySelectorAll('[data-agent-run-primary-action]'),
    ).toHaveLength(1);
  });

  it('focuses the local candidate action after choosing the opacity starter', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await user.click(
      screen.getByRole('button', { name: capabilityExplorerName }),
    );
    const starter = await screen.findByTestId(
      'agent-capability-starter-compare-active-layer-opacity',
    );
    await user.click(
      within(starter).getByRole('button', { name: /^Use This Capability /u }),
    );

    const generate = await screen.findByRole('button', {
      name: 'Generate Candidates',
    });
    await waitFor(() => expect(document.activeElement).toBe(generate));
    expect(
      screen.queryByRole('dialog', { name: 'Browse Agent Capabilities' }),
    ).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['export-reviewed-run', 'Filename pattern', AGENT_OUTPUT_COPY_SOURCE_COPY.label],
    ['place-embedded-document-copy', AGENT_OUTPUT_COPY_SOURCE_COPY.label, 'Filename pattern'],
  ] as const)(
    'opens the %s capability starter in its route-correct Output Assembly task',
    async (starterId, presentControl, absentControl) => {
      const user = userEvent.setup();
      installDocument();
      renderWorkspace();

      await user.click(
        screen.getByRole('button', { name: capabilityExplorerName }),
      );
      const starter = await screen.findByTestId(
        `agent-capability-starter-${starterId}`,
      );
      await user.click(
        within(starter).getByRole('button', { name: /^Open Local Handoff /u }),
      );

      expect(
        await screen.findByRole('region', { name: 'Output Assembly' }),
      ).toBeTruthy();
      expect(screen.getByLabelText(presentControl)).toBeTruthy();
      expect(screen.queryByLabelText(absentControl)).toBeNull();
    },
  );

  it('replaces a stale draft with the selected background-review goal', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();
    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    goal.focus();
    await user.paste('Set the active layer opacity to 80%.');
    expect(goal.value).toBe('Set the active layer opacity to 80%.');

    await user.click(
      screen.getByRole('button', { name: capabilityExplorerName }),
    );
    const starter = await screen.findByTestId(
      'agent-capability-starter-blur-approved-background',
    );
    await user.click(
      within(starter).getByRole('button', { name: /^Open Local Handoff /u }),
    );

    expect(goal.value).toBe(
      AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
    );
    // OAS M4c (ruling 5b): no separate affordance any more — the spatial goal
    // is announced beside the prompt and the run itself pauses into the
    // region review, so the intake shows the Mark affordance and no heading.
    expect(screen.getByText(AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY)).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'Continue in Local Region Review' }),
    ).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('dispatches the bounded Jobs opener used by the global host', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();
    const events: Event[] = [];
    const listener = (event: Event) => events.push(event);
    window.addEventListener('gimpshop:open-automation-jobs', listener);
    try {
      await user.click(
        screen.getByRole('button', { name: capabilityExplorerName }),
      );
      const starter = await screen.findByTestId(
        'agent-capability-starter-review-agent-jobs',
      );
      await user.click(
        within(starter).getByRole('button', { name: /^Open Local Handoff /u }),
      );
      expect(events).toHaveLength(1);
      expect((events[0] as CustomEvent).detail).toEqual({
        opener: 'agent-capability',
      });
      expect(companion.requestTurn).not.toHaveBeenCalled();
      expect(localExecution.execute).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('gimpshop:open-automation-jobs', listener);
    }
  });

  it('stops an in-flight dispatch and discards its late proposal before local execution or receipt publication', async () => {
    const user = userEvent.setup();
    installDocument();
    const lateResponse = deferred<ReturnType<typeof responseFor>>();
    companion.requestTurn.mockImplementation(() => lateResponse.promise);
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    await user.click(screen.getByRole('button', { name: 'Stop' }));

    const request = companion.requestTurn.mock.calls[0]?.[0] as Parameters<
      typeof responseFor
    >[0];
    await act(async () => {
      lateResponse.resolve(
        responseFor(request, {
          args: { layer: 'layer-1', opacityBps: 5000 },
          kind: 'tool-call',
          tool: 'gimpshop.set_layer_properties',
        }),
      );
      await Promise.resolve();
    });

    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        STATUS_COPY['stop-requested'],
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Applied — Review Result')).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Run receipt handoff' }),
    ).toBeNull();
  });

  it('does not charge an ordinary turn when Stop lands during checkpoint capture before dispatch', async () => {
    const user = userEvent.setup();
    installDocument();
    const capture = deferred<null>();
    const actions = Object.assign(canvasActions(), {
      checkpointDiff: vi.fn((request: { readonly mode: 'capture' | 'diff' }) =>
        request.mode === 'capture' ? capture.promise : Promise.resolve(null),
      ),
    });
    renderWorkspace(actions);

    await prepareAndApprove(user);
    actions.checkpointDiff.mockClear();
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() =>
      expect(actions.checkpointDiff).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'capture' }),
      ),
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId('agent-run-settings').textContent).toContain(
      '0/20 turns',
    );

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => {
      capture.resolve(null);
      await capture.promise;
    });

    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('region', { name: 'Run receipt handoff' }),
    ).toBeNull();
  });

  it('holds a validated proposal behind one human approval and ignores a second approval', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { layer: 'layer-1', opacityBps: 5000 },
          kind: 'tool-call',
          tool: 'gimpshop.set_layer_properties',
        }),
      ),
    );
    localExecution.execute.mockResolvedValue({ kind: 'read', revision: 0 });
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const conversation = await screen.findByRole('region', {
      name: 'Agent Run Conversation',
    });
    const workspace = screen.getByRole('region', {
      name: 'Interactive Agent Run',
    });
    expect(
      screen.getAllByRole('region', { name: 'Interactive Agent Run' }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('region', { name: 'Agent Run Conversation' }),
    ).toHaveLength(1);
    expect(workspace.contains(conversation)).toBe(true);
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(localExecution.execute).not.toHaveBeenCalled();
    await user.click(approve);
    await user.click(approve);
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
  });

  it('shows a data-free local reminder without adding memory to provider or execution payloads', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) => Promise.resolve(responseFor(request, {
      args: { layer: 'layer-1', opacityBps: 5000 }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties',
    })));
    localExecution.execute.mockResolvedValue({ kind: 'read', revision: 0 });
    const listInteractiveOutcomeExemplars = vi.fn(async () => ({
      exemplars: [{
        lineage: { kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' },
        actionProjection: { action: 'layer-properties', parameters: [] },
      }], corruptCount: 0, expiredCount: 0,
    }));
    const recordInteractiveRunOutcome = vi.fn();
    renderWorkspace(undefined, { outcomeMemory: { listInteractiveOutcomeExemplars, recordInteractiveRunOutcome } as never });
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    expect((await screen.findByTestId('proposal-outcome-memory-note')).textContent).toContain(
      'This example does not approve, alter, or run the current proposal.',
    );
    expect(listInteractiveOutcomeExemplars).toHaveBeenCalledWith('layer-properties');
    const approve = screen.queryByRole('button', { name: 'Approve' });
    if (approve) await user.click(approve);
    else {
      await user.click(screen.getByRole('button', { name: 'Go to Proposal Review ↓' }));
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
    }
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    const request = companion.requestTurn.mock.calls[0]?.[0];
    expect(request).not.toHaveProperty('outcomeMemory');
    expect(request).not.toHaveProperty('exemplars');
    const execution = localExecution.execute.mock.calls[0]?.[0] as {
      readonly args: unknown;
      readonly tool: string;
    };
    expect(execution).toMatchObject({
      args: LAYER_OPACITY_PROPOSAL.args,
      tool: LAYER_OPACITY_PROPOSAL.tool,
    });
    expect(execution).not.toHaveProperty('outcomeMemory');
    expect(execution).not.toHaveProperty('exemplars');
  });

  it('discards a late advisory-memory read after the pending proposal is stopped', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) => Promise.resolve(responseFor(request, {
      args: { layer: 'layer-1', opacityBps: 5000 }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties',
    })));
    const lookup = deferred<{
      readonly exemplars: readonly never[];
      readonly corruptCount: number;
      readonly expiredCount: number;
    }>();
    const listInteractiveOutcomeExemplars = vi.fn(() => lookup.promise);
    renderWorkspace(undefined, {
      outcomeMemory: {
        listInteractiveOutcomeExemplars,
        recordInteractiveRunOutcome: vi.fn(),
      } as never,
    });

    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    await waitFor(() => expect(listInteractiveOutcomeExemplars).toHaveBeenCalledWith('layer-properties'));
    await user.click(screen.getAllByRole('button', { name: 'Stop' })[0]!);
    await act(async () => {
      lookup.resolve({
        exemplars: [{
          lineage: { kind: 'interactive-agent-run-v1', capabilityId: 'layer-properties' },
          actionProjection: { action: 'layer-properties', parameters: [] },
        }] as never,
        corruptCount: 0,
        expiredCount: 0,
      });
      await lookup.promise;
    });

    expect(screen.queryByTestId('proposal-outcome-memory-note')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('hard-resets a delayed local read when the exact document object changes', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    const delayedRead = deferred<{
      readonly kind: 'read';
      readonly revision: number;
    }>();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { metrics: ['contrast'], scope: 'document' },
          kind: 'tool-call',
          tool: 'gimpshop.inspect_image',
        }),
      ),
    );
    localExecution.execute.mockImplementation(() => delayedRead.promise);
    renderWorkspace();

    await prepareAndApprove(user, 'Inspect the overall image contrast.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    const executionInput = localExecution.execute.mock.calls[0]?.[0] as {
      readonly signal: AbortSignal;
    };

    act(() => {
      useEditorStore.setState({ document: { ...original } });
    });
    expect(
      await screen.findByText(
        CHECKPOINT_STATUS_COPY['active-document-switched'],
      ),
    ).toBeTruthy();
    expect(executionInput.signal.aborted).toBe(true);
    expect(
      screen.queryByRole('region', { name: 'Agent Run Conversation' }),
    ).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Run receipt handoff' }),
    ).toBeNull();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(
      screen.queryByRole('img', { name: 'Exact reviewed Agent Run preview' }),
    ).toBeNull();

    await act(async () => {
      delayedRead.resolve({ kind: 'read', revision: original.revision });
      await Promise.resolve();
    });
    expect(
      screen.queryByRole('region', { name: 'Agent Run Conversation' }),
    ).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Run receipt handoff' }),
    ).toBeNull();
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'layer properties',
      {
        args: { layer: 'layer-1', opacityBps: 5000 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      },
      /Change Layer Properties/,
      /Target:\s*Active layer/,
      /Opacity:\s*50%/,
    ],
    [
      'selection algebra',
      {
        args: { operation: 'feather', radius: 12 },
        kind: 'tool-call',
        tool: 'gimpshop.manage_selection',
      },
      /Change Selection/,
      /Target:\s*Document selection/,
      /radius:\s*12/,
    ],
  ] as const)(
    'renders exact bounded %s proposal details before Approve',
    async (_name, proposal, title, target, value) => {
      const user = userEvent.setup();
      installDocument();
      companion.requestTurn.mockImplementation((request) =>
        Promise.resolve(responseFor(request, proposal)),
      );
      renderWorkspace();

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
      );
      const details = await screen.findByRole('region', {
        name: 'Exact proposal review details',
      });
      expect(
        screen.getByText(AGENT_RUN_STREAM_COPY.proposalReviewWayfinder),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Start Over' })).toBeTruthy();
      expect(
        document
          .querySelector('[data-agent-run-status-code]')
          ?.getAttribute('data-agent-run-status-code'),
      ).toBe('proposal-review-ready');
      expect(screen.getByText(STATUS_COPY['proposal-review-ready'])).toBeTruthy();
      const timeline = await screen.findByTestId('agent-run-timeline-disclosure');
      expect(timeline.textContent).toContain('1 receipt');
      expect(timeline.textContent).not.toContain(STATUS_COPY['proposal-review-ready']);
      expect(details.textContent).toMatch(title);
      expect(details.textContent).toMatch(target);
      expect(details.textContent).toMatch(value);
      expect(details.textContent).toMatch(/Operation:/);
      expect(document.activeElement).toBe(details.querySelector('h3'));
      expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
      const wayfinder = screen.getByRole('button', {
        name: 'Go to Proposal Review ↓',
      });
      (details.querySelector('h3') as HTMLElement).blur();
      await user.click(wayfinder);
      expect(document.activeElement).toBe(details.querySelector('h3'));
      expect(companion.requestTurn).toHaveBeenCalledOnce();
      expect(localExecution.execute).not.toHaveBeenCalled();
    },
  );

  it('renders null-prototype apply-recipe steps for review without starting a local mutation', async () => {
    const user = userEvent.setup();
    installDocument();
    const steps = [{ action: 'adaptive-equalize', type: 'apply-photo-action' }];
    Object.setPrototypeOf(steps, null);
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { steps },
          kind: 'tool-call',
          tool: 'gimpshop.apply_recipe',
        }),
      ),
    );
    renderWorkspace();

    await prepareAndApprove(
      user,
      'Improve the whole photo with adaptive equalization.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    const details = await screen.findByRole('region', {
      name: 'Exact proposal review details',
    });
    expect(details.textContent).toContain('Apply Closed Recipe');
    expect(details.textContent).toContain('Step 1: adaptive equalize');
    // J1 deliberate change: while a proposal review is pending the primary
    // button is an ENABLED wayfinder to the proposal card in the Decision
    // region below ("Go to Proposal Review ↓"), not a disabled approve
    // pointing the wrong way. It hands focus over; it never approves.
    expect(
      (
        screen.getByRole('button', {
          name: 'Go to Proposal Review ↓',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      screen.getAllByRole('region', { name: 'Agent Run Conversation' }),
    ).toHaveLength(1);
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('revise preserves the editable goal draft but revokes its preview and proposal authority', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { layer: 'layer-1', opacityBps: 5000 },
          kind: 'tool-call',
          tool: 'gimpshop.set_layer_properties',
        }),
      ),
    );
    renderWorkspace();

    const oldGoal = 'Set the active layer opacity to 50%.';
    await prepareAndApprove(user, oldGoal);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const revise = await screen.findByRole('button', { name: 'Start Over' });
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Change Layer Properties' }),
    );
    await user.click(revise);
    // A late/double click against the detached review control cannot revive it.
    await user.click(revise);

    const goalInput = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(goalInput.value).toBe(oldGoal));
    await waitFor(() => expect(document.activeElement).toBe(goalInput));
    expect(goalInput.readOnly).toBe(false);
    expect(screen.queryByRole('heading', { name: 'Decide' })).toBeNull();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Ask Gemini For A Proposal/i }),
    ).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: 'Prepare Exact Preview',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();

    // Preserving the draft alone is not authority: it still needs a brand-new
    // exact preview and consent before any new provider request can exist.
    expect(
      screen
        .getByRole('button', {
          name: 'Prepare Exact Preview',
        })
        .getAttribute('data-agent-run-primary-action'),
    ).toBe('true');
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  });

  it('leaves the goal alone when an abort settles the proposal before a stale Start Over click', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const revise = await screen.findByRole('button', { name: 'Start Over' });
    const requestOptions = companion.requestTurn.mock.calls[0]?.[1] as {
      readonly signal: AbortSignal;
    };

    act(() => {
      requestOptions.signal.dispatchEvent(new Event('abort'));
      fireEvent.click(revise);
    });

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Watch' }),
      ),
    );
    expect(document.activeElement).not.toBe(
      screen.getByRole('textbox', { name: 'Agent Run goal' }),
    );
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('removes an aborted review before a retained Approve callback can execute it', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    const approve = await screen.findByRole('button', { name: 'Approve' });
    const requestOptions = companion.requestTurn.mock.calls[0]?.[1] as {
      readonly signal: AbortSignal;
    };

    act(() => {
      requestOptions.signal.dispatchEvent(new Event('abort'));
      fireEvent.click(approve);
    });

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Start Over' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Reject with feedback' })).toBeNull();
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('retires a prior read receipt when Start Over resets the next proposal', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecutionWithReads();
    companion.requestTurn
      .mockImplementationOnce((request) =>
        Promise.resolve(
          responseFor(request, {
            args: { metrics: ['contrast'], scope: 'document' },
            kind: 'tool-call',
            tool: 'gimpshop.inspect_image',
          }),
        ),
      )
      .mockImplementationOnce((request) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
      );
    renderWorkspace();

    const oldGoal = 'Inspect contrast, then set layer opacity to 50%.';
    await prepareAndApprove(user, oldGoal);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2));
    const revise = await screen.findByRole('button', { name: 'Start Over' });
    expect(
      screen.getByRole('region', { name: 'Run receipt handoff' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Decide' })).toBeTruthy();

    await user.click(revise);

    const goalInput = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(goalInput));
    expect(goalInput.value).toBe(oldGoal);
    expect(goalInput.readOnly).toBe(false);
    expect(
      screen.queryByRole('region', { name: 'Run receipt handoff' }),
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Decide' })).toBeNull();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(companion.requestTurn).toHaveBeenCalledTimes(2);
    expect(localExecution.execute).toHaveBeenCalledOnce();
    expect(localExecution.execute.mock.calls[0]?.[0]).toMatchObject({
      tool: 'gimpshop.inspect_image',
    });
  });

  it.each([
    [
      'uncertain commit',
      {
        code: 'commit-state-uncertain',
        kind: 'uncertain',
        revisionAfter: 1,
        revisionBefore: 1,
      },
      /the action returned no complete receipt, so this is not certain/i,
    ],
    [
      'partial mutation',
      {
        code: 'partial-revision-change',
        kind: 'attention-required',
        revisionAfter: 2,
        revisionBefore: 1,
      },
      /did not return a complete receipt, so exactly what changed is not known/i,
    ],
    [
      'reentrant mutation',
      {
        code: 'reentrant-revision-change',
        kind: 'attention-required',
        revisionAfter: 3,
        revisionBefore: 1,
      },
      STATUS_COPY['reentrant-mutation-needs-attention'],
    ],
  ] as const)(
    'stops for typed %s outcomes and prepares local-only recovery evidence',
    async (_name, outcome, expectedCopy) => {
      const user = userEvent.setup();
      installDocument();
      const historyStore = {
        append: vi.fn(async () => ({ status: 'unavailable', reason: 'read-only-test-double' }) as const),
        list: vi.fn(async () => ({ status: 'listed', entries: [], corruptCount: 0 }) as const),
        deleteEntry: vi.fn(async () => ({ status: 'deleted' }) as const),
        clearAll: vi.fn(async () => ({ status: 'cleared', deleted: 0 }) as const),
      };
      companion.requestTurn.mockImplementation((request) =>
        Promise.resolve(
          responseFor(request, {
            args: { layer: 'layer-1', opacityBps: 5000 },
            kind: 'tool-call',
            tool: 'gimpshop.set_layer_properties',
          }),
        ),
      );
      localExecution.execute.mockResolvedValue(outcome);
      renderWorkspace(canvasActions(), { historyStore });

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
      );

      await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      await waitFor(() =>
        expect(localExecution.execute).toHaveBeenCalledOnce(),
      );
      expect(await screen.findByText(expectedCopy)).toBeTruthy();
      expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('stopped');
      expect(companion.requestTurn).toHaveBeenCalledOnce();
      if (outcome.code === 'reentrant-revision-change') {
        await waitFor(() => expect(historyStore.append).toHaveBeenCalledWith(expect.objectContaining({
          receipt: expect.objectContaining({
            counts: expect.objectContaining({ mutationAuthorityConsumed: AGENT_RUN_OPERATIONAL_BUDGET.maxMutations }),
            terminal: expect.objectContaining({ stage: 'stopped' }),
          }),
        })));
      }
      expect(
        screen.getByText(
          /Local-only final review. These preview bytes were not sent to any provider./i,
        ),
      ).toBeTruthy();
      expect(
        screen.getByRole('region', { name: 'Run receipt handoff' }),
      ).toBeTruthy();
    },
  );

  it('rejects a same-object revision rewrite after checked publication', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) => Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    localExecution.execute.mockImplementation(async (input: MockedLocalExecutionInput) => {
      const committed = await commitMockedMutation(input, true);
      const successor = useEditorStore.getState().document!;
      // Re-reading the aliased object must not turn a later revision into the
      // revision captured at publication, even if a result claims that value.
      successor.revision += 1;
      return { ...committed, revisionAfter: successor.revision };
    });
    renderWorkspace();
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findAllByText(STATUS_COPY['document-changed-during-action'])).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('stopped');
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).toHaveBeenCalledOnce();
  });

  it('revokes reviewed consent when the authority profile changes before dispatch', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await prepareAndApprove(user);
    expect(
      (
        screen.getByRole('button', {
          name: /Ask Gemini For A Proposal/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    await user.click(screen.getByText('Run Settings & Privacy'));
    // OAS M4c (ruling 5c): Procedure M is declared by an admitted step list,
    // not chosen here; Project L is the profile a person can still pick.
    await user.click(
      screen.getByRole('button', { name: /^Project L Durable Batch/i }),
    );

    expect(
      screen.getByText(
        /the earlier preview and consent no longer apply\. Prepare a new exact preview to continue with the profile you picked/i,
      ),
    ).toBeTruthy();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('shows the closed stream stages and a live Agent says preview that finalizes into the proposal card', async () => {
    const user = userEvent.setup();
    installDocument();
    const late = deferred<ReturnType<typeof responseFor>>();
    let streamedRequest: Parameters<typeof responseFor>[0] | null = null;
    companion.requestTurn.mockImplementation(
      (
        request: Parameters<typeof responseFor>[0],
        options?: {
          onStreamEvent?: (event: Record<string, unknown>) => void;
        },
      ) => {
        streamedRequest = request;
        options?.onStreamEvent?.({ kind: 'status', seq: 1, stage: 'preparing' });
        options?.onStreamEvent?.({
          kind: 'status',
          seq: 2,
          stage: 'request-sent',
        });
        options?.onStreamEvent?.({
          kind: 'intent-delta',
          seq: 3,
          text: 'Raising',
          intentSoFar: 'Raising',
        });
        options?.onStreamEvent?.({
          kind: 'intent-delta',
          seq: 4,
          text: ' exposure slightly.',
          intentSoFar: 'Raising exposure slightly.',
        });
        return late.promise;
      },
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    expect(await screen.findByText('Request sent to Gemini…')).toBeTruthy();
    const livePreview = await screen.findByLabelText('Agent says');
    expect(livePreview.textContent).toContain('Raising exposure slightly.');
    expect(localExecution.execute).not.toHaveBeenCalled();

    await act(async () => {
      late.resolve(
        responseFor(streamedRequest!, LAYER_OPACITY_PROPOSAL, {
          intent: 'Raising exposure slightly.',
        }),
      );
      await Promise.resolve();
    });
    const conversation = await screen.findByRole('region', {
      name: 'Agent Run Conversation',
    });
    expect(
      within(conversation).getByLabelText('Agent says').textContent,
    ).toContain('Raising exposure slightly.');
    // The finalized card owns the narration; the live preview and stage copy
    // are gone, and the narration never enters the proposal heading.
    expect(screen.getAllByLabelText('Agent says')).toHaveLength(1);
    expect(screen.queryByText('Request sent to Gemini…')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Change Layer Properties' })
        .textContent,
    ).not.toContain('Raising exposure');
  }, 15000);

  it('clears streamed narration through the existing recovery states when the turn fails closed', async () => {
    const user = userEvent.setup();
    installDocument();
    let rejectLate: ((error: Error) => void) | undefined;
    const latePromise = new Promise<never>((_resolve, reject) => {
      rejectLate = reject;
    });
    companion.requestTurn.mockImplementation(
      (
        _request: unknown,
        options?: {
          onStreamEvent?: (event: Record<string, unknown>) => void;
        },
      ) => {
        options?.onStreamEvent?.({
          kind: 'intent-delta',
          seq: 1,
          text: 'Half a sentence',
          intentSoFar: 'Half a sentence',
        });
        return latePromise;
      },
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    expect((await screen.findByLabelText('Agent says')).textContent).toContain(
      'Half a sentence',
    );
    expect(screen.getByTestId('agent-run-settings').textContent).toContain(
      '1/20 turns',
    );
    await act(async () => {
      rejectLate?.(new Error('stream violated its closed grammar'));
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(
        screen.getAllByText(
          STATUS_COPY['provider-turn-failed'],
        ).length,
      ).toBeGreaterThan(0),
    );
    expect(screen.queryByLabelText('Agent says')).toBeNull();
    expect(screen.queryByText('Half a sentence')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn.mock.calls[0]?.[0]).toMatchObject({ turn: 1 });
  }, 15000);

  it('continues a run with consented typed feedback as one ordinary turn instead of tearing it down', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
    goal.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goal.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    // The segment consent disclosure names typed feedback before anything is sent.
    expect(
      screen.getByText(
        agentRunProviderConsentDetailSentenceV1('Google Gemini'),
      ),
    ).toBeTruthy();
    await user.click(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const feedbackInput = await screen.findByRole('textbox', {
      name: 'Reject with feedback',
    });
    await user.type(feedbackInput, 'Prefer a subtler opacity change.');
    await user.click(
      screen.getByRole('button', { name: 'Send Feedback & Continue' }),
    );

    await waitFor(
      () => expect(companion.requestTurn).toHaveBeenCalledTimes(2),
      { timeout: 6000 },
    );
    const secondRequest = companion.requestTurn.mock.calls[1]?.[0] as {
      readonly turn: number;
      readonly operatorFeedback?: {
        readonly text: string;
        readonly consentAcknowledged: boolean;
      };
    };
    expect(secondRequest.turn).toBe(2);
    expect(secondRequest.operatorFeedback).toEqual({
      consentAcknowledged: true,
      text: 'Prefer a subtler opacity change.',
    });
    expect(
      screen.getByText(
        STATUS_COPY['operator-feedback-turn'],
      ),
    ).toBeTruthy();
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 15000);

  it('keeps OpenAI feedback disclosure and turn two on the admitted recipient without editing', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    const initialUndoCount = useEditorStore.getState().history.undoStack.length;
    let binding: AgentBrowserProviderBindingInputV1 | null = null;
    let releaseFeedbackTurn: (() => void) | undefined;
    const feedbackTurnHeld = new Promise<void>((resolve) => {
      releaseFeedbackTurn = resolve;
    });
    const requestTurn = vi.fn(
      async (request: Parameters<typeof responseFor>[0]) => {
        if (!binding || !agentBrowserProviderGrantIsCurrentV1(binding.grant, binding))
          throw new companion.Failure('companion-unavailable');
        if (request.turn === 2) await feedbackTurnHeld;
        return responseFor(request, LAYER_OPACITY_PROPOSAL, {
          model: 'browser-test-model',
        });
      },
    );
    browserProvider.available.mockReturnValue(true);
    browserProvider.keyStored.mockImplementation((provider) =>
      Promise.resolve(provider === 'openai'),
    );
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: ['openai'] });
    browserProvider.resolve.mockImplementation(async (input) => {
      binding = input;
      return {
        model: 'browser-test-model',
        provider: 'openai' as const,
        remainingTurns: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
        requestTurn,
      };
    });
    renderWorkspace();

    try {
      await user.click(await screen.findByTestId('agent-run-source-openai-browser'));
      await user.click(await screen.findByTestId('agent-browser-provider-arm-input'));
      await prepareAndApprove(user);
      const consentDetail = screen.getByText(
        agentRunProviderConsentDetailSentenceV1('OpenAI'),
      );
      expect(consentDetail.textContent).toContain('OpenAI');
      expect(consentDetail.textContent).not.toMatch(/Gemini|Google/u);
      expect(requestTurn).not.toHaveBeenCalled();
      expect(companion.requestTurn).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: /Ask OpenAI For A Proposal/i }));
      const feedbackInput = await screen.findByRole('textbox', { name: 'Reject with feedback' });
      const disclosure = screen.getByText(
        agentRunProposalFeedbackDetailSentenceV1('OpenAI'),
      );
      expect(disclosure.textContent).toContain('OpenAI');
      expect(disclosure.textContent).not.toMatch(/Gemini|Google/u);
      expect(requestTurn).toHaveBeenCalledOnce();
      const firstRequest = requestTurn.mock.calls[0]?.[0];
      expect(firstRequest?.turn).toBe(1);
      expect(firstRequest?.runId).toBeTruthy();
      expect(binding).toMatchObject({ provider: 'openai' });

      const feedback = 'Prefer a subtler opacity change.';
      await user.type(feedbackInput, feedback);
      await user.click(screen.getByRole('button', { name: 'Send Feedback & Continue' }));
      await waitFor(() => expect(requestTurn).toHaveBeenCalledTimes(2), { timeout: 6000 });
      expect(requestTurn.mock.calls[1]?.[0]).toMatchObject({
        operatorFeedback: { consentAcknowledged: true, text: feedback },
        runId: firstRequest?.runId,
        turn: 2,
      });
      expect(browserProvider.resolve).toHaveBeenCalledOnce();
      expect(screen.getByText(STATUS_COPY['operator-feedback-turn'])).toBeTruthy();
      expect(screen.getByTestId('agent-run-settings').textContent).toContain('2/20 turns');
      expect(companion.requestTurn).not.toHaveBeenCalled();
      expect(localExecution.execute).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(original);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(initialUndoCount);

      releaseFeedbackTurn?.();
      await screen.findByRole('textbox', { name: 'Reject with feedback' });
      expect(requestTurn).toHaveBeenCalledTimes(2);
      expect(localExecution.execute).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(original);
      await user.click(
        within(screen.getByRole('region', { name: 'Agent Run Conversation' }))
          .getByRole('button', { name: 'Stop' }),
      );
    } finally {
      releaseFeedbackTurn?.();
    }
  }, 15000);

  it('rejects malformed typed feedback locally with enum copy and keeps the proposal review pending', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const feedbackInput = (await screen.findByRole('textbox', {
      name: 'Reject with feedback',
    })) as HTMLTextAreaElement;
    fireEvent.change(feedbackInput, {
      target: { value: 'bad\u0007control-character feedback' },
    });
    await user.click(
      screen.getByRole('button', { name: 'Send Feedback & Continue' }),
    );

    expect(
      await screen.findByText(
        OPERATOR_FEEDBACK_COPY.feedback_invalid,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 15000);

  it.each([
    ['pass', 1300, 'Matched expectation'],
    ['fail', 2000, AGENT_OUTCOME_FAIL_LABEL_COPY],
  ] as const)(
    'evaluates a proposal expectation to %s after the checked commit',
    async (verdict, afterP50, badgeCopy) => {
      const user = userEvent.setup();
      installDocument();
      installCommittedExecution();
      companion.requestTurn.mockImplementation(
        (request: Parameters<typeof responseFor>[0]) =>
          Promise.resolve(
            responseFor(request, LAYER_OPACITY_PROPOSAL, {
              expectation: EXPECTATION_LUMINANCE_INCREASE,
              intent: 'Brighten the midtones slightly.',
            }),
          ),
      );
      renderWorkspace(inspectingCanvasActions(afterP50));

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
      );
      const expectationLine = await screen.findByTestId(
        'agent-run-expectation',
      );
      // J1 deliberate presentation change: expectation lines speak percent in
      // the photographer's vocabulary (100 bp = 1%); receipts stay bp.
      // IMP35 (slate 3.4) deliberate change: "Agent predicts", never
      // "Expects" — the label attributes a planner-authored prediction to
      // the agent instead of borrowing the system's voice.
      expect(expectationLine.textContent).toBe(
        'Agent predicts: median brightness +1% to +5%',
      );
      expect(
        within(
          screen.getByRole('region', { name: 'Agent Run Conversation' }),
        ).getByLabelText('Agent says').textContent,
      ).toContain('Brighten the midtones slightly.');

      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      await screen.findByRole('heading', { name: 'Applied — Review Result' });
      const badge = await screen.findByText(badgeCopy);
      expect(
        badge
          .closest('[data-agent-outcome-verdict]')
          ?.getAttribute('data-agent-outcome-verdict'),
      ).toBe(verdict);
      // Advisory only: the exact human Keep/Undo review is still required.
      expect(screen.getByRole('button', { name: 'Keep Result' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    },
    15000,
  );

  it('replaces proposal review status while local checks hold an approved action', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const actions = inspectingCanvasActions(1300);
    const inspectImmediately = actions.inspectImage.getMockImplementation();
    if (!inspectImmediately) throw new Error('Expected an inspection stub.');
    const inspectionRelease: { current: (() => void) | null } = {
      current: null,
    };
    actions.inspectImage.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        inspectionRelease.current = resolve;
      });
      return inspectImmediately();
    });
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace(actions);

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(actions.inspectImage).toHaveBeenCalledOnce());

    expect(
      screen.queryByRole('region', { name: 'Exact proposal review details' }),
    ).toBeNull();
    const status = document.querySelector('[data-agent-run-status-code]');
    expect(status?.getAttribute('data-agent-run-stage')).toBe('executing');
    expect(status?.getAttribute('data-agent-run-status-code')).toBe(
      'approved-proposal-preparing',
    );
    expect(
      screen.getByText(STATUS_COPY['approved-proposal-preparing']),
    ).toBeTruthy();

    if (!inspectionRelease.current)
      throw new Error('Expected deferred inspection.');
    inspectionRelease.current();
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    expect(
      document
        .querySelector('[data-agent-run-status-code]')
        ?.getAttribute('data-agent-run-status-code'),
    ).not.toBe('approved-proposal-preparing');
  });

  it('marks an expectation Not verifiable when no local inspection receipt exists', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace();

    await runOneReviewedMutation(user);
    const badge = await screen.findByText('Not verifiable');
    expect(
      badge
        .closest('[data-agent-outcome-verdict]')
        ?.getAttribute('data-agent-outcome-verdict'),
    ).toBe('unverifiable');
    expect(screen.getByRole('button', { name: 'Keep Result' })).toBeTruthy();
  }, 15000);

  it('defers allowlisted non-destructive review to the milestone and reverts through the exact Undo path', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);
    await consentAndContinue(user);

    const milestoneReview = await screen.findByRole(
      'region',
      { name: 'Milestone review' },
      { timeout: 6000 },
    );
    // The allowlisted class executed without a second Approve pause.
    expect(localExecution.execute).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(
      within(milestoneReview).getByText(/Turn 2 · Change Layer Properties/),
    ).toBeTruthy();
    expect(
      within(milestoneReview).getByRole('button', { name: /^Keep Edit Turn \d+ · /u }),
    ).toBeTruthy();
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 2,
    );

    await user.click(
      within(milestoneReview).getByRole('button', { name: /^Undo Edit Turn \d+ · /u }),
    );
    expect(
      await screen.findByText(CHECKPOINT_STATUS_COPY['deferred-result-undone']),
    ).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Milestone review' }),
    ).toBeNull();
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
  }, 20000);

  it('keeps a paused browser-provider grant through trust-policy cleanup and continuation', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    let binding: AgentBrowserProviderBindingInputV1 | null = null;
    const requestTurn = vi.fn((request: Parameters<typeof responseFor>[0]) => {
      if (!binding || !agentBrowserProviderGrantIsCurrentV1(binding.grant, binding))
        return Promise.reject(new companion.Failure('companion-unavailable'));
      return Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL));
    });
    browserProvider.available.mockReturnValue(true);
    browserProvider.keyStored.mockResolvedValue(true);
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: ['openai', 'gemini'] });
    browserProvider.resolve.mockImplementation(async (input) => {
      binding = input;
      return {
        model: 'browser-test-model',
        provider: 'openai' as const,
        remainingTurns: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
        requestTurn,
      };
    });
    renderWorkspace();

    await user.click(await screen.findByTestId('agent-run-source-openai-browser'));
    await user.click(await screen.findByTestId('agent-browser-provider-arm-input'));
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask OpenAI For A Proposal/i }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    await screen.findByRole('heading', { name: 'Applied — Review Result' });

    expect(binding).not.toBeNull();
    const captured = binding!;
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(true);
    expect(agentBrowserProviderGrantRemainingV1(captured.grant)).toBeGreaterThan(0);
    await grantLayerPropertiesAndSelectMilestones(user);
    expect(agentBrowserProviderGrantIsCurrentV1(captured.grant, captured)).toBe(true);
    expect(agentBrowserProviderGrantRemainingV1(captured.grant)).toBeGreaterThan(0);

    await consentAndContinue(user);
    const milestoneReview = await screen.findByRole('region', { name: 'Milestone review' });
    expect(requestTurn).toHaveBeenCalledTimes(2);
    expect(localExecution.execute).toHaveBeenCalledTimes(2);
    expect(within(milestoneReview).getByText(/Turn 2 · Change Layer Properties/)).toBeTruthy();
  }, 20000);

  it('still stops every destructive proposal for review in milestone mode and blocks finishing until deferred edits resolve', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    let dispatches = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        dispatches += 1;
        return Promise.resolve(
          responseFor(
            request,
            dispatches < 3
              ? LAYER_OPACITY_PROPOSAL
              : {
                  args: { operation: 'feather', radius: 12 },
                  kind: 'tool-call',
                  tool: 'gimpshop.manage_selection',
                },
          ),
        );
      },
    );
    renderWorkspace();

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);
    await consentAndContinue(user);
    await screen.findByRole(
      'region',
      { name: 'Milestone review' },
      { timeout: 6000 },
    );

    // Turn 3 proposes a selection change: never allowlistable, reviews now.
    await consentAndContinue(user);
    const details = await screen.findByRole(
      'region',
      { name: 'Exact proposal review details' },
      { timeout: 6000 },
    );
    expect(details.textContent).toMatch(/Change Selection/);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(localExecution.execute).toHaveBeenCalledTimes(2);

    await user.click(
      within(
        screen.getByRole('region', { name: 'Agent Run Conversation' }),
      ).getByRole('button', { name: 'Stop' }),
    );
    const milestoneReview = await screen.findByRole('region', {
      name: 'Milestone review',
    });
    const prepare = screen.getByRole('button', {
      name: /Prepare Exact Preview|Refresh Exact Preview/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(true));
    expect(
      screen.getByText(
        'Keep or undo each deferred edit in the milestone review before starting a new run.',
      ),
    ).toBeTruthy();

    await user.click(
      within(milestoneReview).getByRole('button', { name: /^Keep Edit Turn \d+ · /u }),
    );
    expect(
      screen.queryByRole('region', { name: 'Milestone review' }),
    ).toBeNull();
    await waitFor(() => expect(prepare.disabled).toBe(false));
  }, 25000);

  // ADR 0026 changed what happens after this undo: the run used to close, and
  // now it refunds the proven-reverted attempt and pauses for a fresh
  // consented preview. The undo itself, and the rule that a failed deferred
  // edit is never silently batched or kept, are unchanged and still asserted
  // here; the repair accounting is covered in AgentRunWorkspace.repair.test.tsx.
  it('auto-undoes a milestone-deferred mutation whose expectation failed', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    let dispatches = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        dispatches += 1;
        return Promise.resolve(
          responseFor(
            request,
            LAYER_OPACITY_PROPOSAL,
            dispatches === 2
              ? {
                  expectation: EXPECTATION_LUMINANCE_INCREASE,
                  intent: 'Brighten the midtones slightly.',
                }
              : {},
          ),
        );
      },
    );
    renderWorkspace(inspectingCanvasActions(2000));

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);
    await consentAndContinue(user);

    expect(
      (
        await screen.findAllByText(
          /That edit did not match its stated expectation, so it was undone and its edit allowance was returned/,
          undefined,
          { timeout: 6000 },
        )
      ).length,
    ).toBeGreaterThan(0);
    // The failed deferred edit was reverted, never silently batched or kept.
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
    expect(
      screen.queryByRole('region', { name: 'Milestone review' }),
    ).toBeNull();
    expect(localExecution.execute).toHaveBeenCalledTimes(2);
  }, 20000);

  it('visibly resets the trust dial to review-every-change when the document switch expires the allowlist', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);

    act(() => {
      useEditorStore.setState({
        document: createBlankDocument(16, 16, 'Other Document'),
      });
    });

    const everyChange = (await screen.findByRole('radio', {
      name: /Review Every Change/,
    })) as HTMLInputElement;
    await waitFor(() => expect(everyChange.checked).toBe(true));
    expect(
      await screen.findByText(
        /Milestone review is no longer available for this session, so it returned to Review Every Change/,
      ),
    ).toBeTruthy();
    const milestoneRadio = screen.getByRole('radio', {
      name: /Review At Milestones/,
    }) as HTMLInputElement;
    expect(milestoneRadio.checked).toBe(false);
    await waitFor(() => expect(milestoneRadio.disabled).toBe(true));
  }, 20000);

  it('renders the result review through the diff viewer with a checkpoint heatmap and parameter captions', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const actions = diffImageCanvasActions();
    renderWorkspace(actions);

    await runOneReviewedMutation(user);
    expect(
      screen.getByRole('heading', { name: 'Checkpoint Visual Diff' }),
    ).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Before local edit' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'After local edit' })).toBeTruthy();
    // The validated proposal values caption the diff with the same
    // humanization as the review card; no model text can enter it.
    expect(screen.getByText('Opacity: 50%')).toBeTruthy();
    // The capture→diff cycle ran against the exact revisions.
    const diffCalls = actions.checkpointDiffImage.mock
      .calls as unknown as ReadonlyArray<
      readonly [{ mode: string; expectedRevision: number }]
    >;
    expect(diffCalls).toHaveLength(2);
    expect(diffCalls[0][0].mode).toBe('capture');
    expect(diffCalls[1][0].mode).toBe('diff');
    expect(diffCalls[1][0].expectedRevision).toBe(
      diffCalls[0][0].expectedRevision + 1,
    );
    const heatmapButton = screen.getByRole('button', {
      name: 'Heatmap',
    }) as HTMLButtonElement;
    expect(heatmapButton.disabled).toBe(false);
    await user.click(heatmapButton);
    const heatmap = screen.getByRole('img', {
      name: 'Change heatmap',
    }) as HTMLImageElement;
    expect(heatmap.src).toContain('base64,heat');
  }, 15000);

  it('keeps the exact successor post-commit capture current while the document effect observes publication', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const postCommitCapture = deferred<{
      blob: Blob;
      dataUrl: string;
      height: number;
      width: number;
    }>();
    const snapshot = {
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    };
    const actions = canvasActions() as CanvasActions & {
      snapshotComposite: ReturnType<typeof vi.fn>;
    };
    actions.snapshotComposite.mockImplementation(() =>
      actions.snapshotComposite.mock.calls.length === 2
        ? postCommitCapture.promise
        : Promise.resolve(snapshot),
    );
    renderWorkspace(actions);

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(actions.snapshotComposite).toHaveBeenCalledTimes(2),
    );
    const successor = useEditorStore.getState().document;
    expect(successor).not.toBe(original);
    expect(successor?.revision).toBe(original.revision + 1);

    await act(async () => {
      postCommitCapture.resolve(snapshot);
      await postCommitCapture.promise;
    });

    expect(
      await screen.findByRole('img', { name: 'After local edit' }),
    ).toBeTruthy();
    expect(
      document.querySelector(
        '[data-agent-run-status-code="exact-preview-unavailable"]',
      ),
    ).toBeNull();
  }, 15000);

  it('retains an exact deferred post-commit capture through Stop without another provider turn', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const postCommitCapture = deferred<{
      blob: Blob;
      dataUrl: string;
      height: number;
      width: number;
    }>();
    const snapshot = {
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    };
    const actions = canvasActions() as CanvasActions & {
      snapshotComposite: ReturnType<typeof vi.fn>;
    };
    actions.snapshotComposite.mockImplementation(() =>
      actions.snapshotComposite.mock.calls.length === 2
        ? postCommitCapture.promise
        : Promise.resolve(snapshot),
    );
    renderWorkspace(actions);

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(actions.snapshotComposite).toHaveBeenCalledTimes(2),
    );
    await user.click(screen.getByRole('button', { name: 'Stop' }));

    await act(async () => {
      postCommitCapture.resolve(snapshot);
      await postCommitCapture.promise;
    });

    expect(
      await screen.findByRole('img', {
        name: 'Exact reviewed Agent Run preview',
      }),
    ).toBeTruthy();
    expect(
      document.querySelector(
        '[data-agent-run-status-code="exact-preview-unavailable"]',
      ),
    ).toBeNull();
    expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe('stopped');
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: AGENT_RUN_STREAM_COPY.reviewResult }),
    ));
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).toHaveBeenCalledOnce();
  }, 15000);

  it('refuses a pending successor capture when the live document is replaced by a same-revision object', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const postCommitCapture = deferred<{
      blob: Blob;
      dataUrl: string;
      height: number;
      width: number;
    }>();
    const snapshot = {
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    };
    const actions = canvasActions() as CanvasActions & {
      snapshotComposite: ReturnType<typeof vi.fn>;
    };
    actions.snapshotComposite.mockImplementation(() =>
      actions.snapshotComposite.mock.calls.length === 2
        ? postCommitCapture.promise
        : Promise.resolve(snapshot),
    );
    renderWorkspace(actions);

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(actions.snapshotComposite).toHaveBeenCalledTimes(2),
    );
    const successor = useEditorStore.getState().document as Document;
    const substituted = { ...successor };
    act(() => useEditorStore.setState({ document: substituted }));

    await act(async () => {
      postCommitCapture.resolve(snapshot);
      await postCommitCapture.promise;
    });

    await waitFor(() =>
      expect(
        document
          .querySelector('[data-agent-run-stage]')
          ?.getAttribute('data-agent-run-stage'),
      ).toBe('stopped'),
    );
    expect(useEditorStore.getState().document).toBe(substituted);
    expect(screen.queryByRole('img', { name: 'After local edit' })).toBeNull();
  }, 15000);

  /*
    CR6b criterion 13 — the provider seat's post-commit surface is unchanged.

    Cut B is keyless-only (ADR 0072 decision 8, north-star constraint 1). This
    companion run is a provider seat, so the component pass must not even be
    ASKED for, and no mark may reach the photograph.
  */
  it('asks for no change hotspots and draws no marks on a provider seat', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    const actions = diffImageCanvasActions();
    renderWorkspace(actions);

    await runOneReviewedMutation(user);

    const diffCalls = actions.checkpointDiffImage.mock
      .calls as unknown as ReadonlyArray<readonly [{ mode: string; hotspots?: boolean }]>;
    expect(diffCalls.length).toBeGreaterThan(0);
    for (const [request] of diffCalls) expect(request.hotspots ?? false).toBe(false);
    const shows = (
      actions.presentTransientCanvasMarks.mock.calls as unknown as ReadonlyArray<
        readonly [{ kind: string }]
      >
    ).filter(([request]) => request.kind === 'show');
    expect(shows).toEqual([]);
    // The pre-CR6 post-commit surface is still exactly what renders.
    expect(
      screen.getByRole('heading', { name: 'Checkpoint Visual Diff' }),
    ).toBeTruthy();
    expect(screen.queryByText(/Change hotspot/)).toBeNull();
  }, 15000);

  it('keeps the heatmap mode unavailable when no visual checkpoint diff was produced', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await runOneReviewedMutation(user);
    expect(
      screen.getByRole('heading', { name: 'Checkpoint Visual Diff' }),
    ).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Heatmap' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.queryByRole('img', { name: 'Change heatmap' })).toBeNull();
  }, 15000);

  it('renders an uncommitted inline preview for a previewable proposal and disposes the coordinator on approval', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const fake = fakePreviewCoordinator();
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Preview' }));

    expect(
      await screen.findByRole('img', {
        name: AGENT_PROPOSAL_PREVIEW_ALT_COPY,
      }),
    ).toBeTruthy();
    expect(fake.requestPreview).toHaveBeenCalledOnce();
    const request = (
      fake.requestPreview.mock.calls as unknown as ReadonlyArray<
        readonly unknown[]
      >
    )[0]?.[0] as {
      readonly family: string;
      readonly proposal: unknown;
    };
    expect(request.family).toBe('set-layer-properties');
    expect(request.proposal).toEqual({ layer: 'layer-1', opacityBps: 5000 });
    // A preview commits nothing and consumes no run authority.
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    // Review resolution tears the preview session down (coordinator restore
    // is proven internally; the workspace must dispose).
    expect(fake.dispose).toHaveBeenCalled();
    expect(
      screen.queryByRole('img', {
        name: AGENT_PROPOSAL_PREVIEW_ALT_COPY,
      }),
    ).toBeNull();
  }, 15000);

  it('swaps the pending proposal for a chosen strength variant and executes the exact variant on approve', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const selectedVariant = strengthVariantEntry(50, 2500, 'a'.repeat(64));
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants: [
          selectedVariant,
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
          strengthVariantEntry(150, 7500, 'c'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace();

    await prepareAndApprove(user, 'Set the active layer opacity to 25%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    const optionsHeading = await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    const proposedOption = screen.getByRole('radio', {
      name: 'Proposed, Opacity 50%',
    });
    await waitFor(() => expect(document.activeElement).toBe(proposedOption));
    // Compare mode replaces the ordinary actions; a hidden Approve shortcut
    // cannot race the still-unselected local options.
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(
      within(optionsHeading.closest('section') as HTMLElement).getAllByRole(
        'img',
      ),
    ).toHaveLength(1);

    await user.click(
      screen.getByRole('radio', { name: 'Subtle, Opacity 25%' }),
    );
    await user.click(
      screen.getByRole('button', { name: /^Use Subtle/ }),
    );
    // Selection applies nothing: the review card now shows the exact variant
    // values, the expectation for the original strength is dropped, and no
    // provider turn or local mutation happened.
    expect(
      screen.queryByRole('heading', {
        name: 'Compare Options',
      }),
    ).toBeNull();
    const details = screen.getByRole('region', {
      name: 'Exact proposal review details',
    });
    expect(details.textContent).toMatch(/Opacity:\s*25%/);
    expect(screen.queryByTestId('agent-run-expectation')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    const executed = localExecution.execute.mock.calls[0]?.[0] as {
      readonly args: unknown;
    };
    // The exact variant proposal object is what executed (fresh fingerprint,
    // same closed family parser, unchanged policy and executor checks).
    expect(executed.args).toBe(selectedVariant.proposal);
    expect(executed.args).toEqual({ layer: 'layer-1', opacityBps: 2500 });
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
  }, 15000);

  it('uses a synchronous lock so a same-tick Compare Options double click creates one set', async () => {
    const user = userEvent.setup();
    installDocument();
    const variants = [
      strengthVariantEntry(50, 7500, 'a'.repeat(64)),
      strengthVariantEntry(100, 5000, 'b'.repeat(64)),
    ];
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants,
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    const compare = screen.getByRole('button', { name: 'Compare Options' });
    act(() => {
      compare.click();
      compare.click();
    });

    await screen.findByRole('heading', { name: 'Compare Options' });
    expect(fake.requestStrengthVariantPreviews).toHaveBeenCalledOnce();
    expect(fake.requestPreview).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 15000);

  it('refuses an expired option set without staging or mutating the proposal', async () => {
    const user = userEvent.setup();
    installDocument();
    const variants = [
      strengthVariantEntry(50, 7500, 'a'.repeat(64)),
      strengthVariantEntry(100, 5000, 'b'.repeat(64)),
    ];
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants,
      })),
      selectStrengthVariant: vi.fn(() => ({
        code: 'selection-stale' as const,
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', { name: 'Compare Options' });
    await user.click(
      screen.getByRole('radio', { name: 'Subtle, Opacity 75%' }),
    );
    await user.click(screen.getByRole('button', { name: /^Use Subtle/ }));

    expect(screen.queryByRole('heading', { name: 'Compare Options' })).toBeNull();
    expect(
      screen.getByRole('region', { name: 'Exact proposal review details' })
        .textContent,
    ).toMatch(/Opacity:\s*50%/);
    expect(
      within(
        screen.getByRole('region', { name: 'Local proposal preview' }),
      ).getByRole('status').textContent,
    ).toContain('comparison expired');
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  }, 15000);

  it('keeps the original proposal and expectation when the Proposed strength is value-equivalent', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants: [
          strengthVariantEntry(50, 7500, 'a'.repeat(64)),
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(
      screen.getByRole('radio', { name: 'Proposed, Opacity 50%' }),
    );
    await user.click(
      screen.getByRole('button', { name: /^Use Proposed/ }),
    );

    expect(
      screen.getByRole('region', { name: 'Exact proposal review details' })
        .textContent,
    ).toMatch(/Opacity:\s*50%/);
    expect(screen.getByTestId('agent-run-expectation').textContent).toContain(
      'median brightness',
    );
    expect(
      within(
        screen.getByRole('region', { name: 'Local proposal preview' }),
      ).getByRole('status').textContent,
    ).toContain('Kept the proposal’s exact values');

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    expect(
      (localExecution.execute.mock.calls[0]?.[0] as { readonly args: unknown })
        .args,
    ).toEqual(LAYER_OPACITY_PROPOSAL.args);
  }, 15000);

  it('keeps an already staged variant when its Proposed strength is chosen in a second comparison', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const stagedVariant = strengthVariantEntry(50, 2500, 'a'.repeat(64));
    const stagedProposed = strengthVariantEntry(100, 2500, 'd'.repeat(64));
    let comparison = 0;
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => {
        comparison += 1;
        return {
          code: 'strength-variants-previewed' as const,
          committed: false as const,
          family: 'set-layer-properties' as const,
          sourceRevision: 0,
          variants:
            comparison === 1
              ? [
                  stagedVariant,
                  strengthVariantEntry(100, 5000, 'b'.repeat(64)),
                ]
              : [
                  strengthVariantEntry(50, 1250, 'c'.repeat(64)),
                  stagedProposed,
                ],
        };
      }),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user, 'Set the active layer opacity to 25%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });

    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(screen.getByRole('radio', { name: 'Subtle, Opacity 25%' }));
    await user.click(
      screen.getByRole('button', { name: /^Use Subtle/ }),
    );
    expect(
      screen.getByRole('region', { name: 'Exact proposal review details' })
        .textContent,
    ).toMatch(/Opacity:\s*25%/);

    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(
      screen.getByRole('radio', { name: 'Proposed, Opacity 25%' }),
    );
    await user.click(
      screen.getByRole('button', { name: /^Use Proposed/ }),
    );

    const details = screen.getByRole('region', {
      name: 'Exact proposal review details',
    });
    expect(details.textContent).toMatch(/Opacity:\s*25%/);
    const detailsHeading = within(details).getByRole('heading');
    await waitFor(() => expect(document.activeElement).toBe(detailsHeading));

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    const executed = localExecution.execute.mock.calls[0]?.[0] as {
      readonly args: unknown;
    };
    expect(executed.args).toBe(stagedVariant.proposal);
    expect(executed.args).toEqual({ layer: 'layer-1', opacityBps: 2500 });
  }, 15000);

  /**
   * CR3 (AC-8) — re-pinned under the exact title the program's mutation script
   * filters on. ADR 0069 RE-PINS this refusal; it does not remove it. A value
   * the operator never typed and never released still cannot execute, and the
   * arms that admit one exact release live beside it in
   * `agentProposalStrengthRelease.test.ts` under the same title.
   *
   * CR3d re-pins it again, now that ADR 0069 is Accepted (2026-09-03) and one
   * released magnitude CAN satisfy numeric authorship. What that ADR opened is
   * one channel on one seat, and this file is the other seat: every case here
   * runs on the Gemini companion, and ADR 0069 is keyless-only. So the refusal
   * below is unchanged in body and stronger in meaning — it is now the pin that
   * says the new authority did not leak to a provider run — and the second half
   * added to it proves the provider seat cannot even reach the release surface.
   *
   * The POSITIVE arm cannot live here, because it cannot exist on this seat. It
   * is `AgentRunWorkspace.localPlanner.test.tsx` → "carries an unplanned keyless
   * release through one proposal review into one scaled edit", beside cr3c's
   * plan-card twin, with the token-level arms in
   * `agentProposalStrengthRelease.test.ts` and the policy-level arms in
   * `agentExecutionPolicy.test.ts` under "the operator-released magnitude".
   */
  it('the goal proof is never widened by a variant choice: an unprovable strength is rejected fail-closed', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants: [
          strengthVariantEntry(50, 7500, 'a'.repeat(64)),
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(screen.getByRole('radio', { name: 'Subtle, Opacity 75%' }));
    await user.click(
      screen.getByRole('button', { name: /^Use Subtle/ }),
    );
    // 75% opacity is not bound by the reviewed goal ("...to 50%."), so the
    // unchanged execution policy rejects the swapped edit before any executor
    // runs — the goal proof is never widened by a variant choice.
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(
      () => expect(companion.requestTurn.mock.calls.length).toBeGreaterThan(1),
      { timeout: 6000 },
    );
    expect(localExecution.execute).not.toHaveBeenCalled();
    // CR3d / ADR 0069 — and the release surface the ADR admits is not merely
    // refused on this seat, it is absent from it. There is no strength rail on
    // a provider run, so there is no gesture that could author a magnitude
    // here in the first place; Compare Options remains this seat's only way to
    // look at a different value, and looking still grants nothing.
    expect(screen.queryByRole('slider', { name: 'Proposal strength' })).toBeNull();
  }, 15000);

  it('offers no preview affordance for a non-previewable proposal family', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, {
            args: { operation: 'feather', radius: 12 },
            kind: 'tool-call',
            tool: 'gimpshop.manage_selection',
          }),
        ),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Compare Options' }),
    ).toBeNull();
    expect(previewCoordinator.create).not.toHaveBeenCalled();
  }, 15000);

  it('shows the live budget meter during a run and the provider latency only in the journal view', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    let clock = 0;
    renderWorkspace(canvasActions(), { now: () => clock });

    expect(screen.queryByTestId('agent-run-budget-meter')).toBeNull();
    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    clock = 65_000;
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Applied — Review Result' });

    const meter = screen.getByTestId('agent-run-budget-meter');
    expect(meter.textContent).toContain('Turn 1/20');
    expect(meter.textContent).toContain('Edits 1/4');
    expect(meter.textContent).toContain('Observations 1/12');
    expect(meter.textContent).toContain('Elapsed 1:05');
    // No cost or price estimate anywhere on the surface.
    expect(
      screen.getByRole('region', { name: 'Interactive Agent Run' }).textContent,
    ).not.toMatch(/\$|price|cost/i);
    const latency = screen.getByTestId('agent-run-provider-latency');
    expect(latency.textContent).toContain('Provider requests 1');

    await user.click(
      screen.getByRole('button', { name: 'Clear Run & Receipts' }),
    );
    expect(screen.queryByTestId('agent-run-budget-meter')).toBeNull();
  }, 15000);

  it('persists one redacted history entry at the terminal state without narration, expectation, or feedback text', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const historyStore = {
      append: vi.fn(async () => ({ status: 'stored' }) as never),
      list: vi.fn(
        async () =>
          ({ status: 'listed', entries: [], corruptCount: 0 }) as never,
      ),
      deleteEntry: vi.fn(async () => ({ status: 'deleted' }) as never),
      clearAll: vi.fn(async () => ({ status: 'cleared', deleted: 0 }) as never),
    };
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
            intent: 'Brighten the midtones slightly.',
          }),
        ),
    );
    renderWorkspace(inspectingCanvasActions(1300), {
      historyStore: historyStore as never,
      now: () => 42_000,
    });

    await runOneReviewedMutation(user);
    expect(historyStore.append).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Keep Result' }));
    await waitFor(() => expect(historyStore.append).toHaveBeenCalledOnce());

    const entry = (
      historyStore.append.mock.calls as unknown as ReadonlyArray<
        readonly unknown[]
      >
    )[0]?.[0] as {
      readonly id: string;
      readonly endedAt: number;
      readonly terminalStatus: string;
      readonly receipt: { readonly version: string };
      readonly goalText: string;
      readonly telemetry: { readonly version: string };
      readonly outcome?: {
        readonly version: string;
        readonly verdict: string;
        readonly assertions: readonly unknown[];
      };
    };
    expect(entry.id.length).toBeGreaterThan(0);
    expect(entry.endedAt).toBe(42_000);
    expect(entry.terminalStatus).toBe('result-kept');
    expect(entry.goalText).toBe('Set the active layer opacity to 50%.');
    expect(entry.telemetry.version).toBe('agent-run-telemetry-summary-v1');
    expect(entry.outcome).toEqual({
      version: 'agent-outcome-record-v1',
      verdict: 'pass',
      assertions: [
        {
          metric: 'luminance-p50',
          comparator: 'increase',
          rangeBp: [100, 500],
          beforeBp: 1000,
          afterBp: 1300,
          deltaBp: 300,
          ok: true,
          unverifiable: false,
        },
      ],
    });
    // The stored entry can never contain narration, expectation, or feedback
    // text: the receipt is the existing redacted artifact and goalText is the
    // user's own local text.
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain('Brighten the midtones');
    expect(serialized).not.toContain('agent-outcome-expectation');

    // A later terminal transition for the same run never appends twice.
    await user.click(
      screen.getByRole('button', { name: 'Clear Run & Receipts' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(historyStore.append).toHaveBeenCalledOnce();
  }, 15000);

  it('treats a failing history store as history-unavailable without affecting the run outcome', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const historyStore = {
      append: vi.fn(async () => {
        throw new Error('indexeddb-unavailable');
      }),
      list: vi.fn(
        async () =>
          ({ status: 'unavailable', reason: 'indexeddb-unavailable' }) as never,
      ),
      deleteEntry: vi.fn(async () => ({ status: 'missing' }) as never),
      clearAll: vi.fn(
        async () =>
          ({ status: 'unavailable', reason: 'indexeddb-unavailable' }) as never,
      ),
    };
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace(canvasActions(), { historyStore: historyStore as never });

    await runOneReviewedMutation(user);
    await user.click(screen.getByRole('button', { name: 'Keep Result' }));
    await waitFor(() => expect(historyStore.append).toHaveBeenCalledOnce());
    // The run settled exactly as it would have with a healthy store: the
    // result review closed normally and a new run can be prepared.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Keep Result' })).toBeNull(),
    );
    expect(
      screen.getByRole('region', { name: 'Run receipt handoff' }),
    ).toBeTruthy();
    const prepare = screen.getByRole('button', {
      name: /Prepare Exact Preview|Refresh Exact Preview/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
  }, 15000);

  it('drafts a stored goal from run history into the goal box without starting a run or granting consent', async () => {
    const user = userEvent.setup();
    installDocument();
    const receipt = buildAgentRunReceiptV1({
      model: 'gemini-3.6-flash',
      profile: 'agentic-reasoning-v1',
      budget: AGENT_RUN_OPERATIONAL_BUDGET,
      counts: { turns: 1, mutations: 1, visualObservations: 1 },
      terminal: { stage: 'finished', status: 'result-kept' },
      journal: [],
      readResults: [],
    });
    expect(receipt).not.toBeNull();
    const storedEntry = {
      schemaVersion: 1,
      id: 'run-history-1',
      endedAt: 10_000,
      terminalStatus: 'result-kept',
      receipt,
      goalText: 'Soften the highlights by a small amount.',
      telemetry: createAgentRunTelemetry({ now: () => 10_000 }).summary(),
    };
    const historyStore = {
      append: vi.fn(async () => ({ status: 'stored' }) as never),
      list: vi.fn(
        async () =>
          ({
            status: 'listed',
            entries: [storedEntry],
            corruptCount: 0,
          }) as never,
      ),
      deleteEntry: vi.fn(async () => ({ status: 'deleted' }) as never),
      clearAll: vi.fn(async () => ({ status: 'cleared', deleted: 0 }) as never),
    };
    renderWorkspace(canvasActions(), {
      historyStore: historyStore as never,
      now: () => 20_000,
    });

    const history = screen.getByTestId('agent-run-history') as HTMLDetailsElement;
    expect(history.open).toBe(false);
    await user.click(screen.getByText('Run History'));
    // IMP15 lane G: the goal composer's own recall list shows the same stored
    // goal, so this query is scoped to the Run History disclosure.
    const row = await within(history).findByText(
      'Soften the highlights by a small amount.',
    );
    await user.click(row.closest('button') as HTMLButtonElement);
    await user.click(
      await screen.findByRole('button', { name: AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle }),
    );

    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    expect(goal.value).toBe('Soften the highlights by a small amount.');
    await waitFor(() => expect(document.activeElement).toBe(goal));
    // Drafting only: nothing was dispatched and no consent exists.
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
  }, 15000);
});

/**
 * IMP18 lane F. The three suites shipped with the policy covered the pure
 * evaluator, the store, and the dialog; none rendered the workspace, so the
 * load-bearing wiring — that Block refuses BEFORE `awaitProposalReview`, that
 * Ask suppresses an otherwise-live ADR 0010 deferral, and that a failed write
 * cannot clear a degraded policy — was unproven.
 */
describe('ADR 0014 tighten-only operation policy seam', () => {
  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
    localStorage.clear();
    // The policy editor's tooltipped ToggleGroup measures itself; jsdom has no
    // ResizeObserver. Same stub the primitives' own suites use, scoped to this
    // describe so the rest of the file keeps its current environment.
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      disconnect() {}
      observe() {}
      unobserve() {}
    };
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  });

  function seedPolicy(
    entries: ReadonlyArray<
      readonly [
        Parameters<typeof setAgentOperationPolicyClassV1>[1],
        AgentOperationPolicyStateV1,
      ]
    >,
  ) {
    let policy = createDefaultAgentOperationPolicyV1();
    for (const [operationClass, state] of entries) {
      const edited = setAgentOperationPolicyClassV1(policy, operationClass, state);
      if (!edited.ok) throw new Error('expected a legal policy edit');
      policy = edited.policy;
    }
    localStorage.setItem(
      AGENT_OPERATION_POLICY_STORAGE_KEY,
      serializeAgentOperationPolicyDocumentV1(policy),
    );
  }

  it('keeps the degraded policy state when the repairing write does not land', async () => {
    const user = userEvent.setup();
    const corrupt = '{ not a policy';
    localStorage.setItem(AGENT_OPERATION_POLICY_STORAGE_KEY, corrupt);
    installDocument();
    renderWorkspace();

    const unreadablePolicyName = `Agent Operation Policy: ${AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY}`;
    const policyOpener = screen.getByRole('button', {
      name: unreadablePolicyName,
    });
    expect(within(policyOpener).getByText(
      AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY,
    ).textContent).toBe(AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY);
    expect(policyOpener.getAttribute('aria-haspopup')).toBe('dialog');
    expect(policyOpener.getAttribute('aria-expanded')).toBe('false');
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    await user.click(screen.getByText('Run Settings & Privacy'));
    expect(screen.getByTestId('agent-run-settings-policy-degraded')).toBeTruthy();
    await user.click(policyOpener);
    const editor = await screen.findByTestId('agent-operation-policy-editor');
    expect(within(editor).getByTestId('agent-operation-policy-degraded')).toBeTruthy();

    // The browser refuses the write, so nothing on disk was repaired.
    const setItem = vi
      .spyOn(window.localStorage, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });
    try {
      const row = editor.querySelector(
        '[data-agent-operation-policy-class="canvas-size"]',
      ) as HTMLElement;
      await user.click(within(row).getByRole('radio', { name: /Document Geometry: Ask/i }));
      expect(setItem).toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }

    // A tightening gesture that failed must not retire the fail-closed state:
    // clearing it here would silently restore milestone deferral for all 21
    // classes and drop the notice, with nothing repaired.
    expect(screen.getByTestId('agent-operation-policy-degraded')).toBeTruthy();
    expect(screen.getByTestId('agent-run-settings-policy-degraded')).toBeTruthy();
    expect(localStorage.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY)).toBe(corrupt);
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', {
      name: unreadablePolicyName,
    })).toBe(policyOpener);
    expect(policyOpener.isConnected).toBe(true);
    expect(policyOpener.getAttribute('aria-expanded')).toBe('false');
    expect(within(policyOpener).getByText(
      AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY,
    ).textContent).toBe(AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY);
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 15000);

  it('refuses a blocked class before any review card exists and terminates a looping provider', async () => {
    const user = userEvent.setup();
    seedPolicy([['layer-properties', 'block']]);
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user);
    const revisionBefore = useEditorStore.getState().document?.revision ?? -1;
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    const banner = await waitFor(
      () => {
        const node = document.querySelector(
          '[data-agent-run-status-code="repeated-policy-blocked-proposal"]',
        );
        expect(node).not.toBeNull();
        return node as HTMLElement;
      },
      { timeout: 10_000 },
    );
    // Every user-facing sentence this lane produces must be prose, not the
    // de-hyphenated fallback `code.replace(/[_-]/g, " ")`.
    expect(banner.textContent).not.toBe('repeated policy blocked proposal');
    expect(banner.textContent).toContain('Agent Operation Policy');
    // No card, no Approve, no preview details, and no local edit.
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.revision).toBe(revisionBefore);
  }, 20000);

  it('tears down an eight-edit plan before a policy-blocked drift can continue', async () => {
    const user = userEvent.setup();
    seedPolicy([['layer-properties', 'block']]);
    installDocument();
    installCommittedExecution();
    const plannedEffectStep = {
      operation: 'gaussian-blur',
      targetKind: 'active-layer',
      tool: 'gimpshop.manage_effect',
    } as const;
    const plannedEffectProposal = {
      args: {
        action: 'add',
        layer: 'layer-1',
        op: 'gaussian-blur',
        params: { stdDevX: 2, stdDevY: 2 },
        target: 'layer',
      },
      kind: 'tool-call',
      tool: 'gimpshop.manage_effect',
    } as const;
    let providerTurn = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerTurn += 1;
        const proposal =
          providerTurn === 1
            ? {
                kind: 'plan-proposal',
                steps: Array.from({ length: 8 }, () => plannedEffectStep),
              }
            : providerTurn === 2
              ? LAYER_OPACITY_PROPOSAL
              : plannedEffectProposal;
        return Promise.resolve(
          responseFor(request, proposal, {
            // Plan approval starts a fresh turn segment while action ids stay
            // run-unique. Do not let the generic turn-based fixture fabricate
            // a duplicate id across that deliberate turn reset.
            actionId: `plan-policy-action-${providerTurn}`,
          }),
        );
      },
    );
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(
      user,
      'Add Gaussian Blur to the active layer with radius 2 pixels.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    const plan = await screen.findByTestId('agent-run-plan-review', undefined, {
      timeout: 8000,
    });
    // CR2b — the canvas reply is keyless-only. A provider plan card mounts no
    // frame host and claims no canvas, so this seat is byte-identical to its
    // pre-CR2b behaviour: the card, its buttons, and the canvas are unchanged.
    expect(
      window.document.querySelector('[data-agent-canvas-reply-controls="true"]'),
    ).toBeNull();
    expect(within(plan).getAllByRole('button', { name: 'Approve Plan' })).toHaveLength(1);
    expect(within(plan).getByTestId('agent-run-plan-allowance').textContent).toContain(
      'authorizes 8 listed edits',
    );
    expect(within(plan).getByTestId('agent-run-plan-allowance').textContent).toContain(
      'up to 16 turns and 8 visual checks remaining',
    );
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));

    // Turn two departs from the effect plan into a class the saved policy
    // blocks. The teardown must commit before that early `continue`; turn
    // three repeats the expected effect, but it now pauses for ordinary
    // per-change review instead of regaining plan deferral.
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(3), {
      timeout: 12_000,
    });
    expect(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    ).toBeTruthy();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId('agent-run-plan-preview-consent-chip'),
    ).toBeNull();
    expect(
      screen.getByText(/plan allowance was dropped.*ordinary four-edit limit/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/Agent Operation Policy blocks this kind of operation/i),
    ).toBeTruthy();

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain(
      'Standard run · 20 turns, 4 edits, 12 views · review after every edit',
    );
    expect(settings.textContent).toContain('Edits 0/4');
    expect(settings.textContent).not.toContain('approved plan allowance');
  }, 30000);

  // CR2b — ADR 0034 lets a PROVIDER plan step name a shipped preset id, and
  // `admitAgentPresetPlanStepsV1` is deliberately source-independent, so this
  // is the one provider plan that actually resolves to a concrete act. It is
  // therefore the only case where the canvas frame's keyless gates are the
  // thing keeping the provider seat byte-identical.
  it('keeps a provider plan card off the canvas even when its steps name shipped presets', async () => {
    const user = userEvent.setup();
    installDocument();
    const actions = canvasActions() as CanvasActions & {
      previewTransientDocument: ReturnType<typeof vi.fn>;
    };
    actions.previewTransientDocument = vi.fn(() => ({
      code: 'shown' as const,
      leaseToken: 'provider-lease',
    }));
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, {
            kind: 'plan-proposal',
            steps: [
              { tool: 'gimpshop.inspect_image', targetKind: 'none' },
              {
                tool: 'gimpshop.add_adjustment',
                targetKind: 'document',
                operation: 'color-temperature',
                presetId: 'warm-subtle',
              },
            ],
          }),
        ),
    );
    renderWorkspace(actions);

    selectPlanIntakePace();
    await prepareAndApprove(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );

    const plan = await screen.findByTestId('agent-run-plan-review', undefined, {
      timeout: 8000,
    });
    // The card still resolves the preset to its concrete shipped values …
    expect(
      within(plan).getByTestId('agent-run-plan-step-preset').textContent,
    ).toContain('Warm slightly');
    // … and the canvas is untouched: no frame, no host, no second Approve.
    expect(actions.previewTransientDocument).not.toHaveBeenCalled();
    expect(
      window.document.querySelector('[data-agent-canvas-reply-controls="true"]'),
    ).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'Approve Plan' }),
    ).toHaveLength(1);
  }, 20000);

  it.each(['executor', 'policy'] as const)('keeps a failed final plan step reviewable instead of completing from an earlier visual (%s)', async (failureBoundary) => {
    const user = userEvent.setup();
    const opened = installDocument();
    const original = failureBoundary === 'policy'
      ? { ...opened, layers: opened.layers.map((layer) => ({ ...layer, locked: true })) }
      : opened;
    useEditorStore.setState({ document: original });
    const planSteps = [
      { tool: 'gimpshop.manage_selection', targetKind: 'document', operation: 'select-all' },
      { tool: 'gimpshop.add_adjustment', targetKind: failureBoundary === 'policy' ? 'active-layer' : 'document', operation: 'exposure' },
    ] as const;
    let providerTurn = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerTurn += 1;
        const proposal = providerTurn === 1
          ? { kind: 'plan-proposal', steps: planSteps }
          : providerTurn === 2
            ? {
                args: { operation: 'select-all' },
                kind: 'tool-call',
                tool: 'gimpshop.manage_selection',
              }
            : providerTurn === 3
              ? {
                  args: {
                    action: 'add',
                    op: 'exposure',
                    params: { exposure: 0.4 },
                    target: failureBoundary === 'policy' ? 'layer' : 'document',
                    ...(failureBoundary === 'policy' ? { layer: 'layer-1' } : {}),
                  },
                  kind: 'tool-call',
                  tool: 'gimpshop.add_adjustment',
                }
              : { kind: 'finish', outcomeCode: 'completed' };
        return Promise.resolve(
          responseFor(request, proposal, { actionId: `failed-plan-step-${providerTurn}` }),
        );
      },
    );
    let executions = 0;
    localExecution.execute.mockImplementation(async (input: MockedLocalExecutionInput) => {
      executions += 1;
      const state = useEditorStore.getState();
      const document = state.document as Document;
      if (executions === 1) {
        const successor = {
          ...document,
          revision: document.revision + 1,
          selection: createFullSelection(document.width, document.height),
        };
        const command = {
          label: 'Agent selection',
          do: () => useEditorStore.setState({ document: successor }),
          undo: () => useEditorStore.setState({ document }),
        };
        useEditorStore.setState({
          document: successor,
          history: { ...state.history, undoStack: [...state.history.undoStack, command], redoStack: [] },
        });
        input.onCheckedDocumentSuccessor(successor);
        return {
          checkpoint: {},
          kind: 'committed' as const,
          priorCheckpointConsumed: false,
          rendererAvailable: true,
          revisionAfter: successor.revision,
          revisionBefore: document.revision,
        };
      }
      return {
        code: 'selection-active',
        kind: 'rejected' as const,
        revision: document.revision,
      };
    });
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(
      user,
      failureBoundary === 'policy'
        ? 'Select all, then add an Exposure adjustment to the active layer with exposure 0.4.'
        : 'Select all, then add an Exposure adjustment to the whole image with exposure 0.4.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));

    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledTimes(failureBoundary === 'policy' ? 1 : 2), {
      timeout: 12_000,
    });
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(4), {
      timeout: 12_000,
    });
    await waitFor(() => expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe('paused'));
    expect(useEditorStore.getState().document?.revision).toBe(original.revision + 1);
    expect(useEditorStore.getState().document?.selection).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const timeline = await screen.findByTestId('agent-run-timeline-disclosure');
    expect(timeline).toBeTruthy();
    expect(companion.requestTurn.mock.calls[3]?.[0].journal).toEqual(
      expect.arrayContaining([expect.objectContaining({
        tool: 'gimpshop.add_adjustment',
        outcome: failureBoundary === 'policy' ? 'rejected' : 'failed',
        sideEffect: 'none',
        revisionBefore: original.revision + 1,
        revisionAfter: original.revision + 1,
      })]),
    );

    // A completed reply after the refused adjustment must not inherit the
    // selection step's visual review as proof that the plan finished.
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
  }, 30000);

  it('keeps feedback on the final matched step from completing the plan', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    const planSteps = [
      { tool: 'gimpshop.manage_selection', targetKind: 'document', operation: 'select-all' },
      { tool: 'gimpshop.add_adjustment', targetKind: 'document', operation: 'exposure' },
    ] as const;
    const exposureTurn = deferred<ReturnType<typeof responseFor>>();
    let exposureRequest: Parameters<typeof responseFor>[0] | null = null;
    let providerTurn = 0;
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) => {
      providerTurn += 1;
      if (providerTurn === 1)
        return Promise.resolve(responseFor(request, { kind: 'plan-proposal', steps: planSteps }, { actionId: `feedback-plan-step-${providerTurn}` }));
      if (providerTurn === 2)
        return Promise.resolve(responseFor(request, {
          args: { operation: 'select-all' },
          kind: 'tool-call',
          tool: 'gimpshop.manage_selection',
        }, { actionId: `feedback-plan-step-${providerTurn}` }));
      if (providerTurn === 3) {
        exposureRequest = request;
        return exposureTurn.promise;
      }
      return Promise.resolve(responseFor(request, { kind: 'finish', outcomeCode: 'completed' }, { actionId: `feedback-plan-step-${providerTurn}` }));
    });
    let executions = 0;
    localExecution.execute.mockImplementation(async (input: MockedLocalExecutionInput) => {
      executions += 1;
      if (executions > 1) throw new Error('the paused final step must not execute');
      const state = useEditorStore.getState();
      const document = state.document as Document;
      const successor = {
        ...document,
        revision: document.revision + 1,
        selection: createFullSelection(document.width, document.height),
      };
      const command = {
        label: 'Agent selection',
        do: () => useEditorStore.setState({ document: successor }),
        undo: () => useEditorStore.setState({ document }),
      };
      useEditorStore.setState({
        document: successor,
        history: { ...state.history, undoStack: [...state.history.undoStack, command], redoStack: [] },
      });
      input.onCheckedDocumentSuccessor(successor);
      return { checkpoint: {}, kind: 'committed' as const, priorCheckpointConsumed: false, rendererAvailable: true, revisionAfter: successor.revision, revisionBefore: document.revision };
    });
    renderWorkspace();
    selectPlanIntakePace();
    await prepareAndApprove(user, 'Select all, then add an Exposure adjustment to the whole image with exposure 0.4.');
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(3));
    await user.click(screen.getByRole('button', { name: /^Agent Operation Policy:/ }));
    const editor = await screen.findByTestId('agent-operation-policy-editor');
    const effectsRow = editor.querySelector('[data-agent-operation-policy-class="non-destructive-effects"]') as HTMLElement;
    await user.click(within(effectsRow).getByRole('radio', { name: /Non-destructive Effects: Ask/i }));
    await user.keyboard('{Escape}');
    if (!exposureRequest) throw new Error('expected pending exposure response');
    await act(async () => {
      exposureTurn.resolve(responseFor(exposureRequest!, {
        args: { action: 'add', op: 'exposure', params: { exposure: 0.4 }, target: 'document' },
        kind: 'tool-call', tool: 'gimpshop.add_adjustment',
      }, { actionId: 'feedback-plan-step-3' }));
    });


    const feedback = await screen.findByRole('textbox', { name: 'Reject with feedback' });
    await user.type(feedback, 'Keep the selection only.');
    await user.click(screen.getByRole('button', { name: 'Send Feedback & Continue' }));

    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('paused'));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(localExecution.execute).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document?.revision).toBe(original.revision + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(companion.requestTurn.mock.calls[3]?.[0]).toMatchObject({ operatorFeedback: { consentAcknowledged: true, text: 'Keep the selection only.' } });
  }, 30000);

  it('shows no plan warning for an ordinary proposal after a plan is declined', async () => {
    const user = userEvent.setup();
    installDocument();
    const plannedLayerStep = {
      targetKind: 'active-layer',
      tool: 'gimpshop.set_layer_properties',
    } as const;
    let providerTurn = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerTurn += 1;
        return Promise.resolve(
          responseFor(
            request,
            providerTurn === 1
              ? {
                  kind: 'plan-proposal',
                  steps: [plannedLayerStep, plannedLayerStep],
                }
              : LAYER_OPACITY_PROPOSAL,
            { actionId: `declined-plan-option-${providerTurn}` },
          ),
        );
      },
    );
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants: [
          strengthVariantEntry(50, 7500, 'a'.repeat(64)),
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
          strengthVariantEntry(150, 2500, 'c'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByRole('button', { name: 'Decline Plan' }));
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    const heading = await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    const sheet = heading.closest('section') as HTMLElement;

    expect(within(sheet).getAllByRole('radio')).toHaveLength(3);
    expect(within(sheet).queryByText(/reviewed plan/i)).toBeNull();
    expect(within(sheet).queryByText(/plan allowance/i)).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 15000);

  it('drops plan proof and plan-scoped relief before a chosen strength variant can execute', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const variantTurn = deferred<ReturnType<typeof responseFor>>();
    const laterTurn = deferred<ReturnType<typeof responseFor>>();
    let variantRequest: Parameters<typeof responseFor>[0] | null = null;
    let providerTurn = 0;
    const plannedLayerStep = {
      targetKind: 'active-layer',
      tool: 'gimpshop.set_layer_properties',
    } as const;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerTurn += 1;
        if (providerTurn === 1)
          return Promise.resolve(
            responseFor(
              request,
              {
                kind: 'plan-proposal',
                steps: [plannedLayerStep, plannedLayerStep],
              },
              { actionId: 'variant-plan' },
            ),
          );
        if (providerTurn === 2) {
          variantRequest = request;
          return variantTurn.promise;
        }
        return laterTurn.promise;
      },
    );
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 0,
        variants: [
          strengthVariantEntry(50, 7500, 'a'.repeat(64)),
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    renderWorkspace();

    selectPlanIntakePace();
    await prepareAndApprove(
      user,
      'Set the active layer opacity to 50%, then set it to 50% again.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2));

    // Tighten the policy only after plan admission. That forces the exact
    // planned proposal to pause for review, making the local variant path
    // reachable without weakening plan admission itself.
    await user.click(
      screen.getByRole('button', { name: /^Agent Operation Policy:/ }),
    );
    const editor = await screen.findByTestId('agent-operation-policy-editor');
    const layerPropertiesRow = editor.querySelector(
      '[data-agent-operation-policy-class="layer-properties"]',
    ) as HTMLElement;
    await user.click(
      within(layerPropertiesRow).getByRole('radio', {
        name: /Layer Properties: Ask/i,
      }),
    );
    await user.keyboard('{Escape}');

    if (!variantRequest) throw new Error('expected the planned proposal turn');
    await act(async () => {
      variantTurn.resolve(
        responseFor(variantRequest!, LAYER_OPACITY_PROPOSAL, {
          actionId: 'variant-proposal',
        }),
      );
    });
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(screen.getByRole('radio', { name: 'Subtle, Opacity 75%' }));
    expect(
      screen.getByText(/reviewed plan will end.*one-at-a-time limits/i),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: /^Use Subtle/ }),
    );
    expect(
      screen.getByRole('region', { name: 'Exact proposal review details' })
        .textContent,
    ).toMatch(/Opacity:\s*75%/);
    expect(
      within(
        screen.getByRole('region', { name: 'Local proposal preview' }),
      ).getByRole('status').textContent,
    ).toContain('If you approve these values, the reviewed plan will end');

    // A second comparison treats the staged proposal as already outside the
    // matched plan step. Its Proposed tier means "current staged values," not
    // the provider's original planned values, so it must not claim the plan is
    // preserved.
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', { name: 'Compare Options' });
    expect(
      screen.getByText(
        'These values are outside the reviewed plan. Any approval ends that plan and uses ordinary one-at-a-time limits.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText('This keeps the reviewed plan unchanged.'),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Proposal' }));

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe('stopped'));

    // The 75% variant cannot borrow the advanced plan step. The executor and
    // next provider turn remain unreachable because no exact cursor can return.
    expect(companion.requestTurn).toHaveBeenCalledTimes(2);
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(
      document.querySelector(
        '[data-agent-run-status-code="agent-plan-step-recovery-failed"]',
      ),
    ).toBeTruthy();
    const goalInput = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
    expect(goalInput.disabled).toBe(false);
    expect(goalInput.readOnly).toBe(false);
    expect(goalInput.value).toBe('Set the active layer opacity to 50%, then set it to 50% again.');
    expect(screen.queryByRole('button', { name: 'Start Over' })).toBeNull();
    const retainedDocument = useEditorStore.getState().document;
    const retainedHistory = useEditorStore.getState().history;
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await screen.findByTestId('agent-run-interactive-s-consent');
    expect(companion.requestTurn).toHaveBeenCalledTimes(2);
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(retainedDocument);
    expect(useEditorStore.getState().history).toBe(retainedHistory);

  }, 30000);

  it('refuses a changed planned strength before any fifth ordinary mutation work can start', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const fifthTurn = deferred<ReturnType<typeof responseFor>>();
    let fifthRequest: Parameters<typeof responseFor>[0] | null = null;
    let providerTurn = 0;
    const plannedLayerStep = {
      targetKind: 'active-layer',
      tool: 'gimpshop.set_layer_properties',
    } as const;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerTurn += 1;
        if (providerTurn === 1)
          return Promise.resolve(
            responseFor(
              request,
              {
                kind: 'plan-proposal',
                steps: Array.from({ length: 6 }, () => plannedLayerStep),
              },
              { actionId: 'variant-budget-plan' },
            ),
          );
        if (providerTurn <= 5)
          return Promise.resolve(
            responseFor(request, LAYER_OPACITY_PROPOSAL, {
              actionId: `variant-budget-step-${providerTurn - 1}`,
            }),
          );
        fifthRequest = request;
        return fifthTurn.promise;
      },
    );
    const fake = fakePreviewCoordinator({
      requestStrengthVariantPreviews: vi.fn(async () => ({
        code: 'strength-variants-previewed' as const,
        committed: false as const,
        family: 'set-layer-properties' as const,
        sourceRevision: 4,
        variants: [
          strengthVariantEntry(50, 7500, 'a'.repeat(64)),
          strengthVariantEntry(100, 5000, 'b'.repeat(64)),
        ],
      })),
    });
    previewCoordinator.create.mockReturnValue(fake);
    const actions = canvasActions() as CanvasActions & {
      checkpointDiffImage: ReturnType<typeof vi.fn>;
      inspectImage: ReturnType<typeof vi.fn>;
      snapshotComposite: ReturnType<typeof vi.fn>;
    };
    actions.checkpointDiffImage = vi.fn(async () => null);
    actions.inspectImage = vi.fn(async () => null);
    renderWorkspace(actions);

    selectPlanIntakePace();
    await prepareAndApprove(
      user,
      'Set the active layer opacity to 50%, then 50%, then 50%, then 50%, then 75%, then 50%.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));

    // The plan's standing preview consent drives four exact listed steps to
    // checked commits. Hold the fifth response so the policy can force its
    // exact proposal card open without changing plan admission.
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledTimes(4), {
      timeout: 20_000,
    });
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(6), {
      timeout: 20_000,
    });
    expect(screen.getByTestId('agent-run-plan-preview-consent-chip')).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: /^Agent Operation Policy:/ }),
    );
    const editor = await screen.findByTestId('agent-operation-policy-editor');
    const layerPropertiesRow = editor.querySelector(
      '[data-agent-operation-policy-class="layer-properties"]',
    ) as HTMLElement;
    await user.click(
      within(layerPropertiesRow).getByRole('radio', {
        name: /Layer Properties: Ask/i,
      }),
    );
    await user.keyboard('{Escape}');

    if (!fifthRequest) throw new Error('expected the fifth planned step turn');
    await act(async () => {
      fifthTurn.resolve(
        responseFor(fifthRequest!, LAYER_OPACITY_PROPOSAL, {
          actionId: 'variant-budget-step-5',
        }),
      );
    });
    await screen.findByRole('button', { name: 'Approve' });
    await user.click(screen.getByRole('button', { name: 'Compare Options' }));
    await screen.findByRole('heading', {
      name: 'Compare Options',
    });
    await user.click(screen.getByRole('radio', { name: 'Subtle, Opacity 75%' }));
    await user.click(
      screen.getByRole('button', { name: /^Use Subtle/ }),
    );
    expect(
      screen.getByRole('region', { name: 'Exact proposal review details' })
        .textContent,
    ).toMatch(/Opacity:\s*75%/);

    const checkpointCallsBeforeApprove = actions.checkpointDiffImage.mock.calls.length;
    const previewCallsBeforeApprove = actions.snapshotComposite.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Approve' }));

    const exhausted = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="mutation-budget-exhausted"]',
      );
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    expect(exhausted.textContent).toContain(
      'used all of the changes it was allowed to make',
    );
    expect(localExecution.execute).toHaveBeenCalledTimes(4);
    expect(actions.inspectImage).not.toHaveBeenCalled();
    expect(actions.checkpointDiffImage).toHaveBeenCalledTimes(
      checkpointCallsBeforeApprove,
    );
    expect(actions.snapshotComposite).toHaveBeenCalledTimes(
      previewCallsBeforeApprove,
    );
    expect(companion.requestTurn).toHaveBeenCalledTimes(6);
    expect(
      screen.queryByTestId('agent-run-plan-preview-consent-chip'),
    ).toBeNull();
    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain('Edits 4/4');
  }, 45000);

  it('forces review for an ask class even while a live grant defers that same class', async () => {
    const user = userEvent.setup();
    seedPolicy([['layer-properties', 'ask']]);
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace();

    await runOneReviewedMutation(user);

    // IMP62 wave 4b made the dial honest: it now REFUSES the grant gesture for
    // a class the saved operation policy would override, rather than spending
    // the operator's two clicks on a relaxation the engine will not honour
    // (pinned at AgentTrustDial.test.tsx 'refuses every grant gesture when the
    // saved operation policy can override deferral'). So the state this test
    // used to construct through the dial is no longer reachable that way.
    // The dial's refusal is asserted here; the engine's belt-and-braces
    // override remains asserted below, so ADR 0014 keeps both layers of proof.
    await user.click(screen.getByText('Run Settings & Privacy'));
    const grantButton = screen.getByRole('button', {
      name: 'Allow Layer Properties until milestone review',
    }) as HTMLButtonElement;
    expect(grantButton.disabled).toBe(true);

    await consentAndContinue(user);

    // ADR 0010 would have deferred this exact class to the milestone; the
    // policy removed the deferral, so the exact review card is back.
    expect(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
    ).toBeTruthy();
    expect(
      document
        .querySelector('[data-agent-run-status-code]')
        ?.getAttribute('data-agent-run-status-code'),
    ).toBe('proposal-review-ready');
    expect(screen.getByText(STATUS_COPY['proposal-review-ready'])).toBeTruthy();
    const timeline = await screen.findByTestId('agent-run-timeline-disclosure');
    expect(timeline.textContent).toContain(
      STATUS_COPY['agent-operation-policy-review-required'],
    );
    expect(screen.queryByRole('region', { name: 'Milestone review' })).toBeNull();
    expect(localExecution.execute).toHaveBeenCalledTimes(1);
  }, 25000);
});

describe('turn-budget exhaustion disclosure', () => {
  const plannedLayerStep = {
    targetKind: 'active-layer',
    tool: 'gimpshop.set_layer_properties',
  } as const;
  const inspectProposal = {
    args: { metrics: ['contrast'], scope: 'document' },
    kind: 'tool-call',
    tool: 'gimpshop.inspect_image',
  } as const;

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  afterEach(() => {
    cleanup();
  });

  async function approvePlan(
    user: ReturnType<typeof userEvent.setup>,
    goal: string,
  ) {
    selectPlanIntakePace();
    await prepareAndApprove(user, goal);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    const plan = await screen.findByTestId('agent-run-plan-review');
    await user.click(within(plan).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(plan).getByRole('button', { name: 'Approve Plan' }));
  }

  async function approveProviderTurns(
    user: ReturnType<typeof userEvent.setup>,
    firstRequestCount: number,
    lastRequestCount: number,
  ) {
    for (
      let requestCount = firstRequestCount;
      requestCount <= lastRequestCount;
      requestCount += 1
    ) {
      await waitFor(() =>
        expect(companion.requestTurn).toHaveBeenCalledTimes(requestCount),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
      );
    }
  }

  async function reachNormalTurnCapAfterProvenRepair(
    user: ReturnType<typeof userEvent.setup>,
    options: { readonly failFinalPreview?: boolean } = {},
  ) {
    const original = installDocument();
    installCommittedExecutionWithReads();
    let providerRequest = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerRequest += 1;
        const proposal =
          providerRequest === 1
            ? LAYER_OPACITY_PROPOSAL
            : inspectProposal;
        return Promise.resolve(
          responseFor(request, proposal, {
            actionDigest: providerRequest.toString(16).padStart(64, '0'),
            actionId: `turn-budget-preview-${providerRequest}`,
            ...(providerRequest === 1
              ? { expectation: EXPECTATION_LUMINANCE_INCREASE }
              : {}),
          }),
        );
      },
    );
    const actions = inspectingCanvasActions(2000);
    renderWorkspace(actions);

    await prepareAndApprove(
      user,
      'Set the active layer opacity to 50%.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const repairOffer = await screen.findByTestId('agent-run-repair-offer');
    await user.click(
      within(repairOffer).getByRole('button', { name: 'Undo & Try Again' }),
    );

    // The first mutation fails its measured expectation and is proven reverted.
    // That revert is now the journal's last mutation, after the last visual row,
    // which makes the normal cap exit's final-preview branch real.
    await waitFor(() =>
      expect(useEditorStore.getState().document?.revision).toBe(
        original.revision,
      ),
    );

    await consentAndContinue(user);
    if (options.failFinalPreview) {
      await waitFor(() =>
        expect(companion.requestTurn).toHaveBeenCalledTimes(2),
      );
      vi.mocked(actions.snapshotComposite).mockRejectedValue(
        new Error('final capture unavailable'),
      );
    }
    await approveProviderTurns(user, 2, 20);
    expect(companion.requestTurn).toHaveBeenCalledTimes(20);
  }

  it('names turn exhaustion even when it also prepares a final local preview', async () => {
    const user = userEvent.setup();
    await reachNormalTurnCapAfterProvenRepair(user);

    const banner = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="final-preview-prepared-locally"]',
      );
      const visibleCodes = Array.from(
        document.querySelectorAll('[data-agent-run-status-code]'),
      ).map((entry) => entry.getAttribute('data-agent-run-status-code'));
      expect(
        node,
        `visible status codes: ${visibleCodes.join(', ')}`,
      ).not.toBeNull();
      return node as HTMLElement;
    });
    expect(banner.textContent).toContain(
      'A final preview of the result was made on this device',
    );
    expect(banner.textContent).not.toContain('used all of its turns');
    const timeline = await screen.findByTestId(
      'agent-run-timeline-disclosure',
    );
    expect(
      within(timeline).getByText(/This run has used all of its turns/),
    ).toBeTruthy();
  }, 60000);

  it('names turn exhaustion when its normal-exit final preview cannot be prepared', async () => {
    const user = userEvent.setup();
    await reachNormalTurnCapAfterProvenRepair(user, {
      failFinalPreview: true,
    });

    const banner = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="exact-preview-unavailable"]',
      );
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    expect(banner.textContent).toContain('exact preview could not be prepared');
    expect(
      document.querySelector(
        '[data-agent-run-status-code="final-preview-prepared-locally"]',
      ),
    ).toBeNull();
    const timeline = await screen.findByTestId(
      'agent-run-timeline-disclosure',
    );
    expect(
      within(timeline).getByText(/This run has used all of its turns/),
    ).toBeTruthy();
  }, 60000);

  it('keeps a successful last-turn visual review as the live banner', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecutionWithReads();
    let providerRequest = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerRequest += 1;
        const proposal =
          providerRequest < 20
            ? inspectProposal
            : { kind: 'visual-check', reasonCode: 'verify-result' } as const;
        return Promise.resolve(
          responseFor(request, proposal, {
            actionDigest: providerRequest.toString(16).padStart(64, '0'),
            actionId: `turn-budget-captured-review-${providerRequest}`,
          }),
        );
      },
    );
    renderWorkspace();

    await prepareAndApprove(user, 'Inspect the overall image contrast.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await approveProviderTurns(user, 1, 20);

    const banner = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="final-preview-prepared-locally"]',
      );
      const visibleCodes = Array.from(
        document.querySelectorAll('[data-agent-run-status-code]'),
      ).map((entry) => entry.getAttribute('data-agent-run-status-code'));
      expect(
        node,
        `visible status codes: ${visibleCodes.join(', ')}`,
      ).not.toBeNull();
      return node as HTMLElement;
    });
    expect(banner.textContent).toContain(
      'A final preview of the result was made on this device',
    );
    expect(banner.textContent).not.toContain('used all of its turns');
    const timeline = await screen.findByTestId(
      'agent-run-timeline-disclosure',
    );
    expect(
      within(timeline).getByText(/This run has used all of its turns/),
    ).toBeTruthy();
    expect(localExecution.execute).toHaveBeenCalledTimes(19);
  }, 60000);

  it('continues through a fresh preview when recovery reaches the visual budget', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecutionWithReads();
    const actions = inspectingCanvasActions(2000);
    let providerRequest = 0;
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) => {
      providerRequest += 1;
      if (providerRequest === 1) {
        return Promise.resolve(responseFor(request, {
          kind: 'plan-proposal',
          steps: [plannedLayerStep, { targetKind: 'none', tool: 'gimpshop.inspect_image' }],
        }, {
          actionDigest: providerRequest.toString(16).padStart(64, '0'),
          actionId: `recovery-budget-${providerRequest}`,
        }));
      }
      if (providerRequest === 2) return Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL, {
        actionDigest: providerRequest.toString(16).padStart(64, '0'),
        actionId: `recovery-budget-${providerRequest}`,
      }));
      if (providerRequest === 3) return Promise.reject(new companion.Failure('rate-limited'));
      throw new Error(`unexpected provider request ${providerRequest}`);
    });
    renderWorkspace(actions);

    await approvePlan(user, 'Inspect the image, then adjust the active layer opacity.');
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(3));
    await waitFor(() => {
      expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('stopped');
      expect(document.querySelector('[data-agent-run-status-code]')?.getAttribute('data-agent-run-status-code')).toBe('rate-limited');
    });
    const milestoneReview = await screen.findByRole('region', { name: 'Milestone review' });
    await user.click(within(milestoneReview).getByRole('button', { name: /^Keep Edit Turn \d+ · /u }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Milestone review' })).toBeNull());
    const recovery = await screen.findByRole('button', { name: 'Prepare Recovery Preview' });
    expect((recovery as HTMLButtonElement).disabled).toBe(false);

    recovery.focus();
    expect(document.activeElement).toBe(recovery);
    await user.click(recovery);
    const exhausted = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="visual-budget-exhausted"]',
      );
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    expect(exhausted.textContent).toContain('used all of its visual checks');
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Continue in a New Run' }),
    ));
    expect(screen.queryByRole('button', { name: 'Prepare Recovery Preview' })).toBeNull();
    expect(screen.queryByText(statusMessage('renderer-unavailable-after-commit'))).toBeNull();
    expect(screen.getByTestId('agent-run-continuation-card')).toBeTruthy();
    expect(document.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);
    expect(vi.mocked(actions.snapshotComposite)).toHaveBeenCalledTimes(2);
    expect(companion.requestTurn).toHaveBeenCalledTimes(3);
    expect(localExecution.execute).toHaveBeenCalledOnce();

    const documentBeforeContinuation = useEditorStore.getState().document;
    const revisionBeforeContinuation = documentBeforeContinuation?.revision;
    const historyBeforeContinuation = useEditorStore.getState().history.undoStack.length;
    await user.click(screen.getByRole('button', { name: 'Continue in a New Run' }));
    expect(useEditorStore.getState().document).toBe(documentBeforeContinuation);
    expect(useEditorStore.getState().document?.revision).toBe(revisionBeforeContinuation);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBeforeContinuation);
    expect(screen.queryByRole('button', { name: 'Prepare Recovery Preview' })).toBeNull();
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' });
    expect((prepare as HTMLButtonElement).disabled).toBe(false);
    const snapshotsBeforeFreshPrepare = vi.mocked(actions.snapshotComposite).mock.calls.length;
    await user.click(prepare);
    await waitFor(() => expect(vi.mocked(actions.snapshotComposite)).toHaveBeenCalledTimes(
      snapshotsBeforeFreshPrepare + 1,
    ));
    expect((await screen.findByTestId('agent-run-interactive-s-consent')) as HTMLInputElement).toHaveProperty('checked', false);
    expect(companion.requestTurn).toHaveBeenCalledTimes(3);
    expect(localExecution.execute).toHaveBeenCalledOnce();
  }, 30000);

  it('names turn exhaustion when the final visual review is required on the last turn', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecutionWithReads();
    const actions = inspectingCanvasActions(2000);
    let providerRequest = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        providerRequest += 1;
        const segmentTurn = providerRequest - 1;
        const proposal =
          providerRequest === 1
            ? {
                kind: 'plan-proposal',
                steps: [plannedLayerStep, plannedLayerStep],
              }
            : segmentTurn <= 2
              ? LAYER_OPACITY_PROPOSAL
              : segmentTurn < 6
                ? inspectProposal
                : { kind: 'visual-check', reasonCode: 'verify-result' };
        return Promise.resolve(
          responseFor(request, proposal, {
            actionDigest: providerRequest.toString(16).padStart(64, '0'),
            actionId: `turn-budget-review-${providerRequest}`,
          }),
        );
      },
    );
    renderWorkspace(actions);

    // The two reviewed plan mutations consume the plan's remaining visual
    // slots. The last-turn visual check therefore reaches local final review;
    // `prepareExactPreview` first reports visual-budget exhaustion, and the
    // terminal turn cause must then replace it.
    await approvePlan(
      user,
      'Inspect the image, then adjust the active layer opacity.',
    );
    await approveProviderTurns(user, 4, 6);
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(7));

    const banner = await waitFor(() => {
      const node = document.querySelector(
        '[data-agent-run-status-code="turn-budget-exhausted"]',
      );
      const visibleCodes = Array.from(
        document.querySelectorAll('[data-agent-run-status-code]'),
      ).map((entry) => entry.getAttribute('data-agent-run-status-code'));
      expect(
        node,
        `visible status codes: ${visibleCodes.join(', ')}`,
      ).not.toBeNull();
      return node as HTMLElement;
    });
    expect(banner.textContent).toContain(
      'This run has used all of its turns',
    );
    const timeline = await screen.findByTestId(
      'agent-run-timeline-disclosure',
    );
    expect(
      within(timeline).getByText(/This run has used all of its turns/),
    ).toBeTruthy();
    expect(localExecution.execute).toHaveBeenCalledTimes(5);
    expect(companion.requestTurn).toHaveBeenCalledTimes(7);

    expect(screen.getByRole('button', { name: 'Continue in a New Run' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview|Make It/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ask Gemini For A Proposal/ })).toBeNull();
    expect(document.getElementById('agent-run-run-detail')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear Run & Receipts' })).toBeTruthy();
    expect(document.querySelectorAll('[data-agent-run-primary-action]')).toHaveLength(1);

    const snapshotCalls = vi.mocked(actions.snapshotComposite).mock.calls.length;
    const providerCalls = companion.requestTurn.mock.calls.length;
    const executionCalls = localExecution.execute.mock.calls.length;
    fireEvent.keyDown(screen.getByLabelText('Agent Run goal'), {
      code: 'Enter',
      key: 'Enter',
      metaKey: true,
    });
    fireEvent.keyDown(screen.getByRole('region', { name: 'Interactive Agent Run' }), {
      altKey: true,
      code: 'KeyP',
      key: 'π',
    });
    expect(vi.mocked(actions.snapshotComposite)).toHaveBeenCalledTimes(snapshotCalls);
    expect(companion.requestTurn).toHaveBeenCalledTimes(providerCalls);
    expect(localExecution.execute).toHaveBeenCalledTimes(executionCalls);
  }, 30000);
});

/**
 * CR6 — the Look door's seat proof, pinned where it is decided.
 *
 * The door is ABSENT (not disabled) for every seat but a proven-keyless one,
 * and the proof it uses is cr4 Half A's, by name, rather than a second copy of
 * the four conditions. A behavioural test cannot see the difference between
 * "the same proof" and "a copy that has since drifted"; this can.
 */
describe('the CR6 Look door reads cr4 Half A’s seat proof', () => {
  const WORKSPACE_SOURCE = readFileSync(
    resolve(process.cwd(), 'src/ui/automation/agentRun/AgentRunWorkspace.tsx'),
    'utf8',
  );

  it('hands the intake the Instant availability answer, not a re-derived seat test', () => {
    expect(WORKSPACE_SOURCE).toContain('lookAvailable={instantAvailability !== null}');
    expect(WORKSPACE_SOURCE).toContain('lookDocumentOpen={currentDocument !== null}');
    // Exactly one place decides it.
    expect(WORKSPACE_SOURCE.match(/lookAvailable=/g)).toHaveLength(1);
  });

  it('adds no second seat test beside it', () => {
    // The failure this guards against is a later edit that loosens the door to
    // `effectiveRunSource === 'local-planner'`, which is the PROVISIONAL answer
    // a companion probe has not yet replaced — the exact value that flashed
    // cr4 Half A's posture control into a provider intake.
    const seam = WORKSPACE_SOURCE.slice(
      WORKSPACE_SOURCE.indexOf('lookAvailable='),
      WORKSPACE_SOURCE.indexOf('lookAvailable=') + 200,
    );
    expect(seam.includes("effectiveRunSource === 'local-planner'")).toBe(false);
  });
});

/*
 * CR8c-wire — the editor coach's keyless-session publication (north-star §11.37).
 *
 * The seam under test is authority-free by construction: a boolean the canvas
 * reads to decide whether an advisory, measurement-only line may mount. What
 * these cases hold is the PREDICATE — CR8 §2.1 constraint 1 binds the coach to
 * an explicitly selected literal `local-planner`, and forbids inferring it from
 * a missing key, an absent companion, a transport failure, or a default. The
 * provider case below is the one that fails first if the wire is ever loosened
 * to the resolved source, because `'auto'` resolves to the local planner
 * whenever the companion has not answered.
 */
describe('the CR8 editor-coach keyless-session publication', () => {
  afterEach(() => {
    cleanup();
    publishEditorCoachKeylessSessionV1(false);
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    browserProvider.available.mockReset();
    browserProvider.available.mockReturnValue(false);
    browserProvider.keyStored.mockReset();
    browserProvider.keyStored.mockResolvedValue(false);
    providerKeyListing.read.mockReset();
    providerKeyListing.read.mockResolvedValue({ status: 'listed', providers: [] });
    useEditorStore.getState().setDocument(null);
    publishEditorCoachKeylessSessionV1(false);
  });

  it('publishes nothing on a mounted provider seat, and publishes on the retained keyless choice', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    // A mount alone is not a choice: the coach stays absent while the source
    // is still `'auto'`, whatever that would resolve to.
    expect(editorCoachKeylessSessionRetainedV1()).toBe(false);

    // An explicit provider seat. This is the case that catches a wire keyed on
    // the RESOLVED source: `resolveAgentRunSourceV1` reads an unready
    // companion as the local planner, so a loosened predicate publishes `true`
    // here even though the operator selected Gemini.
    await user.click(await screen.findByTestId('agent-run-source-gemini'));
    expect(editorCoachKeylessSessionRetainedV1()).toBe(false);

    // The retained, explicit, session-only keyless choice.
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await waitFor(() => expect(editorCoachKeylessSessionRetainedV1()).toBe(true));

    // Moving back to a provider seat removes it again, with no unmount.
    await user.click(screen.getByTestId('agent-run-source-gemini'));
    await waitFor(() => expect(editorCoachKeylessSessionRetainedV1()).toBe(false));
  });

  /*
    The seat the wire lane could not reach, and why it was not reachable.

    `AgentRunSourceSelector` used to render each radio `checked` from the
    EFFECTIVE source. With `'auto'` and a companion that has not answered —
    which is every moment of the free/offline static artifact's life, since it
    compiles no provider transport at all — the effective source IS the local
    planner, so its radio was already checked and the press below changed no
    checkedness and fired no change event. `runSourceChoice` stayed `'auto'`,
    and the one fact §2.1 constraint 1 lets the Guard mount on could never
    become true on the artifact with the fewest other options.

    So this case makes the FIRST gesture the press on the already-effective
    source, and requires it to register. The sibling half — that a seat where
    the operator has chosen a provider publishes nothing — is the case above,
    and neither may be satisfied by widening the predicate: the publication
    still reads the literal retained choice.
  */
  it('registers a keyless choice pressed on the source that was already effective', async () => {
    const user = userEvent.setup();
    // No companion answers, so `resolveAgentRunSourceV1('auto', false)` is
    // already `'local-planner'` — the static artifact's standing condition.
    companion.getStatus.mockResolvedValue({ ready: false });
    installDocument();
    renderWorkspace();

    const localPlanner = await screen.findByTestId<HTMLInputElement>(
      'agent-run-source-local-planner',
    );
    // Being the source a run would use is not being the source anyone chose.
    expect(localPlanner.checked).toBe(false);
    expect(editorCoachKeylessSessionRetainedV1()).toBe(false);

    await user.click(localPlanner);
    await waitFor(() => expect(editorCoachKeylessSessionRetainedV1()).toBe(true));
  });

  it('unpublishes when the workspace unmounts', async () => {
    const user = userEvent.setup();
    installDocument();
    const view = renderWorkspace();

    await user.click(await screen.findByTestId('agent-run-source-gemini'));
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await waitFor(() => expect(editorCoachKeylessSessionRetainedV1()).toBe(true));

    // Closing the workspace ends the session that carried the choice. Nothing
    // persists it, so the coach cannot outlive the surface that published it.
    view.unmount();
    expect(editorCoachKeylessSessionRetainedV1()).toBe(false);
  });
});
