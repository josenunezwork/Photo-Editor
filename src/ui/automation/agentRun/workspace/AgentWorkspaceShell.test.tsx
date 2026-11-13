// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/ui/automation/agentRun/AgentRunWorkspace', () => ({
  AgentRunWorkspace: () => {
    // CR1 — the mock registers a peek owner the way the real workspace does,
    // so the Shell's peek transition can be exercised without the run loop.
    const peek = useAgentWorkspacePeek();
    // CR4-peek repair — the same registration CR1 always made, with its
    // presence as state so a test can make the offer ARRIVE and LEAVE while
    // the sheet is standing. `absent` is a third value on purpose: an owner
    // registered with `active: false` is not the same thing as no owner at
    // all, and CR1's "an inactive owner is not an owner" case needs the first.
    const [canvasReplyOwner, setCanvasReplyOwner] = useState<CanvasReplyOwnerState>(
      canvasReplyOwnerAbsent.value ? 'absent' : peekOwnerActive.value ? 'active' : 'inactive',
    );
    canvasReplyOwnerControl.current = setCanvasReplyOwner;
    useEffect(() => {
      if (canvasReplyOwner === 'absent') return;
      return peek.registerPeek({
        kind: 'canvas-reply',
        ownerToken: 'canvas-reply:test',
        leaseToken: null,
        title: 'Add Non-destructive Adjustment',
        target: 'Current document',
        active: canvasReplyOwner === 'active',
        approve: () => undefined,
        requestCommittedFrame: () => undefined,
        requestProposalFrame: () => undefined,
        returnToReview: () => undefined,
      });
    }, [canvasReplyOwner, peek]);
    // CR4-peek — the second owner kind, registered exactly as the run loop
    // does it: an admitted Instant window whose witnessed edits are applied,
    // with no lease, no proposal and no verb of its own. It is state rather
    // than a constant so a test can END the window — Keep, the exit, a
    // revocation, an emptied group — while the sheet is standing.
    const [runHistoryOwner, setRunHistoryOwner] = useState(runHistoryOwnerActive.value);
    settleRunHistoryOwner.current = () => setRunHistoryOwner(false);
    admitRunHistoryOwner.current = () => setRunHistoryOwner(true);
    useEffect(() => {
      if (!runHistoryOwner) return;
      return peek.registerPeek({
        kind: 'run-history',
        ownerToken: 'agent-instant-run-history:test',
        active: true,
      });
    }, [peek, runHistoryOwner]);
    // CR6c — the third owner kind: post-edit change marks published over a
    // frame that has already committed. State, not a constant, so a test can
    // SETTLE it the way `Keep` settles it in the run loop.
    const [lookMarksOwner, setLookMarksOwner] = useState(lookMarksOwnerActive.value);
    settleLookMarksOwner.current = () => setLookMarksOwner(false);
    useEffect(() => {
      if (!lookMarksOwner) return;
      return peek.registerPeek({
        kind: 'look-marks',
        ownerToken: 'agent-look-marks:test',
        active: true,
        settle: () => setLookMarksOwner(false),
      });
    }, [lookMarksOwner, peek]);
    return (
      <>
        <textarea
          aria-label="Mock Agent Run goal"
          id="agent-run-goal"
        />
        <button data-agent-run-primary-action="true" type="button">
          Mock primary action
        </button>
      </>
    );
  },
}));

vi.mock('@/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost', () => ({
  CreativePartnerWorkspaceHost: () => {
    const [ready, setReady] = useState(askComposerInitiallyReady.value);
    revealAskComposer.current = () => setReady(true);
    return <div data-testid="creative-partner-workspace">
      {ready ? <textarea aria-label="Mock Ask composer" data-creative-session-composer="true" /> : null}
    </div>;
  },
}));

const askComposerInitiallyReady = { value: true };
const revealAskComposer: { current: (() => void) | null } = { current: null };

/** Flipped by a test before rendering to simulate "a proposal wants the canvas". */
const peekOwnerActive = { value: false };
/**
 * CR4-peek repair — starts the mount with CR1's owner not registered at all,
 * so a test can order the two arrivals instead of taking the effect order the
 * mock happens to declare.
 */
const canvasReplyOwnerAbsent = { value: false };
type CanvasReplyOwnerState = 'absent' | 'active' | 'inactive';
/** Moves CR1's owner between those three from inside a test. */
const canvasReplyOwnerControl: {
  current: ((state: CanvasReplyOwnerState) => void) | null;
} = { current: null };
/** CR4-peek — "an admitted Instant window has applied at least one edit". */
const runHistoryOwnerActive = { value: false };
/** Ends that window from inside a test, the way Keep ends it in the run loop. */
const settleRunHistoryOwner: { current: (() => void) | null } = { current: null };
/** Admits one mid-render, the way the first witnessed edit does. */
const admitRunHistoryOwner: { current: (() => void) | null } = { current: null };
/** CR6c — "a keyless commit published change marks over the frame on screen". */
const lookMarksOwnerActive = { value: false };
/** Retires them from inside a test, the way `Keep` retires them in the run loop. */
const settleLookMarksOwner: { current: (() => void) | null } = { current: null };

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { TooltipProvider } from '@/ui/primitives';
import { AgentWorkspaceModalFrame } from '@/ui/layout/AgentWorkspaceModalFrame';
import { AgentWorkspaceShell, type AgentWorkspaceShellProps } from './AgentWorkspaceShell';
import { useAgentWorkspacePeek } from './AgentWorkspacePeekContext';
import { AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY } from './copy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { registerUnsubmittedGoalCapture } from './retainedGoalDraft';

vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(() => {
  cleanup();
  peekOwnerActive.value = false;
  askComposerInitiallyReady.value = true;
  revealAskComposer.current = null;
  canvasReplyOwnerAbsent.value = false;
  canvasReplyOwnerControl.current = null;
  runHistoryOwnerActive.value = false;
  settleRunHistoryOwner.current = null;
  admitRunHistoryOwner.current = null;
  lookMarksOwnerActive.value = false;
  settleLookMarksOwner.current = null;
  useAgentWorkspaceStore.setState({
    focusRequest: 0,
    ledgerHost: null,
    ledgerOpen: false,
    liveRunGuard: false,
    open: false,
    surface: 'legacy',
    editorPanelsVisible: false,
    parkable: false,
    parkRun: null,
  });
});

function renderShell(onClose = vi.fn()) {
  render(
    <TooltipProvider>
      <AgentWorkspaceShell onClose={onClose} presentation="column" />
    </TooltipProvider>,
  );
  return onClose;
}

function FramedShell(props: AgentWorkspaceShellProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const ownedReturnFocusRef = useRef<HTMLElement | null>(null);
  const modalActive =
    (props.active ?? true) &&
    !(props.editorPanelsVisible ?? false) &&
    props.presentation === 'sheet' &&
    (props.sheetMode ?? 'review') === 'review';
  return (
    <AgentWorkspaceModalFrame
      frameRef={frameRef}
      modalActive={modalActive}
      returnFocusRef={props.returnFocusRef ?? ownedReturnFocusRef}
    >
      <AgentWorkspaceShell {...props} modalFrameRef={frameRef} />
    </AgentWorkspaceModalFrame>
  );
}

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* The top bar's entry (`LocalAgentRunShortcut.tsx`), which is *not* the
          opener here. It exists so the focus-restore case below stays
          discriminating: the shell's last-resort restore takes
          `[data-agent-run-topbar-shortcut]`, then `button[aria-label="Open Ask"]`,
          and both would otherwise resolve to the opener itself and hide a broken
          opener-tracking path. This entry comes first in document order, so any
          fall through lands here instead of on the opener. Production really can
          show two Ask entries at once. */}
      <button aria-label={ASK_ENTRY_COPY.open} data-agent-run-topbar-shortcut type="button">
        {ASK_ENTRY_COPY.label}
      </button>
      {/* The real opener, copied from the Hub entry at `ProjectHub.tsx:440`:
          `aria-label={ASK_ENTRY_COPY.open}` ("Open Ask") over the visible
          `ASK_ENTRY_COPY.label` ("Ask"), with `data-hub-open-ask`. */}
      <button aria-label={ASK_ENTRY_COPY.open} data-hub-open-ask onClick={() => setOpen(true)} type="button">
        {ASK_ENTRY_COPY.label}
      </button>
      {open ? (
        <FramedShell
          onClose={() => setOpen(false)}
          presentation="sheet"
        />
      ) : null}
    </>
  );
}

/**
 * The header's own controls, in document order, named the way a person reads
 * them. Used to prove F6-2 put the return in the seat the entry vacated rather
 * than adding a control beside it.
 */
function headerControls(): readonly string[] {
  return Array.from(document.querySelectorAll('header button')).map(
    button => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '',
  );
}

function controlAnimationFrames() {
  const scheduled = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
    const id = ++sequence;
    scheduled.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
    scheduled.delete(id);
  });
  return {
    flush(count: number) {
      for (let index = 0; index < count; index += 1) {
        const callbacks = [...scheduled.values()];
        scheduled.clear();
        act(() => callbacks.forEach(callback => callback(performance.now())));
      }
    },
    restore() { request.mockRestore(); cancel.mockRestore(); },
  };
}

describe('AgentWorkspaceShell opening focus', () => {
  it('focuses the Ask composer when its session mounts after the initial frame window', async () => {
    askComposerInitiallyReady.value = false;
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const frames = controlAnimationFrames();
    try {
      renderShell();
      frames.flush(35);
      expect(screen.queryByRole('textbox', { name: 'Mock Ask composer' })).toBeNull();
      act(() => revealAskComposer.current?.());
      const composer = screen.getByRole('textbox', { name: 'Mock Ask composer' });
      await waitFor(() => expect(document.activeElement).toBe(composer));
    } finally {
      frames.restore();
      opener.remove();
    }
  });

  it('does not steal focus after an interaction that leaves the opener focused', async () => {
    askComposerInitiallyReady.value = false;
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const frames = controlAnimationFrames();
    try {
      renderShell();
      fireEvent.pointerDown(document.body);
      frames.flush(35);
      act(() => revealAskComposer.current?.());
      await screen.findByRole('textbox', { name: 'Mock Ask composer' });
      expect(document.activeElement).toBe(opener);
    } finally {
      frames.restore();
      opener.remove();
    }
  });

  it('drops a pending focus handoff when the preserved workspace becomes inactive', async () => {
    askComposerInitiallyReady.value = false;
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const frames = controlAnimationFrames();
    try {
      const rendered = render(<TooltipProvider>
        <AgentWorkspaceShell active onClose={vi.fn()} presentation="column" />
      </TooltipProvider>);
      rendered.rerender(<TooltipProvider>
        <AgentWorkspaceShell active={false} onClose={vi.fn()} presentation="column" />
      </TooltipProvider>);
      act(() => revealAskComposer.current?.());
      await screen.findByRole('textbox', { name: 'Mock Ask composer' });
      frames.flush(35);
      expect(document.activeElement).toBe(opener);
    } finally {
      frames.restore();
      opener.remove();
    }
  });
});

describe('AgentWorkspaceShell header seat', () => {
  /*
   * OAS M4 (ADR 0088, decision 5 of the milestone) — what this seat used to
   * hold, and why it holds nothing now.
   *
   * F6-2 put two buttons in one seat: an entry into the Autopilot posture,
   * and — from inside that posture — a return, because entering replaced this
   * workspace whole (the pre-run chrome, the mode tabs and every run region
   * gave way to one panel) and this header withdrew the ledger with them, so
   * the posture rendered no way back. There is one surface now. There is
   * nothing to enter and nothing to return from, so both buttons are gone
   * along with the posture that needed them, and the ledger — a run's receipt
   * — stands for every rung.
   */
  it('offers one route out of the legacy surface and no posture switch', () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'legacy' });
    renderShell();
    expect(headerControls()).toEqual([
      CREATIVE_PARTNER_HOST_COPY.openPilot, 'Ledger', 'Close the Agent workspace',
    ]);
    expect(document.querySelector('[data-agent-workspace-return]')).toBeNull();
  });

  it('keeps the run ledger reachable, because every run leaves one', () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'legacy' });
    renderShell();
    expect(screen.getByRole('button', { name: 'Ledger' })).toBeTruthy();
  });
});

describe('AgentWorkspaceShell close guard', () => {
  /*
    Both doors out of Ask now stand together in the panel's Advanced Details — the exit
    into Autopilot moved to join the one into Agent Run, which already lived there. The
    shell's header is legacy chrome again, so on Ask it offers nothing at all; the two
    navigation cases those clicks used to prove are pinned on the host that now owns them
    (`CreativePartnerWorkspaceHost.test.tsx`).
  */
  it('leaves the Ask surface no header chrome of its own', () => {
    const safeAskExit = vi.fn(() => true);
    useAgentWorkspaceStore.setState({ askLegacyNavigation: safeAskExit, open: true, surface: 'ask' });
    renderShell();
    expect(screen.getByTestId('creative-partner-workspace')).not.toBeNull();
    expect(screen.queryByTestId('agent-workspace-ledger-toggle')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close the Agent workspace' })).toBeNull();
    expect(headerControls()).toEqual([]);
    expect(safeAskExit).not.toHaveBeenCalled();
  });

  it('preserves the same live run subtree across column and sheet presentations', async () => {
    const user = userEvent.setup();
    const view = render(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="column" />
      </TooltipProvider>,
    );
    const goal = screen.getByRole('textbox', { name: 'Mock Agent Run goal' });
    await user.type(goal, 'Keep this pending review');

    view.rerender(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );

    expect(screen.getByRole('dialog', { name: 'Agent Run' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Mock Agent Run goal' })).toBe(
      goal,
    );
    expect((goal as HTMLTextAreaElement).value).toBe(
      'Keep this pending review',
    );

    const ledger = screen.getByRole('button', { name: 'Ledger' });
    ledger.focus();
    expect(document.activeElement).toBe(ledger);

    view.rerender(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="column" />
      </TooltipProvider>,
    );
    expect(screen.queryByRole('dialog', { name: 'Agent Run' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Mock Agent Run goal' })).toBe(
      goal,
    );
    await waitFor(() => expect(document.activeElement).toBe(ledger));
  });

  it('states the loss, preserves the run on cancel, and closes only after confirmation', async () => {
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    const capture = vi.fn();
    const unregister = registerUnsubmittedGoalCapture(capture);
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Close the Agent Workspace?',
    });
    expect(confirm.textContent).toContain(
      'discards this run, its receipts, and its journal',
    );
    expect(confirm.textContent).toContain('stay undoable in History');

    await user.click(screen.getByRole('button', { name: 'Keep Working' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('alertdialog', {
        name: 'Close the Agent Workspace?',
      }),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Close & Discard Run' }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
    unregister();
  });

  it('lets a focused close tooltip dismiss before a second Escape asks to close', async () => {
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <FramedShell onClose={vi.fn()} presentation="sheet" />
      </TooltipProvider>,
    );

    const close = screen.getByRole('button', { name: 'Close the Agent workspace' });
    close.focus();
    await screen.findByRole('tooltip');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    expect(
      screen.queryByRole('alertdialog', { name: 'Close the Agent Workspace?' }),
    ).toBeNull();

    await user.keyboard('{Escape}');

    expect(
      await screen.findByRole('alertdialog', { name: 'Close the Agent Workspace?' }),
    ).toBeTruthy();
  });

  it('offers Park Run & Close only while a park can actually be written', async () => {
    // AX9 criterion 3. The third door appears iff the workspace published a
    // park callback AND the checkpoint writer's own predicate says a save
    // would not be refused — a Park offered anywhere else is a button that
    // lies.
    useAgentWorkspaceStore.setState({
      liveRunGuard: true,
      parkable: true,
      parkRun: async () => 'parked' as const,
    });
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Close the Agent Workspace?',
    });
    expect(
      screen.getByRole('button', { name: 'Park Run & Close' }),
    ).toBeTruthy();
    expect(confirm.textContent).toContain(
      'discards this run, its receipts, and its journal',
    );
    expect(confirm.textContent).toContain('stay undoable in History');
    expect(confirm.textContent).toContain('saves a local recovery checkpoint');
    expect(onClose).not.toHaveBeenCalled();

    // Mid-action (the writer would refuse): exactly today's two-button form.
    useAgentWorkspaceStore.setState({ parkable: false });
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Park Run & Close' }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole('button', { name: 'Close & Discard Run' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Keep Working' }),
    ).toBeTruthy();
  });

  it('parks, then closes, only after the park settled as parked', async () => {
    const settled: string[] = [];
    let resolvePark: ((result: 'parked' | 'unavailable') => void) | undefined;
    useAgentWorkspaceStore.setState({
      liveRunGuard: true,
      parkable: true,
      parkRun: () =>
        new Promise((resolve) => {
          resolvePark = (result) => {
            settled.push(result);
            resolve(result);
          };
        }),
    });
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Park Run & Close' }),
    );
    // The write has not settled: nothing may close yet.
    expect(onClose).not.toHaveBeenCalled();
    resolvePark?.('parked');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(settled).toEqual(['parked']);
  });

  it('never closes on a failed park: the dialog stays open with a recovery alert', async () => {
    // AX9 criterion 5 / mutation M2. Closing on a failed park is the exact
    // silent-discard bug this lane exists to kill.
    useAgentWorkspaceStore.setState({
      liveRunGuard: true,
      parkable: true,
      parkRun: async () => 'unavailable' as const,
    });
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Park Run & Close' }),
    );

    await screen.findByRole('alert');
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole('alertdialog', { name: 'Close the Agent Workspace?' }),
    ).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(
      'could not be saved',
    );
  });

  it('keeps an idle workspace a one-click close', async () => {
    const capture = vi.fn();
    const unregister = registerUnsubmittedGoalCapture(capture);
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    unregister();
  });

  it('claims focus from its opener, contains focus, and restores the opener on close', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <ModalHarness />
      </TooltipProvider>,
    );
    // Both entries carry the real accessible name; the Hub one is the opener.
    const entries = screen.getAllByRole('button', { name: ASK_ENTRY_COPY.open });
    expect(entries.map((entry) => entry.dataset['agentRunTopbarShortcut'] === undefined)).toEqual([false, true]);
    const opener = entries[1]!;
    await user.click(opener);

    const dialog = await screen.findByRole('dialog', { name: 'Agent Run' });
    const goal = screen.getByRole('textbox', { name: 'Mock Agent Run goal' });
    await waitFor(() => expect(document.activeElement).toBe(goal));

    const background = document.createElement('button');
    background.textContent = 'Background control';
    document.body.append(background);
    background.focus();
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    expect(document.activeElement).not.toBe(background);
    background.remove();

    const first = screen.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.openPilot });
    const last = screen.getByRole('button', { name: 'Mock primary action' });
    last.focus();
    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Agent Run' })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('restores the real Ask entry when its opener has left the DOM', async () => {
    // The fallback used to query `button[aria-label="Open Agent Run"]`. The top
    // bar's entry is Open Ask and carries no such name, so every close whose
    // opener had gone dropped focus onto the canvas instead of onto the control
    // that reopens the workspace.
    const entry = document.createElement('button');
    entry.setAttribute('data-agent-run-topbar-shortcut', '');
    entry.setAttribute('aria-label', ASK_ENTRY_COPY.open);
    document.body.append(entry);
    // The canvas is the documented last resort, so it has to be present for
    // this to prove the entry wins rather than that nothing else existed.
    const canvas = document.createElement('div');
    canvas.id = 'canvas-workspace';
    canvas.tabIndex = -1;
    document.body.append(canvas);
    const opener = document.createElement('button');
    opener.textContent = 'Open Ask from a surface that goes away';
    document.body.append(opener);
    opener.focus();

    const view = render(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );
    await screen.findByRole('dialog', { name: 'Agent Run' });

    opener.remove();
    view.unmount();
    await waitFor(() => expect(document.activeElement).toBe(entry));
    expect(document.activeElement).not.toBe(canvas);
    entry.remove();
    canvas.remove();
  });

  it('lets its marked nested alertdialog own focus', async () => {
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );

    const goal = screen.getByRole('textbox', { name: 'Mock Agent Run goal' });
    await waitFor(() => expect(document.activeElement).toBe(goal));
    await user.click(
      screen.getByRole('button', { name: 'Close the Agent workspace' }),
    );
    const alert = await screen.findByRole('alertdialog', {
      name: 'Close the Agent Workspace?',
    });
    const cancel = screen.getByRole('button', { name: 'Keep Working' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(alert.contains(document.activeElement)).toBe(true);
  });

  it('contains a key event from DOM-portalled ledger content', async () => {
    useAgentWorkspaceStore.setState({ ledgerOpen: true });
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <FramedShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );
    const ledgerHost = document.querySelector<HTMLElement>(
      '#agent-workspace-ledger > div',
    );
    if (!ledgerHost) throw new Error('Ledger host unavailable.');
    const portalledAction = document.createElement('button');
    portalledAction.textContent = 'Portalled receipt action';
    ledgerHost.append(portalledAction);

    portalledAction.focus();
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.openPilot }),
    );
  });

  it('disables modal ownership while a preserved sheet is inactive', async () => {
    const outside = document.createElement('button');
    outside.textContent = 'Hub control';
    document.body.append(outside);
    render(
      <TooltipProvider>
        <FramedShell
          active={false}
          onClose={() => undefined}
          presentation="sheet"
        />
      </TooltipProvider>,
    );

    outside.focus();
    expect(document.activeElement).toBe(outside);
    expect(screen.queryByRole('dialog', { name: 'Agent Run' })).toBeNull();
    outside.remove();
  });
});

describe('AgentWorkspaceShell phone peek', () => {
  function renderSheet(sheetMode: 'review' | 'peek', onRequestSheetMode = vi.fn()) {
    render(
      <TooltipProvider>
        <FramedShell
          onClose={vi.fn()}
          onRequestSheetMode={onRequestSheetMode}
          presentation="sheet"
          sheetMode={sheetMode}
        />
      </TooltipProvider>,
    );
    return onRequestSheetMode;
  }

  it('stays a modal dialog while no proposal wants the canvas', () => {
    renderSheet('review');
    const sheet = document.querySelector('[data-agent-workspace-sheet]')!;

    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('data-agent-workspace-sheet')).toBe('open');
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeNull();
  });

  it('mounts and measures a dormant peek host, then asks AppShell for the transition', async () => {
    peekOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('review');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'peek', insetPx: expect.any(Number) });
    });
    // AppShell has not committed yet, so this is still the modal review sheet.
    expect(document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('role')).toBe('dialog');
  });

  it('drops dialog semantics and inerts the whole review subtree once peek commits', async () => {
    peekOwnerActive.value = true;
    renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('data-agent-workspace-sheet')).toBe('peek');
    });
    const sheet = document.querySelector('[data-agent-workspace-sheet]')!;
    expect(sheet.getAttribute('role')).toBeNull();
    expect(sheet.getAttribute('aria-modal')).toBeNull();
    // The full-height geometry is replaced, not merely shortened.
    expect(sheet.className).not.toContain('inset-y-0');
    expect(sheet.className).toContain('bottom-[var(--statusbar-h)]');
    expect(sheet.className).toContain('top-auto');

    const column = document.querySelector('[data-agent-workspace-column]')!;
    const ledger = document.querySelector('[data-agent-workspace-ledger]')!;
    for (const node of [column, ledger]) {
      expect(node.hasAttribute('inert')).toBe(true);
      expect(node.getAttribute('aria-hidden')).toBe('true');
    }
    // Ledger and Close leave the accessibility tree with them.
    expect(screen.queryByRole('button', { name: 'Close the Agent workspace' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ledger/ })).toBeNull();
  });

  it('renders the peek host as a sibling of the review subtree, never a descendant', async () => {
    peekOwnerActive.value = true;
    renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    const host = document.querySelector('[data-agent-canvas-reply-peek-host]')!;
    const column = document.querySelector('[data-agent-workspace-column]')!;
    const ledger = document.querySelector('[data-agent-workspace-ledger]')!;

    expect(column.contains(host)).toBe(false);
    expect(ledger.contains(host)).toBe(false);
    expect(host.parentElement).toBe(column.parentElement);
    // It is the focus target for peek entry, and it carries the keyboard
    // ownership marker so editor shortcuts yield inside it.
    expect(host.getAttribute('role')).toBe('region');
    expect(host.getAttribute('aria-label')).toBe(AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY);
    expect(host.getAttribute('tabindex')).toBe('-1');
    expect(host.getAttribute('data-automation-workspace-host')).toBe('true');
  });

  it('asks to return to review as soon as no owner holds the canvas', async () => {
    const onRequestSheetMode = vi.fn();
    peekOwnerActive.value = false;
    renderSheet('peek', onRequestSheetMode);

    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    });
    // AppShell still owns the committed peek snapshot until it applies the
    // request above; the lazy shell must not reintroduce modal semantics early.
    expect(screen.queryByRole('dialog', { name: 'Agent Run' })).toBeNull();
  });

  /**
   * D3-3 — the reported inset is a statement about GEOMETRY. A strip that stops
   * short of the viewport's right edge stands beside the canvas's bottom-right
   * corner, not on it, so it reports nothing and the zoom bar does not move.
   */
  it('reports a height only while the strip reaches the viewport’s right edge', async () => {
    const measured: { height: number; right: number } = { height: 0, right: 0 };
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (!this.hasAttribute('data-agent-canvas-reply-peek-host')) return original.call(this);
      return { ...original.call(this).toJSON?.(), height: measured.height, right: measured.right } as DOMRect;
    });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });

    // The narrow case: 52 px of toolbar plus a 420 px cap still spans a 375 px
    // viewport, so the strip genuinely buries the corner and owes its height.
    measured.height = 89.2;
    measured.right = 1280;
    peekOwnerActive.value = true;
    const spanning = vi.fn();
    const narrow = render(
      <TooltipProvider>
        <FramedShell onClose={vi.fn()} onRequestSheetMode={spanning} presentation="sheet" sheetMode="peek" />
      </TooltipProvider>,
    );
    await waitFor(() => { expect(spanning).toHaveBeenCalledWith({ mode: 'peek', insetPx: 90 }); });
    narrow.unmount();

    // The desktop case: the same strip ends at x≈472 on a 1280 px viewport.
    measured.right = 472;
    const beside = vi.fn();
    render(
      <TooltipProvider>
        <FramedShell onClose={vi.fn()} onRequestSheetMode={beside} presentation="sheet" sheetMode="peek" />
      </TooltipProvider>,
    );
    await waitFor(() => { expect(beside).toHaveBeenCalledWith({ mode: 'peek', insetPx: 0 }); });
    // Peek is still the mode it asked for — only the avoidance height is zero,
    // and no request in the whole exchange ever asked the canvas to give ground.
    expect(beside.mock.calls.every(([request]) => (request as { insetPx: number }).insetPx === 0)).toBe(true);
    vi.restoreAllMocks();
  });

  /**
   * UX10 F1 — measured 1024x768 with the dock open: the canvas is narrow enough that
   * the view bar reaches back under the manual card, which covered the zoom controls
   * while reporting no height because it stops short of the viewport's edge. Under
   * the bar it owes its height (the bar, the bell and Jobs lift above it); beside it,
   * nothing.
   */
  it('reports a height while the manual card reaches under the view bar, and none beside it', async () => {
    const original = Element.prototype.getBoundingClientRect;
    const bar = document.createElement('div');
    bar.setAttribute('data-canvas-bottom-controls', 'true');
    document.body.append(bar);
    const barLeft = { value: 400 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === bar) return { ...original.call(this).toJSON?.(), left: barLeft.value, width: 380, right: barLeft.value + 380 } as DOMRect;
      if (!this.hasAttribute('data-agent-canvas-reply-peek-host')) return original.call(this);
      return { ...original.call(this).toJSON?.(), height: 89.2, right: 468 } as DOMRect;
    });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
    peekOwnerActive.value = true;

    const under = vi.fn();
    const first = render(
      <TooltipProvider>
        <FramedShell editorPanelsVisible onClose={vi.fn()} onRequestSheetMode={under} presentation="column" />
      </TooltipProvider>,
    );
    await waitFor(() => { expect(under).toHaveBeenCalledWith({ mode: 'peek', insetPx: 90 }); });
    first.unmount();

    // The 1440 case: the bar starts well right of the card's 468 px edge.
    barLeft.value = 900;
    const beside = vi.fn();
    render(
      <TooltipProvider>
        <FramedShell editorPanelsVisible onClose={vi.fn()} onRequestSheetMode={beside} presentation="column" />
      </TooltipProvider>,
    );
    await waitFor(() => { expect(beside).toHaveBeenCalledWith({ mode: 'peek', insetPx: 0 }); });
    expect(beside.mock.calls.every(([request]) => (request as { insetPx: number }).insetPx === 0)).toBe(true);
    bar.remove();
    vi.restoreAllMocks();
  });

  it('UX10 F1: draws no manual strip while nothing asks for it, and the strip while something does', async () => {
    const root = () => document.querySelector('[data-agent-workspace-column]')?.parentElement ?? null;
    const idle = render(
      <TooltipProvider>
        <FramedShell editorPanelsVisible onClose={vi.fn()} onRequestSheetMode={vi.fn()} presentation="column" />
      </TooltipProvider>,
    );
    expect(root()?.className).toBe('hidden');
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeNull();
    idle.unmount();

    peekOwnerActive.value = true;
    render(
      <TooltipProvider>
        <FramedShell editorPanelsVisible onClose={vi.fn()} onRequestSheetMode={vi.fn()} presentation="column" />
      </TooltipProvider>,
    );
    await waitFor(() => { expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).not.toBeNull(); });
    expect(root()?.className).toContain('fixed bottom-[var(--statusbar-h)] left-[var(--toolbar-w)]');
  });
});

/**
 * CR4-peek — the second owner kind at the Shell seam (north-star § 11.22).
 *
 * The precedence itself is a pure rule with its own table
 * (`transientDocumentPreviewWiring.contract.test.ts`); these are the two things
 * only the Shell can answer: that a run-history owner alone is enough to reach
 * peek at all, and that two owners can be held at once rather than one
 * silently evicting the other.
 */
describe('AgentWorkspaceShell phone peek — the run-history owner', () => {
  function renderSheet(sheetMode: 'review' | 'peek', onRequestSheetMode = vi.fn()) {
    render(
      <TooltipProvider>
        <FramedShell
          onClose={vi.fn()}
          onRequestSheetMode={onRequestSheetMode}
          presentation="sheet"
          sheetMode={sheetMode}
        />
      </TooltipProvider>,
    );
    return onRequestSheetMode;
  }

  it('reaches peek with no canvas-reply offer at all', async () => {
    // The state CR4-mount could not reach: an admitted Instant window applies
    // its edits without pausing, so nothing is ever pending review and CR1's
    // owner never registers. Before § 11.22 that meant no strip, so `Keep` and
    // the exit rendered nowhere on a phone.
    peekOwnerActive.value = false;
    runHistoryOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('review');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'peek', insetPx: expect.any(Number) });
    });
  });

  it('drops dialog semantics for it exactly as it does for a proposal', async () => {
    peekOwnerActive.value = false;
    runHistoryOwnerActive.value = true;
    renderSheet('peek');

    await waitFor(() => {
      expect(
        document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('data-agent-workspace-sheet'),
      ).toBe('peek');
    });
    const sheet = document.querySelector('[data-agent-workspace-sheet]')!;
    // § 11.22: the owner kind decides who may ask. Peek's own rules — non-modal,
    // inert review subtree, sibling host — are CR1's and are unchanged.
    expect(sheet.getAttribute('role')).toBeNull();
    expect(sheet.getAttribute('aria-modal')).toBeNull();
    for (const selector of ['[data-agent-workspace-column]', '[data-agent-workspace-ledger]']) {
      expect(document.querySelector(selector)!.hasAttribute('inert')).toBe(true);
    }
  });

  it('holds both owners at once, so neither unregisters the other', async () => {
    // A proposal arriving inside a live Instant window registers CR1's owner
    // beside this one. This is the standing state; the EVICTION a single slot
    // would perform is only observable when one of the two leaves, which is
    // what the two cases below press on.
    peekOwnerActive.value = true;
    runHistoryOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'peek', insetPx: expect.any(Number) });
    });
    // The standing request is peek, and it stays peek: with a single slot the
    // second registration's arrival evicted the first, whose cleanup then asked
    // for review while a live owner still held the strip.
    const calls = onRequestSheetMode.mock.calls;
    expect(calls[calls.length - 1]?.[0]).toMatchObject({ mode: 'peek' });
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
  });

  /*
    The two cases the per-kind registry exists for, and the only two that fail
    without it (verified 2026-09-04 by deleting the `held.kind !==
    registration.kind` filter in `registerPeek`: the rest of this file, and
    `transientDocumentPreviewWiring.contract.test.ts`, stayed green).

    A single slot survives every STANDING arrangement, because one live
    registration is all `peekRequested` needs. It fails on the DEPARTURE: the
    later arrival silently overwrote the earlier, so the leaver's cleanup —
    which matches by identity — finds itself in the slot, empties it, and takes
    peek down while an owner that never left is still holding the strip. On a
    phone that is the review column coming back over pixels the person is still
    being asked about, or the Instant seat's Keep and exit vanishing mid-window.
  */
  it('keeps the seat holding the strip when a proposal arrives inside the window and then leaves', async () => {
    // Order: run-history first, then CR1's owner. While both stand the
    // canvas-reply owner outranks the seat (§ 11.22, and the precedence table
    // in `transientDocumentPreviewWiring.contract.test.ts`); when the review
    // resolves and that owner withdraws, the seat must still be there.
    canvasReplyOwnerAbsent.value = true;
    runHistoryOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    act(() => canvasReplyOwnerControl.current?.('active'));
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();

    onRequestSheetMode.mockClear();
    // `act` flushes the unregister and every effect it schedules, so the
    // assertions below read the settled render rather than waiting for one.
    act(() => canvasReplyOwnerControl.current?.('absent'));

    // Nothing about the seat changed, so nothing about the strip may: no
    // return-to-review is asked for, the sheet is still non-modal, the host is
    // still mounted, and the review subtree is still inert behind it.
    expect(onRequestSheetMode).not.toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    expect(document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('role')).toBeNull();
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    expect(document.querySelector('[data-agent-workspace-column]')!.hasAttribute('inert')).toBe(true);
  });

  it('keeps the proposal holding the strip when the seat is admitted under it and then settles', async () => {
    // The mirror order: CR1's owner is standing when the window's first
    // witnessed edit admits the seat beside it, and Keep then settles that
    // window while the review is still pending. The proposal's pixels are
    // still on the canvas, so the strip is still its own.
    peekOwnerActive.value = true;
    runHistoryOwnerActive.value = false;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    act(() => admitRunHistoryOwner.current?.());
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();

    onRequestSheetMode.mockClear();
    act(() => settleRunHistoryOwner.current?.());

    expect(onRequestSheetMode).not.toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    expect(document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('role')).toBeNull();
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    expect(document.querySelector('[data-agent-workspace-column]')!.hasAttribute('inert')).toBe(true);
  });

  it('hands the sheet back when the window settles under it', async () => {
    // Keep, the exit, a revocation and an emptied group all end the seat the
    // same way: the seat's own rule stops returning one, the owner
    // unregisters, and with nothing left the sheet is the ordinary modal
    // review again. This is Keep, from the substrate's point of view.
    peekOwnerActive.value = false;
    runHistoryOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    onRequestSheetMode.mockClear();

    act(() => settleRunHistoryOwner.current?.());

    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    });
    // The host goes with it, so nothing is left portalling a strip into a
    // detached node, and the review subtree is operable again.
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeNull();
    expect(document.querySelector('[data-agent-workspace-column]')!.hasAttribute('inert')).toBe(false);
  });

  it('asks for nothing when no owner of either kind is registered', async () => {
    peekOwnerActive.value = false;
    runHistoryOwnerActive.value = false;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    });
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Agent Run' })).toBeNull();
  });
});

describe('AgentWorkspaceShell — the post-edit marks seat (CR6c, north-star §11.32)', () => {
  function renderSheet(sheetMode: 'review' | 'peek', onRequestSheetMode = vi.fn()) {
    render(
      <TooltipProvider>
        <FramedShell
          onClose={vi.fn()}
          onRequestSheetMode={onRequestSheetMode}
          presentation="sheet"
          sheetMode={sheetMode}
        />
      </TooltipProvider>,
    );
    return onRequestSheetMode;
  }

  it('asks for the strip for change marks alone, with no review and no window', async () => {
    // The state CR6b measured as unreachable: after a keyless commit the sheet
    // went back to `aria-modal` over the photograph, every pin sat in an inert
    // subtree, and the only exit was Close — which retires the marks.
    lookMarksOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('review');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'peek', insetPx: expect.any(Number) });
    });
  });

  it('drops dialog semantics for the marks seat exactly as it does for a proposal', async () => {
    lookMarksOwnerActive.value = true;
    renderSheet('peek');

    await waitFor(() => {
      const sheet = document.querySelector('[data-agent-workspace-sheet]')!;
      expect(sheet.getAttribute('data-agent-workspace-sheet')).toBe('peek');
      expect(sheet.getAttribute('role')).toBeNull();
      expect(sheet.getAttribute('aria-modal')).toBeNull();
    });
    // The review column leaves the tree; the peek host is its SIBLING, which is
    // what keeps the strip out of the `inert` subtree.
    const column = document.querySelector('[data-agent-workspace-column]')!;
    const host = document.querySelector('[data-agent-canvas-reply-peek-host]')!;
    expect(column.hasAttribute('inert')).toBe(true);
    expect(column.contains(host)).toBe(false);
    expect(host.parentElement).toBe(column.parentElement);
  });

  it('hands the strip back to a pending review, and never the other way round', async () => {
    // The one state both owners want. A review is a decision that has not been
    // made; marks explain one that has, so the marks must never push a pending
    // Approve off the strip.
    lookMarksOwnerActive.value = true;
    peekOwnerActive.value = true;
    renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    // Both are registered and the sheet is in peek; the strip's occupant is
    // decided by the precedence rule, which the wiring contract pins by kind.
    // What the Shell owes is that the transition happened at all.
    expect(document.querySelector('[data-agent-workspace-sheet]')!.getAttribute('aria-modal')).toBeNull();
  });

  it('ends the seat, and the strip with it, when the marks are settled', async () => {
    lookMarksOwnerActive.value = true;
    const onRequestSheetMode = renderSheet('peek');

    await waitFor(() => {
      expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeTruthy();
    });
    onRequestSheetMode.mockClear();

    act(() => settleLookMarksOwner.current?.());

    await waitFor(() => {
      expect(onRequestSheetMode).toHaveBeenCalledWith({ mode: 'review', insetPx: 0 });
    });
    expect(document.querySelector('[data-agent-canvas-reply-peek-host]')).toBeNull();
    expect(document.querySelector('[data-agent-workspace-column]')!.hasAttribute('inert')).toBe(false);
  });
});
