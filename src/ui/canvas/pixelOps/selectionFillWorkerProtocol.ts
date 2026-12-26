export type SelectionFillKind = 'texture' | 'smooth' | 'strokes';

export interface StrokeMaskPoint {
  readonly x: number;
  readonly y: number;
}

/** Capsule mask built inside the worker so wide healing strokes avoid main-thread mask loops on pointer-up. */
export interface StrokeCapsuleMask {
  readonly radius: number;
  readonly points: readonly StrokeMaskPoint[];
  /** Neighbouring unfilled stroke segments excluded from sampling until their wave completes. */
  readonly exclude?: readonly (readonly StrokeMaskPoint[])[];
}

export interface SelectionFillWorkerRequest {
  readonly kind: SelectionFillKind;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly state: ArrayBuffer;
  readonly skipBars?: boolean;
  readonly wideStroke?: boolean;
  readonly strokeMask?: StrokeCapsuleMask;
}

export type SelectionFillWorkerResponse =
  | { readonly kind: 'progress'; readonly fraction: number }
  | { readonly kind: 'done'; readonly pixels: ArrayBuffer }
  /** No known pixel touches the hole. */
  | { readonly kind: 'no-surround' }
  | { readonly kind: 'failed' };
