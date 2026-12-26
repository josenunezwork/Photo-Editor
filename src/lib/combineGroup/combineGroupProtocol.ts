/**
 * Typed protocol between the Combine Group Photos dialog and `combineGroupPhotos.worker.ts`.
 * No UI or DOM types here so both the worker and page share one tiny contract.
 */

import type { SceneVerification, SimilarityTransform } from './alignGroupPhotos';

export interface GroupPhotoInput {
  readonly id: string;
  readonly name: string;
  readonly file: File;
}

export interface AlignedShotInfo {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly qualityScore: number;
  readonly sameScene: boolean;
  readonly transform: SimilarityTransform;
  readonly verification: SceneVerification;
  /** Small thumbnail RGBA (`thumbW x thumbH`) for the base-shot strip. */
  readonly thumbWidth: number;
  readonly thumbHeight: number;
  readonly thumbRgba: ArrayBuffer;
}

/** One taken part in reference-image pixel coordinates (full-resolution of the reference shot). */
export interface GroupPhotoPick {
  readonly id: string;
  readonly shotIndex: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

export interface SpotThumbnail {
  readonly shotIndex: number;
  readonly name: string;
  readonly covered: boolean;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
}

export interface PreviewSeamOutline {
  readonly pickId: string;
  /** Evenly spaced normalized `(x, y)` points in `[0, 1]` tracing the blended seam around the spot. */
  readonly points: readonly { readonly x: number; readonly y: number }[];
}

export interface FullResPatchLayer {
  readonly pickId: string;
  readonly shotIndex: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly maskAlpha8: ArrayBuffer;
}

export type CombineGroupWorkerRequest =
  | {
    readonly kind: 'align';
    readonly requestId: number;
    readonly inputs: readonly GroupPhotoInput[];
  }
  | {
    readonly kind: 'sample-spot';
    readonly requestId: number;
    readonly baseIndex: number;
    readonly cx: number;
    readonly cy: number;
    readonly radius: number;
  }
  | {
    readonly kind: 'render-preview';
    readonly requestId: number;
    readonly baseIndex: number;
    readonly picks: readonly GroupPhotoPick[];
  }
  | {
    readonly kind: 'render-tile';
    readonly requestId: number;
    readonly baseIndex: number;
    readonly picks: readonly GroupPhotoPick[];
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }
  | {
    readonly kind: 'build-full-res';
    readonly requestId: number;
    readonly baseIndex: number;
    readonly picks: readonly GroupPhotoPick[];
  };

export type CombineGroupWorkerResponse =
  | {
    readonly kind: 'progress';
    readonly requestId: number;
    readonly fraction: number;
    readonly step: string;
  }
  | {
    readonly kind: 'aligned';
    readonly requestId: number;
    readonly refWidth: number;
    readonly refHeight: number;
    readonly previewWidth: number;
    readonly previewHeight: number;
    readonly bestBaseIndex: number;
    readonly shots: readonly AlignedShotInfo[];
    readonly previewRgba: ArrayBuffer;
    readonly matchedCount: number;
  }
  | {
    readonly kind: 'spot-samples';
    readonly requestId: number;
    readonly samples: readonly SpotThumbnail[];
  }
  | {
    readonly kind: 'preview-rendered';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly outlines: readonly PreviewSeamOutline[];
  }
  | {
    readonly kind: 'tile-rendered';
    readonly requestId: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly originalRgba: ArrayBuffer | null;
  }
  | {
    readonly kind: 'full-res-built';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly baseName: string;
    readonly baseRgba: ArrayBuffer;
    readonly layers: readonly FullResPatchLayer[];
  }
  | {
    readonly kind: 'error';
    readonly requestId: number;
    readonly message: string;
  };
