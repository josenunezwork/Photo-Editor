// @vitest-environment jsdom
/**
 * IMP39 — the command palette's "Plan this with the agent…" offer row.
 *
 * Covers the four gate outcomes (servable outcome query, exact/prefix command
 * query, manual-only preflight verdict, hub context) and the draft-only
 * selection behavior: publish the goal through the goal-draft channel, open
 * the workspace through the existing open command, never run anything else.
 * The preflight module is mocked (it is loaded through a dynamic import); the
 * open command is an injected spy; the draft channel is the real store,
 * asserted through its one-shot consume.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  consumeAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/shell/agentWorkspaceGoalDraft';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { RECENT_COMMANDS_STORAGE_KEY } from '@/lib/recent/recentCommands';
import { CommandPalette } from '@/ui/layout/CommandPalette';
import { COMMAND_PALETTE_AGENT_OFFER_DEBOUNCE_MS } from '@/ui/layout/commandPaletteAgentOffer';
import { TooltipProvider } from '@/ui/primitives';

const preflightTestState = vi.hoisted(() => ({
  admissibility: 'likely-supported' as string,
  calls: [] as unknown[],
}));

vi.mock('@/lib/automation/agent/agentGoalPreflight', () => ({
  inspectAgentGoalPreflightV1: vi.fn((value: unknown) => {
    preflightTestState.calls.push(value);
    return { admissibility: preflightTestState.admissibility, advisoryOnly: true };
  }),
}));

const OUTCOME_QUERY = 'brighten the photo a little';

function paletteCommands(overrides: Partial<PaletteCommand> = {}): {
  commands: PaletteCommand[];
  openAgentRun: ReturnType<typeof vi.fn>;
  runGaussian: ReturnType<typeof vi.fn>;
} {
  const openAgentRun = vi.fn();
  const runGaussian = vi.fn();

  return {
    commands: [
      {
        id: 'filter.gaussian-blur',
        title: 'Gaussian Blur…',
        group: 'Filter',
        enabled: true,
        run: runGaussian,
      },
      {
        id: 'editor.window.agent-run',
        title: 'Agent Run',
        group: 'Window',
        enabled: true,
        run: openAgentRun,
        ...overrides,
      },
    ],
    openAgentRun,
    runGaussian,
  };
}

function renderPalette(commands: PaletteCommand[]) {
  const onOpenChange = vi.fn();

  render(
    <TooltipProvider>
      <CommandPalette
        commands={commands}
        contextualSuggestions={[]}
        experienceMode="pro"
        hasDocument
        isFreshBlankCanvas={false}
        onOpenChange={onOpenChange}
        open
      />
    </TooltipProvider>,
  );

  return { onOpenChange };
}

function typeQuery(value: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
}

function offerRow(): HTMLElement | null {
  return document.querySelector('[data-command-palette-agent-offer="true"]');
}

/** Advance exactly through the production debounce before asserting absence. */
async function settleAgentOfferDebounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(COMMAND_PALETTE_AGENT_OFFER_DEBOUNCE_MS);
  });
}

describe('CommandPalette agent goal offer', () => {
  beforeEach(() => {
    preflightTestState.admissibility = 'likely-supported';
    preflightTestState.calls = [];
    useAgentWorkspaceGoalDraftStore.setState({ pending: null });
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('marks its bespoke portal as a nested focus owner', () => {
    const { commands } = paletteCommands();
    renderPalette(commands);
    expect(
      screen
        .getByRole('dialog', { name: 'Command palette' })
        .getAttribute('data-gimpshop-focus-layer'),
    ).toBe('true');
  });

  it('appends the row for a servable outcome query, naming the goal verbatim', async () => {
    const { commands } = paletteCommands();
    renderPalette(commands);
    typeQuery(OUTCOME_QUERY);

    await waitFor(() => expect(offerRow()).not.toBeNull());

    const row = offerRow()!;
    expect(row.textContent).toContain('Plan this with the agent…');
    expect(row.textContent).toContain('“' + OUTCOME_QUERY + '”');
    // The offer is appended last, after every ranked command result.
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]).toBe(row);
  });

  it('stays absent for an exact or prefix command match, without consulting preflight', async () => {
    vi.useFakeTimers();
    try {
      const { commands } = paletteCommands();
      renderPalette(commands);
      typeQuery('gaussian bl');

      await settleAgentOfferDebounce();

      expect(offerRow()).toBeNull();
      expect(preflightTestState.calls).toHaveLength(0);
      // The ranked command result itself is untouched.
      expect(screen.getAllByRole('option')[0]?.textContent).toContain('Gaussian Blur…');
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('stays absent when preflight resolves a manual-only verdict', async () => {
    vi.useFakeTimers();
    try {
      preflightTestState.admissibility = 'outside-agent-run';
      const { commands } = paletteCommands();
      renderPalette(commands);
      typeQuery('paint a mural on the wall');

      await settleAgentOfferDebounce();

      expect(preflightTestState.calls.length).toBeGreaterThan(0);
      expect(offerRow()).toBeNull();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('stays absent for needs-human-step verdicts too — only likely-supported admits the row', async () => {
    vi.useFakeTimers();
    try {
      preflightTestState.admissibility = 'needs-human-step';
      const { commands } = paletteCommands();
      renderPalette(commands);
      typeQuery(OUTCOME_QUERY);

      await settleAgentOfferDebounce();

      expect(preflightTestState.calls.length).toBeGreaterThan(0);
      expect(offerRow()).toBeNull();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('hides the row in hub context, where the open command is disabled', async () => {
    vi.useFakeTimers();
    try {
      const { commands } = paletteCommands({
        enabled: false,
        disabledReason: 'Continue editing before using this command',
      });
      renderPalette(commands);
      typeQuery(OUTCOME_QUERY);

      await settleAgentOfferDebounce();

      expect(offerRow()).toBeNull();
      expect(preflightTestState.calls).toHaveLength(0);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('hides the row when the open command is absent entirely (non-agent builds)', async () => {
    vi.useFakeTimers();
    try {
      const { commands } = paletteCommands();
      renderPalette(commands.filter((command) => command.id !== 'editor.window.agent-run'));
      typeQuery(OUTCOME_QUERY);

      await settleAgentOfferDebounce();

      expect(offerRow()).toBeNull();
      expect(preflightTestState.calls).toHaveLength(0);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it('drafts the goal and opens the workspace on selection — draft only, nothing else runs', async () => {
    const { commands, openAgentRun, runGaussian } = paletteCommands();
    const { onOpenChange } = renderPalette(commands);
    typeQuery(OUTCOME_QUERY);

    await waitFor(() => expect(offerRow()).not.toBeNull());
    fireEvent.click(offerRow()!);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    // The command run is deferred a macrotask so the palette unmounts first.
    await waitFor(() => expect(openAgentRun).toHaveBeenCalledTimes(1));
    expect(runGaussian).not.toHaveBeenCalled();
    // The goal reached the draft channel verbatim, ready for the workspace's
    // one-shot consume. No other side effects exist on this path.
    expect(consumeAgentWorkspaceGoalDraft()).toBe(OUTCOME_QUERY);
    // The synthetic row never enters the recent-commands MRU.
    expect(localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY) ?? '').not.toContain('agent-goal-offer');
  });
});
