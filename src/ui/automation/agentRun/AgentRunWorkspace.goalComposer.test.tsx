// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithReviewedIntakePace } from '@/test/agentRunIntakePace';

import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from '@/lib/automation/recipe/status';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import {
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/shell/agentWorkspaceGoalDraft';

/**
 * IMP15 lane G workspace wiring.
 *
 * The goal composer replaced the bare `<textarea>` in the run workspace. This
 * suite covers only the seam: that the textarea's own contract survived, and —
 * the part that actually matters — that editing the goal still tears down the
 * prepared preview and its consent exactly as it did before, because the
 * composer routes every edit through the workspace's existing `updateGoal`.
 *
 * It lives in its own file rather than in `AgentRunWorkspace.test.tsx` so the
 * concurrently-developed lanes of this round have no shared test surface to
 * merge.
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
  resetAgentRunPrepareTeachingSessionState,
} from './AgentRunWorkspace';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import { AGENT_RUN_GO_TO_REVIEW_COPY } from '@/ui/automation/agentRun/workspace/focusNoticeCopy';
import { STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';
import {
  captureUnsubmittedGoalOnClose,
  clearUnsubmittedGoal,
  readUnsubmittedGoal,
  retainUnsubmittedGoal,
} from '@/ui/automation/agentRun/workspace/retainedGoalDraft';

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

function installDocument() {
  useEditorStore.getState().setDocument(createBlankDocument(4, 4));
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

function goalBox(): HTMLTextAreaElement {
  return screen.getByRole('textbox', {
    name: 'Agent Run goal',
  }) as HTMLTextAreaElement;
}

describe('Agent Run workspace — goal composer seam', () => {
  afterEach(cleanup);

  beforeEach(() => {
    clearUnsubmittedGoal(null);
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    useAgentWorkspaceGoalDraftStore.setState({ pending: null, composerOccupied: false });
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
    // IMP35: the teaching line under Prepare is session-only module state.
    resetAgentRunPrepareTeachingSessionState();
  });

  it('keeps the goal textarea the workspace and AppShell address by id', () => {
    installDocument();
    renderWorkspace();
    const goal = goalBox();
    expect(goal.id).toBe('agent-run-goal');
    expect(goal.maxLength).toBe(2000);
    // AppShell's Agent Run focus selector must still resolve.
    expect(
      document.querySelector(
        '[data-agent-run-primary-action]:not(:disabled), #agent-run-goal',
      ),
    ).toBeTruthy();
  });

  it('restores an idle close draft for the same document without starting work', async () => {
    const user = userEvent.setup();
    const source = createBlankDocument(4, 4);
    useEditorStore.getState().setDocument(source);
    const first = renderWorkspace();
    await user.type(goalBox(), 'Warm the image while preserving its shadows.');
    captureUnsubmittedGoalOnClose();
    first.unmount();

    renderWorkspace();
    expect(goalBox().value).toBe('Warm the image while preserving its shadows.');
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it('binds a retained no-document request to the first photo opened after close', async () => {
    const user = userEvent.setup();
    const first = renderWorkspace();
    await user.type(goalBox(), 'Warm the photo after I open it.');
    captureUnsubmittedGoalOnClose();
    first.unmount();

    const source = createBlankDocument(4, 4);
    useEditorStore.getState().setDocument(source);
    renderWorkspace();
    expect(goalBox().value).toBe('Warm the photo after I open it.');
    await waitFor(() => expect(readUnsubmittedGoal(null)).toBeNull());
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('keeps idle drafts with their document as the source changes in place', async () => {
    const user = userEvent.setup();
    const first = createBlankDocument(4, 4);
    const second = createBlankDocument(4, 4);
    useEditorStore.getState().setDocument(first);
    renderWorkspace();
    await user.type(goalBox(), 'Warm the first photo.');

    act(() => useEditorStore.getState().setDocument(second));
    await waitFor(() => expect(goalBox().value).toBe(''));
    await user.type(goalBox(), 'Cool the second photo.');
    act(() => useEditorStore.getState().setDocument(first));
    await waitFor(() => expect(goalBox().value).toBe('Warm the first photo.'));
    expect(readUnsubmittedGoal(second.id)).toBe('Cool the second photo.');
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('prefers a photo draft over newer unbound words when the photo opens', async () => {
    const user = userEvent.setup();
    const source = createBlankDocument(4, 4);
    retainUnsubmittedGoal(source.id, 'Draft for this photo.');
    renderWorkspace();
    await user.type(goalBox(), 'Unbound draft for another photo.');

    act(() => useEditorStore.getState().setDocument(source));
    await waitFor(() => expect(goalBox().value).toBe('Draft for this photo.'));
    expect(readUnsubmittedGoal(null)).toBe('Unbound draft for another photo.');
    act(() => useEditorStore.getState().setDocument(null));
    await waitFor(() => expect(goalBox().value).toBe('Unbound draft for another photo.'));
  });

  it('prefers an exact photo draft when reopening with an unbound draft also retained', () => {
    const source = createBlankDocument(4, 4);
    retainUnsubmittedGoal(null, 'Unbound draft for another photo.');
    retainUnsubmittedGoal(source.id, 'Draft for this photo.');
    useEditorStore.getState().setDocument(source);
    renderWorkspace();
    expect(goalBox().value).toBe('Draft for this photo.');
    expect(readUnsubmittedGoal(null)).toBe('Unbound draft for another photo.');
  });

  it('lets a new external draft replace retained words and retire their old copy', async () => {
    const source = createBlankDocument(4, 4);
    useEditorStore.getState().setDocument(source);
    retainUnsubmittedGoal(source.id, 'Earlier unfinished wording.');
    publishAgentWorkspaceGoalDraft('New handoff wording.');
    renderWorkspace();
    await waitFor(() => expect(goalBox().value).toBe('New handoff wording.'));
    expect(readUnsubmittedGoal(source.id)).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('retires the unfinished copy when a run starts', async () => {
    const user = userEvent.setup();
    const source = createBlankDocument(4, 4);
    useEditorStore.getState().setDocument(source);
    renderWorkspace();
    await user.type(goalBox(), 'Set opacity to 50%.');
    captureUnsubmittedGoalOnClose();
    expect(readUnsubmittedGoal(source.id)).toBe('Set opacity to 50%.');
    await user.click(screen.getByRole('button', { name: 'Prepare Exact Preview' }));
    await screen.findByTestId('agent-run-interactive-s-consent');
    expect(readUnsubmittedGoal(source.id)).toBeNull();
    captureUnsubmittedGoalOnClose();
    expect(readUnsubmittedGoal(source.id)).toBeNull();
  });

  it('hands a manually prepared preview to review without granting consent', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();
    await user.type(goalBox(), 'Set opacity to 50%.');
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' });
    await waitFor(() => expect((prepare as HTMLButtonElement).disabled).toBe(false));
    await user.click(prepare);
    const consent = await screen.findByTestId('agent-run-interactive-s-consent');
    const heading = screen.getByRole('heading', { name: AGENT_RUN_STREAM_COPY.reviewRequired });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect((consent as HTMLInputElement).checked).toBe(false);
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('preserves typing while capture settles and keeps a route to the waiting preview', async () => {
    const user = userEvent.setup();
    installDocument();
    const actions = canvasActions();
    const capture = vi.mocked(actions.snapshotComposite).getMockImplementation()!;
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(actions.snapshotComposite).mockImplementation(async (options) => {
      await blocked;
      return capture(options);
    });
    renderWorkspace(actions);
    await user.type(goalBox(), 'Set opacity to 50%.');
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' });
    await waitFor(() => expect((prepare as HTMLButtonElement).disabled).toBe(false));
    await user.click(prepare);
    goalBox().focus();
    await act(async () => { release(); });
    const consent = await screen.findByTestId('agent-run-interactive-s-consent');
    expect(document.activeElement).toBe(goalBox());
    await user.click(await screen.findByRole('button', { name: AGENT_RUN_GO_TO_REVIEW_COPY }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: AGENT_RUN_STREAM_COPY.reviewRequired }));
    expect((consent as HTMLInputElement).checked).toBe(false);
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('returns to Prepare when the requested snapshot fails', async () => {
    const user = userEvent.setup();
    installDocument();
    const actions = canvasActions();
    vi.mocked(actions.snapshotComposite).mockRejectedValue(new Error('capture failed'));
    renderWorkspace(actions);
    await user.type(goalBox(), 'Set opacity to 50%.');
    const prepare = screen.getByRole('button', { name: 'Prepare Exact Preview' });
    await waitFor(() => expect((prepare as HTMLButtonElement).disabled).toBe(false));
    await user.click(prepare);
    await screen.findAllByText(STATUS_COPY['exact-preview-unavailable']);
    await waitFor(() => expect(document.activeElement).toBe(prepare));
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('tears down the prepared preview and its consent when the goal changes', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    const consent = await screen.findByTestId(
      'agent-run-interactive-s-consent',
    );
    await user.click(consent);
    await screen.findByRole('button', { name: /Ask Gemini For A Proposal/i });

    // One keystroke in the composer must revoke the prepared preview and the
    // consent granted against it, exactly as the bare textarea did.
    await user.type(goalBox(), ' Please.');
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /Ask Gemini For A Proposal/i }),
      ).toBeNull(),
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('tears down preview and consent when a starter chip fills the goal', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await user.click(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    );
    await screen.findByRole('button', { name: /Ask Gemini For A Proposal/i });

    await user.click(
      screen.getByRole('button', { name: 'Improve Tone and Color' }),
    );
    expect(goalBox().value).toBe(
      'Improve tone and color while keeping the edit non-destructive.',
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /Ask Gemini For A Proposal/i }),
      ).toBeNull(),
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  // IMP35 (ux lens #2): Cmd/Ctrl+Enter performs the current primary action.
  it('prepares the exact preview on Cmd+Enter before a preview exists', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    fireEvent.keyDown(goalBox(), { key: 'Enter', metaKey: true });
    // Preparing is local, free, and consentless: the preview arrives for
    // review, no consent exists yet, and nothing was dispatched.
    expect(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    ).toBeTruthy();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it('submits the run on Cmd+Enter once the preview and consent are current', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await user.click(
      await screen.findByTestId('agent-run-interactive-s-consent'),
    );
    await screen.findByRole('button', { name: /Ask Gemini For A Proposal/i });
    fireEvent.keyDown(goalBox(), { key: 'Enter', metaKey: true });
    // The same action the Watch primary button performs, as before IMP35.
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledTimes(1));
  });

  it('keeps the chord dead while the primary action is genuinely disabled', async () => {
    // No document open: Prepare is disabled with a stated reason, and the
    // chord matches it — dead air with the reason on screen is correct.
    const user = userEvent.setup();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    expect(
      await screen.findByText(
        STATUS_COPY['document-or-canvas-unavailable'],
      ),
    ).toBeTruthy();
    fireEvent.keyDown(goalBox(), { key: 'Enter', metaKey: true });
    await act(() => Promise.resolve());
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  // IMP35 (ux lens #7): one quiet teaching line under the primary action,
  // session-only, gone from the first preparation onward.
  it("shows the teaching line under Prepare only until the session's first preview", async () => {
    const user = userEvent.setup();
    installDocument();
    const first = renderWorkspace();

    const note = screen.getByTestId('agent-run-prepare-teaching');
    expect(note.textContent).toContain(
      'exact snapshot of your document that you see before any proposed edit can run',
    );
    // Placement: under the primary action, so it can never push the action
    // off the 390 × 720 first screen the canary protects.
    const action = document.querySelector('[data-agent-run-primary-action]');
    expect(action).toBeTruthy();
    expect(
      Boolean(
        action &&
          action.compareDocumentPosition(note) &
            Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Set the active layer opacity to 50%.');
    expect(goalInput.value).toBe('Set the active layer opacity to 50%.');
    const prepare = screen.getByRole('button', {
      name: 'Prepare Exact Preview',
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await waitFor(() =>
      expect(screen.queryByTestId('agent-run-prepare-teaching')).toBeNull(),
    );

    // Session-only: a fresh mount in the same tab session stays quiet, and
    // nothing was persisted anywhere to make it so.
    first.unmount();
    installDocument();
    renderWorkspace();
    expect(screen.queryByTestId('agent-run-prepare-teaching')).toBeNull();
  });

  it('renders the local preflight verdict beside the goal without granting anything', async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const goalInput = goalBox();
    goalInput.focus();
    await user.paste('Merge the layers and flatten everything.');
    expect(goalInput.value).toBe('Merge the layers and flatten everything.');
    expect(await screen.findByText('Outside Agent Run')).toBeTruthy();
    // Advisory only: a refused-looking verdict neither blocks preparing nor
    // creates consent.
    expect(
      (
        screen.getByRole('button', {
          name: 'Prepare Exact Preview',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(screen.queryByTestId('agent-run-interactive-s-consent')).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });


  it('consumes a palette-published goal draft into the composer, one-shot (IMP39 wire)', async () => {
    // The command palette publishes into the mailbox and opens the workspace; the workspace's
    // consumption effect routes the draft through the ordinary updateGoal path. One-shot: the
    // store must be empty afterwards so a remount can never re-apply a stale draft. Draft only —
    // nothing here runs, prepares, or consents, which the composer's untouched pipeline state
    // already guarantees (the primary action still reads Prepare).
    publishAgentWorkspaceGoalDraft('Give this a warm vintage look.');
    renderWorkspace();
    const goalInput = await screen.findByRole('textbox', { name: 'Agent Run goal' });
    await waitFor(() => expect((goalInput as HTMLTextAreaElement).value).toBe('Give this a warm vintage look.'));
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
  });

  it('retains a hidden recipient draft without taking focus until legacy navigation succeeds', async () => {
    const content = (recipientActive: boolean) => <TooltipProvider><CanvasActionsProvider><CanvasHarness actions={canvasActions()}>
      <input aria-label="Other composer" /><AgentRunWorkspace executionAvailable recipientActive={recipientActive} />
    </CanvasHarness></CanvasActionsProvider></TooltipProvider>;
    const mounted = render(content(false));
    const other = screen.getByRole('textbox', { name: 'Other composer' }); other.focus();
    act(() => { publishAgentWorkspaceGoalDraft('Review this pending legacy request'); });
    await act(async () => {});
    expect(useAgentWorkspaceGoalDraftStore.getState().pending?.goalText).toBe('Review this pending legacy request');
    expect(document.activeElement).toBe(other);
    expect(goalBox().value).not.toBe('Review this pending legacy request');
    mounted.rerender(content(true));
    await waitFor(() => expect(goalBox().value).toBe('Review this pending legacy request'));
    expect(useAgentWorkspaceGoalDraftStore.getState().pending).toBeNull();
  });

  it('reports a mounted, unsent composer draft as occupied and clears it on unmount', async () => {
    const user = userEvent.setup();
    installDocument();
    const mounted = renderWorkspace();
    await user.type(goalBox(), 'Keep this local draft unsent.');
    await waitFor(() => expect(useAgentWorkspaceGoalDraftStore.getState().composerOccupied).toBe(true));
    mounted.unmount();
    expect(useAgentWorkspaceGoalDraftStore.getState().composerOccupied).toBe(false);
  });

});
