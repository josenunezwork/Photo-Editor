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
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { documentFlag, documentRating } from './browserModel';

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
      return 'File';
    case 'snapshot':
      return 'Snapshot';
    case 'placeholder':
      return 'On another device';
  }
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
  key: 'created' | 'updated' | 'lastOpened' | 'timesOpened';
  label: string;
  value: string;
  tooltip: string;
}

/**
 * Builds the ordered Metadata rows (Created / Updated / Last opened / Times
 * opened) from a project's stored fields. Pure — `now` is injectable so relative
 * labels are deterministic under test.
 */
export function buildMetadataRows(project: LibraryProject, now: number = Date.now()): MetadataRow[] {
  const created = relativeAbsoluteTime(project.createdAt, now);
  const updated = relativeAbsoluteTime(project.updatedAt, now);
  const lastOpened = relativeAbsoluteTime(project.lastOpenedAt, now);

  return [
    { key: 'created', label: 'Created', value: created.relative, tooltip: created.absolute },
    { key: 'updated', label: 'Updated', value: updated.relative, tooltip: updated.absolute },
    { key: 'lastOpened', label: 'Last opened', value: lastOpened.relative, tooltip: lastOpened.absolute },
    { key: 'timesOpened', label: 'Times opened', value: formatTimesOpened(project.openCount), tooltip: '' },
  ];
}
