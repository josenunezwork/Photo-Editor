// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createProjectTargetCriteriaV1 } from '@/lib/automation/project/projectTargetCriteria';
import {
  formatProjectTargetCriteriaReview,
  ProjectTargetCriteriaPlanner,
  requestProjectTargetCriteriaPlannerProposal,
} from './ProjectTargetCriteriaPlanner';

const criteria = createProjectTargetCriteriaV1({
  match: 'all',
  predicates: [{ field: 'rating', operator: 'gte', value: 4 }],
  order: 'rating-desc',
  take: 12,
});

describe('ProjectTargetCriteriaPlanner', () => {
  it('formats the closed local AST for review', () => {
    expect(formatProjectTargetCriteriaReview(criteria)).toEqual([
      'Match: all predicates',
      'Predicate 1: Rating is at least 4 stars',
      'Order: Highest rating first',
      'Maximum matches: 12',
    ]);
  });

  it('keeps the provider boundary inert until the user reviews and consents to the exact sentence', async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    render(createElement(ProjectTargetCriteriaPlanner, { invalidationKey: 'v1', onApply: vi.fn(), requestCriteria: request }));

    const send = screen.getByRole('button', { name: /interpret local rule/i });
    expect(send).toHaveProperty('disabled', true);
    await user.type(screen.getByRole('textbox'), 'picked landscapes');
    expect(send).toHaveProperty('disabled', true);
    await user.click(screen.getByRole('checkbox', { name: /approve this interpretation attempt/i }));
    expect(send).toHaveProperty('disabled', false);
    expect(request).not.toHaveBeenCalled();
  });

  it('consumes consent before dispatching only the closed text envelope', async () => {
    const events: string[] = [];
    const request = vi.fn(async (payload: unknown, options: { signal: AbortSignal }) => {
      events.push(`request:${JSON.stringify(payload)}:${options.signal.aborted}`);
      return { kind: 'criteria' as const, criteria };
    });
    const response = await requestProjectTargetCriteriaPlannerProposal({
      criteriaText: 'picked landscapes',
      onConsentConsumed: () => events.push('consent-consumed'),
      request,
      signal: new AbortController().signal,
    });
    expect(events).toEqual(['consent-consumed', 'request:{"allowRemoteContent":true,"criteriaText":"picked landscapes"}:false']);
    expect(response).toEqual({ kind: 'criteria', criteria });
  });
});
