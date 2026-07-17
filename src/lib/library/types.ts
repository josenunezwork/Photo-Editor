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
 * `FileSystemFileHandle` (Chromium) or a tile snapshot living in the separate
 * `gimpshop-library-tiles` tile database.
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
}

export type LibraryDocumentSource = LibraryDocumentHandleSource | LibraryDocumentSnapshotSource;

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

/** A durable, named collection of documents (Pro Projects panel). */
export interface LibraryProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  documents: LibraryDocumentRef[];
}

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
