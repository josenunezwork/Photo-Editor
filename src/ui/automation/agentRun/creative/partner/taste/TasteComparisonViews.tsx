import type { TasteAxisV1 } from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import type { TastePreviewV1, TasteViewportV1 } from './tastePresentationTypes';
import { TASTE_COPY as copy } from './tasteCopy';

const VIEW_TOGGLE = 'btn focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-transparent px-3 text-[12px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong [@media(prefers-contrast:more)]:aria-pressed:border-control';

export function TasteComparisonViews({ previews, axis, compact, viewedBranchId, viewport, ready, branchReadiness, onView, onReady }: {
  readonly previews: readonly [TastePreviewV1, TastePreviewV1];
  readonly axis: TasteAxisV1;
  readonly compact: boolean;
  readonly viewedBranchId: string | null;
  readonly viewport: TasteViewportV1;
  readonly ready: boolean;
  readonly branchReadiness: readonly [boolean | null, boolean | null];
  readonly onView: (branchId: string) => void;
  readonly onReady: (branchId: string, success: boolean) => void;
}) {
  const viewed = previews.some(item => item.frame.branchId === viewedBranchId) ? viewedBranchId : null;
  const thumbnailBranch = viewed ?? previews[0].frame.branchId;
  const validViewport = Number.isFinite(viewport.zoom) && viewport.zoom >= 1 && viewport.zoom <= 16
    && Number.isFinite(viewport.panX) && Number.isFinite(viewport.panY);
  const transform = validViewport ? `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})` : undefined;
  return <div className="grid gap-2">
    {/* aria-disabled preserves control focus while native rendering and proof are pending. */}
    <div className="flex flex-wrap gap-2" aria-label={copy.nativeViews} role="group">{previews.map((item, index) =>
      <button key={item.frame.branchId} className={VIEW_TOGGLE} type="button" aria-pressed={viewed === item.frame.branchId}
        aria-disabled={!ready || viewed === item.frame.branchId}
        onClick={() => { if (ready && viewed !== item.frame.branchId) onView(item.frame.branchId); }}>
        {copy.viewOnPhoto(index === 0 ? copy.a : copy.b)}</button>)}</div>
    <div className={compact ? 'grid min-w-0' : 'grid min-w-0 grid-cols-2 gap-2'}>
      {previews.map((item, index) => {
        const label = index === 0 ? copy.a : copy.b;
        const local = item.imageUrl.startsWith('blob:') || item.imageUrl.startsWith('data:image/png;base64,');
        return <figure key={item.frame.branchId} hidden={compact && thumbnailBranch !== item.frame.branchId} className="min-w-0">
          <div className="aspect-[4/3] overflow-hidden rounded-[6px] bg-canvas">
            {local && branchReadiness[index] !== false ? <img src={item.imageUrl} alt={copy.candidate(label)} className="h-full w-full object-contain" style={{ transform }}
              draggable={false} onLoad={event => onReady(item.frame.branchId,
                event.currentTarget.naturalWidth === item.width && event.currentTarget.naturalHeight === item.height)}
              onError={() => onReady(item.frame.branchId, false)} /> : <p className="flex h-full items-center justify-center p-6 text-center text-[12px] text-on-canvas">{copy.sourceUnavailable}</p>}
          </div>
          <figcaption className="numeric mt-1 text-[11px] text-secondary">{label} · {axis === 'temperature' ? copy.temperature(item.coordinate) : copy.exposure(item.coordinate)}</figcaption>
        </figure>;
      })}
    </div>
  </div>;
}
