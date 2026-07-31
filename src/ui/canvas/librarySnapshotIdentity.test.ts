import { describe, expect, it } from 'vitest';

import { bumpRevision, createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { librarySnapshotIdentityMatches } from './CanvasView';

describe('librarySnapshotIdentityMatches', () => {
  it('rejects a same-ID replacement and revision change for a fenced capture', () => {
    const layer = createRasterLayer({ name: 'Layer', width: 2, height: 2 });
    const expected = createDocument({ id: 'document-a', name: 'A', width: 2, height: 2, layers: [layer] });
    const request = {
      documentId: expected.id,
      expectedDocument: expected,
      expectedRevision: expected.revision,
    };

    expect(librarySnapshotIdentityMatches(expected, expected, request)).toBe(true);
    expect(librarySnapshotIdentityMatches(bumpRevision(expected), expected, request)).toBe(false);
  });
});
