import { Tooltip } from '@/ui/primitives/Tooltip';

import { useVectorAnchorGeometryWorkflow } from './useVectorAnchorGeometryWorkflow';
import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY } from './vectorAnchorGeometryCopy';

/** The optional activity port is required for admission, including while its body is loading. */
export function VectorAnchorGeometryHost({ editIsActive }: { readonly editIsActive?: () => boolean }) {
  const workflow = useVectorAnchorGeometryWorkflow(editIsActive);
  const { review } = workflow;
  const Body = review.loaded?.VectorAnchorGeometryDialog;
  return <>
    <Tooltip content={review.available ? COPY.tooltip : COPY.unavailable} side="bottom">
      <button aria-disabled={!review.available || review.visit !== null || undefined} aria-haspopup="dialog"
        className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
        onClick={event => { if (review.available) void workflow.open(event.currentTarget); }} type="button">{COPY.launch}</button>
    </Tooltip>
    {Body && review.visit && review.source && review.loaded ? <Body key={review.visit.token}
      visit={review.visit} source={review.source} message={review.message}
      present={workflow.present} close={workflow.close}
      apply={draft => workflow.apply(review.visit!, draft, review.loaded!.geometryModel)} /> : null}
    {!Body && review.message ? <div className="flex shrink-0 items-center gap-2" data-vector-anchor-loading={review.visit?.token}>
      <p className="max-w-[240px] shrink-0 text-[11px] text-secondary" role="status">{review.message}</p>
      <button className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
        onClick={() => workflow.close(review.visit)} type="button">{review.visit?.retired ? COPY.dismiss : COPY.cancel}</button>
    </div> : null}
  </>;
}
