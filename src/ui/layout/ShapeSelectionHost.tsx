import { Tooltip } from '@/ui/primitives/Tooltip';

import { SHAPE_SELECTION_COPY as COPY } from './shapeSelectionCopy';
import { useShapeSelectionWorkflow } from './useShapeSelectionWorkflow';

/** Marquee supplies the existing complete canvas activity predicate through this human-only host. */
export function ShapeSelectionHost({ editIsActive }: { readonly editIsActive?: () => boolean }) {
  const workflow = useShapeSelectionWorkflow(editIsActive);
  const { review } = workflow;
  const Body = review.loaded?.ShapeSelectionDialog;
  return <>
    <Tooltip content={review.available ? COPY.tooltip : COPY.unavailable} side="bottom">
      <button type="button" aria-label={COPY.launchAria} aria-haspopup="dialog" aria-disabled={!review.available || review.visit !== null || undefined}
        className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
        onClick={event => { if (review.available && !review.visit) workflow.open(event.currentTarget); }}>{COPY.launchShort}</button>
    </Tooltip>
    {Body && review.visit && review.source && review.loaded ? <Body key={review.visit.token}
      visit={review.visit} source={review.source} message={review.message} present={workflow.present} close={workflow.close}
      apply={draft => workflow.apply(review.visit!, draft, review.loaded!.shapeSelectionModel)} /> : null}
    {!Body && review.message ? <div className="flex shrink-0 items-center gap-2" data-shape-selection-loading={review.visit?.token}>
      <p className="max-w-[260px] text-[11px] text-secondary" role="status">{review.message}</p>
      <button type="button" className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
        onClick={() => workflow.close(review.visit)}>{review.visit?.retired ? COPY.dismiss : COPY.cancel}</button>
    </div> : null}
  </>;
}
