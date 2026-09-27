// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_REPLAY_MUTATION_GLYPH,
  AGENT_RUN_REPLAY_STEP_GLYPH,
  AgentRunReplayDialog,
  agentRunReplayFrameAnnouncement,
  agentRunReplayIgnoresKeyTarget,
  agentRunReplayRevisionDeltaText,
} from './AgentRunReplayDialog';
import { buildAgentRunReplayFilmV1 } from '@/lib/automation/agent/run/agentRunReplay';
import { TooltipProvider } from '@/ui/primitives';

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
  vi.useRealTimers();
});

type JournalEntry = Record<string, unknown>;

function entry(overrides: JournalEntry = {}): JournalEntry {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function readStep(overrides: JournalEntry = {}): JournalEntry {
  return entry({
    tool: 'gimpshop.inspect_image',
    sideEffect: 'none',
    revisionBefore: 3,
    revisionAfter: 3,
    ...overrides,
  });
}

function receipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: 'agentic-reasoning-v1',
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: {
      attemptsReverted: 0,
      turns: 3,
      provenMutations: 1,
      mutationAuthorityConsumed: 1,
      mutationAuthorityRefunded: 0,
      visualObservations: 0,
    },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [
      readStep({
        turn: 1,
        kind: 'observation',
        tool: 'none',
        summaryCode: 'observed',
      }),
      readStep({ turn: 1 }),
      entry({ turn: 2 }),
      readStep({
        turn: 3,
        kind: 'execution',
        tool: 'gimpshop.validate_recipe',
        revisionBefore: 4,
        revisionAfter: 4,
        summaryCode: 'validated',
      }),
    ],
    inspections: [
      {
        documentRevision: 3,
        scope: 'document',
        sampleCount: 4_096,
        metrics: { meanLuma: 128 },
      },
    ],
    ...overrides,
  };
}

function renderDialog(props: Partial<Parameters<typeof AgentRunReplayDialog>[0]> = {}) {
  const onOpenChange = vi.fn();
  render(
    <TooltipProvider>
      <AgentRunReplayDialog
        announceDelayMs={0}
        onOpenChange={onOpenChange}
        open
        receipt={receipt()}
        reducedMotion={false}
        {...props}
      />
    </TooltipProvider>,
  );
  return { onOpenChange };
}

function currentStepText(): string {
  const region = screen.getByRole('group', { name: 'Run replay steps' });
  return region.textContent ?? '';
}

function pressKey(key: string): void {
  fireEvent.keyDown(screen.getByRole('group', { name: 'Run replay steps' }), { key });
}

describe('AgentRunReplayDialog — frame card', () => {
  it("opens on the first frame and names the run's shape", () => {
    renderDialog();

    expect(currentStepText()).toContain('Step 1 of 4');
    expect(currentStepText()).toContain('turn 1 of 3');
    expect(currentStepText()).toContain('1 proven edit');
    expect(screen.getByText('Read the document state')).toBeTruthy();
  });

  it('shows the outcome badge, tool, and revision delta for the current frame', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'Next Step' }));
    await user.click(screen.getByRole('button', { name: 'Next Step' }));

    expect(screen.getByText('Executed a reviewed step')).toBeTruthy();
    const card = document.querySelector('[data-replay-outcome="ok"]');
    expect(card?.textContent).toContain('Add adjustment');
    expect(card?.textContent).toContain('Revision 3 → 4 (+1)');
    expect(card?.textContent).toContain('Consumed one unit of mutation authority.');
  });

  it('shows attached inspection metrics and nothing when a frame has none', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'Next Step' }));
    expect(currentStepText()).toContain('Numeric inspection');
    expect(currentStepText()).toContain('meanLuma');
    expect(currentStepText()).toContain('4096 samples');

    await user.click(screen.getByRole('button', { name: 'Next Step' }));
    expect(currentStepText()).not.toContain('Numeric inspection');
  });

  it("renders the run's local timing facts when telemetry is supplied", () => {
    renderDialog({
      telemetry: {
        version: 'agent-run-telemetry-summary-v1',
        elapsedMs: 65_000,
        provider: {
          requestCount: 3,
          totalLatencyMs: 2_400,
          maxLatencyMs: 1_200,
          lastLatencyMs: 800,
          recentLatenciesMs: [400, 1_200, 800],
        },
        turns: { used: 3, cap: 8 },
        mutationAuthority: { used: 1, cap: 4 },
        provenMutations: 1,
        visualObservations: { used: 0, cap: 5 },
      },
    });

    expect(currentStepText()).toContain('65000 ms elapsed');
    expect(currentStepText()).toContain('3 provider requests');
  });
});

describe('AgentRunReplayDialog — position control', () => {
  it('labels the slider with the current position', () => {
    renderDialog();

    const slider = screen.getByRole('slider', { name: 'Replay position' });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('3');
    expect(slider.getAttribute('aria-valuetext')).toBe('Step 1 of 4');
  });

  it('steps one frame per arrow key and clamps at both ends', () => {
    renderDialog();

    pressKey('ArrowLeft');
    expect(currentStepText()).toContain('Step 1 of 4');

    pressKey('ArrowRight');
    expect(currentStepText()).toContain('Step 2 of 4');

    pressKey('ArrowRight');
    pressKey('ArrowRight');
    pressKey('ArrowRight');
    expect(currentStepText()).toContain('Step 4 of 4');
  });

  it('jumps to the ends with Home and End', () => {
    renderDialog();

    pressKey('End');
    expect(currentStepText()).toContain('Step 4 of 4');

    pressKey('Home');
    expect(currentStepText()).toContain('Step 1 of 4');
  });

  it('jumps between turn boundaries with Page Down and Page Up', () => {
    renderDialog();

    // Turn boundaries in this fixture sit at frames 1, 3, and 4.
    pressKey('PageDown');
    expect(currentStepText()).toContain('Step 3 of 4');
    pressKey('PageDown');
    expect(currentStepText()).toContain('Step 4 of 4');
    pressKey('PageDown');
    expect(currentStepText()).toContain('Step 4 of 4');

    pressKey('PageUp');
    expect(currentStepText()).toContain('Step 3 of 4');
    pressKey('PageUp');
    expect(currentStepText()).toContain('Step 1 of 4');
    pressKey('PageUp');
    expect(currentStepText()).toContain('Step 1 of 4');
  });

  it('ignores an unhandled key', () => {
    renderDialog();

    pressKey('ArrowRight');
    pressKey('a');
    expect(currentStepText()).toContain('Step 2 of 4');
  });

  it('does not double-step when an arrow key is pressed on the slider itself', () => {
    renderDialog();

    const slider = screen.getByRole('slider', { name: 'Replay position' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });

    // Radix owns arrow handling on its own thumb. Whether or not it commits a
    // step here, the dialog's own handler must not add a second one.
    expect(currentStepText()).toMatch(/Step [12] of 4/);
    expect(currentStepText()).not.toContain('Step 3 of 4');
  });

  it('navigates from the filmstrip and marks mutation frames distinctly', async () => {
    const user = userEvent.setup();
    renderDialog();

    const strip = screen.getByRole('list', { name: 'Run replay filmstrip' });
    const marks = within(strip).getAllByRole('button');
    expect(marks).toHaveLength(4);
    expect(marks.map((mark) => mark.getAttribute('data-replay-mark'))).toEqual([
      'step',
      'step',
      'mutation',
      'step',
    ]);
    expect(marks[0]?.getAttribute('aria-current')).toBe('true');
    expect(marks[0]?.tabIndex).toBe(0);
    expect(marks[1]?.tabIndex).toBe(-1);

    await user.click(marks[2] as HTMLElement);
    expect(currentStepText()).toContain('Step 3 of 4');
    expect(
      within(strip).getAllByRole('button')[2]?.getAttribute('aria-current'),
    ).toBe('true');
  });

  it('moves filmstrip focus with Arrow, Home, End, and turn-boundary keys', () => {
    renderDialog();
    const marks = within(screen.getByRole('list', { name: 'Run replay filmstrip' })).getAllByRole('button');
    marks[0]?.focus();
    expect(document.activeElement).toBe(marks[0]);

    fireEvent.keyDown(marks[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(marks[1]);
    expect(marks[1]?.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(marks[1]!, { key: 'PageDown' });
    expect(document.activeElement).toBe(marks[2]);
    fireEvent.keyDown(marks[2]!, { key: 'End' });
    expect(document.activeElement).toBe(marks[3]);
    fireEvent.keyDown(marks[3]!, { key: 'PageUp' });
    expect(document.activeElement).toBe(marks[2]);
    fireEvent.keyDown(marks[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(marks[0]);
    expect(currentStepText()).toContain('Step 1 of 4');
  });

  it('leaves focus on a non-filmstrip control while its key changes position', () => {
    renderDialog();
    const next = screen.getByRole('button', { name: 'Next Step' });
    next.focus();
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(currentStepText()).toContain('Step 2 of 4');
    expect(document.activeElement).toBe(next);
  });

  it('labels every filmstrip mark so the strip is never mute', () => {
    renderDialog();

    // A mutation mark says so in its label, not only in its colour.
    expect(
      screen.getByRole('button', {
        name: 'Step 3 of 4: Executed a reviewed step — consumed mutation authority',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Step 1 of 4: Read the document state' }),
    ).toBeTruthy();
  });

  it('carries the mutation mark on a second, non-hue channel and legends it', () => {
    renderDialog();

    const strip = screen.getByRole('list', { name: 'Run replay filmstrip' });
    const marks = within(strip).getAllByRole('button');
    // Glyph, not colour: the shape survives a colour deficiency and the accent
    // fill that overrides the warn hue on the current frame.
    expect(marks[2]?.textContent).toBe(AGENT_RUN_REPLAY_MUTATION_GLYPH);
    expect(marks[1]?.textContent).toBe(AGENT_RUN_REPLAY_STEP_GLYPH);
    // …and the glyph is decorative, so it never doubles the accessible name.
    expect(marks[2]?.getAttribute('aria-label')).toBe(
      'Step 3 of 4: Executed a reviewed step — consumed mutation authority',
    );
    expect(
      screen.getByText(/marks a step that changed the image/),
    ).toBeTruthy();
  });

  it('keeps every filmstrip target at the 24x24 WCAG 2.5.8 floor', () => {
    renderDialog();

    const strip = screen.getByRole('list', { name: 'Run replay filmstrip' });
    // Asserted as classes because jsdom computes no layout. The strip was
    // h-6 w-3 at gap-0.5 — 24x12 px targets 2px apart, which fails SC 2.5.8
    // outright rather than merely missing the project's 44px house rule.
    expect(strip.className).toContain('gap-1');
    expect(strip.className).not.toContain('gap-0.5');
    for (const mark of within(strip).getAllByRole('button')) {
      expect(mark.className).toContain('h-6');
      expect(mark.className).toContain('w-6');
      expect(mark.className).not.toContain('w-3');
    }
  });
});

describe('AgentRunReplayDialog — auto-advance', () => {
  it('is off by default and only advances once play is pressed', async () => {
    vi.useFakeTimers();
    renderDialog();

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(currentStepText()).toContain('Step 1 of 4');

    fireEvent.click(screen.getByRole('button', { name: 'Play Replay' }));
    await act(async () => {
      vi.advanceTimersByTime(1_400);
    });
    expect(currentStepText()).toContain('Step 2 of 4');
  });

  it('stops at the last frame instead of looping', async () => {
    vi.useFakeTimers();
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Play Replay' }));
    await act(async () => {
      vi.advanceTimersByTime(1_400 * 10);
    });

    expect(currentStepText()).toContain('Step 4 of 4');
    expect(screen.getByRole('button', { name: 'Play Replay' })).toBeTruthy();
  });

  it('pauses on request and on any manual navigation', async () => {
    vi.useFakeTimers();
    renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Play Replay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause Replay' }));
    await act(async () => {
      vi.advanceTimersByTime(1_400 * 3);
    });
    expect(currentStepText()).toContain('Step 1 of 4');

    fireEvent.click(screen.getByRole('button', { name: 'Play Replay' }));
    pressKey('ArrowRight');
    await act(async () => {
      vi.advanceTimersByTime(1_400 * 3);
    });
    expect(currentStepText()).toContain('Step 2 of 4');
  });

  it('is unavailable — not merely slower — under prefers-reduced-motion', () => {
    renderDialog({ reducedMotion: true });

    expect(screen.queryByRole('button', { name: 'Play Replay' })).toBeNull();
    expect(currentStepText()).toContain(
      'Automatic playback is off because this device requests reduced motion.',
    );
    expect(screen.getByRole('button', { name: 'Next Step' })).toBeTruthy();
  });

  it('is unavailable for a single-frame film', () => {
    renderDialog({
      receipt: receipt({ journal: [entry()], inspections: [] }),
    });

    expect(screen.queryByRole('button', { name: 'Play Replay' })).toBeNull();
  });

  it('reads the reduced-motion media query when no override is supplied', () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      renderDialog({ reducedMotion: undefined });
      expect(screen.queryByRole('button', { name: 'Play Replay' })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal(
        'ResizeObserver',
        class {
          disconnect() {}
          observe() {}
          unobserve() {}
        },
      );
    }
  });
});

describe('AgentRunReplayDialog — live region', () => {
  it('announces the settled frame rather than every frame crossed while scrubbing', async () => {
    vi.useFakeTimers();
    render(
      <TooltipProvider>
        <AgentRunReplayDialog
          announceDelayMs={400}
          onOpenChange={vi.fn()}
          open
          receipt={receipt()}
          reducedMotion={false}
        />
      </TooltipProvider>,
    );
    const region = document.querySelector('[data-replay-announcement]');
    expect(region?.getAttribute('aria-live')).toBe('polite');

    pressKey('ArrowRight');
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    pressKey('ArrowRight');
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    pressKey('ArrowRight');
    expect(region?.textContent).toBe('');

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(region?.textContent).toBe(
      'Step 4 of 4. Turn 3. Validated a recipe without applying it.',
    );
  });

  it('announces the opening frame once the delay elapses', async () => {
    renderDialog();

    await waitFor(() => {
      expect(document.querySelector('[data-replay-announcement]')?.textContent).toBe(
        'Step 1 of 4. Turn 1. Read the document state.',
      );
    });
  });
});

describe('AgentRunReplayDialog — refusals and empty runs', () => {
  it('renders an unreadable receipt as a plain explanatory state', () => {
    renderDialog({ receipt: receipt({ version: 'agent-run-receipt-v9' }) });

    expect(
      screen.getByText(/receipt format this replay does not read/),
    ).toBeTruthy();
    expect(screen.queryByRole('slider', { name: 'Replay position' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next Step' })).toBeNull();
  });

  it('names the coded refusal on the rendered element', () => {
    renderDialog({ receipt: null });

    expect(
      document.querySelector('[data-replay-refusal="receipt-not-plain-data"]'),
    ).toBeTruthy();
  });

  it('refuses the whole film when the stored telemetry does not validate', () => {
    renderDialog({ telemetry: { version: 'nope' } });

    expect(
      document.querySelector('[data-replay-refusal="telemetry-invalid"]'),
    ).toBeTruthy();
  });

  it('explains a run that recorded no journal entries', () => {
    renderDialog({
      receipt: receipt({
        counts: {
          attemptsReverted: 0,
          mutationAuthorityConsumed: 0,
          mutationAuthorityRefunded: 0,
          provenMutations: 0,
          turns: 3,
          visualObservations: 0,
        },
        journal: [],
        inspections: [],
      }),
    });

    expect(screen.getByText(/recorded no journal entries/)).toBeTruthy();
    expect(screen.queryByRole('slider', { name: 'Replay position' })).toBeNull();
  });

  it('says so when an inspection could not be matched to a single step', () => {
    renderDialog({
      receipt: receipt({
        inspections: [
          {
            documentRevision: 99,
            scope: 'document',
            sampleCount: 16,
            metrics: { meanLuma: 1 },
          },
        ],
      }),
    });

    expect(currentStepText()).toContain(
      '1 numeric inspection could not be matched to a single step',
    );
  });
});

describe('AgentRunReplayDialog — pure helpers', () => {
  it('ignores keys aimed at text entry and at the slider, but not the frame card', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    // jsdom does not derive `isContentEditable` from the attribute.
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    const thumb = document.createElement('span');
    slider.append(thumb);
    document.body.append(slider);
    const plain = document.createElement('div');

    expect(agentRunReplayIgnoresKeyTarget(input)).toBe(true);
    expect(agentRunReplayIgnoresKeyTarget(textarea)).toBe(true);
    expect(agentRunReplayIgnoresKeyTarget(editable)).toBe(true);
    expect(agentRunReplayIgnoresKeyTarget(thumb)).toBe(true);
    expect(agentRunReplayIgnoresKeyTarget(plain)).toBe(false);
    expect(agentRunReplayIgnoresKeyTarget(null)).toBe(false);

    slider.remove();
  });

  it('reads a zero revision delta as unchanged and a negative one as a revert', () => {
    const result = buildAgentRunReplayFilmV1(
      receipt({
        journal: [
          readStep(),
          entry({
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 4,
            revisionAfter: 3,
            summaryCode: 'repair-attempt-reverted',
          }),
        ],
        inspections: [],
      }),
    );
    if (result.status !== 'film') throw new Error('expected a film');

    expect(agentRunReplayRevisionDeltaText(result.frames[0] as never)).toBe(
      'Revision unchanged',
    );
    expect(agentRunReplayRevisionDeltaText(result.frames[1] as never)).toBe(
      'Revision 4 → 3 (-1)',
    );
    expect(agentRunReplayFrameAnnouncement(result.frames[1] as never, 2)).toBe(
      'Step 2 of 2. Turn 1. Undid an attempt that missed its expectation. Changed the image.',
    );
  });
});
