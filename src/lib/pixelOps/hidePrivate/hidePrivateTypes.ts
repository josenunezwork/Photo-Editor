/** Shared types and constants for Edit ▸ Hide Private Details…. */

import type { HIDE_PRIVATE_STYLES } from '@/lib/repairChoices';

export type HidePrivateStyle = (typeof HIDE_PRIVATE_STYLES)[number];

export type HidePrivateKind = 'face' | 'plate' | 'text' | 'object' | 'box';

export type HidePrivateStatus = 'hidden' | 'suggested';

export interface HidePrivateRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface HidePrivateMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

export interface HidePrivatePoint {
  readonly x: number;
  readonly y: number;
}

/** Polylines in document pixel coordinates, used only inside the Hide Private Details window to draw crisp edges. */
export type HidePrivateContours = readonly (readonly HidePrivatePoint[])[];

export interface HidePrivateRegion {
  readonly id: string;
  readonly kind: HidePrivateKind;
  readonly status: HidePrivateStatus;
  /** Tight bounding box in document pixel coordinates. */
  readonly rect: HidePrivateRect;
  /** Optional local alpha mask spanning `rect` (0..255). When omitted, the whole `rect` is covered. */
  readonly mask?: HidePrivateMask;
  /** Optional precomputed boundary polylines in document coordinates for organic masks. */
  readonly contours?: HidePrivateContours;
  /** Per-region random seed for fresh block disorder so nothing can be inverted back. */
  readonly seed: number;
  /** True when the finder was not sure and wants the person to check this place before hiding it. */
  readonly unsure?: boolean;
}

/** Name of the single layer created on Keep. */
export const HIDE_PRIVATE_LAYER_NAME = 'Hidden details';

/** Neutral opaque charcoal fill for the Solid redaction style (leaks zero source bits). */
export const HIDE_PRIVATE_SOLID_RGBA: readonly [number, number, number, number] = [28, 28, 30, 255];
