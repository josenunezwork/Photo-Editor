// @vitest-environment jsdom
/**
 * ADR 0061 — segment-scoped preview consent, exercised end to end through the
 * real workspace render (not the unit-level `agentPreviewConsent.test.ts`,
 * which proves the grant/liveness predicates in isolation).
 *
 * This file proves the operator-visible shape of the feature: the offer
 * appears only on a post-commit card, is disabled until the primary consent
 * checkbox is ticked, is never pre-checked, and — once granted — auto-
 * consents exactly one further preview per observation while the run stays
 * paused for the operator's own "Review & Continue" click. It also proves
 * the central invariant: an unrelated consent invalidation (here, un-ticking
 * the primary checkbox — one of the eight sites `revokePreviewConsentGrants`
 * replaces) clears the segment grant too, not only the plan grant it used to
 * clear alone.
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
import { AGENT_RUN_DISPATCH_MIN_INTERVAL_MS } from '@/lib/automation/agent/agentRunBudget';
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

const LAYER_OPACITY_PROPOSAL = {
  args: { layer: 'layer-1', opacityBps: 5000 },
  kind: 'tool-call',
  tool: 'gimpshop.set_layer_properties',
} as const;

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

/** Commits a mocked checked mutation exactly like a local executor. */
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

describe('ADR 0061 — segment-scoped preview consent', () => {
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
    'offers a counted standing grant only on the post-commit card, gates it on the primary tick, ' +
      'auto-consents the next observation while the run stays paused, and dies the instant an ' +
      'unrelated invalidation (the primary checkbox un-tick) fires',
    async () => {
      const user = userEvent.setup();
      installDocument();
      installCommittedExecution();
      companion.requestTurn.mockImplementation(
        (request: Parameters<typeof responseFor>[0]) =>
          Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
      );
      renderWorkspace();

      // --- First consent card (pre-mutation): the offer must not exist yet. ---
      await prepareAndApprove(user);
      expect(
        screen.queryByTestId('agent-run-segment-preview-consent'),
      ).toBeNull();
      expect(
        screen.queryByTestId('agent-run-segment-preview-consent-chip'),
      ).toBeNull();

      await user.click(
        screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
      );
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
      await screen.findByRole('heading', { name: 'Applied — Review Result' });

      // --- Post-commit card (mutations === 1): the offer exists, unchecked, disabled. ---
      const segmentOffer = (await screen.findByTestId(
        'agent-run-segment-preview-consent',
      )) as HTMLInputElement;
      expect(segmentOffer.checked).toBe(false);
      expect(segmentOffer.disabled).toBe(true);

      const primary = screen.getByTestId(
        'agent-run-interactive-s-consent',
      ) as HTMLInputElement;
      expect(primary.checked).toBe(false);
      await user.click(primary);
      expect(segmentOffer.disabled).toBe(false);

      // Granting must not resolve the pending Keep/Undo review or the
      // proposal decision — only the redundant checkbox dies.
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();

      await user.click(segmentOffer);
      const chip = await screen.findByTestId(
        'agent-run-segment-preview-consent-chip',
      );
      // Allowance = min(remaining = 12 - 1, 4) = 4. The granting generation
      // itself is manually consented and must not spend the allowance (M8).
      expect(chip.textContent).toContain('4 left');
      // The two chips are mutually exclusive (§3.3).
      expect(
        screen.queryByTestId('agent-run-plan-preview-consent-chip'),
      ).toBeNull();
      // The offer disappears once granted — there is nothing left to offer
      // on this same card.
      expect(
        screen.queryByTestId('agent-run-segment-preview-consent'),
      ).toBeNull();

      const reviewAndContinue = screen.getByRole('button', {
        name: /Review & Continue/,
      }) as HTMLButtonElement;
      await waitFor(() => expect(reviewAndContinue.disabled).toBe(false));
      await user.click(reviewAndContinue);

      // Review & Continue only continues the RUN. The segment grant
      // consents to preview TRANSFER, never to an operation — the next
      // proposal still needs its own explicit Approve, unchanged.
      await user.click(await screen.findByRole('button', { name: 'Approve' }));

      // --- Second mutation commits under the standing grant. ---
      await waitFor(() =>
        expect(localExecution.execute).toHaveBeenCalledTimes(2),
      );
      await screen.findByRole('heading', { name: 'Applied — Review Result' });

      // The fresh preview auto-consented: the primary box is already
      // checked, with no operator click, and the count moved from 4 to 3.
      const primaryAfterAutoConsent = screen.getByTestId(
        'agent-run-interactive-s-consent',
      ) as HTMLInputElement;
      expect(primaryAfterAutoConsent.checked).toBe(true);
      expect(
        screen.queryByTestId('agent-run-segment-preview-consent'),
      ).toBeNull();
      expect(
        (await screen.findByTestId('agent-run-segment-preview-consent-chip'))
          .textContent,
      ).toContain('3 left');

      // A wrongly auto-fired run would only reach the provider after the
      // production dispatch boundary. Await the full boundary plus one
      // millisecond so an already scheduled dispatch cannot hide here.
      await new Promise((resolve) => setTimeout(
        resolve,
        AGENT_RUN_DISPATCH_MIN_INTERVAL_MS + 1,
      ));
      expect(companion.requestTurn).toHaveBeenCalledTimes(2);
      expect(
        screen.getByRole('button', { name: /Review & Continue/ }),
      ).toBeTruthy();

      // --- Un-ticking the primary checkbox is one of the eight sites that
      // must clear EVERY unconsumed grant, not only the plan grant it used
      // to clear alone. This is the lane's central invariant. ---
      await user.click(primaryAfterAutoConsent);
      expect(
        screen.queryByTestId('agent-run-segment-preview-consent-chip'),
      ).toBeNull();

      // The chip's disappearance alone is not proof: `previewConsentScope`
      // is shared state either revoke function can reset to 'generation',
      // so a chip that vanished while the segment ref stayed live would
      // still silently auto-consent the NEXT preview with no visible sign.
      // Manually re-consent (the operator's own fresh gesture) and drive one
      // more mutation through: if the segment grant truly died, the new
      // post-commit card asks again from scratch, unchecked.
      await user.click(primaryAfterAutoConsent);
      await user.click(
        screen.getByRole('button', { name: /Review & Continue/ }),
      );
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      await waitFor(() =>
        expect(localExecution.execute).toHaveBeenCalledTimes(3),
      );
      await screen.findByRole('heading', { name: 'Applied — Review Result' });
      const primaryAfterRevoke = screen.getByTestId(
        'agent-run-interactive-s-consent',
      ) as HTMLInputElement;
      expect(primaryAfterRevoke.checked).toBe(false);
    },
    20000,
  );
});
