/**
 * Ask offers "Make These Consistent" as a starting point; the project page owns the flow. This entry-safe channel
 * carries only the project id across that boundary.
 */
export const PROJECT_METHODS_LAUNCH = 'Make These Consistent';
export const PROJECT_METHODS_LAUNCH_HINT = 'Prove one method on a few samples, then run it on the rest. Nothing changes until you keep a result.';

let pending: string | null = null;
const listeners = new Set<() => void>();

export function requestProjectMethods(projectId: string): void {
  pending = projectId;
  for (const listener of listeners) listener();
}
export function takeProjectMethodsRequest(projectId: string): boolean {
  if (pending !== projectId) return false;
  pending = null;
  return true;
}
export function subscribeProjectMethodsRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
