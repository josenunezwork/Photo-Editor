import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

/**
 * Written only by `generalImageProjectReferences`. Kept here, with Ask, so the host can read whether a project has any
 * without importing the engine panel's code: that would make the two chunks load each other.
 */
export const rememberedByProject = new Map<string, readonly GeneralImageAsset[]>();

export function hasProjectReferences(projectId: string | null): boolean {
  return projectId !== null && (rememberedByProject.get(projectId)?.length ?? 0) > 0;
}
