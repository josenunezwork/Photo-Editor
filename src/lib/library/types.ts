/**
 * Shared types for the client-side project/recents Library (IMP6 Home & Library
 * layer). These describe the records persisted in the `gimpshop-library`
 * IndexedDB database. IndexedDB structured-clones `FileSystemFileHandle`s, so —
 * unlike the JSON-only localStorage MRU (`gimpshop.recentFiles.v1`) — this store
 * can durably hold re-openable file handles alongside heavy thumbnail bytes.
 */

import type { RecentFileKind } from '@/lib/recent';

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
}

export type LibraryDocumentSource =
  | LibraryDocumentHandleSource
  | LibraryDocumentSnapshotSource
  | LibraryDocumentPlaceholderSource;

/** Re-openable file handle (Chromium File System Access API). */
export interface LibraryDocumentHandleSource {
  kind: 'handle';
  handle: FileSystemFileHandle;
}

/** Tile snapshot persisted in the `gimpshop-library-tiles` database. */
export interface LibraryDocumentSnapshotSource {
  kind: 'snapshot';
  tileDocumentId: string;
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
}

/**
 * A durable, named collection of documents (Pro Projects panel + the free IMP7
 * Projects browser). All IMP7 fields (`notes`, `colorTag`, `lastOpenedAt`,
 * `openCount`, `sync`) are optional so v1 records load unchanged.
 */
export interface LibraryProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  documents: LibraryDocumentRef[];
  /**
   * Free-form user notes, hard-capped at 10,000 chars
   * (`MAX_LIBRARY_PROJECT_NOTES_CHARS`). Undefined for notes-less/v1 records.
   */
  notes?: string;
  /** One of the eight fixed color-tag swatches, or undefined for "no color". */
  colorTag?: ProjectColorTag;
  /** Epoch ms the project was last opened; drives "Last opened" analytics. */
  lastOpenedAt?: number;
  /** How many times the project has been opened (bumped by `touchProjectOpened`). */
  openCount?: number;
  /** Cloud-backup bookkeeping; undefined means "Local only" (never backed up). */
  sync?: LibraryProjectSyncMeta;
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
