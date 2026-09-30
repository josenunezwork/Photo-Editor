// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import {
  AGENT_RUN_KEY_BINDINGS_V1,
  agentRunKeyLabel,
  agentRunShortcutGroupsV1,
  type AgentRunKeyPlatformV1,
} from '@/lib/automation/agent/run/agentRunKeymap';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY } from '@/ui/automation/agentRun/workspace/copy';

import { AgentRunShortcutsDialog } from './AgentRunShortcutsDialog';

// Radix's tooltipped dialog close button measures itself; jsdom has no
// ResizeObserver. Matches the stub the primitives' own suites use.
vi.stubGlobal(
  'ResizeObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(cleanup);

function Harness({ platform = 'other' }: { platform?: AgentRunKeyPlatformV1 }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <button onClick={() => setOpen(true)} type="button">Outside opener</button>
      <AgentRunShortcutsDialog
        onOpenChange={setOpen}
        open={open}
        platform={platform}
      />
    </TooltipProvider>
  );
}

describe('AgentRunShortcutsDialog', () => {
  it('renders one documented row per binding, derived from the table', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    const rows = dialog.querySelectorAll('[data-agent-run-shortcut]');
    expect(rows).toHaveLength(AGENT_RUN_KEY_BINDINGS_V1.length);
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      // IMP35: an action can carry two bindings (prepare-preview is on Alt+P
      // and the layered Cmd/Ctrl+Enter), so each binding matches its own row
      // rather than the action's first.
      const matches = [
        ...dialog.querySelectorAll(
          `[data-agent-run-shortcut="${binding.action}"]`,
        ),
      ];
      expect(
        matches.some(
          (row) =>
            row.textContent?.includes(binding.description) &&
            row.textContent.includes(agentRunKeyLabel(binding, 'other')),
        ),
      ).toBe(true);
    }
  });

  it('labels the chords for the platform it is given', async () => {
    const user = userEvent.setup();
    render(<Harness platform="mac" />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      dialog.querySelector('[data-agent-run-shortcut="approve-proposal"]')
        ?.textContent,
    ).toContain('⌘↩');
    expect(
      dialog.querySelector('[data-agent-run-shortcut="request-revision"]')
        ?.textContent,
    ).toContain('⌥R');
  });

  it('has an accessible name and description on the surface', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    expect(
      await screen.findByRole('dialog', {
        name: AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY,
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(/never while you are typing in a field/i),
    ).toBeTruthy();
  });

  it('closes on Escape and returns focus to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', {
      name: 'Outside opener',
    });
    await user.click(opener);
    await screen.findByRole('dialog');
    // Radix listens for Escape at the document, which is where a real keystroke
    // from the trapped dialog ends up. Under jsdom its dismissable layer needs a
    // settled tick after a click-driven open before it accepts the key, so the
    // dispatch is polled rather than fired once.
    await waitFor(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('returns focus to the control that was focused when a shortcut opened it', async () => {
    function ShortcutHarness() {
      const [open, setOpen] = useState(false);
      return (
        <TooltipProvider>
          <button onKeyDown={() => setOpen(true)} type="button">
            Approve
          </button>
          <AgentRunShortcutsDialog
            onOpenChange={setOpen}
            open={open}
            platform="other"
          />
        </TooltipProvider>
      );
    }
    render(<ShortcutHarness />);
    const approve = screen.getByRole('button', { name: 'Approve' });
    approve.focus();
    fireEvent.keyDown(approve, { altKey: true, code: 'KeyK', key: 'k' });
    await screen.findByRole('dialog');
    await waitFor(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // Not the sheet's own button: focus goes back where the operator was.
    await waitFor(() => {
      expect(document.activeElement).toBe(approve);
    });
  });

  it('lists the phases of a run in run order', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    const phases = Array.from(
      dialog.querySelectorAll('[data-agent-run-shortcut-phase]'),
    ).map((section) => section.getAttribute('data-agent-run-shortcut-phase'));
    expect(phases).toEqual([
      'prepare',
      'in-flight',
      'decision',
      'sheet',
      'anywhere',
    ]);
    expect(
      screen.getByRole('heading', { name: 'When a proposal is waiting for you' }),
    ).toBeTruthy();
  });

  it('gives assistive tech a sayable chord beside every printed glyph', async () => {
    const user = userEvent.setup();
    render(<Harness platform="mac" />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    const approve = dialog.querySelector(
      '[data-agent-run-shortcut="approve-proposal"]',
    );
    // The glyph is printed for the eye and hidden from the ear; the spoken
    // chord carries the same instruction to a screen reader.
    expect(approve?.querySelector('kbd')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(approve?.textContent).toContain('Command Return');
    expect(
      dialog
        .querySelector('[data-agent-run-shortcut="request-revision"]')
        ?.textContent,
    ).toContain('Option R');
  });

  it('says in words which shortcuts this run state cannot use', async () => {
    const user = userEvent.setup();
    function LiveHarness() {
      const [open, setOpen] = useState(false);
      return (
        <TooltipProvider>
          <button onClick={() => setOpen(true)} type="button">Outside opener</button>
          <AgentRunShortcutsDialog
            groups={agentRunShortcutGroupsV1('other', {
              canPreparePreview: true,
              canStopRun: false,
              dismissableSheetOpen: false,
              feedbackAvailable: false,
              preparePrimary: true,
              proposalPending: false,
              stage: 'idle',
            })}
            onOpenChange={setOpen}
            open={open}
            platform="other"
          />
        </TooltipProvider>
      );
    }
    render(<LiveHarness />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      dialog.querySelector('[data-agent-run-shortcut="stop-run"]')?.textContent,
    ).toContain('Not available right now');
    // Availability is never carried by dimming alone: the live rows say so too.
    expect(
      dialog.querySelector('[data-agent-run-shortcut="prepare-preview"]')
        ?.textContent,
    ).toContain('available right now');
    expect(
      dialog.querySelector('[data-agent-run-shortcut="prepare-preview"]')
        ?.textContent,
    ).not.toContain('Not available');
  });

  it('claims nothing about availability when the host hands over no run state', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole('button', { name: 'Outside opener' }),
    );
    const dialog = await screen.findByRole('dialog');
    for (const row of dialog.querySelectorAll('[data-agent-run-shortcut]')) {
      expect(row.textContent).not.toContain('available right now');
    }
  });

  it('returns focus to the opener when the host unmounts the sheet to close it', async () => {
    // The workspace renders the sheet only while it is open, so closing it
    // never runs an open→closed transition on a mounted component.
    function UnmountingHarness({ open }: { readonly open: boolean }) {
      return (
        <TooltipProvider>
          <button type="button">Approve</button>
          {open ? (
            <AgentRunShortcutsDialog
              onOpenChange={() => {}}
              open
              platform="other"
            />
          ) : null}
        </TooltipProvider>
      );
    }
    const view = render(<UnmountingHarness open={false} />);
    const approve = screen.getByRole('button', { name: 'Approve' });
    approve.focus();
    view.rerender(<UnmountingHarness open />);
    await screen.findByRole('dialog');
    view.rerender(<UnmountingHarness open={false} />);
    await waitFor(() => {
      expect(document.activeElement).toBe(approve);
    });
  });

  it('reports closing through onOpenChange while the host owns open state', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <AgentRunShortcutsDialog
          onOpenChange={onOpenChange}
          open
          platform="other"
        />
      </TooltipProvider>,
    );
    await user.click(screen.getByRole('button', {
      name: dialogCloseMeta(AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY).ariaLabel,
    }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('AgentRunShortcutsDialog controlled focus return', () => {
  let frameQueue: FrameRequestCallback[] = [];

  beforeEach(() => {
    frameQueue = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frameQueue.push(callback);
      return frameQueue.length;
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    frameQueue = [];
  });

  async function drainFrames() {
    const queued = frameQueue.splice(0);
    await act(async () => {
      for (const callback of queued) callback(0);
    });
  }

  function ControlledHost({
    onOpenChange,
    open,
  }: {
    readonly onOpenChange: (open: boolean) => void;
    readonly open: boolean;
  }) {
    return (
      <TooltipProvider>
        <button type="button">Fixture origin</button>
        <input aria-label="Fixture newer field" />
        <AgentRunShortcutsDialog
          onOpenChange={onOpenChange}
          open={open}
          platform="other"
        />
      </TooltipProvider>
    );
  }

  it('preserves a newer field after a resident open-to-closed transition', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const view = render(<ControlledHost onOpenChange={onOpenChange} open={false} />);
    const origin = screen.getByRole('button', { name: 'Fixture origin' });
    origin.focus();
    view.rerender(<ControlledHost onOpenChange={onOpenChange} open />);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await drainFrames();
    await user.click(screen.getByRole('button', {
      name: dialogCloseMeta(AGENT_RUN_SHORTCUTS_DIALOG_TITLE_COPY).ariaLabel,
    }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    view.rerender(<ControlledHost onOpenChange={onOpenChange} open={false} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(frameQueue.length).toBeGreaterThan(0);
    const newerField = screen.getByRole('textbox', { name: 'Fixture newer field' });
    await user.click(newerField);
    expect(document.activeElement).toBe(newerField);
    const originFocus = vi.spyOn(origin, 'focus');
    await drainFrames();
    expect(document.activeElement).toBe(newerField);
    expect(originFocus).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});
