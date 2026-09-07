// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskDecisionSlot, type AskDecisionSlotProps } from './AskDecisionSlot';
import { ASK_COPY, ASK_DECISION_COPY } from './askCopy';

afterEach(cleanup);

function props(view: CreativeAssignmentViewV1, overrides: Partial<AskDecisionSlotProps> = {}): AskDecisionSlotProps {
  return { view, onKeep: vi.fn(), onUseCurrentPhoto: vi.fn(), onReply: vi.fn(), ...overrides };
}

describe('Ask single decision and exact review presentation', () => {
  it('uses the typed revision decision and exact context without granting Keep', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'ordinary-opaque-id', kind: 'revision-choice' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false };
    const view = { ...checked, decision, actions: { ...checked.actions, 'choose-direction': { enabled: true as const } } };
    const onChooseDirection = vi.fn();
    const input = props(view, { onChooseDirection });
    const rendered = render(<AskDecisionSlot {...input} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.tryRevision }));
    expect(onChooseDirection).toHaveBeenCalledExactlyOnceWith({ type: 'choose-direction', decisionId: decision.decisionId, branchId: 'branch-1', context: checked.inputContext });
    expect(input.onKeep).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...view, decision: { ...decision, decisionId: 'looks-like:revision-choice', kind: 'meaningful-local' } }} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.tryRevision })).toBeNull();
  });

  it('disables revision preparation when its current action is unavailable', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'revision-1', kind: 'revision-choice' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false };
    const onChooseDirection = vi.fn();
    render(<AskDecisionSlot {...props({ ...checked, decision, actions: { ...checked.actions, 'choose-direction': { enabled: false, reason: 'stale-context' } } }, { onChooseDirection })} />);
    const control = screen.getByRole('button', { name: ASK_COPY.tryRevision }) as HTMLButtonElement;
    expect(control.disabled).toBe(true);
    fireEvent.click(control);
    expect(onChooseDirection).not.toHaveBeenCalled();
  });

  it('dispatches the exact review only once while a Keep promise is pending', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    let settle: (() => void) | undefined;
    const input = props(view, { onKeep: vi.fn(() => new Promise<void>(resolve => { settle = resolve; })) });
    render(<AskDecisionSlot {...input} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keep }));
    const keeping = screen.getByRole('button', { name: ASK_COPY.keeping });
    expect((keeping as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(keeping);
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith(view.publicationReview);
    await act(async () => { settle?.(); });
  });

  it.each(['progressive', 'different-frame', 'different-branch', 'different-graph', 'changed-source', 'uncertain'] as const)(
    'never enables Keep for %s even if action availability is inconsistent', async variant => {
      const checked = await creativeAssignmentCheckedViewFixtureV1();
      const frame = checked.displayedFrame!;
      const view = variant === 'progressive' ? { ...checked, displayedFrame: { ...frame, quality: 'progressive' as const } }
        : variant === 'different-frame' ? { ...checked, displayedFrame: { ...frame, frameId: 'later-frame' } }
        : variant === 'different-branch' ? { ...checked, displayedFrame: { ...frame, branchId: 'later-branch' } }
        : variant === 'different-graph' ? { ...checked, displayedFrame: { ...frame, graphDigest: 'b'.repeat(64) } }
        : variant === 'changed-source' ? { ...checked, sourceStatus: 'changed' as const }
        : { ...checked, publication: 'uncertain' as const };
      const input = props(view);
      render(<AskDecisionSlot {...input} />);
      const keep = screen.queryByRole('button', { name: ASK_COPY.keep });
      if (keep) { expect((keep as HTMLButtonElement).disabled).toBe(true); fireEvent.click(keep); }
      expect(input.onKeep).not.toHaveBeenCalled();
    });

  it('a target/sharing decision occupies the sole slot and refuses late external content', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'target-2', kind: 'target' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false };
    const input = props({ ...checked, decision }, { external: { decisionId: 'target-1', content: <button>Expired region</button> } });
    const rendered = render(<AskDecisionSlot {...input} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Expired region' })).toBeNull();
    expect(screen.getByText(ASK_COPY.decisionUnavailable)).not.toBeNull();
    rendered.rerender(<AskDecisionSlot {...input} external={{ decisionId: 'target-2', content: <button>Current region</button> }} />);
    expect(screen.getByRole('button', { name: 'Current region' })).not.toBeNull();
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });

  it('uncertain publication supersedes an unrelated decision and stale Keep callback', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'keep-1', kind: 'keep-review' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: [], delegatedResolutionAllowed: false };
    const input = props({ ...checked, decision, publication: 'uncertain' }, { external: { decisionId: 'keep-1', content: <button>Old approval</button> } });
    render(<AskDecisionSlot {...input} />);
    expect(screen.getByRole('heading', { name: ASK_DECISION_COPY.recovery })).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(input.onKeep).not.toHaveBeenCalled();
  });

  it('partial and no-change decisions keep their distinct publication meaning', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: [], delegatedResolutionAllowed: false };
    const input = props({ ...checked, decision });
    const rendered = render(<AskDecisionSlot {...input} />);
    // The enabled partial Keep says what it will and will not do; it never borrows the complete copy.
    expect(screen.getByText(ASK_COPY.keepPartialDetail)).not.toBeNull();
    expect(screen.queryByText(ASK_COPY.keepDetail)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keepPartial }));
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...checked, decision: { ...decision, kind: 'no-change' } }} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.noChangeAction }));
    expect(input.onUseCurrentPhoto).toHaveBeenCalledTimes(1);
    expect(input.onKeep).toHaveBeenCalledTimes(1);
  });

  it('a rejected Keep reports failure without claiming an edit was saved', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const input = props(checked, { onKeep: vi.fn(async () => { throw new Error('native refusal'); }) });
    render(<AskDecisionSlot {...input} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keep })); });
    expect(screen.getByText(ASK_COPY.failedAction)).not.toBeNull();
    expect((screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(false);
  });
});
