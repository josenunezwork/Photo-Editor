import type { HandRect } from '@/lib/hand/shape';
import type { FoundLine } from '@/lib/restoreOldPhoto/findLines';
import type { Patch } from '@/lib/restoreOldPhoto/patches';
import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';
import type { FoundFold } from '@/tools/paint/healAlong';

export interface RestoreWorkerRequest {
  readonly kind?: undefined;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly mayStraighten: boolean;
}

export interface RestoreFoldRequest {
  readonly kind: 'fold';
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly way: readonly { readonly x: number; readonly y: number }[];
  readonly radius: number;
}

/** Finds and mends only the scratches and folds that lie in `box`. */
export interface RestoreNamedFoldsRequest {
  readonly kind: 'named-folds';
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly box: HandRect;
}
export interface MendedFolds { readonly lines: readonly FoundLine[]; readonly patches: readonly Patch[] }

export type RestoreWorkerMessage = RestoreWorkerRequest | RestoreFoldRequest | RestoreNamedFoldsRequest;

export type RestoreWorkerResponse =
  | { readonly kind: 'progress'; readonly share: number }
  | { readonly kind: 'read'; readonly old: OldPhoto }
  | { readonly kind: 'folded'; readonly fold: FoundFold | null }
  | { readonly kind: 'mended'; readonly mended: MendedFolds }
  | { readonly kind: 'failed' };
