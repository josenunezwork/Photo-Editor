import { fuzzyMatch, type FuzzyMatch, type MatchRange } from '@/lib/command/commandPaletteCore';
import type { RecentFileKind } from '@/lib/recent/recentFiles';
import { isPhotoSavedAlone } from './photoSavedAlone';
import { foldSearchCharacter } from './searchFold';
import type { LibraryProject } from './types';

/**
 * Pure hub-wide search over the already-hydrated library store.
 *
 * The whole project corpus lives in-memory (Zustand `libraryStore`, capped at
 * 4 MiB/project), so this module deliberately builds no index and does no
 * debouncing — it re-scans the passed-in projects on every keystroke. It reuses
 * the command-palette fuzzy matcher for names and has no React or store dependencies; it is unit-tested in isolation.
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
  /** The piece of work this row opens, by its `HubSearchRecent` id. */
  recentId: string;
}

/** A piece of recent work as the search reads it; the hub knows how each opens. */
export interface HubSearchRecent {
  readonly id: string;
  readonly name: string;
  readonly kind: RecentFileKind;
  readonly at: number;
  /** What the state it was made from is called ("harbor.png" under the saved "harbor"). */
  readonly underName?: string;
  /** The project photo this work is, or holds unsaved edits of. */
  readonly photo?: Readonly<{ projectId: string; refId: string }>;
}

export type HubSearchResult = HubSearchProjectResult | HubSearchDocumentResult | HubSearchRecentResult;

/** One heading in the results list and the chip that narrows to it. Every row belongs to exactly one. */
export type HubSearchKind = HubSearchResult['kind'] | 'notes';

/** The heading a row sits under. Chip totals, the kind filter and the rendered groups all read this. */
export function hubSearchResultGroup(result: HubSearchResult): HubSearchKind {
  return result.kind === 'project' && result.notesOnly ? 'notes' : result.kind;
}

/** Stable row identity, including distinct same-named file contexts in Recents. */
export function hubSearchResultId(result: HubSearchResult): string {
  if (result.kind === 'recent') {
    return `recent-${result.recentId}`;
  }
  return result.kind === 'document'
    ? `document-${result.projectId}-${result.refId}`
    : `project-${result.projectId}`;
}

/**
 * Tier bases, in the order the hub lists its groups: a page cut in any other order would show a later
 * group while hiding rows of an earlier one. The gaps exceed the score of any query a person can type.
 */
const TIER_PROJECT_NAME = 4_000_000;
const TIER_DOCUMENT_TITLE = 3_000_000;
const TIER_RECENT = 2_000_000;
const TIER_PROJECT_NOTES = 1_000_000;

/** Added to a row found with a kind word set aside ("harbor photo"), below every row matching all the words. */
const KIND_WORD_PENALTY = -10_000;
/** Work found by its own name comes before work found by the name of the file it was made from. */
const UNDER_PENALTY = -5_000;
/** Larger than the matcher's length bonus: of two equal matches, the project still in use comes first. */
const ARCHIVED_PENALTY = -1.5;

/** What people call each kind. Only whole words count: a prefix ("e", "exp") would list every export. */
const PHOTO_WORDS = ['photo', 'photos', 'image', 'images'];
const PROJECT_WORDS = ['project', 'projects'];
const RECENT_WORDS: Readonly<Record<RecentFileKind, readonly string[]>> = {
  image: PHOTO_WORDS,
  project: PROJECT_WORDS,
  export: ['export', 'exports'],
};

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

interface Folded {
  text: string;
  /** Original index of each folded character; null when folding moved nothing. */
  starts: readonly number[] | null;
}

/** `foldSearchCharacter` over the text, with where each folded character came from. */
function fold(text: string): Folded {
  if (/^[ -~]*$/.test(text)) return { text: text.toLowerCase(), starts: null };
  let out = '';
  const starts: number[] = [];
  let index = 0;
  for (const char of text) {
    const folded = foldSearchCharacter(char);
    out += folded;
    for (let unit = 0; unit < folded.length; unit += 1) starts.push(index);
    index += char.length;
  }
  return { text: out, starts };
}

/** Sort and join folded ranges, then move them onto the original text, keeping an accent with its letter. */
function originalRanges(ranges: readonly MatchRange[], { starts }: Folded, length: number): MatchRange[] {
  const out: Array<[number, number]> = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    let next = to;
    while (starts && next < starts.length && starts[next] === starts[to - 1]) next += 1;
    const start = starts ? starts[from]! : from;
    const end = starts ? starts[next] ?? length : to;
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/** Where `word` begins a word of `text`, else -1. */
function wordStart(text: string, word: string): number {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!) || !/[\p{L}\p{N}]/u.test(word[0]!)) return at;
  }
  return -1;
}

/** Every word typed begins some word of `text`, in any order. Scores below the same words typed in order. */
function matchWords(words: readonly string[], text: string): FuzzyMatch | null {
  const ranges: MatchRange[] = [];
  let score = 0;
  for (const word of words) {
    const at = wordStart(text, word);
    if (at === -1) return null;
    ranges.push([at, at + word.length]);
    score += word.length * 2;
  }
  return { score, ranges };
}

/** Match a short name: the palette's matcher, or the words in any order. A whole name typed out ranks first. */
function matchName(words: readonly string[], name: string): FuzzyMatch | null {
  const folded = fold(name);
  const phrase = words.join(' ');
  const match = fuzzyMatch(phrase, folded.text) ?? (words.length > 1 ? matchWords(words, folded.text) : null);
  if (!match) return null;
  const whole = folded.text.trim();
  const bonus = whole === phrase ? 20 : whole.replace(/\.[a-z0-9]{1,5}$/, '') === phrase ? 10 : 0;
  return { score: match.score + bonus, ranges: originalRanges(match.ranges, folded, name.length) };
}

/**
 * Match notes. Prose holds a word starting with nearly every letter, so the palette's initials rule
 * ("nl" for New Layer) would find almost any short query in it: here the typed text itself must appear.
 */
function matchNotes(words: readonly string[], notes: string): FuzzyMatch | null {
  const folded = fold(notes);
  const phrase = words.join(' ');
  const start = wordStart(folded.text, phrase);
  const at = start === -1 ? folded.text.indexOf(phrase) : start;
  const match = at === -1
    ? matchWords(words, folded.text)
    : { score: phrase.length * 4 + (start === -1 ? 0 : 4), ranges: [[at, at + phrase.length] as const] };
  return match && { score: match.score, ranges: originalRanges(match.ranges, folded, notes.length) };
}

/** The words left once those for a kind are set aside; empty when none was, or when nothing else was typed. */
function wordsBesideKind(words: readonly string[], kindWords: readonly string[]): readonly string[] {
  const rest = words.filter((word) => !kindWords.includes(word));
  return rest.length === words.length ? [] : rest;
}

/** Match a name on every word, or on the rest once a word for the row's own kind is set aside ("harbor photo"). */
function matchNamed(words: readonly string[], name: string, kindWords: readonly string[]): FuzzyMatch | null {
  const full = matchName(words, name);
  if (full) return full;
  const rest = wordsBesideKind(words, kindWords);
  if (rest.length === 0) return null;
  const match = matchName(rest, name);
  return match && { score: match.score + KIND_WORD_PENALTY, ranges: match.ranges };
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
  /** Match totals before a kind filter or page cap: the rows each group holds. */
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
  recents: readonly HubSearchRecent[] = [],
  kind: HubSearchKind | 'all' = 'all',
  limit = HUB_SEARCH_PAGE_SIZE,
): HubSearchPage {
  const scored = scoreLibrary(projects, query, recents);
  const kindTotals: Record<HubSearchKind, number> = { project: 0, document: 0, recent: 0, notes: 0 };
  for (const { result } of scored) {
    kindTotals[hubSearchResultGroup(result)] += 1;
  }
  const eligible = kind === 'all' ? scored : scored.filter(({ result }) => hubSearchResultGroup(result) === kind);

  return {
    results: eligible.slice(0, Math.max(HUB_SEARCH_PAGE_SIZE, limit)).map(({ result }) => result),
    total: eligible.length,
    kindTotals,
  };
}

/**
 * Search project names, notes, and document titles. Empty/whitespace queries
 * return `[]`. Results are ranked project-name > document-title > recent > notes, ties
 * broken by owning `updatedAt` descending, and capped at 20.
 */
export function searchLibrary(
  projects: readonly LibraryProject[],
  query: string,
  recents: readonly HubSearchRecent[] = [],
  kind: HubSearchKind | 'all' = 'all',
): HubSearchResult[] {
  return searchLibraryPage(projects, query, recents, kind).results;
}

/**
 * The whole ranked scan, sorted and *uncapped*. Private: every caller goes
 * through {@link searchLibraryPage}, so the cap is applied in exactly one place
 * and the total can never be measured against a different scan than the rows.
 */
function scoreLibrary(
  projects: readonly LibraryProject[],
  query: string,
  recents: readonly HubSearchRecent[],
): ScoredResult[] {
  const words = fold(query).text.split(' ').filter(Boolean);

  if (words.length === 0) {
    return [];
  }

  const onlyKindWord = words.length === 1 ? words[0]! : null;

  let scored: ScoredResult[] = [];
  let index = 0;
  let named = false;
  const photoWords = wordsBesideKind(words, PHOTO_WORDS);

  for (const project of projects) {
    if (project.deletedAt !== undefined) continue;
    const archived = project.archivedAt !== undefined;
    // One project-level row: prefer a name hit, else fall back to a notes hit.
    const nameMatch = matchNamed(words, project.name, PROJECT_WORDS);
    // The photo's own row opens it at once. "harbor project" still finds the project.
    const photoStandsForIt = !archived && isPhotoSavedAlone(project) && matchName(words, project.documents[0]!.title) !== null;

    if (nameMatch && !photoStandsForIt) {
      named = true;
      scored.push({
        result: {
          kind: 'project',
          projectId: project.id,
          title: project.name,
          titleRanges: nameMatch.ranges,
          score: TIER_PROJECT_NAME + nameMatch.score + (archived ? ARCHIVED_PENALTY : 0),
          ...(archived ? { archived: true as const } : {}),
        },
        updatedAt: project.updatedAt,
        index: index++,
      });
    } else if (project.notes && project.notes.trim().length > 0) {
      const notesMatch = matchNotes(words, project.notes);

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
            score: TIER_PROJECT_NOTES + notesMatch.score + (archived ? ARCHIVED_PENALTY : 0),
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
    // "harbor photos" also means the photos in the project called Harbor.
    const inNamedProject = photoWords.length > 0 && matchName(photoWords, project.name) !== null;
    // One row per matching document title or matched shop SKU / product metadata.
    for (const document of project.documents) {
      const titleMatch = matchNamed(words, document.title, PHOTO_WORDS)
        ?? (inNamedProject ? { score: KIND_WORD_PENALTY * 2, ranges: [] } : null);

      if (titleMatch) {
        named = true;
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
        const productMatch = productText ? matchNamed(words, productText, PHOTO_WORDS) : null;
        if (productMatch) {
          named = true;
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

  // Recent work and its kind are both searchable. The state it was made from has no row of its own: the hub offers it
  // on the work's row.
  for (const work of recents) {
    const kindWords = RECENT_WORDS[work.kind];
    const nameMatch = matchNamed(words, work.name, kindWords);
    const underMatch = work.underName === undefined ? null : matchNamed(words, work.underName, kindWords);
    const kindOnly = !nameMatch && !underMatch && onlyKindWord !== null && kindWords.includes(onlyKindWord);
    if (nameMatch || underMatch) named = true;
    if (!nameMatch && !underMatch && !kindOnly) continue;
    scored.push({
      result: {
        kind: 'recent',
        title: work.name,
        titleRanges: nameMatch?.ranges ?? [],
        ...(!nameMatch && underMatch ? { snippet: work.underName, snippetRanges: underMatch.ranges } : {}),
        recentId: work.id,
        score: TIER_RECENT + Math.max(nameMatch?.score ?? KIND_WORD_PENALTY, underMatch ? underMatch.score + UNDER_PENALTY : KIND_WORD_PENALTY),
      },
      updatedAt: work.at,
      index: index++,
    });
  }

  // "photos" or "projects" alone, with nothing so named, asks for that kind. When something is so named the
  // whole kind stays out, or it would bury the hit the person typed.
  if (!named && onlyKindWord !== null) {
    const wantsProjects = PROJECT_WORDS.includes(onlyKindWord);
    // Every project is about to be listed by name, so a notes row would be its second.
    if (wantsProjects) scored = scored.filter(({ result }) => hubSearchResultGroup(result) !== 'notes');
    if (wantsProjects || PHOTO_WORDS.includes(onlyKindWord)) {
      for (const project of projects) {
        if (project.deletedAt !== undefined) continue;
        const archived = project.archivedAt !== undefined;
        if (wantsProjects) {
          scored.push({
            result: {
              kind: 'project',
              projectId: project.id,
              title: project.name,
              titleRanges: [],
              score: TIER_PROJECT_NAME + (archived ? ARCHIVED_PENALTY : 0),
              ...(archived ? { archived: true as const } : {}),
            },
            updatedAt: project.updatedAt,
            index: index++,
          });
        } else if (!archived) {
          for (const document of project.documents) {
            scored.push({
              result: {
                kind: 'document',
                projectId: project.id,
                refId: document.id,
                title: document.title,
                titleRanges: [],
                projectName: project.name,
                score: TIER_DOCUMENT_TITLE,
              },
              updatedAt: project.updatedAt,
              index: index++,
            });
          }
        }
      }
    }
  }

  // One row per photo: a project photo's row opens it as Recents would, so its recent work needs no second one.
  const listed = new Set(scored.flatMap(({ result }) => result.kind === 'document' ? [hubSearchResultId(result)] : []));
  const repeated = new Set(recents.flatMap(({ id, photo }) => photo && listed.has(`document-${photo.projectId}-${photo.refId}`) ? [id] : []));
  if (repeated.size > 0) scored = scored.filter(({ result }) => result.kind !== 'recent' || !repeated.has(result.recentId));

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
