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

export type RestoreWorkerMessage = RestoreWorkerRequest | RestoreFoldRequest;

export type RestoreWorkerResponse =
  | { readonly kind: 'progress'; readonly share: number }
  | { readonly kind: 'read'; readonly old: OldPhoto }
  | { readonly kind: 'folded'; readonly fold: FoundFold | null }
  | { readonly kind: 'failed' };
