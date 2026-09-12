import { describe, expect, it } from 'vitest';

import { contentAwareScaleCommitMatches, contentAwareScaleWorkIsCurrent } from './contentAwareScalePublication';

describe('content-aware scale deferred publication fence', () => {
  const document = { id: 'document-a', revision: 7 };
  const compositor = {};

  it('rejects a replacement document or a raster gesture after the busy yield', () => {
    const snapshot = { compositor, document };

    expect(contentAwareScaleWorkIsCurrent(snapshot, { compositor, document, rasterEditActive: false })).toBe(true);
    expect(contentAwareScaleWorkIsCurrent(snapshot, {
      compositor,
      document: { id: 'document-a', revision: 7 },
      rasterEditActive: false,
    })).toBe(false);
    expect(contentAwareScaleWorkIsCurrent(snapshot, { compositor, document, rasterEditActive: true })).toBe(false);
  });

  it('recognizes only the immediate next-revision store witness as publication', () => {
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 8 }, document)).toBe(true);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-a', revision: 7 }, document)).toBe(false);
    expect(contentAwareScaleCommitMatches({ documentId: 'document-b', revision: 8 }, document)).toBe(false);
  });
});
