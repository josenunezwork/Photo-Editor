import { describe, expect, it } from 'vitest';

import { createProjectIntentPlanV1, projectIntentToolClassification, type ProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  projectIntentPlanFilename,
  projectIntentPlanningContextForProject,
  projectIntentReviewLanes,
  validateProjectIntentPlanForProject,
} from './projectIntentPlanningModel';

function document(id: string, source: LibraryDocumentRef['source'], revisionAtAdd?: number): LibraryDocumentRef {
  return { id, title: `${id}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, source, addedAt: 1, revisionAtAdd };
}

function project(documents: LibraryDocumentRef[], updatedAt = 7): LibraryProject {
  return { id: 'project-1', name: 'Summer / Campaign', createdAt: 1, updatedAt, documents };
}

function plan(sourceProject: LibraryProject): ProjectIntentPlanV1 {
  return createProjectIntentPlanV1({
    project: { id: sourceProject.id, version: sourceProject.updatedAt },
    targets: [{ id: 'first', version: 3 }, { id: 'third', version: null }],
    representativeTargetId: 'first',
    replayableBatch: {
      classification: projectIntentToolClassification('gimpshop.run_project_batch'),
      lookPresetSnapshots: [],
      recipe: { id: 'batch', name: 'Batch', description: 'A reviewed batch.', loop: 'product-cleanup', tags: ['project'], steps: [{ type: 'apply-photo-action', action: 'denoise' }] },
    },
    oneOffActions: [
      { id: 'once', toolName: 'gimpshop.apply_recipe', arguments: { recipeId: 'portrait' }, classification: projectIntentToolClassification('gimpshop.apply_recipe') },
      { id: 'read', toolName: 'gimpshop.get_status', arguments: {}, classification: projectIntentToolClassification('gimpshop.get_status') },
    ],
    capabilityGaps: [{ id: 'gap', capability: 'No local subject replacement operation is available.' }],
  });
}

describe('project intent planning model', () => {
  it('captures only selected eligible targets in project order and preserves null revisions', () => {
    const sourceProject = project([
      document('first', { kind: 'snapshot', tileDocumentId: 'first-tile' }, 3),
      document('unavailable', { kind: 'placeholder', reason: 'remote-pending' }, 4),
      document('third', { kind: 'handle', handle: {} as FileSystemFileHandle }),
    ]);

    expect(projectIntentPlanningContextForProject(sourceProject, ['third', 'unavailable', 'first'], 'third')).toEqual({
      project: { id: 'project-1', version: 7 },
      representativeTargetId: 'third',
      targets: [{ id: 'first', version: 3 }, { id: 'third', version: null }],
    });
    expect(() => projectIntentPlanningContextForProject(sourceProject, ['first'], 'third')).toThrow(/representative target/i);
    expect(() => projectIntentPlanningContextForProject(sourceProject, ['unavailable'], 'unavailable')).toThrow(/at least one available/i);
  });

  it('rejects stale project versions, stale target revisions, invalid membership, and order drift', () => {
    const sourceProject = project([
      document('first', { kind: 'snapshot', tileDocumentId: 'first-tile' }, 3),
      document('second', { kind: 'snapshot', tileDocumentId: 'second-tile' }, 4),
      document('third', { kind: 'handle', handle: {} as FileSystemFileHandle }),
    ]);
    const artifact = plan(sourceProject);
    expect(validateProjectIntentPlanForProject(sourceProject, artifact)).toEqual([]);
    expect(validateProjectIntentPlanForProject({ ...sourceProject, updatedAt: 8 }, artifact)).toContain('This project changed after this intent plan was created.');
    expect(validateProjectIntentPlanForProject({ ...sourceProject, documents: [{ ...sourceProject.documents[0]!, revisionAtAdd: 4 }, ...sourceProject.documents.slice(1)] }, artifact))
      .toContain('Project target “first” changed revision since planning.');
    expect(validateProjectIntentPlanForProject({ ...sourceProject, documents: [sourceProject.documents[2]!, sourceProject.documents[0]!, sourceProject.documents[1]!] }, artifact))
      .toContain('This project intent plan target order no longer matches the project.');
    expect(validateProjectIntentPlanForProject({ ...sourceProject, documents: sourceProject.documents.filter((entry) => entry.id !== 'third') }, artifact))
      .toContain('Project target “third” is missing.');
    expect(validateProjectIntentPlanForProject({ ...sourceProject, documents: sourceProject.documents.map((entry) => entry.id === 'third' ? { ...entry, source: { kind: 'placeholder', reason: 'remote-pending' } } : entry) }, artifact))
      .toContain('Project target “third” is unavailable.');

    const outsideRepresentative = { ...artifact, representativeTargetId: 'not-a-target' };
    expect(validateProjectIntentPlanForProject(sourceProject, outsideRepresentative)).toContain('representativeTargetId must identify one ordered target.');
    expect(validateProjectIntentPlanForProject(sourceProject, { ...artifact, targets: [artifact.targets[0]!, artifact.targets[0]!] })).toContain('targets must have unique ids.');
    expect(validateProjectIntentPlanForProject(sourceProject, { ...artifact, planFingerprint: 'not-a-valid-fingerprint' })).toContain('planFingerprint does not match the plan contents.');
  });

  it('partitions a detached plan into review-only lanes without execution authority', () => {
    const sourceProject = project([
      document('first', { kind: 'snapshot', tileDocumentId: 'first-tile' }, 3),
      document('third', { kind: 'handle', handle: {} as FileSystemFileHandle }),
    ]);
    const artifact = plan(sourceProject);
    const lanes = projectIntentReviewLanes(artifact);
    expect(lanes.replayableBatch?.classification.replay).toBe('batch-safe');
    expect(lanes.oneTimeReview.map((action) => action.id)).toEqual(['once']);
    expect(lanes.planningOnlyReads.map((action) => action.id)).toEqual(['read']);
    expect(lanes.capabilityGaps).toEqual([{ id: 'gap', capability: 'No local subject replacement operation is available.' }]);
    expect(lanes).not.toHaveProperty('execute');

    artifact.oneOffActions[0]!.arguments.recipeId = 'mutated';
    artifact.capabilityGaps[0]!.capability = 'mutated';
    artifact.replayableBatch!.recipe.name = 'mutated';
    expect(lanes.oneTimeReview[0]?.arguments).toEqual({ recipeId: 'portrait' });
    expect(lanes.capabilityGaps[0]?.capability).toBe('No local subject replacement operation is available.');
    expect(lanes.replayableBatch?.recipe.name).toBe('Batch');
  });

  it('creates a safe deterministic JSON export filename', () => {
    expect(projectIntentPlanFilename(' Summer / Café: Campaign ')).toBe('gimpshop-project-intent-summer-cafe-campaign.json');
    expect(projectIntentPlanFilename('../../')).toBe('gimpshop-project-intent-project.json');
    expect(projectIntentPlanFilename('A'.repeat(200))).toBe(`gimpshop-project-intent-${'a'.repeat(80)}.json`);
  });
});
