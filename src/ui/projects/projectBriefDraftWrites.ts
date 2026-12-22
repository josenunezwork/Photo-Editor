import { useLibraryStore } from '@/state/libraryStore';
import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { type ProjectBriefDraft, type ProjectBriefDraftStatus, drafts, listeners } from '@/ui/projects/projectBriefDrafts';

export const decisionNotes = new Map<string, string>();
let releaseUnloadGuard: (() => void) | null = null;

/** A draft for a deleted project can never be saved, so it must not hold the prompt. */
function hasDraftForExistingProject(): boolean {
  return useLibraryStore.getState().projects.some(project => drafts.has(project.id));
}

export function changed(): void {
  if (drafts.size > 0) releaseUnloadGuard ??= registerUnloadGuard(hasDraftForExistingProject);
  else { releaseUnloadGuard?.(); releaseUnloadGuard = null; }
  for (const listener of [...listeners]) listener();
}
export function readProjectBriefDraft(id: string): ProjectBriefDraft | undefined { return drafts.get(id)?.draft; }
export function retainProjectBriefDraft(id: string, draft: ProjectBriefDraft, status: ProjectBriefDraftStatus): void {
  drafts.set(id, { draft, status });
  changed();
}
/** Moves a draft on only while it is still the newest one: an older save must not speak for later words. */
export function markProjectBriefDraft(id: string, draft: ProjectBriefDraft, status: ProjectBriefDraftStatus): void {
  if (drafts.get(id)?.draft === draft) retainProjectBriefDraft(id, draft, status);
}
export function discardProjectBriefDraft(id: string, expected?: ProjectBriefDraft): void {
  const current = drafts.get(id);
  if (!current || (expected !== undefined && current.draft !== expected)) return;
  drafts.delete(id);
  changed();
}

/** A decision typed but not recorded, kept while the row is closed. */
export function readProjectDecisionNote(id: string): string { return decisionNotes.get(id) ?? ''; }
export function retainProjectDecisionNote(id: string, note: string): void {
  if (note) decisionNotes.set(id, note);
  else decisionNotes.delete(id);
}
