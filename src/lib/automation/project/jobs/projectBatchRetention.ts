import type { LibraryProject } from '@/lib/library/types';
import type { AutomationJobItem, AutomationJobPlan } from './types';

/** A paused recipe may continue only from the exact project revision its own settled saves produced. */
export function projectBatchRetentionPreimage(plan: AutomationJobPlan, project: LibraryProject | null, items: readonly AutomationJobItem[]): LibraryProject | null {
  const retained = items.filter(item => item.status === 'succeeded' && item.projectResult);
  if (!project || retained.length === 0) return project;
  for (const item of retained) {
    const ref = project.documents.find(ref => ref.id === item.documentRefId);
    if (ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== item.projectResult!.tileDocumentId) throw new Error('A saved recipe result changed. Review the project before continuing.');
  }
  const latest = Math.max(...retained.map(item => item.projectResult!.projectUpdatedAt));
  if (project.updatedAt !== latest) throw new Error('This project changed after the recipe saved its results.');
  const original = /^project-updated-at:(\d+)$/.exec(plan.recipeVersion);
  return original ? { ...project, updatedAt: Number(original[1]) } : project;
}
