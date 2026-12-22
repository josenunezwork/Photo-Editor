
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
export const drafts = new Map<string, { readonly draft: ProjectBriefDraft; readonly status: ProjectBriefDraftStatus }>();
export const listeners = new Set<() => void>();
export function subscribeProjectBriefDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Null once everything typed for the project is stored. */
export function readProjectBriefDraftStatus(id: string): ProjectBriefDraftStatus | null { return drafts.get(id)?.status ?? null; }
