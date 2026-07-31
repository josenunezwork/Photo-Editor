/**
 * Close every automation overlay before changing the Hub route, then move focus
 * into the newly visible project detail. Keeping this orchestration pure makes
 * the Jobs-to-project recovery path regression-testable without loading jobs.
 */
export function openJobProjectDestination(
  projectId: string,
  closeJobs: () => void,
  closeWorkspace: () => void,
  openDestination: (targetProjectId: string) => void,
  focusDestination: (targetProjectId: string) => void,
): void {
  closeJobs();
  closeWorkspace();
  openDestination(projectId);
  focusDestination(projectId);
}
