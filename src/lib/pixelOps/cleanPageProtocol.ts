import type { CleanPageMode } from './pageClean';
import type { PageCorners, PageShapeEstimate } from './pageGeometry';

/** What the window and `cleanPage.worker.ts` say to each other. Pixels are handed over, never copied. */

interface PageRequest {
  readonly requestId: number;
  readonly pageId: string;
  /** The longest side a cleaned page may have. */
  readonly maxEdge?: number;
}

interface PageRenderRequest extends PageRequest {
  readonly corners: PageCorners;
  readonly mode: CleanPageMode;
}

export type CleanPageWorkerRequest =
  | PageRequest & { readonly kind: 'load-rgba'; readonly width: number; readonly height: number; readonly rgba: ArrayBuffer }
  | PageRequest & { readonly kind: 'load-file'; readonly file: File }
  | PageRenderRequest & { readonly kind: 'render-preview' }
  | PageRenderRequest & { readonly kind: 'render-full' }
  | PageRenderRequest & { readonly kind: 'render-pdf-page' }
  | PageRenderRequest & {
    readonly kind: 'render-crop';
    readonly cropX: number;
    readonly cropY: number;
    readonly cropWidth: number;
    readonly cropHeight: number;
  }
  | PageRequest & { readonly kind: 'drop-page' };

interface PageReply {
  readonly requestId: number;
  readonly pageId: string;
}

interface PagePixelsReply extends PageReply {
  readonly shape: PageShapeEstimate;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
}

export type CleanPageWorkerResponse =
  | { readonly kind: 'progress'; readonly requestId: number; readonly fraction: number; readonly step: string }
  | PageReply & {
    readonly kind: 'page-loaded';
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
  | PagePixelsReply & { readonly kind: 'preview-rendered' }
  | PagePixelsReply & { readonly kind: 'full-rendered' }
  | PagePixelsReply & { readonly kind: 'crop-rendered'; readonly cropX: number; readonly cropY: number }
  | PageReply & {
    readonly kind: 'pdf-page-rendered';
    readonly width: number;
    readonly height: number;
    readonly format: 'jpeg' | 'rgba';
    readonly bytes: ArrayBuffer;
  }
  | PageReply & { readonly kind: 'page-dropped' }
  | { readonly kind: 'error'; readonly requestId: number; readonly message: string };
