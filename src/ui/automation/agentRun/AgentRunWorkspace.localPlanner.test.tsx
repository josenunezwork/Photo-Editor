// @vitest-environment jsdom
/**
 * IMP15 lane E — workspace wiring for the provider-free local planner: the
 * run-source selector, the local turn dispatch through the identical review
 * pipeline, honest consent copy, provenance separation from "Agent says",
 * zero provider traffic, and the local model id on receipts/history.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { intakePaceRadio, renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import { deriveAgentProposalPreviewDocumentV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { proposalPreviewableRequest } from '@/ui/automation/agentRun/proposal/proposalReview';
import { PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1 } from '@/ui/automation/agentRun/proposal/proposalConfidence';
import {
  agentAdjustmentProposalTitle,
  agentProposalParameterLabel,
} from './agentProposalHumanization';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import {
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_CRITIC_NO_ALTERNATIVE_COPY,
  AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY,
  AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY,
  CRITIC_VOICE_COPY_V1,
} from '@/ui/automation/agentRun/workspace/copy';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

const companion = vi.hoisted(() => ({
  getStatus: vi.fn(),
  requestTurn: vi.fn(),
}));
const localExecution = vi.hoisted(() => ({ execute: vi.fn() }));
const previewCoordinator = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock('@/lib/automation/provider/agentCompanion', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/agentCompanion')
  >()),
  getAgentCompanionStatus: companion.getStatus,
  requestAgentCompanionTurn: companion.requestTurn,
  AgentCompanionFailureError: class AgentCompanionFailureError extends Error {},
  isAgentCompanionFailureError: () => false,
}));

vi.mock('@/lib/automation/agent/local/agentLocalToolExecution', () => ({
  executeAgentLocalToolV1: localExecution.execute,
}));

/*
 * The CR9b seam, stubbed so the witness this workspace publishes is readable
 * from the DOM. The real control renders the ADR 0028 bridge for every case in
 * this file (no Assignment, no minted recipe), so nothing else here changes.
 */
vi.mock('@/ui/automation/agentRun/workspace/ApplyRunToProject', () => ({
  ApplyRunToProject: ({
    keptCanaryWitness,
  }: {
    readonly keptCanaryWitness?: string | null;
  }) => (
    <span
      data-kept-canary-witness={keptCanaryWitness ?? ''}
      data-testid="cr9b-apply-seam"
      hidden
    />
  ),
}));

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
import { AGENT_FAN_GROUP_LABEL } from '@/ui/automation/agentRun/fan/agentFanCopy';
import {
  AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY,
  AGENT_CANVAS_REPLY_TRIGGER_COPY,
  AGENT_LOCAL_PLANNER_DEVICE_BADGE_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_LABEL,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_STOP_LABEL,
  AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
  STATUS_COPY,
  agentCanvasReplyAccessibleNameV1,
  agentPlanStepReleasedAtV1,
} from '@/ui/automation/agentRun/workspace/copy';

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

/** Before/after numerical reads used by the durable-outcome wiring pin. */
function outcomeCanvasActions(): CanvasActions {
  const actions = canvasActions() as CanvasActions & {
    inspectImage: ReturnType<typeof vi.fn>;
  };
  let reads = 0;
  actions.inspectImage = vi.fn(async () => {
    reads += 1;
    return {
      version: 'agent-image-inspection-v1' as const,
      scope: 'document' as const,
      sampleCount: 4096,
      metrics: {
        'luminance-percentiles': {
          p01: 500,
          p50: reads === 1 ? 4000 : 4500,
          p99: 9500,
        },
      },
      digest: 'c'.repeat(64),
    };
  });
  return actions;
}

/** Checked measurements for the two authored adjustments in the compound-plan case. */
function compoundOutcomeCanvasActions(): CanvasActions & {
  inspectImage: ReturnType<typeof vi.fn>;
} {
  const actions = canvasActions() as CanvasActions & {
    inspectImage: ReturnType<typeof vi.fn>;
  };
  let reads = 0;
  actions.inspectImage = vi.fn(async () => {
    reads += 1;
    return {
      version: 'agent-image-inspection-v1' as const,
      scope: 'document' as const,
      sampleCount: 4096,
      metrics: [
        {
          'edge-sharpness': { adjacentRgbDelta: 1200 },
          'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
          contrast: { p01ToP99: 5000 },
        },
        {
          'edge-sharpness': { adjacentRgbDelta: 1200 },
          'luminance-percentiles': { p01: 500, p50: 4500, p99: 9500 },
          contrast: { p01ToP99: 5400 },
        },
        {
          'edge-sharpness': { adjacentRgbDelta: 1200 },
          'luminance-percentiles': { p01: 500, p50: 4500, p99: 9500 },
          contrast: { p01ToP99: 5400 },
        },
        {
          'edge-sharpness': { adjacentRgbDelta: 1800 },
          'luminance-percentiles': { p01: 500, p50: 4500, p99: 9500 },
          contrast: { p01ToP99: 5400 },
        },
      ][Math.min(reads - 1, 3)]!,
      digest: 'e'.repeat(64),
    };
  });
  return actions;
}

/**
 * CR1/CR2b — a Canvas that can actually accept a speculative frame, so the
 * lease lifecycle is exercised rather than short-circuited by the missing
 * action. Every admission mints a fresh lease token, exactly as the real
 * Canvas does, which is what makes a late clear provably stale.
 */
function canvasReplyActions(): CanvasActions & {
  previewTransientDocument: ReturnType<typeof vi.fn>;
} {
  const actions = canvasActions() as CanvasActions & {
    previewTransientDocument: ReturnType<typeof vi.fn>;
  };
  let leases = 0;
  actions.previewTransientDocument = vi.fn((request: { kind: string }) => {
    if (request.kind === 'clear') return { code: 'cleared' as const };
    leases += 1;
    return { code: 'shown' as const, leaseToken: `lease-${String(leases)}` };
  });
  return actions;
}

/**
 * CR3c — a Canvas that can also host the strength rail: the canvas-edge overlay
 * host and the displayed-frame acknowledgement the release is sealed against.
 * Without both, the rail withdraws honestly (which is what cr3b's own case
 * proves) and no release can be authored at all.
 */
function railCapableCanvasActions(): CanvasActions & {
  previewTransientDocument: ReturnType<typeof vi.fn>;
} {
  const actions = canvasReplyActions();
  let frames = 0;
  (actions as unknown as Record<string, unknown>)['registerCanvasEdgeOverlay'] = (
    request: {
      readonly onGeometry: (geometry: unknown) => void;
    },
  ) => {
    const host = window.document.createElement('div');
    host.setAttribute('data-canvas-edge-overlay-host', 'true');
    window.document.body.append(host);
    request.onGeometry(Object.freeze({
      documentRect: Object.freeze({ left: 100, top: 40, right: 900, bottom: 860 }),
      canvasSize: Object.freeze({ width: 1_200, height: 900 }),
      zoom: 1,
      bottomInsetPx: 0,
    }));
    return { code: 'registered' as const, host, release: () => host.remove() };
  };
  (actions as unknown as Record<string, unknown>)['awaitDisplayedTransientFrame'] = (
    ownerToken: string,
    leaseToken: string,
  ) => {
    frames += 1;
    const state = useEditorStore.getState();
    return Promise.resolve(Object.freeze({
      lease: Object.freeze({}),
      ownerToken,
      leaseToken,
      frameSequence: frames,
      documentId: state.document?.id ?? '',
      sourceRevision: state.document?.revision ?? 0,
      transientRenderRevision: -1 - frames,
    }));
  };
  return actions;
}

/**
 * CR8a-feed — the two inspection ports the evidence feed reads, and nothing
 * else added to the rail-capable Canvas above.
 *
 * `clipping.highlights` is the only field either side varies: the committed
 * document is clean and the DISPLAYED speculative frame is not, which is the
 * exact asymmetry a critic exists to notice. `displayedHighlightsBp` is
 * mutable so a test can move the handle to a position that no longer clips and
 * watch the reading go with it.
 */
function criticCapableCanvasActions(state: { displayedHighlightsBp: number }): CanvasActions & {
  previewTransientDocument: ReturnType<typeof vi.fn>;
  inspectImage: ReturnType<typeof vi.fn>;
  inspectDisplayedTransientFrame: ReturnType<typeof vi.fn>;
} {
  const actions = railCapableCanvasActions() as CanvasActions & {
    previewTransientDocument: ReturnType<typeof vi.fn>;
    inspectImage: ReturnType<typeof vi.fn>;
    inspectDisplayedTransientFrame: ReturnType<typeof vi.fn>;
  };
  const inspection = (highlightsBp: number) => Object.freeze({
    version: 'agent-image-inspection-v1' as const,
    scope: 'document' as const,
    sampleCount: 4_096,
    metrics: { clipping: { highlights: highlightsBp, shadows: 0 } },
    digest: 'd'.repeat(64),
  });
  actions.inspectImage = vi.fn(async () => inspection(0));
  actions.inspectDisplayedTransientFrame = vi.fn(
    async () => inspection(state.displayedHighlightsBp),
  );
  return actions;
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

function installDocument(): Document {
  const document = createBlankDocument(32, 32, 'Local Planner Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(
  props: {
    readonly historyStore?: Parameters<
      typeof AgentRunWorkspace
    >[0]['historyStore'];
  } = {},
  actions: CanvasActions = canvasActions(),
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

/**
 * Local-tool executor double: bounded numeric reads answer the planner's
 * observe step, and layer-property mutations commit a checked successor
 * document exactly like the real executor contract.
 */
function installLocalToolExecution(
  inspectionMetrics: Readonly<Record<string, unknown>> = {
    'alpha-coverage': { meanOpacity: 9000, nonTransparent: 9800 },
  },
) {
  localExecution.execute.mockImplementation(
    async (input: {
      readonly tool: string;
      // Optional on the real contract, and genuinely absent for a caller that
      // has no run loop to hand the successor to: CR5a's fan commits one edit
      // and reads the store back itself.
      readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
    }) => {
      const state = useEditorStore.getState();
      const document = state.document as Document;
      if (input.tool === 'gimpshop.inspect_image') {
        return {
          kind: 'read',
          revision: document.revision,
          inspection: {
            version: 'agent-image-inspection-v1' as const,
            scope: 'document' as const,
            sampleCount: 4096,
            metrics: inspectionMetrics,
            digest: 'b'.repeat(64),
          },
        };
      }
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
      input.onCheckedDocumentSuccessor?.(successor);
      return {
        checkpoint: {},
        kind: 'committed',
        priorCheckpointConsumed: false,
        rendererAvailable: true,
        revisionAfter: successor.revision,
        revisionBefore: document.revision,
      };
    },
  );
}

async function typeGoalAndPrepare(
  user: ReturnType<typeof userEvent.setup>,
  goal: string,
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

function runStatusCode(): string | null {
  return (
    window.document
      .querySelector('[data-agent-run-activity][data-agent-run-status-code]')
      ?.getAttribute('data-agent-run-status-code') ?? null
  );
}

function keptCanaryWitnessAtSeam(): string {
  return (
    window.document
      .querySelector('[data-testid="cr9b-apply-seam"]')
      ?.getAttribute('data-kept-canary-witness') ?? ''
  );
}

describe('Agent Run local planner wiring', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    companion.getStatus.mockResolvedValue({ ready: false });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it('explains the local visibility check without changing the exact review', async () => {
    installDocument();
    installLocalToolExecution();
    renderWorkspace({}, canvasReplyActions());
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await typeGoalAndPrepare(user, 'Turn the active layer off.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );

    await screen.findByRole('heading', { name: 'Change Layer Properties' });
    const confidence = await screen.findByTestId('agent-run-proposal-confidence');
    expect(confidence.textContent).toContain(
      PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1,
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('defaults to the local planner when the companion is unavailable', async () => {
    installDocument();
    renderWorkspace();
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));
    // The run affordances work with no companion connected.
    expect(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    ).toBeTruthy();
    expect(intakePaceRadio('plan').disabled).toBe(false);
  });

  it('selects a reviewed-plan starter as a focused draft without preparing or granting authority', async () => {
    installDocument();
    renderWorkspace();
    const user = userEvent.setup();
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));

    const helpers = screen.getByTestId('agent-run-goal-help');
    if (!helpers.hasAttribute('open')) {
      await user.click(
        screen.getByLabelText('Goal starters and recent goals'),
      );
    }
    expect(intakePaceRadio('plan').checked).toBe(false);

    await user.click(
      await screen.findByRole('button', { name: /Warm Vintage Look/ }),
    );

    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    expect(goal.value).toBe('Give this a warm vintage look.');
    await waitFor(() => expect(document.activeElement).toBe(goal));
    expect(helpers.hasAttribute('open')).toBe(false);
    expect(intakePaceRadio('plan').checked).toBe(false);
    expect(
      await screen.findByText(/fixed reviewed multi-step plan on this device/i),
    ).toBeTruthy();

    // Selection is presentation-only: it neither captures a preview nor
    // spends provider, local-execution, consent, or plan-approval authority.
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(screen.queryByTestId('agent-run-plan-review')).toBeNull();
    expect(previewCoordinator.create).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Save to Skill Library' }),
    ).toBeNull();
  });

  it('keeps the local starter target mounted through a spatial handoff', async () => {
    installDocument();
    renderWorkspace();
    const user = userEvent.setup();
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));

    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    goal.focus();
    await user.paste('Remove every red logo from the background and preserve the subject.');
    expect(goal.value).toBe('Remove every red logo from the background and preserve the subject.');
    // OAS M4c (ruling 5b): the spatial goal is announced beside the prompt;
    // the retired "Continue in Local Region Review" affordance is gone.
    expect(
      await screen.findByText(AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY),
    ).toBeTruthy();

    const helpers = screen.getByTestId('agent-run-goal-help');
    expect(helpers.id).toBe('agent-run-goal-help-disclosure');
    if (!helpers.hasAttribute('open')) {
      await user.click(
        screen.getByLabelText('Goal starters and recent goals'),
      );
    }
    await user.click(
      within(helpers).getByRole('button', { name: /Warm Vintage Look/u }),
    );
    expect(goal.value).toBe('Give this a warm vintage look.');
    await waitFor(() => expect(document.activeElement).toBe(goal));
    expect(
      screen.queryByText(AGENT_LOCAL_REGION_REVIEW_NOT_SENT_COPY),
    ).toBeNull();
    expect(previewCoordinator.create).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('keeps the local starter target mounted after profile recapture invalidates a preview', async () => {
    installDocument();
    renderWorkspace();
    const user = userEvent.setup();
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));

    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
    goal.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goal.value).toBe('Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    );
    await screen.findByTestId('agent-run-interactive-s-consent');
    // OAS M4c (ruling 5c): the Procedure tab is gone, so the profile round
    // trip that invalidates the preview goes through the remaining profile
    // choice, Project L, and back.
    await user.click(screen.getByText('Run Settings & Privacy'));
    await user.click(
      screen.getByRole('button', { name: /^Project L Durable Batch/i }),
    );
    await user.click(
      screen.getByRole('button', { name: /^Interactive S Standard run/i }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText(
          /earlier preview and consent no longer apply/u,
        ).length,
      ).toBeGreaterThan(0),
    );

    const helpers = screen.getByTestId('agent-run-goal-help');
    expect(helpers.id).toBe('agent-run-goal-help-disclosure');
    if (!helpers.hasAttribute('open')) {
      await user.click(
        screen.getByLabelText('Goal starters and recent goals'),
      );
    }
    expect(
      within(helpers).getByRole('button', { name: /Warm Vintage Look/u }),
    ).toBeTruthy();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  /**
   * CR3 — the eligible keyless seat routes to the strength handle, and takes
   * Compare Options with it.
   *
   * The rail is the strength control on this path; leaving the fixed sheet
   * beside it would offer a second, weaker way to choose the same number. This
   * suite's Canvas fake publishes no overlay host, so the rail withdraws to its
   * own notice — which is exactly the proof that the binding is live and the
   * fallback block was hidden by eligibility rather than by an error.
   */
  it('retires Compare Options from the eligible keyless path and routes to the rail', async () => {
    installDocument();
    installLocalToolExecution();
    const actions = canvasReplyActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByRole('button', { name: 'Approve' });

    // The rail owns strength here: no Preview, no Compare Options.
    expect(screen.queryByRole('button', { name: 'Compare Options' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Local proposal preview' }),
    ).toBeNull();
    // …and the rail is mounted, withdrawing honestly because this fake Canvas
    // publishes no overlay host.
    await waitFor(() =>
      expect(
        window.document.querySelector('[data-agent-proposal-strength-notice="true"]'),
      ).toBeTruthy());
    // Nothing was applied by any of it.
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('runs observe → act → review → complete entirely locally with honest consent, provenance, and receipts', async () => {
    installDocument();
    installLocalToolExecution();
    const appended: unknown[] = [];
    renderWorkspace({
      historyStore: {
        append: vi.fn(async (entry: unknown) => {
          appended.push(entry);
        }),
        list: vi.fn(async () => []),
        deleteEntry: vi.fn(async () => undefined),
        clearAll: vi.fn(async () => undefined),
      } as never,
    });
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    // Local consent copy: nothing leaves the browser, no remote-content claim.
    expect(
      screen.getByText(/No network request is made and nothing is sent/),
    ).toBeTruthy();
    expect(screen.queryByText(/sends Google Gemini/)).toBeNull();
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    expect(
      await screen.findByText(
        /This exact preview stayed on this device\. The on-device planner used it locally/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Local-only final review/)).toBeNull();
    // Exact layer properties come from the bound document graph, so the first
    // turn proposes the one reversible edit without inventing a pixel read.
    const approveAct = await screen.findByRole(
      'button',
      { name: 'Approve' },
      { timeout: 4000 },
    );
    expect(
      screen.queryByRole('textbox', { name: 'Reject with feedback' }),
    ).toBeNull();
    // Provenance: the local planner block is present and clearly labeled;
    // the ADR 0009 "Agent says" model block never renders for a local turn.
    const localBlock = screen.getByTestId('agent-run-local-planner-intent');
    expect(localBlock.textContent).toContain(
      AGENT_LOCAL_PLANNER_DEVICE_BADGE_COPY,
    );
    expect(localBlock.textContent).toContain('Nothing leaves the browser.');
    expect(localBlock.textContent).toContain('proposing the one bounded edit');
    expect(screen.queryByText('Agent says')).toBeNull();
    expect(
      localExecution.execute.mock.calls.some(
        (call) =>
          (call[0] as { tool: string }).tool === 'gimpshop.inspect_image',
      ),
    ).toBe(false);
    await user.click(approveAct);
    await waitFor(() =>
      expect(
        localExecution.execute.mock.calls.some(
          (call) =>
            (call[0] as { tool: string }).tool ===
            'gimpshop.set_layer_properties',
        ),
      ).toBe(true),
    );
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    // Continue the paused run: fresh preview, fresh local review, then the
    // planner verifies and completes.
    if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
      const refresh = screen.getByRole('button', {
        name: /Prepare Exact Preview|Refresh Exact Preview/,
      }) as HTMLButtonElement;
      await waitFor(() => expect(refresh.disabled).toBe(false));
      await user.click(refresh);
    }
    await user.click(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    );
    const continueRun = screen.getByRole('button', {
      name: /Review & Continue/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(continueRun.disabled).toBe(false));
    await user.click(continueRun);
    // The planner's terminal `finish` proposal is reviewed like any other.
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );
    // The run finishes with local completion copy and appends one history
    // entry whose receipt names the local planner model and whose telemetry
    // recorded zero provider requests and zero latency samples.
    await waitFor(() => expect(appended.length).toBe(1), { timeout: 4000 });
    const entry = appended[0] as {
      readonly terminalStatus: string;
      readonly receipt: { readonly model: string };
      readonly telemetry: {
        readonly provider: {
          readonly requestCount: number;
          readonly recentLatenciesMs: readonly number[];
        };
      };
    };
    expect(entry.terminalStatus).toBe('local-agent-completed');
    expect(entry.receipt.model).toBe('agent-local-planner-v1');
    expect(entry.telemetry.provider.requestCount).toBe(0);
    expect(entry.telemetry.provider.recentLatenciesMs).toEqual([]);
    // This layer-property intent deliberately declares no measurable outcome;
    // the exact stored row omits the optional key instead of writing undefined.
    expect(entry).not.toHaveProperty('outcome');
    // No provider dispatch of any kind happened.
    expect(companion.requestTurn).not.toHaveBeenCalled();
    // ADR 0031/0033 keyless pin: the model-facing feedback fields and the
    // multi-part verify machinery are additive PROVIDER-turn concerns. A
    // keyless run builds no outbound request, so none of the new field names
    // may ever appear in its stored record.
    const serializedEntry = JSON.stringify(entry);
    for (const field of [
      'outcomeFeedback',
      'policyFeedback',
      'baselineReadResults',
      'previewParts',
      'previewManifest',
    ]) {
      expect(serializedEntry).not.toContain(field);
    }
    expect(
      await screen.findByRole('heading', { name: 'Reuse This Run' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Save to Skill Library' }),
    ).toBeTruthy();
    expect(
      screen.queryByTestId('agent-run-local-skill-ineligible'),
    ).toBeNull();
  });

  it('persists a measured local-planner outcome through local completion', async () => {
    installDocument();
    installLocalToolExecution({
      'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
    });
    const appended: unknown[] = [];
    renderWorkspace(
      {
        historyStore: {
          append: vi.fn(async (entry: unknown) => {
            appended.push(entry);
          }),
          list: vi.fn(async () => []),
          deleteEntry: vi.fn(async () => undefined),
          clearAll: vi.fn(async () => undefined),
        } as never,
      },
      outcomeCanvasActions(),
    );
    const user = userEvent.setup();
    await typeGoalAndPrepare(
      user,
      'Add an exposure adjustment to the whole image with exposure 0.5.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );

    // Turn 1 records the planner's bounded luminance baseline. Turn 2 offers
    // the exact adjustment carrying its baseline-derived expectation.
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    expect(
      document.querySelector('[data-agent-outcome-verdict="pass"]'),
    ).not.toBeNull();

    if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
      const refresh = screen.getByRole('button', {
        name: /Prepare Exact Preview|Refresh Exact Preview/,
      }) as HTMLButtonElement;
      await waitFor(() => expect(refresh.disabled).toBe(false));
      await user.click(refresh);
    }
    await user.click(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    );
    const continueRun = screen.getByRole('button', {
      name: /Review & Continue/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(continueRun.disabled).toBe(false));
    await user.click(continueRun);
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );

    await waitFor(() => expect(appended).toHaveLength(1), { timeout: 4000 });
    expect(appended[0]).toMatchObject({
      terminalStatus: 'local-agent-completed',
      outcome: {
        version: 'agent-outcome-record-v1',
        verdict: 'pass',
        assertions: [
          {
            metric: 'luminance-p50',
            comparator: 'increase',
            rangeBp: [1, 6000],
            beforeBp: 4000,
            afterBp: 4500,
            deltaBp: 500,
            ok: true,
            unverifiable: false,
          },
        ],
      },
    });
  }, 15000);

  it('stops after one unavailable local image inspection with actionable provider-free copy', async () => {
    const document = installDocument();
    localExecution.execute.mockResolvedValue({
      kind: 'rejected',
      code: 'image-inspection-unavailable',
      revision: document.revision,
    });
    renderWorkspace();
    const user = userEvent.setup();
    await typeGoalAndPrepare(
      user,
      'Add an exposure adjustment to the whole image with exposure 0.5.',
    );
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );

    expect(
      (
        await screen.findAllByText(
          /stopped after one local check\. Nothing changed and nothing left this browser/u,
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/error details from the provider/u)).toBeNull();
    expect(
      screen.queryByText(
        STATUS_COPY['document-changed-during-action'],
      ),
    ).toBeNull();
    expect(localExecution.execute).toHaveBeenCalledTimes(1);
    expect(
      localExecution.execute.mock.calls[0]?.[0],
    ).toMatchObject({ tool: 'gimpshop.inspect_image' });
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('finishes safely with coded local copy when the planner refuses a goal', async () => {
    installDocument();
    installLocalToolExecution();
    renderWorkspace();
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Make it pop somehow.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    const notice = await screen.findByTestId(
      'agent-run-local-planner-notice',
      undefined,
      { timeout: 4000 },
    );
    expect(notice.textContent).toContain(
      'closed set of explicit non-destructive commands',
    );
    expect(runStatusCode()).toBe('local-planner-goal-unmatched');
    expect(screen.getByText(AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY)).toBeTruthy();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Save to Skill Library' }),
    ).toBeNull();
    /*
      CR5a — the refusal is unchanged and the fan is beside it, not instead of
      it. The two shipped options for this goal are exactly the `look:` half of
      the versioned table's `pop` row; the two `plan:` ids in that row do not
      ship until a plan-less checked execution path exists.
    */
    const fan = await screen.findByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL });
    expect(within(fan).getAllByRole('radio').map((option) => option.textContent))
      .toEqual(['Clarity Pop', 'Vivid']);
    expect(notice.textContent).toContain(
      'closed set of explicit non-destructive commands',
    );
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('retires a closed local refusal when an unlocked draft changes', async () => {
    const document = installDocument();
    installLocalToolExecution();
    renderWorkspace();
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Make it pop somehow.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByTestId('agent-run-local-planner-notice', undefined, {
      timeout: 4000,
    });
    await screen.findByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL });
    const historyBefore = useEditorStore.getState().history.undoStack;
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' });
    await user.clear(goal);
    await user.type(goal, 'Add an exposure adjustment to the whole image with exposure 0.5.');

    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-local-planner-notice')).toBeNull(),
    );
    expect(screen.queryByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL })).toBeNull();
    expect(screen.queryByText(AGENT_LOCAL_PLANNER_REFUSAL_STATUS_COPY)).toBeNull();
    expect((goal as HTMLTextAreaElement).value).toBe(
      'Add an exposure adjustment to the whole image with exposure 0.5.',
    );
    expect(runStatusCode()).toBeNull();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toBe(historyBefore);
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  // IMP35 (ux lens #3): a refusal is a redirect, not a wall — the closed
  // refusal copy is untouched, and one secondary button beneath it expands
  // the starters disclosure and hands focus to its summary.
  it('offers Show What It Can Do beneath a refusal, expanding and focusing the starters', async () => {
    installDocument();
    installLocalToolExecution();
    renderWorkspace();
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Make it pop somehow.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByTestId('agent-run-local-planner-notice', undefined, {
      timeout: 4000,
    });
    const starters = screen.getByTestId('agent-run-goal-help');
    expect(starters.hasAttribute('open')).toBe(false);
    await user.click(
      screen.getByRole('button', { name: 'Show What It Can Do' }),
    );
    await waitFor(() => expect(starters.hasAttribute('open')).toBe(true));
    const summary = screen.getByLabelText('Goal starters and recent goals');
    await waitFor(() => expect(document.activeElement).toBe(summary));
    // Redirect chrome only: the run stayed settled and nothing executed.
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    // CR5a — the redirect keeps its place beneath the unchanged refusal and
    // above the fan, and it is still the route when nothing matches.
    const redirect = screen.getByRole('button', { name: 'Show What It Can Do' });
    const fan = await screen.findByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL });
    expect(redirect.compareDocumentPosition(fan) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeGreaterThan(0);
  });

  it('invalidates the prepared preview and consent when the run source changes', async () => {
    companion.getStatus.mockResolvedValue({ ready: true });
    installDocument();
    renderWorkspace();
    const user = userEvent.setup();
    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    // Remote copy is shown for the Gemini source.
    expect(screen.getByText(/sends Google Gemini/)).toBeTruthy();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    // The preview and consent from the Gemini segment are revoked; a fresh
    // exact preview must be prepared under the local source's copy.
    await waitFor(() =>
      expect(
        screen.queryByTestId('agent-run-interactive-s-consent'),
      ).toBeNull(),
    );
    expect(
      screen.queryByAltText('Exact reviewed Agent Run preview'),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        /run source or provider route changed, so the earlier preview and review no longer apply/i,
      ),
    ).toBeTruthy();
    const narration = document.querySelector<HTMLElement>(
      "p[aria-live='polite'][data-agent-run-narration]",
    );
    expect(narration?.textContent ?? '').not.toContain('anything is sent');
    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain('Interactive S · On-device');
    expect(settings.textContent).toContain('makes no network request');
    expect(
      within(settings).queryByText('Google Gemini Transfer Details'),
    ).toBeNull();
  });

  it('keeps source recapture guidance when a revoked preview capture settles late', async () => {
    companion.getStatus.mockResolvedValue({ ready: true });
    const actions = canvasActions();
    const originalSnapshot = actions.snapshotComposite;
    let releaseCapture!: () => void;
    actions.snapshotComposite = vi.fn(async (...args: Parameters<typeof originalSnapshot>) => {
      await new Promise<void>((resolve) => {
        releaseCapture = resolve;
      });
      return originalSnapshot(...args);
    });
    installDocument();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await screen.findByTestId('agent-run-source-gemini');
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' });
    goal.focus();
    await user.paste('Set the active layer opacity to 50%.');
    // Source revocation wins while this initial exact capture is still pending.
    await user.click(screen.getByRole('button', { name: 'Prepare Exact Preview' }));
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledTimes(1));
    const selectedSource = screen.getByTestId('agent-run-source-local-planner');
    await user.click(selectedSource);
    expect(document.activeElement).toBe(selectedSource);
    await waitFor(() => expect(runStatusCode()).toBe('source-changed-recapture-required'));
    await act(async () => { releaseCapture(); });
    actions.snapshotComposite = originalSnapshot;
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    expect(document.activeElement).toBe(selectedSource);
    expect(runStatusCode()).toBe('source-changed-recapture-required');
    expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('idle');
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(screen.queryByAltText('Exact reviewed Agent Run preview')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    await user.click(prepare);
    expect(await screen.findByTestId('agent-run-interactive-s-consent')).toBeTruthy();
  });

  it('settles quietly when a document replacement revokes a preview capture', async () => {
    const actions = canvasActions();
    const originalSnapshot = actions.snapshotComposite;
    let releaseCapture!: () => void;
    actions.snapshotComposite = vi.fn(async (...args: Parameters<typeof originalSnapshot>) => {
      await new Promise<void>((resolve) => {
        releaseCapture = resolve;
      });
      return originalSnapshot(...args);
    });
    const originalDocument = installDocument();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' });
    goal.focus();
    await user.paste('Set the active layer opacity to 50%.');
    await user.click(screen.getByRole('button', { name: 'Prepare Exact Preview' }));
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledTimes(1));
    const replacement: Document = { ...originalDocument, revision: originalDocument.revision + 1 };
    await act(async () => {
      useEditorStore.setState({ document: replacement });
    });
    await act(async () => { releaseCapture(); });
    expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('idle');
    expect(runStatusCode()).toBe('preview-cancelled');
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(screen.queryByAltText('Exact reviewed Agent Run preview')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(replacement);
    actions.snapshotComposite = originalSnapshot;
    await user.clear(goal);
    await user.paste('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    expect(await screen.findByTestId('agent-run-interactive-s-consent')).toBeTruthy();
  });

  it('settles quietly when a goal edit revokes a preview capture', async () => {
    const actions = canvasActions();
    const originalSnapshot = actions.snapshotComposite;
    let releaseCapture!: () => void;
    actions.snapshotComposite = vi.fn(async (...args: Parameters<typeof originalSnapshot>) => {
      await new Promise<void>((resolve) => {
        releaseCapture = resolve;
      });
      return originalSnapshot(...args);
    });
    const currentDocument = installDocument();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
    goal.focus();
    await user.paste('Set the active layer opacity to 50%.');
    await user.click(screen.getByRole('button', { name: 'Prepare Exact Preview' }));
    await waitFor(() => expect(actions.snapshotComposite).toHaveBeenCalledTimes(1));
    await user.type(goal, ' Please.');
    await act(async () => { releaseCapture(); });
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('idle');
    expect(runStatusCode()).toBe('preview-cancelled');
    expect(goal.value).toBe('Set the active layer opacity to 50%. Please.');
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(screen.queryByAltText('Exact reviewed Agent Run preview')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(currentDocument);
    actions.snapshotComposite = originalSnapshot;
    await user.click(prepare);
    expect(await screen.findByTestId('agent-run-interactive-s-consent')).toBeTruthy();
  });

  it('shows the plan review card for a matched composite goal with Plan Mode unarmed', async () => {
    // Before the amendment this was the product's most expensive dead end: the planner matched a
    // composite starter goal, the workspace admission refused it `plan-not-armed`, the refusal was
    // journalled as a rejected proposal the operator never saw, and the next turn misread that as
    // a decline. The manual's own advertised starters refused in the shipped build. The offer is
    // inert by protocol (consumes no budget, executes nothing), so admission for the keyless path
    // no longer requires the checkbox — approval on this card remains the sole authority gesture.
    installDocument();
    installLocalToolExecution();
    renderWorkspace();
    const user = userEvent.setup();
    // A composite starter from the shipped lexicon; deliberately NOT toggling Plan Mode.
    await typeGoalAndPrepare(user, 'Give this a warm vintage look.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    // The plan card appears for review — not a refusal, and not a silent journalled rejection.
    const planReview = await screen.findByTestId('agent-run-plan-review');
    expect(planReview).toBeTruthy();
    expect(screen.getByText(AGENT_RUN_STREAM_COPY.planReviewWayfinder)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve Plan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline Plan' })).toBeTruthy();
    expect(runStatusCode()).toBe('plan-review-ready');
    expect(screen.getByText(STATUS_COPY['plan-review-ready'])).toBeTruthy();
    const timeline = await screen.findByTestId('agent-run-timeline-disclosure');
    expect(timeline.textContent).toContain('1 receipt');
    expect(timeline.textContent).not.toContain(STATUS_COPY['plan-review-ready']);
    const decisionRegion = screen.getByRole('region', { name: 'Decide' });
    expect(within(decisionRegion).getByTestId('agent-run-plan-review')).toBe(
      planReview,
    );
    expect(
      within(screen.getByRole('region', { name: 'Agent Run' })).queryByTestId(
        'agent-run-plan-review',
      ),
    ).toBeNull();
    const reviewHeading = within(planReview).getByRole('heading', {
      name: 'Review This Plan',
    });
    await waitFor(() => expect(document.activeElement).toBe(reviewHeading));
    const wayfinder = screen.getByRole('button', {
      name: 'Go to Plan Review ↓',
    }) as HTMLButtonElement;
    expect(wayfinder.disabled).toBe(false);
    reviewHeading.blur();
    await user.click(wayfinder);
    expect(document.activeElement).toBe(reviewHeading);
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    const planRows = planReview.querySelectorAll(
      'li[data-agent-plan-step-tool]',
    );
    expect(planRows).toHaveLength(3);
    expect(planRows[0]?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'read-only',
    );
    expect(planRows[0]?.textContent).toContain('read only · no document change');
    expect(
      planRows[1]?.querySelector("[data-testid='agent-run-plan-step-prediction']")
        ?.textContent,
    ).toBe(
      'Agent predicts: average red level increases · average blue level decreases',
    );
    expect(
      planRows[2]?.querySelector("[data-testid='agent-run-plan-step-prediction']")
        ?.textContent,
    ).toBe('Agent predicts: median brightness decreases');
    expect(planReview.textContent).not.toContain('channel-mean-red');
    // Storyboard metadata is advisory only: reaching it has not executed the
    // baseline read or either image edit, and approval remains the sole plan
    // decision gesture.
    expect(localExecution.execute).not.toHaveBeenCalled();
    const allowance = screen.getByTestId('agent-run-plan-allowance');
    expect(allowance.textContent).toContain('authorizes 2 listed edits');
    expect(allowance.textContent).toContain(
      'up to 8 turns and 2 visual checks remaining',
    );
    const previewConsent = screen.getByTestId(
      'agent-run-plan-preview-consent',
    ) as HTMLInputElement;
    expect(previewConsent.parentElement?.textContent).toContain(
      AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    );
    expect(previewConsent.parentElement?.textContent).toContain(
      'nothing leaves this browser',
    );
    expect(previewConsent.parentElement?.textContent).not.toContain(
      'Keep sharing bounded previews',
    );
    await user.click(previewConsent);
    // Card-local consent updates the existing review. It must not replay the
    // mount handoff, steal keyboard focus, or jump a short workspace back to
    // the plan heading.
    expect(document.activeElement).toBe(previewConsent);
    await user.click(screen.getByRole('button', { name: 'Approve Plan' }));
    const consentChip = await screen.findByTestId(
      'agent-run-plan-preview-consent-chip',
    );
    expect(consentChip.getAttribute('aria-label')).toBe(
      AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_LABEL,
    );
    expect(consentChip.textContent).toContain(
      AGENT_PLAN_LOCAL_PREVIEW_CONSENT_CHIP_COPY,
    );
    expect(
      within(consentChip).getByRole('button', {
        name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_STOP_LABEL,
      }),
    ).toBeTruthy();
    const settings = screen.getByTestId('agent-run-settings');
    await waitFor(() =>
      expect(settings.textContent).toContain('approved plan allowance'),
    );
    await user.click(screen.getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain(
      'Current approved plan · 8 turns, 2 edits, 3 views · listed steps only',
    );
    expect(settings.textContent).toContain('Edits 0/2');
    expect(screen.queryByText(/You declined this plan/)).toBeNull();
    expect(screen.queryByText(/outside the local planner/i)).toBeNull();
  });

  it('keeps both authored adjustments in the default plan until their checked milestone outcome', async () => {
    const goal = 'Add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1, then add a sharpen adjustment to the whole image with std dev 0.9.';
    installDocument();
    installLocalToolExecution({
      'edge-sharpness': { adjacentRgbDelta: 1200 },
      'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
      contrast: { p01ToP99: 5000 },
    });
    const actions = compoundOutcomeCanvasActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    const before = {
      history: useEditorStore.getState().history.undoStack.length,
      revision: useEditorStore.getState().document?.revision,
    };
    await typeGoalAndPrepare(user, goal);
    await user.click(screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }));

    const planReview = await screen.findByTestId('agent-run-plan-review');
    const rows = planReview.querySelectorAll('li[data-agent-plan-step-tool]');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute('data-agent-plan-step-tool')).toBe('gimpshop.inspect_image');
    expect(rows[0]?.textContent).toContain('read only');
    expect(rows[1]?.getAttribute('data-agent-plan-step-tool')).toBe('gimpshop.add_adjustment');
    expect(rows[1]?.textContent).toContain('Brightness Contrast');
    expect(rows[2]?.getAttribute('data-agent-plan-step-tool')).toBe('gimpshop.add_adjustment');
    expect(rows[2]?.textContent).toContain('Sharpen');
    expect(within(planReview).getByTestId('agent-run-plan-allowance').textContent).toContain('authorizes 2 listed edits');
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.revision).toBe(before.revision);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history);

    await user.click(within(planReview).getByTestId('agent-run-plan-preview-consent'));
    await user.click(within(planReview).getByRole('button', { name: 'Approve Plan' }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute.mock.calls.filter(
      ([input]) => (input as { tool: string }).tool === 'gimpshop.add_adjustment',
    )).toHaveLength(2));
    expect(localExecution.execute.mock.calls.map(
      ([input]) => (input as { tool: string }).tool,
    )).toEqual([
      'gimpshop.inspect_image',
      'gimpshop.add_adjustment',
      'gimpshop.add_adjustment',
    ]);
    const milestone = await screen.findByRole('region', { name: 'Milestone review' });
    expect(milestone.textContent).toContain(agentAdjustmentProposalTitle('brightness-contrast'));
    expect(milestone.textContent).toContain(agentAdjustmentProposalTitle('sharpen'));
    expect(milestone.textContent).toContain('brightness: 0.2');
    expect(milestone.textContent).toContain('contrast: 0.1');
    expect(milestone.textContent).toContain(`${agentProposalParameterLabel('stdDev')}: 0.9`);
    expect(within(milestone).getAllByRole('button', { name: /^Keep Edit Turn \d+ · /u })).toHaveLength(2);
    expect(milestone.querySelectorAll('[data-agent-outcome-verdict="pass"]')).toHaveLength(2);
    expect(actions.inspectImage).toHaveBeenCalledTimes(4);
    await user.click(within(milestone).getByRole('button', {
      name: new RegExp(`^Keep Edit Turn \\d+ · ${agentAdjustmentProposalTitle('sharpen')}$`, 'u'),
    }));
    await waitFor(() => expect(within(milestone).getAllByRole('button', { name: /^Keep Edit Turn \d+ · /u })).toHaveLength(1));
    expect(document.querySelector('[data-agent-run-stage]')?.getAttribute('data-agent-run-stage')).toBe('finished');
    await user.click(within(milestone).getByRole('button', {
      name: new RegExp(`^Keep Edit Turn \\d+ · ${agentAdjustmentProposalTitle('brightness-contrast')}$`, 'u'),
    }));
    expect(localExecution.execute.mock.calls.filter(
      ([input]) => (input as { tool: string }).tool === 'gimpshop.add_adjustment',
    ).map(([input]) => (input as { args: unknown }).args)).toEqual([
      { action: 'add', target: 'document', op: 'brightness-contrast', params: { brightness: 0.2, contrast: 0.1 } },
      { action: 'add', target: 'document', op: 'sharpen', params: { stdDev: 0.9 } },
    ]);
    expect(useEditorStore.getState().document?.revision).toBe((before.revision ?? 0) + 2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history + 2);
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it.each([
    ['repeated numeric adjustment', 'Add an Exposure adjustment to the whole image with exposure 0.2, then add an Exposure adjustment to the whole image with exposure 0.5.'],
    ['conflicting numeric adjustment', 'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.5.'],
    ['equal conflicting numeric adjustment', 'Add an Exposure adjustment to the whole image with exposure 0.2 followed by another Exposure adjustment to the whole image with exposure 0.2.'],
    ['conflicting numeric effect', 'Add a clarity effect with amount 0.3 followed by another amount 0.5 and radius 40.'],
    ['repeated explicit zero-parameter effect', 'Apply an invert filter to the whole image, then apply another invert filter to the whole image.'],
    ['plus-joined complete document edits', 'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 contrast 0.1.'],
    ['plus-joined edits with a canonical numeric continuation', 'Apply an invert filter to the whole image plus add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.1.'],
  ] as const)('refuses a %s in Plan pace before a local read or edit', async (_name, goal) => {
    const document = installDocument();
    installLocalToolExecution({
      'luminance-percentiles': { p01: 500, p50: 4000, p99: 9500 },
    });
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(intakePaceRadio('plan'));
    expect(intakePaceRadio('plan').checked).toBe(true);
    const beforeHistory = useEditorStore.getState().history.undoStack.length;

    await typeGoalAndPrepare(user, goal);
    await user.click(screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }));

    await screen.findByTestId('agent-run-local-planner-notice', undefined, {
      timeout: 4000,
    });
    expect(screen.queryByTestId('agent-run-plan-review')).toBeNull();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(beforeHistory);
    expect(
      (screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement)
        .value,
    ).toBe(goal);
  });

  // ── CR2: direction words become visible shipped values ──────────────────
  it('turns a direction-only keyless goal into a preset plan showing the shipped values', async () => {
    const document = installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    const before = {
      revision: useEditorStore.getState().document?.revision,
      history: useEditorStore.getState().history.undoStack.length,
    };

    // Plain direction, no number, and Plan Mode deliberately NOT armed.
    expect(intakePaceRadio('plan').checked).toBe(false);
    await typeGoalAndPrepare(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );

    const planReview = await screen.findByTestId('agent-run-plan-review');
    const planRows = planReview.querySelectorAll('li[data-agent-plan-step-tool]');
    expect(planRows).toHaveLength(2);
    expect(planRows[0]?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'read-only',
    );
    // The repository's own label and every concrete value, before approval.
    const preset = planRows[1]?.querySelector(
      "[data-testid='agent-run-plan-step-preset']",
    );
    expect(preset?.textContent).toContain('Warm slightly');
    expect(preset?.textContent).toContain('shipped preset values');
    expect(preset?.textContent).toContain('temperature');
    expect(preset?.textContent).toContain('0.18');
    expect(preset?.textContent).toContain('tint');
    expect(preset?.textContent).toContain('0.04');
    // The read row carries no preset: only the one mutation does.
    expect(
      planRows[0]?.querySelector("[data-testid='agent-run-plan-step-preset']"),
    ).toBeNull();

    // Nothing ran, nothing was refused, and nothing left the browser.
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(screen.queryByTestId('agent-run-local-planner-notice')).toBeNull();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().document?.revision).toBe(before.revision);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(
      before.history,
    );

    // The standing preview-consent checkbox is present with the local copy,
    // sits between the step list and the buttons, and gates nothing.
    const previewConsent = screen.getByTestId(
      'agent-run-plan-preview-consent',
    ) as HTMLInputElement;
    expect(previewConsent.checked).toBe(false);
    expect(previewConsent.parentElement?.textContent).toContain(
      AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    );
    const approve = within(planReview).getByRole('button', {
      name: 'Approve Plan',
    }) as HTMLButtonElement;
    expect(approve.disabled).toBe(false);
    expect(
      within(planReview).getByRole('button', { name: 'Decline Plan' }),
    ).toBeTruthy();
  });

  it('never substitutes a preset for a stated-but-unusable number', async () => {
    installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    // 500 is far outside the temperature bound. It must never quietly become
    // the shipped 0.18: an attempted value is refused, never replaced. The
    // goal therefore stays on its ordinary observe-then-refuse path and no
    // preset plan is ever offered.
    await typeGoalAndPrepare(user, 'Make it warmer 500.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 });
    expect(screen.queryByTestId('agent-run-plan-review')).toBeNull();
    expect(screen.queryByTestId('agent-run-plan-step-preset')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  // ── CR2b: the on-canvas moment for a plan-card proposal ─────────────────
  it('stages the preset plan on the canvas while the card is pending, and clears it before approval resumes the run', async () => {
    const document = installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    const actions = canvasReplyActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    const before = {
      revision: useEditorStore.getState().document?.revision,
      history: useEditorStore.getState().history.undoStack.length,
    };

    await typeGoalAndPrepare(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    const planReview = await screen.findByTestId('agent-run-plan-review');

    await waitFor(() =>
      expect(actions.previewTransientDocument).toHaveBeenCalled(),
    );
    const show = actions.previewTransientDocument.mock.calls[0]![0] as {
      kind: string;
      ownerToken: string;
      sourceDocument: Document;
      previewDocument: Document;
      affectedEffectNodeIds: readonly string[];
    };
    expect(show.kind).toBe('show');
    // The plan card's own lineage token, never the proposal one.
    expect(show.ownerToken.startsWith('canvas-reply-plan:')).toBe(true);
    // Fenced against the exact live document object CR1 admits against.
    expect(show.sourceDocument).toBe(document);
    expect(show.previewDocument).not.toBe(document);
    expect(show.previewDocument.id).toBe(document.id);
    expect(show.previewDocument.revision).toBe(document.revision);
    // The staged after-state of the one mutating step: the shipped preset's
    // colour-temperature adjustment, added to the document, uncommitted.
    expect(show.previewDocument.layers).toHaveLength(
      document.layers.length + 1,
    );
    const stagedNodes = show.previewDocument.layers.flatMap((layer) =>
      layer.effects.map((node) => node.type),
    );
    expect(stagedNodes).toContain('color-temperature');

    // Nothing was applied: the store, its revision, and History are untouched.
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().document?.revision).toBe(before.revision);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(
      before.history,
    );
    expect(localExecution.execute).not.toHaveBeenCalled();

    // The accessible twin is mounted beside the card, naming the shipped
    // preset and the plan's own target in closed local copy.
    const chip = screen.getByRole('button', {
      name: `${AGENT_CANVAS_REPLY_TRIGGER_COPY} — ${agentCanvasReplyAccessibleNameV1(
        'Warm slightly',
        'The whole document',
      )}`,
    });
    expect(chip.getAttribute('aria-haspopup')).toBe('listbox');
    // ... and the desktop column still carries exactly one approval control.
    expect(screen.getAllByRole('button', { name: 'Approve Plan' })).toHaveLength(1);

    // Its listbox is the one host's listbox, carrying the plan's own group.
    await user.click(chip);
    const listbox = screen.getByRole('listbox');
    expect(
      within(listbox).getByRole('group', {
        name: AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY,
      }),
    ).toBeTruthy();
    expect(
      within(listbox).getByText(AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY),
    ).toBeTruthy();
    expect(
      within(listbox).getByText(AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY),
    ).toBeTruthy();
    await user.keyboard('{Escape}');

    await user.click(
      within(planReview).getByRole('button', { name: 'Approve Plan' }),
    );

    const clear = actions.previewTransientDocument.mock.calls.find(
      ([request]) => (request as { kind: string }).kind === 'clear',
    )?.[0] as { kind: string; ownerToken: string; leaseToken: string };
    expect(clear, 'approval ends the exact lease').toBeTruthy();
    expect(clear.ownerToken).toBe(show.ownerToken);
    expect(clear.leaseToken).toBe('lease-1');
    // The run resumed on the approved plan and reached the plan's own baseline
    // read for review. A read has nothing to show, so the canvas goes back to
    // the committed document and stays there: the plan's frame is never
    // re-asserted over the decision that ended it.
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 5_000 });
    expect(screen.queryByTestId('agent-run-plan-review')).toBeNull();
    expect(
      actions.previewTransientDocument.mock.calls
        .map(([request]) => (request as { kind: string }).kind)
        .filter((kind) => kind === 'show'),
    ).toHaveLength(1);
    expect(
      window.document.querySelector('[data-agent-canvas-reply-controls="true"]'),
    ).toBeNull();
  });

  // ── CR3c: the handle on the plan card seat ──────────────────────────────
  /**
   * The program's headline moment, end to end: "warmer" → the photo warms →
   * drag the handle → the card re-displays what will run → Approve Plan → one
   * edit, one undo. cr2's preset-born step is `defer-to-milestone`, so this
   * card is the LAST review at which a magnitude can still be authored.
   */
  it('carries a strength released on the plan card through Approve Plan into one scaled edit', async () => {
    installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    const actions = railCapableCanvasActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    const before = {
      revision: useEditorStore.getState().document?.revision ?? 0,
      history: useEditorStore.getState().history.undoStack.length,
    };

    await typeGoalAndPrepare(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    const planReview = await screen.findByTestId('agent-run-plan-review');
    // The card starts by displaying the shipped preset values, as it always has.
    const presetRow = within(planReview).getByTestId('agent-run-plan-step-preset');
    expect(presetRow.getAttribute('data-agent-plan-step-released')).toBe('false');
    expect(presetRow.textContent).toContain('0.18');

    // The rail mounts on the plan seat and settles on the staged frame.
    const thumb = await screen.findByRole('slider', {
      name: AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
    });
    await waitFor(() => expect(thumb.getAttribute('aria-valuetext')).toMatch(/^100% strength\./));

    // One captured gesture authors one magnitude. It approves nothing.
    thumb.focus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    await waitFor(() => expect(thumb.getAttribute('aria-valuetext')).toMatch(/^102% strength\./));
    await user.keyboard('{Enter}');

    // The card now states what will run — and keeps the shipped values as the
    // labelled 100% reference.
    await waitFor(() =>
      expect(
        within(planReview)
          .getByTestId('agent-run-plan-step-preset')
          .getAttribute('data-agent-plan-step-released'),
      ).toBe('true'));
    const released = within(planReview).getByTestId('agent-run-plan-step-preset');
    expect(released.textContent).toContain(agentPlanStepReleasedAtV1('102%'));
    // 0.18 × 1.02, from the registry's own derived value — the exact number
    // the rail's readout was showing when the operator let go.
    expect(released.textContent).toContain('0.1836');
    expect(
      within(planReview).getByTestId('agent-run-plan-step-preset-reference').textContent,
    ).toContain('temperature 0.18');
    // Still nothing applied: a release on this seat resolves no decision.
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.revision).toBe(before.revision);

    // The labelled press is what approves — the plan's baseline read reaches
    // review first, then the preset-born step merges click-free.
    await user.click(within(planReview).getByRole('button', { name: 'Approve Plan' }));
    const approve = await screen.findByRole('button', { name: 'Approve' }, { timeout: 5_000 });
    await user.click(approve);

    await waitFor(() => {
      expect(
        localExecution.execute.mock.calls.some(
          ([input]) => (input as { tool: string }).tool === 'gimpshop.add_adjustment',
        ),
      ).toBe(true);
    }, { timeout: 5_000 });
    const act = localExecution.execute.mock.calls
      .map(([input]) => input as { tool: string; args?: Record<string, unknown> })
      .find((input) => input.tool === 'gimpshop.add_adjustment');
    const params = (act?.args?.['params'] ?? {}) as Record<string, unknown>;
    // The RELEASED values executed, not the shipped ones.
    expect(params['temperature']).toBeCloseTo(0.1836, 6);
    expect(params['temperature']).not.toBe(0.18);
    // One ordinary edit: one revision, one undo entry.
    await waitFor(() =>
      expect(useEditorStore.getState().document?.revision).toBe(before.revision + 1));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history + 1);
  });

  /**
   * CR3d / ADR 0069 — the proposal seat's sibling of the case above, and the
   * whole of Cut 2 end to end.
   *
   * cr3b had to refuse this exact gesture: a keyless proposal review that no
   * approved plan step and no plan card backs had no lawful numeric-authorship
   * channel, so the rail auditioned and said so. ADR 0069 (Accepted
   * 2026-09-03, keyless-only) opened one — and this drives every link of it in
   * one run: the rail mints an `unplanned-keyless` token against a displayed
   * frame, the release resolves the review, the run loop consumes the token
   * with NO plan transition stated, the execution policy accepts the released
   * magnitude in place of the literal the goal never carried, and one ordinary
   * checked edit commits.
   *
   * The goal states 50%. Nothing anywhere states 40%, which is what makes the
   * executed value evidence rather than coincidence: it is the operator's hand
   * on the displayed pixels, and it is the number that runs.
   */
  it('carries an unplanned keyless release through one proposal review into one scaled edit', async () => {
    installDocument();
    installLocalToolExecution();
    const actions = railCapableCanvasActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    const before = {
      revision: useEditorStore.getState().document?.revision ?? 0,
      history: useEditorStore.getState().history.undoStack.length,
    };

    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    // A proposal review, not a plan card: this seat has no plan at all, which
    // is precisely the case ADR 0069 is about.
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.queryByTestId('agent-run-plan-review')).toBeNull();

    const thumb = await screen.findByRole('slider', {
      name: AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
    });
    await waitFor(() => expect(thumb.getAttribute('aria-valuetext')).toMatch(/^100% strength\./));

    // One captured gesture authors one magnitude, and on THIS seat the release
    // resolves the review in the same breath (cr3b's declared AX33 § 3.5
    // narrowing). 120% of a 50% opacity is 40%, scaled from the fully-opaque
    // baseline the derivation uses.
    thumb.focus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    await waitFor(() => expect(thumb.getAttribute('aria-valuetext')).toMatch(/^102% strength\./));
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(
        localExecution.execute.mock.calls.some(
          ([input]) => (input as { tool: string }).tool === 'gimpshop.set_layer_properties',
        ),
      ).toBe(true);
    }, { timeout: 5_000 });
    const act = localExecution.execute.mock.calls
      .map(([input]) => input as { tool: string; args?: Record<string, unknown> })
      .find((input) => input.tool === 'gimpshop.set_layer_properties');
    // The RELEASED value executed, and it is not the proposed one. The goal
    // said 50%; the operator's hand said something else, and the policy proved
    // that something else from the token rather than from the sentence.
    expect(act?.args?.['opacityBps']).not.toBe(5_000);
    expect(act?.args?.['opacityBps']).toBe(4_900);
    // One ordinary edit: one revision, one undo entry, nothing else.
    await waitFor(() =>
      expect(useEditorStore.getState().document?.revision).toBe(before.revision + 1));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history + 1);
  });

  // ── CR8a-feed: the critics speak about the frame the host is displaying ──
  /**
   * The evidence half of cr8a. cr8a landed the projection, the voices and the
   * one mount, inert because nothing supplied `frameMeasurements`; this is the
   * workspace supplying them from the two ports that already exist — the
   * committed document through the shipped store-bound `inspectImage`, and the
   * SPECULATIVE frame through cr3b's displayed-frame readback, which is the
   * consumer that seam's own docblock names.
   *
   * The asymmetry is the whole test: the committed document clips nothing and
   * the displayed frame clips 2.4% of its highlights, so a reading may only
   * appear if the feed read the right document for each half. Swapping the two
   * halves inverts the subtraction and the finding disappears — the mutation
   * this lane's verification runs.
   */
  it('speaks a measured clipping reading about the displayed frame, and withdraws it when the handle moves', async () => {
    installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    const displayed = { displayedHighlightsBp: 240 };
    const actions = criticCapableCanvasActions(displayed);
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    const before = {
      revision: useEditorStore.getState().document?.revision ?? 0,
      history: useEditorStore.getState().history.undoStack.length,
    };

    await typeGoalAndPrepare(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByTestId('agent-run-plan-review');

    // The reading, in the region CR8 owns — outside CR1's listbox. Found
    // *within* the region on one DOM snapshot: the two readings (displayed
    // frame, committed source) settle asynchronously and the section is
    // re-rendered between them, so a voice node captured before the region
    // was queried can be a detached predecessor on a slow runner (CI run
    // 35155061752 failed exactly that containment check with 19,027 green).
    const printer = CRITIC_VOICE_COPY_V1['highlight-clipping-introduced'];
    const isVoice = (_text: string, element: Element | null) =>
      element?.getAttribute('data-critic-code') === 'highlight-clipping-introduced';
    await waitFor(() => {
      const region = screen.getByRole('region', {
        name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
      });
      const voice = within(region).getByText(isVoice);
      expect(voice.textContent).toContain(printer.label);
      expect(voice.textContent).toContain(printer.stance);
      // 240 bp of newly clipped highlights, spoken by the evaluator's own clause.
      expect(voice.textContent).toContain('2.4%');
      // One frame is measured, so there is no honest alternative to offer and the
      // reading is text rather than a control (§ 5.1).
      expect(within(region).queryByRole('button')).toBeNull();
      expect(within(region).getByText(AGENT_CRITIC_NO_ALTERNATIVE_COPY)).toBeTruthy();
    }, { timeout: 5_000 });

    // The committed half was read against the review's own source document,
    // and the displayed half against the exact presented frame.
    expect(actions.inspectImage).toHaveBeenCalled();
    expect(actions.inspectDisplayedTransientFrame).toHaveBeenCalled();

    // Move the handle. The reading is re-derived from the NEW frame's pixels,
    // which is the half a withdrawal alone would not prove.
    const thumb = await screen.findByRole('slider', {
      name: AGENT_PROPOSAL_STRENGTH_SLIDER_LABEL_COPY,
    });
    thumb.focus();
    displayed.displayedHighlightsBp = 500;
    await user.keyboard('{ArrowUp}');
    await waitFor(
      () => expect(
        window.document
          .querySelector('[data-critic-code="highlight-clipping-introduced"]')
          ?.textContent,
      ).toContain('5.0%'),
      { timeout: 5_000 },
    );

    // And a position whose pixels no longer clip at all takes it away: the
    // reading goes with the frame it described.
    displayed.displayedHighlightsBp = 0;
    await user.keyboard('{ArrowUp}');
    await waitFor(
      () => expect(
        window.document.querySelector('[data-critic-code="highlight-clipping-introduced"]'),
      ).toBeNull(),
      { timeout: 5_000 },
    );

    // A reading is copy. Nothing above executed, committed, or approved.
    expect(localExecution.execute.mock.calls.some(
      ([input]) => (input as { tool: string }).tool === 'gimpshop.add_adjustment',
    )).toBe(false);
    expect(useEditorStore.getState().document?.revision).toBe(before.revision);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history);
  });

  it('ends the staged frame when the plan is declined, without a revision or history change', async () => {
    const document = installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    const actions = canvasReplyActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));

    await typeGoalAndPrepare(user, 'Make it a little warmer.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    const planReview = await screen.findByTestId('agent-run-plan-review');
    await waitFor(() =>
      expect(actions.previewTransientDocument).toHaveBeenCalled(),
    );

    await user.click(
      within(planReview).getByRole('button', { name: 'Decline Plan' }),
    );

    expect(
      actions.previewTransientDocument.mock.calls.some(
        ([request]) => (request as { kind: string }).kind === 'clear',
      ),
    ).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('offers no staged frame at all when a mutating plan step names no shipped preset', async () => {
    installDocument();
    installLocalToolExecution({
      'channel-means': { red: 6000, green: 5000, blue: 4500 },
    });
    const actions = canvasReplyActions();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));

    // The composite recipe's mutating steps carry literal args, not preset
    // ids, so there is no reviewable act before approval for them. Staging
    // only the steps that happen to resolve would show fewer edits than
    // `Approve Plan` grants, so the whole frame is refused.
    await typeGoalAndPrepare(user, 'Give this a warm vintage look.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    const planReview = await screen.findByTestId('agent-run-plan-review');
    expect(
      planReview.querySelectorAll('li[data-agent-plan-step-tool]').length,
    ).toBeGreaterThan(2);

    expect(actions.previewTransientDocument).not.toHaveBeenCalled();
    expect(screen.queryByTestId('agent-run-plan-step-preset')).toBeNull();
    expect(
      window.document.querySelector('[data-agent-canvas-reply-controls="true"]'),
    ).toBeNull();
  });

  /**
   * FIX1 lane FLAKEFIX — the mount route probe must not overwrite a terminal
   * run status.
   *
   * `checkCompanion` writes the same `statusCode` the run itself writes, and
   * the CR9b kept-canary witness is derived from that one code. Under load the
   * probe's terminal write lands after an explicit Keep, which revokes a
   * witness by an event ADR 0075 Decision 3 does not list and leaves the
   * "apply this to the rest" gate closed for the rest of the session.
   */
  it('keeps the kept-canary witness when the route probe answers after Keep', async () => {
    installDocument();
    installLocalToolExecution();
    // The probe hangs on its first await until this run has been kept, which
    // is the load-induced ordering reproduced 8 times in 60 browser runs.
    let answerRouteProbe = () => {};
    companion.getStatus.mockReturnValue(
      new Promise((resolve) => {
        answerRouteProbe = () => resolve({ ready: false });
      }),
    );
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 4000 }),
    );
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Keep Result' },
        { timeout: 4000 },
      ),
    );
    await waitFor(() => expect(runStatusCode()).toBe('result-kept'));
    expect(keptCanaryWitnessAtSeam()).toContain('result-kept');

    await act(async () => {
      answerRouteProbe();
      await Promise.resolve();
    });
    // The probe has answered in full: the companion is unavailable, and the
    // provider-facing surface says so.
    await waitFor(() =>
      expect(
        window.document
          .querySelector('[data-agent-run]')
          ?.getAttribute('data-agent-run'),
      ).toBe('unavailable'),
    );
    // Nothing about the kept result changed, so neither the run status nor the
    // witness the rollout gate reads may change either.
    expect(runStatusCode()).toBe('result-kept');
    expect(keptCanaryWitnessAtSeam()).toContain('result-kept');
  }, 20000);

  // The other direction of the same guard: with no Keep verdict to protect,
  // the probe still reports the route it found. A guard that held the status
  // code against the probe in general would leave this surface saying
  // "Checking…" forever.
  it('still reports an unavailable route when no result has been kept', async () => {
    installDocument();
    let answerRouteProbe = () => {};
    companion.getStatus.mockReturnValue(
      new Promise((resolve) => {
        answerRouteProbe = () => resolve({ ready: false });
      }),
    );
    renderWorkspace();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    expect(runStatusCode()).not.toBe('companion-unavailable');

    await act(async () => {
      answerRouteProbe();
      await Promise.resolve();
    });
    await waitFor(() => expect(runStatusCode()).toBe('companion-unavailable'));
    expect(keptCanaryWitnessAtSeam()).toBe('');
  });
});

/*
 * ── CR1: the canvas is the reply ────────────────────────────────────────────
 *
 * The keyless base route, end to end from the shape the review card actually
 * builds: `proposalPreviewableRequest` maps a validated proposal onto the
 * closed previewable request, and the pure mapper derives the exact
 * prospective document from it. Nothing below executes or touches the store.
 */

// jsdom gives `import.meta.url` an http scheme, so this reads by path.
const workspaceSource = readFileSync(
  join(import.meta.dirname ?? __dirname, 'AgentRunWorkspace.tsx'),
  'utf8',
);
const planReviewSource = readFileSync(
  join(process.cwd(), 'src/ui/automation/agentRun/plan/useAgentPlanReviewCandidate.ts'),
  'utf8',
);
const planCandidateSource = readFileSync(
  join(process.cwd(), 'src/ui/automation/agentRun/plan/agentPlanReviewCandidate.ts'),
  'utf8',
);

function canvasReplyFixture(): Document {
  const raster = createRasterLayer({ id: 'raster-layer', name: 'Photo', width: 20, height: 20 });
  const group = createGroupLayer({ id: 'group-layer', name: 'Group', width: 20, height: 20 });
  const document = createDocument({
    id: 'private-document',
    name: 'Private',
    width: 20,
    height: 20,
    layers: [raster, group],
    activeLayerId: raster.id,
  });
  document.revision = 8;
  return document;
}

function canvasReplyToolCall(tool: string, args: Record<string, unknown>): AgentProposalV1 {
  return { kind: 'tool-call', tool, args } as unknown as AgentProposalV1;
}

const ROUTE_MATRIX: readonly (readonly [string, (document: Document) => AgentProposalV1])[] = [
  ['manage-effect · document target · add', () => canvasReplyToolCall('gimpshop.manage_effect', { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } })],
  ['manage-effect · layer target · add', () => canvasReplyToolCall('gimpshop.manage_effect', { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } })],
  ['manage-effect · layer target · update', () => canvasReplyToolCall('gimpshop.manage_effect', { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0.45 } })],
  ['manage-effect · layer target · toggle', () => canvasReplyToolCall('gimpshop.manage_effect', { action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false })],
  ['manage-effect · layer target · remove', () => canvasReplyToolCall('gimpshop.manage_effect', { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' })],
  ['add-adjustment · document target', () => canvasReplyToolCall('gimpshop.add_adjustment', { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } })],
  ['add-adjustment · raster layer target', () => canvasReplyToolCall('gimpshop.add_adjustment', { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } })],
  ['add-adjustment · group layer target', () => canvasReplyToolCall('gimpshop.add_adjustment', { action: 'add', target: 'layer', layer: 'layer-2', op: 'exposure', params: { exposure: 0.5 } })],
  ['set-layer-properties · visibility', () => canvasReplyToolCall('gimpshop.set_layer_properties', { layer: 'layer-1', visible: false })],
  ['set-layer-properties · opacity', () => canvasReplyToolCall('gimpshop.set_layer_properties', { layer: 'layer-1', opacityBps: 4_200 })],
  ['set-layer-properties · blend mode', () => canvasReplyToolCall('gimpshop.set_layer_properties', { layer: 'layer-1', blendMode: 'multiply' })],
  ['set-layer-properties · combined', () => canvasReplyToolCall('gimpshop.set_layer_properties', { layer: 'layer-1', visible: false, opacityBps: 2_500, blendMode: 'screen' })],
];

describe('local-planner canvas route family matrix', () => {
  it.each(ROUTE_MATRIX)('derives %s from the request the review card builds', (_name, build) => {
    const document = canvasReplyFixture();
    document.layers[0]!.effects = [createAdjustmentNode('vibrance')];
    const request = proposalPreviewableRequest(build(document), document);

    expect(request, 'the review card offers this family a preview request').not.toBeNull();
    const derived = deriveAgentProposalPreviewDocumentV1(document, request!);

    expect(derived.code).toBe('derived');
    if (derived.code !== 'derived') return;
    expect(derived.document).not.toBe(document);
    expect(derived.document.revision).toBe(document.revision);
    // Derivation moves no active layer and installs no selection.
    expect(derived.document.activeLayerId).toBe(document.activeLayerId);
    expect(derived.document.selection).toBe(document.selection);
  });

  it('offers no request at all for a family the review card refuses', () => {
    const document = canvasReplyFixture();

    for (const tool of [
      'gimpshop.transform_raster_layer',
      'gimpshop.manage_selection',
      'gimpshop.resize_canvas',
      'gimpshop.apply_recipe',
      'gimpshop.add_text_layer',
      'gimpshop.manage_layer_stack',
      'gimpshop.apply_portable_look',
      'gimpshop.transform_layer',
      'gimpshop.revert_last_agent_change',
    ]) {
      expect(proposalPreviewableRequest(canvasReplyToolCall(tool, { layer: 'layer-1' }), document), tool).toBeNull();
    }
  });
});

describe('local-planner canvas route wiring', () => {
  it('keys on the run source the run actually ran with, never on a default or a build flag', () => {
    expect(workspaceSource).toContain("if (runSourceLive !== 'local-planner') return null;");
    // The default source is Gemini wherever the companion is compiled in, so a
    // flag- or default-derived fork would silently change provider seats.
    expect(workspaceSource).not.toContain("__LOCAL_AI_COMPANION__ ? 'local-planner'");
  });

  it('never falls back into the disposable branch when derivation refuses', () => {
    // CR2b widened the anchor from the proposal call to the assignment itself,
    // because the route now derives a proposal OR a staged plan and the old
    // needle stopped matching. A stale needle here does not go red — it slices
    // an empty string and passes on nothing — so the slice is asserted to be
    // real, and to contain both derivations, before the ban is applied.
    const route = workspaceSource.slice(
      workspaceSource.indexOf('const derived ='),
      workspaceSource.indexOf("setCanvasReply(describe(outcome.code === 'occupied'"),
    );
    expect(route.length, 'the derivation route must be found, not sliced away').toBeGreaterThan(200);
    expect(route).toContain('deriveAgentProposalPreviewDocumentV1(');
    expect(route).toContain('deriveAgentPlanPreviewDocumentV1(');
    for (const banned of ['requestPreview', 'withRevertedDocumentState', 'snapshotComposite', 'executeAgent'] as const) {
      expect(route, `a refused derivation must not reach ${banned}`).not.toContain(banned);
    }
  });

  it('clears the exact frame before the unchanged approval resolver runs', () => {
    const resolver = workspaceSource.slice(
      workspaceSource.indexOf('const resolvePendingProposalReview = useCallback('),
      workspaceSource.indexOf('const awaitProposalReview = useCallback('),
    );
    expect(resolver.indexOf('clearCanvasReplyFrame()')).toBeLessThan(resolver.indexOf('pending.resolve(decision)'));
    // The approval callback itself is untouched.
    expect(resolver).toContain('pending.resolve(decision);');
  });

  it('builds an owner token from local fields only, and never persists it', () => {
    expect(workspaceSource).toContain('`canvas-reply:${runIdRef.current ?? \'no-run\'}:${pending.actionId}:${pending.document.id}:${pending.document.revision.toString()}`');
    expect(workspaceSource).not.toContain('canvasReplyLeaseRef.current)');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB'] as const) {
      expect(workspaceSource.slice(workspaceSource.indexOf('── CR1'), workspaceSource.indexOf('── CR1') + 12_000))
        .not.toContain(banned);
    }
  });

  it('revokes the frame on goal edit, resolution, source change, and unmount', () => {
    expect(workspaceSource).toContain('clearCanvasReplyFrame();\n    setCanvasReply(null);\n    revokePreviewConsentGrants();');
    expect(workspaceSource).toContain('useEffect(() => () => clearCanvasReplyFrame(), [clearCanvasReplyFrame]);');
    expect(workspaceSource).toContain('if (canvasReplyOffer) return;\n    clearCanvasReplyFrame();');
  });

  // ── CR2b: the plan card's seat on the same route ────────────────────────
  it('clears the exact plan frame before the unchanged plan resolver answers', () => {
    expect(workspaceSource).toContain('} = useAgentPlanReviewCandidate({');
    expect(workspaceSource).toContain('clearCanvasRef: clearCanvasReplyFrameRef,');
    const resolver = planReviewSource.slice(
      planReviewSource.indexOf('const finish = (decision: AgentPlanReviewResultV1)'),
      planReviewSource.indexOf('const abort ='),
    );
    expect(resolver.length, 'the plan resolver must be found').toBeGreaterThan(200);
    // `indexOf` returns -1 for an absent needle, and -1 is less than every
    // real index — so "before" must be asserted on a needle proven present,
    // or deleting the clear outright would read as ordering it first.
    const clearAt = resolver.indexOf('clearCanvasRef.current()');
    const resolveAt = resolver.indexOf('resolve(decision)');
    expect(clearAt, 'the plan resolver must end the frame').toBeGreaterThan(-1);
    expect(resolveAt, 'the plan resolver must still answer').toBeGreaterThan(-1);
    expect(clearAt).toBeLessThan(resolveAt);
    expect(resolver).toContain('if (pendingRef.current?.resolve === finish)');
    expect(resolver).toContain('resolve(decision);');
    expect(planReviewSource).toContain('resolve: finish,');
    expect(planReviewSource).toContain('pending.resolve(');
  });

  it('builds the plan owner token from local fields only, and never persists it', () => {
    expect(workspaceSource).toContain(
      "ownerToken: `canvas-reply-plan:${runIdRef.current ?? 'no-run'}:${plan.actionId}:${plan.document.id}:${plan.document.revision.toString()}${pendingPlanReview?.candidate ? `:candidate-${pendingPlanReview.candidateRevision}` : ''}`",
    );
  });

  it('refuses a partial plan frame rather than staging only the steps that resolve', () => {
    // APS1: follow the explicit plan-module import before moving the pure
    // builder. The workspace call-site gate below remains local to its owner.
    const extracted = workspaceSource.includes(
      "from '@/ui/automation/agentRun/plan/agentPlanCanvasStaging'",
    );
    const stagingPath = join(process.cwd(), 'src/ui/automation/agentRun/plan/agentPlanCanvasStaging.ts');
    const moduleSource = existsSync(stagingPath) ? readFileSync(stagingPath, 'utf8') : '';
    const stagingSource = extracted ? moduleSource : workspaceSource;
    const declaration = 'export function agentPlanCanvasStagingV1(';
    expect(workspaceSource.includes(declaration), 'only one module owns the builder').toBe(!extracted);
    expect((workspaceSource + moduleSource).split(declaration)).toHaveLength(2);
    expect(stagingSource.split(declaration)).toHaveLength(2);
    const start = stagingSource.indexOf(declaration);
    const end = stagingSource.indexOf('\n}\n', start);
    expect(start, 'the staging builder must be found').toBeGreaterThan(-1);
    expect(end, 'the module-level function must have a closing brace').toBeGreaterThan(start);
    const staging = stagingSource.slice(start, end + 3);
    // One mutating step with no reviewable act refuses the whole frame: a
    // partial frame would show fewer edits than `Approve Plan` grants.
    expect(staging).toContain('if (!resolution || resolution.actArgsNeedActiveLayer) return null;');
    expect(staging).toContain('if (!request) return null;');
    // Read-only steps are skipped, never faked into the staged shape.
    expect(staging).toContain('if (!step.mutates) continue;');
    // It builds requests through the one shared review-card mapper.
    expect(staging).toContain('proposalPreviewableRequest(');
  });

  it('keeps every provider plan card byte-identical by gating the frame twice', () => {
    expect(workspaceSource).toContain(
      "runSourceRef.current === 'local-planner' && instantGrantRef.current !== null\n              ? agentPlanCanvasStagingV1(",
    );
    expect(workspaceSource).toContain("stageCanvas: runSourceRef.current === 'local-planner',");
    expect(planCandidateSource).toContain('const staged = source.stageCanvas\n    ? agentPlanCanvasStagingV1(');
    expect(workspaceSource).toContain("if (runSourceLive !== 'local-planner') return null;");
  });

  it('waits for effective peek before touching the canvas on a phone', () => {
    expect(workspaceSource).toContain(
      "!canvasReplyPeek.sheetPresentation || canvasReplyPeek.effectiveSheetMode === 'peek'",
    );
    // Focus lands on the peek host region, never on Approve.
    expect(workspaceSource).toContain('canvasReplyPeekHost.focus({ preventScroll: true });');
    // The effect body only — the comment above it says "never to Approve",
    // and the likeliest place a banned token appears is the note banning it.
    const focusEffect = workspaceSource.slice(
      workspaceSource.indexOf("if (canvasReplyEffectiveSheetMode !== 'peek'"),
      workspaceSource.indexOf('canvasReplyPresentation?.status]);'),
    );
    expect(focusEffect).not.toContain('Approve');
    expect(focusEffect).not.toContain('primary');
  });
});

/* ── CR5a: the refusal fan ────────────────────────────────────────────────── */

describe('the refusal fan', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    companion.getStatus.mockResolvedValue({ ready: false });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  async function refuseAndFan(actions = canvasReplyActions()) {
    const document = installDocument();
    installLocalToolExecution();
    renderWorkspace({}, actions);
    const user = userEvent.setup();
    await typeGoalAndPrepare(user, 'Make it pop somehow.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByTestId('agent-run-local-planner-notice', undefined, {
      timeout: 4000,
    });
    const fan = await screen.findByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL });
    const options = within(fan).getAllByRole('radio');
    localExecution.execute.mockClear();
    return { actions, document, options, user };
  }

  it('auditions on the live canvas and writes nothing at all', async () => {
    const { actions, document, options, user } = await refuseAndFan();
    const undoBefore = useEditorStore.getState().history.undoStack.length;
    await user.hover(options[0]!);
    await waitFor(() =>
      expect(actions.previewTransientDocument.mock.calls.some(
        (call: unknown[]) => (call[0] as { kind: string }).kind === 'show',
      )).toBe(true));
    const show = actions.previewTransientDocument.mock.calls.find(
      (call: unknown[]) => (call[0] as { kind: string }).kind === 'show',
    )![0] as { sourceDocument: Document; previewDocument: Document; ownerToken: string };
    // The exact live object, and a derived document at the same revision.
    expect(show.sourceDocument).toBe(useEditorStore.getState().document);
    expect(show.previewDocument.revision).toBe(document.revision);
    // Zero authority spent: no execution, no provider call, no History.
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(undoBefore);
  });

  it('commits exactly one checked edit through the local executor', async () => {
    const { options, user } = await refuseAndFan();
    await user.hover(options[0]!);
    await user.click(options[0]!);
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledTimes(1));
    const call = localExecution.execute.mock.calls[0]![0] as {
      tool: string;
      args: { layer: string; presetId: string };
    };
    // The checked local executor, the shipped portable-Look tool, and the
    // audited snapshot id the person actually auditioned.
    expect(call.tool).toBe('gimpshop.apply_portable_look');
    expect(call.args.presetId).toBe('clarity-pop');
    expect(call.args.layer.length).toBeGreaterThan(0);
    expect(companion.requestTurn).not.toHaveBeenCalled();
    // One session, one commit: the options retire with the frame they described.
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL })).toBeNull());
    await user.keyboard('{Enter}');
    expect(localExecution.execute).toHaveBeenCalledTimes(1);
  });

  it('applies nothing when the document moves between the audition and the press', async () => {
    const { document, options, user } = await refuseAndFan();
    await user.hover(options[0]!);
    // The exact race the click-time re-read exists for: a NEWER document
    // object, installed after the frame was admitted.
    const moved: Document = { ...document, revision: document.revision + 1 };
    useEditorStore.setState({ document: moved });
    await user.click(options[0]!);
    await waitFor(() =>
      expect(screen.getByText(/The document changed while you previewed/u)).toBeTruthy());
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(moved);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('applies nothing when the canvas refuses to admit the frame at all', async () => {
    const occupied = canvasActions() as CanvasActions & {
      previewTransientDocument: ReturnType<typeof vi.fn>;
    };
    occupied.previewTransientDocument = vi.fn(() => ({ code: 'occupied' as const }));
    const { options, user } = await refuseAndFan(occupied);
    await user.hover(options[0]!);
    await user.click(options[0]!);
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('offers no fan on a provider seat, and none for an ineligible refusal', async () => {
    installDocument();
    installLocalToolExecution();
    renderWorkspace({}, canvasReplyActions());
    const user = userEvent.setup();
    // A goal that matches no row: the refusal stands, and the fan is honestly
    // empty rather than offering generic popular Looks.
    await typeGoalAndPrepare(user, 'Rotate the canvas ninety degrees.');
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/ }),
    );
    await screen.findByTestId('agent-run-local-planner-notice', undefined, {
      timeout: 4000,
    });
    expect(screen.queryByRole('radiogroup', { name: AGENT_FAN_GROUP_LABEL })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show What It Can Do' })).toBeTruthy();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('keeps the fan out of every eager and provider-facing graph, as source', () => {
    // The workspace derives the wrapper and publishes it; it never imports the
    // fan barrel, so a run that succeeds fetches none of the surface.
    expect(workspaceSource).toContain('deriveAgentFanRefusalPresentationV1({');
    expect(workspaceSource).not.toMatch(/from '@\/ui\/automation\/agentRun\/fan'/u);
    // And the wrapper is constructed on the keyless seat alone.
    expect(workspaceSource).toContain("runSource: 'local-planner',");
  });
});
