import { fuzzyMatch, type MatchRange } from '@/lib/command/commandPaletteCore';
import type { RecentFileEntry } from '@/lib/recent/recent';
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

interface HubSearchResultBase {
  /** Primary label to render (project name, or document title). */
  title: string;
  /** Highlight ranges within `title` (empty when matched via notes only). */
  titleRanges: readonly MatchRange[];
  /** ±40-char excerpt of `project.notes` around the first match. */
  snippet?: string;
  /** Highlight ranges within `snippet`, rebased to the snippet offset. */
  snippetRanges?: readonly MatchRange[];
  /** Composite ranking score (tier base + fuzzy score); higher sorts first. */
  score: number;
}

export interface HubSearchProjectResult extends HubSearchResultBase {
  kind: 'project';
  /** Owning project id — the detail or Archive jump target. */
  projectId: string;
  archived?: true;
  /** Found through its notes alone; the hub lists these last, under their own heading, not with name hits. */
  notesOnly?: true;
}

export interface HubSearchDocumentResult extends HubSearchResultBase {
  kind: 'document';
  /** Owning project id and document ref for the detail-view jump and tile flash. */
  projectId: string;
  refId: string;
  /** Owning project name, surfaced on document rows for context. */
  projectName: string;
}

export interface HubSearchRecentResult extends HubSearchResultBase {
  kind: 'recent';
  /** Original recent entry; activation stays on the existing reopen path. */
  recentEntry: RecentFileEntry;
  /** Recent file kind, rendered as context for same-name entries. */
  recentKind: RecentFileEntry['kind'];
  /** Listed only because the query is its whole kind word ("export"), so the kind word is the highlight. */
  kindOnly?: true;
}

export type HubSearchResult = HubSearchProjectResult | HubSearchDocumentResult | HubSearchRecentResult;

/** A searchable result family exposed by the Hub's result-kind filter. */
export type HubSearchKind = HubSearchResult['kind'];

/** Stable row identity, including distinct same-named file contexts in Recents. */
export function hubSearchResultId(result: HubSearchResult): string {
  if (result.kind === 'recent') {
    return `recent-${result.recentEntry.id}`;
  }
  return result.kind === 'document'
    ? `document-${result.projectId}-${result.refId}`
    : `project-${result.projectId}`;
}

/**
 * Tier bases. Each exceeds any realistic fuzzy score, so the tier strictly
 * dominates ranking (project names, document titles, notes, then recents) exactly
 * like `rankPaletteCommands`'s priority tiers.
 */
const TIER_PROJECT_NAME = 3_000;
const TIER_DOCUMENT_TITLE = 2_000;
const TIER_PROJECT_NOTES = 1_000;
const TIER_RECENT = 500;

/** Characters of context to keep on either side of the first notes match. */
const NOTES_SNIPPET_RADIUS = 40;

/** Default number of results returned before the hub asks for more. */
export const HUB_SEARCH_PAGE_SIZE = 20;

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

/** One capped page of results, plus how many rows actually matched. */
export interface HubSearchPage {
  /** The rows the hub renders at its current page limit. */
  results: HubSearchResult[];
  /** Every match the scan found, before the cap. `results.length` when nothing was cut. */
  total: number;
  /** Match totals before a kind filter or page cap, keyed by result family. */
  kindTotals: Readonly<Record<HubSearchKind, number>>;
}

/**
 * Search project names, notes, and document titles, returning both the capped
 * page the hub renders and the uncapped match count.
 *
 * The uncapped count is the point. `results.length` after the slice *is* the cap,
 * so a live region reading it announces forty matching projects as "20 search
 * results" with nothing saying the list was cut. One scan produces both answers,
 * so the rendered rows and the announced total cannot disagree and a keystroke
 * still walks the corpus exactly once.
 */
export function searchLibraryPage(
  projects: readonly LibraryProject[],
  query: string,
  recentEntries: readonly RecentFileEntry[] = [],
  kind: HubSearchKind | 'all' = 'all',
  limit = HUB_SEARCH_PAGE_SIZE,
): HubSearchPage {
  const scored = scoreLibrary(projects, query, recentEntries);
  const kindTotals: Record<HubSearchKind, number> = { project: 0, document: 0, recent: 0 };
  for (const { result } of scored) {
    kindTotals[result.kind] += 1;
  }
  const eligible = kind === 'all' ? scored : scored.filter(({ result }) => result.kind === kind);

  return {
    results: eligible.slice(0, Math.max(HUB_SEARCH_PAGE_SIZE, limit)).map(({ result }) => result),
    total: eligible.length,
    kindTotals,
  };
}

/**
 * Search project names, notes, and document titles. Empty/whitespace queries
 * return `[]`. Results are ranked project-name > document-title > notes, tied
 * broken by owning `updatedAt` descending, and capped at 20.
 */
export function searchLibrary(
  projects: readonly LibraryProject[],
  query: string,
  recentEntries: readonly RecentFileEntry[] = [],
  kind: HubSearchKind | 'all' = 'all',
): HubSearchResult[] {
  return searchLibraryPage(projects, query, recentEntries, kind).results;
}

/**
 * The whole ranked scan, sorted and *uncapped*. Private: every caller goes
 * through {@link searchLibraryPage}, so the cap is applied in exactly one place
 * and the total can never be measured against a different scan than the rows.
 */
function scoreLibrary(
  projects: readonly LibraryProject[],
  query: string,
  recentEntries: readonly RecentFileEntry[],
): ScoredResult[] {
  const trimmed = query.trim();

  if (trimmed.length === 0) {
    return [];
  }

  const scored: ScoredResult[] = [];
  let index = 0;

  for (const project of projects) {
    if (project.deletedAt !== undefined) continue;
    const archived = project.archivedAt !== undefined;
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
          ...(archived ? { archived: true as const } : {}),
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
            notesOnly: true,
            ...(archived ? { archived: true as const } : {}),
          },
          updatedAt: project.updatedAt,
          index: index++,
        });
      }
    }

    // An archived project can be found as a whole through its Archive row.
    if (archived) continue;
    // One row per matching document title or matched shop SKU / product metadata.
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
      } else if (document.product) {
        const productText = [document.product.sku, document.product.title, document.product.handle]
          .filter((part): part is string => Boolean(part && part.trim().length > 0))
          .join(' · ');
        const productMatch = productText ? fuzzyMatch(trimmed, productText) : null;
        if (productMatch) {
          const { snippet, snippetRanges } = notesSnippet(productText, productMatch.ranges);
          scored.push({
            result: {
              kind: 'document',
              projectId: project.id,
              refId: document.id,
              title: document.title,
              titleRanges: [],
              snippet,
              snippetRanges,
              projectName: project.name,
              score: TIER_DOCUMENT_TITLE + productMatch.score,
            },
            updatedAt: project.updatedAt,
            index: index++,
          });
        }
      }
    }
  }

  // Recent names and their explicit file types are both searchable. Entries are
  // intentionally not deduped against project/document rows: a local recent and
  // a Library document with the same name have different opening destinations.
  for (const entry of recentEntries) {
    const nameMatch = fuzzyMatch(trimmed, entry.name);
    // The kind word is hidden from the row's title, so only the whole word counts:
    // a prefix ("e", "exp") listed every recent export with nothing highlighted.
    const kindMatch = entry.kind.toLowerCase() === trimmed.toLowerCase()
      ? fuzzyMatch(trimmed, entry.kind)
      : null;
    const match = nameMatch && kindMatch
      ? nameMatch.score >= kindMatch.score ? nameMatch : kindMatch
      : nameMatch ?? kindMatch;

    if (match) {
      scored.push({
        result: {
          kind: 'recent',
          title: entry.name,
          titleRanges: nameMatch ? nameMatch.ranges : [],
          recentEntry: entry,
          recentKind: entry.kind,
          score: TIER_RECENT + match.score,
          ...(nameMatch ? {} : { kindOnly: true as const }),
        },
        updatedAt: entry.timestamp,
        index: index++,
      });
    }
  }

  return scored.sort((a, b) => {
    if (b.result.score !== a.result.score) {
      return b.result.score - a.result.score;
    }

    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }

    return a.index - b.index;
  });
}
