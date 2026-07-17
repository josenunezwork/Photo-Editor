/**
 * Pure view helpers for the IMP7 Projects browser (see `ProjectsBrowser.tsx`).
 * Kept in a dedicated module — separate from the React component — so the sort /
 * filter / cover-thumbnail logic is unit-testable in the Node vitest env, exactly
 * as the Home recents grid factors its logic into `recentAssetView.ts`.
 */

import type { LibraryProject } from '@/lib/library/types';

/**
 * Newest-updated-first ordering, matching `useLibraryStore`'s persisted sort. The
 * store already keeps `projects` in this order; sorting again here keeps the
 * helper self-contained (and correct for callers that pass an unsorted list).
 */
export function sortProjects(projects: readonly LibraryProject[]): LibraryProject[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Client-side name substring filter for the browser's Filter input. Matching is
 * case-insensitive and whitespace-trimmed; an empty query returns every project
 * (a copy, so callers never mutate the store array).
 */
export function filterProjects(
  projects: readonly LibraryProject[],
  query: string,
): LibraryProject[] {
  const needle = query.trim().toLowerCase();

  if (needle.length === 0) {
    return [...projects];
  }

  return projects.filter((project) => project.name.toLowerCase().includes(needle));
}

/**
 * The cover thumbnail for a project card: the most-recently-added document that
 * actually has a thumbnail. Returns `null` when the project is empty or none of
 * its documents captured a preview (the card then renders the folder glyph). The
 * input `documents` order is not mutated — `addedAt` is compared explicitly so a
 * caller's ordering never changes the result.
 */
export function pickCoverThumbnail(project: LibraryProject): string | null {
  let best: { addedAt: number; thumbnail: string } | null = null;

  for (const document of project.documents) {
    if (document.thumbnail === null) {
      continue;
    }

    if (best === null || document.addedAt > best.addedAt) {
      best = { addedAt: document.addedAt, thumbnail: document.thumbnail };
    }
  }

  return best?.thumbnail ?? null;
}
