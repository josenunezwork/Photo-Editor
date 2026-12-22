// Vocabulary of the project page's copy: one word per idea, so a person never has to translate.

import { describe, expect, it } from 'vitest';

import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

describe('project page words', () => {
  it('calls holding a version "Pin", never "Keep", which belongs to drafts', () => {
    expect(PROJECT_DETAIL_COPY.pinVersion('v2')).toBe('Pin v2');
    expect(PROJECT_DETAIL_COPY.unpinVersion('v2')).toBe('Unpin v2');
    expect(PROJECT_DETAIL_COPY.pinVersionTooltip).toBe('Pin this version so it is never removed automatically');
    expect(PROJECT_DETAIL_COPY.unpinVersionTooltip).toBe('Pinned. Click to unpin; it can then be replaced when space runs out.');
    expect(PROJECT_DETAIL_COPY.versionPinnedBadge).toBe('Pinned');
  });
});
