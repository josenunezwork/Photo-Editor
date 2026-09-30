// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createDefaultAgentOperationPolicyV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentOperationPolicyWriteResultV1 } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import type { AgentRunFocusTarget } from '@/ui/automation/agentRun/AgentRunWorkspace';
import { useFocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { AgentRunWorkspaceOverlays } from './AgentRunWorkspaceOverlays';

function callbacks() {
  return {
    addTimeline: vi.fn(),
    changePolicy: vi.fn<() => AgentOperationPolicyWriteResultV1>(() => ({ ok: true })),
    openSteps: vi.fn(),
    resetPolicy: vi.fn<() => AgentOperationPolicyWriteResultV1>(() => ({ ok: true })),
    setCandidateSession: vi.fn(),
    setOperationPolicyOpen: vi.fn(),
    setStarterRoute: vi.fn(),
    updateGoal: vi.fn(),
  };
}

function OverlaysHost({
  actions,
  showOpener = true,
}: {
  readonly actions: ReturnType<typeof callbacks>;
  readonly showOpener?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const focus = useFocusHandoffs<AgentRunFocusTarget>();
  const handoffRef = useRef<'procedure' | 'candidate' | 'goal' | 'external' | null>(null);
  return (
    <TooltipProvider>
      <AgentRunWorkspaceOverlays
        addTimeline={actions.addTimeline}
        capabilityBrowserContext={{ hasDocument: true, hasEditableLayer: true, canDraftGoal: true }}
        capabilityBrowserOpen={open}
        capabilityHandoffFocusRef={handoffRef}
        focus={focus}
        handleOperationPolicyChange={actions.changePolicy}
        handleOperationPolicyReset={actions.resetPolicy}
        openSteps={actions.openSteps}
        operationPolicy={{
          origin: 'catalog-default',
          policy: createDefaultAgentOperationPolicyV1(),
          status: 'ready',
        }}
        operationPolicyOpen={false}
        operationPolicyStates={{}}
        setCandidateSession={actions.setCandidateSession}
        setCapabilityBrowserOpen={setOpen}
        setOperationPolicyOpen={actions.setOperationPolicyOpen}
        setStarterRoute={actions.setStarterRoute}
        updateGoal={actions.updateGoal}
      >
        <div data-testid="fixture-canvas" id="canvas-workspace" tabIndex={-1} />
        {showOpener ? (
          <button onClick={() => setOpen(true)} ref={focus.bind('capabilityBrowserButton')} type="button">
            Fixture opener
          </button>
        ) : null}
        <button onClick={() => setOpen(true)} type="button">Fixture second opener</button>
        <button type="button">Fixture newer action</button>
        <input aria-label="Fixture newer choice" name="fixture-choice" type="radio" />
        <input aria-label="Fixture goal" ref={focus.bind('goalInput')} />
        <button ref={focus.bind('candidateGenerateButton')} type="button">Fixture candidate action</button>
        <div aria-label="Fixture steps" ref={focus.bind('stepsHost')} role="region" tabIndex={-1} />
      </AgentRunWorkspaceOverlays>
    </TooltipProvider>
  );
}

describe('capability browser dismissal through its actual overlay host', () => {
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();

  beforeEach(() => {
    nextFrame = 0;
    frames.clear();
    vi.stubGlobal('ResizeObserver', class {
      disconnect() {}
      observe() {}
      unobserve() {}
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    frames.clear();
  });

  async function drainFrames(ids = [...frames.keys()]) {
    await act(async () => {
      for (const id of ids) {
        const callback = frames.get(id);
        frames.delete(id);
        callback?.(0);
      }
    });
  }

  async function focusedBrowser() {
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await drainFrames();
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox'));
    return dialog;
  }

  async function closeBrowser(
    user: ReturnType<typeof userEvent.setup>,
    dialog: HTMLElement,
    method: 'close' | 'escape' = 'close',
  ) {
    if (method === 'close') {
      await user.click(within(dialog).getByRole('button', { name: /^Close /u }));
    } else {
      await waitFor(() => {
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  function expectNoSelection(actions: ReturnType<typeof callbacks>) {
    for (const callback of Object.values(actions)) expect(callback).not.toHaveBeenCalled();
  }

  it.each([
    ['close', 'button', 'Fixture newer action'],
    ['escape', 'radio', 'Fixture newer choice'],
  ] as const)('preserves newer focus after %s on a %s', async (method, role, name) => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<OverlaysHost actions={actions} />);
    const opener = screen.getByRole('button', { name: 'Fixture opener' });
    await user.click(opener);
    const dialog = await focusedBrowser();
    await closeBrowser(user, dialog, method);
    expect(frames.size).toBeGreaterThan(0);
    const claimant = screen.getByRole(role, { name });
    await user.click(claimant);
    expect(document.activeElement).toBe(claimant);
    const openerFocus = vi.spyOn(opener, 'focus');
    await drainFrames();
    expect(document.activeElement).toBe(claimant);
    expect(openerFocus).not.toHaveBeenCalled();
    expectNoSelection(actions);
  });

  it('returns abandoned focus to its captured origin', async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<OverlaysHost actions={actions} />);
    const opener = screen.getByRole('button', { name: 'Fixture opener' });
    await user.click(opener);
    const dialog = await focusedBrowser();
    await closeBrowser(user, dialog);
    expect(frames.size).toBeGreaterThan(0);
    expect(document.activeElement).toBe(document.body);
    await drainFrames();
    expect(document.activeElement).toBe(opener);
    expectNoSelection(actions);
  });

  it('preserves a reopened modal and later returns to its own origin', async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<OverlaysHost actions={actions} />);
    const oldOrigin = screen.getByRole('button', { name: 'Fixture opener' });
    await user.click(oldOrigin);
    const oldDialog = await focusedBrowser();
    await closeBrowser(user, oldDialog);
    const oldFrames = [...frames.keys()];
    expect(oldFrames.length).toBeGreaterThan(0);
    const origin = screen.getByRole('button', { name: 'Fixture second opener' });
    await user.click(origin);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toBe(oldDialog);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await drainFrames([...frames.keys()].filter((id) => !oldFrames.includes(id)));
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox'));
    const focused = document.activeElement;
    const oldOriginFocus = vi.spyOn(oldOrigin, 'focus');
    await drainFrames(oldFrames);
    expect(document.activeElement).toBe(focused);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(oldOriginFocus).not.toHaveBeenCalled();
    expectNoSelection(actions);

    await closeBrowser(user, dialog);
    expect(frames.size).toBeGreaterThan(0);
    await drainFrames();
    expect(document.activeElement).toBe(origin);
    expectNoSelection(actions);
  });

  it('recovers to the canvas when the captured origin disappears', async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    const view = render(<OverlaysHost actions={actions} />);
    const origin = screen.getByRole('button', { name: 'Fixture opener' });
    await user.click(origin);
    const dialog = await focusedBrowser();
    view.rerender(<OverlaysHost actions={actions} showOpener={false} />);
    expect(origin.isConnected).toBe(false);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await closeBrowser(user, dialog);
    expect(frames.size).toBeGreaterThan(0);
    expect(document.activeElement).toBe(document.body);
    await drainFrames();
    expect(document.activeElement).toBe(screen.getByTestId('fixture-canvas'));
    expectNoSelection(actions);
  });

  it('retains the actual candidate selection handoff', async () => {
    const user = userEvent.setup();
    const actions = callbacks();
    render(<OverlaysHost actions={actions} />);
    await user.click(screen.getByRole('button', { name: 'Fixture opener' }));
    const dialog = await focusedBrowser();
    const starter = within(dialog).getByTestId('agent-capability-starter-compare-active-layer-opacity');
    const choose = within(starter).getByRole('button');
    expect((choose as HTMLButtonElement).disabled).toBe(false);
    await user.click(choose);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(frames.size).toBeGreaterThan(0);
    expect(actions.setStarterRoute).toHaveBeenCalledExactlyOnceWith('candidate-comparison');
    expect(actions.setCandidateSession).toHaveBeenCalledExactlyOnceWith(null);
    await drainFrames();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Fixture candidate action' }));
    for (const callback of [actions.addTimeline, actions.changePolicy, actions.openSteps,
      actions.resetPolicy, actions.setOperationPolicyOpen, actions.updateGoal]) {
      expect(callback).not.toHaveBeenCalled();
    }
  });
});
