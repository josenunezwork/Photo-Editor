// @vitest-environment jsdom
/*
 * AX9 — park and resume, proven from the workspace side.
 *
 * What lives here, and deliberately nowhere else:
 * - the run-aware `beforeunload` door (registered exactly while a stage is
 *   nonterminal, prompt-only, no async work);
 * - Park's honesty: `parkable` and `parkRun` publish from the same predicate
 *   the checkpoint writer refuses on, so a park offered mid-action or before
 *   a run exists resolves 'unavailable' instead of pretending;
 * - the resume rehydration invariant (ADR 0058): after an explicit resume the
 *   run stays cleared — stage idle, no preview, no consent — and only the
 *   operator's own goal text returns, as a draft, and only on an exact
 *   plan-digest match against the local Assignment store;
 * - the AX5/AX6 handoffs: the brief pump arms at workspace mount, and a run
 *   bound to an Assignment segment reports its terminal outcome beside the
 *   run-history append.
 */
import {
  act,
  cleanup,
  
  screen,
  waitFor,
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
import {
  createAgentAssignmentV1,
  listAgentAssignmentsV1,
} from '@/lib/automation/agent/delegation/agentAssignmentStore';
import { digestCanonicalJson } from '@/lib/automation/core';
import {
  clearInteractiveAgentRunRecoveryBridgeForTests,
  enqueueInteractiveAgentRunRecovery,
} from '@/automationRuntime/interactiveAgentRunRecoveryBridge';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { AGENT_CHECKPOINT_REPLACEMENT_COPY, CHECKPOINT_STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { InteractiveRunCheckpointV1 } from '@/lib/automation/project/jobs/interactiveRunCheckpoint';
import { captureUnsubmittedGoalOnClose, readUnsubmittedGoal } from '@/ui/automation/agentRun/workspace/retainedGoalDraft';

const companion = vi.hoisted(() => ({
  getStatus: vi.fn(),
  requestTurn: vi.fn(),
}));
const localExecution = vi.hoisted(() => ({ execute: vi.fn() }));
const jobsDatabase = vi.hoisted(() => ({
  createInteractiveRunJob: vi.fn(),
  updateInteractiveRunCheckpoint: vi.fn(),
  loadInteractiveRunJob: vi.fn(),
  loadInteractiveRunForExplicitResume: vi.fn(),
}));
const segmentBridge = vi.hoisted(() => ({
  consume: vi.fn<() => { assignmentId: string; segmentId: string } | null>(
    () => null,
  ),
  record: vi.fn(),
}));
const briefPump = vi.hoisted(() => ({ arm: vi.fn(() => () => {}) }));

vi.mock('@/lib/automation/provider/agentCompanion', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/automation/provider/agentCompanion')
  >()),
  getAgentCompanionStatus: companion.getStatus,
  requestAgentCompanionTurn: companion.requestTurn,
}));

vi.mock('@/lib/automation/agent/local/agentLocalToolExecution', () => ({
  executeAgentLocalToolV1: localExecution.execute,
}));

vi.mock('@/lib/automation/project/jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/automation/project/jobs')>()),
  automationJobsDatabase: jobsDatabase,
}));

vi.mock('@/automationRuntime/agentAssignmentSegmentBridge', () => ({
  consumeBoundAgentAssignmentSegment: segmentBridge.consume,
  recordAgentAssignmentSegmentOutcome: segmentBridge.record,
}));

vi.mock('@/lib/automation/agent/brief/agentBriefPump', () => ({
  armAgentBriefPumpV1: briefPump.arm,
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

const GOAL_DIGEST_BUDGET = {
  maxDepth: 2,
  maxNodes: 8,
  maxStringCodeUnits: 2048,
  maxUtf8Bytes: 4096,
} as const;
const GOAL_DIGEST_DOMAIN = { domain: 'gimpshop/interactive-run-goal/v1' };
const PARKED_GOAL = 'Set the active layer opacity to 50%.';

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

function installDocument(): Document {
  const document = createBlankDocument(32, 32, 'Parked Agent Run');
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(props: { readonly now?: () => number } = {}) {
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

async function prepareAndApprove(user: ReturnType<typeof userEvent.setup>) {
  const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
  goalInput.focus();
  await user.paste(PARKED_GOAL);
  expect(goalInput.value).toBe(PARKED_GOAL);
  const prepare = screen.getByRole('button', {
    name: 'Prepare Exact Preview',
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  await user.click(
    await screen.findByTestId('agent-run-interactive-s-consent'),
  );
}

/** Goal, preview, consent, dispatch, Approve, commit, review pause. */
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

function dispatchBeforeUnload(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function storedGoalDigest(goal: string): Promise<string> {
  return digestCanonicalJson(
    { goal },
    GOAL_DIGEST_BUDGET,
    GOAL_DIGEST_DOMAIN,
  );
}

function loadedCheckpoint(planDigest: string) {
  return {
    status: 'loaded' as const,
    run: {
      job: { id: 'job-parked' },
      checkpoint: {
        checkpointDigest: 'c'.repeat(64),
        counters: {
          turns: 1,
          mutationAuthorityConsumed: 1,
          visualObservations: 0,
        },
        digests: {
          plan: planDigest,
          source: 'b'.repeat(64),
          catalog: 'e'.repeat(64),
          engine: 'f'.repeat(64),
        },
        journal: [],
        reload: { uncertainQuarantine: false },
      },
    },
  };
}

describe('AX9 park and resume', () => {
  beforeEach(() => {
    localStorage.clear();
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    jobsDatabase.createInteractiveRunJob.mockReset();
    jobsDatabase.updateInteractiveRunCheckpoint.mockReset();
    jobsDatabase.loadInteractiveRunJob.mockReset();
    jobsDatabase.loadInteractiveRunForExplicitResume.mockReset();
    segmentBridge.consume.mockReset();
    segmentBridge.consume.mockReturnValue(null);
    segmentBridge.record.mockReset();
    briefPump.arm.mockClear();
    companion.getStatus.mockResolvedValue({ ready: true });
    jobsDatabase.createInteractiveRunJob.mockImplementation(async (checkpoint) => ({
      status: 'created',
      run: {
        job: { id: 'job-parked' },
        checkpoint,
      },
    }));
    jobsDatabase.updateInteractiveRunCheckpoint.mockImplementation(async (_jobId, _digest, checkpoint) => ({
      status: 'updated',
      run: {
        job: { id: 'job-parked' },
        checkpoint,
      },
    }));
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    clearInteractiveAgentRunRecoveryBridgeForTests();
    useAgentWorkspaceStore.setState({ parkable: false, parkRun: null });
    localStorage.clear();
  });

  it('registers the reload guard exactly while a stage is nonterminal', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    // Idle: no run state exists, so a reload must not prompt.
    expect(dispatchBeforeUnload()).toBe(false);

    const goalInput = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Agent Run goal' });
    goalInput.focus();
    await user.paste(PARKED_GOAL);
    expect(goalInput.value).toBe(PARKED_GOAL);
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await screen.findByTestId('agent-run-interactive-s-consent');

    // Nonterminal (a prepared preview holds live run state): the page asks
    // the browser to prompt. jsdom shows no native dialog; preventDefault on
    // the dispatched event is the whole page-controllable contract.
    expect(dispatchBeforeUnload()).toBe(true);

    // Editing the goal back to empty tears the run state down to idle, and
    // the listener must be gone with it.
    await user.clear(screen.getByRole('textbox', { name: 'Agent Run goal' }));
    await waitFor(() => expect(dispatchBeforeUnload()).toBe(false));
  });

  it('arms the queued-brief pump once the workspace mounts (AX5 handoff)', async () => {
    installDocument();
    renderWorkspace();
    await waitFor(() => expect(briefPump.arm).toHaveBeenCalled());
  });

  it('publishes parkability from the checkpoint writer predicate: never mid-request, never before a run', async () => {
    const user = userEvent.setup();
    installDocument();
    let releaseTurn: ((value: unknown) => void) | undefined;
    companion.requestTurn.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseTurn = resolve as (value: unknown) => void;
        }),
    );
    renderWorkspace();

    // Before any run: nothing to park.
    expect(useAgentWorkspaceStore.getState().parkable).toBe(false);
    await expect(
      useAgentWorkspaceStore.getState().parkRun?.(),
    ).resolves.toBe('unavailable');

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }),
    );
    await screen.findByRole('button', { name: 'Stop' });

    // Mid-request the checkpoint writer refuses, so Park must not be offered
    // and a stale callback must answer 'unavailable' rather than pretending.
    expect(useAgentWorkspaceStore.getState().parkable).toBe(false);
    await expect(
      useAgentWorkspaceStore.getState().parkRun?.(),
    ).resolves.toBe('unavailable');
    expect(jobsDatabase.createInteractiveRunJob).not.toHaveBeenCalled();
    releaseTurn?.({});
  }, 15000);

  it('parks a paused run: checkpoint written, goal text retained locally', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace({ now: () => 42_000 });

    await runOneReviewedMutation(user);
    // The safe-boundary auto-save reaches Jobs on its own; Park's checkpoint
    // travels the exact same writer.
    await waitFor(() =>
      expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalled(),
    );
    await waitFor(() =>
      expect(useAgentWorkspaceStore.getState().parkable).toBe(true),
    );

    let parked: 'parked' | 'unavailable' | undefined;
    await act(async () => {
      parked = await useAgentWorkspaceStore.getState().parkRun?.();
    });
    expect(parked).toBe('parked');

    // The deliberate park also retained the operator's own goal text in the
    // local Assignment store — brief byte-identical, authority 'none'.
    const listed = await listAgentAssignmentsV1();
    if (listed.status !== 'ready') throw new Error('assignment store not ready');
    const retained = listed.assignments.find(
      (record) => record.brief === PARKED_GOAL,
    );
    expect(retained).toBeDefined();
    expect(retained?.executionAuthority).toBe('none');

    // Parking twice never duplicates the record.
    await act(async () => {
      await useAgentWorkspaceStore.getState().parkRun?.();
    });
    const relisted = await listAgentAssignmentsV1();
    if (relisted.status !== 'ready') throw new Error('assignment store not ready');
    expect(
      relisted.assignments.filter((record) => record.brief === PARKED_GOAL),
    ).toHaveLength(1);
  }, 15000);

  it('coalesces a held checkpoint with later mutation receipts without duplicating the captured prefix', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    let settle!: (value: unknown) => void;
    let firstCheckpoint!: InteractiveRunCheckpointV1;
    jobsDatabase.createInteractiveRunJob.mockImplementationOnce((checkpoint: InteractiveRunCheckpointV1) => {
      firstCheckpoint = checkpoint;
      return new Promise((resolve) => { settle = resolve; });
    });
    renderWorkspace();
    await runOneReviewedMutation(user);
    await waitFor(() => expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(1));
    if (!screen.queryByTestId('agent-run-interactive-s-consent')) {
      await user.click(screen.getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/ }));
    }
    const consent = await screen.findByTestId('agent-run-interactive-s-consent') as HTMLInputElement;
    if (!consent.checked) await user.click(consent);
    await user.click(screen.getByRole('button', { name: 'Review & Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledTimes(2));
    await screen.findByRole('heading', { name: 'Applied — Review Result' });
    expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(1);
    expect(jobsDatabase.updateInteractiveRunCheckpoint).not.toHaveBeenCalled();
    let park!: Promise<'parked' | 'unavailable'>;
    let parkSettled = false;
    act(() => {
      park = useAgentWorkspaceStore.getState().parkRun!();
      void park.then(() => { parkSettled = true; });
    });
    expect(parkSettled).toBe(false);
    await act(async () => {
      settle({ status: 'created', run: { job: { id: 'job-parked' }, checkpoint: firstCheckpoint } });
      expect(await park).toBe('parked');
    });
    expect(jobsDatabase.updateInteractiveRunCheckpoint).toHaveBeenCalledTimes(1);
    const latest = jobsDatabase.updateInteractiveRunCheckpoint.mock.calls[0][2] as InteractiveRunCheckpointV1;
    expect(latest.journal.slice(0, firstCheckpoint.journal.length)).toEqual(firstCheckpoint.journal);
    expect(latest.journal.filter((entry) => entry.kind === 'execution' && entry.sideEffect === 'mutation')).toHaveLength(2);
    expect(latest.journal.map((entry) => entry.sequence)).toEqual(latest.journal.map((_entry, index) => index));
    expect(latest.counters.mutationAuthorityConsumed).toBe(2);
    expect(latest.counters.turns).toBe(2);
    expect(screen.getByText(CHECKPOINT_STATUS_COPY['checkpoint-saved'])).toBeTruthy();
  }, 15000);

  it('autosave and Park refuse typed missing without recreating deleted recovery data', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    renderWorkspace();
    await runOneReviewedMutation(user);
    await act(async () => { expect(await useAgentWorkspaceStore.getState().parkRun!()).toBe('parked'); });
    const creations = jobsDatabase.createInteractiveRunJob.mock.calls.length;
    jobsDatabase.updateInteractiveRunCheckpoint.mockResolvedValue({ status: 'missing' });
    await act(async () => { expect(await useAgentWorkspaceStore.getState().parkRun!()).toBe('unavailable'); });
    await screen.findByText(CHECKPOINT_STATUS_COPY['checkpoint-missing']);
    const updates = jobsDatabase.updateInteractiveRunCheckpoint.mock.calls.length;
    await act(async () => { expect(await useAgentWorkspaceStore.getState().parkRun!()).toBe('unavailable'); });
    expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(creations);
    expect(jobsDatabase.updateInteractiveRunCheckpoint).toHaveBeenCalledTimes(updates);
  }, 15000);

  it('refuses explicit replacement when a same-digest record now exists at the missing locator', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    renderWorkspace();
    await runOneReviewedMutation(user);
    await act(async () => { await useAgentWorkspaceStore.getState().parkRun!(); });
    const creations = jobsDatabase.createInteractiveRunJob.mock.calls.length;
    const checkpoint = jobsDatabase.updateInteractiveRunCheckpoint.mock.calls.at(-1)?.[2] as InteractiveRunCheckpointV1;
    jobsDatabase.updateInteractiveRunCheckpoint.mockResolvedValue({ status: 'missing' });
    await act(async () => { expect(await useAgentWorkspaceStore.getState().parkRun!()).toBe('unavailable'); });
    jobsDatabase.loadInteractiveRunJob.mockResolvedValue({ status: 'loaded', run: {
      job: { id: 'job-parked', updatedAt: 99999 }, checkpoint,
    } });
    await user.click(screen.getByTestId('agent-run-settings').querySelector('summary')!);
    await user.click(await screen.findByRole('button', { name: AGENT_CHECKPOINT_REPLACEMENT_COPY.replace }));
    await screen.findByText(CHECKPOINT_STATUS_COPY['checkpoint-save-refused']);
    expect(jobsDatabase.loadInteractiveRunJob).toHaveBeenCalledExactlyOnceWith('job-parked');
    expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(creations);
  }, 15000);

  it.each(['Stop', 'hydrate'] as const)('%s retires a held Park write without automatic checkpoint recreation', async (boundary) => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    let settle!: (value: unknown) => void;
    let checkpoint!: InteractiveRunCheckpointV1;
    jobsDatabase.createInteractiveRunJob.mockImplementationOnce((value: InteractiveRunCheckpointV1) => {
      checkpoint = value;
      return new Promise((resolve) => { settle = resolve; });
    });
    renderWorkspace();
    await runOneReviewedMutation(user);
    await waitFor(() => expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(1));
    let park!: Promise<'parked' | 'unavailable'>;
    act(() => { park = useAgentWorkspaceStore.getState().parkRun!(); });
    if (boundary === 'Stop') {
      await user.click(screen.getAllByRole('button', { name: 'Stop' })[0]);
    } else {
      jobsDatabase.loadInteractiveRunForExplicitResume.mockResolvedValue(loadedCheckpoint(checkpoint.digests.plan));
      await act(async () => {
        enqueueInteractiveAgentRunRecovery({ jobId: 'job-parked', checkpointDigest: 'c'.repeat(64), authorityGranted: false });
      });
      await screen.findByText(CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted']);
    }
    expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(1);
    expect(jobsDatabase.updateInteractiveRunCheckpoint).not.toHaveBeenCalled();
    await act(async () => {
      settle({ status: 'created', run: { job: { id: 'job-parked' }, checkpoint } });
      expect(await park).toBe('unavailable');
    });
    expect(jobsDatabase.createInteractiveRunJob).toHaveBeenCalledTimes(1);
    expect(jobsDatabase.updateInteractiveRunCheckpoint).not.toHaveBeenCalled();
    const assignments = await listAgentAssignmentsV1();
    if (assignments.status !== 'ready') throw new Error('assignment store not ready');
    expect(assignments.assignments).toHaveLength(0);
    expect(screen.queryByText(CHECKPOINT_STATUS_COPY['checkpoint-saved'])).toBeNull();
  }, 15000);

  it('settles an externally aborted proposal once and keeps its late abort separate from the next review', async () => {
    const user = userEvent.setup();
    const controllers: AbortController[] = [];
    const NativeAbortController = AbortController;
    class TrackedAbortController extends NativeAbortController {
      constructor() { super(); controllers.push(this); }
    }
    vi.stubGlobal('AbortController', TrackedAbortController);
    const signals: AbortSignal[] = [];
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0], options: { signal: AbortSignal }) => {
      signals.push(options.signal);
      return Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL));
    });
    installDocument();
    installCommittedExecution();
    renderWorkspace();
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    const oldApprove = await screen.findByRole('button', { name: 'Approve' });
    const controller = controllers.find((value) => value.signal === signals[0]);
    expect(controller).toBeDefined();
    await act(async () => { controller!.abort(); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
    expect(localExecution.execute).not.toHaveBeenCalled();
    act(() => { oldApprove.click(); });
    expect(localExecution.execute).not.toHaveBeenCalled();
    const prepare = screen.getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/ }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await user.click(await screen.findByTestId('agent-run-interactive-s-consent'));
    await user.click(screen.getByRole('button', { name: 'Review & Continue' }));
    const newApprove = await screen.findByRole('button', { name: 'Approve' });
    await act(async () => { signals[0].dispatchEvent(new Event('abort')); controller!.abort(); });
    expect(screen.getByRole('button', { name: 'Approve' })).toBe(newApprove);
    expect(signals[1].aborted).toBe(false);
    expect(localExecution.execute).not.toHaveBeenCalled();
    await user.click(newApprove);
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  }, 15000);

  it('lets reentrant Stop during resolver settlement revoke execution before an approved proposal can commit', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    companion.requestTurn.mockImplementation((request: Parameters<typeof responseFor>[0]) =>
      Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)));
    renderWorkspace();
    await prepareAndApprove(user);
    await user.click(screen.getByRole('button', { name: /Ask Gemini For A Proposal/i }));
    const approve = await screen.findByRole('button', { name: 'Approve' });
    const stop = screen.getAllByRole('button', { name: 'Stop' })[0];
    const signal = (companion.requestTurn.mock.calls[0][1] as { signal: AbortSignal }).signal;
    const remove = signal.removeEventListener.bind(signal);
    let reentered = false;
    const removeSpy = vi.spyOn(signal, 'removeEventListener').mockImplementation((type, listener, options) => {
      if (type === 'abort' && !reentered) { reentered = true; stop.click(); }
      remove(type, listener, options);
    });
    await user.click(approve);
    removeSpy.mockRestore();
    expect(reentered).toBe(true);
    expect(signal.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(companion.requestTurn).toHaveBeenCalledTimes(1);
  }, 15000);

  it('restores goal text as a draft on resume — stage idle, no preview, no consent', async () => {
    installDocument();
    const created = await createAgentAssignmentV1(
      {
        title: 'Parked opacity run',
        brief: PARKED_GOAL,
        constraints: [],
        successChecks: [],
        scope: { kind: 'active-document' },
      },
      { now: 1_000 },
    );
    expect(created.status).toBe('stored');
    jobsDatabase.loadInteractiveRunForExplicitResume.mockResolvedValue(
      loadedCheckpoint(await storedGoalDigest(PARKED_GOAL)),
    );
    renderWorkspace();
    // Let the mount-time companion probe settle first (its status panel hides
    // on ready+idle), so the resume's own status is not raced by the probe.
    await waitFor(() =>
      expect(document.querySelector('[data-agent-run-stage]')).toBeNull(),
    );

    await act(async () => {
      enqueueInteractiveAgentRunRecovery({
        jobId: 'job-parked',
        checkpointDigest: 'c'.repeat(64),
        authorityGranted: false,
      });
    });

    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(goal.value).toBe(PARKED_GOAL));
    expect(
      screen.getByText(CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal']),
    ).toBeTruthy();
    // ADR 0058 clause 1: a draft is not a run. The run identity stays
    // cleared, nothing is prepared, and nothing is consented.
    expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe('idle');
    expect(
      screen.queryByRole('img', { name: 'Exact reviewed Agent Run preview' }),
    ).toBeNull();
    expect(
      screen.queryByTestId('agent-run-interactive-s-consent'),
    ).toBeNull();
  });

  it('refuses goal text whose digest does not match the checkpoint plan digest', async () => {
    const user = userEvent.setup();
    installDocument();
    const created = await createAgentAssignmentV1(
      {
        title: 'A different parked run',
        brief: 'Blur the background of the other document.',
        constraints: [],
        successChecks: [],
        scope: { kind: 'active-document' },
      },
      { now: 1_000 },
    );
    expect(created.status).toBe('stored');
    // The checkpoint's plan digest names a different sentence than any
    // stored brief: nothing may come back.
    jobsDatabase.loadInteractiveRunForExplicitResume.mockResolvedValue(
      loadedCheckpoint(await storedGoalDigest(PARKED_GOAL)),
    );
    renderWorkspace();
    await waitFor(() =>
      expect(document.querySelector('[data-agent-run-stage]')).toBeNull(),
    );

    // Resume WHILE a prepared preview is on screen: the mismatch path takes
    // no goal-draft detour, so the resume block's own
    // invalidatePreviewAuthority() is the only thing standing between the
    // stale preview and the cleared run (the M4 fixture).
    await prepareAndApprove(user);
    expect(
      screen.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
    ).toBeTruthy();

    await act(async () => {
      enqueueInteractiveAgentRunRecovery({
        jobId: 'job-parked',
        checkpointDigest: 'c'.repeat(64),
        authorityGranted: false,
      });
    });

    await screen.findByText(
      CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted'],
    );
    expect(
      screen.queryByRole('img', { name: 'Exact reviewed Agent Run preview' }),
    ).toBeNull();
    expect(
      screen.queryByTestId('agent-run-interactive-s-consent'),
    ).toBeNull();
    // On this path no draft lands, so no goal edit ever re-clears the stage:
    // the resume block's own setStage('idle') is the only thing that makes
    // the cleared run idle (the M3 fixture).
    expect(
      document
        .querySelector('[data-agent-run-stage]')
        ?.getAttribute('data-agent-run-stage'),
    ).toBe('idle');
    // Flush the digest-match microtasks before asserting nothing landed.
    await act(async () => {
      await Promise.resolve();
    });
    const goal = screen.getByRole('textbox', {
      name: 'Agent Run goal',
    }) as HTMLTextAreaElement;
    expect(goal.value).toBe('');
    expect(
      screen.queryByText(
        CHECKPOINT_STATUS_COPY['checkpoint-resumed-with-goal'],
      ),
    ).toBeNull();
  });

  it('retires an idle draft when redacted checkpoint resume clears the goal', async () => {
    const user = userEvent.setup();
    const source = installDocument();
    jobsDatabase.loadInteractiveRunForExplicitResume.mockResolvedValue(
      loadedCheckpoint(await storedGoalDigest(PARKED_GOAL)),
    );
    renderWorkspace();
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' }) as HTMLTextAreaElement;
    await user.type(goal, 'An unrelated unfinished goal.');
    captureUnsubmittedGoalOnClose();
    expect(readUnsubmittedGoal(source.id)).toBe('An unrelated unfinished goal.');

    await act(async () => {
      enqueueInteractiveAgentRunRecovery({
        jobId: 'job-parked',
        checkpointDigest: 'c'.repeat(64),
        authorityGranted: false,
      });
    });
    await screen.findByText(CHECKPOINT_STATUS_COPY['checkpoint-resumed-redacted']);
    await waitFor(() => expect(goal.value).toBe(''));
    captureUnsubmittedGoalOnClose();
    expect(readUnsubmittedGoal(source.id)).toBeNull();
  });

  it('closes a bound Assignment segment beside the run-history append (AX6 handoff)', async () => {
    const user = userEvent.setup();
    installDocument();
    installCommittedExecution();
    segmentBridge.consume.mockReturnValue({
      assignmentId: 'assignment-11111111-1111-4111-8111-111111111111',
      segmentId: 'segment-22222222-2222-4222-8222-222222222222',
    });
    companion.requestTurn.mockImplementation(
      (request: Parameters<typeof responseFor>[0]) =>
        Promise.resolve(responseFor(request, LAYER_OPACITY_PROPOSAL)),
    );
    renderWorkspace({ now: () => 42_000 });

    await runOneReviewedMutation(user);
    expect(segmentBridge.consume).toHaveBeenCalledTimes(1);
    expect(segmentBridge.record).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Keep Result' }));
    await waitFor(() => expect(segmentBridge.record).toHaveBeenCalledOnce());
    expect(segmentBridge.record).toHaveBeenCalledWith({
      assignmentId: 'assignment-11111111-1111-4111-8111-111111111111',
      segmentId: 'segment-22222222-2222-4222-8222-222222222222',
      runKey: expect.stringMatching(/./) as unknown as string,
      terminalStatus: 'result-kept',
      endedAt: 42_000,
    });
  }, 15000);
});
