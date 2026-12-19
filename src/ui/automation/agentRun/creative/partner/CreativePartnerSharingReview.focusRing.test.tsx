// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';

import { CreativePartnerSharingReview, type CreativePartnerSharingReviewProps } from './CreativePartnerSharingReview';
import { CREATIVE_PARTNER_SHARING_COPY as COPY } from './creativePartnerSharingCopy';

afterEach(cleanup);

/**
 * The sharing review is the last screen before bytes leave the device, so both
 * of its controls have to be findable by keyboard.
 *
 * They used to hand-roll `focus-visible:outline focus-visible:outline-2
 * focus-visible:outline-accent` instead of using `.focus-ring`, the treatment
 * the other 1,066 controls share — which meant no inset ring, no outer halo and
 * no forced-colors fallback, all three of which `src/index.css` gives
 * `.focus-ring` and none of which an `outline` alone provides. Send also put
 * `text-primary` on the stable `bg-action` fill; every other action button in
 * the product puts `text-on-action` there, which is the pair the action token's
 * contrast is measured against.
 *
 * jsdom cannot prove a ring is painted — that check belongs in the browser
 * suite. What it can prove is that these controls carry the shared treatment
 * rather than a private one, which is the part that regressed.
 */
const props = (): CreativePartnerSharingReviewProps => ({
  review: {
    reviewId: 'review-1',
    sourceLabels: ['Selected photograph'],
    images: [],
    allowance: null,
    scope: {
      version: 'creative-partner-sharing-scope-v1',
      agreementId: 'agreement-1',
      assignmentId: 'assignment-1',
      sessionId: 'session-1',
      provider: 'openai',
      model: 'model-1',
      sources: [creativeAssignmentSourceFixtureV1()],
      referenceDigests: [],
      allowDerived: true,
      selectedText: ['Improve light'],
      context: null,
      operations: ['exposure'],
      maxImageBytes: 1_048_576,
      maxImageEdge: 1024,
    },
  },
  status: 'ready',
  onSendReviewedRequest: vi.fn(),
  onCancel: vi.fn(),
});

describe('CP sharing review focus treatment', () => {
  it('gives both controls the shared focus ring instead of a private outline', () => {
    render(<CreativePartnerSharingReview {...props()} />);
    for (const label of [COPY.send, COPY.cancel]) {
      const button = screen.getByRole('button', { name: label });
      expect(button.className.split(' ')).toContain('focus-ring');
      expect(button.className).not.toContain('focus-visible:outline');
    }
  });

  it('labels the action fill in white, the pair the action token is measured against', () => {
    render(<CreativePartnerSharingReview {...props()} />);
    const send = screen.getByRole('button', { name: COPY.send });
    expect(send.className.split(' ')).toContain('bg-action');
    expect(send.className.split(' ')).toContain('text-on-action');
    expect(send.className).not.toContain('text-primary');
  });
});
