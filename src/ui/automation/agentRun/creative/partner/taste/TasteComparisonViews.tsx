import type { TasteAxisV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import type { TastePreviewV1, TasteViewportV1 } from './tastePresentationTypes';
import { TASTE_BUTTON, TASTE_COPY as copy } from './tasteCopy';

export function TasteComparisonViews({ previews, axis, compact, viewedBranchId, viewport, onView, onReady }: {
  readonly previews: readonly [TastePreviewV1, TastePreviewV1];
  readonly axis: TasteAxisV1;
  readonly compact: boolean;
  readonly viewedBranchId: string | null;
  readonly viewport: TasteViewportV1;
  readonly onView: (branchId: string) => void;
  readonly onReady: (branchId: string, success: boolean) => void;
}) {
  const viewed = previews.some(item => item.frame.branchId === viewedBranchId) ? viewedBranchId : previews[0].frame.branchId;
  const validViewport = Number.isFinite(viewport.zoom) && viewport.zoom >= 1 && viewport.zoom <= 16
    && Number.isFinite(viewport.panX) && Number.isFinite(viewport.panY);
  const transform = validViewport ? `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})` : undefined;
  return <div className="grid gap-2">
    {compact && <div className="flex gap-2" aria-label={copy.description} role="group">{previews.map((item, index) =>
      <button key={item.frame.branchId} className={TASTE_BUTTON} type="button" aria-pressed={viewed === item.frame.branchId}
        onClick={() => onView(item.frame.branchId)}>{index === 0 ? copy.a : copy.b}</button>)}</div>}
    <div className={compact ? 'grid min-w-0' : 'grid min-w-0 grid-cols-2 gap-2'}>
      {previews.map((item, index) => {
        const label = index === 0 ? copy.a : copy.b;
        const local = item.imageUrl.startsWith('blob:') || item.imageUrl.startsWith('data:image/png;base64,');
        return <figure key={item.frame.branchId} hidden={compact && viewed !== item.frame.branchId} className="min-w-0">
          <div className="aspect-[4/3] overflow-hidden rounded border border-border bg-canvas">
            {local ? <img src={item.imageUrl} alt={copy.candidate(label)} className="h-full w-full object-contain" style={{ transform }}
              draggable={false} onLoad={event => onReady(item.frame.branchId,
                event.currentTarget.naturalWidth === item.width && event.currentTarget.naturalHeight === item.height)}
              onError={() => onReady(item.frame.branchId, false)} /> : <p className="p-2 text-[12px] text-secondary">{copy.sourceUnavailable}</p>}
          </div>
          <figcaption className="mt-1 text-[11px] text-secondary">{label} · {axis === 'temperature' ? copy.temperature(item.coordinate) : copy.exposure(item.coordinate)}</figcaption>
        </figure>;
      })}
    </div>
  </div>;
}
