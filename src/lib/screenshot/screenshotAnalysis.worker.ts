import { analyzeScreenshotPixels } from './screenshotDetect';
import {
  renderBackdropCoverPixels,
  renderIrreversibleHidePixels,
  renderMagnifyLoupePixels,
} from './screenshotPatches';
import type {
  HideAnnotation,
  ScreenshotAnalysis,
  ScreenshotHideStyle,
  ScreenshotPixelBuffer,
  ScreenshotRect,
} from './screenshotTypes';

export type ScreenshotPatchJob =
  | {
    readonly key: string;
    readonly kind: 'hide';
    readonly srcRect: ScreenshotRect;
    readonly outWidth: number;
    readonly outHeight: number;
    readonly style: ScreenshotHideStyle;
    readonly solidColor: string;
  }
  | {
    readonly key: string;
    readonly kind: 'magnify';
    readonly activeRect: ScreenshotRect;
    readonly targetU: number;
    readonly targetV: number;
    readonly sourceRadiusPx: number;
    readonly loupeDiameterPx: number;
    readonly hides: readonly HideAnnotation[];
    readonly chromeTone: 'light' | 'dark';
  }
  | {
    readonly key: string;
    readonly kind: 'backdrop';
    readonly targetW: number;
    readonly targetH: number;
    readonly maxEdge: number;
  };

export type ScreenshotWorkerRequest =
  | {
    readonly id: number;
    readonly kind: 'analyze';
    readonly buffer: ArrayBuffer;
    readonly width: number;
    readonly height: number;
  }
  | {
    readonly id: number;
    readonly kind: 'set-backdrop';
    readonly buffer: ArrayBuffer | null;
    readonly width: number;
    readonly height: number;
  }
  | {
    readonly id: number;
    readonly kind: 'render-patches';
    readonly jobs: readonly ScreenshotPatchJob[];
  };

export interface ScreenshotWorkerPatchOutput {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
}

export type ScreenshotWorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly fraction: number }
  | { readonly id: number; readonly kind: 'result'; readonly analysis: ScreenshotAnalysis }
  | { readonly id: number; readonly kind: 'backdrop-set' }
  | { readonly id: number; readonly kind: 'patches'; readonly patches: readonly ScreenshotWorkerPatchOutput[] }
  | { readonly id: number; readonly kind: 'error'; readonly message: string };

interface WorkerScope {
  onmessage: ((event: MessageEvent<ScreenshotWorkerRequest>) => void) | null;
  postMessage: (message: ScreenshotWorkerResponse, transfer?: Transferable[]) => void;
}

const scope = self as unknown as WorkerScope;

let retainedSource: ScreenshotPixelBuffer | null = null;
let retainedBackdrop: ScreenshotPixelBuffer | null = null;

scope.onmessage = (event) => {
  const req = event.data;
  if (!req) return;
  try {
    if (req.kind === 'analyze') {
      const data = new Uint8Array(req.buffer);
      retainedSource = { width: req.width, height: req.height, data };
      const analysis = analyzeScreenshotPixels(data, req.width, req.height, (fraction) => {
        scope.postMessage({ id: req.id, kind: 'progress', fraction });
      });
      scope.postMessage({ id: req.id, kind: 'result', analysis });
      return;
    }

    if (req.kind === 'set-backdrop') {
      retainedBackdrop = req.buffer && req.width > 0 && req.height > 0
        ? { width: req.width, height: req.height, data: new Uint8Array(req.buffer) }
        : null;
      scope.postMessage({ id: req.id, kind: 'backdrop-set' });
      return;
    }

    if (req.kind === 'render-patches') {
      const patches: ScreenshotWorkerPatchOutput[] = [];
      const transfer: Transferable[] = [];
      for (const job of req.jobs) {
        let rendered: ScreenshotPixelBuffer | null = null;
        if (job.kind === 'hide' && retainedSource) {
          rendered = renderIrreversibleHidePixels(
            retainedSource,
            job.srcRect,
            job.outWidth,
            job.outHeight,
            job.style,
            job.solidColor,
          );
        } else if (job.kind === 'magnify' && retainedSource) {
          rendered = renderMagnifyLoupePixels(
            retainedSource,
            job.activeRect,
            job.targetU,
            job.targetV,
            job.sourceRadiusPx,
            job.loupeDiameterPx,
            job.hides,
            job.chromeTone,
          );
        } else if (job.kind === 'backdrop' && retainedBackdrop) {
          rendered = renderBackdropCoverPixels(
            retainedBackdrop,
            job.targetW,
            job.targetH,
            job.maxEdge,
          );
        }
        if (rendered) {
          const out = rendered.data.byteOffset === 0 && rendered.data.byteLength === rendered.data.buffer.byteLength
            ? rendered.data.buffer as ArrayBuffer
            : rendered.data.slice().buffer;
          patches.push({ key: job.key, width: rendered.width, height: rendered.height, buffer: out });
          transfer.push(out);
        }
      }
      scope.postMessage({ id: req.id, kind: 'patches', patches }, transfer);
    }
  } catch (error) {
    scope.postMessage({
      id: req.id,
      kind: 'error',
      message: error instanceof Error ? error.message : 'Screenshot worker task failed.',
    });
  }
};
