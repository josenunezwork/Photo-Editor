// @vitest-environment jsdom
/**
 * ADR 0029 follow-up — workspace wiring for the hosted provider transport:
 * with the dev companion not ready, a resolved hosted transport is offered as
 * the provider run source (honest hosted copy, verbose provider-grade
 * consent), the turn dispatches through the hosted binding with the identical
 * downstream pipeline, and an absent or failed transport degrades to the
 * keyless local planner under the existing status codes.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detachWireArrays } from '@/test/agentWireFixture';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import { AgentCompanionFailureError } from '@/lib/automation/provider/agentCompanion';
import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from '@/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation';

// jsdom supplies no Web Locks; retain the real gate with a serial lock transport.
vi.mock('@/lib/automation/recipe/executionGate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/recipe/executionGate')>();
  const tails = new Map<string, Promise<void>>();
  const lockManager: import('@/lib/automation/recipe/executionGate').AutomationLockManager = {
    request: async <T,>(name: string, options: { mode: 'exclusive'; signal?: AbortSignal }, callback: () => Promise<T> | T): Promise<T> => {
      const previous = tails.get(name) ?? Promise.resolve();
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      tails.set(name, previous.then(() => held));
      await previous;
      try {
        options.signal?.throwIfAborted();
        return await callback();
      } finally {
        release();
      }
    },
  };
  return {
    ...actual,
    automationExecutionGate: new actual.AutomationExecutionGate({ lockManager }),
  };
});

const companion = vi.hoisted(() => ({
  getStatus: vi.fn(),
  requestTurn: vi.fn(),
}));
const hostedSeam = vi.hoisted(() => ({ resolve: vi.fn() }));

// Overrides the status/turn routes only: the closed failure taxonomy
// (AgentCompanionFailureError and its guard) stays real, because the hosted
// dispatch path and `fixedFailureCode` both depend on it.
vi.mock('@/lib/automation/provider/agentCompanion', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/agentCompanion')
  >()),
  getAgentCompanionStatus: companion.getStatus,
  requestAgentCompanionTurn: companion.requestTurn,
}));

vi.mock('@/ui/automation/agentRun/provider/hostedProviderTransport', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/ui/automation/agentRun/provider/hostedProviderTransport')
  >()),
  resolveHostedAgentRunTransportV1: hostedSeam.resolve,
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
import {
  AGENT_HOSTED_GEMINI_DISCONNECTED_COPY,
  AGENT_RUN_HOSTED_ROUTE_COPY,
  agentRunAutomaticSourceSentence,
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
      sourceHeight: 32,
      sourceWidth: 32,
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
  const document = createBlankDocument(32, 32, 'Hosted Source Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(actions: CanvasActions = canvasActions()) {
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

function hostedBinding(requestTurn: ReturnType<typeof vi.fn>) {
  return Object.freeze({
    status: Object.freeze({
      model: 'gemini-3.6-flash',
      profile: 'agentic-reasoning-v1',
      ready: true as const,
    }),
    requestTurn,
  });
}

async function typeGoalAndPrepare(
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
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
}

describe('Agent Run hosted provider transport wiring (ADR 0029)', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    hostedSeam.resolve.mockReset();
    // The dev companion is present in the test build but NOT ready — the
    // condition under which the hosted transport may answer the provider path.
    companion.getStatus.mockResolvedValue({ ready: false });
    hostedSeam.resolve.mockResolvedValue(null);
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it('gate off: no hosted source is offered and the keyless planner stays the default', async () => {
    installDocument();
    renderWorkspace();
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));
    await waitFor(() => expect(hostedSeam.resolve).toHaveBeenCalled());
    // No hosted presentation anywhere: not the option copy, not the pill.
    expect(screen.queryByText(/hosted service/i)).toBeNull();
    expect(screen.queryByText('Hosted Gemini Ready')).toBeNull();
  });

  it('gate on: offers the hosted source with honest provider-grade copy and dispatches through the hosted transport', async () => {
    installDocument();
    const requestTurn = vi.fn(
      async (request: unknown, _options: unknown) =>
        responseFor(request as Parameters<typeof responseFor>[0], {
          kind: 'finish',
          outcomeCode: 'no-safe-action',
        }),
    );
    hostedSeam.resolve.mockResolvedValue(hostedBinding(requestTurn));
    renderWorkspace();
    const user = userEvent.setup();

    // The provider option names the hosted service and what crosses it.
    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    // Appears twice by design: the option label and the collapsed summary.
    expect(screen.getAllByText('Gemini (hosted service)').length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /goal text and bounded observations to Google Gemini through the GIMPshop hosted service/,
      ),
    ).toBeTruthy();
    expect(screen.getByText('Hosted Gemini Ready')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Explore \d+ Capabilities/u }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Explore Local Planner/u }),
    ).toBeNull();

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(within(settings).getByText('Connected · Hosted Gemini')).toBeTruthy();
    expect(within(settings).getByText('Google Gemini Transfer Details')).toBeTruthy();
    expect(settings.textContent).toContain(
      AGENT_RUN_HOSTED_ROUTE_COPY,
    );
    expect(settings.textContent).not.toContain('no network request');
    expect(settings.textContent).not.toContain('through your local Gemini API key');

    // Segment consent is the VERBOSE provider-grade copy naming the hosted
    // service — never the shortened keyless copy.
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    expect(
      screen.getByText(/through the GIMPshop hosted service for this\s+reviewed segment/),
    ).toBeTruthy();
    expect(
      screen.getAllByText(
        /The service holds the provider\s+key; this browser never does/,
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.queryByText(/No network request is made and nothing is sent/),
    ).toBeNull();
    expect(
      screen.getByTestId('agent-run-interactive-s-consent').parentElement
        ?.textContent,
    ).toContain('through the hosted service');

    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() => expect(requestTurn).toHaveBeenCalledOnce(), {
      timeout: 4000,
    });
    // The outgoing request is the same strict-parsed Agent Run V1 request the
    // companion path sends, and the turn controls ride beside it.
    const [request, options] = requestTurn.mock.calls[0]! as unknown as [
      { version: string; allowRemoteContent: boolean },
      { planArmed?: boolean; signal?: AbortSignal },
    ];
    expect(request.version).toBe('agent-run-v1');
    expect(request.allowRemoteContent).toBe(true);
    expect(options.planArmed).toBe(false);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    // No companion dispatch happened: the hosted transport answered the turn.
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('revokes a companion-reviewed preview when recheck switches to the hosted route', async () => {
    installDocument();
    companion.getStatus.mockResolvedValue({ ready: true });
    renderWorkspace();
    const user = userEvent.setup();

    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    expect(
      screen.getByTestId('agent-run-interactive-s-consent').parentElement
        ?.textContent,
    ).not.toContain('through the hosted service');

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    companion.getStatus.mockResolvedValue({ ready: false });
    hostedSeam.resolve.mockResolvedValue(hostedBinding(vi.fn()));
    await user.click(
      within(settings).getByRole('button', { name: 'Recheck Connection' }),
    );

    await waitFor(() =>
      expect(
        screen.queryByTestId('agent-run-interactive-s-consent'),
      ).toBeNull(),
    );
    expect(screen.queryByAltText('Exact reviewed Agent Run preview')).toBeNull();
    expect(
      await screen.findByText(
        /run source or provider route changed, so the earlier preview and review no longer apply/i,
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    ).toBeTruthy();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('revokes a hosted-reviewed preview when recheck switches to the companion route', async () => {
    installDocument();
    hostedSeam.resolve.mockResolvedValue(hostedBinding(vi.fn()));
    renderWorkspace();
    const user = userEvent.setup();

    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    expect(
      screen.getByTestId('agent-run-interactive-s-consent').parentElement
        ?.textContent,
    ).toContain('through the hosted service');

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    companion.getStatus.mockResolvedValue({ ready: true });
    await user.click(
      within(settings).getByRole('button', {
        name: 'Recheck Hosted Service',
      }),
    );

    await waitFor(() =>
      expect(
        screen.queryByTestId('agent-run-interactive-s-consent'),
      ).toBeNull(),
    );
    expect(screen.queryByAltText('Exact reviewed Agent Run preview')).toBeNull();
    expect(
      await screen.findByText(
        /run source or provider route changed, so the earlier preview and review no longer apply/i,
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Prepare Exact Preview' }),
    ).toBeTruthy();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('describes the selected on-device planner even while Hosted Gemini is available', async () => {
    installDocument();
    hostedSeam.resolve.mockResolvedValue(
      hostedBinding(
        vi.fn(async (request: unknown) =>
          responseFor(request as Parameters<typeof responseFor>[0], {
            kind: 'finish',
            outcomeCode: 'no-safe-action',
          }),
        ),
      ),
    );
    renderWorkspace();
    const user = userEvent.setup();

    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    await user.click(screen.getByTestId('agent-run-source-local-planner'));

    const localExplorer = screen.getByRole('button', {
      name: `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities. Local planner selected: ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} supported bounded edits, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`,
    });
    expect(localExplorer.textContent).toContain(
      `Local selected · ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} single edits · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`,
    );
    expect(localExplorer.textContent).not.toContain('13 ready');

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain('Interactive S · On-device');
    expect(settings.textContent).toContain(
      'Local planner is deterministic and on-device. It makes no network request',
    );
    expect(within(settings).queryByText('Connected · Hosted Gemini')).toBeNull();
    expect(
      within(settings).queryByText('Google Gemini Transfer Details'),
    ).toBeNull();

    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(screen.getByRole('button', { name: /Ask Local Planner For A Proposal/i }));
    await screen.findByRole('button', { name: 'Approve' });
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' }).readOnly)
      .toBe(true);
    const selector = screen.getByTestId<HTMLFieldSetElement>('agent-run-source-selector');
    expect(selector.disabled).toBe(true);
    expect(screen.getByTestId('agent-run-source-summary').textContent).toBe('Local planner');
    expect(within(selector).getByText('Gemini (hosted service)')).toBeTruthy();
    expect(within(selector).queryByText('Gemini (companion)')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('does not let a different ready transport revive a stopped hosted run', async () => {
    installDocument();
    const requestTurn = vi.fn(async () => {
      throw new AgentCompanionFailureError('companion-unavailable');
    });
    hostedSeam.resolve.mockResolvedValue(hostedBinding(requestTurn));
    renderWorkspace();
    const user = userEvent.setup();

    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));
    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() => expect(requestTurn).toHaveBeenCalledOnce(), {
      timeout: 4000,
    });

    const prepare = screen.getByRole('button', {
      name: /^(?:Prepare|Refresh) Exact Preview$/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(true));

    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    companion.getStatus.mockResolvedValue({ ready: true });
    await user.click(
      within(settings).getByRole('button', {
        name: 'Recheck Hosted Service',
      }),
    );

    await waitFor(() => expect(companion.getStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Hosted Gemini Unavailable')).toBeTruthy();
    expect(prepare.disabled).toBe(true);
    expect(settings.textContent).toContain(
      AGENT_HOSTED_GEMINI_DISCONNECTED_COPY,
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(requestTurn).toHaveBeenCalledOnce();
  });

  it('retains the hosted source while final review captures after a confirmed mutation', async () => {
    const original = installDocument();
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    const snapshot = {
      blob: new Blob([PNG_BYTES], { type: 'image/png' }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
      sourceHeight: 32,
      sourceWidth: 32,
    };
    let releaseCapture: ((value: typeof snapshot) => void) | undefined;
    const heldCapture = new Promise<typeof snapshot>((resolve) => {
      releaseCapture = resolve;
    });
    let captureFinalReview = false;
    let finalCaptureEntries = 0;
    const actions: CanvasActions = {
      ...canvasActions(),
      snapshotComposite: vi.fn(async () => {
        if (!captureFinalReview) return snapshot;
        finalCaptureEntries += 1;
        return heldCapture;
      }),
    };
    let turns = 0;
    const requestTurn = vi.fn(async (request: unknown, _options: unknown) => {
      turns += 1;
      if (turns === 1) {
        return responseFor(request as Parameters<typeof responseFor>[0], {
          args: { layer: 'layer-1', opacityBps: 5000 },
          kind: 'tool-call',
          tool: 'gimpshop.set_layer_properties',
        });
      }
      captureFinalReview = true;
      throw new AgentCompanionFailureError('companion-unavailable');
    });
    hostedSeam.resolve.mockResolvedValue(hostedBinding(requestTurn));
    renderWorkspace(actions);
    const user = userEvent.setup();

    try {
      await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent)
        .toBe('Gemini (hosted service)'));
      await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
      await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
      await user.click(await screen.findByRole('button', { name: 'Approve' }));
      await screen.findByRole('heading', { name: 'Applied — Review Result' });
      const committed = useEditorStore.getState().document;
      expect(committed?.revision).toBe(original.revision + 1);
      expect(committed).not.toBe(original);
      expect(committed?.layers.find((layer) => layer.id === original.activeLayerId)?.opacity)
        .toBe(0.5);
      const committedHistory = useEditorStore.getState().history.undoStack;
      expect(committedHistory).toHaveLength(historyBefore + 1);
      expect(requestTurn).toHaveBeenCalledOnce();

      if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
        const prepare = screen.getByRole<HTMLButtonElement>('button', {
          name: /^(?:Prepare|Refresh) Exact Preview$/,
        });
        await waitFor(() => expect(prepare.disabled).toBe(false));
        await user.click(prepare);
      }
      const consent = await screen.findByTestId<HTMLInputElement>('agent-run-interactive-s-consent');
      if (!consent.checked) await user.click(consent);
      const continueRun = screen.getByRole<HTMLButtonElement>('button', { name: /Review & Continue/ });
      await waitFor(() => expect(continueRun.disabled).toBe(false));
      await user.click(continueRun);
      await waitFor(() => expect(finalCaptureEntries).toBe(1));

      expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' }).readOnly)
        .toBe(true);
      const selector = screen.getByTestId<HTMLFieldSetElement>('agent-run-source-selector');
      expect(selector.disabled).toBe(true);
      expect(screen.getByTestId('agent-run-source-summary').textContent).toBe('Gemini (hosted service)');
      const disclosure = screen.getByTestId('agent-run-source-disclosure');
      expect(disclosure.querySelector('summary')?.getAttribute('aria-label'))
        .toBe('Run source — Gemini (hosted service)');
      expect(within(selector).getByText(agentRunAutomaticSourceSentence('Gemini (hosted service)')))
        .toBeTruthy();
      expect(within(selector).getByText('Gemini (hosted service)')).toBeTruthy();
      expect(within(selector).getByText(/hosted Agent Run service.*not available/)).toBeTruthy();
      expect(within(selector).queryByText('Gemini (companion)')).toBeNull();
      await user.click(screen.getByTestId('agent-run-source-local-planner'));
      expect(screen.getByTestId<HTMLInputElement>('agent-run-source-local-planner').checked).toBe(false);
      expect(screen.getByTestId<HTMLInputElement>('agent-run-source-gemini').checked).toBe(false);
      expect(useEditorStore.getState().document).toBe(committed);
      expect(useEditorStore.getState().history.undoStack).toBe(committedHistory);
      expect(companion.requestTurn).not.toHaveBeenCalled();
      expect(requestTurn).toHaveBeenCalledTimes(2);

      await act(async () => {
        captureFinalReview = false;
        releaseCapture?.(snapshot);
        await heldCapture;
      });
      await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent)
        .toBe('Local planner'));
      expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' }).readOnly)
        .toBe(false);
      const settings = screen.getByTestId('agent-run-settings');
      await user.click(within(settings).getByText('Run Settings & Privacy'));
      expect(settings.textContent).toContain('Interactive S · Hosted Gemini');
      expect(within(settings).getByText(AGENT_HOSTED_GEMINI_DISCONNECTED_COPY)).toBeTruthy();
      expect(useEditorStore.getState().document).toBe(committed);
      expect(useEditorStore.getState().history.undoStack).toBe(committedHistory);
      act(() => useEditorStore.getState().undo());
      expect(useEditorStore.getState().document).toBe(original);
      expect(companion.requestTurn).not.toHaveBeenCalled();
      expect(requestTurn).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        captureFinalReview = false;
        releaseCapture?.(snapshot);
        await heldCapture;
      });
    }
  }, 20000);

  it('failure degrades to the keyless planner under the existing companion-unavailable code', async () => {
    installDocument();
    const requestTurn = vi.fn(async () => {
      throw new AgentCompanionFailureError('companion-unavailable');
    });
    hostedSeam.resolve.mockResolvedValue(hostedBinding(requestTurn));
    renderWorkspace();
    const user = userEvent.setup();

    await screen.findByTestId('agent-run-source-gemini');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Gemini'));

    await typeGoalAndPrepare(user, 'Set the active layer opacity to 50%.');
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() => expect(requestTurn).toHaveBeenCalledOnce(), {
      timeout: 4000,
    });

    // The failed transport stops being offered — the hosted pill is gone —
    // exactly the absent-companion degradation, under the same closed code.
    await waitFor(() =>
      expect(screen.queryByText('Hosted Gemini Ready')).toBeNull(),
    );
    // The stopped receipt retains Hosted Gemini, but every unlocked drafting
    // surface now describes the source a fresh goal would actually use.
    await screen.findByTestId('agent-run-source-local-planner');
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));
    expect(
      await screen.findByText(
        /provider-free local planner recognizes this outcome/u,
      ),
    ).toBeTruthy();
    const helpers = screen.getByTestId('agent-run-goal-help');
    if (!helpers.hasAttribute('open')) {
      await user.click(
        screen.getByLabelText('Goal starters and recent goals'),
      );
    }
    expect(
      within(helpers).getByRole('button', { name: /Warm Vintage Look/u }),
    ).toBeTruthy();
    // Availability has changed, but this stopped run's disclosure retains the
    // exact route that received its reviewed segment.
    const settings = screen.getByTestId('agent-run-settings');
    await user.click(within(settings).getByText('Run Settings & Privacy'));
    expect(settings.textContent).toContain('Interactive S · Hosted Gemini');
    expect(
      within(settings).getByText(
        AGENT_HOSTED_GEMINI_DISCONNECTED_COPY,
      ),
    ).toBeTruthy();
    expect(within(settings).queryByText('Connected · Hosted Gemini')).toBeNull();
    expect(within(settings).getByText('Google Gemini Transfer Details')).toBeTruthy();
    const localExplorer = screen.getByRole('button', {
      name: `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities. Local planner selected: ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} supported bounded edits, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`,
    });
    expect(localExplorer.textContent).toContain(
      `Local selected · ${KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length} single edits · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`,
    );
    expect(localExplorer.textContent).not.toContain('13 ready');
    expect(localExplorer.getAttribute('aria-haspopup')).toBe('dialog');
    expect(localExplorer.hasAttribute('aria-controls')).toBe(false);
    // A stopped run keeps its locked source for display; editing the goal
    // releases the run identity, and the effective source is then the keyless
    // local planner again.
    await user.type(
      screen.getByRole('textbox', { name: 'Agent Run goal' }),
      ' again',
    );
    await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toContain('Local'));
    // The failure never fell through to the (not-ready) dev companion: the
    // hosted transport failed closed and nothing else was dispatched.
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });
});
