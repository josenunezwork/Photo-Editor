import { describe, expect, it } from 'vitest';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { projectSeriesReviewExpectationV1 } from './projectSeriesReview';

const item: AutomationJobItem = {
  jobId: 'job', ordinal: 0, attachmentId: 'attachment', documentRefId: 'ref', status: 'succeeded',
  startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
  libraryVersion: { version: 1, state: 'committed', versionId: 'prior-version', priorTileId: 'before', currentTileId: 'after', alternateVersionId: null, projectUpdatedAt: 10, at: 2 },
};
const project: LibraryProject = {
  id: 'project', name: 'Series', createdAt: 1, updatedAt: 11,
  documents: [{ id: 'ref', title: 'Portrait', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'after' }, revisionAtAdd: 3,
    versions: [{ id: 'prior-version', tileDocumentId: 'before', revisionAtSave: 2, savedAt: 10, estimatedBytes: 256 }] }],
};

describe('series review expected preimage', () => {
  it('binds the exact inspected head and reserved version without granting an action', () => {
    expect(projectSeriesReviewExpectationV1(item, project)).toEqual({
      expectedProjectUpdatedAt: 11, expectedHeadTileDocumentId: 'after', expectedHeadRevisionAtAdd: 3,
      expectedVersionTileDocumentId: 'before', expectedVersionRevisionAtSave: 2, expectedVersionSavedAt: 10,
    });
  });
  it('refuses later manual heads, removed/changed versions and unsettled targets', () => {
    for (const documents of [[], [{ ...project.documents[0], source: { kind: 'snapshot' as const, tileDocumentId: 'manual' } }],
      [{ ...project.documents[0], versions: [] }], [{ ...project.documents[0], versions: [{ ...project.documents[0].versions![0], tileDocumentId: 'different' }] }]]) {
      expect(projectSeriesReviewExpectationV1(item, { ...project, documents })).toBeNull();
    }
    expect(projectSeriesReviewExpectationV1({ ...item, status: 'running' }, project)).toBeNull();
    expect(projectSeriesReviewExpectationV1(item, null)).toBeNull();
  });
  it('does not reinterpret an already restored target as another reversible rollout', () => {
    expect(projectSeriesReviewExpectationV1({ ...item, libraryVersion: { ...item.libraryVersion!, state: 'put-back', currentTileId: 'before', alternateVersionId: 'saved-after' } }, project)).toBeNull();
  });
});
