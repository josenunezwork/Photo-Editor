/**
 * Where the check strip stands for a project, for the rest of this tab's session. Keeping a result or opening Ask
 * can remount the project page; the strip reopens from here on the photo it had reached. Nothing is stored.
 */
export interface CatalogueCheckSession {
  readonly jobId: string;
  /** The photo the strip should show first when it reopens; null starts at the first open check. */
  readonly refId: string | null;
}

const sessions = new Map<string, CatalogueCheckSession>();

export function readCatalogueCheckSession(projectId: string): CatalogueCheckSession | null {
  return sessions.get(projectId) ?? null;
}

export function rememberCatalogueCheckSession(projectId: string, session: CatalogueCheckSession | null): void {
  if (session) sessions.set(projectId, session);
  else sessions.delete(projectId);
}

const returns = new Map<string, CatalogueCheckSession>();

/** The strip a person left for Review, kept so closing Review after a page remount reopens the strip. */
export function rememberCatalogueCheckReturn(projectId: string, session: CatalogueCheckSession | null): void {
  if (session) returns.set(projectId, session);
  else returns.delete(projectId);
}

/** Returns and removes the pending return; a return for another job is dropped. */
export function takeCatalogueCheckReturn(projectId: string, jobId: string | null | undefined): CatalogueCheckSession | null {
  const found = returns.get(projectId) ?? null;
  returns.delete(projectId);
  return found && found.jobId === jobId ? found : null;
}
