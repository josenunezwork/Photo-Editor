import type { ComponentType } from 'react';
import type { SnapshotFidelity } from '@/lib/library/types';

export interface VersionReviewSource {
  readonly tileDocumentId: string;
  readonly title: string;
  readonly width?: number;
  readonly height?: number;
  readonly revision?: number;
  readonly fidelity?: SnapshotFidelity;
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
}
export interface VersionReviewView extends VersionReviewBodyProps {
  readonly Body: ComponentType<VersionReviewBodyProps> | null;
  readonly failed: boolean;
}
export interface VersionReviewMetadata {
  readonly width: number;
  readonly height: number;
  readonly fidelity: SnapshotFidelity;
}
export type VersionReviewPreview =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly metadata: VersionReviewMetadata }
  | { readonly status: 'missing' | 'corrupt' | 'oversize' | 'display-unavailable'; readonly metadata?: VersionReviewMetadata };

/**
 * The allowance includes the full composite backing buffer, its ImageData copy,
 * both fitted display canvases and one resized bitmap. Native header/tile reads
 * and browser scratch storage are additional, as in the Cull preview contract.
 */
export const VERSION_REVIEW_PREVIEW_BYTES = 96 * 1024 * 1024;
export const VERSION_REVIEW_PREVIEW_EDGE = 1024;
const FITTED_SURFACE_BYTES = VERSION_REVIEW_PREVIEW_EDGE ** 2 * 4;

export function admittedVersionReviewDimensions(width: number, height: number): boolean {
  const bytes = width * height * 4;
  return Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0
    && Number.isSafeInteger(bytes) && bytes * 2 + FITTED_SURFACE_BYTES * 3 <= VERSION_REVIEW_PREVIEW_BYTES;
}

export function admittedVersionReviewBuffer(backingBytes: number, width: number, height: number): boolean {
  return admittedVersionReviewDimensions(width, height)
    && backingBytes + width * height * 4 + FITTED_SURFACE_BYTES * 3 <= VERSION_REVIEW_PREVIEW_BYTES;
}

export function fittedVersionReviewSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, VERSION_REVIEW_PREVIEW_EDGE / width, VERSION_REVIEW_PREVIEW_EDGE / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
