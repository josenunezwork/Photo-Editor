import type { CableHealPatch } from '@/lib/cables/removeCables';
import type { CableFind, CablePoint, CableSearch } from '@/lib/cables/types';
import type { HealRect } from '@/tools/paint/healRect';

export interface CableSelectionMaskTransfer {
  readonly rect: HealRect;
  /** Selection alpha bytes [0..255] strictly over `rect`. */
  readonly alpha: ArrayBuffer;
}

export interface ManualSnapChunkTransfer {
  readonly rect: HealRect;
  readonly pixels: ArrayBuffer;
  readonly points: readonly CablePoint[];
  readonly trimStartPx: number;
  readonly trimEndPx: number;
}

export type CableWorkerRequest =
  | { readonly kind: 'find'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer }
  | {
      readonly kind: 'snap';
      readonly id: string;
      readonly layerWidth: number;
      readonly layerHeight: number;
      readonly reachPx: number;
      readonly roughFallback: readonly CablePoint[];
      readonly chunks: readonly ManualSnapChunkTransfer[];
    }
  | {
      readonly kind: 'remove';
      readonly width: number;
      readonly height: number;
      readonly pixels: ArrayBuffer;
      readonly cables: readonly CableFind[];
      /** Optional selection alpha mask bounded to the active selection / cable area, or null for whole layer. */
      readonly selectionMask: CableSelectionMaskTransfer | null;
    };

export type CableWorkerResponse =
  | { readonly kind: 'found'; readonly search: CableSearch }
  | { readonly kind: 'snapped'; readonly find: CableFind | null }
  | { readonly kind: 'progress'; readonly fraction: number }
  | { readonly kind: 'removed'; readonly patches: readonly CableHealPatch[] }
  | { readonly kind: 'failed' };
