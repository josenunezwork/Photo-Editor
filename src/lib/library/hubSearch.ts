import { fuzzyMatch, type MatchRange } from '@/lib/command/commandPaletteCore';
import type { LibraryProject } from './types';

/**
 * Pure hub-wide search over the already-hydrated library store.
 *
 * The whole project corpus lives in-memory (Zustand `libraryStore`, capped at
 * 4 MiB/project), so this module deliberately builds no index and does no
 * debouncing — it re-scans the passed-in projects on every keystroke. It reuses
 * the command-palette fuzzy matcher for consistent highlighting and has no React
 * or store dependencies; it is unit-tested in isolation.
 */

export interface HubSearchResult {
  /** Whether this row points at a project (name/notes) or a single document. */
  kind: 'project' | 'document';
  /** Owning project id — the jump target for both kinds. */
  projectId: string;
  /** Document ref id when `kind === 'document'`, so the hub can flash the tile. */
  refId?: string;
  /** Primary label to render (project name, or document title). */
  title: string;
  /** Highlight ranges within `title` (empty when matched via notes only). */
  titleRanges: readonly MatchRange[];
  /** Owning project name, surfaced on document rows for context. */
  projectName?: string;
  /** ±40-char excerpt of `project.notes` around the first match. */
  snippet?: string;
  /** Highlight ranges within `snippet`, rebased to the snippet offset. */
  snippetRanges?: readonly MatchRange[];
  /** Composite ranking score (tier base + fuzzy score); higher sorts first. */
  score: number;
}

/**
 * Tier bases. Each exceeds any realistic fuzzy score, so the tier strictly
 * dominates ranking (all project-name hits above all document-title hits above
 * all notes hits) exactly like `rankPaletteCommands`'s priority tiers.
 */
const TIER_PROJECT_NAME = 3_000;
const TIER_DOCUMENT_TITLE = 2_000;
const TIER_PROJECT_NOTES = 1_000;

/** Characters of context to keep on either side of the first notes match. */
const NOTES_SNIPPET_RADIUS = 40;

/** Hard cap on returned results. */
const MAX_HUB_SEARCH_RESULTS = 20;

interface ScoredResult {
  result: HubSearchResult;
  /** Owning project's `updatedAt`, used as the recency tiebreak. */
  updatedAt: number;
  /** Preserves discovery order for a fully-stable final sort. */
  index: number;
}

/**
 * Build the ±40-char notes snippet around the first matched character and
 * rebase every match range into the snippet's coordinate space.
 */
function notesSnippet(
  notes: string,
  ranges: readonly MatchRange[],
): { snippet: string; snippetRanges: MatchRange[] } {
  const firstMatch = ranges[0]?.[0] ?? 0;
  const start = Math.max(0, firstMatch - NOTES_SNIPPET_RADIUS);
  const end = Math.min(notes.length, firstMatch + NOTES_SNIPPET_RADIUS);
  const snippet = notes.slice(start, end);
  const snippetRanges: MatchRange[] = [];

  for (const [rangeStart, rangeEnd] of ranges) {
    const clippedStart = Math.max(rangeStart, start);
    const clippedEnd = Math.min(rangeEnd, end);

    if (clippedEnd > clippedStart) {
      snippetRanges.push([clippedStart - start, clippedEnd - start]);
    }
  }

  return { snippet, snippetRanges };
}

/**
 * Search project names, notes, and document titles. Empty/whitespace queries
 * return `[]`. Results are ranked project-name > document-title > notes, tied
 * broken by owning `updatedAt` descending, and capped at 20.
 */
export function searchLibrary(
  projects: readonly LibraryProject[],
  query: string,
): HubSearchResult[] {
  const trimmed = query.trim();

  if (trimmed.length === 0) {
    return [];
  }

  const scored: ScoredResult[] = [];
  let index = 0;

  for (const project of projects) {
    // One project-level row: prefer a name hit, else fall back to a notes hit.
    const nameMatch = fuzzyMatch(trimmed, project.name);

    if (nameMatch) {
      scored.push({
        result: {
          kind: 'project',
          projectId: project.id,
          title: project.name,
          titleRanges: nameMatch.ranges,
          score: TIER_PROJECT_NAME + nameMatch.score,
        },
        updatedAt: project.updatedAt,
        index: index++,
      });
    } else if (project.notes && project.notes.trim().length > 0) {
      const notesMatch = fuzzyMatch(trimmed, project.notes);

      if (notesMatch) {
        const { snippet, snippetRanges } = notesSnippet(project.notes, notesMatch.ranges);
        scored.push({
          result: {
            kind: 'project',
            projectId: project.id,
            title: project.name,
            titleRanges: [],
            snippet,
            snippetRanges,
            score: TIER_PROJECT_NOTES + notesMatch.score,
          },
          updatedAt: project.updatedAt,
          index: index++,
        });
      }
    }

    // One row per matching document title.
    for (const document of project.documents) {
      const titleMatch = fuzzyMatch(trimmed, document.title);

      if (titleMatch) {
        scored.push({
          result: {
            kind: 'document',
            projectId: project.id,
            refId: document.id,
            title: document.title,
            titleRanges: titleMatch.ranges,
            projectName: project.name,
            score: TIER_DOCUMENT_TITLE + titleMatch.score,
          },
          updatedAt: project.updatedAt,
          index: index++,
        });
      }
    }
  }

  return scored
    .sort((a, b) => {
      if (b.result.score !== a.result.score) {
        return b.result.score - a.result.score;
      }

      if (b.updatedAt !== a.updatedAt) {
        return b.updatedAt - a.updatedAt;
      }

      return a.index - b.index;
    })
    .slice(0, MAX_HUB_SEARCH_RESULTS)
    .map(({ result }) => result);
}
