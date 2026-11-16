let handoff: { projectId: string; documentId: string | null } | null = null;

/** A project-grid Ask click stays bound to that project even when another photo was already open. */
export function rememberAskTriageProject(projectId: string | null, documentId: string | null): void {
  handoff = projectId ? { projectId, documentId } : null;
}
export function askTriageProjectForDocument(documentId: string | null): string | null {
  return handoff?.documentId === documentId ? handoff.projectId : null;
}
