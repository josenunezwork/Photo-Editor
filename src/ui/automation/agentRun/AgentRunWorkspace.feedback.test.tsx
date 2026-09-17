// @vitest-environment jsdom
/**
 * ADR 0031/0033 at the workspace level — the measure→feed-back loop actually
 * closes on the wire. These are the A/B proofs: with the threading removed,
 * the feedback-bearing-request assertions below fail.
 *
 * - `outcomeFeedback` (D4): the turn after an expectation evaluation carries
 *   the verdict, per-assertion before/after/delta rows, and the SIGNED
 *   shortfall the repair path already computed.
 * - `policyFeedback` (D3): a closed policy rejection teaches its pinned hint
 *   on the next turn, and two-strikes-then-end became three strikes WITH
 *   feedback — the first two identical rejections each produce a taught turn,
 *   the third ends the run exactly as before.
 * - `baselineReadResults` (D6a): pre-mutation reads survive the mutation as
 *   the baseline half of a before/after pair instead of being wiped.
 * - Multi-part verify previews (D6b, ADR 0033): the post-mutation consented
 *   observation carries the retained pre-edit preview as a labeled `before`
 *   part plus a manifest, the consent copy names what rides, and the whole
 *   multi-part observation consumes ONE visual-observation unit (pinned via
 *   the journal: exactly one new visual-observation row despite two parts).
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detachWireArrays } from '@/test/agentWireFixture';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import { createBlankDocument, type Document } from '@/model/Document';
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

vi.mock('@/lib/automation/core/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/automation/core/index')>()),
  sha256Blob: vi
    .fn()
    .mockResolvedValue(
      '8528211eaeb93d00621370ff4a5cd90e0e64b3af40c544b7de293fa8cd4c3fb6',
    ),
}));

import type { AgentTurnRequestV1 } from '@/lib/automation/agent/agentRunProtocol';
import { AgentRunWorkspace } from './AgentRunWorkspace';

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

const INSPECT_PROPOSAL = {
  args: { scope: 'document', metrics: ['luminance-percentiles'] },
  kind: 'tool-call',
  tool: 'gimpshop.inspect_image',
} as const;

/** Deterministically rejected: the goal never states a vibrance value. */
const UNPROVEN_ADJUSTMENT_PROPOSAL = {
  args: {
    action: 'add',
    layer: 'layer-1',
    op: 'vibrance',
    params: { vibrance: 0.2 },
    target: 'layer',
  },
  kind: 'tool-call',
  tool: 'gimpshop.add_adjustment',
} as const;

/** luminance p50 must rise 100–500 bp. */
const EXPECTATION_LUMINANCE_INCREASE = JSON.stringify({
  version: 'agent-outcome-expectation-v1',
  scope: 'whole-image',
  assertions: [
    { metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 500] },
  ],
});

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

/** Numeric-only inspection stub: first read p50=1000, every later read afterP50. */
function inspectingCanvasActions(afterP50: number): CanvasActions {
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

const READ_INSPECTION = {
  version: 'agent-image-inspection-v1' as const,
  scope: 'document' as const,
  sampleCount: 128,
  metrics: { 'luminance-percentiles': { p01: 100, p50: 1000, p99: 9000 } },
  digest: 'c'.repeat(64),
};

/**
 * A checked commit exactly like a local executor, plus a read branch for
 * `gimpshop.inspect_image` proposals.
 */
function installExecution() {
  localExecution.execute.mockImplementation(
    async (input: {
      readonly tool: string;
      readonly onCheckedDocumentSuccessor: (successor: Document) => void;
    }) => {
      if (input.tool === 'gimpshop.inspect_image') {
        return {
          kind: 'read',
          inspection: READ_INSPECTION,
          revision: (useEditorStore.getState().document as Document).revision,
        };
      }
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
        kind: 'committed',
        priorCheckpointConsumed: false,
        rendererAvailable: true,
        revisionAfter: successor.revision,
        revisionBefore: document.revision,
      };
    },
  );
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
  const document = createBlankDocument(32, 32, 'Mounted Agent Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(actions = canvasActions()) {
  return renderWithReviewedIntakePace(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={actions}>
          <AgentRunWorkspace executionAvailable />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

async function prepareAndApprove(
  user: ReturnType<typeof userEvent.setup>,
  goal: string,
) {
  const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
  goalInput.focus();
  await user.paste(goal);
  expect(goalInput.value).toBe(goal);
  const prepare = screen.getByRole('button', {
    name: 'Prepare Exact Preview',
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  await user.click(await screen.findByTestId('agent-run-interactive-s-consent'));
}

/** Prepares and consents to the next segment without continuing yet. */
async function prepareAndConsentNextSegment(
  user: ReturnType<typeof userEvent.setup>,
) {
  if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
    const prepare = screen.getByRole('button', {
      name: /Prepare Exact Preview|Refresh Exact Preview/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
  }
  await user.click(await screen.findByTestId('agent-run-interactive-s-consent'));
}

async function continueRun(user: ReturnType<typeof userEvent.setup>) {
  const run = screen.getByRole('button', {
    name: /Review & Continue/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(run.disabled).toBe(false));
  await user.click(run);
}

function requestAt(index: number): AgentTurnRequestV1 {
  const call = companion.requestTurn.mock.calls[index];
  expect(call).toBeTruthy();
  return call![0] as AgentTurnRequestV1;
}

describe('ADR 0031/0033 — the loop closes on the wire', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it('threads outcomeFeedback and the multi-part before/after preview into the turn after an evaluated mutation', async () => {
    const user = userEvent.setup();
    installDocument();
    installExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    // afterP50 = 1300: increase of 300 bp against range [100, 500] → pass.
    renderWorkspace(inspectingCanvasActions(1300));

    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    await screen.findByRole('heading', { name: 'Applied — Review Result' });

    // ADR 0033 consent copy: with a retained pre-edit part pending, the
    // consent surface NAMES what rides before anything is sent.
    await prepareAndConsentNextSegment(user);
    const partsCopy = await screen.findByTestId('agent-run-consent-parts');
    expect(partsCopy.textContent).toContain('the current image');
    expect(partsCopy.textContent).toContain('the pre-edit image');
    await continueRun(user);
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2), {
      timeout: 6000,
    });

    const request = requestAt(1);
    // D4 A/B proof: the evaluation's numbers ride the next request.
    expect(request.outcomeFeedback).toBeTruthy();
    expect(request.outcomeFeedback!.verdict).toBe('pass');
    expect(request.outcomeFeedback!.assertions).toEqual([
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        targetLoBp: 100,
        targetHiBp: 500,
        beforeBp: 1000,
        afterBp: 1300,
        deltaBp: 300,
        pass: true,
      },
    ]);
    expect(request.outcomeFeedback!.shortfall).toBeUndefined();
    // D6b A/B proof: the retained pre-mutation preview rides as a labeled
    // `before` part beside the fresh capture, and the manifest states both
    // plus the document coordinate mapping.
    expect(request.observation.previewManifest).toBeTruthy();
    expect(
      request.observation.previewManifest!.parts.map((part) => part.role),
    ).toEqual(['before', 'after']);
    expect(request.observation.previewManifest!.document).toEqual({
      width: 32,
      height: 32,
    });
    expect(request.previewParts).toBeTruthy();
    expect(request.previewParts!.map((part) => part.role)).toEqual(['before']);
    expect(request.previewParts![0]!.dataUrl).toBe(PNG_DATA_URL);
    // ADR 0033 budget decision: one review = ONE visual observation unit.
    // Two image parts ride this request, yet exactly one visual-observation
    // journal row was added for the whole post-mutation review.
    const visualRows = request.journal.filter(
      (entry) => entry.sideEffect === 'visual-observation' && entry.outcome === 'ok',
    );
    expect(visualRows).toHaveLength(1);
  }, 25000);

  it('carries the SIGNED shortfall on a failed expectation so the retry can adjust a parameter', async () => {
    const user = userEvent.setup();
    installDocument();
    installExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    // afterP50 = 2000: the governing delta of +1000 bp overshoots [100, 500]
    // → fail, sitting 500 bp ABOVE the nearest bound, so the signed shortfall
    // must read -500 (fall by 500), not merely "failed".
    renderWorkspace(inspectingCanvasActions(2000));

    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    await prepareAndConsentNextSegment(user);
    await continueRun(user);
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2), {
      timeout: 6000,
    });

    const request = requestAt(1);
    expect(request.outcomeFeedback).toBeTruthy();
    expect(request.outcomeFeedback!.verdict).toBe('fail');
    expect(request.outcomeFeedback!.assertions[0]).toMatchObject({
      metric: 'luminance-p50',
      beforeBp: 1000,
      afterBp: 2000,
      deltaBp: 1000,
      pass: false,
    });
    expect(request.outcomeFeedback!.shortfall).toEqual([
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        observedBp: 1000,
        targetLoBp: 100,
        targetHiBp: 500,
        shortfallBp: -500,
      },
    ]);
    expect(request.outcomeFeedback!.aggregateDistanceBp).toBe(500);
  }, 25000);

  it('threads policyFeedback with the pinned hint and ends the run on the third identical rejection', async () => {
    const user = userEvent.setup();
    installDocument();
    installExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, UNPROVEN_ADJUSTMENT_PROPOSAL)),
    );
    renderWorkspace();

    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    // Strike 1: approve, rejected by execution policy, run continues with a
    // taught grace turn.
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2), {
      timeout: 6000,
    });
    const second = requestAt(1);
    // D3 A/B proof: the closed code and its pinned hint ride the next turn.
    expect(second.policyFeedback).toEqual({
      tool: 'gimpshop.add_adjustment',
      code: 'adjustment_goal_unproven',
      hint: 'policy-hint-goal-unproven',
    });
    // Strike 2: identical rejection → still a taught turn, not a dead run.
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(3), {
      timeout: 6000,
    });
    expect(requestAt(2).policyFeedback).toEqual(second.policyFeedback);
    // Strike 3: the run ends exactly as the old second strike did.
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-agent-run-stage]')
          ?.getAttribute('data-agent-run-stage'),
      ).toBe('finished'),
    );
    expect(companion.requestTurn).toHaveBeenCalledTimes(3);
    expect(localExecution.execute).not.toHaveBeenCalled();
  }, 25000);

  it('preserves pre-mutation reads as baselineReadResults instead of wiping them', async () => {
    const user = userEvent.setup();
    installDocument();
    installExecution();
    let dispatches = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        dispatches += 1;
        return Promise.resolve(
          responseFor(
            request,
            dispatches === 1 ? INSPECT_PROPOSAL : LAYER_OPACITY_PROPOSAL,
          ),
        );
      },
    );
    renderWorkspace();

    await prepareAndApprove(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    // Turn 1 reads; the run pauses at the ordinary review surface, then the
    // read executes and turn 2 proposes the mutation.
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(2), {
      timeout: 6000,
    });
    // The current-facts slot carries the fresh read on the mutation turn.
    const mutationTurn = requestAt(1);
    expect(mutationTurn.readResults.map((read) => read.actionId)).toEqual([
      'action-1',
    ]);
    expect(mutationTurn.baselineReadResults).toBeUndefined();
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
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
    await prepareAndConsentNextSegment(user);
    await continueRun(user);
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(3), {
      timeout: 6000,
    });

    const request = requestAt(2);
    // D6a A/B proof: the pre-mutation read moved to the baseline slot rather
    // than being destroyed, and the current slot is honestly empty.
    expect(request.readResults).toEqual([]);
    expect(request.baselineReadResults).toBeTruthy();
    expect(request.baselineReadResults!.map((read) => read.actionId)).toEqual([
      'action-1',
    ]);
    expect(request.baselineReadResults![0]!.result).toEqual(READ_INSPECTION);
  }, 25000);
});
