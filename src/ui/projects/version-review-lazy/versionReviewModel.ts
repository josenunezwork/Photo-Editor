import type { ComponentType } from 'react';
import { MAX_IMAGE_DATA_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import type { LibraryDocumentSource, LibraryFolderFileLink, SnapshotFidelity } from '@/lib/library/types';

export interface VersionReviewSource {
  readonly tileDocumentId: string;
  /** A linked original is read on demand and has no stored snapshot identity. */
  readonly originalHandle?: FileSystemFileHandle;
  /** `originalHandle`'s twin: a kept original linked through a desktop folder grant. */
  readonly originalFolder?: LibraryFolderFileLink;
  readonly title: string;
  readonly width?: number;
  readonly height?: number;
  readonly revision?: number;
  readonly fidelity?: SnapshotFidelity;
}
type OriginalLinks = Pick<VersionReviewSource, 'originalHandle' | 'originalFolder'>;

/** True for the "Original" entry: a linked original file (handle or folder grant), not a stored version. */
export function isOriginalVersionSource(source: OriginalLinks): boolean {
  return Boolean(source.originalHandle || source.originalFolder);
}

/** The linked source to read for an Original entry; the handle wins when both are present. */
export function originalVersionLinkedSource(source: OriginalLinks): LibraryDocumentSource | null {
  if (source.originalHandle) return { kind: 'handle', handle: source.originalHandle };
  if (source.originalFolder) return { kind: 'folder', grantId: source.originalFolder.grantId, path: source.originalFolder.path };
  return null;
}

export interface VersionReviewChoice extends VersionReviewSource {
  readonly id: string;
  readonly savedAt: number;
  readonly description: string;
}
export interface VersionReviewTarget {
  readonly projectId: string;
  readonly createdAt: number;
  readonly refId: string;
  readonly identity: string;
  readonly addedAt: number;
  readonly head: VersionReviewSource;
  readonly versions: readonly VersionReviewChoice[];
}
export interface VersionReviewBodyProps {
  readonly target: VersionReviewTarget;
  readonly current: () => boolean;
  readonly prepare: (task: () => Promise<void>) => void;
  readonly openCopy: (id: string) => void;
  readonly restore: (id: string) => void;
  readonly footerHost?: HTMLElement | null;
}
export interface VersionReviewView extends VersionReviewBodyProps {
  readonly Body: ComponentType<VersionReviewBodyProps> | null;
  readonly failed: boolean;
}
export interface VersionReviewMetadata {
  readonly width: number;
  readonly height: number;
  readonly fidelity: SnapshotFidelity | 'original';
}
export type VersionReviewPreview =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly metadata: VersionReviewMetadata }
  | { readonly status: 'missing' | 'corrupt' | 'oversize' | 'display-unavailable'; readonly metadata?: VersionReviewMetadata };

/**
 * Version review builds fitted previews directly at display resolution (`<= 1024px`
 * on the long edge) by streaming stored tiles, so full-resolution 24–50+ MP camera
 * files compare without retaining full-resolution RGBA8 copies in memory.
 */
export const VERSION_REVIEW_PREVIEW_BYTES = 96 * 1024 * 1024;
export const VERSION_REVIEW_PREVIEW_EDGE = 1024;
const FITTED_SURFACE_BYTES = VERSION_REVIEW_PREVIEW_EDGE ** 2 * 4;

export function admittedVersionReviewDimensions(width: number, height: number): boolean {
  const bytes = width * height * 4;
  return Number.isSafeInteger(width) && width > 0 && width <= MAX_IMAGE_DATA_DIMENSION
    && Number.isSafeInteger(height) && height > 0 && height <= MAX_IMAGE_DATA_DIMENSION
    && Number.isSafeInteger(bytes) && bytes <= MAX_RGBA8_BUFFER_BYTES;
}

export function admittedVersionReviewBuffer(fittedBackingBytes: number, fittedWidth: number, fittedHeight: number): boolean {
  const fittedBytes = fittedWidth * fittedHeight * 4;
  return Number.isSafeInteger(fittedWidth) && fittedWidth > 0 && fittedWidth <= VERSION_REVIEW_PREVIEW_EDGE
    && Number.isSafeInteger(fittedHeight) && fittedHeight > 0 && fittedHeight <= VERSION_REVIEW_PREVIEW_EDGE
    && Number.isSafeInteger(fittedBackingBytes) && fittedBackingBytes >= fittedBytes
    && fittedBackingBytes + fittedBytes + FITTED_SURFACE_BYTES * 2 <= VERSION_REVIEW_PREVIEW_BYTES;
}

export function fittedVersionReviewSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, VERSION_REVIEW_PREVIEW_EDGE / width, VERSION_REVIEW_PREVIEW_EDGE / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
