/**
 * Shared types for the client-side project/recents Library (IMP6 Home & Library
 * layer). These describe the records persisted in the `gimpshop-library`
 * IndexedDB database. IndexedDB structured-clones `FileSystemFileHandle`s, so —
 * unlike the JSON-only localStorage MRU (`gimpshop.recentFiles.v1`) — this store
 * can durably hold re-openable file handles alongside heavy thumbnail bytes.
 */

import type { RecentFileKind } from '@/lib/recent/recentFiles';

/** Whether a Library snapshot can restore its editor structure or only its rendered pixels. */
export type SnapshotFidelity = 'editable' | 'flattened';

/**
 * A document referenced from a persistent Library project. Its pixels are never
 * stored here; `source` records how to re-open them — either a re-grantable
 * `FileSystemFileHandle` (Chromium), a tile snapshot living in the separate
 * `gimpshop-library-tiles` tile database, or a `placeholder` for a document that
 * exists in a cloud backup but whose bytes are not (yet) on this device.
 *
 * All IMP7 fields (`lastOpenedAt`, `openCount`, `revisionAtAdd`, `storageBytes`)
 * are optional so v1 records — written before DB_VERSION 2 — load unchanged.
 */
export interface LibraryDocumentRef {
  /** Stable id for this reference within its project. */
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  /**
   * Small preview data URL, capped at ~48 KB (`MAX_LIBRARY_THUMBNAIL_BYTES`).
   * `null` when no thumbnail was captured.
   */
  thumbnail: string | null;
  source: LibraryDocumentSource;
  /** Local-only original file retained when a linked photo gets its first saved edit. */
  originalHandle?: FileSystemFileHandle;
  /** `originalHandle`'s twin for a photo linked through a desktop folder grant. Local-only. */
  originalFolder?: LibraryFolderFileLink;
  /**
   * Local-only: what the photo's linked file held when it was added. It stays when an edit is saved, where
   * `sourceByteHash` goes, so that a file replaced under its name is still noticed. Read through `linkedFileFacts`.
   */
  linkedFile?: LinkedFileFacts;
  addedAt: number;
  /**
   * Epoch ms this document was last opened from the Library. Bumped by
   * `touchProjectOpened`; drives the "Last opened" analytics column. Undefined
   * for never-opened refs and all v1 records.
   */
  lastOpenedAt?: number;
  /** How many times this document has been opened from the Library. */
  openCount?: number;
  /**
   * The owning `Document.revision` captured at add time. Used to derive honest,
   * local megapixel/staleness analytics without re-reading the tile snapshot.
   */
  revisionAtAdd?: number;
  /**
   * Snapshot residency estimate in bytes (the tile store's `estimatedBytes` for
   * a `snapshot` source). Summed into the project's local "Total size on this
   * device" analytics figure. Undefined for handle/placeholder sources.
   */
  storageBytes?: number;
  /**
   * Lightroom-style star rating, an integer 1–5. Undefined means unrated. This
   * is editorial metadata (like `notes`/`colorTag`) and DOES sync to the cloud.
   * Invalid values (non-integer, out of range) drop the record on load.
   */
  rating?: number;
  /**
   * Lightroom-style cull flag. Named `flag` (not `picked`) because the
   * AutomationPanel already owns the `picked` vocabulary. Undefined means
   * unflagged. Editorial metadata that DOES sync to the cloud.
   */
  flag?: 'pick' | 'reject';
  /**
   * Per-document version history, oldest-first. Each entry points at a full tile
   * copy in the durable `gimpshop-library-tiles` database; there is deliberately
   * NO per-version thumbnail (a 48 KB preview × 5 versions × 10 docs would blow
   * the 4 MiB `projectMetadataBytes` cap). Capped at `MAX_DOCUMENT_VERSIONS`,
   * oldest-`savedAt` evicted first. LOCAL-ONLY: history-class data never leaves
   * the device, so — unlike `rating`/`flag` — this is never uploaded to the cloud.
   */
  versions?: readonly LibraryDocumentVersion[];
  /**
   * Local-only: true when the current snapshot head was restored from a pinned
   * (“keep forever”) version, so the next save or restore archives it pinned
   * again instead of dropping its pin. Optional so existing records load
   * unchanged; excluded from Cloud backup (`toSyncableProject`) and archives.
   */
  headPinned?: true;
  /**
   * Camera capture facts read off the ingested file's EXIF block (IMP17). Present
   * only for photos that carried readable metadata; absent for every record
   * written before this field existed, which is why it is additive/optional.
   * LOCAL-ONLY — see {@link LibraryCaptureMetadata}.
   */
  capture?: LibraryCaptureMetadata;
  /** Local-only display-resolution evidence; excluded from Cloud and portable projections. */
  photoMeasurements?: import('./photoMeasurements').CachedPhotoMeasurements;
  /**
   * Local-only lineage marker written when an import upgrade installs a new
   * file as the photo's head. Malformed values are ignored on load and rejected
   * on write; excluded from Cloud and portable projections.
   */
  replacedSource?: LibraryPhotoReplacement;
  /**
   * Local-only product identity matched from a shop product list CSV. Optional so
   * existing records load unchanged and older builds ignore it; excluded from
   * Cloud backup (`toSyncableProject`), carried only by a Back Up Project file.
   */
  product?: LibraryDocumentProductMetadata;
  /**
   * Local-only manual family assignment when a person moves a photo between
   * product families or marks it as loose in the grouped grid view. Excluded
   * from the Cloud allowlist so manual grouping never uploads; carried
   * only by a Back Up Project file, which the person makes and keeps.
   */
  productFamily?: LibraryProductFamilyOverride;
  /**
   * Local-only: which shot of its product this photo is, an id in the project's shot list. Read through `photoShotId`
   * (`productSheet.ts`); excluded from the Cloud allowlist, carried only by a Back Up Project file.
   */
  shot?: string;
  /**
   * Local-only lowercase hex SHA-256 of the raw ingested file bytes, used to
   * recognize re-dropped identical files without duplicating them. Optional so
   * existing records load unchanged; excluded from Cloud and portable allowlists.
   */
  sourceByteHash?: string;
  /**
   * True when this photo came from a backup or safety copy where it already had
   * saved edits (without carrying local version history or original file links).
   */
  edited?: boolean;
  /**
   * Local-only provenance of a photo initially imported directly as a snapshot
   * (no linked file handle). Binds the source file's SHA-256 and byte length
   * to the initial snapshot identity, revision, and flattened composite hash in
   * one record so duplicate skipping never depends on a separate mutable hash.
   * Optional so existing records load unchanged; excluded from Cloud and
   * portable allowlists.
   */
  importedSnapshot?: LibraryImportedSnapshotProvenance;
  /** The photo came from a safety copy of one that had been edited. Its original and versions, which would say so, stayed there. */
  editedBefore?: true;
}

/** Local-only initial import snapshot identity recorded at ingest time. */
export interface LibraryImportedSnapshotProvenance {
  /** Snapshot tile document id written by the initial import. */
  readonly tileDocumentId: string;
  /** `Document.revision` recorded on the initial import snapshot. */
  readonly revision: number;
  /** Lowercase hex SHA-256 of the raw ingested file bytes bound to this snapshot. */
  readonly sourceByteHash: string;
  /** Raw file byte length (`File.size`) measured at initial import. */
  readonly byteLength: number;
  /** Lowercase hex SHA-256 of the initial import snapshot's flattened RGBA composite. */
  readonly compositeHash: string;
  /** Exact local filename at import, when recorded. */
  readonly sourceFilename?: string;
}

export interface LibraryPhotoReplacementLineage {
  /** Epoch (>= 0) of the photo's active head; 0 is the pre-replace lineage before the first replace. */
  readonly activeEpoch: number;
  /** Highest replacement epoch minted on this photo (>= activeEpoch). */
  readonly maxEpoch: number;
  /** Known `[versionId, epoch]` assignments for shelf entries (unlisted entries belong to `activeEpoch`). */
  readonly epochs: readonly (readonly [string, number])[];
}

export interface LibraryPhotoReplacement {
  /** Snapshot head installed by the active replacement lineage. */
  readonly tileDocumentId: string;
  /** Version-shelf entry in `priorVersionIds` that archived a pre-lineage head. */
  readonly archivedVersionId: string;
  /** Version-shelf entry ids outside the active replacement lineage. */
  readonly priorVersionIds: readonly string[];
  /** Present once a photo has been replaced more than once or restored across replacement epochs. */
  readonly lineage?: LibraryPhotoReplacementLineage;
}

/**
 * Product identity fields retained locally when a photo is matched to a shop CSV.
 * Only these four fields are kept; prices, descriptions, vendor columns, and
 * external image URLs from the CSV are discarded on device.
 */
export interface LibraryDocumentProductMetadata {
  /** Shop SKU, trimmed and length-capped. */
  readonly sku?: string;
  /** Shop URL handle or slug, trimmed and length-capped. */
  readonly handle?: string;
  /** Human-readable product title from the product list, trimmed and length-capped. */
  readonly title?: string;
  /** 1-based image order from the CSV (`Image Position`), when known. */
  readonly imagePosition?: number;
}

/** Manual override for a photo's product-family row in the grouped grid view. */
export type LibraryProductFamilyOverride =
  | { readonly kind: 'family'; readonly id: string; readonly label: string }
  | { readonly kind: 'loose' };

/**
 * A ref as stored in a project row. `thumbnailRev` names the record in the
 * thumbnail store that holds its thumbnail; it never appears on refs handed to
 * callers, and anything set there is replaced when the row is written.
 */
export interface StoredLibraryDocumentRef extends LibraryDocumentRef {
  thumbnailRev?: string;
}

/**
 * The four capture facts the Library reads from an ingested photo, and nothing
 * else: no GPS, no lens data, no maker notes. Produced by the bounded parser in
 * `bulkIngest`'s lazy chunk (`captureMetadata.ts`); every field is optional
 * because a file may carry any subset.
 *
 * LOCAL-ONLY. These values are display/sort metadata for the Projects browser.
 * They stay in the client-only `gimpshop-library` IndexedDB database: the cloud
 * projection (`toSyncableProject`) and the portable-archive writer both copy an
 * explicit allowlist of ref fields, so `capture` cannot ride along by omission.
 * That is the INPUT side of the same privacy posture the OUTPUT side enforces by
 * stripping EXIF from generated references.
 */
export interface LibraryCaptureMetadata {
  /**
   * Epoch ms parsed from EXIF `DateTimeOriginal` (falling back to
   * `DateTimeDigitized`, then TIFF `DateTime`). EXIF carries no timezone, so the
   * camera's wall clock is interpreted in the viewer's local zone.
   */
  capturedAt?: number;
  /** EXIF `Make`, e.g. “FUJIFILM”. Printable ASCII, trimmed and length-capped. */
  make?: string;
  /** EXIF `Model`, e.g. “X-T5”. Printable ASCII, trimmed and length-capped. */
  model?: string;
  /**
   * EXIF orientation, an integer 1–8. Recorded for display and diagnostics only:
   * browser decoders already honour orientation when rasterizing, so applying it
   * again to a stored thumbnail would double-rotate it.
   */
  orientation?: number;
}

/**
 * A single archived head of a {@link LibraryDocumentRef}. Numbers and ids ONLY —
 * the pixels live as a full tile copy in the durable `gimpshop-library-tiles`
 * database keyed by {@link tileDocumentId}; this record just remembers where and
 * how big. `revisionAtSave` is the owning `Document.revision` captured when this
 * head was current (mirrors {@link LibraryDocumentRef.revisionAtAdd}).
 */
export interface LibraryDocumentVersion {
  /** Stable id for this version entry within its ref. */
  id: string;
  /** Tile-store document id holding this version's full pixel copy. */
  tileDocumentId: string;
  /** Epoch ms this head was archived as a version (LRU eviction key). */
  savedAt: number;
  /** Tile store's `estimatedBytes` for this version's snapshot. */
  estimatedBytes: number;
  /** The `Document.revision` this version captured. */
  revisionAtSave: number;
  /** Authoritative snapshot fidelity. Undefined on versions written before editable snapshots. */
  fidelity?: SnapshotFidelity;
  /** Document metadata captured with this version. Optional for legacy version rows. */
  title?: string;
  width?: number;
  height?: number;
  layerCount?: number;
  /** When true, this version is pinned (“keep forever”) and never auto-evicted. */
  pinned?: boolean;
  /** Local-only lowercase hex SHA-256 of the archived head's original file bytes, when known. */
  sourceByteHash?: string;
}

export type LibraryDocumentSource =
  | LibraryDocumentHandleSource
  | LibraryDocumentSnapshotSource
  | LibraryDocumentPlaceholderSource
  | LibraryDocumentFolderSource;

export interface LinkedFileDate {
  readonly size: number;
  /** The file's own date in epoch ms. */
  readonly modified: number;
}

/** What tells a linked file from another one under the same name. Size and date spare reading an unchanged file. */
export interface LinkedFileFacts {
  /**
   * Lowercase hex SHA-256 of the file's bytes. Missing for a photo edited before this was kept: the size and date are
   * then those the file had when the app first looked, and nobody can say that it was the photo's own file even then.
   */
  readonly hash?: string;
  readonly size?: number;
  /** The file's own date in epoch ms. */
  readonly modified?: number;
  /** The file under this name that the person called another photo. It is not asked about again. */
  readonly another?: LinkedFileDate;
}

/** A file inside a folder the desktop shell granted: the grant's id and a safe relative path. */
export interface LibraryFolderFileLink {
  /** 32 lowercase hex characters minted by the desktop shell. */
  grantId: string;
  /** Slash-joined path inside the granted folder; never absolute, never `..`. */
  path: string;
}

/**
 * A desktop photo linked by folder grant (desktop folder-sources plan §4). Read through
 * `readLinkedFile` only; the web never writes one. Local-only: sync reports it as a device
 * file (`{ kind: 'handle' }`) with no grant id or path.
 */
export interface LibraryDocumentFolderSource extends LibraryFolderFileLink {
  kind: 'folder';
}

/** Re-openable file handle (Chromium File System Access API). */
export interface LibraryDocumentHandleSource {
  kind: 'handle';
  handle: FileSystemFileHandle;
}

/** Tile snapshot persisted in the `gimpshop-library-tiles` database. */
export interface LibraryDocumentSnapshotSource {
  kind: 'snapshot';
  tileDocumentId: string;
  /** Authoritative snapshot fidelity. Undefined on legacy Library references. */
  fidelity?: SnapshotFidelity;
}

/**
 * A document known only from a cloud backup whose bytes are not present on this
 * device. Restored metadata (title/thumbnail/dimensions) renders in the Projects
 * browser flagged "On another device"; the artifact is downloadable per-doc.
 *
 * - `remote-handle`  the original was a `handle` source (the user's on-disk file);
 *   its bytes are never uploaded, so it can only be re-opened on the origin device.
 * - `remote-pending` the original was a `snapshot` whose artifact lives in cloud
 *   storage and has not been downloaded to this device yet.
 */
export interface LibraryDocumentPlaceholderSource {
  kind: 'placeholder';
  reason: 'remote-handle' | 'remote-pending';
}

/**
 * Operator-authored standing context for future work on one Library project.
 *
 * Project Detail mounts the lazy standing-brief editor; its explicit handoff
 * compiles this record into the visible Agent Run goal. Creative Partner reuses
 * this canonical intent rather than introducing another project brief.
 */
export interface LibraryProjectBriefV1 {
  readonly objective: string;
  readonly keep: readonly string[];
  readonly avoid: readonly string[];
  readonly successChecks: readonly string[];
  readonly updatedAt: number;
}

/** One operator-authored result recorded in a project's bounded decision ledger. */
export interface LibraryProjectDecisionV1 {
  readonly id: string;
  readonly at: number;
  readonly verdict: 'kept' | 'undone';
  readonly note: string;
}

/**
 * Persisted cloud-backup bookkeeping for a single project. Present only once a
 * project has been opted into Cloud backup; absent (undefined) means "Local
 * only". Last-write-wins by client `updatedAt`; `remoteRev` detects that the
 * server copy advanced since our last pull. None of these counters are ever
 * uploaded — they are device-local sync state.
 */
export interface LibraryProjectSyncMeta {
  /** Whether Cloud backup is enabled for this project on this device. */
  enabled: boolean;
  /** Epoch ms of the last successful push/pull, or `null` if never synced. */
  syncedAt: number | null;
  /** Server `rev` counter observed at the last sync, or `null` if never synced. */
  remoteRev: number | null;
  /** Human-readable message from the last failed sync, or `null` when healthy. */
  lastError: string | null;
  /**
   * Epoch ms we last overwrote a newer-looking remote copy (the informational
   * "Cloud copy replaced" notice), or `null` when no such conflict is pending.
   */
  replacedRemoteAt: number | null;
  /**
   * Current-account management state for a cloud copy retained after backup is
   * disabled. This field grants no upload authority and is actionable only
   * when joined to the exact disabled consent sidecar for the signed-in account.
   */
  remoteCopyState?: 'retained' | 'delete-pending' | 'absent';
  /**
   * The photos the cloud copy held when this device last agreed with it. A photo missing from the
   * cloud was deleted elsewhere only if it is listed here; any other local photo was never backed
   * up and must be kept. Absent on rows written before this record existed, which proves nothing.
   */
  acknowledgedDocuments?: readonly LibrarySyncAcknowledgedDocument[];
}

export interface LibrarySyncAcknowledgedDocument {
  readonly id: string;
  /**
   * The saved pixels this device held for the photo then; a different id now means an edit the
   * cloud has not seen. `null`: the photo was a linked file, so any saved pixels are such an edit.
   * Absent: unknown whether the pixels here match the cloud's, so they are never dropped.
   */
  readonly tileDocumentId?: string | null;
}

/**
 * A durable, named collection of documents (Pro Projects panel + the free IMP7
 * Projects browser). All IMP7 fields (`notes`, `colorTag`, `lastOpenedAt`,
 * `openCount`, `sync`) and AX15 fields (`brief`, `decisions`) are optional so
 * older records load unchanged.
 */
export interface LibraryProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  documents: LibraryDocumentRef[];
  /** Local lifecycle states retain every source and saved version. */
  editingSession?: { documentIds: string[]; activeDocumentId?: string };
  archivedAt?: number;
  deletedAt?: number;
  /**
   * Free-form user notes, hard-capped at 10,000 chars
   * (`MAX_LIBRARY_PROJECT_NOTES_CHARS`). Undefined for notes-less/v1 records.
   */
  notes?: string;
  /** Standing project brief (AX15). Local-only: excluded from the Cloud allowlist. */
  brief?: LibraryProjectBriefV1;
  /** Bounded settled-decision ledger (AX15), newest last. */
  decisions?: readonly LibraryProjectDecisionV1[];
  /** One of the eight fixed color-tag swatches, or undefined for "no color". */
  colorTag?: ProjectColorTag;
  /** Epoch ms the project was last opened; drives "Last opened" analytics. */
  lastOpenedAt?: number;
  /** How many times the project has been opened (bumped by `touchProjectOpened`). */
  openCount?: number;
  /** Cloud-backup bookkeeping; undefined means "Local only" (never backed up). */
  sync?: LibraryProjectSyncMeta;
  /** The desktop folder grant this project was imported from. Local-only; never on the web. */
  folderSource?: LibraryProjectFolderSource;
  /**
   * Products and the shot list: excluded from the Cloud allowlist, carried only by a Back Up Project file. Other builds
   * may have written it, so read it only through `readProductSheet`, never directly.
   */
  productSheet?: LibraryProductSheet;
  /**
   * Photos in the stored row this build cannot read. Set on read only, never stored: `documents` then lacks them, so
   * the record checks refuse to write a project that carries this field.
   */
  unreadablePhotos?: readonly LibraryUnreadablePhoto[];
}

/** One photo this build cannot read. Its stored record stays exactly as it was written. */
export interface LibraryUnreadablePhoto {
  /** Place in the stored photo list, counted from zero. */
  readonly index: number;
  readonly title?: string;
}

/** A stored project whose own record this build cannot read. It is listed, never opened or written. */
export interface ClosedLibraryProject {
  readonly id: string;
  readonly name?: string;
  readonly photoCount?: number;
  readonly inTrash: boolean;
}

/** What a person says about the products of a project. `products` rows and `shots` are checked one by one when read. */
export interface LibraryProductSheet {
  readonly version: 1;
  /** Absent while the project uses the default shot list. */
  readonly shots?: readonly LibraryProductShot[];
  readonly products: readonly LibraryProductDetails[];
}

export interface LibraryProductShot { readonly id: string; readonly label: string }

export interface LibraryProductDetails {
  /** The family id its photos store in `productFamily`; a listed product without photos has one no photo stores yet. */
  readonly id: string;
  readonly name: string;
  readonly code?: string;
  readonly variant?: string;
  readonly note?: string;
  /** Set when the last imported product list did not include this saved product. */
  readonly notInList?: true;
}

/** A project's desktop folder grant and the folder's display name. */
export interface LibraryProjectFolderSource {
  kind: 'grant';
  grantId: string;
  name: string;
}

/** The eight fixed project color-tag swatches (plus the undefined "none"). */
export type ProjectColorTag =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'gray';

/**
 * The non-JSON-serializable / heavy side-table for a single recent entry. The
 * localStorage MRU stays the authoritative ordered list; this record is keyed
 * by the same deterministic id (see `recentAssetId`) and holds only the bits
 * localStorage cannot: the preview data URL and a re-grantable file handle.
 */
export interface RecentAsset {
  /** Deterministic id derived from name + kind (see `recentAssetId`). */
  id: string;
  /** Preview data URL, capped at ~48 KB (`MAX_LIBRARY_THUMBNAIL_BYTES`). */
  thumbnail?: string;
  /** Re-grantable file handle when captured on a Chromium open/drop. */
  handle?: FileSystemFileHandle;
  /** Last-touched timestamp; used to prune to `MAX_RECENT_ASSETS`. */
  updatedAt: number;
}

export type { RecentFileKind };
