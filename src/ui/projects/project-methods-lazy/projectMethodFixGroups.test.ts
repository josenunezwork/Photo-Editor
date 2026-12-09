import { describe, expect, it } from 'vitest';
import type { ProjectMethodFix, ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { isProjectMethodFixGroup, projectMethodFixGroups } from './projectMethodFixGroups';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';

const head = (tile: string, versions = 0) => ({ tileDocumentId: tile, revisionAtAdd: 1, versionCount: versions });

function photo(id: string, tile = `tile-${id}`, versions = 0): LibraryDocumentRef {
  return { id, title: id, width: 10, height: 10, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: tile },
    ...(versions ? { versions: Array.from({ length: versions }, () => ({})) } : {}) } as unknown as LibraryDocumentRef;
}

function checkRow(ordinal: number, id: string, token: string): ProjectMethodResultRow {
  return { ordinal, documentRefId: id, state: 'needs-check', reason: token, failure: { failures: [token] } };
}

function readyRow(ordinal: number, id: string): ProjectMethodResultRow {
  return { ordinal, documentRefId: id, state: 'changed', reason: null, hasCandidate: true };
}

function fix(ordinal: number, id: string, kind: ProjectMethodFixKind, fixed = head(`tile-${id}`), recorded = fixed, jobId = 'job-1'): ProjectMethodFix {
  return { jobId, ordinal, documentRefId: id, kind, recordedHead: recorded, fixedHead: fixed, decidedAt: 1 };
}

describe('projectMethodFixGroups', () => {
  const rows = [
    checkRow(0, 'a', 'overlay-text'), checkRow(1, 'b', 'overlay-text'), checkRow(2, 'c', 'overlay-text'),
    checkRow(3, 'd', 'more-than-one-product'), readyRow(4, 'e'), readyRow(5, 'f'), readyRow(6, 'g'),
  ];
  const documents = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => photo(id));

  it('groups set-aside photos by the check that sent them to Review, from two photos up', () => {
    const result = projectMethodFixGroups({ jobId: 'job-1', rows, documents, fixes: [
      fix(0, 'a', 'left-out'), fix(1, 'b', 'original'), fix(3, 'd', 'left-out'), fix(4, 'e', 'original'), fix(5, 'f', 'left-out'),
    ] });
    expect(result.groups.map(group => group.groupKey)).toEqual(['fixes:overlay-text', 'fixes:ready']);
    const [text, ready] = result.groups;
    expect(text!.kind).toBe('overlay-text');
    expect(text!.rows.map(row => row.documentRefId)).toEqual(['a', 'b']);
    expect([...text!.fromFixes.kinds]).toEqual([['a', 'left-out'], ['b', 'original']]);
    expect(ready!.kind).toBe('other-check');
    expect(ready!.title).toBe(TEACH_COPY.fixesReadyGroupTitle);
    expect(ready!.rows.map(row => row.documentRefId)).toEqual(['e', 'f']);
    expect(result.groups.every(isProjectMethodFixGroup)).toBe(true);
    expect(result.editedCount).toBe(0);
    expect([...result.fixedPhotoIds].sort()).toEqual(['a', 'b', 'd', 'e', 'f']);
  });

  it('offers nothing below the threshold', () => {
    const result = projectMethodFixGroups({ jobId: 'job-1', rows, documents, fixes: [fix(0, 'a', 'left-out'), fix(3, 'd', 'original'), fix(4, 'e', 'left-out')] });
    expect(result.groups).toEqual([]);
  });

  it('ignores records for another run, a different photo at the ordinal, a voided head, or a missing photo', () => {
    const moved = photo('b', 'tile-b-later', 1);
    const result = projectMethodFixGroups({ jobId: 'job-1', rows, documents: documents.map(ref => ref.id === 'b' ? moved : ref).filter(ref => ref.id !== 'c'), fixes: [
      fix(0, 'a', 'left-out'),
      fix(1, 'b', 'left-out'),
      fix(2, 'c', 'left-out'),
      fix(0, 'x', 'left-out', head('tile-x'), head('tile-x'), 'job-2'),
      { ...fix(1, 'a', 'original'), ordinal: 1 },
    ] });
    expect(result.groups).toEqual([]);
  });

  it('never preselects a hand or Ask fix, whose current version is the edit, and counts it instead', () => {
    const edited = ['a', 'b'].map(id => photo(id, `tile-${id}-fixed`, 1));
    const result = projectMethodFixGroups({ jobId: 'job-1', rows, documents: [...edited, ...documents.slice(2)], fixes: [
      fix(0, 'a', 'by-hand', head('tile-a-fixed', 1), head('tile-a')),
      fix(1, 'b', 'ask', head('tile-b-fixed', 1), head('tile-b')),
      fix(2, 'c', 'left-out'),
    ] });
    expect(result.groups).toEqual([]);
    expect(result.editedCount).toBe(2);
    expect([...result.fixedPhotoIds].sort()).toEqual(['a', 'b', 'c']);
  });

  it('tells a fix group from a Need-a-check group', () => {
    expect(isProjectMethodFixGroup(undefined)).toBe(false);
    expect(isProjectMethodFixGroup({ kind: 'overlay-text', groupKey: 'overlay-text', title: 't', fix: '', canRetryWithSettings: false, rows: [] })).toBe(false);
  });
});
