import { useLayoutEffect } from 'react';

import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { SHAPE_SELECTION_COPY as COPY } from './shapeSelectionCopy';
import { GHOST_OPTION_BUTTON_CLASS } from './toolOptionsBarCopy';
import { useShapeSelectionWorkflow } from './useShapeSelectionWorkflow';

/** Marquee supplies the existing complete canvas activity predicate through this human-only host. */
export function ShapeSelectionHost({ editIsActive, openRef }: {
  readonly editIsActive?: () => boolean;
  /** Set while the host can be asked to open; the element takes focus back when the dialog closes. */
  readonly openRef: { current: ((opener: HTMLElement) => void) | null };
}) {
  const workflow = useShapeSelectionWorkflow(editIsActive);
  const { review, open } = workflow;
  const showToast = useCanvasActions()?.showToast;
  useLayoutEffect(() => {
    openRef.current = opener => {
      if (!review.available) showToast?.(COPY.unavailable, 'info');
      else if (!review.visit) open(opener);
    };
    return () => { openRef.current = null; };
  }, [open, openRef, review.available, review.visit, showToast]);
  const Body = review.loaded?.ShapeSelectionDialog;
  return <>
    {Body && review.visit && review.source && review.loaded ? <Body key={review.visit.token}
      visit={review.visit} source={review.source} message={review.message} present={workflow.present} close={workflow.close}
      apply={draft => workflow.apply(review.visit!, draft, review.loaded!.shapeSelectionModel)} /> : null}
    {!Body && review.message ? <div className="flex shrink-0 items-center gap-2" data-shape-selection-loading={review.visit?.token}>
      <p className="max-w-[260px] text-[11px] text-secondary" role="status">{review.message}</p>
      <button type="button" className={GHOST_OPTION_BUTTON_CLASS}
        onClick={() => workflow.close(review.visit)}>{review.visit?.retired ? COPY.dismiss : COPY.cancel}</button>
    </div> : null}
  </>;
}
