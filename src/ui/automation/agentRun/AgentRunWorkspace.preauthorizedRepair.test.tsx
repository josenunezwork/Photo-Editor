// @vitest-environment jsdom
/**
 * ADR 0062 — the pre-authorized repair grant (AX25's Half B), wired into the
 * workspace as AX23's handoff H1-H3: mint the grant from the opt-in checkbox
 * at approve time, consume it at outcome time, and — on `'auto-revert'` —
 * take the exact milestone branch's proven-revert-and-refund path instead of
 * rendering `AgentRepairOfferCard`. This file proves the wiring actually
 * fires; `agentPreauthorizedRepair.test.ts` already proves the pure
 * mint/consume predicates in isolation, and
 * `AgentRunWorkspace.repair.test.tsx` proves the ordinary offer/click path
 * (still unedited, still green) and the milestone posture's own auto-revert.
 */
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

/** Numeric-only inspection stub: first read p50=1000, every later read the miss. */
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
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
}

function journalRows(): readonly string[] {
  const list = screen.queryByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  if (!list) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function runStage(): string | null {
  return (
    document
      .querySelector('[data-agent-run-stage]')
      ?.getAttribute('data-agent-run-stage') ?? null
  );
}

describe('ADR 0062 — pre-authorized repair (default posture)', () => {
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

  it(
    'auto-reverts and refunds a preauthorized proposal that misses its displayed prediction, ' +
      'with no offer card and no operator click',
    async () => {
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

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
      );
      const optIn = await screen.findByTestId(
        'agent-run-repair-preauthorization',
      );
      const checkbox = within(optIn).getByRole('checkbox') as HTMLInputElement;
      expect(checkbox.checked).toBe(false);
      await user.click(checkbox);
      expect(checkbox.checked).toBe(true);
      await user.click(await screen.findByRole('button', { name: 'Approve' }));

      // The measured outcome misses its displayed prediction: the grant
      // consumes to 'auto-revert' and the milestone branch's revert path
      // runs, unasked. No offer card ever appears.
      await waitFor(() =>
        expect(useEditorStore.getState().document?.revision).toBe(
          original.revision,
        ),
      );
      expect(screen.queryByTestId('agent-run-repair-offer')).toBeNull();

      // The journal names this exact path apart from the operator's own
      // offer-click ('-offer') and the milestone posture's own auto-revert
      // ('-<responseActionId>'): ADR 0062's constant, 'preauthorized'.
      const reverts = journalRows().filter((row) =>
        row.includes('repair-attempt-reverted'),
      );
      expect(reverts).toHaveLength(1);
      expect(reverts[0]).toContain('gimpshop.revert_last_agent_change');
      expect(reverts[0]).toContain('revision 2 → 1');

      // The refunded edit-allowance unit is visible, and the retry is not a
      // standing authorization: the run stays open but needs its own fresh
      // consented preview, exactly like the operator-click path.
      await user.click(screen.getByText('Run Settings & Privacy'));
      await waitFor(() => expect(screen.getByText(/Edits 0\/4/)).toBeTruthy());
      expect(runStage()).toBe('paused');
      expect(
        screen.queryByTestId('agent-run-interactive-s-consent'),
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Prepare Exact Preview' }),
      ).toBeTruthy();
      // Approve fired once; the retry's own proposal has not been asked for
      // yet, so exactly one provider turn and one commit have happened.
      expect(companion.requestTurn).toHaveBeenCalledTimes(1);
      expect(localExecution.execute).toHaveBeenCalledTimes(1);
    },
    20000,
  );

  it('leaves the ordinary offer in place when the opt-in is left unchecked', async () => {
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

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    // The opt-in renders, but this operator never ticks it.
    await screen.findByTestId('agent-run-repair-preauthorization');
    await user.click(await screen.findByRole('button', { name: 'Approve' }));

    const offer = await screen.findByTestId('agent-run-repair-offer');
    expect(offer).toBeTruthy();
    expect(useEditorStore.getState().document?.revision).toBe(
      original.revision + 1,
    );
  }, 20000);
});
