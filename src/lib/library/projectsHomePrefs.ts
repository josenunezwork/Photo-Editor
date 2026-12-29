/**
 * How the Projects list is shown on this device: tiles or a list, and which projects are pinned. Kept beside the
 * library rather than in a project's row, so pinning never counts as an edit. Safety copies carry the pins beside the project.
 * The hub reads this at start-up, so it holds no more than that.
 */
import { createLocalRecordList, isStoredTime, localStorageOrNull } from './localRecordList';
import type { LibraryProject } from './types';

export type ProjectsView = 'tiles' | 'list';

export const PROJECTS_VIEW_STORAGE_KEY = 'gimpshop.projectsView.v1';
export const PROJECT_PINS_STORAGE_KEY = 'gimpshop.projectPins.v1';
export const MAX_PROJECT_PINS = 200;

type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;
interface ProjectPin { readonly at: number; readonly projectId: string; readonly projectCreatedAt: number }

const pins = createLocalRecordList<ProjectPin>({
  key: PROJECT_PINS_STORAGE_KEY,
  field: 'pins',
  limit: MAX_PROJECT_PINS,
  keepAll: true,
  parse: value => {
    if (!value || typeof value !== 'object') return null;
    const { at, projectId, projectCreatedAt } = value as Record<string, unknown>;
    return isStoredTime(at) && typeof projectId === 'string' && projectId && isStoredTime(projectCreatedAt)
      ? { ...value, at, projectId, projectCreatedAt } : null;
  },
  identity: pin => `${pin.projectId}:${pin.projectCreatedAt.toString()}`,
});

export const subscribeProjectPins = pins.subscribe;
export const readProjectPins = pins.read;

export function projectIsPinned(list: readonly ProjectPin[], project: ProjectKey): boolean {
  return list.some(pin => pin.projectId === project.id && pin.projectCreatedAt === project.createdAt);
}

/** False when this device refused the write, when another version wrote the list, or when it is full. */
export function setProjectPinned(project: ProjectKey, pinned: boolean, now = Date.now()): boolean {
  const current = pins.read();
  const rest = current.filter(pin => pin.projectId !== project.id || pin.projectCreatedAt !== project.createdAt);
  if (!pinned) return rest.length === current.length || pins.write(rest);
  if (rest.length >= MAX_PROJECT_PINS) return false;
  return pins.write([{ at: now, projectId: project.id, projectCreatedAt: project.createdAt }, ...rest]);
}

/** Written when a project starts from a setup that names a look or a brand kit; its page then offers them. */
export const PROJECT_START_STORAGE_PREFIX = 'gimpshop.projectStart.v1:';
export const projectStartKey = (project: ProjectKey): string => `${PROJECT_START_STORAGE_PREFIX}${project.id}:${project.createdAt.toString()}`;
export function hasProjectStart(project: ProjectKey): boolean {
  try { return (localStorageOrNull()?.getItem(projectStartKey(project)) ?? null) !== null; } catch { return false; }
}

/** Pinned projects first; each half keeps the order it came in. */
export function pinnedFirst(projects: readonly LibraryProject[], list: readonly ProjectPin[]): LibraryProject[] {
  if (list.length === 0) return [...projects];
  const on = new Set(projects.filter(project => projectIsPinned(list, project)));
  return [...projects.filter(project => on.has(project)), ...projects.filter(project => !on.has(project))];
}

export function readProjectsView(): ProjectsView {
  try { return localStorageOrNull()?.getItem(PROJECTS_VIEW_STORAGE_KEY) === 'list' ? 'list' : 'tiles'; } catch { return 'tiles'; }
}

export function writeProjectsView(view: ProjectsView): void {
  try { localStorageOrNull()?.setItem(PROJECTS_VIEW_STORAGE_KEY, view); } catch { /* The choice lasts until reload. */ }
}
