/** `healing` is `texture` for all that a healing ring went over: a cable that crosses it with nothing on it has to go, too. `thing` takes the shadow it threw and its rim along, and fades out around them. */
export type SelectionFillKind = 'texture' | 'smooth' | 'strokes' | 'healing' | 'thing';

export interface SelectionFillWorkerRequest {
  readonly kind: SelectionFillKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
  /** The page answers a `view` (fillIdea.ts). */
  readonly takesIdea: boolean;
  /** For a `thing`: pixels here to one that a program saw. */
  readonly fine?: number;
}

/** The answer to a `view`: a small model's picture of the same place with the hole filled, or null to go on without one. */
export interface SelectionFillIdea {
  readonly kind: 'idea';
  readonly picture: Uint8ClampedArray<ArrayBuffer> | null;
}

export type SelectionFillWorkerResponse =
  | { readonly kind: 'progress'; readonly fraction: number }
  /** The surround alone cannot say what stood behind the hole: `VIEW_SIZE` square, RGBA, clear where the hole is. */
  | { readonly kind: 'view'; readonly view: Uint8Array<ArrayBuffer> }
  | { readonly kind: 'done'; readonly pixels: ArrayBuffer }
  /** No known pixel touches the hole. */
  | { readonly kind: 'no-surround' }
  | { readonly kind: 'failed' };
