/** Typed protocol between Hide Private Details UI and `hidePrivateDetails.worker.ts`. */

import type {
  HidePrivateContours,
  HidePrivateMask,
  HidePrivateRect,
  HidePrivateRegion,
  HidePrivateStyle,
} from './hidePrivateTypes';
import type { DetectedTextOrPlate } from './findPrivateDetails';

export interface SerializedRegion {
  readonly id: string;
  readonly kind: HidePrivateRegion['kind'];
  readonly status: HidePrivateRegion['status'];
  readonly rect: HidePrivateRect;
  readonly mask?: { readonly width: number; readonly height: number; readonly alpha: ArrayBuffer };
  readonly seed: number;
}

export interface SerializedRedactionTile {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
  readonly mask: ArrayBuffer;
}

export type HidePrivateWorkerRequest =
  | {
    readonly id: number;
    readonly kind: 'find-text-and-plates';
    readonly width: number;
    readonly height: number;
    readonly docWidth: number;
    readonly docHeight: number;
    readonly rgba: ArrayBuffer;
    readonly faceRects: readonly HidePrivateRect[];
  }
  | {
    readonly id: number;
    readonly kind: 'click-fallback';
    readonly width: number;
    readonly height: number;
    readonly docWidth: number;
    readonly docHeight: number;
    readonly rgba: ArrayBuffer;
    readonly clickX: number;
    readonly clickY: number;
  }
  | {
    readonly id: number;
    readonly kind: 'compact-click-mask';
    readonly mask: ArrayBuffer;
    readonly docWidth: number;
    readonly docHeight: number;
    readonly docX: number;
    readonly docY: number;
  }
  | {
    readonly id: number;
    readonly kind: 'render-preview';
    readonly width: number;
    readonly height: number;
    readonly docWidth: number;
    readonly docHeight: number;
    readonly rgba: ArrayBuffer;
    readonly regions: readonly SerializedRegion[];
    readonly style: HidePrivateStyle;
  }
  | {
    readonly id: number;
    readonly kind: 'render-full';
    readonly width: number;
    readonly height: number;
    readonly rgba: ArrayBuffer;
    readonly regions: readonly SerializedRegion[];
    readonly style: HidePrivateStyle;
  };

export type HidePrivateWorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly fraction: number }
  | { readonly id: number; readonly kind: 'found-text-and-plates'; readonly items: readonly DetectedTextOrPlate[] }
  | {
    readonly id: number;
    readonly kind: 'clicked-fallback';
    readonly rect: HidePrivateRect;
    readonly maskWidth: number;
    readonly maskHeight: number;
    readonly maskAlpha: ArrayBuffer;
    readonly contours: HidePrivateContours;
  }
  | {
    readonly id: number;
    readonly kind: 'compacted-click-mask';
    readonly result: {
      readonly rect: HidePrivateRect;
      readonly maskWidth: number;
      readonly maskHeight: number;
      readonly maskAlpha: ArrayBuffer;
      readonly contours: HidePrivateContours;
    } | null;
  }
  | { readonly id: number; readonly kind: 'rendered-preview'; readonly rgba: ArrayBuffer }
  | {
    readonly id: number;
    readonly kind: 'rendered-full';
    readonly tileSet: {
      readonly unionRect: HidePrivateRect;
      readonly tiles: readonly SerializedRedactionTile[];
    } | null;
  }
  | { readonly id: number; readonly kind: 'error'; readonly message: string };

export function serializeRegionForWorker(region: HidePrivateRegion): { readonly item: SerializedRegion; readonly transfers: Transferable[] } {
  if (!region.mask) {
    return {
      item: {
        id: region.id,
        kind: region.kind,
        status: region.status,
        rect: region.rect,
        seed: region.seed,
      },
      transfers: [],
    };
  }
  const alphaCopy = region.mask.alpha.slice().buffer;
  return {
    item: {
      id: region.id,
      kind: region.kind,
      status: region.status,
      rect: region.rect,
      mask: { width: region.mask.width, height: region.mask.height, alpha: alphaCopy },
      seed: region.seed,
    },
    transfers: [alphaCopy],
  };
}

export function deserializeRegionInWorker(item: SerializedRegion): HidePrivateRegion {
  const mask: HidePrivateMask | undefined = item.mask
    ? { width: item.mask.width, height: item.mask.height, alpha: new Uint8Array(item.mask.alpha) }
    : undefined;
  return {
    id: item.id,
    kind: item.kind,
    status: item.status,
    rect: item.rect,
    ...(mask ? { mask } : {}),
    seed: item.seed,
  };
}
