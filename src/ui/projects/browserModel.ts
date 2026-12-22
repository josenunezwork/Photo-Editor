/**
 * Pure view helpers for the IMP7 Projects browser (see `ProjectsBrowser.tsx`).
 * Kept in a dedicated module — separate from the React component — so the sort /
 * filter / cover-thumbnail logic is unit-testable in the Node vitest env, exactly
 * as the Home recents grid factors its logic into `recentAssetView.ts`.
 */

import { projectMetadataBytes } from '@/lib/library/libraryDb';
import { isAnyLinkedSource } from '@/lib/library/linkedSource';
import { hasLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject, ProjectColorTag } from '@/lib/library/types';

/** Names as people read them: case and accents aside, "2" before "10". One collator, so a 2,000-photo sort stays quick. */
const NAME_ORDER = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The hub sort orders for the project grid (`data-project-sort`). */
export type ProjectSortOrder = 'needs-you' | 'updated' | 'opened' | 'name' | 'created' | 'count' | 'size';

/** The document-grid sort orders (`data-doc-sort`); `capture` is IMP17. */
export type DocumentSortOrder = 'added' | 'rating' | 'title' | 'capture';

/**
 * The IMP9 culling fields the `w1-cull-fields-org-mutators` lane adds to
 * `LibraryDocumentRef`. Read here through a local intersection so this engine
 * compiles both before that lane lands (fields absent) and after it merges
 * (fields present) without ever editing `types.ts`, which is out of this lane's
 * scope. Values are validated on read — the house rule is drop-invalid.
 */
type DocumentCullFields = {
  rating?: number;
  flag?: 'pick' | 'reject';
};

/**
 * The document's star rating as an integer 1–5, or `null` when unrated / invalid
 * (undefined, non-finite, or out of the 1–5 range). Shared by the cull filters
 * and the detail-view label helpers so parsing lives in exactly one place.
 */
export function documentRating(ref: LibraryDocumentRef): number | null {
  const value = (ref as LibraryDocumentRef & DocumentCullFields).rating;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.floor(value);
  return rounded >= 1 && rounded <= 5 ? rounded : null;
}

/** The document's pick/reject flag, or `null` when unflagged / invalid. */
export function documentFlag(ref: LibraryDocumentRef): 'pick' | 'reject' | null {
  const value = (ref as LibraryDocumentRef & DocumentCullFields).flag;
  return value === 'pick' || value === 'reject' ? value : null;
}

/**
 * The document's EXIF capture time as epoch ms, or `null` when the file carried
 * no readable `DateTimeOriginal` (every pre-IMP17 record, every non-photo, and
 * every camera that wrote junk). Validated on read like {@link documentRating}:
 * the storage guard already rejects malformed records, and this second check
 * keeps the view engine honest for callers holding an unvalidated ref.
 */
export function documentCapturedAt(ref: LibraryDocumentRef): number | null {
  const value = ref.capture?.capturedAt;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * A single human label for the capturing camera — “FUJIFILM X-T5” — or `null`
 * when neither make nor model was readable. Many cameras write a model that
 * already repeats the make (“NIKON CORPORATION” + “NIKON D750”), so a repeated
 * leading word is dropped rather than rendered twice.
 */
export function documentCamera(ref: LibraryDocumentRef): string | null {
  const make = typeof ref.capture?.make === 'string' ? ref.capture.make.trim() : '';
  const model = typeof ref.capture?.model === 'string' ? ref.capture.model.trim() : '';

  if (model.length === 0) {
    return make.length > 0 ? make : null;
  }

  if (make.length === 0) {
    return model;
  }

  const firstMakeWord = make.split(/\s+/)[0] ?? make;
  return model.toLowerCase().startsWith(firstMakeWord.toLowerCase()) ? model : `${make} ${model}`;
}

/** When one of the project's photos was last opened, or `null` when none was (or the record is damaged). */
export function projectOpenedAt(project: LibraryProject): number | null {
  const at = project.lastOpenedAt;
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}

/**
 * Newest-updated-first ordering by default, matching `useLibraryStore`'s
 * persisted sort. `order` selects the hub sort:
 * - `needs-you` — projects ranked in `statusRank` first (lowest rank first),
 *   then unranked projects, breaking ties by newest `updatedAt`;
 * - `updated` / `created` — newest timestamp first (the recency idiom);
 * - `opened` — the project whose photo was opened last first; never-opened ones follow by newest `updatedAt`;
 * - `name` — case-insensitive locale ascending (A→Z, "Shoot 2" before "Shoot 10"), ties by newest `updatedAt`;
 * - `count` — most photos first, ties by newest `updatedAt`;
 * - `size` — largest first on the known local Library footprint. A legacy
 *   document without `storageBytes` is intentionally unknown rather than
 *   guessed from metadata; complete measurements sort before unknown projects.
 *
 * The default is preserved so existing call sites (`sortProjects(projects)`)
 * compile unchanged. Pure — returns a copy, never mutating the input array.
 */
export function sortProjects(
  projects: readonly LibraryProject[],
  order: ProjectSortOrder = 'updated',
  statusRank?: ReadonlyMap<string, number>,
): LibraryProject[] {
  const copy = [...projects];
  switch (order) {
    case 'needs-you':
      return copy.sort((a, b) => {
        const rankA = statusRank?.get(a.id) ?? Number.POSITIVE_INFINITY;
        const rankB = statusRank?.get(b.id) ?? Number.POSITIVE_INFINITY;
        return rankA !== rankB ? rankA - rankB : b.updatedAt - a.updatedAt;
      });
    case 'updated':
      return copy.sort((a, b) => b.updatedAt - a.updatedAt);
    case 'created':
      return copy.sort((a, b) => b.createdAt - a.createdAt);
    case 'name':
      return copy.sort((a, b) => NAME_ORDER.compare(a.name, b.name) || b.updatedAt - a.updatedAt);
    case 'opened':
      return copy.sort((a, b) => (projectOpenedAt(b) ?? 0) - (projectOpenedAt(a) ?? 0) || b.updatedAt - a.updatedAt);
    case 'count':
      return copy.sort((a, b) => b.documents.length - a.documents.length || b.updatedAt - a.updatedAt);
    case 'size': {
      const bytesByProject = new Map(copy.map((project) => [project, projectLocalStorageBytes(project)]));
      return copy.sort((a, b) => {
        const aBytes = bytesByProject.get(a) ?? null;
        const bBytes = bytesByProject.get(b) ?? null;
        if (aBytes === null || bBytes === null) {
          if (aBytes === bBytes) return b.updatedAt - a.updatedAt;
          return aBytes === null ? 1 : -1;
        }
        return bBytes - aBytes || b.updatedAt - a.updatedAt;
      });
    }
  }
}

/**
 * The project footprint stored on this device, or `null` for a legacy snapshot
 * whose head estimate was never recorded. Handle and placeholder refs have no
 * local tile head, so their known contribution is zero. Snapshot heads and
 * retained versions name physical tile documents, which may be shared while a
 * preservation reservation is in flight; each tile contributes once only when
 * every reference agrees on its finite positive estimate. Metadata is
 * included only for a complete measurement, so a precise-looking partial value
 * never outranks a complete project.
 */
export function projectLocalStorageBytes(project: LibraryProject): number | null {
  const bytesByTileDocumentId = new Map<string, number>();
  const addTile = (tileDocumentId: string, bytes: unknown): boolean => {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
      return false;
    }
    const recordedBytes = bytesByTileDocumentId.get(tileDocumentId);
    if (recordedBytes === undefined) {
      bytesByTileDocumentId.set(tileDocumentId, bytes);
      return true;
    }
    return recordedBytes === bytes;
  };

  for (const document of project.documents) {
    if (document.source.kind === 'snapshot') {
      if (!addTile(document.source.tileDocumentId, document.storageBytes)) {
        return null;
      }
    }
    for (const version of document.versions ?? []) {
      if (!addTile(version.tileDocumentId, version.estimatedBytes)) {
        return null;
      }
    }
  }
  const snapshotBytes = [...bytesByTileDocumentId.values()].reduce((total, bytes) => total + bytes, 0);
  return snapshotBytes + projectMetadataBytes(project);
}

/**
 * IMP9 color-tag filter (`data-project-color-filter`). Keeps projects whose
 * `colorTag` is in `colors`; an empty set means "no filter" and returns every
 * project. Designed to compose (AND) with the name filter: run one after
 * the other. `ReadonlySet<ProjectColorTag>` cannot contain the undefined "none",
 * so a non-empty set always excludes untagged projects. Returns a copy.
 */
export function filterProjectsByColor(
  projects: readonly LibraryProject[],
  colors: ReadonlySet<ProjectColorTag>,
): LibraryProject[] {
  if (colors.size === 0) {
    return [...projects];
  }
  return projects.filter((project) => project.colorTag !== undefined && colors.has(project.colorTag));
}

/**
 * Document-grid sort (`data-doc-sort`):
 * - `added` — most-recently-added first (newest `addedAt` first);
 * - `rating` — highest rating first, unrated documents last, ties by newest
 *   `addedAt` (the "tie by addedAt" rule from the design brief);
 * - `title` — natural numeric, case-insensitive locale ascending, ties by newest `addedAt`;
 * - `capture` — EXIF capture time ASCENDING (oldest first), undated documents
 *   last, ties by newest `addedAt`.
 *
 * The capture direction deliberately opposes the other three. They answer
 * "what did I touch most recently"; capture time answers "walk me through this
 * shoot", which is a chronological question — and it is the direction Lightroom
 * uses for the same sort. Undated documents sort last for the same reason
 * unrated ones do: absence is not "oldest".
 *
 * Pure and stable: equal keys preserve input order. Returns a copy.
 */
export function sortDocuments(
  refs: readonly LibraryDocumentRef[],
  order: DocumentSortOrder,
): LibraryDocumentRef[] {
  const copy = [...refs];
  switch (order) {
    case 'added':
      return copy.sort((a, b) => b.addedAt - a.addedAt);
    case 'rating':
      return copy.sort((a, b) => {
        // Unrated (null) sorts after every rated document regardless of rating.
        const ratingA = documentRating(a);
        const ratingB = documentRating(b);
        if (ratingA !== ratingB) {
          if (ratingA === null) {
            return 1;
          }
          if (ratingB === null) {
            return -1;
          }
          return ratingB - ratingA;
        }
        return b.addedAt - a.addedAt;
      });
    case 'title':
      return copy.sort((a, b) => {
        const byTitle = NAME_ORDER.compare(a.title, b.title);
        return byTitle !== 0 ? byTitle : b.addedAt - a.addedAt;
      });
    case 'capture':
      return copy.sort((a, b) => {
        const capturedA = documentCapturedAt(a);
        const capturedB = documentCapturedAt(b);
        if (capturedA === null || capturedB === null) {
          // Undated (null) sorts after every dated document, in either direction.
          if (capturedA === capturedB) {
            return b.addedAt - a.addedAt;
          }
          return capturedA === null ? 1 : -1;
        }
        return capturedA !== capturedB ? capturedA - capturedB : b.addedAt - a.addedAt;
      });
  }
}

/**
 * The documents the cull lightbox should walk, in the order the grid was showing
 * them.
 *
 * The grid is sorted (default "Added" is newest-first) and can be narrowed to
 * Picks / Rejects / ★1-★5, while the project row stores documents in ingest
 * order. Culling `project.documents` therefore opened on the OLDEST photo and
 * walked past every tile the filter had just hidden. `openCull` now captures the
 * visible ids and this resolver rehydrates them against the live project, so the
 * walk matches what the user was looking at.
 *
 * - An id with no live ref is DROPPED (a document removed while cull is open),
 *   which lets `CullMode`'s clamp and empty-set close effect do the rest.
 * - An empty id list means "no set was captured" — the dormant `review` arm and
 *   any stale request — and returns every document, the historical behavior.
 *
 * Pure; returns a copy and never mutates the input.
 */
export function orderCullDocuments(
  documents: readonly LibraryDocumentRef[],
  ids: readonly string[],
): LibraryDocumentRef[] {
  if (ids.length === 0) {
    return [...documents];
  }
  const byId = new Map(documents.map((ref) => [ref.id, ref] as const));
  const ordered: LibraryDocumentRef[] = [];
  for (const id of ids) {
    const ref = byId.get(id);
    if (ref) {
      ordered.push(ref);
    }
  }
  return ordered;
}

const PROJECT_COVER_LIMIT = 4;

/** Keep the newest stored previews without sorting an entire project just to show its cover. */
export function pickCoverThumbnails(documents: readonly LibraryDocumentRef[]): LibraryDocumentRef[] {
  const cover: LibraryDocumentRef[] = [];
  for (const document of documents) {
    if (cover.length === PROJECT_COVER_LIMIT && document.addedAt <= cover[PROJECT_COVER_LIMIT - 1].addedAt) continue;
    if (!hasLibraryThumbnail(document.thumbnail)) continue;
    const before = cover.findIndex((selected) => document.addedAt > selected.addedAt);
    if (before === -1) cover.push(document);
    else cover.splice(before, 0, document);
    if (cover.length > PROJECT_COVER_LIMIT) cover.pop();
  }
  return cover;
}

const PHOTO_FILE_EXTENSION = /\.(?:jpe?g|jpe|png|webp|gif|bmp|avif|heic|heif|hif|dng|nef|arw|tiff?)$/iu;

const LAYERED_PROJECT_EXTENSION = /\.(?:gimpshop|ora|psd|psb)$/iu;

/** The name of the file a document came from, when it is still known; a rename changes only the title. */
export function documentFileName(ref: LibraryDocumentRef): string | undefined {
  const handle = ref.source.kind === 'handle' ? ref.source.handle : ref.originalHandle;
  // A kept folder photo's original is `originalFolder`; its file name is the path's last segment.
  // A photo still linked live to its folder has its file name only in `source.path`.
  const folderPath = handle ? undefined : ref.originalFolder?.path ?? (ref.source.kind === 'folder' ? ref.source.path : undefined);
  return handle?.name ?? (folderPath?.split('/').pop() || undefined) ?? ref.importedSnapshot?.sourceFilename;
}

/** One rule for "photo" wherever a project is counted, so the hub card, toolbar and footer use the same word. */
export function isProjectPhoto(ref: LibraryDocumentRef): boolean {
  if (ref.capture) return true;
  // Saved titles are editable and import often strips the extension. A retained original name also survives a rename.
  const firstVersion = ref.versions?.[0];
  const fileName = documentFileName(ref);
  const name = fileName ?? firstVersion?.title ?? ref.title;
  // Without an original file name, a version title can shadow a layered title like "Artwork.psd";
  // checking only `name` there lets a real layered document count as a photo and flips a mixed project to photo wording.
  if (LAYERED_PROJECT_EXTENSION.test(name) || (!fileName && LAYERED_PROJECT_EXTENSION.test(ref.title))) return false;
  if (PHOTO_FILE_EXTENSION.test(name) || ref.photoMeasurements) return true;
  // Keeping a look adds layers to the head; restoring swaps the multi-layer head into versions[0].
  // Count as a photo if the head or any retained version is single-layer, or an older version row omitted layerCount.
  return ref.layerCount === 1 || Boolean(ref.versions?.some(version =>
    version.layerCount === 1
    || version.layerCount === undefined
    || (version.title !== undefined && PHOTO_FILE_EXTENSION.test(version.title))));
}

/** Photos whose picture is a file on this device rather than a copy saved in the project. */
export function linkedPhotoCount(documents: readonly LibraryDocumentRef[]): number {
  return documents.filter((document) => isAnyLinkedSource(document.source)).length;
}

export function projectCardDocumentSummary(documents: readonly LibraryDocumentRef[]) {
  let allPhotos = documents.length > 0;
  let rejects = 0;
  let unflagged = 0;

  for (const document of documents) {
    allPhotos &&= isProjectPhoto(document);

    const flag = documentFlag(document);
    if (flag === 'reject') rejects += 1;
    if (flag === null) unflagged += 1;
  }

  return { allPhotos, rejects, unflagged };
}
