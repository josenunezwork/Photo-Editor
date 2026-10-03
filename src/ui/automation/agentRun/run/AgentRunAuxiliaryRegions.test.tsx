// @vitest-environment jsdom
import { StrictMode, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_RUN_KEY_BINDINGS_V1 } from '@/lib/automation/agent/run/agentRunKeymap';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import {
  useAgentRunKeyboard,
  type AgentRunKeyboardHandlersV1,
} from '@/ui/automation/agentRun/hooks/useAgentRunKeyboard';
import {
  AGENT_RUN_SHORTCUTS_BUTTON_COPY,
  AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY,
  AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { AgentRunAuxiliaryRegions } from './AgentRunAuxiliaryRegions';

function handlerSpies() {
  return {
    onApproveProposal: vi.fn<() => void>(),
    onCompareRunCheckpoint: vi.fn<() => void>(),
    onDismissSheet: vi.fn<() => void>(),
    onOpenFeedback: vi.fn<() => void>(),
    onPreparePreview: vi.fn<() => void>(),
    onReleaseRunCheckpoint: vi.fn<() => void>(),
    onRequestRevision: vi.fn<() => void>(),
    onStopRun: vi.fn<() => void>(),
  } satisfies AgentRunKeyboardHandlersV1;
}

function AuxiliaryHarness({
  handlers,
  showSurfaceControl = true,
}: {
  readonly handlers: AgentRunKeyboardHandlersV1;
  readonly showSurfaceControl?: boolean;
}) {
  const controllerRef = useRef<AbortController | null>(null);
  const keyboard = useAgentRunKeyboard({
    canPreparePreview: true,
    canStopRun: false,
    dismissableSheetOpen: false,
    feedbackAvailable: false,
    preparePrimary: true,
    proposalPending: false,
    stage: 'idle',
  }, handlers);
  return (
    <TooltipProvider>
      <section
        aria-label="Agent Run fixture"
        data-automation-workspace-host="true"
        data-testid="auxiliary-workspace"
        onKeyDown={keyboard.onKeyDown}
        onKeyUp={keyboard.onKeyUp}
      >
        <div data-testid="fixture-canvas" id="canvas-workspace" tabIndex={-1} />
        {showSurfaceControl ? (
          <button data-testid="surface-control" type="button">Surface control</button>
        ) : null}
        <label htmlFor="auxiliary-goal">Goal</label>
        <input id="auxiliary-goal" />
        <AgentRunAuxiliaryRegions
          activeRunBudget={AGENT_RUN_DEFAULT_BUDGET_V1}
          activeRunSource="gemini"
          availableContinuationSeed={null}
          budgetMeterVisible={false}
          controllerRef={controllerRef}
          deferredResults={[]}
          keyboard={keyboard}
          pendingPlanReview={null}
          pendingProposalReview={null}
          repairOffer={null}
          resultVerdict={null}
          stage="idle"
          telemetryLive={null}
        />
      </section>
    </TooltipProvider>
  );
}

function expectNoRunHandler(handlers: ReturnType<typeof handlerSpies>) {
  for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
}

async function expectFocusedSheet() {
  const dialog = await screen.findByRole('dialog', { name: AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY });
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  expect(dialog.querySelectorAll('[data-agent-run-shortcut]')).toHaveLength(AGENT_RUN_KEY_BINDINGS_V1.length);
  return dialog;
}

async function closeSheet(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  method: 'close' | 'escape',
) {
  if (method === 'close') {
    await user.click(within(dialog).getByRole('button', {
      name: dialogCloseMeta(AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY).ariaLabel,
    }));
  } else {
    await waitFor(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    disconnect() {}
    observe() {}
    unobserve() {}
  });
});

describe('Agent Run keyboard help with held focus-return frames', () => {
  let frameQueue: FrameRequestCallback[] = [];

  beforeEach(() => {
    frameQueue = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameQueue.push(callback);
      return frameQueue.length;
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    frameQueue = [];
  });

  async function drainFrames(queued = frameQueue.splice(0)) {
    await act(async () => {
      for (const callback of queued) callback(0);
    });
  }

  it.each([false, true])('preserves a newer field after conditional close (StrictMode: %s)', async (strict) => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    const host = <AuxiliaryHarness handlers={handlers} />;
    render(strict ? <StrictMode>{host}</StrictMode> : host);
    const opener = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    await user.click(opener);
    const dialog = await expectFocusedSheet();
    await drainFrames();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await closeSheet(user, dialog, 'close');
    expect(frameQueue.length).toBeGreaterThan(0);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    await user.click(goal);
    expect(document.activeElement).toBe(goal);
    const openerFocus = vi.spyOn(opener, 'focus');
    await drainFrames();
    expect(document.activeElement).toBe(goal);
    expect(openerFocus).not.toHaveBeenCalled();
    expectNoRunHandler(handlers);
  });

  it('preserves a newer field after actual Alt+K and Escape', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const origin = screen.getByTestId('surface-control');
    origin.focus();
    await user.keyboard('{Alt>}k{/Alt}');
    const dialog = await expectFocusedSheet();
    await drainFrames();
    await closeSheet(user, dialog, 'escape');
    expect(frameQueue.length).toBeGreaterThan(0);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    await user.click(goal);
    expect(document.activeElement).toBe(goal);
    const originFocus = vi.spyOn(origin, 'focus');
    await drainFrames();
    expect(document.activeElement).toBe(goal);
    expect(originFocus).not.toHaveBeenCalled();
    expectNoRunHandler(handlers);
  });

  it('returns abandoned focus to the opener when the held frame is released', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const opener = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    await user.click(opener);
    const dialog = await expectFocusedSheet();
    await drainFrames();
    await closeSheet(user, dialog, 'close');
    expect(frameQueue.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(document.body);
    await drainFrames();
    expect(document.activeElement).toBe(opener);
    expectNoRunHandler(handlers);
    await user.keyboard('{Alt>}p{/Alt}');
    expect(handlers.onPreparePreview).toHaveBeenCalledOnce();
  });

  it('preserves a reopened modal and later returns to its own Alt+K origin', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const oldOrigin = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    await user.click(oldOrigin);
    const oldDialog = await expectFocusedSheet();
    await drainFrames();
    await closeSheet(user, oldDialog, 'close');
    const oldFrames = frameQueue.splice(0);
    expect(oldFrames.length).toBeGreaterThan(0);
    const origin = screen.getByTestId('surface-control');
    origin.focus();
    await user.keyboard('{Alt>}k{/Alt}');
    const dialog = await expectFocusedSheet();
    expect(dialog).not.toBe(oldDialog);
    const focused = document.activeElement;
    const oldOriginFocus = vi.spyOn(oldOrigin, 'focus');
    await drainFrames(oldFrames);
    expect(document.activeElement).toBe(focused);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(oldOriginFocus).not.toHaveBeenCalled();
    expectNoRunHandler(handlers);

    await closeSheet(user, dialog, 'close');
    expect(frameQueue.length).toBeGreaterThan(0);
    await drainFrames();
    expect(document.activeElement).toBe(origin);
    expectNoRunHandler(handlers);
  });

  it('recovers to the canvas when the actual shortcut origin disappears', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    const view = render(<AuxiliaryHarness handlers={handlers} />);
    const origin = screen.getByTestId('surface-control');
    origin.focus();
    await user.keyboard('{Alt>}k{/Alt}');
    const dialog = await expectFocusedSheet();
    await drainFrames();
    view.rerender(<AuxiliaryHarness handlers={handlers} showSurfaceControl={false} />);
    expect(origin.isConnected).toBe(false);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await closeSheet(user, dialog, 'close');
    expect(frameQueue.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(document.body);
    await drainFrames();
    expect(document.activeElement).toBe(screen.getByTestId('fixture-canvas'));
    expectNoRunHandler(handlers);
  });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Agent Run keyboard help in its persistent host', () => {
  it('exposes one named opener before the conditional sheet is mounted', () => {
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const opener = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    expect(opener.textContent).toBe(AGENT_RUN_SHORTCUTS_BUTTON_COPY);
    expect(opener.getAttribute('aria-haspopup')).toBe('dialog');
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY })).toHaveLength(1);
    expect(opener.closest('[data-automation-workspace-host]')).toBe(screen.getByTestId('auxiliary-workspace'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY)).toBeNull();
    expectNoRunHandler(handlers);
  });

  it.each(['click', 'Enter', 'Space'] as const)('opens and returns to the retained opener with %s', async (activation) => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const opener = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    if (activation === 'click') await user.click(opener);
    else {
      opener.focus();
      await user.keyboard(activation === 'Enter' ? '{Enter}' : ' ');
    }
    const dialog = await expectFocusedSheet();
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    expect(opener.isConnected).toBe(true);
    expect(screen.getByTestId('auxiliary-workspace').querySelectorAll('button[aria-haspopup="dialog"]')).toHaveLength(1);
    await user.keyboard('{Alt>}p{/Alt}');
    expect(screen.getByRole('dialog')).toBe(dialog);
    expectNoRunHandler(handlers);
    await closeSheet(user, dialog, activation === 'click' ? 'close' : 'escape');
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY })).toBe(opener);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expectNoRunHandler(handlers);

    await user.click(opener);
    await closeSheet(user, await expectFocusedSheet(), 'close');
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expectNoRunHandler(handlers);
    await user.keyboard('{Alt>}p{/Alt}');
    expect(handlers.onPreparePreview).toHaveBeenCalledOnce();
    for (const [name, handler] of Object.entries(handlers)) {
      if (name !== 'onPreparePreview') expect(handler).not.toHaveBeenCalled();
    }
  });

  it('uses the actual Alt+K resolver and returns to its focused surface control', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const origin = screen.getByTestId('surface-control');
    origin.focus();
    await user.keyboard('{Alt>}k{/Alt}');
    const dialog = await expectFocusedSheet();
    expectNoRunHandler(handlers);
    await closeSheet(user, dialog, 'escape');
    await waitFor(() => expect(document.activeElement).toBe(origin));
    expect(screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY }).getAttribute('aria-expanded')).toBe('false');
    expectNoRunHandler(handlers);
    await user.keyboard('{Alt>}p{/Alt}');
    expect(handlers.onPreparePreview).toHaveBeenCalledOnce();
  });

  it('keeps Alt+K inert while typing and permits an explicit opener gesture afterward', async () => {
    const user = userEvent.setup();
    const handlers = handlerSpies();
    render(<AuxiliaryHarness handlers={handlers} />);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    await user.type(goal, 'warm');
    await user.keyboard('{Alt>}k{/Alt}');
    expect(document.activeElement).toBe(goal);
    expect((goal as HTMLTextAreaElement).value).toBe('warm');
    expect(screen.queryByRole('dialog')).toBeNull();
    const opener = screen.getByRole('button', { name: AGENT_RUN_SHORTCUTS_BUTTON_LABEL_COPY });
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expectNoRunHandler(handlers);
    await user.click(opener);
    await closeSheet(user, await expectFocusedSheet(), 'close');
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expectNoRunHandler(handlers);
  });
});
