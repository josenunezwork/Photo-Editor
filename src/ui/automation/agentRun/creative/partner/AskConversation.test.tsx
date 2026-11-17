// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskConversation } from './AskConversation';
import { ASK_COPY, ASK_SUPPORT_COPY, askWithdrawLabel } from './askCopy';

afterEach(cleanup);

/** One clause the runtime could not serve; it stays listed until it is explicitly withdrawn. */
async function withUnmetClause(overrides: Partial<CreativeAssignmentViewV1> = {}): Promise<CreativeAssignmentViewV1> {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  const unmet = { ...checked.brief!.clauses[0]!, clauseId: 'clause-unsupported', wording: 'Give it a vintage film look',
    support: 'unsupported' as const, assessment: 'unserved' as const, operation: null };
  return { ...checked, brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, unmet] }, ...overrides };
}

describe('Ask conversation unmet-clause card', () => {
  it('names what is still to address when the runtime did not report a partial result', async () => {
    // The R70 shape: a complete checked draft for this request, with one clause carried in from
    // an earlier submission still listed. The result is not partial, so the card must not say so.
    const view = await withUnmetClause();
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.remaining })).not.toBeNull();
    expect(within(card).queryByRole('heading', { name: ASK_COPY.partial })).toBeNull();
    // The clause itself is untouched: visible, with its unmet support named.
    expect(within(card).getByText('Give it a vintage film look')).not.toBeNull();
    expect(within(card).getByText(ASK_SUPPORT_COPY.unsupported)).not.toBeNull();
  });

  it('says Partial Draft when the runtime reported the partial disposition for this request', async () => {
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: ['branch-1'], clauseIds: ['clause-unsupported'], delegatedResolutionAllowed: false };
    const view = await withUnmetClause({ decision });
    render(<AskConversation view={view} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
    expect(within(card).queryByRole('heading', { name: ASK_COPY.remaining })).toBeNull();
  });

  it('clears carried unmet clauses after a complete Keep and clears the card on Discard', async () => {
    const draftWithUnmet = await withUnmetClause();
    const rendered = render(<AskConversation view={draftWithUnmet} />);
    expect(screen.getByRole('region', { name: ASK_COPY.remaining })).not.toBeNull();

    const kept = await withUnmetClause({ publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-kept', code: 'committed' } });
    rendered.rerender(<AskConversation view={kept} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();

    const discarded = await withUnmetClause({ currentDraft: null, publication: 'none', publicationReview: null, displayedFrame: null,
      presentation: 'live-document' });
    rendered.rerender(<AskConversation view={discarded} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
  });

  it('retains unfinished work after a partial Keep until the draft is discarded', async () => {
    const decision = { decisionId: 'partial-1', kind: 'partial' as const, attempt: creativeAssignmentAttemptFixtureV1(),
      branchIds: ['branch-1'], clauseIds: ['clause-unsupported'], delegatedResolutionAllowed: false };
    const draft = await withUnmetClause({ decision });
    const rendered = render(<AskConversation view={draft} />);
    const kept: CreativeAssignmentViewV1 = { ...draft, publication: 'committed', decision: null, publicationReview: null,
      displayedFrame: null, presentation: 'live-document', announcement: { id: 'announcement-partial', code: 'partial' } };
    rendered.rerender(<AskConversation view={kept} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
    expect(within(card).getByText('Give it a vintage film look')).not.toBeNull();
    expect(within(card).getByText(ASK_SUPPORT_COPY.unsupported)).not.toBeNull();

    rendered.rerender(<AskConversation view={{ ...kept, currentDraft: null, publication: 'none', announcement: null }} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
  });

  it('never lists steering words or served requests in Still to Address', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const steeringMore = { ...checked.brief!.clauses[0]!, clauseId: 'clause-more', wording: 'more',
      support: 'needs-clarification' as const, assessment: 'unserved' as const, operation: null };
    const steeringLess = { ...checked.brief!.clauses[0]!, clauseId: 'clause-less', wording: 'not that much',
      support: 'needs-clarification' as const, assessment: 'unserved' as const, operation: null };
    const served = { ...checked.brief!.clauses[0]!, clauseId: 'clause-served', wording: 'sharpen the eyes',
      support: 'needs-target' as const, assessment: 'unserved' as const, operation: null };
    const view: CreativeAssignmentViewV1 = {
      ...checked,
      brief: { ...checked.brief!, clauses: [...checked.brief!.clauses, steeringMore, steeringLess, served] },
    };
    render(<AskConversation view={view} messages={[
      { id: 'm1', role: 'user', text: 'make it brighter and warmer', replyDrafted: true },
      { id: 'm2', role: 'user', text: 'more', replyDrafted: true },
      { id: 'm3', role: 'user', text: 'not that much', replyDrafted: true },
      { id: 'm4', role: 'user', text: 'sharpen the eyes', replyDrafted: true },
    ]} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
  });
});

describe('Ask conversation clause withdrawal', () => {
  it('offers one Withdraw per unmet clause, named for that clause, and sends only its id', async () => {
    const view = await withUnmetClause();
    const onWithdrawClause = vi.fn();
    render(<AskConversation view={view} onWithdrawClause={onWithdrawClause} />);
    const withdraw = screen.getByRole('button', { name: askWithdrawLabel('Give it a vintage film look') });
    // The visible label opens the accessible name, so speaking what is on screen reaches it.
    expect(withdraw.textContent).toBe(ASK_COPY.withdraw);
    expect(askWithdrawLabel('Give it a vintage film look').startsWith(ASK_COPY.withdraw)).toBe(true);
    fireEvent.click(withdraw);
    expect(onWithdrawClause).toHaveBeenCalledExactlyOnceWith({ type: 'withdraw-clause',
      clauseId: 'clause-unsupported', context: view.inputContext });
  });

  it('never offers to withdraw work the assignment actually made', async () => {
    // A clause whose support is executable owns an operation and may already be kept; the card
    // may still list it when its assessment is unserved, but Undo — not withdrawal — owns it.
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const attempted = { ...checked.brief!.clauses[0]!, wording: 'Make it warmer', assessment: 'unserved' as const };
    const view: CreativeAssignmentViewV1 = { ...checked, brief: { ...checked.brief!, clauses: [attempted] } };
    render(<AskConversation view={view} onWithdrawClause={vi.fn()} />);
    expect(within(screen.getByRole('region', { name: ASK_COPY.remaining })).getByText('Make it warmer')).not.toBeNull();
    expect(screen.queryByRole('button', { name: askWithdrawLabel('Make it warmer') })).toBeNull();
  });

  it('renders no control at all rather than an inert one when the runtime cannot take the input', async () => {
    const view = await withUnmetClause();
    // No handler bound: the card lists the clause and offers nothing that could only refuse.
    const rendered = render(<AskConversation view={view} />);
    expect(screen.queryByRole('button', { name: ASK_COPY.withdraw })).toBeNull();
    // Bound but currently unavailable: the control is present and says so by being disabled.
    rendered.rerender(<AskConversation view={{ ...view, actions: { ...view.actions, 'withdraw-clause': { enabled: false, reason: 'busy' } } }}
      onWithdrawClause={vi.fn()} />);
    expect((screen.getByRole('button', { name: askWithdrawLabel('Give it a vintage film look') }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Ask conversation first-run body', () => {
  it('renders nothing before a first request, then the brief or the messages once there is one', async () => {
    const view = creativeAssignmentViewFixtureV1({ brief: null });
    const rendered = render(<AskConversation view={view} />);
    // ASK6: the first screen is the box. The primer, including that nothing changes until Keep, lives in More Options.
    expect(rendered.container.firstElementChild?.textContent).toBe('');
    expect(screen.queryByText(ASK_COPY.dropPhoto)).toBeNull();

    const briefed = await creativeAssignmentCheckedViewFixtureV1();
    rendered.rerender(<AskConversation view={briefed} />);
    expect(screen.getByText(briefed.brief!.originalText)).not.toBeNull();

    rendered.rerender(<AskConversation view={view} messages={[{ id: 'message-1', role: 'user', text: 'Make it warmer' }]} />);
    expect(screen.getByText('Make it warmer')).not.toBeNull();
  });
});


describe('Ask compact transcript', () => {
  it('retains complete accessible words and replies while only the latest request has a box', () => {
    const words = 'A long request '.repeat(30);
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: words, reply: 'First reply' },
      { id: 'two', role: 'user', text: 'Latest request', reply: 'Latest reply' },
    ]} reply="Latest reply" />);
    const requests = screen.getAllByRole('listitem');
    expect(requests[0]!.className).not.toContain('border');
    expect(requests[1]!.className).toContain('border');
    expect(screen.getByText(words.trim()).getAttribute('title')).toBe(words);
    expect(screen.getByText(words.trim()).className).toContain('line-clamp-2');
    expect(screen.getByText('First reply.').className).toContain('truncate');
    expect(screen.getAllByText('Latest reply')).toHaveLength(1);
  });

  it('marks discarded exchanges without claiming their reply still applies', () => {
    render(<AskConversation view={creativeAssignmentViewFixtureV1()} messages={[
      { id: 'one', role: 'user', text: 'Discard this', reply: 'Old draft', discarded: true },
    ]} reply="Old draft" />);
    expect(screen.getByText(ASK_COPY.discarded)).toBeTruthy();
    expect(screen.queryByText('Old draft')).toBeNull();
  });

  it('does not show an unmet card when no work was drafted', async () => {
    render(<AskConversation view={await withUnmetClause({ currentDraft: null, publication: 'none' })} />);
    expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
  });
});

it('keeps an unserved request card hidden when an older draft changes strength', async () => {
  const view = await withUnmetClause({ reply: { kind: 'draft', text: 'Warmer', parts: [] } });
  render(<AskConversation view={view} messages={[{ id: 'hint', role: 'user', text: 'Add a balloon', reply: 'Needs the engine', replyDrafted: false }]} />);
  expect(screen.queryByRole('region', { name: ASK_COPY.remaining })).toBeNull();
});
