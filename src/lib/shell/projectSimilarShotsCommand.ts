/**
 * Live "Group Similar Shots" toggle published by the open project page so
 * Search Commands can find and run it without coupling the command palette to
 * project views or adding an automation command.
 */
export interface ProjectSimilarShotsCommand {
  readonly active: boolean;
  readonly canGroup: boolean;
  readonly toggle: () => void;
}

let current: ProjectSimilarShotsCommand | null = null;
const listeners = new Set<() => void>();

export function publishProjectSimilarShotsCommand(command: ProjectSimilarShotsCommand): () => void {
  current = command;
  listeners.forEach(listener => listener());
  return () => {
    if (current !== command) return;
    current = null;
    listeners.forEach(listener => listener());
  };
}

export function getProjectSimilarShotsCommand(): ProjectSimilarShotsCommand | null {
  return current;
}

export function subscribeProjectSimilarShotsCommand(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
