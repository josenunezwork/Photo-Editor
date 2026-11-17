import { describe, expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { projectAutomationSelection } from './projectAutomationSelection';
import { validateProjectAutomationPlan } from './projectAutomationModel';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/recipes';

const project = { id: 'p', name: 'Photos', createdAt: 1, updatedAt: 1, documents: Array.from({ length: 20 }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 1, height: 1, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
})) } satisfies LibraryProject;

describe('project automation selection', () => {
  it('reviews exactly the three selected photos in project order, including hidden selections', () => {
    const ids = projectAutomationSelection(project, ['photo-8', 'photo-1', 'photo-4']);
    const validation = validateProjectAutomationPlan(project, BUILT_IN_AUTOMATION_RECIPES[0], {}, ids);
    expect(validation.errors).toEqual([]);
    expect(validation.plan?.documentRefIds).toEqual(['photo-1', 'photo-4', 'photo-8']);
    expect(validation.plan?.sourceSummary.map(source => source.refId)).toEqual(ids);
    expect(validation.plan?.sourceCounts.readySnapshots).toBe(3);
  });
  it('uses the whole project only when nothing was selected', () => {
    expect(projectAutomationSelection(project, [])).toHaveLength(20);
  });
  it('refuses a stale selection instead of widening it to the project', () => {
    const ids = projectAutomationSelection(project, ['missing']);
    expect(validateProjectAutomationPlan(project, BUILT_IN_AUTOMATION_RECIPES[0], {}, ids).plan).toBeNull();
  });
});
