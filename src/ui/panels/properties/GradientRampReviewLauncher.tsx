import type { RefObject } from 'react';

import type { useEffectStackBrowser } from './useEffectStackBrowser';
import { GRADIENT_RAMP_REVIEW_COPY as COPY } from './gradientRampReviewCopy';
import { useGradientRampReview } from './useGradientRampReview';

interface LauncherProps {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string;
  readonly nodeId: string;
  readonly sectionRef: RefObject<HTMLDivElement>;
  readonly previewConflict: () => boolean;
  readonly browser: Pick<ReturnType<typeof useEffectStackBrowser>, 'admit' | 'applyReviewedRamp'>;
}

export function GradientRampReviewLauncher({ active, documentId, layerId, nodeId, sectionRef, browser, previewConflict }: LauncherProps) {
  const review = useGradientRampReview({ active, documentId, layerId, nodeId, sectionRef, previewConflict, admit: browser.admit, dispatch: browser.applyReviewedRamp });
  const Body = review.visit && (!review.visit.retired || review.visit.presented) ? review.Body : null;
  return <div className="space-y-2">
    <button className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
      aria-disabled={review.visit !== null || undefined} disabled={!active} onClick={(event) => {
        if (review.visit) return;
        event.currentTarget.focus({ preventScroll: true });
        void review.open(new WeakRef(event.currentTarget));
      }} type="button">{COPY.launch}</button>
    {!Body && review.message ? <p className="text-[12px] text-secondary" role="status">{review.message}</p> : null}
    {review.visit && !Body ? <button className="btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-1 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover" onClick={review.close} type="button">{COPY.closeLoading}</button> : null}
    {Body && review.visit ? <Body available={review.available} dispatch={review.dispatch} message={review.message}
      onClose={review.close} onPresent={review.present} opener={review.visit.opener} original={review.visit.original} owner={review.visit.owner} /> : null}
  </div>;
}
