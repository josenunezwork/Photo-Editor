import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProject } from '@/lib/library/types';

export type AskSetScopeChoice = 'tabs' | 'project' | 'selection';
export type { AskActiveScope } from '@/ui/automation/agentRun/creative/partner/scope/askSetScope';

export function initialAskSetScope(project: LibraryProject | undefined, selectedIds: readonly string[], sourceRefId?: string): AskSetScopeChoice {
  if (!project) return 'tabs';
  const selected = new Set(selectedIds);
  return project.documents.some(ref => ref.id !== sourceRefId && selected.has(ref.id)) ? 'selection' : 'project';
}

/**
 * The most photos one Ask set prepares. Every prepared photo keeps its working pixels for re-plan and Retry (about
 * 3 MB each), so a larger set is refused whole, before anything is read, and a project set is offered a project look.
 */
export const MAX_ASK_SET_PHOTOS = 300;

/** While a set is live its words change the drafts; words that name photos, a background or a match start a new set. */
export function startsNewAskSet(request: AskSetCompiledIntent | null): request is AskSetCompiledIntent {
  return request !== null && (request.backgroundFill !== null || request.toneMatch !== 'none' || request.referenceLook !== null
    || request.subjectFilter !== 'all' || request.scope !== 'auto');
}

/**
 * Whether one photo can stand for the set: the request runs wholly on this device and does the same to each photo by
 * itself. Matching reads the whole set, a subject filter may skip the first photo, and engine work has its own
 * first-photo approval with its own cost.
 */
export function canTryOneFirst(request: AskSetCompiledIntent | null, scope: AskSetScopeChoice, count: number): request is AskSetCompiledIntent {
  return request !== null && scope !== 'tabs' && count > 1 && count <= MAX_ASK_SET_PHOTOS
    && (request.backgroundFill !== null || request.directAdjustmentWords !== null)
    && request.engineStepWords === null && request.toneMatch === 'none' && request.referenceLook === null
    && request.subjectFilter === 'all' && !request.reuseCurrentLook;
}
