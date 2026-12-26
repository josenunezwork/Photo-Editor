// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskDecisionSlot, type AskDecisionSlotProps } from './AskDecisionSlot';
import { ASK_COPY, ASK_DECISION_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { ASK_DRAFT_BAR_COPY } from './askDraftBarCopy';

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
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keepPartial }));
    expect(input.onKeep).toHaveBeenCalledExactlyOnceWith(checked.publicationReview);
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...checked, decision: { ...decision, kind: 'no-change' } }} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.noChangeAction }));
    expect(input.onUseCurrentPhoto).toHaveBeenCalledTimes(1);
    expect(input.onKeep).toHaveBeenCalledTimes(1);
  });

  it('says "Keeping this draft…" once while saving, and adds the queued-direction line only when a next direction waits', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const successor = { text: 'warmer', context: checked.inputContext!, status: 'queued' as const };
    const rendered = render(<AskDecisionSlot {...props({ ...checked, publication: 'committing', successor: null })} />);
    const heading = screen.getByRole('heading', { name: ASK_COPY.keeping });
    expect(heading).not.toBeNull();
    expect(screen.getAllByText(ASK_COPY.keeping)).toHaveLength(1);
    expect(screen.queryByText(ASK_COPY.keepQueued)).toBeNull();
    rendered.rerender(<AskDecisionSlot {...props({ ...checked, publication: 'committing', successor })} />);
    expect(screen.getByText(ASK_COPY.keepQueued)).not.toBeNull();
    expect(screen.getAllByText(ASK_COPY.keeping)).toHaveLength(1);
  });

  it('shows "Keeping this draft…" in view while saving, so the band is never an empty strip once the line under it is gone', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    render(<AskDecisionSlot {...props({ ...checked, decision: null, publication: 'committing', successor: null })} />);
    const heading = screen.getByRole('heading', { name: ASK_COPY.keeping });
    expect(heading.className).not.toContain('sr-only');
    expect(heading.closest('section')!.className).not.toContain('sr-only');
  });

  it('answers a no-change request with one plain line under its title', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const decision = { decisionId: 'no-change-1', kind: 'no-change' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: [], delegatedResolutionAllowed: false };
    render(<AskDecisionSlot {...props({ ...checked, decision })} />);
    expect(screen.getByRole('heading', { name: ASK_DECISION_COPY['no-change'] })).not.toBeNull();
    expect(screen.getByText('Your photo stays as it is.')).not.toBeNull();
    expect(ASK_COPY.noChange).toBe('Your photo stays as it is.');
  });

  it('a displayed progressive draft states why Keep is unavailable and never enables it', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    // Deliberately inconsistent input: the runtime view still claims an enabled exact Keep.
    // A displayed progressive frame is not a checked frame, so presentation refuses anyway.
    const progressive = { displayId: 'display-1', branchId: checked.currentDraft!.branchId, graphDigest: checked.currentDraft!.graphDigest };
    const input = props(checked, { progressive });
    render(<AskDecisionSlot {...input} />);
    const keep = screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement;
    expect(keep.disabled).toBe(true);
    fireEvent.click(keep);
    expect(input.onKeep).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_REFUSAL_COPY['proof-unavailable'])).not.toBeNull();
  });

  it('says a partial draft that was never shown to do what was asked cannot be kept, rather than that it is being checked', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const clause = checked.brief!.clauses[0]!;
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false };
    const view: CreativeAssignmentViewV1 = { ...checked, decision, execution: 'awaiting-choice', publication: 'none', publicationReview: null,
      brief: { ...checked.brief!, clauses: [{ ...clause, assessment: 'unattempted' }] },
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const rendered = render(<AskDecisionSlot {...props(view)} />);
    const keep = screen.getByRole('button', { name: ASK_COPY.keepPartial }) as HTMLButtonElement;
    expect(keep.disabled).toBe(true);
    expect(keep.dataset.askKeepChecking).toBeUndefined();
    expect(screen.getByText(ASK_DRAFT_BAR_COPY.unprovenReason)).not.toBeNull();
    expect(screen.queryByText(ASK_REFUSAL_COPY['proof-unavailable'])).toBeNull();
    // With Keep on the bar over the photo, the slot must not promise what Keep would apply.
    rendered.rerender(<AskDecisionSlot {...props(view, { keepOnPhoto: true })} />);
    expect(screen.getByText(ASK_DRAFT_BAR_COPY.unprovenReason)).not.toBeNull();
    // Proven parts whose photo could not be read for Keep end the same way, with that reason.
    rendered.rerender(<AskDecisionSlot {...props({ ...view,
      brief: { ...view.brief!, clauses: [{ ...clause, assessment: 'mechanically-verified' }, { ...clause, clauseId: 'clause-2', support: 'unsupported', operation: null, assessment: 'unserved' }] },
      actions: { ...view.actions, keep: { enabled: false, reason: 'busy' } } })} />);
    expect(screen.getByText(ASK_DRAFT_BAR_COPY.uncheckedReason)).not.toBeNull();
    // An undo beside an unsupported part that returns the photo to how it was says there is nothing to keep, not "Keep applies these edits".
    const samePhotoPartial: CreativeAssignmentViewV1 = { ...view,
      brief: { ...view.brief!, clauses: [{ ...clause, assessment: 'mechanically-verified' }, { ...clause, clauseId: 'clause-2', support: 'unsupported', operation: null, assessment: 'unserved' }] },
      actions: { ...view.actions, keep: { enabled: false, reason: 'invalid-input' } } };
    rendered.rerender(<AskDecisionSlot {...props(samePhotoPartial, { keepOnPhoto: true })} />);
    expect(screen.getByText(ASK_COPY.samePhoto)).not.toBeNull();
    expect(screen.queryByText(ASK_COPY.keepPartialDetail)).toBeNull();
    rendered.rerender(<AskDecisionSlot {...props(samePhotoPartial, { keepOnPhoto: false })} />);
    expect(screen.getByText(ASK_COPY.samePhoto)).not.toBeNull();
    expect(screen.queryByText(ASK_REFUSAL_COPY['invalid-input'])).toBeNull();
  });

  it('offers the unavailable Keep and its reason while the first draft is still being checked', () => {
    const rendering = creativeAssignmentViewFixtureV1({ execution: 'rendering' });
    const input = props(rendering, { progressive: { displayId: 'display-2', branchId: 'branch-9', graphDigest: 'e'.repeat(64) } });
    const rendered = render(<AskDecisionSlot {...input} />);
    expect((screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(ASK_REFUSAL_COPY['proof-unavailable'])).not.toBeNull();
    // Without a displayed draft there is no review seat at all: nothing to decide yet.
    rendered.rerender(<AskDecisionSlot {...input} progressive={null} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
  });

  // MAGIC1 A2 item 6: the receipt's words ("Kept." and the change summary) are Ask's line in the conversation
  // (AskPhotoDraft.test.tsx); the slot keeps the receipt's heading and never a Keep that can only refuse.
  it('offers no Keep for a draft the model still holds when nothing of it is on the photo', async () => {
    // After Keep, then a follow-up that drafted nothing ("remove background" asking which product): the kept draft is
    // still the current draft, the plain photo is showing, nothing is running or under review.
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const heldOffPhoto: CreativeAssignmentViewV1 = { ...checked, presentation: 'live-document', displayedFrame: null, publication: 'none', publicationReview: null,
      execution: 'idle', decision: null, actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    expect(heldOffPhoto.currentDraft).not.toBeNull();
    const rendered = render(<AskDecisionSlot {...props(heldOffPhoto)} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    expect(rendered.container.querySelector('[data-ask-decision]')).toBeNull();
    // The same draft shown on the photo is something to keep.
    rendered.rerender(<AskDecisionSlot {...props(checked)} />);
    expect((screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a committed Keep leaves a receipt heading, not a Keep that can only refuse', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const kept: CreativeAssignmentViewV1 = { ...checked, publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-kept', code: 'committed' },
      brief: { ...checked.brief!, clauses: checked.brief!.clauses.map(clause => ({ ...clause, assessment: 'mechanically-verified' as const })) },
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const input = props(kept);
    const rendered = render(<AskDecisionSlot {...input} />);
    expect(screen.getByRole('heading', { name: ASK_COPY.kept })).not.toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
    expect(screen.queryByText(ASK_REFUSAL_COPY['proof-unavailable'])).toBeNull();
    // The receipt describes the version, never witness or proof accounting.
    expect(screen.queryByText(/proofDigest|witness|resourceGeneration/i)).toBeNull();

    // It clears when the person changes the photo themselves …
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...kept, sourceStatus: 'changed' }} />);
    expect(screen.queryByRole('heading', { name: ASK_COPY.kept })).toBeNull();
    // … and when the next draft starts.
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...kept, publication: 'none', execution: 'rendering' }} />);
    expect(screen.queryByRole('heading', { name: ASK_COPY.kept })).toBeNull();
  });

  it('a partial Keep receipt keeps the partial disposition the runtime settled on', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'clause-unsupported', wording: 'Remove the car',
      support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
    const kept: CreativeAssignmentViewV1 = { ...checked, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
      announcement: { id: 'announcement-partial', code: 'partial' },
      brief: { ...checked.brief!, clauses: [{ ...checked.brief!.clauses[0]!, assessment: 'mechanically-verified' as const }, unmet] } };
    const input = props(kept);
    const rendered = render(<AskDecisionSlot {...input} />);
    expect(screen.getByRole('heading', { name: ASK_COPY.keptPartial })).not.toBeNull();
    expect(screen.queryByRole('heading', { name: ASK_COPY.kept })).toBeNull();
    // CP1 §8 / R70: the same listed clause, carried in from an earlier submission, leaves the
    // kept result complete. The runtime says so by settling on `committed`, and the receipt
    // follows it rather than counting the clauses still on screen.
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...kept, announcement: { id: 'announcement-kept', code: 'committed' } }} />);
    expect(screen.getByRole('heading', { name: ASK_COPY.kept })).not.toBeNull();
    expect(screen.queryByRole('heading', { name: ASK_COPY.keptPartial })).toBeNull();
  });

  it('a carried unmet clause never turns a complete checked draft into a partial one', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    // The R70 shape: the runtime reported the ordinary keep review for this request and one
    // clause from an earlier submission is still listed with its unmet state.
    const carried = { ...checked.brief!.clauses[0]!, clauseId: 'clause-carried', wording: 'Give it a vintage film look',
      support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
    const view: CreativeAssignmentViewV1 = { ...checked, decision: null,
      brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, carried] } };
    const input = props(view);
    const rendered = render(<AskDecisionSlot {...input} />);
    expect(screen.getByRole('heading', { name: ASK_DECISION_COPY['keep-review'] })).not.toBeNull();
    expect(screen.queryByRole('heading', { name: ASK_COPY.partial })).toBeNull();
    expect(screen.getByRole('button', { name: ASK_COPY.keep })).not.toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.keepPartial })).toBeNull();
    // MAGIC1 A1: the bar over the photo names the draft, so the slot's heading and Keep sentence leave the view.
    expect(screen.getByRole('heading', { name: ASK_DECISION_COPY['keep-review'] }).className).toContain('sr-only');
    expect(document.querySelector('[id$="-keep-reason"]')!.className).toContain('sr-only');
    expect(screen.queryByText(ASK_COPY.keepPartialDetail)).toBeNull();
    // A request that really is partial still says so, with the same clause listed.
    const decision = { decisionId: 'partial-2', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: ['branch-1'], clauseIds: ['clause-carried'], delegatedResolutionAllowed: false };
    rendered.rerender(<AskDecisionSlot {...input} view={{ ...view, decision }} />);
    expect(screen.getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
    expect(screen.getByRole('button', { name: ASK_COPY.keepPartial })).not.toBeNull();
    expect(screen.getByText(ASK_COPY.keepPartialDetail)).not.toBeNull();
  });

  it('a rejected Keep reports failure without claiming an edit was saved', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const input = props(checked, { onKeep: vi.fn(async () => { throw new Error('native refusal'); }) });
    render(<AskDecisionSlot {...input} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keep })); });
    expect(screen.getByText(ASK_DRAFT_BAR_COPY.keepFailed)).not.toBeNull();
    expect(screen.queryByText(ASK_COPY.failedAction)).toBeNull();
    expect((screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('MAGIC1 A2: after Keep the slot keeps only its heading; "Kept." and Undo are the conversation\'s line', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const kept: CreativeAssignmentViewV1 = { ...checked, publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-kept', code: 'committed' } };
    const { container } = render(<AskDecisionSlot {...props(kept)} />);
    const section = container.querySelector('[data-ask-decision="kept"]')!;
    expect(section.classList.contains('sr-only')).toBe(true);
    expect(screen.queryByText('Kept.')).toBeNull();
    expect(screen.queryByText('What Changed')).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('MAGIC1 A1: a shared Keep control is the one the slot offers, enablement included', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const keep = vi.fn();
    const input = props(checked);
    const rendered = render(<AskDecisionSlot {...input} keepControl={{ canKeep: false, pending: false, checking: true, samePhoto: false, reason: ASK_COPY.beforeHeld, failure: null, keep }} />);
    const button = screen.getByRole('button', { name: ASK_COPY.keep }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.dataset.askKeepChecking).toBe('true');
    rendered.rerender(<AskDecisionSlot {...input} keepControl={{ canKeep: true, pending: false, checking: false, samePhoto: false, reason: null, failure: null, keep }} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.keep }));
    expect(keep).toHaveBeenCalledTimes(1);
    expect(input.onKeep).not.toHaveBeenCalled();
  });

  it('offers no disabled Keep button while a new request is running with no preview on the photo', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const working: CreativeAssignmentViewV1 = { ...checked, execution: 'rendering', publication: 'none', publicationReview: null, displayedFrame: null, presentation: 'live-document' };
    render(<AskDecisionSlot {...props(working)} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
  });
});
