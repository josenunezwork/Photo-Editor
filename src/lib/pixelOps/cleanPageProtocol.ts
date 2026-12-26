import type { CleanPageMode } from './pageClean';
import type { PageCorners, PageShapeEstimate, PageShapePreset } from './pageGeometry';

/**
 * Typed request/response protocol for `cleanPage.worker.ts`.
 *
 * Raw RGBA and encoded JPEG buffers move across the boundary as transferred `ArrayBuffer`s so multi-page 12–24 MP
 * sessions avoid double allocation and main-thread stalls.
 */

export type CleanPageWorkerRequest =
  | {
      readonly kind: 'load-rgba';
      readonly requestId: number;
      readonly pageId: string;
      readonly width: number;
      readonly height: number;
      readonly rgba: ArrayBuffer;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'load-file';
      readonly requestId: number;
      readonly pageId: string;
      readonly file: File;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'render-preview';
      readonly requestId: number;
      readonly pageId: string;
      readonly corners: PageCorners;
      readonly shapePreset: PageShapePreset;
      readonly mode: CleanPageMode;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'render-crop';
      readonly requestId: number;
      readonly pageId: string;
      readonly corners: PageCorners;
      readonly shapePreset: PageShapePreset;
      readonly mode: CleanPageMode;
      readonly cropX: number;
      readonly cropY: number;
      readonly cropWidth: number;
      readonly cropHeight: number;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'render-full';
      readonly requestId: number;
      readonly pageId: string;
      readonly corners: PageCorners;
      readonly shapePreset: PageShapePreset;
      readonly mode: CleanPageMode;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'render-pdf-page';
      readonly requestId: number;
      readonly pageId: string;
      readonly corners: PageCorners;
      readonly shapePreset: PageShapePreset;
      readonly mode: CleanPageMode;
      readonly maxEdge?: number;
    }
  | {
      readonly kind: 'drop-page';
      readonly requestId: number;
      readonly pageId: string;
    };

export type CleanPageWorkerResponse =
  | {
      readonly kind: 'progress';
      readonly requestId: number;
      readonly fraction: number;
      readonly step: string;
    }
  | {
      readonly kind: 'page-loaded';
      readonly requestId: number;
      readonly pageId: string;
      readonly srcWidth: number;
      readonly srcHeight: number;
      readonly previewSrcWidth: number;
      readonly previewSrcHeight: number;
      readonly previewSrcRgba: ArrayBuffer;
      readonly corners: PageCorners;
      readonly found: boolean;
      readonly shape: PageShapeEstimate;
      readonly suggestedMode: CleanPageMode;
      readonly previewOutWidth: number;
      readonly previewOutHeight: number;
      readonly previewOutRgba: ArrayBuffer;
    }
  | {
      readonly kind: 'preview-rendered';
      readonly requestId: number;
      readonly pageId: string;
      readonly shape: PageShapeEstimate;
      readonly width: number;
      readonly height: number;
      readonly rgba: ArrayBuffer;
    }
  | {
      readonly kind: 'crop-rendered';
      readonly requestId: number;
      readonly pageId: string;
      readonly shape: PageShapeEstimate;
      readonly cropX: number;
      readonly cropY: number;
      readonly width: number;
      readonly height: number;
      readonly rgba: ArrayBuffer;
    }
  | {
      readonly kind: 'full-rendered';
      readonly requestId: number;
      readonly pageId: string;
      readonly shape: PageShapeEstimate;
      readonly width: number;
      readonly height: number;
      readonly rgba: ArrayBuffer;
    }
  | {
      readonly kind: 'pdf-page-rendered';
      readonly requestId: number;
      readonly pageId: string;
      readonly width: number;
      readonly height: number;
      readonly format: 'jpeg' | 'rgba';
      readonly bytes: ArrayBuffer;
    }
  | {
      readonly kind: 'page-dropped';
      readonly requestId: number;
      readonly pageId: string;
    }
  | {
      readonly kind: 'error';
      readonly requestId: number;
      readonly message: string;
    };
