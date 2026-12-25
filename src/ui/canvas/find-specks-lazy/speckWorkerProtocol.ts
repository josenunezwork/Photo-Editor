import type { SpeckPatchPlan } from '@/lib/specks/speckPatches';
import type { SpeckFind, SpeckSearch } from '@/lib/specks/findSpecks';

export interface SpeckPatchJob {
  readonly plan: SpeckPatchPlan;
  /** The bytes of `plan.surround`. */
  readonly surround: Uint8Array;
}

export type SpeckWorkerRequest =
  | { readonly kind: 'find'; readonly width: number; readonly height: number; readonly pixels: ArrayBuffer }
  | { readonly kind: 'clean'; readonly jobs: readonly SpeckPatchJob[]; readonly finds: readonly SpeckFind[] };

export type SpeckWorkerResponse =
  | { readonly kind: 'found'; readonly search: SpeckSearch }
  | { readonly kind: 'progress'; readonly fraction: number }
  /** One entry per job, in order; null where nothing round the mark could be copied. */
  | { readonly kind: 'cleaned'; readonly patches: readonly (Uint8Array | null)[] }
  | { readonly kind: 'failed' };
