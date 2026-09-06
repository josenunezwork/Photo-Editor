import { expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { createProjectSeriesPreparationInputV1, type ProjectSeriesIntentChoiceV1 } from './projectSeriesIntent';
const project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 10, documents: ['canary', 'target'].map((id) => ({ id, title: id, width: 64, height: 64, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `${id}-saved` }, revisionAtAdd: id === 'canary' ? 4 : 2 })) };
const choice: ProjectSeriesIntentChoiceV1 = { intentId: 'intent', manifestId: 'manifest', revision: 1, canaryDocumentRefId: 'canary', orderedOtherTargetIds: ['target'], excludedRefIds: [], preserveMoodRefIds: ['target'], neutralPatches: [], comparableLightingConfirmed: true };
it('requires explicit comparable lighting confirmation and binds the exact newly saved canary head', () => {
  expect(createProjectSeriesPreparationInputV1(project, 'assignment', 'digest', { ...choice, comparableLightingConfirmed: false })).toBeNull();
  const input = createProjectSeriesPreparationInputV1(project, 'assignment', 'digest', choice)!;
  expect(input.heads[0]).toMatchObject({ documentRefId: 'canary', headTileId: 'canary-saved', snapshotRevision: 4 });
  expect(input.intent.preserveMoodRefIds).toEqual(['target']);
  expect(input.intent.groups[0].targetRefIds).toEqual(['canary', 'target']);
});
it('refuses missing source revisions, duplicate members, canary reuse and scope widening', () => {
  expect(createProjectSeriesPreparationInputV1({ ...project, documents: [{ ...project.documents[0], revisionAtAdd: undefined }, project.documents[1]] }, 'assignment', 'digest', choice)).toBeNull();
  for (const orderedOtherTargetIds of [['target', 'target'], ['canary'], ['foreign'], Array.from({ length: 24 }, (_, i) => `target${i}`)]) {
    expect(createProjectSeriesPreparationInputV1(project, 'assignment', 'digest', { ...choice, orderedOtherTargetIds })).toBeNull();
  }
});
