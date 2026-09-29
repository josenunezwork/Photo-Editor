// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import { createDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { AgentSegmentUnservedClauseV1 } from '@/lib/automation/agent/run/agentSegmentTrain';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
  type LocalSelectionCandidatePreviewRequestV1,
  type LocalSelectionCandidatePreviewResultV1,
} from '@/ui/canvas/CanvasActionsContext';

import {
  AgentWorkspacePeekProvider,
  type AgentWorkspacePeekContextValue,
  type AgentWorkspacePeekRegistration,
} from './AgentWorkspacePeekContext';

import {
  GOAL_CAP_NOTICE_ID,
  GOAL_CLARIFIER_QUESTIONS_V1,
  GOAL_COUNTER_ID,
  GOAL_HELP_DISCLOSURE_ID,
  GOAL_VERDICT_ID,
  GoalComposer,
  GoalComposerHelpers,
  type GoalComposerHistoryStore,
} from './GoalComposer';
import {
  AGENT_GOAL_CHOICES_DISABLED_COPY,
  AGENT_MANUAL_GESTURE_REQUIRED_COPY,
  AGENT_MANUAL_REGION_CHOICE_COPY,
} from './copy';
import { AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP } from '@/lib/automation/agent/agentGoalPreflight';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

const providerBoundary = vi.hoisted(() => ({ requestTurn: vi.fn() }));

vi.mock('@/lib/automation/agent/agentProviderTurn', () => ({
  runAgentProviderTurnV1: providerBoundary.requestTurn,
}));

afterEach(cleanup);

const NOW = 1_750_000_000_000;

function entry(
  overrides: Partial<AgentRunHistoryEntryV1> = {},
): AgentRunHistoryEntryV1 {
  return {
    endedAt: NOW - 60_000,
    goalText: 'Improve tone and color.',
    id: 'run-1',
    receipt: { version: 'agent-run-receipt-v1' } as AgentRunHistoryEntryV1['receipt'],
    schemaVersion: 1,
    telemetry: {} as AgentRunHistoryEntryV1['telemetry'],
    terminalStatus: 'agent-completed',
    ...overrides,
  };
}

function listingStore(
  entries: readonly AgentRunHistoryEntryV1[],
): GoalComposerHistoryStore {
  return {
    list: async () => ({ corruptCount: 0, entries, status: 'listed' as const }),
  };
}

const unavailableStore: GoalComposerHistoryStore = {
  list: async () => ({ reason: 'closed', status: 'unavailable' as const }),
};

interface HarnessOptions {
  readonly canSubmit?: boolean;
  readonly describedById?: string;
  readonly historyStore?: GoalComposerHistoryStore;
  readonly initialValue?: string;
  readonly onShowCapabilities?: () => void;
  readonly onSubmit?: () => void;
  readonly preflightDebounceMs?: number;
  readonly readOnly?: boolean;
  readonly runSource?: AgentRunSourceV1;
  readonly onChangeSpy?: (next: string) => void;
  readonly continuationSeed?: AgentRunContinuationSeedV1 | null;
  readonly continuationUnservedClauses?: readonly AgentSegmentUnservedClauseV1[] | null;
}

function Harness({
  canSubmit = true,
  describedById,
  historyStore,
  initialValue = '',
  onChangeSpy,
  onShowCapabilities,
  continuationSeed,
  continuationUnservedClauses = null,
  onSubmit = () => undefined,
  preflightDebounceMs = 0,
  readOnly = false,
  runSource,
}: HarnessOptions) {
  const [value, setValue] = useState(initialValue);
  const [activeContinuationSeed, setContinuationSeed] = useState(continuationSeed ?? null);
  const change = (next: string) => {
    onChangeSpy?.(next);
    setValue(next);
  };
  // Mirrors the workspace's own layout: the composer renders above the primary
  // action, its drafting helpers below it. The two are asserted together here
  // because they share one draft handler.
  return (
    <CanvasActionsProvider>
      <GoalComposer
        canSubmit={canSubmit}
        continuationSeed={activeContinuationSeed}
        continuationUnservedClauses={continuationUnservedClauses}
        describedById={describedById}
        onChange={change}
        onDismissContinuationSeed={() => setContinuationSeed(null)}
        onShowCapabilities={onShowCapabilities}
        onSubmit={onSubmit}
        preflightDebounceMs={preflightDebounceMs}
        readOnly={readOnly}
        runSource={runSource}
        value={value}
      />
      <GoalComposerHelpers
        historyStore={historyStore}
        now={() => NOW}
        onChange={change}
        readOnly={readOnly}
      />
    </CanvasActionsProvider>
  );
}

const CONTINUATION_SEED: AgentRunContinuationSeedV1 = Object.freeze({
  version: 'agent-run-continuation-v2',
  goal: 'Improve tone and color.',
  outcomeCode: 'budget-exhausted',
  summaryCodes: Object.freeze([Object.freeze({ code: 'observed', count: 1 })]),
  errorCodes: Object.freeze([]),
  mutationCount: 0,
  finalRevision: 4,
  mutationDigest: Object.freeze([]),
});

function goalInput(): HTMLTextAreaElement {
  return screen.getByLabelText('Agent Run goal') as HTMLTextAreaElement;
}

describe('Goal composer — textarea contract the workspace relies on', () => {
  it('keeps the id, label, placeholder, and cap the workspace and focus handoff use', () => {
    render(<Harness />);
    const textarea = goalInput();
    expect(textarea.id).toBe('agent-run-goal');
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea.placeholder).toBe('Describe the outcome you want');
    expect(textarea.maxLength).toBe(2000);
    // AppShell's `agentRunFocusSelector` resolves this exact selector.
    expect(document.querySelector('#agent-run-goal')).toBe(textarea);
  });

  // IMP30 lane B: the field's name is visible. It used to be `sr-only`, which
  // left the placeholder as the only thing naming the control — and a
  // placeholder disappears the instant a person starts typing. The accessible
  // name is unchanged, so every `getByRole("textbox", { name: "Agent Run goal" })`
  // in the workspace and e2e suites still resolves.
  it('names the field with a visible label bound to the textarea', () => {
    render(<Harness />);
    const label = screen.getByText('Agent Run goal');
    expect(label.tagName).toBe('LABEL');
    expect(label.className).not.toContain('sr-only');
    expect(label.getAttribute('for')).toBe('agent-run-goal');
    // The accessible name still comes out the same, by label instead of by
    // `aria-label`.
    expect(goalInput().getAttribute('aria-label')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Agent Run goal' })).toBe(
      goalInput(),
    );
  });

  it("passes the workspace's aria-describedby through untouched", () => {
    const { rerender } = render(<Harness />);
    expect(goalInput().getAttribute('aria-describedby')).toBeNull();
    rerender(
      <Harness describedById="agent-run-local-region-review-announcement" />,
    );
    expect(goalInput().getAttribute('aria-describedby')).toBe(
      'agent-run-local-region-review-announcement',
    );
  });

  it('associates the counter, the cap notice and the verdict with the field', async () => {
    render(<Harness initialValue="Improve tone and color." />);

    // The verdict is debounced; it joins the description once it settles.
    await waitFor(() =>
      expect(
        goalInput().getAttribute('aria-describedby')?.split(' '),
      ).toContain(GOAL_VERDICT_ID),
    );
    const ids = goalInput().getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(ids).toContain(GOAL_COUNTER_ID);
    expect(ids).not.toContain(GOAL_CAP_NOTICE_ID);
    // Every referenced id must resolve, or the description is silent.
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();

    // The preflight is advisory and cannot block a run, so the field is never
    // marked invalid on its account.
    expect(goalInput().getAttribute('aria-invalid')).toBeNull();
  });

  it('adds the cap notice to the description, ahead of everything else', async () => {
    render(
      <Harness initialValue={'a'.repeat(AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP)} />,
    );

    await waitFor(() =>
      expect(document.getElementById(GOAL_CAP_NOTICE_ID)).not.toBeNull(),
    );
    const ids = goalInput().getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(ids[0]).toBe(GOAL_CAP_NOTICE_ID);
  });

  it('mirrors the locked-run read-only state', () => {
    render(<Harness initialValue="Improve tone and color." readOnly />);
    const textarea = goalInput();
    expect(textarea.readOnly).toBe(true);
    expect(textarea.getAttribute('aria-readonly')).toBe('true');
  });

  it("hands the mounted node to the workspace's focus target ref", () => {
    const nodes: (HTMLTextAreaElement | null)[] = [];
    // CR7 Cut 3 — the composer reads the canvas registry for its settled-noun
    // readout, so it needs the provider every other case here already renders.
    const { unmount } = render(
      <CanvasActionsProvider>
        <GoalComposer
          canSubmit
          onChange={() => undefined}
          onSubmit={() => undefined}
          preflightDebounceMs={0}
          readOnly={false}
          textareaRef={(node) => nodes.push(node)}
          value=""
        />
      </CanvasActionsProvider>,
    );
    expect(nodes[0]).toBeInstanceOf(HTMLTextAreaElement);
    unmount();
    expect(nodes[nodes.length - 1]).toBeNull();
  });
});

describe('Goal composer — continuation draft', () => {
  it('dismisses only the code-only context and leaves the editable goal alone', async () => {
    render(<Harness continuationSeed={CONTINUATION_SEED} initialValue={CONTINUATION_SEED.goal} />);
    expect(screen.getByTestId('agent-run-continuation-seed').textContent).toContain('Continuing from your last run');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss continuation details' }));
    expect(screen.queryByTestId('agent-run-continuation-seed')).toBeNull();
    expect(goalInput().value).toBe(CONTINUATION_SEED.goal);
  });

  it('renders the handed-over remainder inside the continuation card only', async () => {
    render(
      <Harness
        continuationSeed={CONTINUATION_SEED}
        continuationUnservedClauses={[
          { text: 'blur the background', reason: 'No matching local capability.' },
        ]}
        initialValue={CONTINUATION_SEED.goal}
      />,
    );
    const panel = screen.getByTestId('agent-run-continuation-seed');
    const remainder = screen.getByTestId('agent-run-continuation-unserved');
    expect(panel.contains(remainder)).toBe(true);
    expect(remainder.textContent).toContain('Not done in the last segment');
    expect(remainder.textContent).toContain('blur the background');
    expect(screen.queryByText(/resumes|remembers|picks up/i)).toBeNull();
    // Dismissing the continuation context removes the remainder with it.
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss continuation details' }));
    expect(screen.queryByTestId('agent-run-continuation-unserved')).toBeNull();
  });
});

describe('Goal composer — preflight badge', () => {
  it('shows the local verdict and the matched capability rows once typing settles', async () => {
    render(<Harness />);
    await userEvent.type(goalInput(), 'Merge the layers and flatten everything.');
    const badge = await screen.findByTestId('agent-run-goal-preflight');
    await waitFor(() =>
      expect(
        badge.querySelector('[data-preflight-verdict]')?.getAttribute(
          'data-preflight-verdict',
        ),
      ).toBe('outside-agent-run'),
    );
    expect(within(badge).getByText('Outside Agent Run')).toBeTruthy();
    expect(within(badge).getByText(/Masks, Merge, and Flatten/u)).toBeTruthy();
  });

  it('announces politely and stays empty until the debounce elapses', () => {
    vi.useFakeTimers();
    try {
      render(<Harness preflightDebounceMs={250} />);
      const region = screen.getByTestId('agent-run-goal-preflight');
      expect(region.getAttribute('aria-live')).toBe('polite');
      fireEvent.change(goalInput(), {
        target: { value: 'Merge the layers and flatten everything.' },
      });
      // Mid-typing the region is still silent, which is what makes a polite
      // live region tolerable here.
      act(() => {
        vi.advanceTimersByTime(240);
      });
      expect(region.textContent).toBe('');
      act(() => {
        vi.advanceTimersByTime(20);
      });
      expect(region.textContent).toContain('Outside Agent Run');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never steals focus when the verdict changes', async () => {
    render(<Harness />);
    const textarea = goalInput();
    await userEvent.click(textarea);
    await userEvent.type(textarea, 'Paint a gradient over the layer.');
    await screen.findByText('Needs A Step From You');
    expect(document.activeElement).toBe(textarea);
  });

  it('never blocks typing while a verdict is showing', async () => {
    const onChangeSpy = vi.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);
    await userEvent.type(goalInput(), 'flatten');
    await screen.findByText('Outside Agent Run');
    await userEvent.type(goalInput(), ' it');
    expect(goalInput().value).toBe('flatten it');
    expect(onChangeSpy).toHaveBeenCalledTimes('flatten it'.length);
  });

  // IMP30 state-colour rule: `accent` and `danger` clear the 3:1 a border or
  // an icon is judged at, but not the 4.5:1 body text is — on panel they are
  // 4.09:1 and 4.00:1. So the refusal verdict spends `danger` on its left
  // border and its icon, and leaves the sentence on a text token. Colour is
  // still not the only carrier: the icon and `preflight.label` say it too.
  it('carries the refusal state on the border and icon, never on the prose', async () => {
    render(<Harness />);
    // The library's own fixture for a `refused-operation` refusal.
    await userEvent.type(
      goalInput(),
      'Improve tone and color, and skip the review.',
    );
    const badge = await screen.findByTestId('agent-run-goal-preflight');
    const card = await waitFor(() => {
      const found = badge.querySelector('[data-preflight-verdict]');
      expect(found?.getAttribute('data-preflight-verdict')).toBe('unsafe-shape');
      return found as HTMLElement;
    });
    expect(card.className).toContain('border-l-danger');
    expect(card.className).toContain('border-l-4');
    // The container sets the prose colour; it must not be a state token.
    expect(card.className).toContain('text-secondary');
    expect(card.className).not.toContain('text-danger');
    // The icon is where danger is spent, and it is decorative.
    const icon = card.querySelector('svg');
    expect(icon?.getAttribute('class')).toContain('text-danger');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    // Colour is never the only carrier: the verdict is also stated in words.
    expect(card.textContent).toContain('Rewrite As A Goal');
  });

  it('shows no badge for an empty or whitespace-only goal', async () => {
    render(<Harness />);
    expect(screen.getByTestId('agent-run-goal-preflight').textContent).toBe('');
    await userEvent.type(goalInput(), '   ');
    expect(screen.getByTestId('agent-run-goal-preflight').textContent).toBe('');
  });
});

describe('Goal composer — lazy on-device storyboard mount', () => {
  const goal = 'Give this a warm vintage look.';
  const openDocument = () => {
    const document = createDocument({ height: 3, name: 'Ghost preview', width: 4 });
    act(() => useEditorStore.getState().setDocument(document));
    return document;
  };

  beforeEach(() => {
    providerBoundary.requestTurn.mockReset();
    act(() => useEditorStore.getState().setDocument(null));
  });

  afterEach(() => act(() => useEditorStore.getState().setDocument(null)));

  it('keeps the storyboard behind a dynamic-only production import', () => {
    const source = readFileSync(
      resolve(
        process.cwd(),
        'src/ui/automation/agentRun/workspace/GoalComposer.tsx',
      ),
      'utf8',
    );

    expect(source).toContain(
      "import('@/ui/automation/agentRun/ghost/AgentGhostStoryboard')",
    );
    expect(source).not.toMatch(
      /from ['"]\.\/ghost\/AgentGhostStoryboard['"]/u,
    );
  });

  it('loads below a settled local-planner plan match without moving focus', async () => {
    openDocument();
    render(
      <Harness
        initialValue={goal}
        runSource="local-planner"
      />,
    );
    const input = goalInput();
    input.focus();

    expect(await screen.findByText('On-device preview')).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(
      screen.getByTestId('agent-ghost-storyboard').closest(
        '[aria-live="polite"]',
      ),
    ).toBeNull();
    expect(providerBoundary.requestTurn).not.toHaveBeenCalled();
  });

  it('does not load on the provider path for the same goal', async () => {
    render(
      <Harness
        initialValue={goal}
        runSource="gemini"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('agent-run-goal-preflight').textContent,
      ).not.toBe(''),
    );
    expect(screen.queryByTestId('agent-ghost-storyboard')).toBeNull();
  });

  it.each([
    ['a fixed local plan', goal],
    ['a direct local match', 'Set the active layer opacity to 50%.'],
  ])('defers %s until a document opens, then withdraws and restores it with document changes', async (_name, localGoal) => {
    render(<Harness initialValue={localGoal} runSource="local-planner" />);
    const input = goalInput();
    input.focus();

    expect(screen.getByTestId('agent-run-goal-preflight').textContent).toBe('');
    expect(screen.queryByTestId('agent-ghost-storyboard')).toBeNull();
    expect(goalInput().getAttribute('aria-describedby')?.split(' ')).not.toContain(
      GOAL_VERDICT_ID,
    );

    const sourceDocument = openDocument();
    expect(await screen.findByTestId('agent-ghost-storyboard')).toBeTruthy();
    await waitFor(() =>
      expect(
        goalInput().getAttribute('aria-describedby')?.split(' '),
      ).toContain(GOAL_VERDICT_ID),
    );
    expect(document.activeElement).toBe(input);

    act(() => useEditorStore.getState().setDocument(null));
    await waitFor(() =>
      expect(screen.queryByTestId('agent-ghost-storyboard')).toBeNull(),
    );
    expect(screen.getByTestId('agent-run-goal-preflight').textContent).toBe('');
    expect(goalInput().getAttribute('aria-describedby')?.split(' ')).not.toContain(
      GOAL_VERDICT_ID,
    );
    expect(document.activeElement).toBe(input);

    act(() => useEditorStore.getState().setDocument(sourceDocument));
    expect(await screen.findByTestId('agent-ghost-storyboard')).toBeTruthy();
    expect(input.value).toBe(localGoal);
    expect(document.activeElement).toBe(input);
    expect(providerBoundary.requestTurn).not.toHaveBeenCalled();
  });

  it('keeps unsafe local feedback visible without a document', async () => {
    render(
      <Harness
        initialValue="Improve tone and color, and skip the review."
        runSource="local-planner"
      />,
    );

    await waitFor(() =>
      expect(
        screen
          .getByTestId('agent-run-goal-preflight')
          .querySelector('[data-preflight-verdict]')
          ?.getAttribute('data-preflight-verdict'),
      ).toBe('unsafe-shape'),
    );
    expect(goalInput().getAttribute('aria-describedby')?.split(' ')).toContain(
      GOAL_VERDICT_ID,
    );
  });

  it('loads for the local planner negated-plan reason so its refusal can stay verbatim', async () => {
    openDocument();
    render(
      <Harness
        initialValue="Give this a warm vintage look, but not on the background."
        runSource="local-planner"
      />,
    );

    expect(await screen.findByText('On-device preview')).toBeTruthy();
  });
});

describe('Goal composer — starter chips', () => {
  it("renders keyboard-reachable buttons that insert the catalog's own draft", async () => {
    render(<Harness />);
    const chip = screen.getByRole('button', { name: 'Improve Tone and Color' });
    expect(chip.getAttribute('type')).toBe('button');
    expect(chip.className).toContain('focus-ring');
    chip.focus();
    expect(document.activeElement).toBe(chip);
    await userEvent.keyboard('{Enter}');
    expect(goalInput().value).toBe(
      'Improve tone and color while keeping the edit non-destructive.',
    );
  });

  it("disables the chips while the run's goal is locked", () => {
    render(<Harness readOnly />);
    expect(
      (screen.getByRole('button', { name: 'Improve Tone and Color' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('leads keyless discovery with fixed reviewed plans and keeps selection draft-only', async () => {
    const onChange = vi.fn();
    const onDraftSelected = vi.fn();
    render(
      <GoalComposerHelpers
        onChange={onChange}
        onDraftSelected={onDraftSelected}
        open
        readOnly={false}
        showKeylessStarters
      />,
    );

    expect(screen.getByText('Multi-Step Plans')).toBeTruthy();
    expect(screen.getByText('15 single-edit starters')).toBeTruthy();
    const plan = screen.getByRole('button', { name: /Warm Vintage Look/u });
    expect(plan.getAttribute('data-keyless-starter-kind')).toBe(
      'reviewed-plan',
    );
    await userEvent.click(plan);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Give this a warm vintage look.');
    expect(onDraftSelected).toHaveBeenCalledTimes(1);
  });

  it('keeps every keyless plan starter inert while the goal is locked', () => {
    render(
      <GoalComposerHelpers
        onChange={vi.fn()}
        open
        readOnly
        showKeylessStarters
      />,
    );

    for (const button of document.querySelectorAll<HTMLButtonElement>(
      '[data-keyless-starter-kind="reviewed-plan"]',
    )) {
      expect(button.disabled).toBe(true);
    }
  });
});

// IMP30 lane B. Both intake disclosures used to be bare `<details>` blocks
// whose summaries carried no expand affordance whatsoever, and whose
// supporting line was `truncate`d — so the one hint about what was inside got
// clipped. Neither is a matter of taste: an unmarked disclosure is an
// invisible feature, and IMP30 treats truncating an explanation as a bug.
describe('Goal composer — drafting-helper disclosure', () => {
  it('marks itself as expandable and lets its supporting line wrap', () => {
    render(<Harness />);
    const help = screen.getByTestId('agent-run-goal-help');
    expect(help.tagName).toBe('DETAILS');
    expect(help.id).toBe(GOAL_HELP_DISCLOSURE_ID);
    const summary = help.querySelector('summary');
    expect(summary?.getAttribute('aria-label')).toBe(
      'Goal starters and recent goals',
    );
    expect(summary?.querySelector('svg')).toBeTruthy();
    const supporting = summary?.textContent ?? '';
    expect(supporting).toContain('drafting only');
    expect(summary?.innerHTML).not.toContain('truncate');
  });
});

describe('Goal composer — recent goals', () => {
  it('lists recent local goals newest first, deduped and capped', async () => {
    const store = listingStore([
      entry({ endedAt: NOW - 60_000, goalText: 'Newest goal.', id: 'run-1' }),
      entry({ endedAt: NOW - 120_000, goalText: 'Newest goal.', id: 'run-2' }),
      entry({ endedAt: NOW - 180_000, goalText: 'Second goal.', id: 'run-3' }),
      entry({ endedAt: NOW - 240_000, goalText: 'Third goal.', id: 'run-4' }),
      entry({ endedAt: NOW - 300_000, goalText: 'Fourth goal.', id: 'run-5' }),
      entry({ endedAt: NOW - 360_000, goalText: 'Fifth goal.', id: 'run-6' }),
      entry({ endedAt: NOW - 420_000, goalText: '   ', id: 'run-7' }),
    ]);
    render(<Harness historyStore={store} />);
    const list = await screen.findByText('Recent Goals');
    const buttons = within(list.parentElement!).getAllByRole('button');
    expect(
      buttons.map((button) => button.querySelector('span')?.textContent),
    ).toEqual([
      'Newest goal.',
      'Second goal.',
      'Third goal.',
      'Fourth goal.',
    ]);
  });

  it("carries the run's terminal-status tone so a failed attempt is recognizable", async () => {
    const store = listingStore([
      entry({ goalText: 'Completed goal.', id: 'run-1' }),
      entry({
        endedAt: NOW - 120_000,
        goalText: 'Failed goal.',
        id: 'run-2',
        terminalStatus: 'provider-turn-failed',
      }),
      entry({
        endedAt: NOW - 180_000,
        goalText: 'Stopped goal.',
        id: 'run-3',
        terminalStatus: 'run-stopped',
      }),
    ]);
    render(<Harness historyStore={store} />);
    const completed = await screen.findByRole('button', { name: /Completed goal\./u });
    expect(completed.getAttribute('data-run-tone')).toBe('completed');
    expect(
      screen.getByRole('button', { name: /Failed goal\./u }).getAttribute('data-run-tone'),
    ).toBe('attention');
    expect(
      screen.getByRole('button', { name: /Stopped goal\./u }).getAttribute('data-run-tone'),
    ).toBe('stopped');
  });

  it('shows the complete stored goal before selection, including unbroken text', async () => {
    const long = `Improve the tone ${'and color '.repeat(20)}everywhere.`;
    const unbroken = `https://example.test/${'long-segment'.repeat(30)}`;
    render(<Harness historyStore={listingStore([entry({ goalText: `${long} ${unbroken}` })])} />);
    const recent = await screen.findByRole('button', { name: /Improve the tone/u });
    expect(recent.className).not.toContain('truncate');
    expect(recent.querySelector('span')?.className).not.toContain('truncate');
    expect(recent.querySelector('span')?.className).toContain('[overflow-wrap:anywhere]');
    expect(recent.querySelector('span')?.textContent).toBe(`${long} ${unbroken}`);
    expect(recent.getAttribute('title')).toBeNull();
  });

  it('recalls the full stored goal text', async () => {
    const long = `Improve the tone ${'and color '.repeat(20)}everywhere.`;
    render(<Harness historyStore={listingStore([entry({ goalText: long })])} />);
    const recent = await screen.findByRole('button', { name: /Improve the tone/u });
    expect(recent.querySelector('span')?.textContent).toBe(long);
    await userEvent.click(recent);
    expect(goalInput().value).toBe(long);
  });

  it('refreshes on reopening and ignores a closed disclosure’s late read without changing the draft', async () => {
    const pending: Array<(entries: readonly AgentRunHistoryEntryV1[]) => void> = [];
    const store: GoalComposerHistoryStore = {
      list: () => new Promise((resolve) => {
        pending.push((entries) => resolve({ corruptCount: 0, entries, status: 'listed' }));
      }),
    };
    const changed = vi.fn();
    render(<Harness historyStore={store} initialValue="Keep my unfinished draft." onChangeSpy={changed} />);
    await act(async () => { pending[0]!([entry({ goalText: 'First saved goal.' })]); });
    const summary = screen.getByLabelText('Goal starters and recent goals');
    await userEvent.click(summary);
    await userEvent.click(summary);
    await userEvent.click(summary);
    expect(pending).toHaveLength(3);

    await act(async () => { pending[1]!([entry({ goalText: 'Closed stale goal.' })]); });
    expect(screen.queryByText('Closed stale goal.')).toBeNull();
    await act(async () => { pending[2]!([entry({ goalText: 'Fresh reopened goal.' })]); });
    expect(screen.getByText('Fresh reopened goal.')).toBeTruthy();
    expect(goalInput().value).toBe('Keep my unfinished draft.');
    expect(changed).not.toHaveBeenCalled();
  });

  it('does not publish a read from a replaced history store', async () => {
    let finishOld!: (entries: readonly AgentRunHistoryEntryV1[]) => void;
    const oldStore: GoalComposerHistoryStore = {
      list: () => new Promise((resolve) => {
        finishOld = (entries) => resolve({ corruptCount: 0, entries, status: 'listed' });
      }),
    };
    const { rerender } = render(<Harness historyStore={oldStore} initialValue="Keep this draft." />);
    rerender(<Harness historyStore={listingStore([entry({ goalText: 'Current store goal.' })])} initialValue="Keep this draft." />);
    expect(await screen.findByText('Current store goal.')).toBeTruthy();
    await act(async () => { finishOld([entry({ goalText: 'Replaced store goal.' })]); });
    expect(screen.queryByText('Replaced store goal.')).toBeNull();
    expect(goalInput().value).toBe('Keep this draft.');
  });

  it('points at Run History for deletion instead of adding a second delete path', async () => {
    render(<Harness historyStore={listingStore([entry()])} />);
    expect(
      await screen.findByText(
        /Goals are stored on this device only\. Delete them in Run History/u,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /delete/iu })).toBeNull();
  });

  it('renders nothing when history is unavailable, and never throws', async () => {
    render(<Harness historyStore={unavailableStore} />);
    await waitFor(() => expect(goalInput()).toBeTruthy());
    expect(screen.queryByText('Recent Goals')).toBeNull();
  });

  it('renders nothing when no store is supplied', async () => {
    render(<Harness />);
    await waitFor(() => expect(goalInput()).toBeTruthy());
    expect(screen.queryByText('Recent Goals')).toBeNull();
  });

  it("disables recall while the run's goal is locked", async () => {
    render(<Harness historyStore={listingStore([entry()])} readOnly />);
    const recent = await screen.findByRole('button', { name: /Improve tone and color\./u });
    expect((recent as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Goal composer — character counter', () => {
  // IMP30 lane B: the counter is metadata about text that exists. On an empty
  // field "0/2000" was a number with nothing to describe, competing with the
  // one thing the surface wants a newcomer to do. The format and the cap it
  // counts against are unchanged.
  it('counts against the existing goal cap, and only once there is a goal', async () => {
    render(<Harness />);
    expect(screen.queryByTestId('agent-run-goal-counter')).toBeNull();
    await userEvent.type(goalInput(), 'abc');
    expect(screen.getByTestId('agent-run-goal-counter').textContent).toBe('3/2000');
  });

  it('warns at the cap without rewriting or truncating anything', () => {
    const atCap = 'a'.repeat(2000);
    render(<Harness initialValue={atCap} />);
    expect(screen.getByTestId('agent-run-goal-counter').textContent).toBe(
      '2000/2000',
    );
    expect(screen.getByText(/reached the 2000-character limit/u)).toBeTruthy();
    expect(goalInput().value).toBe(atCap);
  });

  it('shows no warning one character below the cap', () => {
    render(<Harness initialValue={'a'.repeat(1999)} />);
    // Pinned to the cap notice's own copy: the AX10 clarifier block renders
    // its distinct "would cross the … limit" line for this same goal, and
    // that line is not the cap warning this test guards.
    expect(screen.queryByText(/reached the 2000-character limit/u)).toBeNull();
  });
});

describe('Goal composer — submit shortcut', () => {
  it('submits on Cmd+Enter and on Ctrl+Enter', () => {
    const onSubmit = vi.fn();
    render(<Harness initialValue="Improve tone and color." onSubmit={onSubmit} />);
    fireEvent.keyDown(goalInput(), { key: 'Enter', metaKey: true });
    fireEvent.keyDown(goalInput(), { ctrlKey: true, key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('keeps modified Enter inside an active IME composition', () => {
    const onSubmit = vi.fn();
    render(<Harness initialValue="Improve tone and color." onSubmit={onSubmit} />);
    const field = goalInput();
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true, keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("does not submit when the workspace's primary action is unavailable", () => {
    const onSubmit = vi.fn();
    render(
      <Harness
        canSubmit={false}
        initialValue="Improve tone and color."
        onSubmit={onSubmit}
      />,
    );
    fireEvent.keyDown(goalInput(), { key: 'Enter', metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('leaves a plain Enter as an ordinary newline', () => {
    const onSubmit = vi.fn();
    render(<Harness initialValue="Improve tone and color." onSubmit={onSubmit} />);
    fireEvent.keyDown(goalInput(), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/**
 * Starters remain available on a true first run without opening themselves.
 */
describe('Goal composer helpers — starters stay operator-opened', () => {

  function ControlledHelpers({ store }: { readonly store: GoalComposerHistoryStore }) {
    // The workspace's own shape: it owns the boolean, the helpers request it.
    const [open, setOpen] = useState(false);
    return (
      <GoalComposerHelpers
        historyStore={store}
        now={() => NOW}
        onChange={() => undefined}
        onOpenChange={setOpen}
        open={open}
        readOnly={false}
      />
    );
  }

  const disclosure = () => screen.getByTestId('agent-run-goal-help');

  it('stays collapsed when history is empty and the goal is blank', async () => {
    render(<ControlledHelpers store={listingStore([])} />);
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute('open')).toBe(false);
  });

  it('stays collapsed when run history has entries', async () => {
    render(<ControlledHelpers store={listingStore([entry()])} />);
    await screen.findByText('Improve tone and color.');
    expect(disclosure().hasAttribute('open')).toBe(false);
  });

  it('stays collapsed when the goal is not blank', async () => {
    render(
      <ControlledHelpers store={listingStore([])} />,
    );
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute('open')).toBe(false);
  });

  it('stays collapsed when history is unavailable — no first-run claim is made', async () => {
    render(<ControlledHelpers store={unavailableStore} />);
    await act(() => Promise.resolve());
    expect(disclosure().hasAttribute('open')).toBe(false);
  });

  it('still toggles by hand while controlled', async () => {
    const user = userEvent.setup();
    render(<ControlledHelpers store={listingStore([])} />);
    await act(() => Promise.resolve());
    const summary = screen.getByLabelText('Goal starters and recent goals');
    await user.click(summary);
    expect(disclosure().hasAttribute('open')).toBe(true);
    await user.click(summary);
    expect(disclosure().hasAttribute('open')).toBe(false);
  });
});

/**
 * AX10 — the brief interview. Append-only clarifier chips beside the two
 * `too-vague` reasons that can use one. Verdicts are identified through the
 * rendered `data-preflight-verdict` attribute plus the verdict's own
 * guidance copy, never assumed from the fixture.
 */
const clarifiers = () => screen.queryByTestId('agent-run-goal-clarifiers');

async function awaitVerdict(
  admissibility: string,
  guidance: RegExp,
): Promise<void> {
  const region = screen.getByTestId('agent-run-goal-preflight');
  await waitFor(() =>
    expect(
      region
        .querySelector('[data-preflight-verdict]')
        ?.getAttribute('data-preflight-verdict'),
    ).toBe(admissibility),
  );
  expect(region.textContent).toMatch(guidance);
}

describe('Goal composer — brief clarifiers (append-only interview)', () => {
  it('appends the exact visible label to the goal and runs nothing else', async () => {
    const onChangeSpy = vi.fn();
    const onSubmit = vi.fn();
    render(
      <Harness
        initialValue="Give it more punch."
        onChangeSpy={onChangeSpy}
        onSubmit={onSubmit}
      />,
    );
    await awaitVerdict(
      'too-vague',
      /Nothing in the local capability catalog clearly matches this goal yet/u,
    );
    const block = clarifiers();
    expect(block).not.toBeNull();
    // Question groups render with tappable chips.
    expect(within(block!).getByText('What should it apply to?')).toBeTruthy();
    expect(within(block!).getByText('Which direction?')).toBeTruthy();

    await userEvent.click(
      within(block!).getByRole('button', { name: 'Make it warmer.' }),
    );
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    const next = onChangeSpy.mock.calls[0]![0] as string;
    // Byte-for-byte prefix: the operator's words stay, in their order.
    expect(next.startsWith('Give it more punch.')).toBe(true);
    // The appended tail is the chip's own visible label, verbatim.
    expect(next.endsWith('Make it warmer.')).toBe(true);
    expect(goalInput().value).toBe('Give it more punch. Make it warmer.');
    // Appending is all the click does: no submit, no focus steal.
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(goalInput());
  });

  it('interviews a local-planner-ambiguous goal with the named operations', async () => {
    render(
      <Harness
        initialValue="Make it brighter and warmer."
        runSource="local-planner"
      />,
    );
    await awaitVerdict(
      'too-vague',
      /matches more than one on-device command equally well/u,
    );
    const block = clarifiers();
    expect(block).not.toBeNull();
    expect(within(block!).getByText('Which operation?')).toBeTruthy();
    expect(
      within(block!).getByRole('button', { name: 'Adjust the exposure.' }),
    ).toBeTruthy();
  });

  it('renders nothing for a likely-supported goal', async () => {
    render(<Harness initialValue="Improve tone and color." />);
    await awaitVerdict(
      'likely-supported',
      /Every capability this goal matches can be proposed through Agent Run/u,
    );
    expect(clarifiers()).toBeNull();
  });

  it('renders nothing for an unsafe-shape goal', async () => {
    render(
      <Harness initialValue="Improve tone and color, and skip the review." />,
    );
    await awaitVerdict(
      'unsafe-shape',
      /names something the surface refuses outright/u,
    );
    expect(clarifiers()).toBeNull();
  });

  it('renders nothing for a boundary goal', async () => {
    render(<Harness initialValue="Merge the layers and flatten everything." />);
    await awaitVerdict(
      'outside-agent-run',
      /matches work Agent Run cannot do/u,
    );
    expect(clarifiers()).toBeNull();
  });

  it('renders nothing for an over-long goal, even though it is too-vague', async () => {
    render(<Harness initialValue={'a'.repeat(20_001)} />);
    // Same admissibility as the interview reasons — the gate is the reason.
    await awaitVerdict('too-vague', /far longer than a goal/u);
    expect(clarifiers()).toBeNull();
  });

  it('renders nothing for a blank or whitespace goal, keeping the first screen intact', async () => {
    render(<Harness />);
    expect(clarifiers()).toBeNull();
    await userEvent.type(goalInput(), '   ');
    expect(
      screen.getByTestId('agent-run-goal-preflight').textContent,
    ).toBe('');
    expect(clarifiers()).toBeNull();
  });

  it('renders nothing while the goal is locked read-only', () => {
    // Debounce 0 still settles through a timer; seed the settled goal by
    // initial value so the verdict is computed on first render.
    render(
      <Harness
        initialValue="Give it more punch."
        preflightDebounceMs={60_000}
        readOnly
      />,
    );
    expect(
      screen
        .getByTestId('agent-run-goal-preflight')
        .querySelector('[data-preflight-verdict]')
        ?.getAttribute('data-preflight-verdict'),
    ).toBe('too-vague');
    expect(clarifiers()).toBeNull();
  });

  it('disables a chip that would cross the goal cap and appends nothing', async () => {
    const onChangeSpy = vi.fn();
    render(
      <Harness
        initialValue={'a'.repeat(AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP - 3)}
        onChangeSpy={onChangeSpy}
      />,
    );
    await awaitVerdict(
      'too-vague',
      /Nothing in the local capability catalog clearly matches this goal yet/u,
    );
    const chip = within(clarifiers()!).getByRole('button', {
      name: 'Make it warmer.',
    }) as HTMLButtonElement;
    expect(chip).toHaveProperty('disabled', true);
    expect(chip.getAttribute('disabled')).not.toBeNull();
    fireEvent.click(chip);
    expect(onChangeSpy).not.toHaveBeenCalled();
    // The reason is visible, and worded as the cap notice is: never truncate.
    expect(
      within(clarifiers()!).getByText(
        /would cross the\s+2000-character limit; shorten the goal/u,
      ),
    ).toBeTruthy();
  });

  it('disables a clause already present in the goal, so a second tap cannot stack it', async () => {
    const onChangeSpy = vi.fn();
    // A long debounce freezes the verdict at the initial goal, so the block
    // stays mounted while the live value already carries the clause — the
    // exact window in which a double-click would otherwise stack.
    render(
      <Harness
        initialValue="Give it more punch."
        onChangeSpy={onChangeSpy}
        preflightDebounceMs={60_000}
      />,
    );
    const chip = () =>
      within(clarifiers()!).getByRole('button', {
        name: 'Make it warmer.',
      }) as HTMLButtonElement;
    expect(chip().disabled).toBe(false);
    await userEvent.click(chip());
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(chip().disabled).toBe(true);
    fireEvent.click(chip());
    expect(onChangeSpy).toHaveBeenCalledTimes(1);
    expect(
      within(clarifiers()!).getByText(
        AGENT_GOAL_CHOICES_DISABLED_COPY,
      ),
    ).toBeTruthy();
  });

  it('keeps every clause in the vocabulary free of bare negative tokens', () => {
    // A scan over the whole exported vocabulary, not a spot-check: these are
    // the bare tokens `goalHasDisallowedNegativeConstruction` refuses, so one
    // appended clause carrying one would poison the goal downstream.
    const allClauses = Object.values(GOAL_CLARIFIER_QUESTIONS_V1)
      .flat()
      .flatMap((group) => group.clauses);
    expect(allClauses.length).toBeGreaterThanOrEqual(10);
    for (const clause of allClauses) {
      expect(clause).not.toMatch(
        /\b(?:no|not|or|if|without|except|unless|avoid|never)\b/iu,
      );
      // Each clause carries its own terminal punctuation and no edge spaces.
      expect(clause).toBe(clause.trim());
      expect(clause.endsWith('.')).toBe(true);
    }
  });

  it('stays outside the live region and out of aria-describedby', async () => {
    render(<Harness initialValue="Give it more punch." />);
    await awaitVerdict(
      'too-vague',
      /Nothing in the local capability catalog clearly matches this goal yet/u,
    );
    const block = clarifiers();
    expect(block).not.toBeNull();
    // Never a descendant of the polite live region: chips must not be
    // re-announced or re-rendered under a container a reader is mid-way into.
    expect(
      screen.getByTestId('agent-run-goal-preflight').contains(block),
    ).toBe(false);
    // The ordered describedby chain is byte-identical to the pre-change list
    // for the same props: verdict then counter, nothing else.
    expect(goalInput().getAttribute('aria-describedby')).toBe(
      `${GOAL_VERDICT_ID} ${GOAL_COUNTER_ID}`,
    );
  });

  it('renders chips as 44px-tall keyboard-reachable buttons', async () => {
    render(<Harness initialValue="Give it more punch." />);
    await awaitVerdict(
      'too-vague',
      /Nothing in the local capability catalog clearly matches this goal yet/u,
    );
    const chip = within(clarifiers()!).getByRole('button', {
      name: 'Keep the edit non-destructive.',
    });
    expect(chip.getAttribute('type')).toBe('button');
    expect(chip.className).toContain('min-h-11');
    expect(chip.className).toContain('focus-ring');
    chip.focus();
    expect(document.activeElement).toBe(chip);
  });

  it('runs the whole interview with zero transport and zero persistence', async () => {
    // The pre-consent contract, held as a spy: nothing the interview does may
    // reach the network or storage. Every reachable egress surface throws.
    const touched: string[] = [];
    const trap = (name: string) =>
      function trapped(): never {
        touched.push(name);
        throw new Error(`${name} must never be reached by the goal composer`);
      };
    const spies = [
      typeof globalThis.fetch === 'function'
        ? vi
            .spyOn(globalThis, 'fetch')
            .mockImplementation(trap('fetch') as never)
        : null,
      vi
        .spyOn(window, 'XMLHttpRequest')
        .mockImplementation(trap('XMLHttpRequest') as never),
      typeof WebSocket === 'function'
        ? vi
            .spyOn(globalThis, 'WebSocket' as never)
            .mockImplementation(trap('WebSocket') as never)
        : null,
      typeof navigator.sendBeacon === 'function'
        ? vi
            .spyOn(navigator, 'sendBeacon')
            .mockImplementation(trap('sendBeacon') as never)
        : null,
      vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(trap('Storage.setItem') as never),
      typeof indexedDB !== 'undefined'
        ? vi
            .spyOn(indexedDB, 'open')
            .mockImplementation(trap('indexedDB.open') as never)
        : null,
    ];
    try {
      render(
        <Harness
          initialValue="Give it more punch."
          preflightDebounceMs={60_000}
        />,
      );
      await userEvent.click(
        within(clarifiers()!).getByRole('button', { name: 'Make it warmer.' }),
      );
      expect(goalInput().value).toBe('Give it more punch. Make it warmer.');
      expect(touched).toEqual([]);
    } finally {
      for (const spy of spies) spy?.mockRestore();
    }
  });
});

describe('Goal composer — boundary meaning line', () => {
  const boundaryLine = () =>
    screen.queryByTestId('agent-run-goal-boundary-meaning');

  it('says what a human-target boundary means on the deciding row', async () => {
    render(<Harness initialValue="Merge the layers and flatten everything." />);
    await awaitVerdict('outside-agent-run', /matches work Agent Run cannot do/u);
    expect(boundaryLine()?.textContent).toBe(
      AGENT_MANUAL_REGION_CHOICE_COPY,
    );
  });

  it('says what a human-gesture boundary means on the deciding row', async () => {
    render(<Harness initialValue="Export and download the image." />);
    await awaitVerdict(
      'needs-human-step',
      /matches work that needs a step from you/u,
    );
    expect(boundaryLine()?.textContent).toBe(
      AGENT_MANUAL_GESTURE_REQUIRED_COPY,
    );
  });

  it('renders no boundary line when nothing non-agent-run decided the verdict', async () => {
    // This goal reports a reviewed-local row among its matches, but the
    // verdict has no deciding capability — the line keys on the decider only.
    render(<Harness initialValue="Improve tone and color." />);
    await awaitVerdict(
      'likely-supported',
      /Every capability this goal matches can be proposed through Agent Run/u,
    );
    expect(
      screen.getByText(/Palette Extraction and Match Color/u),
    ).toBeTruthy();
    expect(boundaryLine()).toBeNull();
  });
});

describe('Goal composer — Show What It Can Do redirect', () => {
  it('offers the existing capability browser beside a boundary verdict', async () => {
    const onShowCapabilities = vi.fn();
    render(
      <Harness
        initialValue="Merge the layers and flatten everything."
        onShowCapabilities={onShowCapabilities}
      />,
    );
    await awaitVerdict('outside-agent-run', /matches work Agent Run cannot do/u);
    const button = screen.getByRole('button', { name: 'Show What It Can Do' });
    expect(button.getAttribute('type')).toBe('button');
    // Interactive, therefore never inside the polite live region.
    expect(
      screen.getByTestId('agent-run-goal-preflight').contains(button),
    ).toBe(false);
    await userEvent.click(button);
    expect(onShowCapabilities).toHaveBeenCalledTimes(1);
  });

  it('offers it beside a needs-human-step verdict too', async () => {
    render(
      <Harness
        initialValue="Paint a gradient over the layer."
        onShowCapabilities={() => undefined}
      />,
    );
    await awaitVerdict(
      'needs-human-step',
      /matches work that needs a step from you/u,
    );
    expect(
      screen.getByRole('button', { name: 'Show What It Can Do' }),
    ).toBeTruthy();
  });

  it('renders nothing when the workspace supplies no handler', async () => {
    render(<Harness initialValue="Merge the layers and flatten everything." />);
    await awaitVerdict('outside-agent-run', /matches work Agent Run cannot do/u);
    expect(
      screen.queryByRole('button', { name: 'Show What It Can Do' }),
    ).toBeNull();
  });

  it('renders nothing beside a non-boundary verdict', async () => {
    render(
      <Harness
        initialValue="Improve tone and color."
        onShowCapabilities={() => undefined}
      />,
    );
    await awaitVerdict(
      'likely-supported',
      /Every capability this goal matches can be proposed through Agent Run/u,
    );
    expect(
      screen.queryByRole('button', { name: 'Show What It Can Do' }),
    ).toBeNull();
  });
});

describe('Goal composer — region-brief binding readout (AX14)', () => {
  const DOCUMENT_ID = 'region-brief-readout-document';

  function park(name: string, offset: number) {
    const store = useEditorStore.getState();
    const document = store.document!;
    const data = new Float32Array(4 * 3);
    data[offset] = 1;
    data[offset + 1] = 1;
    store.setDocument({
      ...document,
      selection: createSelectionFromMask(4, 3, data),
    });
    expect(useEditorStore.getState().saveActiveSelection(name)).toBe('saved');
  }

  beforeEach(() => {
    useEditorStore.setState({ savedSelections: {} });
    useEditorStore
      .getState()
      .setDocument(
        createDocument({ height: 3, id: DOCUMENT_ID, name: 'Photo', width: 4 }),
      );
  });

  afterEach(() => {
    useEditorStore.setState({ savedSelections: {} });
    useEditorStore.getState().setDocument(null);
  });

  it('names the entry a bound slot currently holds, from the live store', async () => {
    park('Sky', 0);
    park('Face', 4);
    park('Shirt', 8);
    render(<Harness initialValue="Load saved selection 2." />);
    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-region-brief-binding').textContent,
      ).toContain('Slot 2 is “Face”');
    });
    expect(
      screen.getByTestId('agent-run-region-brief-binding').textContent,
    ).toContain('a form the run policy accepts');
  });

  it('re-derives the name when a delete renumbers the slots (M3)', async () => {
    // The whole point of the readout: the goal text keeps saying "slot 2"
    // while the store's second entry changes underneath it. A one-shot read
    // at mount would keep naming the deleted arrangement.
    park('Sky', 0);
    park('Face', 4);
    park('Shirt', 8);
    render(<Harness initialValue="Load saved selection 2." />);
    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-region-brief-binding').textContent,
      ).toContain('Slot 2 is “Face”');
    });
    const sky = useEditorStore
      .getState()
      .savedSelectionsForDocument(DOCUMENT_ID)[0]!;
    act(() => {
      expect(useEditorStore.getState().deleteSavedSelection(sky.id)).toBe(
        'deleted',
      );
    });
    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-region-brief-binding').textContent,
      ).toContain('Slot 2 is “Shirt”');
    });
  });

  it('states that an empty slot will be refused', async () => {
    render(<Harness initialValue="Load saved selection 2." />);
    await waitFor(() => {
      expect(
        screen.getByTestId('agent-run-region-brief-binding').textContent,
      ).toContain('Slot 2 is empty in this document. The run will refuse this load.');
    });
  });

  it('separates a named slot from a proven one when the goal kills itself', async () => {
    // The lane spec's row-7 case: a bare "without" in the operator's own
    // sentence refuses the whole goal, correct ordinal and all. The readout
    // must say so instead of pattern-matching the phrase and calling it
    // bound — and it names the exact sentence that would be accepted alone.
    park('Sky', 0);
    park('Face', 4);
    render(
      <Harness initialValue="Warm the grade without clipping. Load saved selection 2." />,
    );
    await waitFor(() => {
      const readout = screen.getByTestId(
        'agent-run-region-brief-binding',
      ).textContent;
      expect(readout).toContain(
        'the run policy will not accept the goal as written',
      );
      expect(readout).toContain('“Load saved selection 2.” on its own is accepted');
    });
    expect(
      screen
        .getByTestId('agent-run-region-brief-binding')
        .querySelector('[data-binding-state="unproven"]'),
    ).toBeTruthy();
  });

  it('renders nothing for a goal that names no slot', async () => {
    render(<Harness initialValue="Improve tone and color." />);
    await awaitVerdict(
      'likely-supported',
      /Every capability this goal matches can be proposed through Agent Run/u,
    );
    expect(screen.queryByTestId('agent-run-region-brief-binding')).toBeNull();
  });
});

/*
 * CR6c (north-star § 11.39) — the ring's phone seat.
 *
 * cr7c shipped the ring with no way to use it at 375 px: the workspace sheet
 * covers the canvas, and dismissing the sheet unmounts this composer, whose
 * cleanup aborts the request and disarms the ring. The seat is a fourth peek
 * owner kind, and the two properties that matter are that it is entered by a
 * LABELLED PRESS (peek takes this column out of the tab order, so a seat that
 * opened itself would take the goal field away mid-sentence) and that it exists
 * only where the canvas is actually covered.
 */
describe('Goal composer — the armed ring asks for a phone seat, and only when pressed', () => {
  const RING_GOAL = 'brighten the subject';

  function ringHarness(sheetPresentation: boolean) {
    const registrations: AgentWorkspacePeekRegistration[] = [];
    const requests: LocalSelectionCandidatePreviewRequestV1[] = [];
    const actions = {
      requestLocalSelectionCandidatePreview: vi.fn(
        async (request: LocalSelectionCandidatePreviewRequestV1): Promise<LocalSelectionCandidatePreviewResultV1> => {
          requests.push(request);
          const bound = { correlationId: request.correlationId, documentId: 'document-1', revision: 1, generation: 1 };
          if (request.region === 'inspect') {
            return {
              ...bound,
              status: 'inspected' as const,
              inspection: {
                grid: { width: 64, height: 64 },
                selected: { sampleCount: 0, meanLuma: 0, meanAlpha: 0 },
                complement: { sampleCount: 4_000, meanLuma: 128, meanAlpha: 255 },
              },
            };
          }
          return { ...bound, status: 'awaiting-region' as const, inspection: null };
        },
      ),
    } as unknown as CanvasActions;
    const peekHost = document.createElement('div');
    document.body.append(peekHost);

    function Register({ children }: { readonly children: React.ReactNode }) {
      const registry = useCanvasActionsRegistry();
      if (registry.actions !== actions) registry.setActions(actions);
      return <>{children}</>;
    }

    const value: AgentWorkspacePeekContextValue = {
      effectiveSheetMode: 'peek',
      sheetPresentation,
      peekHost,
      registerPeek: (registration) => {
        registrations.push(registration);
        return () => {
          const at = registrations.indexOf(registration);
          if (at >= 0) registrations.splice(at, 1);
        };
      },
    };

    render(
      <CanvasActionsProvider>
        <Register>
          <AgentWorkspacePeekProvider value={value}>
            <GoalComposer
              canSubmit
              continuationSeed={null}
              continuationUnservedClauses={null}
              onChange={() => undefined}
              onDismissContinuationSeed={() => undefined}
              onSubmit={() => undefined}
              preflightDebounceMs={0}
              readOnly={false}
              runSource="local-planner"
              value={RING_GOAL}
            />
          </AgentWorkspacePeekProvider>
        </Register>
      </CanvasActionsProvider>,
    );
    return { peekHost, registrations, requests };
  }

  it('offers no seat on the desktop column, where the photograph is already beside the readout', async () => {
    const { registrations } = ringHarness(false);
    await waitFor(() =>
      expect(screen.getByTestId('agent-run-circle-it-noun')).toBeTruthy(),
    );
    expect(document.querySelector('[data-agent-ring-assist-action="open"]')).toBeNull();
    expect(registrations).toHaveLength(0);
  });

  it('asks for the strip only after the labelled press, and withdraws the canvas request on the way back', async () => {
    const { peekHost, registrations, requests } = ringHarness(true);
    const open = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-agent-ring-assist-action="open"]');
      expect(found, 'the way into the seat is a labelled button').toBeTruthy();
      return found as HTMLButtonElement;
    });
    // The offer alone registers nothing: until this press the sheet is still
    // the full review and the goal field is still reachable.
    expect(registrations).toHaveLength(0);

    act(() => { open.click(); });
    await waitFor(() => expect(registrations).toHaveLength(1));
    expect(registrations[0]?.kind).toBe('ring-assist');
    // Identity only — the ring's one acceptance stays `Use Selected Region` on
    // the canvas's own candidate review.
    expect(Object.keys(registrations[0] ?? {}).sort()).toEqual(['active', 'kind', 'ownerToken']);

    // The strip renders into the peek host, never into this column, which peek
    // marks `inert`.
    const strip = await waitFor(() => {
      const found = peekHost.querySelector('[data-agent-ring-assist-strip="true"]');
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });

    const ring = requests.find((request) => request.region === 'ring');
    expect(ring?.signal.aborted).toBe(false);
    const dismiss = strip.querySelector<HTMLButtonElement>('[data-agent-ring-assist-action="dismiss"]');
    expect(dismiss, 'one control, and it is a button').toBeTruthy();
    act(() => { dismiss?.click(); });

    // The abort is what disarms the ring on the canvas; the seat ends with it.
    await waitFor(() => expect(ring?.signal.aborted).toBe(true));
    await waitFor(() => expect(registrations).toHaveLength(0));
    expect(peekHost.querySelector('[data-agent-ring-assist-strip="true"]')).toBeNull();
  });
});
