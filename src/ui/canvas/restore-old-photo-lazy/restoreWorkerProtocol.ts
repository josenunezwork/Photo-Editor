import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';

export interface RestoreWorkerRequest {
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly mayStraighten: boolean;
}

export type RestoreWorkerResponse =
  | { readonly kind: 'progress'; readonly share: number }
  | { readonly kind: 'read'; readonly old: OldPhoto }
  | { readonly kind: 'failed' };
