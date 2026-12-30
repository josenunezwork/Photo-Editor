import type { MultiLayerMergeKind } from '@/lib/multiLayerMerge';

/** A human review holds weak native ownership; opening it performs no pixel work. */
export interface LayerPhotographicMergeBinding {
  readonly isCurrent: () => boolean;
  readonly release: () => void;
}

export interface LayerPhotographicMergeRequest {
  readonly binding: LayerPhotographicMergeBinding;
  readonly kind: MultiLayerMergeKind;
  /** Optional tone-recovery strength (`0` = natural .. `1` = strong) for Exposure Fusion. */
  readonly strength?: number;
  /** Exact foreground visit admission, rechecked at every native execution boundary. */
  readonly isCurrent: () => boolean;
  /** Marks the first synchronous pixel work; it does not offer mid-kernel cancellation. */
  readonly onExecuting: () => boolean;
  /** Hands source changes to the exact native publication observer. */
  readonly onPublishing: () => boolean;
  /** Optional progress updates for long multi-shot merges. */
  readonly onProgress?: (fraction: number, step: string) => void;
  /** Registers or clears a cancellation hook while the worker is running. */
  readonly onCancelReady?: (cancel: (() => void) | null) => void;
}

export type LayerPhotographicMergeOutcome =
  | { readonly kind: 'confirmed'; readonly resultId: string; readonly resultName: string; readonly inputCount: number; readonly notice?: string; readonly isCurrent: () => boolean }
  | { readonly kind: 'refused'; readonly reason: 'unavailable' | 'selection' | 'memory' | 'load' | 'no-match'; readonly notice?: string }
  | { readonly kind: 'retired' }
  | { readonly kind: 'unconfirmed' };

export interface LayerPhotographicMergeActions {
  readonly captureLayerPhotographicMerge: () => LayerPhotographicMergeBinding | null;
  readonly runReviewedMultiLayerMerge: (request: LayerPhotographicMergeRequest) => Promise<LayerPhotographicMergeOutcome>;
}
