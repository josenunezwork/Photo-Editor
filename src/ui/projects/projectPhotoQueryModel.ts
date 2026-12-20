import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { documentCamera, documentCapturedAt, documentFlag, documentRating } from './browserModel';
import { matchesProjectSource, type ProjectSourceCriteria } from './projectSourceDiscoveryModel';

export const PROJECT_PHOTO_TITLE_LIMIT = 512;
export type ProjectPhotoFlag = 'any' | 'pick' | 'reject' | 'unflagged';
export type ProjectPhotoRating = 'any' | 'unrated' | 1 | 2 | 3 | 4 | 5;
export type ProjectPhotoCapture = 'any' | 'known' | 'unknown';
export type ProjectPhotoSize = 'any' | 'under-500' | 'under-1000' | '1000-or-larger';
export type ProjectPhotoShape = 'any' | 'square' | 'wide' | 'tall';
/**
 * `fixed` is the person's own resolution; it is not a Keep and is never counted as kept. `left-alone` is not a resolved
 * state (such a photo resolves to `none`): it keeps the photos the person took out of the look, by id, from the set the
 * caller passes. `usual-choice` likewise keeps, by id, the photos a remembered choice was used on (the caller passes that
 * set in the same place); it is never saved with the grid's view. `changed-since-export` is also ephemeral and keeps, by
 * id, the photos changed or added since the last export from the `changedIds` set the caller passes.
 */
export type ProjectPhotoLookStateFilter =
  | 'any'
  | ProjectPhotoResolvedLookState
  | 'left-alone'
  | 'usual-choice'
  | 'changed-since-export';

/** Camera values are prefixed so a camera named “Unknown” stays distinct from missing metadata. */
export interface ProjectPhotoQuery extends ProjectSourceCriteria {
  title: string;
  flag: ProjectPhotoFlag;
  rating: ProjectPhotoRating;
  camera: string;
  capture: ProjectPhotoCapture;
  size: ProjectPhotoSize;
  shape: ProjectPhotoShape;
  lookState: ProjectPhotoLookStateFilter;
  from: string;
  to: string;
  fromInvalid: boolean;
  toInvalid: boolean;
}

export const EMPTY_PROJECT_PHOTO_QUERY: Readonly<ProjectPhotoQuery> = {
  title: '', flag: 'any', rating: 'any', camera: 'any', capture: 'any',
  size: 'any', shape: 'any', lookState: 'any',
  from: '', to: '', fromInvalid: false, toInvalid: false,
  source: 'any', structure: 'any', versions: 'any',
};

export interface ProjectPhotoCameraOption { value: string; label: string }
export type ProjectPhotoDateError = 'invalid' | 'inverted' | null;

/** Local calendar construction avoids UTC date parsing and the special handling of years 0–99. */
function localDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function dateBounds(query: ProjectPhotoQuery): { error: ProjectPhotoDateError; from: number | null; until: number | null } {
  const from = query.from ? localDay(query.from) : null;
  const to = query.to ? localDay(query.to) : null;
  if (query.fromInvalid || query.toInvalid || (query.from && !from) || (query.to && !to)) {
    return { error: 'invalid', from: null, until: null };
  }
  if (from && to && from.getTime() > to.getTime()) return { error: 'inverted', from: null, until: null };
  // Advance the calendar, not 24 hours: local days may cross a daylight-saving change.
  if (to) to.setDate(to.getDate() + 1);
  return { error: null, from: from?.getTime() ?? null, until: to?.getTime() ?? null };
}

export function projectPhotoDateError(query: ProjectPhotoQuery): ProjectPhotoDateError {
  return dateBounds(query).error;
}

export function projectPhotoQueryActive(query: ProjectPhotoQuery): boolean {
  return query.title.trim().length > 0 || query.flag !== 'any' || query.rating !== 'any'
    || query.camera !== 'any' || query.capture !== 'any' || query.size !== 'any'
    || query.shape !== 'any' || query.lookState !== 'any' || query.from !== '' || query.to !== ''
    || query.fromInvalid || query.toInvalid || query.source !== 'any' || query.structure !== 'any' || query.versions !== 'any';
}

function capturedTime(ref: LibraryDocumentRef): number | null {
  const value = documentCapturedAt(ref);
  return value !== null && Number.isFinite(new Date(value).getTime()) ? value : null;
}

function photoMatchesText(ref: LibraryDocumentRef, needle: string): boolean {
  if (ref.title.toLocaleLowerCase().includes(needle)) return true;
  const product = ref.product;
  if (!product) return false;
  return Boolean(
    product.sku?.toLocaleLowerCase().includes(needle)
    || product.handle?.toLocaleLowerCase().includes(needle)
    || product.title?.toLocaleLowerCase().includes(needle),
  );
}

function matchesSize(ref: LibraryDocumentRef, size: ProjectPhotoSize): boolean {
  if (size === 'any') return true;
  const shortSide = Math.min(ref.width, ref.height);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return false;
  if (size === 'under-500') return shortSide < 500;
  if (size === 'under-1000') return shortSide < 1000;
  return shortSide >= 1000;
}

function matchesShape(ref: LibraryDocumentRef, shape: ProjectPhotoShape): boolean {
  if (shape === 'any') return true;
  if (!Number.isFinite(ref.width) || !Number.isFinite(ref.height) || ref.width <= 0 || ref.height <= 0) return false;
  if (shape === 'square') return ref.width === ref.height;
  if (shape === 'wide') return ref.width > ref.height;
  return ref.height > ref.width;
}

function matchesPhoto(ref: LibraryDocumentRef, query: ProjectPhotoQuery, title: string,
  bounds: ReturnType<typeof dateBounds>, lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>): boolean {
  if (bounds.error !== null) return false;
  if (!matchesProjectSource(ref, query)) return false;
  if (!matchesSize(ref, query.size)) return false;
  if (!matchesShape(ref, query.shape)) return false;
  // Without the set nothing is known to belong to it, so the filter shows no photo, never every photo.
  if (query.lookState === 'changed-since-export') { if (!changedIds?.has(ref.id)) return false; }
  else if (query.lookState === 'left-alone' || query.lookState === 'usual-choice') { if (!leftAlone?.has(ref.id)) return false; }
  else if (query.lookState !== 'any' && (lookStates?.get(ref.id) ?? 'none') !== query.lookState) return false;
  if (title && !photoMatchesText(ref, title)) return false;
  const flag = documentFlag(ref);
  if (query.flag !== 'any' && flag !== (query.flag === 'unflagged' ? null : query.flag)) return false;
  const rating = documentRating(ref);
  if (query.rating === 'unrated' && rating !== null) return false;
  if (typeof query.rating === 'number' && (rating === null || rating < query.rating)) return false;
  if (query.camera !== 'any') {
    const camera = documentCamera(ref);
    if (query.camera === 'unknown' ? camera !== null : query.camera !== `camera:${camera ?? ''}`) return false;
  }
  if (query.capture === 'any' && bounds.from === null && bounds.until === null) return true;
  const captured = capturedTime(ref);
  if (query.capture === 'known' && captured === null) return false;
  if (query.capture === 'unknown' && captured !== null) return false;
  if (bounds.from !== null || bounds.until !== null) {
    if (captured === null || (bounds.from !== null && captured < bounds.from)
      || (bounds.until !== null && captured >= bounds.until)) return false;
  }
  return true;
}

/** Presentation-only reference projection; malformed dates refuse the entire scope. */
export function filterProjectPhotos(refs: readonly LibraryDocumentRef[], query: ProjectPhotoQuery,
  lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>): LibraryDocumentRef[] {
  const bounds = dateBounds(query);
  const title = query.title.trim().toLocaleLowerCase();
  return refs.filter(ref => matchesPhoto(ref, query, title, bounds, lookStates, leftAlone, changedIds));
}

export function projectPhotoHitNeedsReset(refs: readonly LibraryDocumentRef[], query: ProjectPhotoQuery, refId: string,
  lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>): boolean {
  const ref = refs.find(entry => entry.id === refId);
  return ref !== undefined && !matchesPhoto(ref, query, query.title.trim().toLocaleLowerCase(), dateBounds(query), lookStates, leftAlone, changedIds);
}

/** Facets use the whole project; a vanished choice remains selectable as an explicit empty scope. */
export function projectPhotoCameraOptions(refs: readonly LibraryDocumentRef[], selected: string): ProjectPhotoCameraOption[] {
  const cameras = new Set<string>();
  for (const ref of refs) {
    const camera = documentCamera(ref);
    if (camera !== null) cameras.add(camera);
  }
  if (selected.startsWith('camera:')) cameras.add(selected.slice(7));
  return [...cameras].sort((a, b) => a.localeCompare(b)).map(label => ({ value: `camera:${label}`, label }));
}
