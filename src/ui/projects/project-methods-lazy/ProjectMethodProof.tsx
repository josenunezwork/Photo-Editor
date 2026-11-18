import { useState } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { methodSampleTrialView } from '@/lib/automation/generalImage/methodSampleProof';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { RgbaView, type RgbaCrop } from './RgbaView';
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

export function ProjectMethodSampleCard({ trial, photo: ref, accepted, rejected, onAccept, onReject, onReplace }: {
  readonly trial: ProjectSampleTrial; readonly photo: LibraryDocumentRef | undefined; readonly accepted: boolean; readonly rejected: boolean;
  readonly onAccept: () => void; readonly onReject: () => void; readonly onReplace: () => void;
}) {
  const [actual, setActual] = useState(false);
  const title = ref?.title ?? trial.refId;
  const view = trial.trial ? methodSampleTrialView(trial.trial) : null;
  const result = trial.trial?.result;
  const crops = actual ? detailCrops(trial, 240) : null;
  const passed = result?.status === 'checks-passed';
  return <li className="grid gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-sample={trial.refId}
    data-project-method-sample-state={accepted ? 'accepted' : rejected ? 'rejected' : passed ? 'checks-passed' : 'needs-check'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="min-w-0 truncate text-[12px] font-medium text-primary">{title}</h4>
      {passed ? <div aria-label={COPY.viewLabel(title)} className="flex gap-1" role="group">
        <button aria-pressed={!actual} className={TOGGLE} onClick={() => setActual(false)} type="button">{COPY.whole}</button>
        <button aria-pressed={actual} className={TOGGLE} onClick={() => setActual(true)} type="button">{COPY.actual}</button>
      </div> : null}
    </div>
    <div className="grid grid-cols-2 gap-2">
      <figure className="grid gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.before}</figcaption>
        <div className="grid h-[240px] place-items-center overflow-hidden rounded border border-border bg-input">
          {crops && result?.status === 'checks-passed' ? <RgbaView crop={crops.before} label={`${title} ${COPY.before} ${COPY.actual}`} pixels={result.candidate.source} />
            : <LibraryThumbnailImage alt={`${title} ${COPY.before}`} className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" />}
        </div>
      </figure>
      <figure className="grid gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.after}</figcaption>
        <div className="grid h-[240px] place-items-center overflow-hidden rounded border border-border bg-input">
          {result?.status === 'checks-passed' ? crops ? <RgbaView crop={crops.after} label={`${title} ${COPY.after} ${COPY.actual}`} pixels={result.candidate.preview} />
            : <RgbaView className="max-h-full max-w-full" label={`${title} ${COPY.after}`} pixels={result.candidate.preview} />
            : <p className="px-3 text-center text-[12px] text-secondary">{trial.reason ?? COPY.needsCheck}</p>}
        </div>
      </figure>
    </div>
    {view ? <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-secondary">
      {/* A photo the method could not start on has nothing measured; its reason already says why. */}
      {view.checks.filter(check => passed || check.status !== 'unavailable').map(check => <li key={check.metric}><span className="text-primary">{check.label}</span>: {check.statusLabel}</li>)}
    </ul> : null}
    {passed ? <div className="flex flex-wrap items-center gap-2">
      <button aria-pressed={accepted} className={accepted ? PRIMARY : BUTTON} onClick={onAccept} type="button">{accepted ? COPY.accepted : COPY.accept}</button>
      <button aria-pressed={rejected} className={BUTTON} onClick={onReject} type="button">{rejected ? COPY.rejected : COPY.reject}</button>
      {rejected ? <><span className="text-[11px] text-secondary">{COPY.rejectedHelp}</span>
        <button className={BUTTON} onClick={onReplace} type="button">{COPY.replace}</button></> : null}
    </div> : <div className="flex flex-wrap items-center gap-2">
      <p className="text-[12px] text-primary" data-project-method-sample-reason="true">{COPY.needsCheck}: {trial.reason}</p>
      <button className={BUTTON} onClick={onReplace} type="button">{COPY.replace}</button>
    </div>}
  </li>;
}
