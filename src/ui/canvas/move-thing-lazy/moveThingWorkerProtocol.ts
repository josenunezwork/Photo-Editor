import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';

import type { PixelRect } from './moveThingExtraction';

/**
 * Messages between the page (`moveThingWorkerClient.ts`) and `moveThing.worker.ts`.
 * Every 24 MP mask, shadow, edge-matting, hole-prep, `carryLight`, and sprite-compositing step runs inside the
 * worker so dragging and clicking stay fluid on large photos.
 */

export interface TransferSprite {
  readonly rect: PixelRect;
  readonly rgba: ArrayBuffer;
  readonly footX: number;
  readonly footY: number;
  readonly hasShadow: boolean;
}

export interface TransferPatch {
  readonly rect: PixelRect;
  readonly rgba: ArrayBuffer;
}

export interface TransferFillJob {
  readonly region: PixelRect;
  readonly changed: PixelRect;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
}

export interface TransferDefringeCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: ArrayBuffer;
  readonly mask: ArrayBuffer;
}

export type MoveThingWorkerRequest =
  | { readonly kind: 'set-work-photo'; readonly id: number; readonly width: number; readonly height: number; readonly rgba: ArrayBuffer }
  | { readonly kind: 'set-full-photo'; readonly id: number; readonly width: number; readonly height: number; readonly rgba: ArrayBuffer }
  | {
      readonly kind: 'prepare-pick';
      readonly id: number;
      readonly token: number;
      readonly mask: ArrayBuffer;
      readonly maskW: number;
      readonly maskH: number;
      readonly docW: number;
      readonly docH: number;
      readonly click: { readonly x: number; readonly y: number } | null;
      readonly checkBackgroundEdges: boolean;
      readonly checkPhoto: boolean;
    }
  | { readonly kind: 'detect-shadow'; readonly id: number; readonly token: number }
  | { readonly kind: 'build-work-fill'; readonly id: number; readonly token: number; readonly rimOverride: number; readonly margin: number }
  | { readonly kind: 'finish-work-fill'; readonly id: number; readonly token: number; readonly filled: ArrayBuffer }
  | { readonly kind: 'prepare-defringe-crop'; readonly id: number; readonly token: number; readonly grid: 'work' | 'full' }
  | { readonly kind: 'upgrade-preview-sprite'; readonly id: number; readonly token: number; readonly defringeTiles: readonly CutoutEdgeTile[] }
  | { readonly kind: 'refine-edge'; readonly id: number; readonly token: number; readonly refine: boolean }
  | { readonly kind: 'build-full-fill'; readonly id: number; readonly token: number; readonly fillKind: 'texture' | 'smooth'; readonly margin: number }
  | { readonly kind: 'finish-full-fill'; readonly id: number; readonly token: number; readonly fillKind: 'texture' | 'smooth'; readonly filled: ArrayBuffer }
  | { readonly kind: 'build-full-sprite'; readonly id: number; readonly token: number; readonly defringeTiles: readonly CutoutEdgeTile[] }
  | { readonly kind: 'clear-pick'; readonly id: number; readonly token: number };

export type MoveThingWorkerResponse =
  | { readonly kind: 'ack'; readonly id: number }
  | {
      readonly kind: 'pick-prepared';
      readonly id: number;
      readonly ok: true;
      readonly workMask: ArrayBuffer;
      readonly workW: number;
      readonly workH: number;
      readonly outlinePath: string;
      readonly previewSprite: TransferSprite;
    }
  | { readonly kind: 'pick-prepared'; readonly id: number; readonly ok: false }
  | { readonly kind: 'shadow-detected'; readonly id: number; readonly hasShadow: boolean; readonly previewSprite: TransferSprite | null }
  | { readonly kind: 'fill-job'; readonly id: number; readonly job: TransferFillJob | null }
  | { readonly kind: 'work-fill-finished'; readonly id: number; readonly patch: TransferPatch | null; readonly previewSprite: TransferSprite | null }
  | { readonly kind: 'defringe-crop'; readonly id: number; readonly crop: TransferDefringeCrop | null }
  | { readonly kind: 'sprite'; readonly id: number; readonly sprite: TransferSprite | null }
  | { readonly kind: 'refined'; readonly id: number; readonly ok: boolean }
  | { readonly kind: 'full-fill-finished'; readonly id: number; readonly patch: TransferPatch | null }
  | { readonly kind: 'error'; readonly id: number; readonly message: string };
