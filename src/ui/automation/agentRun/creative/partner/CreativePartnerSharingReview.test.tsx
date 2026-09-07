// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CreativePartnerSharingReview, type CreativePartnerSharingReviewProps } from './CreativePartnerSharingReview';
import { CREATIVE_PARTNER_SHARING_COPY as COPY } from './creativePartnerSharingCopy';
afterEach(cleanup);
const props = (): CreativePartnerSharingReviewProps => ({ review: { reviewId: 'review-1', sourceLabels: ['Selected photograph'], images: [], allowance: null,
  scope: { version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement-1', assignmentId: 'assignment-1', sessionId: 'session-1', provider: 'openai', model: 'model-1', sources: [creativeAssignmentSourceFixtureV1()], referenceDigests: [], allowDerived: true, selectedText: ['Improve light'], context: null, operations: ['exposure'], maxImageBytes: 1_048_576, maxImageEdge: 1024 } },
  status: 'ready', onSendReviewedRequest: vi.fn(), onCancel: vi.fn() });
describe('controlled CP sharing review', () => {
  it('shows recipient, reviewed content, derived image coverage and finite consequences before Send', () => {
    const input = props(); render(<CreativePartnerSharingReview {...input} />);
    expect(screen.getByText(COPY.recipient('openai', 'model-1'))).toBeTruthy();
    expect(screen.getByText(input.review.scope.selectedText[0]!)).toBeTruthy();
    expect(screen.getByText(COPY.derived)).toBeTruthy(); expect(screen.getByText(COPY.limits)).toBeTruthy();
    expect(input.onSendReviewedRequest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.send }));
    expect(input.onSendReviewedRequest).toHaveBeenCalledExactlyOnceWith('review-1');
  });
  it('cancel never sends, and stale or unavailable review cannot dispatch', () => {
    const input = props(); const mounted = render(<CreativePartnerSharingReview {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel })); expect(input.onCancel).toHaveBeenCalledOnce();
    for (const status of ['stale', 'unavailable', 'sending'] as const) {
      mounted.rerender(<CreativePartnerSharingReview {...input} status={status} />);
      fireEvent.click(screen.getByRole('button', { name: COPY.send }));
    }
    expect(input.onSendReviewedRequest).not.toHaveBeenCalled();
  });
});
