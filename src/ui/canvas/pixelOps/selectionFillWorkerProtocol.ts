import type { GroundAnswer } from '@/lib/fill/groundStep';
import { fillsLarge, largeMargin } from '@/lib/segmentation/largeFillChoice';

/** `healing` is `texture` for all that a healing ring went over: a cable that crosses it with nothing on it has to go, too. */
export type SelectionFillKind = 'texture' | 'smooth' | 'strokes' | 'healing';

/** Below this alpha a pixel's colour says little, so it is not copied from unless nothing more solid is around. */
export const SOLID_ALPHA = 250;

/** How much surround a fill of this size may look at: enough to find texture, never the whole of a large photo. */
export function selectionFillMargin(kind: SelectionFillKind, width: number, height: number): number {
  const most = ownFillMargin(kind, width, height);
  return kind === 'texture' && fillsLarge() ? Math.max(most, largeMargin(width, height)) : most;
}
/** As much of it as the fill that needs no model looks at. */
export function ownFillMargin(kind: SelectionFillKind, width: number, height: number): number {
  return kind === 'smooth' || kind === 'strokes' ? 64 : Math.min(768, Math.max(64, Math.round(0.8 * Math.max(width, height))));
}

export interface SelectionFillWorkerRequest {
  readonly kind: SelectionFillKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
  /** The page answers a `view` (fillIdea.ts). */
  readonly takesIdea: boolean;
  /**
   * The large model is on this device, so the hole is filled twice, by a worker each: `large` by the model (largeFill.ts),
   * which then asks for the other fill to compare the two, and `own` without it, from no more surround than ever.
   * `both`: one worker makes the two, one after the other, where several places are filled at a time.
   */
  readonly way?: 'large' | 'own' | 'both';
}

/** The answer to `compare`: what the other worker made of the hole, or null when it made nothing. */
export interface SelectionFillOther { readonly kind: 'other'; readonly pixels: ArrayBuffer | null }

/** The answer to a `view`: a small model's picture of the same place with the hole filled, or null to go on without one. */
export interface SelectionFillIdea {
  readonly kind: 'idea';
  readonly picture: Uint8ClampedArray<ArrayBuffer> | null;
  /** The large model has just come to this device: the hole is its from here on. */
  readonly goesLarge?: true;
}

export type SelectionFillWorkerResponse =
  /** Only to a `GroundAsk`. */
  | GroundAnswer
  | { readonly kind: 'progress'; readonly fraction: number }
  /** The surround alone cannot say what stood behind the hole: `VIEW_SIZE` square, RGBA, clear where the hole is. */
  | { readonly kind: 'view'; readonly view: Uint8Array<ArrayBuffer>; readonly isLarge?: true }
  /** The model has filled the hole. */
  | { readonly kind: 'compare' }
  /** `other`: the fill that looked worse (betterFill.ts), where there are two. */
  | { readonly kind: 'done'; readonly pixels: ArrayBuffer; readonly other?: ArrayBuffer }
  /** No known pixel touches the hole. */
  | { readonly kind: 'no-surround' }
  | { readonly kind: 'failed' };
