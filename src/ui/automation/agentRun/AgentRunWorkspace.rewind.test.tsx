// @vitest-environment jsdom
import {
  act,
  cleanup,
  
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detachWireArrays } from '@/test/agentWireFixture';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import {
  agentRunDocumentGeneration,
  agentRunHistoryCommandId,
} from '@/automationRuntime/agentRunDocumentWitness';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import {
  admitAgentRunPlanV1,
  approveAgentRunPlanV1,
  evaluateAgentRunPlanProposalV1,
  type AgentRunPlanStateV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import { buildAgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { AGENT_RUN_ROLLBACK_REFUSAL_COPY } from '@/lib/automation/agent/run/agentRunRollback';
import { createAgentRunTelemetry } from '@/lib/automation/agent/run/agentRunTelemetry';
import {
  agentRunRewindPageSessionIdV1,
  buildAgentRunRewindLedgerV1,
  type AgentRunRewindLedgerV1,
} from '@/lib/automation/agent/run/agentRunRewindLedger';
import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import { createBlankDocument, type Document } from '@/model/Document';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

/**
 * IMP18 lane D — the wiring the pure modules cannot prove on their own: that a
 * proven rewind truncates the history row it actually belongs to on the LIVE
 * (witnessed, never-remounted) path, that a refused rehydration renders its
 * coded reason instead of vanishing, and that a stale rehydrated offer stops
 * being pressable the moment this workspace starts a run of its own.
 */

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

import {
  AgentRunWorkspace,
  restoreAgentRepairPlanCursorV1,
  type AgentRepairPlanCursorCheckpointV1,
} from './AgentRunWorkspace';

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==';
const PNG_BYTES = Uint8Array.from(
  atob(PNG_DATA_URL.slice('data:image/png;base64,'.length)),
  (character) => character.charCodeAt(0),
);

const LAYER_OPACITY_PROPOSAL = {
  args: { layer: 'layer-1', opacityBps: 5000 },
  kind: 'tool-call',
  tool: 'gimpshop.set_layer_properties',
} as const;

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
  };
}

/** A mocked checked commit: publish the successor and its undoable command. */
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
        kind: 'committed',
        priorCheckpointConsumed: false,
        rendererAvailable: true,
        revisionAfter: successor.revision,
        revisionBefore: document.revision,
      };
    },
  );
}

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
  const document = createBlankDocument(32, 32, 'Mounted Agent Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function repairPlanCursorFixture(document: Document): {
  readonly after: AgentRunPlanStateV1;
  readonly before: AgentRunPlanStateV1;
  readonly checkpoint: AgentRepairPlanCursorCheckpointV1;
} {
  const admitted = admitAgentRunPlanV1({
    alreadyProposed: false,
    armed: true,
    budget: {
      maxMutations: AGENT_RUN_OPERATIONAL_BUDGET.maxMutations,
      maxTurns: 8,
      maxVisualObservations: AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations,
      mutationsConsumed: 0,
      planTurn: 1,
      visualsConsumed: 0,
    },
    documentId: document.id,
    now: () => 1,
    policy: null,
    runId: 'repair-plan-run',
    steps: [
      {
        operation: 'select-all',
        targetKind: 'document',
        tool: 'gimpshop.manage_selection',
      },
      {
        operation: 'exposure',
        targetKind: 'document',
        tool: 'gimpshop.add_adjustment',
      },
    ],
  });
  if (!admitted.ok) throw new Error('Expected the repair plan fixture to admit.');
  const before = approveAgentRunPlanV1(admitted.state, () => 2);
  const evaluation = evaluateAgentRunPlanProposalV1(
    before,
    {
      args: { operation: 'select-all' },
      kind: 'tool-call',
      tool: 'gimpshop.manage_selection',
    },
    {
      activeLayerHandle: null,
      documentId: document.id,
      nowMs: 3,
      runId: 'repair-plan-run',
    },
  );
  if (evaluation.state === null) throw new Error('Expected the repair plan fixture to advance.');
  const after = evaluation.state;
  return {
    before,
    after,
    checkpoint: Object.freeze({
      actionId: 'repair-action',
      before,
      after,
      documentId: document.id,
      runId: 'repair-plan-run',
    }),
  };
}

function renderWorkspace(
  props: {
    readonly historyStore?: Parameters<
      typeof AgentRunWorkspace
    >[0]['historyStore'];
  } = {},
) {
  return renderWithReviewedIntakePace(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={canvasActions()}>
          <AgentRunWorkspace executionAvailable {...props} />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

/** A decodable history row, so the Run History panel renders it normally. */
function storedRow(id: string, rewind: unknown): Record<string, unknown> {
  const receipt = buildAgentRunReceiptV1({
    model: 'gemini-3.6-flash',
    profile: 'agentic-reasoning-v1',
    budget: AGENT_RUN_OPERATIONAL_BUDGET,
    counts: { turns: 2, mutations: 2, visualObservations: 0 },
    terminal: { stage: 'stopped', status: 'run-stopped' },
    journal: [],
    readResults: [],
  });
  return {
    schemaVersion: 1,
    id,
    endedAt: 10_000,
    terminalStatus: 'run-stopped',
    receipt,
    goalText: 'Set the active layer opacity to 50%.',
    telemetry: createAgentRunTelemetry({ now: () => 10_000 }).summary(),
    rewind,
  };
}

type HistoryStoreDouble = {
  readonly append: ReturnType<typeof vi.fn>;
  readonly list: ReturnType<typeof vi.fn>;
  readonly deleteEntry: ReturnType<typeof vi.fn>;
  readonly clearAll: ReturnType<typeof vi.fn>;
  readonly setRewindLedger: ReturnType<typeof vi.fn>;
};

function historyStoreDouble(
  entries: readonly unknown[] = [],
): HistoryStoreDouble {
  return {
    append: vi.fn(async () => ({ status: 'stored' }) as never),
    list: vi.fn(
      async () => ({ status: 'listed', entries, corruptCount: 0 }) as never,
    ),
    deleteEntry: vi.fn(async () => ({ status: 'deleted' }) as never),
    clearAll: vi.fn(async () => ({ status: 'cleared', deleted: 0 }) as never),
    setRewindLedger: vi.fn(async () => ({ status: 'updated' }) as never),
  };
}

async function prepareAndConsent(
  user: ReturnType<typeof userEvent.setup>,
  goal = 'Set the active layer opacity to 50%.',
) {
  const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
  goalInput.focus();
  await user.paste(goal);
  expect(goalInput.value).toBe(goal);
  const prepare = screen.getByRole('button', {
    name: /Prepare Exact Preview|Refresh Exact Preview/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
}

/** One immediate-review mutation segment, ending at Applied — Review Result. */
async function runOneReviewedMutation(
  user: ReturnType<typeof userEvent.setup>,
) {
  await prepareAndConsent(user);
  await user.click(
    screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
  );
  await user.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
  await screen.findByRole('heading', { name: 'Applied — Review Result' });
}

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

async function consentAndContinue(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
    const prepare = screen.getByRole('button', {
      name: /Prepare Exact Preview|Refresh Exact Preview/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
  }
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
  const run = screen.getByRole('button', {
    name: /Review & Continue/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(run.disabled).toBe(false));
  await user.click(run);
}

/**
 * Drives a live run to a terminal stage with exactly two proven mutations, so
 * checkpoint 1 is a strictly partial rewind offer.
 */
async function runTwoMutationsToTerminal(
  user: ReturnType<typeof userEvent.setup>,
) {
  await runOneReviewedMutation(user);
  await grantLayerPropertiesAndSelectMilestones(user);
  await consentAndContinue(user);
  await screen.findByRole(
    'region',
    { name: 'Milestone review' },
    { timeout: 6000 },
  );
  // Turn 3 proposes a selection change: never allowlistable, so it reviews
  // instead of committing and the run can be stopped with exactly two proven
  // mutations on the undo stack.
  await consentAndContinue(user);
  await screen.findByRole(
    'region',
    { name: 'Exact proposal review details' },
    { timeout: 6000 },
  );
  await user.click(
    within(
      screen.getByRole('region', { name: 'Agent Run Conversation' }),
    ).getByRole('button', { name: 'Stop' }),
  );
  await user.click(
    within(await screen.findByRole('region', { name: 'Milestone review' })).getByRole('button', { name: /^Keep Edit Turn \d+ · /u }),
  );
}

/**
 * Seeds a provable rehydration: two agent commands on the live undo stack and
 * a stored ledger fenced to this page session, this document object, and those
 * exact minted command ids.
 */
function seedRehydratableRun(): {
  readonly ledger: AgentRunRewindLedgerV1;
  readonly row: Record<string, unknown>;
} {
  const base = installDocument();
  const afterFirst = { ...base, revision: base.revision + 1 };
  const live = { ...base, revision: base.revision + 2 };
  // Undo must really walk the revision back, or the rewind settles as
  // needs-attention and never reaches the truncation it is here to prove.
  const commands: Command[] = [
    {
      label: 'one',
      do: () => useEditorStore.setState({ document: afterFirst }),
      undo: () => useEditorStore.setState({ document: base }),
    },
    {
      label: 'two',
      do: () => useEditorStore.setState({ document: live }),
      undo: () => useEditorStore.setState({ document: afterFirst }),
    },
  ];
  act(() => {
    useEditorStore.setState({
      document: live,
      history: {
        ...useEditorStore.getState().history,
        undoStack: commands,
        redoStack: [],
      },
    });
  });
  const ledger = buildAgentRunRewindLedgerV1({
    pageSessionId: agentRunRewindPageSessionIdV1(),
    documentId: live.id,
    generation: agentRunDocumentGeneration(live),
    checkpoints: [
      {
        actionId: 'action-1',
        tool: 'gimpshop.set_layer_properties',
        revisionBefore: base.revision,
        revisionAfter: base.revision + 1,
        undoCommandId: agentRunHistoryCommandId(commands[0]!),
      },
      {
        actionId: 'action-2',
        tool: 'gimpshop.set_layer_properties',
        revisionBefore: base.revision + 1,
        revisionAfter: base.revision + 2,
        undoCommandId: agentRunHistoryCommandId(commands[1]!),
      },
    ],
    undoDepthAfterFirstMutation: 1,
  });
  expect(ledger).not.toBeNull();
  return {
    ledger: ledger!,
    row: storedRow('run-history-a', ledger),
  };
}

describe('Agent Run checkpoint rewind wiring', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    act(() => {
      useEditorStore.setState({
        history: { undoStack: [], redoStack: [], limit: 100 } as never,
      });
    });
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it("truncates the live run's own history row to the checkpoints that remain", async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    const historyStore = historyStoreDouble();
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
    renderWorkspace({ historyStore: historyStore as never });

    await runTwoMutationsToTerminal(user);
    await waitFor(() => expect(historyStore.append).toHaveBeenCalledOnce());
    const appended = (
      historyStore.append.mock.calls as unknown as ReadonlyArray<
        readonly unknown[]
      >
    )[0]?.[0] as {
      readonly id: string;
      readonly rewind?: AgentRunRewindLedgerV1;
    };
    // The live path persisted a two-checkpoint ledger for this run's row.
    expect(appended.rewind?.checkpoints).toHaveLength(2);
    expect(appended.rewind?.rewoundToIndex).toBeNull();

    // A partial rewind, over the live witnessed context — this workspace was
    // never remounted, so nothing rehydrated.
    await user.click(
      await screen.findByRole('button', { name: 'Rewind to Checkpoint 1…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 1' }),
    );
    await waitFor(() =>
      expect(historyStore.setRewindLedger).toHaveBeenCalledOnce(),
    );
    const [rowId, written] = historyStore.setRewindLedger.mock
      .calls[0] as unknown as readonly [string, AgentRunRewindLedgerV1 | null];
    expect(rowId).toBe(appended.id);
    // The regression: writing `null` here DELETES checkpoint 1, which is still
    // provably undoable, instead of truncating the row to it.
    expect(written).not.toBeNull();
    expect(written?.checkpoints).toHaveLength(1);
    expect(written?.checkpoints[0]?.actionId).toBe(
      appended.rewind?.checkpoints[0]?.actionId,
    );
    expect(written?.rewoundToIndex).toBe(1);
  }, 30000);

  it('renders the coded reason when a stored rewind offer cannot be proven here', async () => {
    installDocument();
    const historyStore = historyStoreDouble([
      storedRow('run-history-foreign', {
        version: 'agent-run-rewind-ledger-v1',
        pageSessionId: 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee',
        documentId: useEditorStore.getState().document!.id,
        generation: 0,
        checkpoints: [
          {
            actionId: 'action-1',
            tool: 'gimpshop.set_layer_properties',
            revisionBefore: 0,
            revisionAfter: 1,
            undoCommandId: 'agent-history-1',
          },
        ],
        undoDepthAfterFirstMutation: 1,
        rewoundToIndex: null,
      }),
    ]);
    renderWorkspace({ historyStore: historyStore as never });

    const refusal = await screen.findByTestId(
      'agent-run-rewind-rehydration-refusal',
    );
    expect(refusal.textContent).toBe(
      `Rewind unavailable: ${AGENT_RUN_ROLLBACK_REFUSAL_COPY['checkpoint-ledger-foreign-session']}`,
    );
    // A refusal never becomes an offer.
    expect(
      screen.queryByRole('button', { name: /Rewind to Checkpoint/ }),
    ).toBeNull();
    expect(historyStore.setRewindLedger).not.toHaveBeenCalled();
  }, 15000);

  it('stops offering a rehydrated rewind once this workspace starts its own run', async () => {
    const user = userEvent.setup();
    const { row } = seedRehydratableRun();
    const historyStore = historyStoreDouble([row]);
    renderWorkspace({ historyStore: historyStore as never });

    // The offer is restored for an idle workspace: that run ended in an
    // earlier mount, so its rewind is genuinely terminal.
    await screen.findByRole('button', { name: 'Rewind to Checkpoint 1…' });

    // Starting a run here makes the stage non-terminal again. A stale offer
    // must refuse rather than stay pressable underneath a live run.
    await prepareAndConsent(user, 'Brighten the midtones a little.');
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Rewind to Checkpoint 1…' }),
      ).toBeNull(),
    );
    expect(
      screen.getByText(
        `Checkpoint 1: ${AGENT_RUN_ROLLBACK_REFUSAL_COPY['run-not-terminal']}`,
      ),
    ).toBeTruthy();
    expect(historyStore.setRewindLedger).not.toHaveBeenCalled();
  }, 20000);

  it("never persists one run's checkpoint ledger onto a later run's row", async () => {
    const user = userEvent.setup();
    const { row } = seedRehydratableRun();
    const historyStore = historyStoreDouble([row]);
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, {
            args: { metrics: ['contrast'], scope: 'document' },
            kind: 'tool-call',
            tool: 'gimpshop.inspect_image',
          }),
        ),
    );
    localExecution.execute.mockImplementation(async () => ({
      kind: 'read',
      revision: useEditorStore.getState().document!.revision,
    }));
    renderWorkspace({ historyStore: historyStore as never });

    // Run A is rewound to checkpoint 1, leaving a one-checkpoint ledger behind
    // on run A's own row.
    await user.click(
      await screen.findByRole('button', { name: 'Rewind to Checkpoint 1…' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Confirm: Rewind to Checkpoint 1' }),
    );
    await waitFor(() =>
      expect(historyStore.setRewindLedger).toHaveBeenCalledOnce(),
    );
    const [rowId, written] = historyStore.setRewindLedger.mock
      .calls[0] as unknown as readonly [string, AgentRunRewindLedgerV1 | null];
    expect(rowId).toBe('run-history-a');
    expect(written?.checkpoints).toHaveLength(1);

    // Run B commits nothing at all — a read-only run this workspace then
    // stops. Its row must carry no rewind ledger, least of all run A's.
    await prepareAndConsent(user, 'Inspect the overall image contrast.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    await user.click(
      within(
        await screen.findByRole('region', { name: 'Agent Run Conversation' }),
      ).getByRole('button', { name: 'Stop' }),
    );
    await waitFor(() => expect(historyStore.append).toHaveBeenCalledOnce());
    const appended = (
      historyStore.append.mock.calls as unknown as ReadonlyArray<
        readonly unknown[]
      >
    )[0]?.[0] as Record<string, unknown>;
    expect(appended.id).not.toBe('run-history-a');
    expect(Object.prototype.hasOwnProperty.call(appended, 'rewind')).toBe(
      false,
    );
    expect(historyStore.setRewindLedger).toHaveBeenCalledOnce();
  }, 30000);
});

describe('Agent Run repair plan-cursor identity', () => {
  it('restores only the exact post-advance plan object for the reverted action', () => {
    const document = createBlankDocument(32, 32, 'Plan predecessor');
    const fixture = repairPlanCursorFixture(document);
    expect(
      restoreAgentRepairPlanCursorV1({
        actionId: 'repair-action',
        checkpoint: fixture.checkpoint,
        current: fixture.after,
        predecessor: document,
        runId: 'repair-plan-run',
      }),
    ).toBe(fixture.before);

    // A structurally equal clone is not the plan object that actually spent
    // the step. Accepting it would resurrect plan allowance after replacement.
    expect(
      restoreAgentRepairPlanCursorV1({
        actionId: 'repair-action',
        checkpoint: fixture.checkpoint,
        current: Object.freeze({ ...fixture.after }),
        predecessor: document,
        runId: 'repair-plan-run',
      }),
    ).toBeNull();
    expect(
      restoreAgentRepairPlanCursorV1({
        actionId: 'different-action',
        checkpoint: fixture.checkpoint,
        current: fixture.after,
        predecessor: document,
        runId: 'repair-plan-run',
      }),
    ).toBeNull();
    expect(
      restoreAgentRepairPlanCursorV1({
        actionId: 'repair-action',
        checkpoint: fixture.checkpoint,
        current: fixture.after,
        predecessor: document,
        runId: 'different-run',
      }),
    ).toBeNull();
  });

  it('rejects a forged cloned advance even when it is the current plan object', () => {
    const document = createBlankDocument(32, 32, 'Plan predecessor');
    const fixture = repairPlanCursorFixture(document);
    const rejected = (after: AgentRunPlanStateV1) =>
      expect(
        restoreAgentRepairPlanCursorV1({
          actionId: 'repair-action',
          checkpoint: Object.freeze({ ...fixture.checkpoint, after }),
          current: after,
          predecessor: document,
          runId: 'repair-plan-run',
        }),
      ).toBeNull();
    const withSteps = (steps: AgentRunPlanStateV1['steps']) =>
      Object.freeze({ ...fixture.after, steps }) as AgentRunPlanStateV1;

    rejected(withSteps(Object.freeze(fixture.after.steps.map((step, index) =>
      index === 0 ? Object.freeze({ ...step, tool: 'gimpshop.add_adjustment' }) : step,
    ))));
    rejected(withSteps(Object.freeze(fixture.after.steps.map((step, index) =>
      index === 0 ? Object.freeze({ ...step, presetId: 'warm-slightly' }) : step,
    ))));
    rejected(withSteps(Object.freeze(fixture.after.steps.map((step, index) => {
      if (index !== 0) return step;
      const { operation: _operation, ...withoutOperation } = step;
      return Object.freeze(withoutOperation);
    }))));
    rejected(Object.freeze({
      ...fixture.after,
      budget: Object.freeze({ ...fixture.after.budget!, maxTurns: 7 }),
    }));
    rejected(Object.freeze({ ...fixture.after, status: 'completed' }));
    rejected(Object.freeze({ ...fixture.after, cursor: 2 }));
    rejected(Object.freeze({ ...fixture.after, durability: 'persisted' }) as unknown as AgentRunPlanStateV1);
    rejected(Object.freeze({ ...fixture.after, documentId: 'another-document' }));

    const nonEnumerable = { ...fixture.after } as Record<string, unknown>;
    Object.defineProperty(nonEnumerable, 'unexpected', { value: true });
    rejected(Object.freeze(nonEnumerable) as unknown as AgentRunPlanStateV1);
  });

  it('does nothing when the reverted proposal did not consume a plan step', () => {
    const document = createBlankDocument(32, 32, 'Ordinary predecessor');
    expect(
      restoreAgentRepairPlanCursorV1({
        actionId: 'ordinary-action',
        checkpoint: null,
        current: null,
        predecessor: document,
        runId: 'ordinary-run',
      }),
    ).toBeUndefined();
  });
});
