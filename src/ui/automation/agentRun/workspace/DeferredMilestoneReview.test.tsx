// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { createBlankDocument } from '@/model/Document';
import { DeferredMilestoneReview } from './DeferredMilestoneReview';
import { AGENT_MILESTONE_UNDO_RECOMMENDED_COPY } from './copy';
import { EMPTY_RESULT_DIFF, type DeferredMilestoneResult } from './types';

afterEach(() => { vi.restoreAllMocks(); cleanup(); });

function evaluation(
  verdict: AgentOutcomeEvaluationV1['verdict'],
): AgentOutcomeEvaluationV1 {
  return Object.freeze({
    version: AGENT_OUTCOME_EVALUATION_V1,
    verdict,
    perAssertion: Object.freeze([]),
    copyCode:
      verdict === 'pass'
        ? ('outcome-pass' as const)
        : verdict === 'fail'
          ? ('outcome-fail' as const)
          : ('outcome-unverifiable' as const),
  });
}

function card(
  key: string,
  verdict: AgentOutcomeEvaluationV1 | null,
): DeferredMilestoneResult {
  return Object.freeze({
    key,
    turn: 2,
    title: 'Change Layer Properties',
    beforeDataUrl: null,
    afterDataUrl: null,
    diff: EMPTY_RESULT_DIFF,
    verdict,
    document: createBlankDocument(64, 64),
    revisionAfter: 3,
    command: Object.freeze({}),
  });
}

function renderReview(results: readonly DeferredMilestoneResult[]) {
  render(
    <DeferredMilestoneReview
      onKeep={() => undefined}
      onUndo={() => undefined}
      results={results}
    />,
  );
  return screen.getByRole('region', { name: 'Milestone review' });
}

describe('DeferredMilestoneReview fail-verdict advice', () => {
  // IMP35 (slate 3.2, copy-only form): the recommendation is words, in
  // text-secondary, and nothing else changes.
  it('states in words that Undo is the recommended answer on a fail card', () => {
    const region = renderReview([card('fail-card', evaluation('fail'))]);
    const advice = within(region).getByTestId(
      'agent-run-milestone-fail-advice',
    );
    expect(advice.textContent).toBe(
      AGENT_MILESTONE_UNDO_RECOMMENDED_COPY,
    );
    expect(advice.className).toContain('text-secondary');
  });

  it('shows no advice line on a pass, unverifiable, or verdict-free card', () => {
    const region = renderReview([
      card('pass-card', evaluation('pass')),
      card('unverifiable-card', evaluation('unverifiable')),
      card('no-verdict-card', null),
    ]);
    expect(
      within(region).queryByTestId('agent-run-milestone-fail-advice'),
    ).toBeNull();
  });

  it('keeps Keep Edit as the stable primary action even on a fail card', () => {
    // Deliberate: the salience flip (Undo visually primary on a fail card)
    // was REJECTED in the agent-ux slate's Owner decisions — promoting the
    // advisory badge through visual hierarchy would grant it de facto
    // authority. The advice above is words only; do not "fix" this.
    const result = card('fail-card', evaluation('fail'));
    const region = renderReview([result]);
    const keep = within(region).getByRole('button', {
      name: `Keep Edit Turn ${result.turn} · ${result.title}`,
    });
    const undo = within(region).getByRole('button', {
      name: `Undo Edit Turn ${result.turn} · ${result.title}`,
    });
    expect(keep.className).toContain('bg-action');
    expect(undo.className).not.toContain('bg-action');
    expect(undo.className).toContain('border-danger');
  });
});

/* -------------------------------------------------------------------------- */
/* AX11 — batch triage                                                        */
/* -------------------------------------------------------------------------- */

/**
 * A workspace stand-in for sequencing tests: Keep and Undo remove the card
 * exactly as `commitDeferredResults` would, except for keys listed in
 * `refuseUndoKeys`, which stay put the way a fence refusal leaves them.
 */
function StatefulHarness({
  initial,
  onKeep,
  onUndo,
  refuseUndoKeys,
}: {
  readonly initial: readonly DeferredMilestoneResult[];
  readonly onKeep: (card: DeferredMilestoneResult) => void;
  readonly onUndo: (card: DeferredMilestoneResult) => void;
  readonly refuseUndoKeys?: ReadonlySet<string>;
}) {
  const [results, setResults] = useState(initial);
  return (
    <DeferredMilestoneReview
      onKeep={(card) => {
        onKeep(card);
        setResults((current) => current.filter((c) => c.key !== card.key));
      }}
      onUndo={(card) => {
        onUndo(card);
        if (!refuseUndoKeys?.has(card.key))
          setResults((current) => current.filter((c) => c.key !== card.key));
      }}
      results={results}
    />
  );
}

function triageCard(
  key: string,
  verdict: AgentOutcomeEvaluationV1 | null,
): DeferredMilestoneResult {
  return Object.freeze({
    key,
    turn: 2,
    title: 'Change Layer Properties',
    beforeDataUrl: null,
    afterDataUrl: null,
    diff: EMPTY_RESULT_DIFF,
    verdict,
    document: createBlankDocument(64, 64),
    revisionAfter: 3,
    command: Object.freeze({}),
  });
}

describe('AX11 batch keep', () => {
  it('keeps all passed cards in one press, oldest first, pressing Undo never', () => {
    const onKeep = vi.fn<(card: DeferredMilestoneResult) => void>();
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <DeferredMilestoneReview
        onKeep={onKeep}
        onUndo={onUndo}
        results={[
          triageCard('old-pass', evaluation('pass')),
          triageCard('mid-fail', evaluation('fail')),
          triageCard('new-pass', evaluation('pass')),
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-keep-all'));
    expect(onKeep).toHaveBeenCalledTimes(2);
    expect(onKeep.mock.calls.map(([card]) => card.key)).toEqual([
      'old-pass',
      'new-pass',
    ]);
    expect(onUndo).not.toHaveBeenCalled();
  });
});

describe('AX11 batch undo', () => {
  const twoFails = () => [
    triageCard('older-fail', evaluation('fail')),
    triageCard('newest-fail', evaluation('fail')),
  ];

  it.each(['{Enter}', ' '])('keeps review and cancellation keyboard operable from %s', async (revealKey) => {
    const user = userEvent.setup();
    const results = twoFails();
    const onKeep = vi.fn<(card: DeferredMilestoneResult) => void>();
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(<DeferredMilestoneReview onKeep={onKeep} onUndo={onUndo} results={results} />);
    const reveal = screen.getByTestId('agent-run-milestone-undo-newest');
    reveal.focus();
    await user.keyboard(revealKey);
    expect(reveal.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    expect(onKeep).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    await user.keyboard(' ');
    expect(document.activeElement).toBe(screen.getByTestId('agent-run-milestone-undo-newest'));
    expect(onUndo).not.toHaveBeenCalled();
    await user.keyboard(revealKey);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByTestId('agent-run-milestone-undo-newest-confirm'));
    await user.keyboard('{Enter}');
    expect(onUndo).toHaveBeenCalledExactlyOnceWith(results[1]);
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('leaves another focus owner in place for unfocused reveal and Cancel gestures', () => {
    const onKeep = vi.fn<(card: DeferredMilestoneResult) => void>();
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(<>
      <button data-testid="outside-focus" type="button">Outside</button>
      <DeferredMilestoneReview onKeep={onKeep} onUndo={onUndo} results={twoFails()} />
    </>);
    const outside = screen.getByTestId('outside-focus');
    outside.focus();
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    expect(screen.getByTestId('agent-run-milestone-undo-newest-confirm')).toBeTruthy();
    expect(document.activeElement).toBe(outside);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('agent-run-milestone-undo-newest')).toBeTruthy();
    expect(document.activeElement).toBe(outside);
    expect(onKeep).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it.each(['entry', 'return'] as const)('preserves newer focus before the %s handoff commits', async (phase) => {
    const user = userEvent.setup();
    const onKeep = vi.fn<(card: DeferredMilestoneResult) => void>();
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    const scene = (results: readonly DeferredMilestoneResult[]) => <>
      <button data-testid="outside-focus" type="button">Outside</button>
      <DeferredMilestoneReview onKeep={onKeep} onUndo={onUndo} results={results} />
    </>;
    const view = render(scene(twoFails()));
    const reveal = screen.getByTestId('agent-run-milestone-undo-newest');
    reveal.focus();
    if (phase === 'return') await user.keyboard('{Enter}');
    const origin = phase === 'entry' ? reveal : screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(origin);
    const outside = screen.getByTestId('outside-focus');
    act(() => {
      fireEvent.click(origin);
      expect(origin.isConnected).toBe(true);
      outside.focus();
    });
    expect(origin.isConnected).toBe(false);
    expect(document.activeElement).toBe(outside);
    expect(onKeep).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    if (phase === 'return') {
      outside.blur();
      expect(document.activeElement).toBe(document.body);
      view.rerender(scene([triageCard('remaining-fail', evaluation('fail'))]));
      expect(screen.getByTestId('agent-run-milestone-undo-newest')).toBeTruthy();
      expect(document.activeElement).toBe(document.body);
      expect(onUndo).not.toHaveBeenCalled();
    }
  });

  it.each(['empty', 'changed'] as const)('declines a withdrawn %s suffix before focus and never replays it', async (suffix) => {
    const user = userEvent.setup();
    const onKeep = vi.fn<(card: DeferredMilestoneResult) => void>();
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    const scene = (results: readonly DeferredMilestoneResult[]) =>
      <DeferredMilestoneReview onKeep={onKeep} onUndo={onUndo} results={results} />;
    const view = render(scene(twoFails()));
    const reveal = screen.getByTestId('agent-run-milestone-undo-newest');
    reveal.focus();
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const next = suffix === 'empty'
      ? [triageCard('passed', evaluation('pass'))]
      : [triageCard('remaining-fail', evaluation('fail'))];
    act(() => {
      fireEvent.click(reveal);
      expect(reveal.isConnected).toBe(true);
      view.rerender(scene(next));
    });
    expect(screen.queryByTestId('agent-run-milestone-undo-newest-confirm')).toBeNull();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    view.rerender(scene(twoFails()));
    expect(screen.getByTestId('agent-run-milestone-undo-newest')).toBeTruthy();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(onKeep).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    screen.getByTestId('agent-run-milestone-undo-newest').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    expect(onUndo).not.toHaveBeenCalled();
  });

  it('takes two presses, and the confirmation names the count', () => {
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={onUndo}
        results={twoFails()}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    expect(onUndo).not.toHaveBeenCalled();
    const confirm = screen.getByTestId(
      'agent-run-milestone-undo-newest-confirm',
    );
    expect(confirm.textContent).toContain('2');
    expect(
      confirm.closest('div.rounded')?.textContent ?? '',
    ).toContain('press native Undo 2 times');
    fireEvent.click(confirm);
    expect(onUndo).toHaveBeenCalled();
  });

  it('presses the newest card first', () => {
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={onUndo}
        results={twoFails()}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    fireEvent.click(
      screen.getByTestId('agent-run-milestone-undo-newest-confirm'),
    );
    expect(onUndo.mock.calls[0]![0].key).toBe('newest-fail');
  });

  it('stops after one press when the pressed card does not leave the list', () => {
    // Static list = every press is refused (the card stays). The batch must
    // stop at the first non-removal rather than press native Undo blind.
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={onUndo}
        results={twoFails()}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    fireEvent.click(
      screen.getByTestId('agent-run-milestone-undo-newest-confirm'),
    );
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onUndo.mock.calls[0]![0].key).toBe('newest-fail');
  });

  it('presses the whole suffix newest-first off the shrinking list', () => {
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <StatefulHarness
        initial={[
          triageCard('first-fail', evaluation('fail')),
          triageCard('second-fail', evaluation('fail')),
          triageCard('third-fail', evaluation('fail')),
        ]}
        onKeep={() => undefined}
        onUndo={onUndo}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    fireEvent.click(
      screen.getByTestId('agent-run-milestone-undo-newest-confirm'),
    );
    expect(onUndo.mock.calls.map(([card]) => card.key)).toEqual([
      'third-fail',
      'second-fail',
      'first-fail',
    ]);
  });

  it('halts at a mid-batch refusal and never presses past it', () => {
    const onUndo = vi.fn<(card: DeferredMilestoneResult) => void>();
    render(
      <StatefulHarness
        initial={[
          triageCard('first-fail', evaluation('fail')),
          triageCard('second-fail', evaluation('fail')),
          triageCard('third-fail', evaluation('fail')),
        ]}
        onKeep={() => undefined}
        onUndo={onUndo}
        refuseUndoKeys={new Set(['second-fail'])}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    fireEvent.click(
      screen.getByTestId('agent-run-milestone-undo-newest-confirm'),
    );
    expect(onUndo.mock.calls.map(([card]) => card.key)).toEqual([
      'third-fail',
      'second-fail',
    ]);
  });

  it('withdraws an open confirmation the moment the plan changes', () => {
    const { rerender } = render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={() => undefined}
        results={twoFails()}
      />,
    );
    fireEvent.click(screen.getByTestId('agent-run-milestone-undo-newest'));
    expect(
      screen.getByTestId('agent-run-milestone-undo-newest-confirm'),
    ).toBeTruthy();
    rerender(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={() => undefined}
        results={[triageCard('older-fail', evaluation('fail'))]}
      />,
    );
    expect(
      screen.queryByTestId('agent-run-milestone-undo-newest-confirm'),
    ).toBeNull();
  });
});

describe('AX11 blocked cards and position facts', () => {
  it('names the blocked set in words with no batch button for it', () => {
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={() => undefined}
        results={[
          triageCard('blocked-fail', evaluation('fail')),
          triageCard('kept-pass', evaluation('pass')),
        ]}
      />,
    );
    const blocked = screen.getByTestId('agent-run-milestone-blocked');
    expect(blocked.textContent).toContain('One of these edits sits');
    expect(blocked.textContent).toContain('Undo This Entire Run');
    expect(blocked.querySelector('button')).toBeNull();
    // The newest card passes, so no undo-suffix gesture is offered at all.
    expect(
      screen.queryByTestId('agent-run-milestone-undo-newest'),
    ).toBeNull();
  });

  it('renders the position fact beside a non-newest card without disabling Undo', () => {
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={() => undefined}
        results={[
          triageCard('older-fail', evaluation('fail')),
          triageCard('newest-fail', evaluation('fail')),
        ]}
      />,
    );
    const notes = screen.getAllByTestId('agent-run-milestone-undo-position');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toContain(
      'the later deferred edits above it are undone first',
    );
    for (const undoButton of screen.getAllByRole('button', {
      name: /^Undo Edit Turn \d+ · /u,
    })) {
      expect((undoButton as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('states how many decisions the next run is waiting on', () => {
    render(
      <DeferredMilestoneReview
        onKeep={() => undefined}
        onUndo={() => undefined}
        results={[
          triageCard('a', evaluation('fail')),
          triageCard('b', evaluation('pass')),
          triageCard('c', null),
        ]}
      />,
    );
    expect(
      screen.getByTestId('agent-run-milestone-block-reason').textContent,
    ).toBe('The next run is waiting on these 3 decisions.');
  });
});
