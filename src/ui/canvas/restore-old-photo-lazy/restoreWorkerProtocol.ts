import type { PreviewRepairLayers } from '@/lib/restoreOldPhoto/applyOldPhotoRestore';
import type { RestoreFaultId, RestorePhotoAnalysis } from '@/lib/restoreOldPhoto/restoreTypes';

export type RestoreWorkerRequest =
  | {
    readonly kind: 'analyze';
    readonly width: number;
    readonly height: number;
    readonly pixels: ArrayBuffer;
    readonly previewMaxEdge: number;
  }
  | {
    readonly kind: 'render-full';
    readonly width: number;
    readonly height: number;
    readonly pixels: ArrayBuffer;
    readonly analysis: RestorePhotoAnalysis;
    readonly enabled: readonly RestoreFaultId[];
    readonly angleStrength: number;
    /** True when the target layer has no rotation/quad, allowing sparse repair layers to be tightly cropped. */
    readonly allowCrop: boolean;
  };

export interface RestoreFullLayerBuffer {
  readonly id: 'angle' | 'dust' | 'scratches' | 'stains';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
}

export type RestoreWorkerResponse =
  | { readonly kind: 'progress'; readonly fraction: number; readonly stage: string }
  | {
    readonly kind: 'analyzed';
    readonly analysis: RestorePhotoAnalysis;
    readonly preview: {
      readonly width: number;
      readonly height: number;
      readonly printWidth: number;
      readonly printHeight: number;
      readonly baseRaw: ArrayBuffer;
      readonly baseRectified: ArrayBuffer;
      readonly dustLayer: ArrayBuffer | null;
      readonly scratchesLayer: ArrayBuffer | null;
      readonly stainsLayer: ArrayBuffer | null;
    };
  }
  | { readonly kind: 'rendered-full'; readonly layers: readonly RestoreFullLayerBuffer[] }
  | { readonly kind: 'failed'; readonly message: string };

export function previewFromTransfer(
  raw: Extract<RestoreWorkerResponse, { kind: 'analyzed' }>['preview'],
): PreviewRepairLayers {
  return {
    width: raw.width,
    height: raw.height,
    printWidth: raw.printWidth,
    printHeight: raw.printHeight,
    baseRaw: new Uint8Array(raw.baseRaw),
    baseRectified: new Uint8Array(raw.baseRectified),
    dustLayer: raw.dustLayer ? new Uint8Array(raw.dustLayer) : null,
    scratchesLayer: raw.scratchesLayer ? new Uint8Array(raw.scratchesLayer) : null,
    stainsLayer: raw.stainsLayer ? new Uint8Array(raw.stainsLayer) : null,
  };
}
