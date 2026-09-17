// @vitest-environment jsdom
import {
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

/**
 * ADR 0026 at the workspace level: the run loop is the only execution layer
 * allowed to act on `agentRepairLoop`'s decisions, and the two postures act on
 * them differently on purpose.
 *
 * - Milestone-deferred: the run already auto-undoes a failed deferred edit, so
 *   extending that undo to undo → refund → re-attempt takes nothing away from
 *   the operator. The re-attempt still pauses for a fresh consented preview —
 *   a retry is not a standing authorization.
 * - Review Every Change (the shipped default): an automatic revert would
 *   delete the Keep/Undo decision the person currently holds. That is new
 *   agent authority, so the decision module's `retry` is REFUSED and rendered
 *   as an offer. Their click performs the revert, which is what makes it
 *   *proven*, which is the only thing a refund may rest on.
 *
 * The colocated `agentRepairLoop` / `agentRepairLedger` suites already prove
 * the decision and the counters. What is only observable here is the wiring:
 * the exact journal entry a refund rests on, the live counter that moves, and
 * the consent that does not survive a retry.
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

/** luminance p50 must rise 100–500 bp; the stub below overshoots to 1000 bp. */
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

/** Numeric-only inspection stub: first read p50=1000, every later read 2000. */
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

/** Numeric inspection stub that repeats the same before/after miss. */
function repeatingInspectionCanvasActions(afterP50: number): CanvasActions {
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
          p50: reads % 2 === 1 ? 1000 : afterP50,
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
 * A checked commit exactly like a local executor: publish the successor and
 * its undoable command, identify the successor, return the committed receipt.
 * `provableUndo: false` pushes a command whose inverse is a no-op, which is
 * how a revert that cannot be proven is reproduced without touching the store:
 * the undo runs, the revision does not move, and the proof fails.
 */
function installCommittedExecution(options: { readonly provableUndo?: boolean } = {}) {
  const provableUndo = options.provableUndo ?? true;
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
          if (provableUndo) useEditorStore.setState({ document });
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
  goal = 'Set the active layer opacity to 50%.',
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
  const consent = (await screen.findByTestId(
    'agent-run-interactive-s-consent',
  )) as HTMLInputElement;
  await user.click(consent);
  await waitFor(() => expect(consent.checked).toBe(true));
}

/** Drives one full immediate-review mutation segment to its result pause. */
async function runOneReviewedMutation(
  user: ReturnType<typeof userEvent.setup>,
) {
  await prepareAndApprove(user);
  await user.click(
    screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
  );
  await user.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
  await screen.findByRole('heading', { name: 'Applied — Review Result' });
}

/** Grants Layer Properties, then selects Review At Milestones. */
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
  await user.click(consent);
  await waitFor(() => expect(consent.checked).toBe(true));
  const run = screen.getByRole('button', {
    name: /Review & Continue/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(run.disabled).toBe(false));
  await user.click(run);
}

/** Every rendered raw-journal row, as its two visible text spans joined. */
function journalRows(): readonly string[] {
  const list = screen.queryByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  if (!list) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function editsCounterText(): string {
  return (
    screen
      .getAllByText(/^Edits \d+\/\d+$/)
      .map((node) => node.textContent ?? '')[0] ?? ''
  );
}

function runStage(): string | null {
  return (
    document
      .querySelector('[data-agent-run-stage]')
      ?.getAttribute('data-agent-run-stage') ?? null
  );
}

describe('ADR 0026 repair loop — milestone-deferred posture', () => {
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

  it('journals exactly one proven revert, refunds the edit allowance, and pauses with consent cleared', async () => {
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
              ? { expectation: EXPECTATION_LUMINANCE_INCREASE }
              : {},
          ),
        );
      },
    );
    renderWorkspace(inspectingCanvasActions(2000));

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);
    // Two edits are committed and one is about to be measured against its
    // stated expectation; the settings disclosure is open from the grant above.
    await waitFor(() => expect(editsCounterText()).toBe('Edits 1/4'));
    await consentAndContinue(user);

    expect(
      (
        await screen.findAllByText(
          /so it was undone and its edit allowance was returned/,
          undefined,
          { timeout: 6000 },
        )
      ).length,
    ).toBeGreaterThan(0);

    // The document is byte-identical to its pre-attempt state — which is the
    // entire justification for the refund below.
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );

    const reverts = journalRows().filter((row) =>
      row.includes('repair-attempt-reverted'),
    );
    expect(reverts).toHaveLength(1);
    expect(reverts[0]).toContain('gimpshop.revert_last_agent_change');
    expect(reverts[0]).toContain('ok · mutation');
    // revisionAfter === revisionBefore - 1; the receipt parser admits the code
    // on no other shape.
    expect(reverts[0]).toContain('revision 3 → 2');

    // The refunded unit is returned to the live counter: two edits committed,
    // one proven undone, one still standing.
    await waitFor(() => expect(editsCounterText()).toBe('Edits 1/4'));

    // A retry is not a standing authorization: the run stays open, but the
    // next attempt has to prepare and consent to its own preview.
    expect(runStage()).toBe('paused');
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    ).toBeTruthy();
    expect(localExecution.execute).toHaveBeenCalledTimes(2);
  }, 25000);

  it('records and refunds a proven terminal revert before closing a non-converging loop', async () => {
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
            dispatches >= 2
              ? {
                  actionDigest: dispatches.toString(16).padStart(64, '0'),
                  expectation: EXPECTATION_LUMINANCE_INCREASE,
                }
              : {},
          ),
        );
      },
    );
    renderWorkspace(repeatingInspectionCanvasActions(2000));

    await runOneReviewedMutation(user);
    await grantLayerPropertiesAndSelectMilestones(user);
    await consentAndContinue(user);
    await waitFor(() =>
      expect(
        journalRows().filter((row) =>
          row.includes('repair-attempt-reverted'),
        ),
      ).toHaveLength(1),
    );
    await waitFor(() => expect(runStage()).toBe('paused'));
    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull(),
    );

    // The proven revert is itself a mutation row, so the inspect → act → verify
    // fence spends one fresh visual-review turn before another mutation is
    // eligible. Consent to that bounded observation, then to the next attempt.
    await consentAndContinue(user);
    await waitFor(
      () => expect(companion.requestTurn).toHaveBeenCalledTimes(3),
      { timeout: 6000 },
    );
    await waitFor(() => expect(runStage()).toBe('awaiting-consent'));
    expect(localExecution.execute).toHaveBeenCalledTimes(2);

    // The next attempt misses by the same distance. The repair decision is
    // terminal, but its already-proven revert must still reach the append-only
    // journal and return the failed attempt's unit before the run closes.
    await consentAndContinue(user);
    await waitFor(
      () => expect(companion.requestTurn).toHaveBeenCalledTimes(4),
      { timeout: 6000 },
    );
    await waitFor(
      () => expect(localExecution.execute).toHaveBeenCalledTimes(3),
      { timeout: 6000 },
    );
    await waitFor(() => expect(runStage()).toBe('stopped'), {
      timeout: 6000,
    });
    await waitFor(() =>
      expect(
        journalRows().filter((row) =>
          row.includes('repair-attempt-reverted'),
        ),
      ).toHaveLength(2),
    );
    await waitFor(() => expect(editsCounterText()).toBe('Edits 1/4'));
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
    expect(runStage()).toBe('stopped');
    expect(localExecution.execute).toHaveBeenCalledTimes(3);
  }, 30000);

  it('reports repair-revert-failed, refunds nothing, and closes the run when the undo cannot be proven', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution({ provableUndo: false });
    let dispatches = 0;
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) => {
        dispatches += 1;
        return Promise.resolve(
          responseFor(
            request,
            LAYER_OPACITY_PROPOSAL,
            dispatches === 2
              ? { expectation: EXPECTATION_LUMINANCE_INCREASE }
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
          /could not be proven undone, so nothing further was attempted/,
          undefined,
          { timeout: 6000 },
        )
      ).length,
    ).toBeGreaterThan(0);
    // No proof, so no refund and no revert receipt to rest one on.
    expect(
      journalRows().filter((row) => row.includes('repair-attempt-reverted')),
    ).toHaveLength(0);
    await waitFor(() => expect(editsCounterText()).toBe('Edits 2/4'));
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 2,
    );
    expect(runStage()).toBe('stopped');
  }, 25000);
});

describe('ADR 0026 repair loop — Review Every Change posture', () => {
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

  it('reverts nothing without a click and states the per-metric shortfall in the offer', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace(inspectingCanvasActions(2000));

    await runOneReviewedMutation(user);

    const offer = await screen.findByTestId('agent-run-repair-offer');
    // The offer is an offer: no revert, no refund, no journal entry, and the
    // human's own Keep/Undo decision is still on screen beside it.
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
    expect(
      journalRows().filter((row) => row.includes('repair-attempt-reverted')),
    ).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Keep Result' })).toBeTruthy();
    expect(
      within(offer).getByText(/Nothing is undone until you choose/),
    ).toBeTruthy();
    expect(
      within(offer).getByTestId('agent-run-repair-offer-attempts').textContent,
    ).toBe('Attempt 1 of 3 for this expectation.');
    // Signed shortfall: p50 rose 1000 bp against a 100–500 bp target, so the
    // correction is 500 bp downward, not merely "that failed". J1 deliberate
    // presentation change: the visible row speaks percent in the
    // photographer's vocabulary; the exact bp stays in the data attribute and
    // behind the Measurement details disclosure.
    const row = offer.querySelector('[data-metric="luminance-p50"]');
    expect(row?.getAttribute('data-shortfall-bp')).toBe('-500');
    expect(row?.textContent).toContain('median brightness');
    expect(row?.textContent).toContain('5% past the expected change');
    expect(within(offer).getByText('Measurement details')).toBeTruthy();
    expect(within(offer).getByText(/500 bp over/).textContent).toContain(
      'luminance-p50',
    );
  }, 20000);

  it('keeps the edit and dismisses the offer when the person chooses Keep Reviewing', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace(inspectingCanvasActions(2000));

    await runOneReviewedMutation(user);
    const offer = await screen.findByTestId('agent-run-repair-offer');
    await user.click(
      within(offer).getByRole('button', { name: 'Keep Reviewing' }),
    );

    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-repair-offer')).toBeNull(),
    );
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
    expect(screen.getByRole('button', { name: 'Keep Result' })).toBeTruthy();
  }, 20000);

  it('performs, proves, and refunds the revert only when the person clicks Undo & Try Again', async () => {
    const user = userEvent.setup();
    const original = installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(
          responseFor(request, LAYER_OPACITY_PROPOSAL, {
            expectation: EXPECTATION_LUMINANCE_INCREASE,
          }),
        ),
    );
    renderWorkspace(inspectingCanvasActions(2000));

    await runOneReviewedMutation(user);
    const offer = await screen.findByTestId('agent-run-repair-offer');
    await user.click(
      within(offer).getByRole('button', { name: 'Undo & Try Again' }),
    );

    await waitFor(() =>
      expect(useEditorStore.getState().document?.revision).toBe(
        original.revision,
      ),
    );
    const reverts = journalRows().filter((row) =>
      row.includes('repair-attempt-reverted'),
    );
    expect(reverts).toHaveLength(1);
    expect(reverts[0]).toContain('gimpshop.revert_last_agent_change');
    expect(reverts[0]).toContain('revision 2 → 1');

    await user.click(screen.getByText('Run Settings & Privacy'));
    await waitFor(() => expect(editsCounterText()).toBe('Edits 0/4'));

    expect(runStage()).toBe('paused');
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(screen.queryByTestId('agent-run-repair-offer')).toBeNull();
    // The shortfall stays on this device: the closed provider request schema
    // has no field for it, so it is rendered rather than sent.
    expect(
      screen
        .getByTestId('agent-run-repair-shortfall')
        .querySelector('[data-metric="luminance-p50"]')
        ?.getAttribute('data-shortfall-bp'),
    ).toBe('-500');
  }, 20000);
});
