import { describe, expect, it } from 'vitest';
import { seriesStatusCopy, type SeriesDisplayStatus } from '@/ui/automation/agentRun/creative/partner/series/seriesView';
import { SERIES_COPY } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import { CONTEXT_COPY } from '@/ui/automation/agentRun/creative/partner/context/contextCopy';
import { DEMONSTRATION_RANGE_COPY } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationRangeCopy';
import { FOLLOW_THIS_EDIT_FAILURE_COPY } from '@/ui/automation/agentRun/creative/partner/demonstration/followThisEditCopy';
import { ACTIVITY_COPY } from './activityCopy';

const SERIES_STATUSES: readonly SeriesDisplayStatus[] = ['ready', 'not-started', 'preparing', 'unavailable', 'needs-decision', 'failed',
  'saved', 'saving', 'save-refused', 'save-not-started', 'unknown', 'put-back', 'put-back-refused', 'putting-back', 'unchanged', 'excluded'];

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [];
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('one status vocabulary for Activity and Series', () => {
  it('names each shared photo state in Series review exactly as the Activity card does', () => {
    const pairs: ReadonlyArray<readonly [SeriesDisplayStatus, string]> = [
      ['ready', ACTIVITY_COPY.draft], ['preparing', ACTIVITY_COPY.developingDraft], ['needs-decision', ACTIVITY_COPY.needsDecision],
      ['unknown', ACTIVITY_COPY.unknown], ['saved', ACTIVITY_COPY.saved], ['put-back', ACTIVITY_COPY.putBack],
      ['unchanged', ACTIVITY_COPY.unchanged], ['failed', ACTIVITY_COPY.failed],
    ];
    for (const [status, activityWords] of pairs) expect(seriesStatusCopy(status)).toBe(activityWords);
    expect(seriesStatusCopy('needs-decision')).toBe('Needs you');
    expect(SERIES_COPY.attention).toBe(ACTIVITY_COPY.attention);
  });

  it('keeps every Series status distinct and free of record-keeping words', () => {
    const words = SERIES_STATUSES.map(seriesStatusCopy);
    expect(new Set(words).size).toBe(SERIES_STATUSES.length);
    for (const line of words) expect(line).not.toMatch(/unconfirmed|recommendation|committed|confirmed|restored/i);
  });

  it('keeps internal words out of the Context, range and follow-this-edit lines', () => {
    for (const line of strings(CONTEXT_COPY)) expect(line).not.toMatch(/companion|inclusion|eligible/i);
    for (const line of strings(DEMONSTRATION_RANGE_COPY)) expect(line).not.toMatch(/check attempt/i);
    expect(FOLLOW_THIS_EDIT_FAILURE_COPY({ origin: 'assignment', reason: 'provider-unavailable' } as Parameters<typeof FOLLOW_THIS_EDIT_FAILURE_COPY>[0])).not.toMatch(/model provider/i);
    // What is shared stays explicit: adding context still says no model request is sent.
    expect(CONTEXT_COPY.handoffReviewed).toMatch(/sends no model request/);
  });
});
