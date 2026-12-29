/**
 * What a `gimpshop-library` record must look like: the guards a stored row passes
 * to be read, the stricter ones a value passes to be written, and the byte and
 * length caps both share. Pure: no IndexedDB and no connection state, so
 * `libraryDb.ts` decides when a record is checked and this module decides whether
 * it passes.
 *
 * Loosening a load guard is safe; tightening one hides rows already on disk.
 * Reachable from the eager entry chunk through `libraryDb.ts`, so it must not
 * import the lazy ingest parsers (`captureMetadata.ts`, the CSV matcher): their
 * caps are restated here on purpose.
 */

import { isRecord } from '@/lib/guards';
import { PROJECT_COLOR_TAG_SET } from '@/model/projectColorTags';
import { hasStoredFileHandleSlot } from './projectFileHandles';
import { isValidImportedSnapshotProvenance, isValidPhotoReplacement, photoHasOwnEdit } from './projectPhotoHead';
export { photoHasOwnEdit };
import { MAX_LIBRARY_THUMBNAIL_BYTES } from './thumbnailBudget';
import { isReservedLibraryProjectId } from './tileIntegrity';
import type {
  ClosedLibraryProject,
  LibraryCaptureMetadata,
  LibraryDocumentProductMetadata,
  LibraryDocumentRef,
  LibraryDocumentSource,
  LibraryDocumentVersion,
  LibraryProductFamilyOverride,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
  LibraryProjectSyncMeta,
  LibraryUnreadablePhoto,
  RecentAsset,
  SnapshotFidelity,
  StoredLibraryDocumentRef,
} from './types';

// --- Caps ---------------------------------------------------------------------

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export { MAX_LIBRARY_THUMBNAIL_BYTES };
/**
 * Per-project stored-row cap. Thumbnails live in their own store and do not
 * count; handles are excluded. Sized so the supported maximum of photos, each
 * with capture facts, measurements and a few saved versions, still fits.
 */
export const MAX_LIBRARY_PROJECT_BYTES = 16 * 1024 * 1024;
/** The refusal for a stored row over its byte cap. The write aborts, so the row on disk stays as it was. */
export const LIBRARY_PROJECT_BYTES_MESSAGE = `This project’s saved details would go over the ${(MAX_LIBRARY_PROJECT_BYTES / (1024 * 1024)).toString()} MB limit, so this change was not saved. Remove some photos from the project, then try again.`;
/** The refusal for one photo's saved copy over its own byte cap, thrown before anything is written. */
export const PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE = 'This photo is too large to save as a version on this device. Use Save Project As to keep it as a file.';
/** Hard cap on a project's free-form `notes` field. */
export const MAX_LIBRARY_PROJECT_NOTES_CHARS = 10_000;
/** Hard cap on the standing brief's objective. */
export const MAX_PROJECT_BRIEF_OBJECTIVE_CHARS = 400;
/** Hard cap on each standing-brief list entry. */
export const MAX_PROJECT_BRIEF_LINE_CHARS = 240;
/** Hard cap on entries in each standing-brief list. */
export const MAX_PROJECT_BRIEF_LINES = 6;
/** Hard cap on one settled-decision note. */
export const MAX_PROJECT_DECISION_NOTE_CHARS = 160;
/** Hard cap on settled decisions retained per project. */
export const MAX_LIBRARY_PROJECT_DECISIONS = 24;
/**
 * Load-guard cap on a stored EXIF `make`/`model` string (IMP17). Deliberately
 * looser than the parser's own 64-byte write cap, and deliberately declared here
 * rather than imported from `captureMetadata.ts`: this module is reachable from
 * the eager entry chunk, and a runtime import would drag the parser out of the
 * lazy ingest chunk it is required to stay in. Looser also means a future parser
 * tweak can never retroactively invalidate records already on disk.
 */
const MAX_CAPTURE_STRING_CHARS = 128;
/** Load-guard caps on stored CSV product identity fields, kept inline so eager Library code never imports the lazy matcher. */
export const MAX_PRODUCT_SKU_CHARS = 128;
export const MAX_PRODUCT_HANDLE_CHARS = 256;
export const MAX_PRODUCT_TITLE_CHARS = 256;
export const MAX_PRODUCT_IMAGE_POSITION = 9_999;
const PRODUCT_METADATA_KEYS = new Set(['sku', 'handle', 'title', 'imagePosition']);
/** Write-guard cap on a manual product-family id or display label. */
const MAX_PRODUCT_FAMILY_CHARS = 240;
const PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR = 'Cannot store a malformed product family override.';

// --- Byte-budget validation --------------------------------------------------

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Serialized metadata size of a project. Thumbnails count against the budget;
 * file handles are replaced with a placeholder because IndexedDB structure-clones
 * them independently (and they are not JSON-serializable). Exported for the IMP7
 * analytics strip, which reports this same figure as the project's metadata bytes.
 */
export function projectMetadataBytes(project: LibraryProject): number {
  const serializable = {
    ...project,
    documents: project.documents.map((doc) => ({
      ...doc,
      source: doc.source.kind === 'handle' ? { kind: 'handle' } : doc.source,
      originalHandle: undefined,
    })),
  };

  return utf8ByteLength(JSON.stringify(serializable));
}

/** Throws if a project fails a shape or byte-budget invariant. */
export function assertProjectStorable(project: LibraryProject): void {
  // Distinct-message checks run first so a valid-string-but-too-long notes field
  // or an out-of-set color tag reports the specific reason rather than being
  // swallowed by the generic `isLibraryProject` rejection below.
  if (typeof project.notes === 'string' && project.notes.length > MAX_LIBRARY_PROJECT_NOTES_CHARS) {
    throw new Error(`Library project notes exceed the ${MAX_LIBRARY_PROJECT_NOTES_CHARS}-character cap.`);
  }

  if (project.colorTag !== undefined && !PROJECT_COLOR_TAG_SET.has(project.colorTag)) {
    throw new Error(`Library project color tag "${String(project.colorTag)}" is not one of the eight allowed swatches.`);
  }

  const structuredMetadataError = projectBriefStorageError(project.brief)
    ?? projectDecisionsStorageError(project.decisions);
  if (structuredMetadataError) throw new Error(structuredMetadataError);

  if (!isNonEmptyString(project.id) || isReservedLibraryProjectId(project.id) || !isLibraryProject(project)) {
    throw new Error('Cannot store a malformed library project.');
  }

  for (const doc of project.documents) {
    if (!hasValidLoadedProduct(doc) || !hasValidStorableReplacedSource(doc) || !hasValidStorableSourceByteHashes(doc) || !hasValidStorableImportedSnapshot(doc) || !hasValidStorableHeadPinned(doc)) {
      throw new Error('Cannot store a malformed library project.');
    }
    if (!hasValidStorableProductFamily(doc)) {
      throw new Error(PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR);
    }
    if (typeof doc.thumbnail === 'string' && utf8ByteLength(doc.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
      throw new Error(`Library document "${doc.title}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
    }
  }

  // An early, friendly check; the row actually written is measured again after
  // its thumbnails are split off (see `splitProjectRow`). The photo limit is
  // applied there too, to growth only, so an older project above it can still
  // be edited and reduced.
  if (projectMetadataBytes({ ...project, documents: project.documents.map((doc) => ({ ...doc, thumbnail: null })) }) > MAX_LIBRARY_PROJECT_BYTES) {
    throw new Error(LIBRARY_PROJECT_BYTES_MESSAGE);
  }
}

/** Throws if a recent asset fails a shape or byte-budget invariant. */
export function assertRecentAssetStorable(asset: RecentAsset): void {
  if (!isRecentAsset(asset)) {
    throw new Error('Cannot store a malformed recent asset.');
  }

  if (typeof asset.thumbnail === 'string' && utf8ByteLength(asset.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
    throw new Error(`Recent asset "${asset.id}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
  }
}

// --- Optional metadata: ignored on load, refused on write ---------------------

/** A stored optional field passes when it is absent, or an own enumerable data property `valid` accepts. */
function hasValidLoadedField(entry: object, key: string, valid: (value: unknown) => boolean): boolean {
  if (!(key in entry)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(entry, key);
  return Boolean(descriptor?.enumerable && 'value' in descriptor && valid(descriptor.value));
}

/** The write-side rule: an inherited or accessor field is refused, and an own `undefined` is allowed. */
function hasValidStorableField(entry: object, key: string, valid: (value: unknown) => boolean): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(entry, key);
  if (!descriptor) return !(key in entry);
  if (!descriptor.enumerable || !('value' in descriptor)) return false;
  return descriptor.value === undefined || valid(descriptor.value);
}

function hasValidLoadedProduct(doc: LibraryDocumentRef): boolean {
  return hasValidLoadedField(doc, 'product', isValidProductMetadata);
}

function hasValidLoadedProductFamily(doc: LibraryDocumentRef): boolean {
  return hasValidLoadedField(doc, 'productFamily', isProductFamilyOverride);
}

const SOURCE_BYTE_HASH_PATTERN = /^[0-9a-f]{64}$/u;

function isValidSourceByteHash(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_BYTE_HASH_PATTERN.test(value);
}

function hasValidLoadedSourceByteHash(entry: { readonly sourceByteHash?: unknown }): boolean {
  return hasValidLoadedField(entry, 'sourceByteHash', isValidSourceByteHash);
}

function hasValidStorableSourceByteHash(entry: { readonly sourceByteHash?: unknown }): boolean {
  return hasValidStorableField(entry, 'sourceByteHash', isValidSourceByteHash);
}

function hasValidStorableSourceByteHashes(doc: LibraryDocumentRef): boolean {
  if (!hasValidStorableSourceByteHash(doc)) return false;
  return !doc.versions || doc.versions.every(hasValidStorableSourceByteHash);
}

function isValidLinkedFile(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { hash, size, modified, another } = value as Partial<Record<string, unknown>>;
  const isFact = (fact: unknown) => fact === undefined || Number.isFinite(fact);
  return (hash === undefined || isValidSourceByteHash(hash)) && isFact(size) && isFact(modified)
    && (another === undefined || (isRecord(another) && Number.isFinite(another.size) && Number.isFinite(another.modified)));
}

function hasValidLoadedReplacedSource(doc: LibraryDocumentRef): boolean {
  return hasValidLoadedField(doc, 'replacedSource', isValidPhotoReplacement);
}

function hasValidLoadedImportedSnapshot(doc: LibraryDocumentRef): boolean {
  return hasValidLoadedField(doc, 'importedSnapshot', isValidImportedSnapshotProvenance);
}

function hasValidStorableImportedSnapshot(doc: LibraryDocumentRef): boolean {
  return hasValidStorableField(doc, 'importedSnapshot', isValidImportedSnapshotProvenance);
}

function isHeadPinned(value: unknown): value is true {
  return value === true;
}

function hasValidLoadedHeadPinned(doc: LibraryDocumentRef): boolean {
  return hasValidLoadedField(doc, 'headPinned', isHeadPinned);
}

function hasValidStorableHeadPinned(doc: LibraryDocumentRef): boolean {
  return hasValidStorableField(doc, 'headPinned', isHeadPinned);
}

function sanitizeLoadedDocument(doc: LibraryDocumentRef): LibraryDocumentRef {
  const validProduct = hasValidLoadedProduct(doc);
  const validProductFamily = hasValidLoadedProductFamily(doc);
  const validReplacedSource = hasValidLoadedReplacedSource(doc);
  const validSourceByteHash = hasValidLoadedSourceByteHash(doc);
  const validImportedSnapshot = hasValidLoadedImportedSnapshot(doc);
  const validLinkedFile = hasValidLoadedField(doc, 'linkedFile', isValidLinkedFile);
  const validHeadPinned = hasValidLoadedHeadPinned(doc);
  const hasInvalidVersionHash = Boolean(doc.versions?.some(version => !hasValidLoadedSourceByteHash(version)));
  if (validProduct && validProductFamily && validReplacedSource && validSourceByteHash && validImportedSnapshot && validLinkedFile && validHeadPinned && !hasInvalidVersionHash) return doc;
  const {
    product: _ignoredProduct,
    productFamily: _ignoredFamily,
    replacedSource: _ignoredReplacedSource,
    sourceByteHash: _ignoredSourceByteHash,
    importedSnapshot: _ignoredImportedSnapshot,
    headPinned: _ignoredHeadPinned,
    linkedFile: _ignoredLinkedFile,
    ...rest
  } = doc;
  const sanitizedVersions = hasInvalidVersionHash && doc.versions
    ? doc.versions.map((version): LibraryDocumentVersion => {
        if (hasValidLoadedSourceByteHash(version)) return version;
        const { sourceByteHash: _ignoredVersionHash, ...keptVersion } = version;
        return keptVersion;
      })
    : doc.versions;
  return {
    ...rest,
    ...(sanitizedVersions !== undefined ? { versions: sanitizedVersions } : {}),
    ...(validProduct && doc.product !== undefined ? { product: doc.product } : {}),
    ...(validProductFamily && doc.productFamily !== undefined ? { productFamily: doc.productFamily } : {}),
    ...(validReplacedSource && doc.replacedSource !== undefined ? { replacedSource: doc.replacedSource } : {}),
    ...(validSourceByteHash && doc.sourceByteHash !== undefined ? { sourceByteHash: doc.sourceByteHash } : {}),
    ...(validImportedSnapshot && doc.importedSnapshot !== undefined ? { importedSnapshot: doc.importedSnapshot } : {}),
    ...(validHeadPinned && doc.headPinned === true ? { headPinned: true as const } : {}),
    ...(validLinkedFile && doc.linkedFile !== undefined ? { linkedFile: doc.linkedFile } : {}),
  };
}

export function withoutProjectStorageRevision(project: LibraryProject): LibraryProject {
  if (!('storageRevision' in project)) return project;
  const { storageRevision: _revision, ...rest } = project;
  return rest;
}

/**
 * Strips any stored `product`, `productFamily`, or `replacedSource` entry that
 * fails its closed-key and bounds contract from the in-memory projection without
 * rewriting storage on read, so malformed optional metadata never hides a project,
 * blocks a mutation, or drops tile references.
 */
export function sanitizeLoadedProject(row: LibraryProject): LibraryProject {
  const project = withoutProjectStorageRevision(row);
  let changed = false;
  const documents = project.documents.map((doc) => {
    const next = sanitizeLoadedDocument(doc);
    if (next !== doc) changed = true;
    return next;
  });
  return changed ? { ...project, documents } : project;
}

// --- Type guards (load-time corrupt-record tolerance) ------------------------

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Optional finite number: absent, or a finite `number` when present. */
function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

/** Optional cull rating: absent, or an integer 1..5 when present. */
function isOptionalRating(value: unknown): value is number | undefined {
  return value === undefined
    || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5);
}

/** Optional cull flag: absent, or exactly `'pick'`/`'reject'` when present. */
function isOptionalFlag(value: unknown): value is 'pick' | 'reject' | undefined {
  return value === undefined || value === 'pick' || value === 'reject';
}

function isOptionalSnapshotFidelity(value: unknown): value is SnapshotFidelity | undefined {
  return value === undefined || value === 'editable' || value === 'flattened';
}

function isOptionalTitle(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isOptionalDimension(value: unknown): value is number | undefined {
  return value === undefined || validDimension(value);
}

function isOptionalLayerCount(value: unknown): value is number | undefined {
  return value === undefined
    || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
}

/** A single version entry: numbers/ids only, every field required and finite. */
function isLibraryDocumentVersion(value: unknown): value is LibraryDocumentVersion {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const version = value as Partial<LibraryDocumentVersion>;
  return isNonEmptyString(version.id)
    && isNonEmptyString(version.tileDocumentId)
    && typeof version.savedAt === 'number' && Number.isFinite(version.savedAt)
    && typeof version.estimatedBytes === 'number' && Number.isFinite(version.estimatedBytes)
    && typeof version.revisionAtSave === 'number' && Number.isFinite(version.revisionAtSave)
    && isOptionalSnapshotFidelity(version.fidelity)
    && isOptionalTitle(version.title)
    && isOptionalDimension(version.width)
    && isOptionalDimension(version.height)
    && isOptionalLayerCount(version.layerCount)
    && (version.pinned === undefined || typeof version.pinned === 'boolean');
}

/** Optional bounded capture string: absent, or a non-empty, length-capped string. */
function isOptionalCaptureString(value: unknown): value is string | undefined {
  return value === undefined
    || (typeof value === 'string' && value.length > 0 && value.length <= MAX_CAPTURE_STRING_CHARS);
}

/**
 * Optional EXIF capture metadata (IMP17): absent, or an object whose four
 * optional fields each validate. Follows the house drop-invalid rule — a record
 * carrying a malformed `capture` object is skipped on load rather than silently
 * normalized, exactly as an out-of-range `rating` behaves.
 */
function isOptionalCaptureMetadata(value: unknown): value is LibraryCaptureMetadata | undefined {
  if (value === undefined) {
    return true;
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const capture = value as Partial<LibraryCaptureMetadata>;
  return isOptionalFiniteNumber(capture.capturedAt)
    && isOptionalCaptureString(capture.make)
    && isOptionalCaptureString(capture.model)
    && (capture.orientation === undefined
      || (typeof capture.orientation === 'number'
        && Number.isInteger(capture.orientation)
        && capture.orientation >= 1
        && capture.orientation <= 8));
}

function isOptionalProductString(value: unknown, maxChars: number): value is string | undefined {
  return value === undefined
    || (typeof value === 'string' && value.length > 0 && value.length <= maxChars && !/[\u0000-\u001f\u007f]/u.test(value));
}

/**
 * Closed-key and bounds guard for matched product metadata. Enforced on write so
 * extra spreadsheet columns cannot be stored in IndexedDB, and used on load to
 * ignore malformed `product` fields without discarding the photo or project.
 */
export function isValidProductMetadata(value: unknown): value is LibraryDocumentProductMetadata {
  if (!isRecord(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  if (
    keys.length === 0
    || !keys.every((key) => {
      if (typeof key !== 'string' || !PRODUCT_METADATA_KEYS.has(key)) return false;
      const descriptor = descriptors[key];
      return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
    })
  ) {
    return false;
  }
  const product = value as Partial<LibraryDocumentProductMetadata>;
  if (!isOptionalProductString(product.sku, MAX_PRODUCT_SKU_CHARS)
    || !isOptionalProductString(product.handle, MAX_PRODUCT_HANDLE_CHARS)
    || !isOptionalProductString(product.title, MAX_PRODUCT_TITLE_CHARS)
    || (product.imagePosition !== undefined
      && (typeof product.imagePosition !== 'number'
        || !Number.isInteger(product.imagePosition)
        || product.imagePosition < 1
        || product.imagePosition > MAX_PRODUCT_IMAGE_POSITION))) {
    return false;
  }
  return product.sku !== undefined || product.handle !== undefined || product.title !== undefined;
}

/** Optional version history: absent, or an array of well-shaped entries. */
function isOptionalVersions(value: unknown): value is readonly LibraryDocumentVersion[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(isLibraryDocumentVersion));
}

// --- Desktop folder links ------------------------------------------------------
// Copies of `isSafeRelativePath` and `isGrantId` from the desktop bridge contract
// (`src/lib/platform/host/desktopBridgeContract.ts`). That module's runtime loads only in
// the lazy desktop chunk, and this one is eager, so the checks are restated here;
// `libraryRecordGuards.folderRef.test.ts` pins them to the contract's.

const FOLDER_MAX_PATH_LENGTH = 1024;
const FOLDER_MAX_NAME_LENGTH = 255;
const UNSAFE_FOLDER_PATH_CHARACTER = /[:\\\u0000-\u001f\u007f]/u;
const UNSAFE_FOLDER_PATH_SEGMENT = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)|[. ]$/iu;

/** A relative POSIX path inside a granted folder (the bridge contract's rule). */
export function isSafeFolderRelativePath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > FOLDER_MAX_PATH_LENGTH) return false;
  if (UNSAFE_FOLDER_PATH_CHARACTER.test(value) || value.startsWith('/')) return false;
  return value.split('/').every(segment => segment !== '' && !UNSAFE_FOLDER_PATH_SEGMENT.test(segment));
}

/** A folder grant id: 32 lowercase hex characters minted by the desktop shell. */
export function isFolderGrantId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/u.test(value);
}

function isFolderFileLink(value: unknown, keys: readonly string[]): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const link = value as { grantId?: unknown; path?: unknown };
  return hasExactEnumerableDataProperties(value, keys)
    && isFolderGrantId(link.grantId)
    && isSafeFolderRelativePath(link.path);
}

/** A project's folder grant: exact keys, a grant id, and a folder display name. */
function isOptionalProjectFolderSource(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const folder = value as { kind?: unknown; grantId?: unknown; name?: unknown };
  return hasExactEnumerableDataProperties(value, ['kind', 'grantId', 'name'])
    && folder.kind === 'grant'
    && isFolderGrantId(folder.grantId)
    && typeof folder.name === 'string'
    && folder.name.length >= 1
    && folder.name.length <= FOLDER_MAX_NAME_LENGTH
    && !folder.name.includes('\0') && !folder.name.includes('/') && !folder.name.includes('\\');
}

function isLibraryDocumentSource(value: unknown, stored: boolean): value is LibraryDocumentSource {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const source = value as {
    kind?: unknown;
    handle?: unknown;
    tileDocumentId?: unknown;
    reason?: unknown;
    fidelity?: unknown;
  };

  if (source.kind === 'handle') {
    return Boolean(source.handle) && typeof source.handle === 'object' && (stored || !hasStoredFileHandleSlot(source.handle));
  }

  if (source.kind === 'snapshot') {
    return isNonEmptyString(source.tileDocumentId)
      && isOptionalSnapshotFidelity(source.fidelity);
  }

  if (source.kind === 'placeholder') {
    return source.reason === 'remote-handle' || source.reason === 'remote-pending';
  }

  if (source.kind === 'folder') {
    return isFolderFileLink(source, ['kind', 'grantId', 'path']);
  }

  return false;
}

export function isProductFamilyOverride(value: unknown): value is LibraryProductFamilyOverride {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const mark = value as Partial<LibraryProductFamilyOverride> & { id?: unknown; label?: unknown };
  if (mark.kind === 'loose') {
    return hasExactEnumerableDataProperties(mark, ['kind']);
  }
  if (mark.kind === 'family') {
    return hasExactEnumerableDataProperties(mark, ['kind', 'id', 'label'])
      && isNonEmptyString(mark.id)
      && mark.id.length <= MAX_PRODUCT_FAMILY_CHARS
      && isNonEmptyString(mark.label)
      && mark.label.length <= MAX_PRODUCT_FAMILY_CHARS;
  }
  return false;
}

export function assertProductFamilyOverride(value: unknown): asserts value is LibraryProductFamilyOverride {
  if (!isProductFamilyOverride(value)) {
    throw new Error(PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR);
  }
}

function hasValidStorableReplacedSource(doc: LibraryDocumentRef): boolean {
  return hasValidStorableField(doc, 'replacedSource', isValidPhotoReplacement);
}

function hasValidStorableProductFamily(doc: LibraryDocumentRef): boolean {
  return hasValidStorableField(doc, 'productFamily', isProductFamilyOverride);
}

function isLibraryDocumentRef(value: unknown, stored: boolean): value is LibraryDocumentRef {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const ref = value as Partial<StoredLibraryDocumentRef>;
  // Optional `product`, `productFamily`, and `replacedSource` are intentionally not
  // gated here: an unrecognized or malformed value is ignored on load
  // (`sanitizeLoadedProject`) and refused on write (`assertProjectStorable`),
  // never costing a photo or project.
  return isNonEmptyString(ref.id)
    && typeof ref.title === 'string'
    && validDimension(ref.width)
    && validDimension(ref.height)
    && typeof ref.layerCount === 'number'
    && Number.isInteger(ref.layerCount)
    && (ref.thumbnail === null || typeof ref.thumbnail === 'string')
    && (ref.thumbnailRev === undefined || isNonEmptyString(ref.thumbnailRev))
    && typeof ref.addedAt === 'number'
    && Number.isFinite(ref.addedAt)
    && isLibraryDocumentSource(ref.source, stored)
    && (ref.originalHandle === undefined || isLibraryDocumentSource({ kind: 'handle', handle: ref.originalHandle }, stored))
    && (ref.originalFolder === undefined || isFolderFileLink(ref.originalFolder, ['grantId', 'path']))
    // Optional IMP7 analytics fields: absent on v1 records, finite when present.
    && isOptionalFiniteNumber(ref.lastOpenedAt)
    && isOptionalFiniteNumber(ref.openCount)
    && isOptionalFiniteNumber(ref.revisionAtAdd)
    && isOptionalFiniteNumber(ref.storageBytes)
    // Optional IMP9 cull fields: rating is an integer 1..5, flag is pick/reject.
    && isOptionalRating(ref.rating)
    && isOptionalFlag(ref.flag)
    && (ref.edited === undefined || typeof ref.edited === 'boolean')
    // Optional IMP9 version history: an array of well-shaped entries when present.
    && isOptionalVersions(ref.versions)
    // Optional IMP17 EXIF capture metadata: absent on every pre-IMP17 record.
    && isOptionalCaptureMetadata(ref.capture);
}

/** Optional cloud-backup bookkeeping: absent, or a well-shaped meta object. */
function isLibraryProjectSyncMeta(value: unknown): value is LibraryProjectSyncMeta | undefined {
  if (value === undefined) {
    return true;
  }

  if (!value || typeof value !== 'object') {
    return false;
  }

  const meta = value as Partial<LibraryProjectSyncMeta>;
  return typeof meta.enabled === 'boolean'
    && (meta.syncedAt === null || (typeof meta.syncedAt === 'number' && Number.isFinite(meta.syncedAt)))
    && (meta.remoteRev === null || (typeof meta.remoteRev === 'number' && Number.isFinite(meta.remoteRev)))
    && (meta.lastError === null || typeof meta.lastError === 'string')
    && (meta.replacedRemoteAt === null
      || (typeof meta.replacedRemoteAt === 'number' && Number.isFinite(meta.replacedRemoteAt)))
    && (meta.remoteCopyState === undefined
      || meta.remoteCopyState === 'retained'
      || meta.remoteCopyState === 'delete-pending'
      || meta.remoteCopyState === 'absent');
}

function hasExactEnumerableDataProperties(value: object, keys: readonly string[]): boolean {
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => {
      const descriptor = descriptors[key];
      return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
    });
}

function isDenseStringArray(value: unknown): value is readonly string[] {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index.toString());
    if (!descriptor?.enumerable || !('value' in descriptor) || typeof descriptor.value !== 'string') {
      return false;
    }
  }
  return true;
}

export function projectBriefStorageError(value: unknown): string | null {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'Cannot store a malformed library project brief.';
  }

  const brief = value as Partial<LibraryProjectBriefV1>;
  const keep = brief.keep;
  const avoid = brief.avoid;
  const successChecks = brief.successChecks;
  if (!hasExactEnumerableDataProperties(brief, ['objective', 'keep', 'avoid', 'successChecks', 'updatedAt'])
    || typeof brief.objective !== 'string'
    || typeof brief.updatedAt !== 'number'
    || !Number.isFinite(brief.updatedAt)
    || !isDenseStringArray(keep)
    || !isDenseStringArray(avoid)
    || !isDenseStringArray(successChecks)) {
    return 'Cannot store a malformed library project brief.';
  }
  const lists = [keep, avoid, successChecks];
  if (brief.objective.length > MAX_PROJECT_BRIEF_OBJECTIVE_CHARS) {
    return `Library project brief objective exceeds the ${MAX_PROJECT_BRIEF_OBJECTIVE_CHARS}-character cap.`;
  }
  if (lists.some((lines) => lines.length > MAX_PROJECT_BRIEF_LINES)) {
    return `Library project brief list exceeds the ${MAX_PROJECT_BRIEF_LINES}-line cap.`;
  }
  if (lists.some((lines) => lines.some((line) => line.length > MAX_PROJECT_BRIEF_LINE_CHARS))) {
    return `Library project brief line exceeds the ${MAX_PROJECT_BRIEF_LINE_CHARS}-character cap.`;
  }
  return null;
}

export function projectDecisionsStorageError(value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return 'Cannot store a malformed library project decision ledger.';
  if (value.length > MAX_LIBRARY_PROJECT_DECISIONS) {
    return `Library project decision ledger exceeds the ${MAX_LIBRARY_PROJECT_DECISIONS}-entry cap.`;
  }
  for (const valueDecision of value) {
    if (!valueDecision || typeof valueDecision !== 'object' || Array.isArray(valueDecision)) {
      return 'Cannot store a malformed library project decision ledger.';
    }
    const decision = valueDecision as Partial<LibraryProjectDecisionV1>;
    if (decision.verdict !== 'kept' && decision.verdict !== 'undone') {
      return 'Library project decision verdict must be “kept” or “undone”.';
    }
    if (!hasExactEnumerableDataProperties(decision, ['id', 'at', 'verdict', 'note'])
      || !isNonEmptyString(decision.id)
      || typeof decision.at !== 'number'
      || !Number.isFinite(decision.at)
      || typeof decision.note !== 'string') {
      return 'Cannot store a malformed library project decision ledger.';
    }
    if (decision.note.length > MAX_PROJECT_DECISION_NOTE_CHARS) {
      return `Library project decision note exceeds the ${MAX_PROJECT_DECISION_NOTE_CHARS}-character cap.`;
    }
  }
  return null;
}

export function isLibraryProject(value: unknown): value is LibraryProject {
  return isProjectRow(value, false);
}

export function isStoredLibraryProject(value: unknown): value is LibraryProject {
  return isProjectRow(value, true);
}

/** Whether a stored value is a project, readable or not. Companion rows in the same store have neither shape. */
export function isProjectShapedRow(value: unknown): value is Record<string, unknown> & { id: string } {
  return isRecord(value) && typeof value.id === 'string' && !isReservedLibraryProjectId(value.id)
    && (Array.isArray(value.documents) || (typeof value.name === 'string' && typeof value.createdAt === 'number'));
}

/**
 * The readable part of a stored project whose only trouble is photos this build cannot read, or `null`. The result
 * names those photos in `unreadablePhotos`, which also makes it unstorable: writing it would drop them.
 */
export function readPartialProject(value: unknown): LibraryProject | null {
  if (!isProjectShapedRow(value) || !Array.isArray(value.documents) || 'unreadablePhotos' in value) return null;
  const documents: unknown[] = [];
  const unreadablePhotos: LibraryUnreadablePhoto[] = [];
  for (const [index, ref] of value.documents.entries() as IterableIterator<[number, unknown]>) {
    if (isLibraryDocumentRef(ref, true)) documents.push(ref);
    else unreadablePhotos.push({ index, ...(isRecord(ref) && isNonEmptyString(ref.title) ? { title: ref.title } : {}) });
  }
  const readable: unknown = { ...value, documents };
  return unreadablePhotos.length > 0 && isStoredLibraryProject(readable) ? { ...readable, unreadablePhotos } : null;
}

/** What can be said about a stored project whose own record this build cannot read. */
export function describeClosedProject(value: Record<string, unknown> & { id: string }): ClosedLibraryProject {
  return {
    id: value.id,
    ...(isNonEmptyString(value.name) ? { name: value.name } : {}),
    ...(Array.isArray(value.documents) ? { photoCount: value.documents.length } : {}),
    inTrash: value.deletedAt !== undefined,
  };
}

function isProjectRow(value: unknown, stored: boolean): value is LibraryProject {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const project = value as Partial<LibraryProject>;
  return isNonEmptyString(project.id)
    && !isReservedLibraryProjectId(project.id)
    && typeof project.name === 'string'
    && typeof project.createdAt === 'number'
    && Number.isFinite(project.createdAt)
    && typeof project.updatedAt === 'number'
    && Number.isFinite(project.updatedAt)
    && Array.isArray(project.documents)
    && (stored || !('fileHandlesRevision' in project))
    // A partial read is never a row: storing it would drop the photos it could not read.
    && !('unreadablePhotos' in project)
    && project.documents.every(ref => isLibraryDocumentRef(ref, stored))
    // Optional IMP7 fields: absent on v1 records, well-typed when present.
    && (project.notes === undefined || typeof project.notes === 'string')
    && projectBriefStorageError(project.brief) === null
    && projectDecisionsStorageError(project.decisions) === null
    && (project.colorTag === undefined || (typeof project.colorTag === 'string' && PROJECT_COLOR_TAG_SET.has(project.colorTag)))
    && (project.editingSession === undefined || (isRecord(project.editingSession)
      && Array.isArray(project.editingSession.documentIds) && project.editingSession.documentIds.length <= 24
      && project.editingSession.documentIds.every(isNonEmptyString)
      && (project.editingSession.activeDocumentId === undefined || typeof project.editingSession.activeDocumentId === 'string')))
    && isOptionalFiniteNumber(project.archivedAt)
    && isOptionalFiniteNumber(project.deletedAt)
    && isOptionalFiniteNumber(project.lastOpenedAt)
    && isOptionalFiniteNumber(project.openCount)
    && isLibraryProjectSyncMeta(project.sync)
    && isOptionalProjectFolderSource(project.folderSource);
}

export function isRecentAsset(value: unknown): value is RecentAsset {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const asset = value as Partial<RecentAsset>;
  return isNonEmptyString(asset.id)
    && typeof asset.updatedAt === 'number'
    && Number.isFinite(asset.updatedAt)
    && (asset.thumbnail === undefined || typeof asset.thumbnail === 'string')
    && (asset.handle === undefined || (Boolean(asset.handle) && typeof asset.handle === 'object'));
}
