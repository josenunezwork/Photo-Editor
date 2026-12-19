import { useLayoutEffect, useRef, useState } from 'react';
import { dimensionText } from '@/lib/shell/copyFormat';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ReviewedAreasReviewProps } from '@/ui/automation/agentRun/creative/partner/regions/ReviewedAreasLauncher';
import { REVIEWED_AREAS_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/regions/reviewedAreasCopy';
import { clearReviewedAreaPreview, paintReviewedAreaPreview } from './reviewedAreaPreview';

interface Selection {
  readonly acceptanceId: string;
  readonly preview: 'ready' | 'unavailable' | 'released' | 'native-unavailable' | 'busy' | 'stale-binding';
  readonly covered: number;
  readonly total: number;
}

const TOGGLE_CLASS = 'btn focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-transparent px-3 text-[12px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong [@media(prefers-contrast:more)]:aria-pressed:border-control';

/** Selection inspects only. Scope changes require the separate Use gesture. */
export function ReviewedAreasReview({ snapshot, retired, onInspect, canUse, onUse }: ReviewedAreasReviewProps) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const selected = selection;
  const region = selected ? snapshot.regions.find(value => value.acceptanceId === selected.acceptanceId) : null;
  useLayoutEffect(() => {
    const node = canvas.current;
    return () => clearReviewedAreaPreview(node);
  }, []);
  function inspect(acceptanceId: string) {
    if (retired) return;
    clearReviewedAreaPreview(canvas.current);
    const result = onInspect(acceptanceId, () => {
      clearReviewedAreaPreview(canvas.current);
      setSelection(current => current ? { ...current, preview: 'released' } : current);
    });
    const inspection = result.code === 'inspected' ? result.inspection : null;
    const coverage = inspection?.copyCoverage();
    const painted = coverage?.code === 'coverage' && canvas.current && paintReviewedAreaPreview(canvas.current, coverage);
    setSelection({ acceptanceId, preview: result.code === 'busy' || result.code === 'stale-binding' ? result.code
      : !inspection ? 'native-unavailable' : painted ? 'ready' : 'unavailable',
      covered: coverage?.code === 'coverage' ? coverage.coveredPixels : 0,
      total: coverage?.code === 'coverage' ? coverage.sourcePixels : 0 });
  }
  return <div className="grid min-w-0 gap-3 text-[12px] text-primary">
    <p className={snapshot.regions.length ? 'text-secondary' : 'p-6 text-center text-secondary'}>{snapshot.regions.length ? COPY.meaning : COPY.empty}</p>
    <div className="grid gap-2" role="group" aria-label={COPY.title}>
      {snapshot.regions.map((area, index) => <div key={area.acceptanceId} className="grid min-w-0 gap-1">
        <button type="button" className={TOGGLE_CLASS} aria-disabled={retired}
          aria-pressed={selected?.acceptanceId === area.acceptanceId} onClick={() => inspect(area.acceptanceId)}>{COPY.area(index)}
          {snapshot.scope.kind === 'region' && snapshot.scope.regionId === area.regionId ? ` — ${COPY.active}` : ''}</button>
        <span className="break-all text-[11px] text-secondary">{area.regionId}</span>
        <span className="text-[11px] text-secondary">{COPY[area.provenance]}</span>
      </div>)}
    </div>
    <canvas ref={canvas} width={0} height={0} role="img" aria-label={COPY.preview}
      hidden={!region || selected?.preview !== 'ready' || retired} className="h-auto max-w-full rounded-[6px] bg-input" />
    {region && selected ? <div className="grid min-w-0 gap-2">
      <p className="text-secondary">{COPY[region.polarity]}</p>
      <p className="text-secondary">{selected.preview === 'ready' ? COPY.previewMeaning
        : selected.preview === 'released' ? COPY.previewReleased : selected.preview === 'busy' ? COPY.inspectionBusy
        : selected.preview === 'stale-binding' ? COPY.bindingStale : selected.preview === 'native-unavailable' ? COPY.nativeUnavailable : COPY.previewUnavailable}</p>
      {selected.preview === 'ready' ? <p className="numeric text-secondary">{COPY.support(selected.covered, selected.total)}</p> : null}
      <dl className="grid min-w-0 gap-1 break-all text-[11px] text-secondary">
        <dt>{COPY.identity}</dt><dd>{region.regionId}</dd>
        <dt>{COPY.acceptance}</dt><dd>{region.acceptanceId}</dd>
        <dt>{COPY.source}</dt><dd className="numeric">{region.source.revision} · {dimensionText(region.width, region.height)}</dd>
        <dt>{COPY.reference}</dt><dd>{region.referenceBranchId}</dd>
      </dl>
      <button type="button" className={ASK_CONTROL_CLASS} aria-disabled={retired || !canUse(region.acceptanceId)}
        onClick={() => { if (!retired && canUse(region.acceptanceId)) onUse(region.acceptanceId); }}>{COPY.use}</button>
    </div> : snapshot.regions.length ? <p className="text-secondary">{COPY.inspect}</p> : null}
  </div>;
}
