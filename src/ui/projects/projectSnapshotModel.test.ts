import { describe, expect, it } from 'vitest';
import { editableSnapshotDecision, pendingSnapshotMatches } from './projectSnapshotModel';

const base = { fidelity: 'editable' as const, estimatedBytes: 1, transientLimitExceeded: false, recordLimitExceeded: false, aggregateLimitExceeded: false, canSave: true };

describe('editableSnapshotDecision', () => {
  it('never silently downgrades an editable request', () => {
    expect(editableSnapshotDecision({ decision: 'offer-flattened', aggregateBytes: 1, requested: { ...base, canSave: false }, flattenedAlternative: { ...base, fidelity: 'flattened' } }).kind).toBe('confirm-flattened');
  });
  it('gives storage failures an actionable reason', () => {
    expect(editableSnapshotDecision({ decision: 'storage-unavailable', aggregateBytes: null, requested: { ...base, canSave: false }, flattenedAlternative: null })).toMatchObject({ kind: 'blocked' });
  });
  it('binds fallback consent to the assessed document revision', () => {
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-a', revision: 4 })).toBe(true);
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-b', revision: 4 })).toBe(false);
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-a', revision: 5 })).toBe(false);
  });
});
