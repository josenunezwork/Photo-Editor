import { useMemo, useState } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { methodSampleTrialView } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY, projectMethodSampleCheckText } from './projectMethodsCopy';
import { downscaleRgba, RgbaView, type RgbaCrop, type RgbaPixels } from './RgbaView';
import { BUTTON, PRIMARY, TOGGLE } from './projectMethodsStyles';

/** The 1:1 detail is centred on the product: the same subject point in the source and the result. */
function detailCrops(trial: ProjectSampleTrial, size: number): { before: RgbaCrop; after: RgbaCrop } | null {
  const result = trial.trial?.result;
  if (result?.status !== 'checks-passed') return null;
  const c = result.candidate, bounds = result.receipt.measurements?.sourceBounds;
  const sx = bounds ? bounds.x + bounds.width / 2 : c.source.width / 2, sy = bounds ? bounds.y + bounds.height / 2 : c.source.height / 2;
  const ox = sx * c.transform.scale + c.transform.translateX, oy = sy * c.transform.scale + c.transform.translateY;
  const box = (cx: number, cy: number, w: number, h: number) => ({ x: Math.max(0, Math.min(w - Math.min(size, w), cx - size / 2)),
    y: Math.max(0, Math.min(h - Math.min(size, h), cy - size / 2)), width: Math.min(size, w), height: Math.min(size, h) });
  return { before: box(sx, sy, c.source.width, c.source.height), after: box(ox, oy, c.width, c.height) };
}

const IMAGE_FRAME = 'relative h-[144px] overflow-hidden rounded border border-border bg-input';
// Give landscape, portrait and square images the same longest edge, even in wide comparison panes.
const FITTED_IMAGE = 'absolute inset-0 m-auto h-full w-full max-w-[142px] object-contain';

function SamplePhoto({ pixels, crop, label }: { readonly pixels: RgbaPixels; readonly crop?: RgbaCrop; readonly label: string }) {
  // Whole Photo uses a bounded copy of the whole raster. Only the explicit 100% view clips an unscaled patch.
  const fitted = useMemo(() => downscaleRgba(pixels, 512), [pixels]);
  return <RgbaView className={crop ? 'absolute left-1/2 top-1/2 max-h-none max-w-none -translate-x-1/2 -translate-y-1/2' : FITTED_IMAGE}
    crop={crop} label={label} pixels={crop ? pixels : fitted} />;
}

export function ProjectMethodSampleCard({ trial, photo: ref, accepted, rejected, busy, onAccept, onReject, onReplace }: {
  readonly trial: ProjectSampleTrial; readonly photo: LibraryDocumentRef | undefined; readonly accepted: boolean; readonly rejected: boolean; readonly busy: boolean;
  readonly onAccept: () => void; readonly onReject: () => void; readonly onReplace: () => void;
}) {
  const [actual, setActual] = useState(false);
  const title = ref?.title ?? trial.refId;
  const view = trial.trial ? methodSampleTrialView(trial.trial) : null;
  const result = trial.trial?.result;
  const crops = useMemo(() => actual ? detailCrops(trial, 240) : null, [actual, trial]);
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const checks = view?.checks ?? [];
  const issues = checks.filter(check => check.status === 'fail' || (candidate && check.status === 'unavailable'));
  const checkedAll = checks.length > 0 && checks.every(check => check.status === 'pass');
  const reason = trial.reason ?? COPY.noSampleResult;
  const photoLabel = (side: string) => `${title} ${side}${crops ? ` ${COPY.actual}` : ''}`;
  const passed = result?.status === 'checks-passed';
  return <li className="grid min-w-0 content-start gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-sample={trial.refId}
    data-project-method-sample-state={accepted ? 'accepted' : rejected ? 'rejected' : passed ? 'checks-passed' : 'needs-check'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="min-w-0 flex-1 truncate text-[12px] font-medium text-primary" title={title}>{title}</h4>
      {passed ? <div aria-label={COPY.viewLabel(title)} className="flex gap-1" role="group">
        <button aria-pressed={!actual} className={TOGGLE} onClick={() => setActual(false)} type="button">{COPY.whole}</button>
        <button aria-pressed={actual} className={TOGGLE} onClick={() => setActual(true)} type="button">{COPY.actual}</button>
      </div> : null}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <figure className="grid min-w-0 gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.before}</figcaption>
        <div className={IMAGE_FRAME}>
          {candidate ? <SamplePhoto crop={crops?.before} label={photoLabel(COPY.before)} pixels={candidate.source} />
            : <LibraryThumbnailImage alt={photoLabel(COPY.before)} className={FITTED_IMAGE} fallback={null} value={ref?.thumbnail} />}
        </div>
      </figure>
      <figure className="grid min-w-0 gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.after}</figcaption>
        <div className={IMAGE_FRAME}>
          {candidate ? <SamplePhoto crop={crops?.after} label={photoLabel(COPY.after)} pixels={candidate.preview} />
            : <p className="grid h-full place-items-center px-2 text-center text-[12px] text-secondary">{COPY.noSampleResult}</p>}
        </div>
      </figure>
    </div>
    {checkedAll ? <details className="text-[11px] text-secondary">
      <summary className="focus-ring w-fit cursor-pointer">{COPY.checksPassed(checks.length)}</summary>
      <ul className="mt-1 grid gap-1 pl-3">
        {checks.map(check => <li key={check.metric}>{COPY.checkPassed(check.label)}</li>)}
      </ul>
    </details> : null}
    {issues.length ? <ul className="grid gap-1 text-[12px] text-primary" data-project-method-sample-reason="true">
      {issues.map(check => <li key={check.metric}>{projectMethodSampleCheckText(check.metric, check.label, check.status === 'fail' ? 'fail' : 'unavailable')}</li>)}
    </ul> : !passed ? <p className="text-[12px] text-primary" data-project-method-sample-reason="true">{reason}</p> : null}
    {passed ? <div className="flex flex-wrap items-center gap-2">
      <button aria-pressed={accepted} className={accepted ? TOGGLE : PRIMARY} disabled={busy} onClick={onAccept} type="button">{accepted ? COPY.accepted : COPY.accept}</button>
      <button aria-pressed={rejected} className={TOGGLE} disabled={busy} onClick={onReject} type="button">{rejected ? COPY.rejected : COPY.reject}</button>
      {rejected ? <><span className="text-[11px] text-secondary">{COPY.rejectedHelp}</span>
        <button className={BUTTON} disabled={busy} onClick={onReplace} type="button">{COPY.replace}</button></> : null}
    </div> : <button className={`${BUTTON} w-fit`} disabled={busy} onClick={onReplace} type="button">{COPY.replace}</button>}
  </li>;
}
