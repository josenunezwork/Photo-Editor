import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { foldSearchText } from '@/lib/library/searchFold';
import { documentCamera, documentCapturedAt, documentFileName, documentFlag, documentRating } from './browserModel';
import type { ProjectStageIds, ProjectStageSet } from './overview/projectOverview';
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
 * set in the same place); it is never saved with the grid's view. `destination` works the same way for the photos one of
 * the project's destinations still needs, or a check before an export named. `changed-since-export` is also ephemeral and keeps, by
 * id, the photos changed or added since the last export from the `changedIds` set the caller passes. A `stage-` value keeps
 * the photos of one overview stage, by id, from `stageIds`; it is ephemeral too.
 */
export type ProjectPhotoLookStateFilter =
  | 'any'
  | ProjectPhotoResolvedLookState
  | 'left-alone'
  | 'usual-choice'
  | 'destination'
  | 'changed-since-export'
  | `stage-${ProjectStageSet}`;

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

/** The overview stage a look filter narrows to, or null for every other filter. */
export function projectStageOfFilter(lookState: ProjectPhotoLookStateFilter): ProjectStageSet | null {
  return lookState.startsWith('stage-') ? lookState.slice('stage-'.length) as ProjectStageSet : null;
}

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

const IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|webp|gif|bmp|tiff?|avif|psd|psb|ora|gates|gimpshop)$/iu;
const SEARCH_TOKEN_SPLIT_RE = /[,\t\r\n]+/u;

export interface ProjectPhotoListMatchResult {
  readonly matchedIds: string[];
  readonly unmatched: string[];
  readonly entryCount: number;
}

/** Splits a search query on commas, tabs, or newlines into lowercased non-empty tokens. */
export function parseProjectPhotoSearchTokens(raw: string): string[] {
  const tokens: string[] = [];
  for (const part of raw.split(SEARCH_TOKEN_SPLIT_RE)) {
    const trimmed = part.trim().toLocaleLowerCase();
    if (trimmed) tokens.push(trimmed);
  }
  return tokens;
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

/** Everything the search field looks in, folded once per saved photo so a keystroke only compares text. */
const searchTexts = new WeakMap<LibraryDocumentRef, string>();
function photoSearchText(ref: LibraryDocumentRef): string {
  let text = searchTexts.get(ref);
  if (text === undefined) {
    // Line breaks separate the fields: no search token holds one, so no word can match across two fields.
    text = [ref.title, documentFileName(ref), ref.product?.sku, ref.product?.handle, ref.product?.title,
      ref.productFamily?.kind === 'family' ? ref.productFamily.label : undefined]
      .map(field => foldSearchText(field ?? '')).join('\n');
    searchTexts.set(ref, text);
  }
  return text;
}

function stripImageExtension(name: string): string {
  return name.replace(IMAGE_EXTENSION_RE, '');
}

/**
 * Matches a pasted list of photo names, SKUs, or handles (separated by lines, commas, or tabs)
 * against a project's photos. Prefers exact title, stem, SKU, or handle matches so short codes
 * like "3700" do not also pull in "37001"; falls back to substring matching when no exact match exists.
 */
export function matchPhotosFromList(refs: readonly LibraryDocumentRef[], rawList: string): ProjectPhotoListMatchResult {
  const entries: { raw: string; lower: string }[] = [];
  const seen = new Set<string>();
  for (const part of rawList.split(SEARCH_TOKEN_SPLIT_RE)) {
    const raw = part.trim();
    if (!raw) continue;
    const lower = raw.toLocaleLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    entries.push({ raw, lower });
  }
  if (entries.length === 0) return { matchedIds: [], unmatched: [], entryCount: 0 };

  const exactIndex = new Map<string, LibraryDocumentRef[]>();
  const addExact = (value: string | undefined, ref: LibraryDocumentRef) => {
    const key = value?.trim().toLocaleLowerCase();
    if (!key) return;
    const bucket = exactIndex.get(key);
    if (bucket) bucket.push(ref);
    else exactIndex.set(key, [ref]);
  };
  for (const ref of refs) {
    const title = ref.title.trim();
    addExact(title, ref);
    const stem = stripImageExtension(title);
    if (stem !== title) addExact(stem, ref);
    addExact(ref.product?.sku, ref);
    addExact(ref.product?.handle, ref);
  }

  const matched = new Set<string>();
  const unmatched: string[] = [];
  for (const entry of entries) {
    const exact = exactIndex.get(entry.lower)
      ?? (() => {
        const stem = stripImageExtension(entry.lower);
        return stem !== entry.lower ? exactIndex.get(stem) : undefined;
      })();
    if (exact && exact.length > 0) {
      for (const ref of exact) matched.add(ref.id);
      continue;
    }
    let found = false;
    for (const ref of refs) {
      if (photoMatchesText(ref, entry.lower)) {
        matched.add(ref.id);
        found = true;
      }
    }
    if (!found) unmatched.push(entry.raw);
  }

  return {
    matchedIds: refs.filter(ref => matched.has(ref.id)).map(ref => ref.id),
    unmatched,
    entryCount: entries.length,
  };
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

function matchesPhoto(ref: LibraryDocumentRef, query: ProjectPhotoQuery, matchesTitle: (ref: LibraryDocumentRef) => boolean,
  bounds: ReturnType<typeof dateBounds>, lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>, stageIds?: ProjectStageIds): boolean {
  if (bounds.error !== null) return false;
  if (!matchesProjectSource(ref, query)) return false;
  if (!matchesSize(ref, query.size)) return false;
  if (!matchesShape(ref, query.shape)) return false;
  // Without the set nothing is known to belong to it, so the filter shows no photo, never every photo.
  const stage = projectStageOfFilter(query.lookState);
  if (stage) { if (!stageIds?.[stage].has(ref.id)) return false; }
  else if (query.lookState === 'changed-since-export') { if (!changedIds?.has(ref.id)) return false; }
  else if (query.lookState === 'left-alone' || query.lookState === 'usual-choice' || query.lookState === 'destination') { if (!leftAlone?.has(ref.id)) return false; }
  else if (query.lookState !== 'any' && (lookStates?.get(ref.id) ?? 'none') !== query.lookState) return false;
  if (!matchesTitle(ref)) return false;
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
  const tokens = parseProjectPhotoSearchTokens(query.title);
  const matchesTitle = (ref: LibraryDocumentRef) => tokens.length === 0 || tokens.some(token => photoMatchesText(ref, token));
  return refs.filter(ref => matchesPhoto(ref, query, matchesTitle, bounds, lookStates, leftAlone, changedIds));
}

/** The project page's search field: words in any order, accents and image extensions ignored, original file names included. */
function searchFieldMatcher(title: string): (ref: LibraryDocumentRef) => boolean {
  const wordsOf = (text: string) => text.split(' ').filter(Boolean);
  const entries = title.split(SEARCH_TOKEN_SPLIT_RE).map(part => foldSearchText(part).trim()).filter(Boolean).map(entry => {
    const stem = stripImageExtension(entry);
    return { words: wordsOf(entry), stem: stem === entry ? [] : wordsOf(stem) };
  });
  return ref => {
    if (entries.length === 0) return true;
    const text = photoSearchText(ref);
    const holds = (words: readonly string[]) => words.every(word => text.includes(word));
    // Import can drop the extension, so "IMG_0012.jpg" also finds a photo known only as "IMG_0012", but not "IMG_0012.png".
    return entries.some(({ words, stem }) => holds(words)
      || (stem.length > 0 && holds(stem) && !text.split('\n').some(field => IMAGE_EXTENSION_RE.test(field))));
  };
}

/**
 * `filterProjectPhotos` with the page's forgiving name search. The command line keeps the literal one: an agent acts on
 * every photo its query returns, so a wider match there would widen what it changes.
 */
export function searchProjectPhotos(refs: readonly LibraryDocumentRef[], query: ProjectPhotoQuery,
  lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>, stageIds?: ProjectStageIds): readonly LibraryDocumentRef[] {
  if (!projectPhotoQueryActive(query)) return refs;
  const bounds = dateBounds(query);
  const matchesTitle = searchFieldMatcher(query.title);
  return refs.filter(ref => matchesPhoto(ref, query, matchesTitle, bounds, lookStates, leftAlone, changedIds, stageIds));
}

export function projectPhotoHitNeedsReset(refs: readonly LibraryDocumentRef[], query: ProjectPhotoQuery, refId: string,
  lookStates?: ReadonlyMap<string, ProjectPhotoResolvedLookState>, leftAlone?: ReadonlySet<string>,
  changedIds?: ReadonlySet<string>, stageIds?: ProjectStageIds): boolean {
  const ref = refs.find(entry => entry.id === refId);
  return ref !== undefined && !matchesPhoto(ref, query, searchFieldMatcher(query.title), dateBounds(query), lookStates, leftAlone, changedIds, stageIds);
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
