// @vitest-environment jsdom
/**
 * AX19 — the continuation carry, proven at the workspace boundary:
 *
 * 1. A continued segment restores delegation posture (run source and the
 *    plan-mode gesture) but NEVER the two per-run safety gestures — after
 *    Continue there is no live preview and no consent, and the fresh
 *    preparation arrives unconsented.
 * 2. The first request of the new segment carries the closed three-field
 *    continuation context and a fresh journal whose mutation accounting
 *    starts at zero — the prior segment's journal is never concatenated.
 * 3. A continued segment refuses to start on a changed provider identity
 *    with a coded status, then clears the handoff so the very next start is
 *    an ordinary fresh run; dismissing the continuation clears the handoff
 *    the same way.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detachWireArrays } from '@/test/agentWireFixture';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { intakePaceRadio, renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import { deriveAgentRunMutationAccountingV1 } from '@/lib/automation/agent/run/agentRunLimits';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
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
  const document = createBlankDocument(32, 32, 'Segment Train Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace() {
  return renderWithReviewedIntakePace(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={canvasActions()}>
          <AgentRunWorkspace executionAvailable />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

type TurnRequest = {
  readonly continuation?: Record<string, unknown>;
  readonly journal: readonly AgentJournalEntryV1[];
  readonly observation: { readonly observationDigest: string };
  readonly runId: string;
  readonly turn: number;
};

function responseFor(
  request: TurnRequest,
  proposal: unknown,
  extra: Record<string, unknown> = {},
) {
  return {
    actionDigest: 'a'.repeat(64),
    actionId: `action-${String(request.turn)}`,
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

const FINISH_NEEDS_INPUT = {
  kind: 'finish',
  outcomeCode: 'needs-user-input',
} as const;

function installCommittedExecution() {
  localExecution.execute.mockImplementation(
    async (input: {
      readonly onCheckedDocumentSuccessor: (successor: Document) => void;
    }) => {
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
        rendererAvailable: true,
        revisionAfter: successor.revision,
        revisionBefore: document.revision,
      };
    },
  );
}

async function prepareAndConsent(
  user: ReturnType<typeof userEvent.setup>,
  goal?: string,
) {
  if (goal) {
    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste(goal);
    expect(goalInput.value).toBe(goal);
  }
  const prepare = screen.getByRole('button', {
    name: /Prepare Exact Preview|Refresh Exact Preview/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  const consent = (await screen.findByTestId(
    'agent-run-interactive-s-consent',
  )) as HTMLInputElement;
  // The safety gesture is never pre-answered: every preparation arrives
  // unconsented on this suite's paths, whatever segment it belongs to.
  expect(consent.checked).toBe(false);
  await user.click(consent);
}

/** Normalizes wire journal rows into the ADR 0026 accounting grammar. */
function accountingRows(journal: readonly AgentJournalEntryV1[]) {
  return journal.map((entry) => ({
    mutation: entry.sideEffect === 'mutation',
    skipped: entry.outcome === 'skipped',
    provenSuccessfulMutation:
      entry.sideEffect === 'mutation' &&
      entry.outcome === 'ok' &&
      entry.revisionAfter === entry.revisionBefore + 1,
    revert: entry.tool === 'gimpshop.revert_last_agent_change',
    repairMarker: entry.summaryCode === 'repair-attempt-reverted',
    uncertain: false,
    turn: entry.turn,
    revisionBefore: entry.revisionBefore,
    revisionAfter: entry.revisionAfter,
  }));
}

describe('AX19 segment carry across the continuation seam', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    previewCoordinator.create.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it('continues with posture but a fresh preview, fresh consent, fresh journal, and the closed wire context', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    let providerRequest = 0;
    const requests: TurnRequest[] = [];
    companion.requestTurn.mockImplementation((request: TurnRequest) => {
      providerRequest += 1;
      requests.push(request);
      const proposal =
        providerRequest === 1 ? LAYER_OPACITY_PROPOSAL : FINISH_NEEDS_INPUT;
      return Promise.resolve(
        responseFor(request, proposal, {
          actionDigest: providerRequest.toString(16).padStart(64, '0'),
          actionId: `segment-train-${String(providerRequest)}`,
        }),
      );
    });
    renderWorkspace();

    // Arm plan mode — the pace's "Review the plan, then run" position — before
    // the first segment so the continuation has a posture worth carrying.
    await waitFor(() => expect(intakePaceRadio('plan').disabled).toBe(false));
    await user.click(intakePaceRadio('plan'));
    expect(intakePaceRadio('plan').checked).toBe(true);

    // Segment 1: one committed mutation, then a needs-user-input cliff.
    await prepareAndConsent(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    await prepareAndConsent(user);
    const reviewContinue = screen.getByRole('button', {
      name: /Review & Continue/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(reviewContinue.disabled).toBe(false));
    await user.click(reviewContinue);
    // The finish proposal is itself reviewed before the run may end.
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
    );
    const card = await screen.findByTestId('agent-run-continuation-card', undefined, {
      timeout: 8000,
    });
    expect(card.textContent).toContain('needs more input');

    // Continue in a new run: the goal is re-drafted, the posture survives,
    // and neither safety gesture does.
    const continueInNewRun = screen.getByRole('button', {
      name: 'Continue in a New Run',
    });
    continueInNewRun.focus();
    expect(document.activeElement).toBe(continueInNewRun);
    await user.click(continueInNewRun);
    const goalInput = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    await waitFor(() => expect(document.activeElement).toBe(goalInput));
    // Fresh-gesture invariant, half one: no consent surface and no prepared
    // preview survive the seam.
    expect(
      screen.queryByTestId('agent-run-interactive-s-consent'),
    ).toBeNull();
    // Posture: the plan-mode gesture and the pinned source survive.
    expect(intakePaceRadio('plan').checked).toBe(true);
    expect(
      (screen.getByTestId('agent-run-source-gemini') as HTMLInputElement)
        .checked,
    ).toBe(true);

    // Segment 2: fresh-gesture invariant, half two — the new preparation
    // arrives unconsented (asserted inside prepareAndConsent) and only an
    // explicit click runs.
    await prepareAndConsent(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() =>
      expect(companion.requestTurn).toHaveBeenCalledTimes(3),
    );
    const segmentTwoFirst = requests[2]!;
    expect(segmentTwoFirst.turn).toBe(1);
    // The wire continuation is the closed three-field record — nothing from
    // the local handoff (clauses, binding key, posture) reaches the request.
    expect(Object.keys(segmentTwoFirst.continuation ?? {}).sort()).toEqual([
      'finalRevision',
      'mutations',
      'version',
    ]);
    expect(
      (segmentTwoFirst.continuation?.mutations as unknown[]).length,
    ).toBe(1);
    // The new segment's journal is fresh: no prior-segment concatenation, no
    // mutation rows, and an accounting prefix peak of zero before its first
    // mutation (IMP61C Half A stays sound under the carry).
    expect(
      segmentTwoFirst.journal.some((entry) => entry.sideEffect === 'mutation'),
    ).toBe(false);
    const accounting = deriveAgentRunMutationAccountingV1(
      accountingRows(segmentTwoFirst.journal),
    );
    expect(accounting).not.toBeNull();
    expect(accounting?.mutationAuthorityPeak).toBe(0);
    expect(accounting?.mutationAuthorityCurrent).toBe(0);
    // The second segment settles at its own terminal after its own review.
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
    );
    await screen.findByTestId('agent-run-continuation-card', undefined, {
      timeout: 8000,
    });
  }, 60000);

  it('refuses to continue a segment onto a changed provider identity, then clears the handoff', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request: TurnRequest) =>
      Promise.resolve(responseFor(request, FINISH_NEEDS_INPUT)),
    );
    renderWorkspace();
    await waitFor(() => intakePaceRadio('plan'));

    // Segment 1 reaches a continuation-eligible terminal in one turn.
    await prepareAndConsent(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
    );
    await screen.findByTestId('agent-run-continuation-card', undefined, {
      timeout: 8000,
    });
    await user.click(
      screen.getByRole('button', { name: 'Continue in a New Run' }),
    );

    expect(screen.getByTestId('agent-run-continuation-seed')).toBeTruthy();

    // The operator flips the run source between segments.
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await prepareAndConsent(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/i }),
    );

    // The train refuses with a coded status instead of silently changing
    // recipient; nothing dispatched anywhere.
    const notice = await screen.findByTestId('agent-run-segment-source-changed');
    expect(notice.textContent).toContain('different from the previous segment');
    expect(companion.requestTurn).toHaveBeenCalledTimes(1);
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByTestId('agent-run-continuation-seed')).toBeNull();

    // The refusal consumed the handoff: the very next start is an ordinary
    // fresh run on the source now selected.
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 });
    expect(
      screen.queryByTestId('agent-run-segment-source-changed'),
    ).toBeNull();
  }, 60000);

  it('dismissing the continuation clears the posture handoff with it', async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request: TurnRequest) =>
      Promise.resolve(responseFor(request, FINISH_NEEDS_INPUT)),
    );
    renderWorkspace();
    await waitFor(() => intakePaceRadio('plan'));

    await prepareAndConsent(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 }),
    );
    await screen.findByTestId('agent-run-continuation-card', undefined, {
      timeout: 8000,
    });
    await user.click(
      screen.getByRole('button', { name: 'Continue in a New Run' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Dismiss continuation details' }),
    );

    // With the handoff dismissed, a source flip is an ordinary new-run choice
    // and the guard never fires.
    await user.click(screen.getByTestId('agent-run-source-local-planner'));
    await prepareAndConsent(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Local Planner For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Approve' }, { timeout: 8000 });
    expect(
      screen.queryByTestId('agent-run-segment-source-changed'),
    ).toBeNull();
  }, 60000);
});
