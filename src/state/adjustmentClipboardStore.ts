import { create } from 'zustand';

import type { AutoEnhanceCommandLabel } from '@/lib/shell/autoEnhanceCopy';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Layer } from '@/model/Layer';
import type { LutAsset } from '@/model/LutAsset';

/** Why a copied adjustment belongs to the photo it came from, so pasting it is off until a person ticks it. */
export type PhotoBoundReason = 'measured' | 'area' | 'mask' | 'placed';

export interface CopiedAdjustment {
  /** Without its area: that is a shape on one photo. */
  readonly node: AdjustmentNode;
  readonly label: string;
  readonly bound: PhotoBoundReason | null;
  /** The Auto command whose values these are: it can measure the photo that gets the paste. */
  readonly measuredBy?: AutoEnhanceCommandLabel;
  /** The adjustment layer it was on; null when it was on the picture itself. */
  readonly layer: Pick<Layer, 'id' | 'name' | 'opacity' | 'blendMode' | 'clipToBelow' | 'blendIf'> | null;
  readonly lut?: LutAsset;
}

/** Words, a shape, a badge or a placed picture that lies on a photo, as it is given to others. */
export interface PutOnPhoto {
  readonly kind: 'badge' | 'words' | 'shape' | 'picture';
  /** What a person sees of it: its words, or its name. */
  readonly label: string;
  /** Its layers, bottom first; the one without a parent is its root. */
  readonly layers: readonly Layer[];
  readonly box: Readonly<{ x: number; y: number; width: number; height: number }>;
  /** The size of the photo it lies on. */
  readonly of: Readonly<{ width: number; height: number }>;
  /** By layer, of its pictures; words and shapes are drawn anew at the size each photo needs. */
  readonly pixels: ReadonlyMap<string, Readonly<{ width: number; height: number; data: Uint8Array }>>;
}

export interface CopiedAdjustments {
  readonly documentId: string;
  readonly photoName: string;
  readonly items: readonly CopiedAdjustment[];
  /** Names of those that fit only the photo they are on, so they are not among the items. */
  readonly leftBehind?: readonly string[];
  /** Only Give This Edit takes these along; a paste is of adjustments. */
  readonly putOn?: readonly PutOnPhoto[];
  /** Names of what lies on the photo and cannot be given, such as a logo with a mask. */
  readonly staysOnPhoto?: readonly string[];
}

/** What Paste Adjustments opens for: one layer of the open photo (null: its picture), or every other open photo. */
export type PasteAdjustmentsRequest = { readonly into: 'this'; readonly layerId: string | null } | { readonly into: 'others' };

interface AdjustmentClipboardState {
  /** In memory only, and the same for every tab: never saved, never on the system clipboard. */
  readonly copied: CopiedAdjustments | null;
  readonly request: PasteAdjustmentsRequest | null;
}

export const useAdjustmentClipboardStore = create<AdjustmentClipboardState>(() => ({ copied: null, request: null }));

/** Opens Paste Adjustments; with nothing copied it does nothing. */
export function requestPasteAdjustments(request: PasteAdjustmentsRequest): void {
  if (useAdjustmentClipboardStore.getState().copied) useAdjustmentClipboardStore.setState({ request });
}

export function closePasteAdjustments(): void {
  useAdjustmentClipboardStore.setState({ request: null });
}
