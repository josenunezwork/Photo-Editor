export interface ProjectBriefDraft {
  readonly objective: string;
  readonly keep: string;
  readonly avoid: string;
  readonly successChecks: string;
}

// Unsaved text belongs to the project, rather than to its disclosure's mount.
const drafts = new Map<string, ProjectBriefDraft>();
export function readProjectBriefDraft(id: string): ProjectBriefDraft | undefined { return drafts.get(id); }
export function retainProjectBriefDraft(id: string, draft: ProjectBriefDraft): void { drafts.set(id, draft); }
export function discardProjectBriefDraft(id: string, expected?: ProjectBriefDraft): void {
  if (expected === undefined || drafts.get(id) === expected) drafts.delete(id);
}
