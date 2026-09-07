// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskConversation } from './AskConversation';
import { ASK_COPY, ASK_SUPPORT_COPY } from './askCopy';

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

  it('keeps the partial word after a partial Keep and drops it after an ordinary one', async () => {
    // Keep clears the decision, so the card reads the runtime's own settled disposition.
    const partial = await withUnmetClause({ publication: 'committed', publicationReview: null, displayedFrame: null,
      presentation: 'live-document', announcement: { id: 'announcement-partial', code: 'partial' } });
    const rendered = render(<AskConversation view={partial} />);
    expect(within(screen.getByRole('region', { name: ASK_COPY.remaining })).getByRole('heading', { name: ASK_COPY.partial })).not.toBeNull();
    rendered.rerender(<AskConversation view={{ ...partial, announcement: { id: 'announcement-kept', code: 'committed' } }} />);
    const card = screen.getByRole('region', { name: ASK_COPY.remaining });
    expect(within(card).getByRole('heading', { name: ASK_COPY.remaining })).not.toBeNull();
    expect(within(card).queryByRole('heading', { name: ASK_COPY.partial })).toBeNull();
    expect(within(card).getByText('Give it a vintage film look')).not.toBeNull();
  });
});
