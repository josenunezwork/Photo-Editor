import { Component, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { isModulePreloadError } from '@/lib/platform/errorLog';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';
import { closeLayerMaskReview, retireLayerMaskReview, useLayerMaskReviewStore } from './layerMaskReviewStore';

/** A failed lazy import retires its decision; unrelated render errors reach the outer boundary. */
export class LayerMaskReviewLoadBoundary extends Component<{ children: ReactNode; visit: object | null }, { mounted: boolean; failed: boolean }> {
  state = { mounted: false, failed: false };

  static getDerivedStateFromProps(props: { visit: object | null }, state: { mounted: boolean }): { mounted: true } | null {
    return props.visit && !state.mounted ? { mounted: true } : null;
  }

  static getDerivedStateFromError(error: unknown): { failed: true } {
    if (!isModulePreloadError(error)) throw error;
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    const review = useLayerMaskReviewStore.getState().review;
    if (isModulePreloadError(error) && review) retireLayerMaskReview(review.visit, true);
  }

  componentDidUpdate(): void {
    const review = useLayerMaskReviewStore.getState().review;
    if (this.state.failed && review && review.phase !== 'load-failed') {
      retireLayerMaskReview(review.visit, true);
    }
  }

  componentWillUnmount(): void {
    closeLayerMaskReview();
  }

  render(): ReactNode {
    if (!this.state.failed) return this.state.mounted ? this.props.children : null;
    return null;
  }
}

export function LayerMaskReviewLoadFailureNotice() {
  const review = useLayerMaskReviewStore((state) => state.review);
  if (review?.phase !== 'load-failed') return null;
  return createPortal(<div className="fixed bottom-10 left-1/2 z-over-dialog flex w-[min(440px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-floating bg-elevated px-3 py-2.5 text-[12px] text-primary shadow-xl shadow-black/30">
    <p aria-atomic="true" className="min-w-0 flex-1" role="status">{COPY.loadFailed}</p>
    <button className="btn btn-quiet focus-ring mo-press min-h-7 shrink-0 rounded bg-button-fill px-3 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
      type="button" onClick={() => closeLayerMaskReview(review.visit)}>{COPY.close}</button>
  </div>, globalThis.document.body);
}
