/**
 * Typed worker protocol for Photo Mosaic off-main-thread target decoding, parallel photo analysis,
 * constrained matching, and low-memory strip-by-strip rendering + PNG compression.
 */

import type {
  MosaicGapColor,
  MosaicTileAssignment,
  MosaicTileCell,
  MosaicTileShape,
} from './photoMosaicTypes';

export interface WorkerPhotoSourceItem {
  readonly index: number;
  readonly photoId: string;
  readonly name: string;
  readonly blob: Blob;
}

/** Per-shape saliency focus and 3×3 OKLab descriptor computed once at ingest so shape switches are instant. */
export interface AnalyzedPhotoShapeData {
  readonly cropX: number;
  readonly cropY: number;
  readonly oklab3x3: Float32Array;
}

export interface AnalyzedPhotoResult {
  readonly index: number;
  readonly photoId: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly thumbWidth: number;
  readonly thumbHeight: number;
  readonly thumbRgba: ArrayBuffer;
  readonly byShape: Readonly<Record<MosaicTileShape, AnalyzedPhotoShapeData>>;
}

export interface WorkerMatchPhotoItem {
  readonly photoId: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly cropX: number;
  readonly cropY: number;
  readonly oklab3x3: Float32Array;
}

export interface WorkerStripTileSpec {
  readonly cell: MosaicTileCell;
  readonly photoId: string;
  readonly cropX: number;
  readonly cropY: number;
  readonly target3x3Rgb: Uint8Array;
  /** Source blob passed once if not already cached in the worker LRU; null when cached. */
  readonly blob: Blob | null;
}

export type PhotoMosaicWorkerRequest =
  | {
    readonly kind: 'decode-target';
    readonly requestId: number;
    readonly blob: Blob;
    readonly maxEdge: number;
  }
  | {
    readonly kind: 'analyze-batch';
    readonly requestId: number;
    readonly items: readonly WorkerPhotoSourceItem[];
  }
  | {
    readonly kind: 'match-plan';
    readonly requestId: number;
    readonly targetWidth: number;
    readonly targetHeight: number;
    readonly targetAnalysisWidth: number;
    readonly targetAnalysisHeight: number;
    readonly targetAnalysisRgba: ArrayBuffer;
    readonly shape: MosaicTileShape;
    readonly columns: number;
    readonly gapRatio: number;
    readonly photos: readonly WorkerMatchPhotoItem[];
    readonly manualOverrides: readonly (readonly [number, number])[];
  }
  | {
    readonly kind: 'render-strip';
    readonly requestId: number;
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly stripY: number;
    readonly stripHeight: number;
    readonly shape: MosaicTileShape;
    readonly gapRatio: number;
    readonly gapColor: MosaicGapColor;
    readonly tintStrength: number;
    readonly encodeJpegQuality: number | null;
    readonly tiles: readonly WorkerStripTileSpec[];
  }
  | {
    readonly kind: 'png-begin';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly dpi: number;
  }
  | {
    readonly kind: 'render-png-strip';
    readonly requestId: number;
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly stripY: number;
    readonly stripHeight: number;
    readonly shape: MosaicTileShape;
    readonly gapRatio: number;
    readonly gapColor: MosaicGapColor;
    readonly tintStrength: number;
    readonly tiles: readonly WorkerStripTileSpec[];
  }
  | {
    readonly kind: 'png-finish';
    readonly requestId: number;
  }
  | {
    readonly kind: 'clear-cache';
    readonly requestId: number;
  };

export type PhotoMosaicWorkerResponse =
  | {
    readonly kind: 'target-decoded';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly analysisWidth: number;
    readonly analysisHeight: number;
    readonly analysisRgba: ArrayBuffer;
    readonly previewBlob: Blob;
  }
  | {
    readonly kind: 'analyze-progress';
    readonly requestId: number;
    readonly completed: number;
    readonly total: number;
  }
  | {
    readonly kind: 'analyze-result';
    readonly requestId: number;
    readonly photos: readonly AnalyzedPhotoResult[];
    readonly skipped: number;
  }
  | {
    readonly kind: 'match-result';
    readonly requestId: number;
    readonly columns: number;
    readonly rows: number;
    readonly cells: readonly MosaicTileCell[];
    readonly targetOklab3x3: readonly Float32Array[];
    readonly targetSrgb3x3: readonly Uint8Array[];
    readonly targetDetailWeights: Float32Array;
    readonly assignments: readonly MosaicTileAssignment[];
    readonly usedUniqueCount: number;
    readonly minSamePhotoDistance: number;
  }
  | {
    readonly kind: 'strip-result';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly rgba?: ArrayBuffer;
    readonly jpeg?: ArrayBuffer;
    readonly cachedPhotoIds: readonly string[];
  }
  | {
    readonly kind: 'png-chunks';
    readonly requestId: number;
    readonly chunks: readonly ArrayBuffer[];
    readonly totalBytesWritten: number;
    readonly cachedPhotoIds?: readonly string[];
  }
  | {
    readonly kind: 'cache-cleared';
    readonly requestId: number;
  }
  | {
    readonly kind: 'error';
    readonly requestId: number;
    readonly message: string;
  };
