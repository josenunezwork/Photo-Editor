export type SelectionFillKind = 'texture' | 'smooth' | 'strokes';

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
