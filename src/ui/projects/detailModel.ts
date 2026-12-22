/**
 * Pure formatting / derivation helpers for the IMP7 Projects-browser detail view
 * (see `ProjectDetail.tsx`). Kept out of the React component — exactly like
 * `browserModel.ts` factors the grid logic — so the metadata-label building,
 * notes-counter threshold, and source-badge mapping are unit-testable in the Node
 * vitest env with no DOM. Every number rendered here is honest and local: it is
 * derived from data the app already stores on this device (see `projectStats.ts`),
 * never from telemetry.
 */

import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { MAX_LIBRARY_PROJECT_NOTES_CHARS } from '@/lib/library/libraryDb';
import { formatProjectBytes } from '@/lib/library/projectStats';
import type { BrowserStorageEstimate } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef, LibraryProject, LibraryProjectBriefV1 } from '@/lib/library/types';

import {
  documentCamera,
  documentCapturedAt,
  documentFlag,
  documentRating,
  filterDocumentsByCull,
  type DocumentCullFilter,
  isProjectPhoto,
} from './browserModel';
import { projectPhotoQueryActive, type ProjectPhotoQuery } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY, projectPhotoCullTooltip } from './projectPhotoQueryCopy';
import { PROJECT_FOOTER_COPY as FOOTER_COPY } from './projectDetailCopy';

/**
 * The notes counter appears only once the user is within this many characters of
 * the hard cap, matching the brief ("a counter near the cap"). Below the
 * threshold the counter stays hidden so the textarea reads clean.
 */
export const NOTES_COUNTER_WINDOW = 500;

/**
 * True once the notes length is within {@link NOTES_COUNTER_WINDOW} characters of
 * the 10,000-char cap — i.e. the character counter should be shown. Pure; the cap
 * is injectable for tests but defaults to the shared library constant.
 */
export function shouldShowNotesCounter(
  length: number,
  cap: number = MAX_LIBRARY_PROJECT_NOTES_CHARS,
): boolean {
  if (!Number.isFinite(length) || length < 0) {
    return false;
  }
  return length >= cap - NOTES_COUNTER_WINDOW;
}

/** Characters still available before the notes cap (never negative). */
export function notesCharsRemaining(
  length: number,
  cap: number = MAX_LIBRARY_PROJECT_NOTES_CHARS,
): number {
  const used = Number.isFinite(length) && length > 0 ? length : 0;
  return Math.max(0, cap - used);
}

/** The source-badge label for a document tile, partitioned by ref source kind. */
export function documentSourceBadge(ref: LibraryDocumentRef): string {
  switch (ref.source.kind) {
    case 'handle':
    case 'folder':
      return 'File';
    case 'snapshot':
      return 'Snapshot';
    case 'placeholder':
      return 'On another device';
  }
}

/**
 * Whether a document tile renders a source badge at all (IMP10 D2). Only the two
 * notable provenances earn one — a linked file (browser handle or desktop folder,
 * "File") and a remote placeholder ("On another device"); the common snapshot
 * tile shows none, so the badge reads as a signal rather than universal chrome.
 * Pairs with {@link documentSourceBadge}, which still supplies the label when shown.
 */
export function shouldShowSourceBadge(ref: LibraryDocumentRef): boolean {
  return ref.source.kind === 'handle' || ref.source.kind === 'folder' || ref.source.kind === 'placeholder';
}

/**
 * Whether the collapsible Notes disclosure defaults open (IMP10 D1). Open iff the
 * project already carries notes, so an existing note is visible on entry while a
 * fresh project keeps the section collapsed and the documents grid higher up.
 * Whitespace-only notes count as empty. Pure so the default is pinned by tests.
 */
export function notesDefaultOpen(notes: string | null | undefined): boolean {
  return typeof notes === 'string' && notes.trim().length > 0;
}

/** The first line with words in it: what a closed Notes row shows. Null when there is none. */
export function firstTextLine(text: string): string | null {
  return text.split(/\r\n?|\n/u).map(line => line.trim()).find(line => line.length > 0) ?? null;
}

/** What a closed Instructions for Ask row shows: the goal, or the first instruction when no goal is set. */
export function projectBriefPreview(brief: Pick<LibraryProjectBriefV1, 'objective' | 'keep' | 'avoid' | 'successChecks'>): string | null {
  return firstTextLine([brief.objective, ...brief.keep, ...brief.avoid, ...brief.successChecks].join('\n'));
}

/** How many instructions the closed row leaves out beside the one {@link projectBriefPreview} shows. */
export function projectBriefMoreCount(brief: Pick<LibraryProjectBriefV1, 'objective' | 'keep' | 'avoid' | 'successChecks'>): number {
  return Math.max(0, [brief.objective, ...brief.keep, ...brief.avoid, ...brief.successChecks].filter(line => line.trim()).length - 1);
}

/**
 * The accessible star-rating label for a document tile (IMP9 culling). Reads the
 * validated 1–5 rating via {@link documentRating}; unrated / invalid documents
 * read "Unrated" and a single star reads "1 star". Pure display text — the tile's
 * `data-project-doc-rating="0..5"` attribute is set from the raw value elsewhere.
 */
export function ratingLabel(ref: LibraryDocumentRef): string {
  const rating = documentRating(ref);
  if (rating === null) {
    return 'Unrated';
  }
  return rating === 1 ? '1 star' : `${rating.toString()} stars`;
}

/**
 * The pick/reject badge label for a document tile (IMP9 culling), or `null` when
 * the document is unflagged so the tile renders no flag badge. Mirrors
 * {@link documentSourceBadge} but stays optional because `flag` is optional.
 */
export function flagBadge(ref: LibraryDocumentRef): 'Pick' | 'Reject' | null {
  switch (documentFlag(ref)) {
    case 'pick':
      return 'Pick';
    case 'reject':
      return 'Reject';
    case null:
      return null;
  }
}

/** A document tile's EXIF capture facts, already formatted for display. */
export interface CaptureLine {
  /** Short local capture date, e.g. “5/17/2024”. */
  value: string;
  /** The capturing camera, or `null` when neither make nor model was readable. */
  camera: string | null;
}

/**
 * The EXIF capture facts for a document tile (IMP17), or `null` when the file
 * carried no readable capture time — the tile then renders no capture row at
 * all rather than an em-dash placeholder, keeping mixed grids quiet.
 *
 * Deliberately plain text with no tooltip: the tile's existing metadata rows
 * ("Opened …", "N edits since added") are muted static lines, and wrapping this
 * one in a Radix tooltip would add a focusable tab stop to every tile in the
 * grid — a real cost in the culling flow for a decorative detail. The date is
 * shown rather than the full timestamp because a shoot's tiles would otherwise
 * all read the same minute; ordering is what the capture sort is for.
 */
export function captureLine(ref: LibraryDocumentRef): CaptureLine | null {
  const capturedAt = documentCapturedAt(ref);

  if (capturedAt === null) {
    return null;
  }

  return {
    value: new Date(capturedAt).toLocaleDateString(),
    camera: documentCamera(ref),
  };
}

/**
 * The next rating when the user clicks star number `star` (1–5) on a tile's
 * rating control (IMP9 culling): clicking the currently-set star clears the
 * rating (returns `null`, the "click same star clears" rule), otherwise it sets
 * the clicked star. Pure so the toggle semantics are pinned by unit tests.
 */
export function nextRatingForStarClick(current: number | null, star: number): number | null {
  return current === star ? null : star;
}

/**
 * The next flag when the user clicks a tile's flag toggle (IMP9 culling): the
 * cycle is none → pick → reject → none, so a single control reaches every state.
 */
export function cycleDocumentFlag(current: 'pick' | 'reject' | null): 'pick' | 'reject' | null {
  switch (current) {
    case null:
      return 'pick';
    case 'pick':
      return 'reject';
    case 'reject':
      return null;
  }
}

/** One cull-filter chip: its filter value, visible label, and stable react key. */
export interface CullFilterOption {
  value: DocumentCullFilter;
  label: string;
  key: string;
}

/**
 * The ordered cull-filter chips for the documents grid (`data-doc-cull-filter`):
 * All / Picks / Rejects then ★1–★5, matching the swatch-row idiom. Exported so
 * the row's contents are unit-testable and reused verbatim by the component.
 */
export const CULL_FILTER_OPTIONS: readonly CullFilterOption[] = [
  { value: 'all', label: 'All', key: 'all' },
  { value: 'picks', label: 'Picks', key: 'picks' },
  { value: 'rejects', label: 'Rejects', key: 'rejects' },
  { value: 1, label: '★1', key: 'star-1' },
  { value: 2, label: '★2', key: 'star-2' },
  { value: 3, label: '★3', key: 'star-3' },
  { value: 4, label: '★4', key: 'star-4' },
  { value: 5, label: '★5', key: 'star-5' },
];

/**
 * The empty-state paragraph shown when an active cull filter matches no
 * documents (`data-doc-filter-empty`), mirroring the ProjectsSection grammar
 * ("No projects match …"). Never shown for the `all` filter — that path uses the
 * "no documents yet" empty state instead — but a copy is returned for totality.
 */
export function cullFilterEmptyMessage(cull: DocumentCullFilter): string {
  switch (cull) {
    case 'all':
      return 'No documents yet.';
    case 'picks':
      return 'No picks yet.';
    case 'rejects':
      return 'No rejects yet.';
    default:
      return `No documents rated ★${cull.toString()} or higher.`;
  }
}

/**
 * Whether a hub search hit lands on a document the active cull filter is hiding,
 * so the detail must clear the filter before it can show the hit.
 *
 * Activating a document result sets the section, selects the project and sets
 * the flash id. When the detail is ALREADY open on that project, `project.id`
 * does not change and the per-project effect that resets the filter never
 * re-runs — so a hit the filter excludes renders no tile at all: the scroll
 * finds nothing, the flash never appears, and the user, just told the document
 * lives in this project, is left staring at a narrowed grid with no explanation.
 *
 * True only when the ref really belongs to this project and the filter is what
 * is hiding it; a visible hit, an unfiltered grid, and an id from somewhere else
 * all leave the filter alone.
 */
export function searchHitNeedsFilterReset(
  documents: readonly LibraryDocumentRef[],
  cull: DocumentCullFilter,
  refId: string | null,
): boolean {
  if (refId === null || cull === 'all') {
    return false;
  }
  if (!documents.some((ref) => ref.id === refId)) {
    return false;
  }
  return !filterDocumentsByCull(documents, cull).some((ref) => ref.id === refId);
}

/**
 * The Cull tooltip, which names the set the lightbox will actually walk.
 *
 * Cull opens on the documents the grid is showing, in the grid's order. With no
 * filter on, that is the whole project; once a filter narrows the grid, "the
 * photos" would be a promise the overlay does not keep, so the tooltip counts
 * what it will walk.
 * Sentence case, no terminal period (a single-sentence tooltip).
 */
export function cullTooltip(cull: DocumentCullFilter, shownCount: number): string {
  return projectPhotoCullTooltip(cull !== 'all', shownCount);
}

/**
 * The batch-export button label for the active cull filter: "Export picks" when
 * the Picks filter is on (the design brief's named action), otherwise the
 * generic "Export shown" over whatever the filter is currently displaying.
 */
export function batchExportLabel(cull: DocumentCullFilter): string {
  return cull === 'picks' ? 'Export picks' : 'Export shown';
}

/** Query labels describe the exact shown set; the legacy cull helpers retain their caller contract. */
export function photoQueryCullTooltip(query: ProjectPhotoQuery, shownCount: number, photosOnly = false): string {
  return projectPhotoCullTooltip(projectPhotoQueryActive(query), shownCount, photosOnly);
}

export function photoQueryBatchExportButtonLabel(query: ProjectPhotoQuery): string {
  return query.flag === 'pick' ? PROJECT_PHOTO_QUERY_COPY.exportPicksButton : PROJECT_PHOTO_QUERY_COPY.exportShownButton;
}

export function photoQueryBatchExportLabel(query: ProjectPhotoQuery): string {
  return query.flag === 'pick' ? PROJECT_PHOTO_QUERY_COPY.exportPicks : PROJECT_PHOTO_QUERY_COPY.exportShown;
}

export function projectContainsOnlyPhotos(documents: readonly LibraryDocumentRef[]): boolean {
  return documents.length > 0 && documents.every(isProjectPhoto);
}

export function projectFooterSummary(project: LibraryProject, sizeBytes: number | null, now = Date.now()) {
  const count = project.documents.length;
  const updated = relativeAbsoluteTime(project.updatedAt, now);
  return {
    count: FOOTER_COPY.count(count, projectContainsOnlyPhotos(project.documents)),
    size: sizeBytes === null ? null : FOOTER_COPY.size(formatProjectBytes(sizeBytes)),
    edited: updated.absolute ? FOOTER_COPY.edited(updated.relative) : null,
    editedAt: updated.absolute,
  };
}

/** The storage bar shows under the footer only when space is getting low (80% or more used); otherwise it is in Details. */
export function showProjectStorageMeter(storage: BrowserStorageEstimate | null): boolean {
  return storage !== null && storage.quotaBytes > 0 && storage.usageBytes / storage.quotaBytes >= 0.8;
}

/**
 * Where "Your browser may clear saved projects…" goes: never on the desktop app or once the browser granted
 * persistence; under the footer beside the storage bar when space is low; otherwise inside Details, so it is never
 * dropped, only moved out of the way.
 */
export function projectStorageEvictionPlacement(storage: BrowserStorageEstimate | null, persisted: boolean | null,
  desktop: boolean): 'footer' | 'details' | null {
  if (persisted !== false || desktop) return null;
  return showProjectStorageMeter(storage) ? 'footer' : 'details';
}

/**
 * A relative + absolute rendering of a timestamp for the metadata row. `relative`
 * is an em dash and `absolute` is empty when the timestamp is missing / never set
 * (undefined, null, or non-finite) so "Last opened" reads "—" for a never-opened
 * project. `now` is injectable for deterministic tests.
 */
export interface RelativeAbsoluteTime {
  relative: string;
  absolute: string;
}

export function relativeAbsoluteTime(
  timestamp: number | null | undefined,
  now: number = Date.now(),
): RelativeAbsoluteTime {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return { relative: '—', absolute: '' };
  }
  return {
    relative: formatRecentRelativeTime(timestamp, now),
    absolute: new Date(timestamp).toLocaleString(),
  };
}

/** Formats the project-level "Times opened" counter (never-opened reads "Never"). */
export function formatTimesOpened(openCount: number | null | undefined): string {
  const count = typeof openCount === 'number' && Number.isFinite(openCount) && openCount > 0
    ? Math.floor(openCount)
    : 0;
  if (count === 0) {
    return 'Never';
  }
  return count === 1 ? '1 time' : `${count.toString()} times`;
}

/**
 * One row of the project Metadata block. Timestamp rows carry both a `value`
 * (relative label) and a `tooltip` (absolute date, empty when none); the
 * "Times opened" row leaves `tooltip` empty.
 */
export interface MetadataRow {
  key: 'created' | 'lastOpened' | 'timesOpened';
  label: string;
  value: string;
  tooltip: string;
}

/**
 * Builds the timestamp and opening rows shown on request. The summary shows the
 * updated timestamp, so someone opening Details does not see it twice.
 */
export function buildMetadataRows(project: LibraryProject, now: number = Date.now()): MetadataRow[] {
  const created = relativeAbsoluteTime(project.createdAt, now);
  const lastOpened = relativeAbsoluteTime(project.lastOpenedAt, now);

  const rows: MetadataRow[] = [
    { key: 'created', label: FOOTER_COPY.created, value: created.relative, tooltip: created.absolute },
  ];
  // A row that reads "—" or "Never" says nothing, so it appears once it has something to say.
  if (typeof project.lastOpenedAt === 'number' && Number.isFinite(project.lastOpenedAt)) {
    rows.push({ key: 'lastOpened', label: FOOTER_COPY.lastOpened, value: lastOpened.relative, tooltip: lastOpened.absolute });
  }
  const timesOpened = formatTimesOpened(project.openCount);
  if (timesOpened !== 'Never') {
    rows.push({ key: 'timesOpened', label: FOOTER_COPY.timesOpened, value: timesOpened, tooltip: '' });
  }
  return rows;
}

/**
 * Whether the Details block shows a Layers count. With one layer per photo (or
 * no photos) the number only repeats the photo count.
 */
export function showLayerCountRow(documentCount: number, layerCount: number): boolean {
  return layerCount > documentCount;
}
