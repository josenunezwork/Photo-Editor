import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

/** Written only by `generalImageProjectReferences`. Kept apart so Ask can read whether there are any without the engine's code. */
export const rememberedByProject = new Map<string, readonly GeneralImageAsset[]>();

export function hasProjectReferences(projectId: string | null): boolean {
  return projectId !== null && (rememberedByProject.get(projectId)?.length ?? 0) > 0;
}
