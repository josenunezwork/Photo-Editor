import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';
import { PROJECT_COLOR_TAGS } from '@/model/projectColorTags';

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
 * The eight color tags in canonical swatch-row order, re-exported for the project
 * surfaces that already import this module. The list itself is
 * {@link import('@/model/projectColorTags').PROJECT_COLOR_TAGS} — it has consumers
 * in `src/lib`, which may not import `src/ui`. `projectColor.test.ts` asserts the
 * {@link PROJECT_COLOR_HEX} key order equals it, so the picker's swatch row and the
 * hub filter chips cannot drift apart.
 */
export { PROJECT_COLOR_TAGS };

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
