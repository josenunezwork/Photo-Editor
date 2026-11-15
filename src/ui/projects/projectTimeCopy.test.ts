import { describe, expect, it } from 'vitest';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

describe('project time sentences', () => {
  it('joins standalone time labels after a verb without a second capital', () => {
    const now = 1_700_000_000_000;
    const justNow = formatRecentRelativeTime(now, now);
    expect(justNow).toBe('Just now');
    expect(PROJECT_CARD_COPY.edited(justNow)).toBe('Edited just now');
    expect(PROJECT_DETAIL_COPY.opened(justNow)).toBe('Opened just now');
    const earlier = formatRecentRelativeTime(now - 2 * 60 * 60_000, now);
    expect(PROJECT_CARD_COPY.edited(earlier)).toBe('Edited 2 hours ago');
    expect(PROJECT_DETAIL_COPY.opened(earlier)).toBe('Opened 2 hours ago');
    expect(PROJECT_CARD_COPY.edited(formatRecentRelativeTime(NaN, now))).toBe('Edited —');
  });
});
