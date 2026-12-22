// Vocabulary of the project page's copy: one word per idea, so a person never has to translate.

import { describe, expect, it } from 'vitest';

import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

describe('project page words', () => {
  it('calls holding a version "Pin", never "Keep", which belongs to drafts', () => {
    expect(PROJECT_DETAIL_COPY.pinVersion('v2')).toBe('Pin v2');
    expect(PROJECT_DETAIL_COPY.unpinVersion('v2')).toBe('Unpin v2');
    expect(PROJECT_DETAIL_COPY.pinVersionTooltip).toBe('Pin this version so it is never removed automatically');
    expect(PROJECT_DETAIL_COPY.unpinVersionTooltip).toBe('Pinned. Click to unpin; it can then be replaced when space runs out.');
    expect(PROJECT_DETAIL_COPY.versionPinnedBadge).toBe('Pinned');
  });

  it('says one retry in one voice: Try Again, with Save Again and Try Failed Again where the object matters', () => {
    expect(PROJECT_DETAIL_COPY.openRetry).toBe('Try Again');
    expect(PROJECT_DETAIL_COPY.notesRetry).toBe('Save Again');
    expect(PROJECT_DOCUMENT_SELECTION_COPY.retry).toBe('Try Failed Again');
    expect(PROJECT_DETAIL_COPY.openLinkedPermissionDenied).toContain('Click Try Again and grant access');
    for (const word of [PROJECT_DETAIL_COPY.openRetry, PROJECT_DETAIL_COPY.notesRetry, PROJECT_DOCUMENT_SELECTION_COPY.retry, PROJECT_DETAIL_COPY.openLinkedPermissionDenied]) expect(word).not.toMatch(/Retry/);
  });
});
