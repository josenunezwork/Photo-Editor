/** `healing` is `texture` for all that a healing ring went over: a cable that crosses it with nothing on it has to go, too. */
export type SelectionFillKind = 'texture' | 'smooth' | 'strokes' | 'healing';

export interface SelectionFillWorkerRequest {
  readonly kind: SelectionFillKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
}

export type SelectionFillWorkerResponse =
  | { readonly kind: 'progress'; readonly fraction: number }
  | { readonly kind: 'done'; readonly pixels: ArrayBuffer }
  /** No known pixel touches the hole. */
  | { readonly kind: 'no-surround' }
  | { readonly kind: 'failed' };
