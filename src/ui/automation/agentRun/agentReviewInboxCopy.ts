/**
 * Copy for the hub's Review section.
 *
 * Presentation only: nothing here reads or grants authority, and the projection
 * in `@/lib/automation/agent/review/agentReviewInbox` remains the single source
 * of what is actually waiting.
 */

import { countNoun } from '@/lib/shell/copyFormat';

/**
 * The empty card, in the product's own words.
 *
 * The sentence it replaced described what the section does NOT do, in two record
 * families a first-hour user has never produced ("Deferred Agent Run decisions
 * and repair offers are not included yet."). The title now states the state and
 * the body names what WILL appear here first, keeping the honest lower-bound
 * caveat as its second clause rather than its whole content.
 */
export const AGENT_REVIEW_INBOX_EMPTY_COPY = Object.freeze({
  title: 'Nothing is waiting on you',
  body:
    'Agent Run decisions and Jobs that need attention appear here. '
    + 'Deferred decisions and repair offers are not included yet.',
});

/**
 * What the section's live region says.
 *
 * Empty at zero rows on purpose: the region carries the ARRIVAL of waiting work,
 * never the section's own ambient body. Before this, `aria-live` sat on the whole
 * scroller, so merely opening Review re-announced its two static sentences.
 */
export function agentReviewInboxCountAnnouncement(count: number): string {
  if (count <= 0) return '';

  return count === 1
    ? '1 item is waiting on you.'
    : `${countNoun(count, 'item')} are waiting on you.`;
}
