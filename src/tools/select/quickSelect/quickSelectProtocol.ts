import type { RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { SelectionBounds } from '@/model/Selection';

/** Where the sampled pixels sit in the photo; `layer` is null when they are the whole photo. */
export interface QuickSelectTarget {
  readonly layer: RasterLayerGeometry | null;
  readonly documentWidth: number;
  readonly documentHeight: number;
}

export interface QuickSelectPoint { readonly x: number; readonly y: number }

export type QuickSelectRequest =
  | { readonly kind: 'source'; readonly key: string; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer }
  | {
    readonly kind: 'grow'; readonly key: string; readonly stroke: number; readonly target: QuickSelectTarget;
    /** Pointer path since the last request, and the brush radius, in source pixels. */
    readonly points: readonly QuickSelectPoint[]; readonly radius: number;
  }
  | { readonly kind: 'finish'; readonly key: string; readonly stroke: number; readonly target: QuickSelectTarget };

export type QuickSelectReply =
  | { readonly kind: 'ready' }
  /** The stroke so far, over the whole photo at a reduced size. */
  | { readonly kind: 'preview'; readonly width: number; readonly height: number; readonly mask: ArrayBuffer }
  | {
    readonly kind: 'mask'; readonly mask: ArrayBuffer; readonly bounds: SelectionBounds | null;
    readonly blocks: { readonly cols: number; readonly rows: number; readonly states: ArrayBuffer };
  }
  | { readonly kind: 'failed' };

export interface QuickSelectEnvelope<T> { readonly id: number; readonly body: T }
