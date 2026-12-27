import { fillsLarge } from '@/lib/segmentation/largeFillChoice';

/** `healing` is `texture` for all that a healing ring went over: a cable that crosses it with nothing on it has to go, too. */
export type SelectionFillKind = 'texture' | 'smooth' | 'strokes' | 'healing';

/** Below this alpha a pixel's colour says little, so it is not copied from unless nothing more solid is around. */
export const SOLID_ALPHA = 250;

/** How much surround a fill of this size may look at: enough to find texture, never the whole of a large photo. */
export function selectionFillMargin(kind: SelectionFillKind, width: number, height: number): number {
  const long = Math.max(width, height), most = kind === 'smooth' || kind === 'strokes' ? 64 : Math.min(768, Math.max(64, Math.round(0.8 * long)));
  // The large model looks at 512 pixels each way at least, and at as much again as a long hole is long.
  return kind === 'texture' && fillsLarge() ? Math.max(most, Math.ceil((512 - Math.min(width, height)) / 2), Math.min(1024, Math.ceil(long / 2))) : most;
}

export interface SelectionFillWorkerRequest {
  readonly kind: SelectionFillKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
  /** The page answers a `view` (fillIdea.ts). */
  readonly takesIdea: boolean;
  /** The large model is on this device: it fills the hole, and the rest is for when it cannot (largeFill.ts). */
  readonly isLarge?: boolean;
}

/** The answer to a `view`: a small model's picture of the same place with the hole filled, or null to go on without one. */
export interface SelectionFillIdea {
  readonly kind: 'idea';
  readonly picture: Uint8ClampedArray<ArrayBuffer> | null;
  /** The large model has just come to this device: the hole is its from here on. */
  readonly goesLarge?: true;
}

export type SelectionFillWorkerResponse =
  | { readonly kind: 'progress'; readonly fraction: number }
  /** The surround alone cannot say what stood behind the hole: `VIEW_SIZE` square, RGBA, clear where the hole is. */
  | { readonly kind: 'view'; readonly view: Uint8Array<ArrayBuffer>; readonly isLarge?: true }
  | { readonly kind: 'done'; readonly pixels: ArrayBuffer }
  /** No known pixel touches the hole. */
  | { readonly kind: 'no-surround' }
  | { readonly kind: 'failed' };
