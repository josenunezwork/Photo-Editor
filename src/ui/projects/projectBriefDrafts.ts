import { registerUnloadGuard } from '@/lib/platform/unloadGuard';
import { useLibraryStore } from '@/state/libraryStore';

export interface ProjectBriefDraft {
  readonly objective: string;
  readonly keep: string;
  readonly avoid: string;
  readonly successChecks: string;
}

/** `blocked`: the words cannot be stored as they stand. `failed`: storing them was tried and refused. */
export type ProjectBriefDraftStatus = 'queued' | 'saving' | 'blocked' | 'failed';

// Unsaved text belongs to the project, rather than to its disclosure's mount. The project page reads only the status,
// so this file sits with the page: from the editor's folder the page would download Ask's surfaces for it.
const drafts = new Map<string, { readonly draft: ProjectBriefDraft; readonly status: ProjectBriefDraftStatus }>();
const decisionNotes = new Map<string, string>();
const listeners = new Set<() => void>();
let releaseUnloadGuard: (() => void) | null = null;

/** A draft for a deleted project can never be saved, so it must not hold the prompt. */
function hasDraftForExistingProject(): boolean {
  return useLibraryStore.getState().projects.some(project => drafts.has(project.id));
}

function changed(): void {
  if (drafts.size > 0) releaseUnloadGuard ??= registerUnloadGuard(hasDraftForExistingProject);
  else { releaseUnloadGuard?.(); releaseUnloadGuard = null; }
  for (const listener of [...listeners]) listener();
}

export function subscribeProjectBriefDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function readProjectBriefDraft(id: string): ProjectBriefDraft | undefined { return drafts.get(id)?.draft; }
/** Null once everything typed for the project is stored. */
export function readProjectBriefDraftStatus(id: string): ProjectBriefDraftStatus | null { return drafts.get(id)?.status ?? null; }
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
