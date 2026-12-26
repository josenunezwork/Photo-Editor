/**
 * Typed protocol between the Panorama dialog and `panorama.worker.ts`.
 */

import type { PanoramaProjection } from './panoramaGeometry';

export interface PanoramaPhotoInput {
  readonly id: string;
  readonly name: string;
  readonly file: File;
  /** Original <= 256 KiB header preserved when TIFF/HEIC/RAW was transcoded before entering the worker. */
  readonly exifHeader?: ArrayBuffer;
}

export interface PanoramaOutputSizeInfo {
  /** Native pixel dimensions the joined photos actually hold. */
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  /** Final dimensions capped to the app's graphics & memory limits. */
  readonly finalWidth: number;
  readonly finalHeight: number;
  /** True when the panorama had to be reduced to fit the app's limit. */
  readonly wasReduced: boolean;
}

export type PanoramaWorkerRequest =
  | {
    readonly kind: 'analyze';
    readonly requestId: number;
    readonly inputs: readonly PanoramaPhotoInput[];
    readonly maxTextureSize: number;
    readonly maxOutputPixels: number;
  }
  | {
    readonly kind: 'render-preview';
    readonly requestId: number;
    readonly cropToRectangle: boolean;
    readonly horizonTiltDeg: number;
    readonly quality: 'fast' | 'sharp';
    readonly maxTextureSize: number;
    readonly maxOutputPixels: number;
  }
  | {
    readonly kind: 'build-full-res';
    readonly requestId: number;
    readonly cropToRectangle: boolean;
    readonly horizonTiltDeg: number;
    readonly maxTextureSize: number;
    readonly maxOutputPixels: number;
  }
  | {
    readonly kind: 'ack-tile';
    readonly requestId: number;
    readonly proceed: boolean;
  };

export type PanoramaWorkerResponse =
  | {
    readonly kind: 'progress';
    readonly requestId: number;
    readonly fraction: number;
    readonly step: string;
  }
  | {
    readonly kind: 'analyzed';
    readonly requestId: number;
    readonly matchedCount: number;
    readonly excludedNames: readonly string[];
    readonly projection: PanoramaProjection;
    readonly previewWidth: number;
    readonly previewHeight: number;
    readonly previewRgba: ArrayBuffer;
    readonly sizeInfo: PanoramaOutputSizeInfo;
  }
  | {
    readonly kind: 'preview-rendered';
    readonly requestId: number;
    readonly quality: 'fast' | 'sharp';
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly sizeInfo: PanoramaOutputSizeInfo;
  }
  | {
    readonly kind: 'full-res-start';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly sizeInfo: PanoramaOutputSizeInfo;
    readonly baseTitle: string;
    readonly tileCount: number;
  }
  | {
    readonly kind: 'full-res-tile';
    readonly requestId: number;
    readonly tileIndex: number;
    readonly tileCount: number;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly rgba: ArrayBuffer;
  }
  | {
    readonly kind: 'full-res-done';
    readonly requestId: number;
    readonly width: number;
    readonly height: number;
    readonly sizeInfo: PanoramaOutputSizeInfo;
    readonly baseTitle: string;
    readonly peakTrackedBytes: number;
    readonly peakJsHeapBytes: number | null;
  }
  | {
    readonly kind: 'error';
    readonly requestId: number;
    readonly message: string;
  };
