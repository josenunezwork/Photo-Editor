import { describe, expect, it } from 'vitest';
import type { ProjectSnapshotCapacityAssessment } from '@/lib/library/projectDocuments';
import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { editableSnapshotDecision, pendingSnapshotMatches, snapshotStorageUnavailableMessage } from './projectSnapshotModel';

const base = { fidelity: 'editable' as const, estimatedBytes: 1, transientLimitExceeded: false, recordLimitExceeded: false, aggregateLimitExceeded: false, canSave: true };

const assessments: ProjectSnapshotCapacityAssessment[] = [
  { decision: 'offer-flattened', aggregateBytes: 1, requested: { ...base, canSave: false }, flattenedAlternative: { ...base, fidelity: 'flattened' } },
  { decision: 'storage-unavailable', aggregateBytes: null, requested: { ...base, canSave: false }, flattenedAlternative: null },
  { decision: 'blocked', aggregateBytes: 1, requested: { ...base, canSave: false }, flattenedAlternative: null },
];

describe('editableSnapshotDecision', () => {
  it('never silently downgrades an editable request', () => {
    expect(editableSnapshotDecision(assessments[0]!).kind).toBe('confirm-flattened');
  });
  it('gives storage failures an actionable reason', () => {
    expect(editableSnapshotDecision(assessments[1]!)).toMatchObject({ kind: 'blocked' });
  });
  it('speaks in Projects words, never "Library snapshot"', () => {
    for (const assessment of assessments) {
      const decision = editableSnapshotDecision(assessment);
      const message = 'message' in decision ? decision.message : '';
      expect(message).not.toMatch(/Library|snapshot/i);
      expect(message.length).toBeGreaterThan(0);
    }
    const flattened = editableSnapshotDecision(assessments[0]!);
    expect('message' in flattened && flattened.message).toContain('Save it flattened');
    const blocked = editableSnapshotDecision(assessments[2]!);
    expect('message' in blocked && blocked.message).toContain('Save Project As');
  });
  it('passes a measured blocked message through unchanged', () => {
    expect(editableSnapshotDecision({ ...assessments[2]!, blockedMessage: 'measured' })).toEqual({ kind: 'blocked', message: 'measured' });
  });
  it('binds fallback consent to the assessed document revision', () => {
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-a', revision: 4 })).toBe(true);
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-b', revision: 4 })).toBe(false);
    expect(pendingSnapshotMatches({ documentId: 'doc-a', revision: 4 }, { id: 'doc-a', revision: 5 })).toBe(false);
  });
});

describe('snapshotStorageUnavailableMessage', () => {
  const web = { window: null, files: null } as unknown as PlatformHost;
  const desktop = { window: null, files: { reveal: () => undefined } } as unknown as PlatformHost;
  it('tells a browser user which setting to change', () => {
    expect(snapshotStorageUnavailableMessage(web)).toMatch(/browser settings/);
  });
  it('gives the desktop app an action that exists there', () => {
    const message = snapshotStorageUnavailableMessage(desktop);
    expect(message).not.toMatch(/browser/i);
    expect(message).toMatch(/Quit and reopen/);
  });
});
