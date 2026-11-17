import type { DocumentSortOrder } from './browserModel';
import { EMPTY_PROJECT_PHOTO_QUERY, type ProjectPhotoQuery } from './projectPhotoQueryModel';

export interface ProjectGridViewState {
  query: ProjectPhotoQuery;
  expanded: boolean;
  sort: DocumentSortOrder;
  selected: string[];
  selectionMode: boolean;
  scrollTop: number;
  size: number;
  square: boolean;
}
const PREFIX = 'gimpshop.projectGrid.v1:';
const defaults = (): ProjectGridViewState => ({ query: { ...EMPTY_PROJECT_PHOTO_QUERY }, expanded: false,
  sort: 'added', selected: [], selectionMode: false, scrollTop: 0, size: 1, square: false });

/** This projection contains local view preferences only, never file handles or image bytes. */
export function readProjectGridView(projectId: string): ProjectGridViewState {
  const state = defaults();
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFIX + projectId) ?? 'null');
    if (!value || typeof value !== 'object') return state;
    const saved = value as Record<string, unknown>;
    if (['added', 'capture', 'rating', 'title'].includes(String(saved.sort))) state.sort = saved.sort as DocumentSortOrder;
    if (Array.isArray(saved.selected)) state.selected = saved.selected.filter((id): id is string => typeof id === 'string' && id.length <= 256).slice(0, 10000);
    if (typeof saved.scrollTop === 'number' && Number.isFinite(saved.scrollTop)) state.scrollTop = Math.max(0, saved.scrollTop);
    if (saved.size === 0 || saved.size === 1 || saved.size === 2) state.size = saved.size;
    for (const key of ['expanded', 'square', 'selectionMode'] as const) if (typeof saved[key] === 'boolean') state[key] = saved[key];
    if (saved.query && typeof saved.query === 'object') {
      const query = saved.query as Record<string, unknown>;
      for (const key of Object.keys(state.query) as (keyof ProjectPhotoQuery)[]) {
        const candidate = query[key];
        if ((key === 'rating' && typeof candidate === 'number') || typeof candidate === typeof state.query[key]) Object.assign(state.query, { [key]: typeof candidate === 'string' ? candidate.slice(0, 512) : candidate });
      }
      if (!['any', 'pick', 'reject', 'unflagged'].includes(state.query.flag)) state.query.flag = 'any';
      if (!['any', 'unrated', 1, 2, 3, 4, 5].includes(state.query.rating)) state.query.rating = 'any';
      if (!['any', 'known', 'unknown'].includes(state.query.capture)) state.query.capture = 'any';
      if (!['any', 'snapshot', 'handle', 'remote-pending', 'remote-handle'].includes(state.query.source)) state.query.source = 'any';
      if (!['any', 'editable', 'flattened', 'unspecified'].includes(state.query.structure)) state.query.structure = 'any';
      if (!['any', 'recorded', 'none'].includes(state.query.versions)) state.query.versions = 'any';
    }
  } catch { /* View persistence is optional when local storage is unavailable. */ }
  return state;
}

export function writeProjectGridView(projectId: string, patch: Partial<ProjectGridViewState>): void {
  try { localStorage.setItem(PREFIX + projectId, JSON.stringify({ ...readProjectGridView(projectId), ...patch })); }
  catch { /* Browsing remains available when the local preference quota is full. */ }
}

export const PROJECT_GRID_SIZES = [
  { width: 132, height: 108 }, { width: 172, height: 140 }, { width: 236, height: 188 },
] as const;

export function gridArrowIndex(index: number, key: string, columns: number, count: number): number {
  const delta = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? columns : key === 'ArrowUp' ? -columns : 0;
  return Math.max(0, Math.min(count - 1, index + delta));
}
