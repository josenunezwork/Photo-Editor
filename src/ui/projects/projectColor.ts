import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';

/**
 * The canonical eight-swatch project color-tag map (tailwind-500 family) → hex.
 * The single source of truth consumed by every project surface: the browser-grid
 * {@link import('./ProjectCard').ProjectCard} dot, the Pro dock
 * {@link import('@/ui/panels/ProjectPanel').ProjectPanel} row dot, and the
 * {@link import('./ProjectDetail').ProjectDetail} swatch picker. Insertion order
 * is the swatch-row order in the detail view. Consolidated in IMP8 from the three
 * duplicated copies that had drifted apart across buckets.
 */
export const PROJECT_COLOR_HEX: Record<ProjectColorTag, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#3b82f6',
  purple: '#a855f7',
  pink: '#ec4899',
  gray: '#6b7280',
};

/**
 * The eight color tags in canonical swatch-row order (the {@link PROJECT_COLOR_HEX}
 * key order). The single ordered source consumed by the IMP9 hub color-tag filter
 * chips and any surface that needs to iterate the tags — matching the local
 * `Object.keys(PROJECT_COLOR_HEX)` derivation the `ProjectDetail` swatch picker
 * already uses, but typed and shared so filter/picker stay byte-identical in order.
 */
export const PROJECT_COLOR_TAGS = Object.keys(PROJECT_COLOR_HEX) as ProjectColorTag[];

/**
 * The subset of {@link PROJECT_COLOR_TAGS} actually assigned to at least one of
 * the given projects, returned in canonical swatch-row order. Drives the IMP10
 * hub color-filter row so it only ever renders dots the user can act on: a grid
 * with no tagged projects shows no dots at all (and the caller then also hides
 * the "All" reset, since there is nothing to filter). Pure — never mutates input.
 */
export function usedProjectColorTags(projects: readonly LibraryProject[]): ProjectColorTag[] {
  const used = new Set<ProjectColorTag>();
  for (const project of projects) {
    if (project.colorTag !== undefined) {
      used.add(project.colorTag);
    }
  }
  return PROJECT_COLOR_TAGS.filter((tag) => used.has(tag));
}
